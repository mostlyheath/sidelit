//! One machine's link to its Sidelit host: the protocol client (docs/host-protocol.md), and the
//! supervisor that connects, says hello, re-arms watches, pings, and reconnects after a drop.
use super::{
    clean,
    lines::{read_line, Line},
    rex::Forward,
};
use crate::cli::Stop;
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::{
    collections::HashMap,
    io::{BufReader, Read, Write},
    net::{Shutdown, SocketAddr, TcpStream},
    os::unix::net::UnixStream,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc, Arc, Condvar, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

pub const PROTOCOL: u64 = 1;
/// The oldest host this app works with: the first with `sidelit-host listening`.
pub const MIN_HOST: (u64, u64, u64) = (0, 11, 1);
// A snapshot of up to 16 MiB, which JSON may escape to six bytes a byte, and room for the rest.
const MAX_LINE: usize = 6 * crate::files::MAX_BYTES as usize + 64 * 1024;
const MAX_HELLO: usize = 64 * 1024;
const MAX_PENDING: usize = 64;
use sidelit_client::cancel::Cancellation;
use sidelit_client::session::{Reconnect, Session, WatchRequest};
const HELLO_WAIT: Duration = Duration::from_secs(10);
// Over `ssh -W` the wait also holds ssh's own connecting and login, which `ConnectTimeout` bounds only in part.
const PIPE_HELLO_WAIT: Duration = Duration::from_secs(45);
const CALL_WAIT: Duration = Duration::from_secs(30);
const WRITE_WAIT: Duration = Duration::from_secs(30);
const PING_EVERY: Duration = Duration::from_secs(15);
const PING_WAIT: Duration = Duration::from_secs(10);

pub const NOT_CONNECTED: &str = "The Sidelit host on that machine is not connected.";
pub const UNREADABLE: &str = "The Sidelit host's answer could not be read.";
const LOST: &str = "The connection to the Sidelit host was lost.";

/// What the window is told about a machine. No state carries a path or document text.
#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum State {
    Connecting,
    /// `claude_requests`: the host listed `claudeRequests`, so Claude Code there can be asked once the person
    /// turns requests on there; without it the window says the host is too old for that, never the command.
    Connected {
        version: String,
        #[serde(rename = "claudeRequests")]
        claude_requests: bool,
    },
    NotConnected {
        reason: String,
    },
    NotInstalled,
    TooOld {
        version: Option<String>,
    },
    TooNew {
        version: Option<String>,
    },
}

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Status {
    pub machine: String,
    #[serde(flatten)]
    pub state: State,
}

/// Where this Mac's end of the forward is: a port on its loopback (Rex's forward), or the one connection `ssh -W` is
/// the other end of (the SSH route), which the link takes once. Nothing of it is on disk.
#[derive(Debug)]
pub enum Local {
    Port(u16),
    Pipe(Mutex<Option<UnixStream>>),
}

impl Local {
    pub fn pipe(stream: UnixStream) -> Local {
        Local::Pipe(Mutex::new(Some(stream)))
    }

    /// Which way it goes, in the identity of a host: grants made through one route are not carried to the other.
    fn route(&self) -> &'static str {
        match self {
            Local::Port(_) => "rex",
            Local::Pipe(_) => "ssh",
        }
    }
}

/// What names the host a link reached: its machine's own name, its root, and the route taken to it. A change in any
/// of them voids what was granted before.
fn host_identity(machine: &str, root: &Path, local: &Local) -> String {
    format!("{machine}\n{}\n{}", root.to_string_lossy(), local.route())
}

/// The connection to the host, whichever end it was made to.
pub enum Stream {
    Tcp(TcpStream),
    Unix(UnixStream),
}

impl Stream {
    fn open(local: &Local) -> std::io::Result<Stream> {
        match local {
            Local::Port(port) => {
                let address = SocketAddr::from(([127, 0, 0, 1], *port));
                let stream = TcpStream::connect_timeout(&address, HELLO_WAIT)?;
                let _ = stream.set_nodelay(true);
                Ok(Stream::Tcp(stream))
            }
            Local::Pipe(stream) => stream
                .lock()
                .unwrap()
                .take()
                .map(Stream::Unix)
                .ok_or_else(|| std::io::Error::other("the connection was used")),
        }
    }
    fn try_clone(&self) -> std::io::Result<Stream> {
        match self {
            Stream::Tcp(s) => s.try_clone().map(Stream::Tcp),
            Stream::Unix(s) => s.try_clone().map(Stream::Unix),
        }
    }
    fn shutdown(&self) -> std::io::Result<()> {
        match self {
            Stream::Tcp(s) => s.shutdown(Shutdown::Both),
            Stream::Unix(s) => s.shutdown(Shutdown::Both),
        }
    }
    fn set_read_timeout(&self, wait: Option<Duration>) -> std::io::Result<()> {
        match self {
            Stream::Tcp(s) => s.set_read_timeout(wait),
            Stream::Unix(s) => s.set_read_timeout(wait),
        }
    }
    fn set_write_timeout(&self, wait: Option<Duration>) -> std::io::Result<()> {
        match self {
            Stream::Tcp(s) => s.set_write_timeout(wait),
            Stream::Unix(s) => s.set_write_timeout(wait),
        }
    }
}

impl Read for Stream {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        match self {
            Stream::Tcp(s) => s.read(buf),
            Stream::Unix(s) => s.read(buf),
        }
    }
}

impl Write for Stream {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        match self {
            Stream::Tcp(s) => s.write(buf),
            Stream::Unix(s) => s.write(buf),
        }
    }
    fn flush(&mut self) -> std::io::Result<()> {
        match self {
            Stream::Tcp(s) => s.flush(),
            Stream::Unix(s) => s.flush(),
        }
    }
}

/// Where the host listens, as this Mac reaches it.
pub struct Endpoint {
    /// This Mac's end of the forward.
    pub local: Local,
    /// The host's own port on its machine.
    pub remote: u16,
    pub token: String,
    pub forward: Option<Forward>,
}

impl Endpoint {
    fn alive(&mut self) -> bool {
        self.forward.as_mut().is_none_or(Forward::alive)
    }
}

pub enum Failure {
    /// Retrying will not help until something changes on the machine.
    Stop(State),
    Retry(String),
}

/// How a link finds its host: through Rex in the app, directly in tests. `previous` is the last
/// endpoint, whose forward may be kept.
pub trait Reach: Send + Sync {
    fn reach(&self, machine: &str, previous: Option<Endpoint>) -> Result<Endpoint, Failure>;

    /// Why a connection that failed before it said hello did, when its forward can say (the SSH route's child ends
    /// with its reason). None leaves the failure as it was.
    fn explain(&self, _machine: &str, _endpoint: &mut Endpoint) -> Option<Failure> {
        None
    }
}

/// A request the host kept while no app took it, as `waiting` lists it: no stops, no text.
#[derive(Debug, Clone, PartialEq)]
pub struct Waiting {
    pub id: String,
    pub path: PathBuf,
    pub at: u64,
    pub walk: bool,
}

/// The most entries a host lists, and the longest entry id it makes.
pub const MAX_WAITING: usize = 200;
pub const MAX_ENTRY_ID: usize = 64;

/// An entry id as the host makes them: short, letters and digits.
pub fn entry_ok(id: &str) -> bool {
    (1..=MAX_ENTRY_ID).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric())
}

#[derive(Debug, Clone)]
pub struct OpenRequest {
    pub path: PathBuf,
    pub source: bool,
    pub stops: Vec<Stop>,
    pub append: bool,
}

/// A review an agent on the machine waits for (`sidelit review` there), as the host sent it.
#[derive(Debug, Clone)]
pub struct ReviewRequest {
    pub path: PathBuf,
    pub from: Option<String>,
    /// The host's id for it.
    pub key: String,
}

/// The way back to the command waiting for a review: the connection its request came on. The host's review lives
/// as long as that connection, so its answer never goes through another.
pub struct ReviewLine {
    conn: Arc<Conn>,
    key: String,
}

/// How long a verdict waits for the host to say the command has it. The host waits at most 5 seconds for that.
const VERDICT_WAIT: Duration = Duration::from_secs(10);

impl ReviewLine {
    /// Re-read on this review's connection only. A replacement host never sees the path.
    pub fn unchanged(&self, path: &Path, hash: &str) -> bool {
        self.conn
            .call("read", object(json!({"path": path})), CALL_WAIT)
            .and_then(super::verified)
            .is_ok_and(|snapshot| snapshot.hash == hash)
    }

    /// Sends the verdict. `Ok` once the command has it; `Refused` when the host has no such review any more.
    pub fn verdict(&self, verdict: &str, text: &str) -> Result<(), Delivery> {
        self.conn
            .exchange(
                "reviewVerdict",
                object(json!({"request": self.key, "verdict": verdict, "text": text})),
                VERDICT_WAIT,
            )
            .and_then(|reply| match reply.get("delivered") {
                Some(Value::Bool(true)) => Ok(()),
                _ => Err(Delivery::Uncertain(UNREADABLE)),
            })
    }

    /// Tells the host no verdict is coming. Does not wait.
    pub fn none(&self, why: &'static str) {
        let conn = Arc::clone(&self.conn);
        let key = self.key.clone();
        thread::spawn(move || {
            let _ = conn.exchange(
                "reviewDone",
                object(json!({"request": key, "why": why})),
                CALL_WAIT,
            );
        });
    }
}

pub trait Events: Send + Sync {
    fn status(&self, status: &Status);
    fn changed(&self, machine: &str, path: &Path);
    /// True once the request is queued for the window.
    fn open_request(&self, machine: &str, request: OpenRequest) -> bool;
    /// The label now reaches a different host than before: what was granted there is void.
    fn replaced(&self, machine: &str);
    /// The host's list of documents waiting, newest first (empty from a host that keeps none), or
    /// `None` when the link dropped: the machine is away, and its entries cannot be opened.
    fn waiting(&self, machine: &str, entries: Option<Vec<Waiting>>);
    /// A review an agent there waits for. `Ok` once it is queued for the window; otherwise the host's error code.
    fn review(
        &self,
        machine: &str,
        request: ReviewRequest,
        line: ReviewLine,
    ) -> Result<(), &'static str> {
        let _ = (machine, request, line);
        Err("refused")
    }
    /// The review is over: the agent stopped waiting or its wait ran out (`withdrawn`), or another client connected to
    /// the same host gave the verdict (`answered`).
    fn review_withdrawn(&self, machine: &str, key: &str, answered: bool) {
        let _ = (machine, key, answered);
    }
    /// The connection to the machine ended: every review from it is lost.
    fn reviews_lost(&self, machine: &str) {
        let _ = machine;
    }
}

struct Conn {
    stream: Stream,
    writer: Mutex<Stream>,
    pending: Mutex<Option<HashMap<u64, mpsc::Sender<Value>>>>,
    next: AtomicU64,
}

impl Conn {
    fn remove_pending(&self, id: u64) {
        if let Some(pending) = self.pending.lock().unwrap().as_mut() {
            pending.remove(&id);
        }
    }

    fn write(&self, value: &Value) -> bool {
        self.write_if_active(value, None)
    }

    fn write_if_active(&self, value: &Value, cancel: Option<&Cancellation>) -> bool {
        let mut line = value.to_string();
        line.push('\n');
        let mut writer = self.writer.lock().unwrap();
        // A previous write may have held the socket while this tab closed.
        if cancel.is_some_and(Cancellation::cancelled) {
            return false;
        }
        writer
            .write_all(line.as_bytes())
            .and_then(|()| writer.flush())
            .is_ok()
    }

    fn close(&self) {
        let _ = self.stream.shutdown();
        // Dropping the senders wakes every caller still waiting.
        self.pending.lock().unwrap().take();
    }

    fn call(
        self: &Arc<Self>,
        op: &str,
        fields: Map<String, Value>,
        wait: Duration,
    ) -> Result<Map<String, Value>, String> {
        self.call_with_cancel(op, fields, wait, None)
    }

    fn call_with_cancel(
        self: &Arc<Self>,
        op: &str,
        fields: Map<String, Value>,
        wait: Duration,
        cancel: Option<&Cancellation>,
    ) -> Result<Map<String, Value>, String> {
        self.exchange_with_cancel(op, fields, wait, cancel)
            .map_err(|failed| match failed {
                Delivery::Refused(code) => refusal(code.as_deref()),
                Delivery::Unsent(words) | Delivery::Uncertain(words) => words.into(),
            })
    }

    fn exchange(
        self: &Arc<Self>,
        op: &str,
        fields: Map<String, Value>,
        wait: Duration,
    ) -> Result<Map<String, Value>, Delivery> {
        self.exchange_with_cancel(op, fields, wait, None)
    }

    fn exchange_with_cancel(
        self: &Arc<Self>,
        op: &str,
        mut fields: Map<String, Value>,
        wait: Duration,
        cancel: Option<&Cancellation>,
    ) -> Result<Map<String, Value>, Delivery> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (send, receive) = mpsc::channel();
        {
            let mut pending = self.pending.lock().unwrap();
            let pending = pending.as_mut().ok_or(Delivery::Unsent(NOT_CONNECTED))?;
            if pending.len() >= MAX_PENDING {
                return Err(Delivery::Unsent(
                    "The Sidelit host has too many requests waiting.",
                ));
            }
            pending.insert(id, send);
        }
        // Removing this one sender wakes recv_timeout. Late replies carry
        // this retired id and cannot be mistaken for another request.
        let _waiting = if let Some(cancel) = cancel {
            let conn = Arc::downgrade(self);
            let Some(guard) = cancel.waiting(move || {
                if let Some(conn) = conn.upgrade() {
                    conn.remove_pending(id);
                }
            }) else {
                self.remove_pending(id);
                return Err(Delivery::Unsent("PDF read cancelled."));
            };
            Some(guard)
        } else {
            None
        };
        fields.insert("v".into(), json!(PROTOCOL));
        fields.insert("id".into(), json!(id));
        fields.insert("op".into(), json!(op));
        // Once writing starts, part of the line may have gone: from then on the host may have acted on it.
        let answer = if self.write_if_active(&Value::Object(fields), cancel) {
            receive.recv_timeout(wait).map_err(|error| match error {
                mpsc::RecvTimeoutError::Timeout => {
                    Delivery::Uncertain("The Sidelit host did not answer in time.")
                }
                mpsc::RecvTimeoutError::Disconnected => Delivery::Uncertain(NOT_CONNECTED),
            })
        } else {
            Err(Delivery::Uncertain(NOT_CONNECTED))
        };
        self.remove_pending(id);
        match answer? {
            Value::Object(mut reply) => match reply.remove("error") {
                Some(error) => Err(Delivery::Refused(
                    error
                        .get("code")
                        .and_then(Value::as_str)
                        .filter(|code| code.len() <= 64)
                        .map(str::to_string),
                )),
                None => Ok(reply),
            },
            _ => Err(Delivery::Uncertain(UNREADABLE)),
        }
    }
}

/// Why a call has no answer, for a request that must not be lost or sent twice by mistake.
#[derive(Debug)]
pub enum Delivery {
    /// The host answered with this error code.
    Refused(Option<String>),
    /// Nothing was written to the host.
    Unsent(&'static str),
    /// It was written, or may have been, and no answer came back.
    Uncertain(&'static str),
}

/// The host's error codes, said plainly and without the path.
pub fn refusal(code: Option<&str>) -> String {
    match code {
        Some("denied") => "The Sidelit host on that machine does not serve that path.",
        Some("not_found") => "That file or folder does not exist on that machine.",
        Some("not_supported") => "Sidelit cannot open that kind of file from another machine.",
        Some("not_text") => "That file is not UTF-8 text.",
        Some("withheld") => {
            "The Sidelit host on that machine does not serve keys, credentials, or .env files."
        }
        Some("too_large") => "That file is too large to open.",
        Some("too_many") | Some("unwatchable") => {
            "The Sidelit host cannot watch that file for changes."
        }
        _ => "The Sidelit host could not do that.",
    }
    .into()
}

#[derive(Default)]
struct Shared {
    session: Session<Conn>,
    state: Option<State>,
    root: Option<PathBuf>,
    /// The connected host lists `piRequests` in its hello: it can pass a request to a Pi session there.
    pi_requests: bool,
    /// It lists `piAnswers`: it can pass on Pi's answer to an Explain or Review.
    pi_answers: bool,
    /// It lists `textFiles`: it serves code and other text files, and may hand one over.
    text_files: bool,
    pdf_files: bool,
    /// It can pass a request to Claude Code on its machine.
    claude_requests: bool,
}

/// Require a specific capability for a PDF even if the host also serves text.
fn handed(path: &Path, text_files: bool, pdf_files: bool) -> bool {
    if crate::files::pdf(path) {
        return pdf_files;
    }
    crate::files::markdown(path) || (text_files && crate::files::plain_text(path))
}

/// Whether a host is asked about a path at all: Markdown always, any other file only when the host said in its
/// `hello` that it serves code and other text files. Nothing about such a file, not even its path, is sent to a
/// host that did not.
pub fn asked(path: &Path, text_files: bool) -> bool {
    crate::files::markdown(path) || text_files
}

/// The host's answer to `waiting`, held to the protocol's bounds, or `None` when there is nothing to
/// tell: the ask failed, timed out, or was answered with nothing readable, on a link that may well be
/// up, so the list told last stands. An older host's `unknown_op` is a host that keeps no list.
fn waiting_reply(
    reply: Result<Map<String, Value>, Delivery>,
    text_files: bool,
    pdf_files: bool,
) -> Option<Vec<Waiting>> {
    let reply = match reply {
        Ok(reply) => reply,
        Err(Delivery::Refused(code)) if code.as_deref() == Some("unknown_op") => {
            return Some(Vec::new())
        }
        Err(_) => return None,
    };
    let list = reply.get("entries")?.as_array()?;
    Some(
        list.iter()
            .take(MAX_WAITING)
            .filter_map(|entry| {
                let id = entry.get("id")?.as_str().filter(|id| entry_ok(id))?;
                let path = clean(entry.get("path")?.as_str()?)?;
                if !handed(&path, text_files, pdf_files) {
                    return None;
                }
                Some(Waiting {
                    id: id.to_string(),
                    path,
                    at: entry.get("at").and_then(Value::as_u64).unwrap_or(0),
                    walk: entry
                        .get("stopCount")
                        .and_then(Value::as_u64)
                        .is_some_and(|n| n > 0),
                })
            })
            .collect(),
    )
}

/// One connection to one host. See `Link::pinned`.
pub struct Pinned {
    conn: Arc<Conn>,
    /// Which host it reached: its machine name and root.
    pub host: String,
    /// It can pass a request to a Pi session on its machine.
    pub pi_requests: bool,
    /// It can pass on Pi's answer to a request.
    pub pi_answers: bool,
    /// It serves code and other text files.
    pub text_files: bool,
    pub pdf_files: bool,
    /// It can pass a request to a Claude Code session on its machine, through Claude Code's hooks.
    pub claude_requests: bool,
}

impl std::fmt::Debug for Pinned {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Pinned")
    }
}

impl Pinned {
    pub(super) fn pdf_chunk(
        &self,
        fields: Map<String, Value>,
        cancel: &Cancellation,
    ) -> Result<Map<String, Value>, String> {
        self.conn
            .call_with_cancel("pdfChunk", fields, CALL_WAIT, Some(cancel))
    }

    pub fn call(&self, op: &str, fields: Map<String, Value>) -> Result<Map<String, Value>, String> {
        self.conn.call(op, fields, CALL_WAIT)
    }

    pub fn deliver(
        &self,
        op: &str,
        fields: Map<String, Value>,
    ) -> Result<Map<String, Value>, Delivery> {
        self.conn.exchange(op, fields, CALL_WAIT)
    }
}

pub struct Link {
    pub machine: String,
    shared: Mutex<Shared>,
    /// Held while the list of documents waiting is asked for and told, so lists arrive in order.
    listing: Mutex<()>,
    /// Order watch acknowledgments and closes without blocking the socket reader.
    watch_order: Mutex<()>,
    /// A refresh is asked for and has not started: later events need no thread of their own.
    refresh_asked: std::sync::atomic::AtomicBool,
    wake: Condvar,
    reach: Arc<dyn Reach>,
    events: Arc<dyn Events>,
}

impl Link {
    pub fn new(machine: &str, reach: Arc<dyn Reach>, events: Arc<dyn Events>) -> Arc<Link> {
        Arc::new(Link {
            machine: machine.to_string(),
            shared: Mutex::default(),
            listing: Mutex::default(),
            watch_order: Mutex::default(),
            refresh_asked: Default::default(),
            wake: Condvar::new(),
            reach,
            events,
        })
    }

    pub fn status(&self) -> Status {
        let state = self.shared.lock().unwrap().state.clone();
        Status {
            machine: self.machine.clone(),
            state: state.unwrap_or_else(|| State::NotConnected {
                reason: "Not connected.".into(),
            }),
        }
    }

    pub fn running(&self) -> bool {
        self.shared.lock().unwrap().session.running()
    }

    /// Starts connecting, unless already at it. Returns at once.
    pub fn start(self: &Arc<Self>) {
        let generation = {
            let mut shared = self.shared.lock().unwrap();
            let Some(generation) = shared.session.start() else {
                return;
            };
            generation
        };
        let link = Arc::clone(self);
        thread::spawn(move || link.supervise(generation));
    }

    /// Stops the link and its forward, which removes itself. Returns at once.
    pub fn stop(&self, reason: &str) {
        let conn = {
            let mut shared = self.shared.lock().unwrap();
            shared.root = None;
            shared.state = Some(State::NotConnected {
                reason: reason.into(),
            });
            shared.session.stop()
        };
        if let Some(conn) = conn {
            conn.close();
        }
        self.wake.notify_all();
        self.events.reviews_lost(&self.machine);
        self.events.waiting(&self.machine, None);
        self.events.status(&self.status());
    }

    /// Which host the label reached: its machine name and root.
    pub fn host(&self) -> Option<String> {
        self.shared
            .lock()
            .unwrap()
            .session
            .host()
            .map(str::to_owned)
    }

    pub fn root(&self) -> Option<PathBuf> {
        self.shared.lock().unwrap().root.clone()
    }

    /// The connection as it is now, held for a whole exchange: what is checked against it and what is sent through it
    /// reach the same host, or the exchange fails. A host that took the label since has a connection of its own, and
    /// what was granted on the one before is revoked before that connection is ever handed out.
    pub fn pinned(&self) -> Option<Pinned> {
        let shared = self.shared.lock().unwrap();
        Some(Pinned {
            conn: shared.session.connection()?,
            host: shared.session.host()?.to_owned(),
            pi_requests: shared.pi_requests,
            pi_answers: shared.pi_answers,
            text_files: shared.text_files,
            pdf_files: shared.pdf_files,
            claude_requests: shared.claude_requests,
        })
    }

    pub fn call(&self, op: &str, fields: Map<String, Value>) -> Result<Map<String, Value>, String> {
        let conn = self
            .shared
            .lock()
            .unwrap()
            .session
            .connection()
            .ok_or(NOT_CONNECTED)?;
        let result = conn.call(op, fields, CALL_WAIT)?;
        if !self.shared.lock().unwrap().session.active(&conn) {
            return Err(NOT_CONNECTED.into());
        }
        Ok(result)
    }

    pub fn active(&self, pinned: &Pinned) -> bool {
        self.shared.lock().unwrap().session.active(&pinned.conn)
    }

    pub fn seen(&self, pinned: &Pinned, path: &Path, hash: &str) -> bool {
        self.shared
            .lock()
            .unwrap()
            .session
            .seen(&pinned.conn, path, hash)
    }

    pub fn watch(&self, pinned: &Pinned, path: &Path, hash: Option<String>) -> Result<(), String> {
        let order = self.watch_order.lock().unwrap();
        if !asked(path, pinned.text_files) {
            return Err(super::TEXT_TOO_OLD.into());
        }
        let request = {
            let mut shared = self.shared.lock().unwrap();
            if !shared.session.can_watch(path) {
                return Err("Sidelit watches too many files on that machine.".into());
            }
            shared
                .session
                .begin_watch(&pinned.conn, path, hash)
                .ok_or(NOT_CONNECTED)?
        };
        let changed = self.send_watch(&pinned.conn, request)?;
        drop(order);
        if changed {
            self.events.changed(&self.machine, path);
        }
        Ok(())
    }

    fn send_watch(&self, conn: &Arc<Conn>, request: Arc<WatchRequest>) -> Result<bool, String> {
        let reply = conn.call("watch", request.fields(), CALL_WAIT);
        let accepted = reply.as_ref().is_ok_and(WatchRequest::acknowledged);
        // A transport error must also clear the reservation.
        let changed = self
            .shared
            .lock()
            .unwrap()
            .session
            .finish_watch(conn, request, accepted);
        reply?;
        if !accepted {
            return Err(UNREADABLE.into());
        }
        changed.ok_or_else(|| NOT_CONNECTED.into())
    }

    /// Asks the host for its list again and tells the window, unless the connection it asked on
    /// has since been replaced.
    fn refresh_waiting(&self) {
        let _order = self.listing.lock().unwrap();
        let (conn, text_files, pdf_files) = {
            let shared = self.shared.lock().unwrap();
            let Some(conn) = shared.session.connection() else {
                return;
            };
            (conn, shared.text_files, shared.pdf_files)
        };
        let Some(entries) = waiting_reply(
            conn.exchange("waiting", Map::new(), CALL_WAIT),
            text_files,
            pdf_files,
        ) else {
            return;
        };
        let current = self.shared.lock().unwrap().session.active(&conn);
        if current {
            self.events.waiting(&self.machine, Some(entries));
        }
    }

    /// Takes an entry off the host's list for every client, and returns its request with stops.
    /// A kept request opens as its own: `--then` meant the walkthrough on screen when it was sent.
    pub fn take(&self, entry: &str) -> Result<OpenRequest, String> {
        // The connection and what its host said it serves, together: the answer is judged by the host that gave it.
        let pinned = self.pinned().ok_or(NOT_CONNECTED)?;
        let reply = pinned.call("take", object(json!({"entry": entry})))?;
        if !self.active(&pinned) {
            return Err(NOT_CONNECTED.into());
        }
        let Some(Value::Object(taken)) = reply.get("entry") else {
            return Err(UNREADABLE.into());
        };
        let mut taken = taken.clone();
        taken.insert("append".into(), json!(false));
        open_request(&taken, pinned.text_files, pinned.pdf_files).ok_or_else(|| UNREADABLE.into())
    }

    pub fn dismiss(&self, entries: &[String]) -> Result<u64, String> {
        let reply = self.call("dismiss", object(json!({"entries": entries})))?;
        Ok(reply.get("dismissed").and_then(Value::as_u64).unwrap_or(0))
    }

    pub fn unwatch(&self, path: &Path) {
        let _order = self.watch_order.lock().unwrap();
        let conn = self.shared.lock().unwrap().session.unwatch(path);
        if let Some(conn) = conn {
            let _ = conn.call(
                "unwatch",
                object(json!({"path": path.to_string_lossy()})),
                CALL_WAIT,
            );
        }
    }

    fn current(&self, generation: u64) -> bool {
        self.shared.lock().unwrap().session.current(generation)
    }

    fn set(&self, generation: u64, state: State) -> bool {
        {
            let mut shared = self.shared.lock().unwrap();
            if !shared.session.current(generation) {
                return false;
            }
            shared.state = Some(state);
        }
        self.events.status(&self.status());
        true
    }

    /// Sleeps, but wakes when the link is stopped. False once it has been.
    fn pause(&self, generation: u64, time: Duration) -> bool {
        let deadline = Instant::now() + time;
        let mut shared = self.shared.lock().unwrap();
        while shared.session.current(generation) {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return true;
            }
            shared = self.wake.wait_timeout(shared, left).unwrap().0;
        }
        false
    }

    fn supervise(self: Arc<Self>, generation: u64) {
        let mut endpoint: Option<Endpoint> = None;
        let mut reconnect = Reconnect::default();
        while self.set(generation, State::Connecting) {
            let reached = self.reach.reach(&self.machine, endpoint.take());
            if !self.current(generation) {
                break;
            }
            let failure = match reached {
                Err(failure) => failure,
                Ok(mut found) => match self.connect(generation, &found) {
                    Ok((conn, text_files)) => {
                        reconnect.connected();
                        self.serve(generation, conn, text_files, &mut found);
                        endpoint = Some(found);
                        Failure::Retry(LOST.into())
                    }
                    // Only a connection that failed on the way says why through its forward; what the host
                    // itself said (too old, too new) stands.
                    Err(Failure::Retry(reason)) => self
                        .reach
                        .explain(&self.machine, &mut found)
                        .unwrap_or(Failure::Retry(reason)),
                    Err(failure) => failure,
                },
            };
            match failure {
                Failure::Stop(state) => {
                    if self.set(generation, state) {
                        let mut shared = self.shared.lock().unwrap();
                        if shared.session.current(generation) {
                            shared.session.stop();
                        }
                    }
                    break;
                }
                Failure::Retry(reason) => {
                    self.set(generation, State::NotConnected { reason });
                }
            }
            if !self.pause(generation, reconnect.retry_after()) {
                break;
            }
        }
        // Dropping the endpoint here stops its forward.
        drop(endpoint);
    }

    fn connect(
        self: &Arc<Self>,
        generation: u64,
        endpoint: &Endpoint,
    ) -> Result<(Arc<Conn>, bool), Failure> {
        let stream = Stream::open(&endpoint.local)
            .map_err(|_| Failure::Retry("This Mac could not reach the Sidelit host.".into()))?;
        let hello_wait = match endpoint.local {
            Local::Pipe(_) => PIPE_HELLO_WAIT,
            Local::Port(_) => HELLO_WAIT,
        };
        let _ = stream.set_read_timeout(Some(hello_wait));
        let _ = stream.set_write_timeout(Some(WRITE_WAIT));
        let retry = |reason: &str| Failure::Retry(reason.into());
        let writer = stream.try_clone().map_err(|_| retry(LOST))?;
        let reader = stream.try_clone().map_err(|_| retry(LOST))?;
        let conn = Arc::new(Conn {
            stream,
            writer: Mutex::new(writer),
            pending: Mutex::new(Some(HashMap::new())),
            next: AtomicU64::new(2),
        });
        // `reviews`: this app takes `reviewRequest`; a host never sends one to an app that does not say so.
        // `textFiles`: it takes a code or other text file too; a host serves and sends only Markdown to an app that
        // does not say so.
        let label = std::env::var("SIDELIT_CLIENT_LABEL")
            .ok()
            .filter(|s| {
                (1..=48).contains(&s.len())
                    && s.bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
            })
            .unwrap_or_else(|| "desktop".into());
        let hello = json!({"clientLabel":label, "v": PROTOCOL, "id": 1, "op": "hello", "token": endpoint.token,
            "client": format!("Sidelit {}", env!("CARGO_PKG_VERSION")), "capabilities": [REVIEWS, TEXT_FILES, crate::files::PDF_FILES]});
        if !conn.write(&hello) {
            return Err(retry(LOST));
        }
        let mut reader = BufReader::new(reader);
        let deadline = Instant::now() + hello_wait;
        let reply = loop {
            if Instant::now() > deadline || !self.current(generation) {
                conn.close();
                return Err(retry("The Sidelit host did not answer in time."));
            }
            match read_line(&mut reader, MAX_HELLO) {
                Ok(Line::Text(text)) => match serde_json::from_slice::<Value>(&text) {
                    Ok(value) if value.get("id") == Some(&json!(1)) => break value,
                    Ok(value)
                        if value.get("id").is_none_or(Value::is_null)
                            && value.get("error").is_some() =>
                    {
                        break value
                    }
                    _ => continue,
                },
                _ => {
                    conn.close();
                    return Err(retry("The Sidelit host closed the connection."));
                }
            }
        };
        let checked = hello_reply(&reply);
        let root = match checked {
            Ok(root) => root,
            Err(failure) => {
                conn.close();
                return Err(failure);
            }
        };
        let _ = conn.stream.set_read_timeout(None);
        let text_files = capabilities(&reply).any(|c| c == TEXT_FILES);
        let pdf_files = capabilities(&reply).any(|c| c == crate::files::PDF_FILES);
        let claude_requests = capabilities(&reply).any(|c| c == super::CLAUDE_REQUESTS);
        let version = reply["version"].as_str().unwrap_or("").to_string();
        let host = host_identity(
            reply["machine"].as_str().unwrap_or(""),
            &root,
            &endpoint.local,
        );
        let replaced = {
            let shared = self.shared.lock().unwrap();
            if !shared.session.current(generation) {
                drop(shared);
                conn.close();
                return Err(retry(LOST));
            }
            shared.session.replaces(&host)
        };
        // What was granted on the host before is void before anything can reach this one: a check made against
        // those grants never finds this connection (`pinned`).
        if replaced {
            self.events.replaced(&self.machine);
        }
        {
            let mut shared = self.shared.lock().unwrap();
            if !shared.session.attach(generation, host, Arc::clone(&conn)) {
                drop(shared);
                conn.close();
                return Err(retry(LOST));
            }
            shared.pi_requests = capabilities(&reply).any(|c| c == super::PI_REQUESTS);
            shared.pi_answers = capabilities(&reply).any(|c| c == super::PI_ANSWERS);
            shared.text_files = text_files;
            shared.pdf_files = pdf_files;
            shared.claude_requests = claude_requests;
            shared.root = Some(root);
        }
        self.reader(Arc::clone(&conn), reader, text_files, pdf_files);
        // The list before the state: a window that hears `connected` and asks finds it here.
        self.refresh_waiting();
        self.set(
            generation,
            State::Connected {
                version,
                claude_requests,
            },
        );
        Ok((conn, text_files))
    }

    /// Reads replies and events until the connection ends, on a thread of its own. `text_files`: this connection's
    /// host said it serves code and other text files, so an `openRequest` from it may name one.
    fn reader(
        self: &Arc<Self>,
        conn: Arc<Conn>,
        mut reader: BufReader<Stream>,
        text_files: bool,
        pdf_files: bool,
    ) {
        let events = Arc::clone(&self.events);
        let machine = self.machine.clone();
        // The reader may outlive the link's supervisor, so it holds the link weakly.
        let link = Arc::downgrade(self);
        thread::spawn(move || {
            while let Ok(Line::Text(text)) = read_line(&mut reader, MAX_LINE) {
                let Ok(Value::Object(message)) = serde_json::from_slice::<Value>(&text) else {
                    continue;
                };
                // A reader thread may still have buffered events after disconnect.
                if !link
                    .upgrade()
                    .is_some_and(|l| l.shared.lock().unwrap().session.active(&conn))
                {
                    break;
                }
                match message.get("op").and_then(Value::as_str) {
                    None => {
                        let Some(id) = message.get("id").and_then(Value::as_u64) else {
                            continue;
                        };
                        let waiter = conn
                            .pending
                            .lock()
                            .unwrap()
                            .as_mut()
                            .and_then(|pending| pending.remove(&id));
                        if let Some(waiter) = waiter {
                            let _ = waiter.send(Value::Object(message));
                        }
                    }
                    Some("changed") => {
                        let path = message.get("path").and_then(Value::as_str).and_then(clean);
                        if let Some(path) = path.filter(|p| {
                            link.upgrade()
                                .is_some_and(|l| l.shared.lock().unwrap().session.changed(&conn, p))
                        }) {
                            events.changed(&machine, &path);
                        }
                    }
                    Some("waitingChanged") => {
                        // Asked on a thread of its own: this one must read the answer.
                        // At most one thread waits to ask, however fast the events come.
                        if let Some(link) = link.upgrade() {
                            if !link.refresh_asked.swap(true, Ordering::SeqCst) {
                                thread::spawn(move || {
                                    let _order = link.listing.lock().unwrap();
                                    link.refresh_asked.store(false, Ordering::SeqCst);
                                    drop(_order);
                                    link.refresh_waiting();
                                });
                            }
                        }
                    }
                    Some("reviewRequest") => {
                        let id = message.get("id").cloned().unwrap_or(Value::Null);
                        let taken = match review_request(&message) {
                            Some(request) if !id.is_null() => {
                                let line = ReviewLine {
                                    conn: Arc::clone(&conn),
                                    key: request.key.clone(),
                                };
                                events.review(&machine, request, line)
                            }
                            _ => Err("bad_request"),
                        };
                        let answer = match taken {
                            Ok(()) => json!({"v": PROTOCOL, "id": id, "queued": true}),
                            Err(code) => json!({"v": PROTOCOL, "id": id, "error": {"code": code}}),
                        };
                        if !conn.write(&answer) {
                            break;
                        }
                    }
                    Some("reviewWithdrawn") => {
                        if let Some(key) = message.get("request").and_then(Value::as_str) {
                            if key.len() <= MAX_REVIEW_KEY {
                                let answered =
                                    message.get("why").and_then(Value::as_str) == Some("answered");
                                events.review_withdrawn(&machine, key, answered);
                            }
                        }
                    }
                    Some("openRequest") => {
                        let id = message.get("id").cloned().unwrap_or(Value::Null);
                        let queued = !id.is_null()
                            && open_request(&message, text_files, pdf_files)
                                .is_some_and(|request| events.open_request(&machine, request));
                        let answer = if queued {
                            json!({"v": PROTOCOL, "id": id, "queued": true})
                        } else {
                            json!({"v": PROTOCOL, "id": id, "error": {"code": "refused"}})
                        };
                        if !conn.write(&answer) {
                            break;
                        }
                    }
                    Some(_) => {}
                }
            }
            conn.close();
        });
    }

    /// While connected: re-arms watches, then pings until the connection or the forward ends. `text_files`: this
    /// connection's host said it serves code and other text files. The watch of one stays for a host that does, and
    /// a host that does not is not asked for it.
    fn serve(
        self: &Arc<Self>,
        generation: u64,
        conn: Arc<Conn>,
        text_files: bool,
        endpoint: &mut Endpoint,
    ) {
        let watches = self.shared.lock().unwrap().session.rearm_paths(&conn);
        for path in watches {
            let order = self.watch_order.lock().unwrap();
            let notify = if asked(&path, text_files) {
                let request = self
                    .shared
                    .lock()
                    .unwrap()
                    .session
                    .begin_rearm(&conn, &path);
                let Some(request) = request else { continue };
                // A failed rearm triggers a read so the window can explain the failure.
                self.send_watch(&conn, request).unwrap_or(true)
            } else {
                true
            };
            drop(order);
            if notify
                && self
                    .shared
                    .lock()
                    .unwrap()
                    .session
                    .watch_hash(&conn, &path)
                    .is_some()
            {
                self.events.changed(&self.machine, &path);
            }
        }
        let mut last = Instant::now();
        loop {
            if !self.pause(generation, Duration::from_millis(500)) {
                break;
            }
            if conn.pending.lock().unwrap().is_none() || !endpoint.alive() {
                break;
            }
            if last.elapsed() >= PING_EVERY {
                last = Instant::now();
                if conn.call("ping", Map::new(), PING_WAIT).is_err() {
                    break;
                }
            }
        }
        conn.close();
        {
            let mut shared = self.shared.lock().unwrap();
            if !shared.session.dropped(&conn) {
                return;
            }
            shared.root = None;
        }
        // A review's way back was this connection; the host has told its command so.
        self.events.reviews_lost(&self.machine);
        // Entries cannot be opened while away; the list comes again with the next hello.
        let _order = self.listing.lock().unwrap();
        self.events.waiting(&self.machine, None);
    }
}

fn object(value: Value) -> Map<String, Value> {
    match value {
        Value::Object(map) => map,
        _ => Map::new(),
    }
}

fn version(text: &str) -> Option<(u64, u64, u64)> {
    let core = text.split(['-', '+']).next()?;
    let mut parts = core.split('.').map(|p| p.parse::<u64>().ok());
    let version = (parts.next()??, parts.next()??, parts.next()??);
    parts.next().is_none().then_some(version)
}

/// What the host says it can do beyond reading. A host before 0.13 lists nothing.
fn capabilities(reply: &Value) -> impl Iterator<Item = &str> {
    reply["capabilities"]
        .as_array()
        .into_iter()
        .flatten()
        .take(32)
        .filter_map(Value::as_str)
}

/// Checks the host's answer to hello, and returns the folder it serves.
fn hello_reply(reply: &Value) -> Result<PathBuf, Failure> {
    let retry = |reason: &str| Failure::Retry(reason.into());
    match reply["error"]["code"].as_str() {
        Some("denied") => return Err(retry("The Sidelit host did not accept this Mac's token.")),
        Some("unsupported_version") => return Err(Failure::Stop(State::TooNew { version: None })),
        Some(_) => return Err(retry("The Sidelit host refused the connection.")),
        None => {}
    }
    let host_version = reply["version"]
        .as_str()
        .filter(|v| v.len() <= 64)
        .map(str::to_string);
    let protocols: Vec<u64> = reply["protocols"]
        .as_array()
        .map(|list| list.iter().take(16).filter_map(Value::as_u64).collect())
        .unwrap_or_default();
    if !protocols.contains(&PROTOCOL) {
        return Err(Failure::Stop(if protocols.iter().any(|&p| p > PROTOCOL) {
            State::TooNew {
                version: host_version,
            }
        } else {
            State::TooOld {
                version: host_version,
            }
        }));
    }
    if host_version
        .as_deref()
        .and_then(version)
        .is_none_or(|v| v < MIN_HOST)
    {
        return Err(Failure::Stop(State::TooOld {
            version: host_version,
        }));
    }
    reply["root"]
        .as_str()
        .and_then(clean)
        .ok_or_else(|| retry(UNREADABLE))
}

/// The capability the app lists in its own hello when it takes reviews.
pub const REVIEWS: &str = "reviews";
/// The capability a host lists when it serves code and other text files, and the app when it takes them.
pub const TEXT_FILES: &str = "textFiles";
const MAX_REVIEW_KEY: usize = 64;

/// A reviewRequest as the host sent it, held to the command's own limits.
fn review_request(message: &Map<String, Value>) -> Option<ReviewRequest> {
    let path = clean(message.get("path")?.as_str()?)?;
    if !crate::files::markdown(&path) {
        return None;
    }
    let key = message.get("id")?.as_str()?;
    if key.is_empty() || key.len() > MAX_REVIEW_KEY {
        return None;
    }
    let from = match message.get("from") {
        None | Some(Value::Null) => None,
        Some(from) => Some(
            from.as_str()
                .filter(|f| crate::cli::from_ok(f))?
                .trim()
                .to_string(),
        ),
    };
    Some(ReviewRequest {
        path,
        from,
        key: key.to_string(),
    })
}

/// Hold each openRequest to the app command's limits and the negotiated formats.
fn open_request(
    message: &Map<String, Value>,
    text_files: bool,
    pdf_files: bool,
) -> Option<OpenRequest> {
    let path = clean(message.get("path")?.as_str()?)?;
    if !handed(&path, text_files, pdf_files) {
        return None;
    }
    let flag = |name: &str| match message.get(name) {
        None => Some(false),
        Some(value) => value.as_bool(),
    };
    let mut stops = Vec::new();
    if let Some(list) = message.get("stops") {
        let list = list.as_array()?;
        if list.len() > 20 {
            return None;
        }
        for stop in list {
            let find = stop.get("find")?.as_str()?;
            if find.trim().is_empty() || find.chars().count() > 300 {
                return None;
            }
            let note = match stop.get("note") {
                None | Some(Value::Null) => None,
                Some(note) => {
                    let note = note.as_str()?;
                    if note.trim().is_empty() || note.chars().count() > 500 {
                        return None;
                    }
                    Some(note.to_string())
                }
            };
            stops.push(Stop {
                find: find.to_string(),
                note,
            });
        }
    }
    let append = flag("append")?;
    if crate::files::pdf(&path) && (append || flag("source")? || !stops.is_empty()) {
        return None;
    }
    if append && stops.is_empty() {
        return None;
    }
    Some(OpenRequest {
        path,
        source: flag("source")?,
        stops,
        append,
    })
}

#[cfg(test)]
mod tests;
