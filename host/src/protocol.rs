use crate::{
    claude,
    files::MAX_BYTES,
    paths::{Code, Root},
    pi,
    reviews::{self, Answer, Event},
    waiting::{self, Store},
    watch::Watches,
};
use serde_json::{json, Map, Value};
use std::{
    collections::{HashMap, VecDeque},
    io::{self, BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc::{self, Receiver, RecvTimeoutError, Sender},
        Arc, Condvar, Mutex,
    },
    thread,
    time::Duration,
};

pub const VERSION: u64 = 1;
/// The capability a host lists, and an app lists in its own hello, for reviews.
pub const REVIEWS: &str = "reviews";
/// The capability a host lists, and an app lists in its own hello, for code and other text files: with it on both
/// sides, `open`, `read`, and `watch` serve any UTF-8 file under the root that is not in a secret store, and an
/// `openRequest` may name one. An app that does not list it is served, and sent, Markdown only, as before.
pub const TEXT_FILES: &str = "textFiles";
// Requests are short: a path and a few flags, or a review's verdict (64 KiB of text, escaped). Snapshots go only
// the other way.
pub const MAX_LINE: usize = 256 * 1024;
// How long the host waits for the app to answer an openRequest. The command waits a little longer.
pub const ACK_WAIT: Duration = Duration::from_secs(3);
// Bytes of answers waiting for a slow reader before the next request waits too. One answer may
// pass it alone: a 16 MiB document can be several times that once escaped as JSON.
const OUTBOX_BYTES: usize = 8 * 1024 * 1024;

#[derive(Default)]
struct Queue {
    lines: VecDeque<String>,
    bytes: usize,
    closed: bool,
}

/// Lines waiting to be written to one connection, in order, bounded by bytes.
#[derive(Clone, Default)]
pub struct Outbox(Arc<(Mutex<Queue>, Condvar)>);

impl Outbox {
    /// Queues an answer, first waiting while earlier ones fill the bound. False once the
    /// connection is gone.
    pub fn send(&self, text: String) -> bool {
        self.push(text, true)
    }

    /// Queues a small message without waiting: events and requests from the host itself.
    pub fn notify(&self, text: String) -> bool {
        self.push(text, false)
    }

    fn push(&self, text: String, wait: bool) -> bool {
        let (lock, signal) = &*self.0;
        let mut queue = lock.lock().unwrap();
        while wait && !queue.closed && queue.bytes > 0 && queue.bytes + text.len() > OUTBOX_BYTES {
            queue = signal.wait(queue).unwrap();
        }
        if queue.closed {
            return false;
        }
        queue.bytes += text.len();
        queue.lines.push_back(text);
        signal.notify_all();
        true
    }

    /// Ends the connection's output once what is queued has been written.
    pub fn close(&self) {
        let (lock, signal) = &*self.0;
        lock.lock().unwrap().closed = true;
        signal.notify_all();
    }

    /// Writes queued lines until the outbox is closed and empty, or a write fails.
    fn drain(&self, output: &mut impl Write) {
        let (lock, signal) = &*self.0;
        loop {
            let text = {
                let mut queue = lock.lock().unwrap();
                loop {
                    if let Some(text) = queue.lines.pop_front() {
                        break text;
                    }
                    if queue.closed {
                        return;
                    }
                    queue = signal.wait(queue).unwrap();
                }
            };
            let written = output
                .write_all(text.as_bytes())
                .and_then(|()| output.flush());
            let mut queue = lock.lock().unwrap();
            queue.bytes -= text.len();
            if written.is_err() {
                queue.closed = true;
                queue.lines.clear();
                queue.bytes = 0;
            }
            signal.notify_all();
            if written.is_err() {
                return;
            }
        }
    }
}

pub struct Host {
    pub root: Arc<Root>,
    pub token: Option<String>,
    /// The loopback port, with `--listen`.
    pub port: Option<u16>,
    pub machine: String,
    pub hub: Hub,
    /// Requests kept while no app took them.
    pub waiting: Store,
    /// The Pi sessions of this user on this machine, for requests from the app.
    pub pi: pi::Sessions,
    /// The Claude Code sessions of this user on this machine that wait for a request, and what was sent to them.
    pub claude: claude::Sessions,
    /// Started with `--detach`, in the background.
    pub detached: bool,
    /// The opt-in listener on the machine's tailnet addresses, and the devices paired to it.
    pub tailnet: crate::tailnet::Runtime,
}

/// A paired device's identity: its label and the SHA-256 of its token, so that a device paired again under the same
/// label is another device.
pub type Credential = (String, String);

/// How a connection from the tailnet is let in, in place of the loopback token: a paired device's token, or a
/// one-time pairing code. The loopback token is never accepted through a gate, and a device's token never without.
pub trait Gate {
    /// The device whose token this is, when it is also the device Tailscale says is on the other end.
    fn token(&self, given: &str, inbox: bool) -> Option<Credential>;
    /// Uses a pairing code: the new device's token and its credential.
    fn pair(
        &self,
        code: &str,
        label: &str,
        inbox: bool,
    ) -> Result<(String, Credential), &'static str>;
    /// Whether the device is still paired as it was, and from now on its connection is ended when it is not.
    fn admit(&self, credential: &Credential) -> bool;
}

pub fn line(value: Value) -> String {
    let mut text = value.to_string();
    text.push('\n');
    text
}

/// Tells every app that the list of documents waiting changed; each asks for it again.
pub fn waiting_changed() -> String {
    line(json!({"v": VERSION, "op": "waitingChanged"}))
}

pub fn changed(path: &Path) -> String {
    line(json!({"v": VERSION, "op": "changed", "path": path.to_string_lossy()}))
}

fn reply(id: &Value, mut fields: Map<String, Value>) -> String {
    fields.insert("v".into(), json!(VERSION));
    fields.insert("id".into(), id.clone());
    line(Value::Object(fields))
}

fn error(id: &Value, code: &str) -> String {
    line(json!({"v": VERSION, "id": id, "error": {"code": code}}))
}

fn object(value: Value) -> Map<String, Value> {
    match value {
        Value::Object(map) => map,
        _ => Map::new(),
    }
}

pub enum Line {
    Text(Vec<u8>),
    End,
    TooLong,
}

/// One line without its newline, never holding more than `max` bytes of it.
pub fn read_line(reader: &mut impl BufRead, max: usize) -> io::Result<Line> {
    let mut line = Vec::new();
    loop {
        let buf = reader.fill_buf()?;
        if buf.is_empty() {
            return Ok(if line.is_empty() {
                Line::End
            } else {
                Line::Text(line)
            });
        }
        let (take, done) = match buf.iter().position(|&b| b == b'\n') {
            Some(i) => (i, true),
            None => (buf.len(), false),
        };
        if line.len() + take > max {
            return Ok(Line::TooLong);
        }
        line.extend_from_slice(&buf[..take]);
        reader.consume(take + usize::from(done));
        if done {
            return Ok(Line::Text(line));
        }
    }
}

/// Compares in time that depends only on the lengths, which are public.
pub fn same_token(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn accepts(path: &Path, text: bool, pdf: bool) -> bool {
    if crate::files::pdf(path) {
        pdf
    } else {
        text || crate::files::markdown(path)
    }
}

pub fn valid_target(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit())
}

struct App {
    target: Option<String>,
    label: String,
    conn: u64,
    hello: u64,
    out: Outbox,
    /// It said `reviews` in its hello: it takes `reviewRequest`.
    reviews: bool,
    /// It said `textFiles`: it takes an `openRequest` for a code or other text file.
    text: bool,
    pdf: bool,
}

/// A review waiting for an answer: every client that queued it, the request as they were sent it (for a client that
/// connects while it waits), and the thread that serves its command.
struct Review {
    holders: Vec<(u64, Outbox)>,
    request: Value,
    events: mpsc::Sender<Event>,
}

/// A client's answer to a reviewRequest: one sent with the review waits for it; one sent to a client that connected
/// later makes that client a holder when it is `queued`. Either way the client holds the review from the moment its
/// `queued` is read, on its own connection's thread, so its verdict or dismissal straight after finds the review.
enum Ack {
    First(Sender<Value>, Outbox),
    Joining(Outbox),
}

// openRequests that went unanswered, so a late `queued` can take the entry kept for one off the list.
const MAX_LATE: usize = 64;

/// An openRequest the host stopped waiting for: the app it went to, the entry kept for it once
/// there is one, and whether the app has since queued it.
struct Late {
    id: String,
    conn: u64,
    entry: Option<String>,
    queued: bool,
}

#[derive(Default)]
pub struct Hub {
    apps: Mutex<Vec<App>>,
    pending: Mutex<HashMap<String, (u64, Sender<Value>)>>,
    /// Locked after `pending` when both are held, so an answer finds its request in one or the
    /// other, never in neither.
    late: Mutex<VecDeque<Late>>,
    /// Reviews whose commands wait, by the host's id for each.
    reviews: Mutex<HashMap<String, Review>>,
    /// reviewRequests sent and not yet answered, by review and client.
    review_acks: Mutex<HashMap<(String, u64), Ack>>,
    sequence: AtomicU64,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Delivery {
    Queued,
    NotConnected,
    Refused,
    /// The app did not answer in time; it may still.
    NoAnswer(Sent),
    /// A code or text file, and no connected app takes them: nothing was sent.
    TooOld,
}

/// An openRequest that went out: its id and the app it went to.
#[derive(Debug, PartialEq, Eq)]
pub struct Sent {
    id: String,
    conn: u64,
}

impl Hub {
    fn next(&self) -> u64 {
        self.sequence.fetch_add(1, Ordering::Relaxed) + 1
    }

    fn join(
        &self,
        conn: u64,
        out: Outbox,
        reviews: bool,
        text: bool,
        pdf: bool,
        label: Option<&str>,
    ) {
        // Never reuse a destination after reconnect or a host restart.
        let mut bytes = [0u8; 16];
        let target = getrandom::fill(&mut bytes)
            .ok()
            .map(|_| format!("{:032x}", u128::from_be_bytes(bytes)));
        let label = label
            .filter(|s| {
                (1..=48).contains(&s.len())
                    && s.bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
            })
            .unwrap_or("client")
            .to_owned();
        let hello = self.next();
        self.apps.lock().unwrap().push(App {
            target,
            label,
            conn,
            hello,
            out: out.clone(),
            reviews,
            text,
            pdf,
        });
        // A client that takes reviews is sent each one already waiting, as the others were.
        if reviews {
            let waiting: Vec<(String, Value)> = self
                .reviews
                .lock()
                .unwrap()
                .iter()
                .map(|(key, review)| (key.clone(), review.request.clone()))
                .collect();
            for (key, request) in waiting {
                self.review_acks
                    .lock()
                    .unwrap()
                    .insert((key, conn), Ack::Joining(out.clone()));
                out.notify(line(request));
            }
        }
    }

    /// The client queued the review: it holds it now, as long as the review still waits.
    fn hold(&self, key: &str, conn: u64, out: Outbox) -> bool {
        match self.reviews.lock().unwrap().get_mut(key) {
            Some(review) => {
                review.holders.push((conn, out));
                true
            }
            None => false,
        }
    }

    /// How many apps have said hello and are still connected.
    pub fn apps(&self) -> usize {
        self.apps.lock().unwrap().len()
    }

    /// For the private command socket only. No tokens, paths or peer addresses.
    pub fn clients(&self) -> Vec<Value> {
        self.apps
            .lock()
            .unwrap()
            .iter()
            .filter_map(|app| {
                let id = app.target.as_ref()?;
                Some(json!({"id":id,"label":app.label,"textFiles":app.text,"pdfFiles":app.pdf}))
            })
            .collect()
    }

    fn leave(&self, conn: u64) {
        self.apps.lock().unwrap().retain(|app| app.conn != conn);
        // A review ends with no verdict when the last client that held it goes; its command is told the connection was lost.
        self.reviews.lock().unwrap().retain(|_, review| {
            let held = review.holders.iter().any(|(c, _)| *c == conn);
            review.holders.retain(|(c, _)| *c != conn);
            if held && review.holders.is_empty() {
                let _ = review.events.send(Event::AppGone);
                return false;
            }
            true
        });
        // Dropping these wakes a review request waiting on this client.
        self.review_acks
            .lock()
            .unwrap()
            .retain(|(_, c), _| *c != conn);
        // Dropping the senders wakes any request waiting on this app.
        self.pending
            .lock()
            .unwrap()
            .retain(|_, (owner, _)| *owner != conn);
    }

    /// Passes an answer to the request waiting for it. An app that queued a request after the
    /// host stopped waiting and kept it: returns the kept entry's id, to take it off the list.
    fn answer(&self, conn: u64, id: &Value, message: Value) -> Option<String> {
        let id = id.as_str()?;
        let ack = self
            .review_acks
            .lock()
            .unwrap()
            .remove(&(id.to_string(), conn));
        match ack {
            Some(Ack::First(waiter, out)) => {
                if message.get("queued") == Some(&json!(true)) {
                    self.hold(id, conn, out);
                }
                let _ = waiter.send(message);
                return None;
            }
            Some(Ack::Joining(out)) => {
                if message.get("queued") == Some(&json!(true)) && !self.hold(id, conn, out.clone())
                {
                    // It ended while this client was deciding.
                    out.notify(line(
                        json!({"v": VERSION, "op": "reviewWithdrawn", "request": id, "why": "withdrawn"}),
                    ));
                }
                return None;
            }
            None => {}
        }
        let mut pending = self.pending.lock().unwrap();
        if pending.get(id).is_some_and(|(owner, _)| *owner == conn) {
            let (_, waiter) = pending.remove(id).unwrap();
            let _ = waiter.send(message);
            return None;
        }
        let mut late = self.late.lock().unwrap();
        drop(pending);
        let at = late
            .iter()
            .position(|l| l.id == id && l.conn == conn && !l.queued)?;
        if message.get("queued") != Some(&json!(true)) {
            late.remove(at);
            return None;
        }
        match late[at].entry.clone() {
            Some(entry) => {
                late.remove(at);
                Some(entry)
            }
            // Not kept yet: `kept_late` takes it off as soon as it is.
            None => {
                late[at].queued = true;
                None
            }
        }
    }

    /// Records the entry kept for a request the app did not answer. True when the app queued it
    /// meanwhile, so the entry should come off the list again.
    pub fn kept_late(&self, sent: &Sent, entry: &str) -> bool {
        let mut late = self.late.lock().unwrap();
        let Some(at) = late
            .iter()
            .position(|l| l.id == sent.id && l.conn == sent.conn)
        else {
            return false;
        };
        if late[at].queued {
            late.remove(at);
            return true;
        }
        late[at].entry = Some(entry.to_string());
        false
    }

    /// Forgets a request whose entry could not be kept.
    pub fn not_kept(&self, sent: &Sent) {
        self.late
            .lock()
            .unwrap()
            .retain(|l| !(l.id == sent.id && l.conn == sent.conn));
    }

    /// Sends an event to every app that has said hello.
    pub fn broadcast(&self, text: &str) {
        for app in self.apps.lock().unwrap().iter() {
            app.out.notify(text.to_string());
        }
    }

    /// Sends a reviewRequest to every client that said it takes reviews, and waits briefly for their answers. Returns
    /// the host's id for the review, held by each client that queued it; `events` hears the first verdict, or the last
    /// holder's no verdict. Nothing is kept anywhere else, and a client that does not take reviews is sent nothing.
    pub fn review_request(
        &self,
        mut request: Value,
        events: mpsc::Sender<Event>,
    ) -> Result<String, &'static str> {
        let (any, takers): (bool, Vec<(u64, Outbox)>) = {
            let apps = self.apps.lock().unwrap();
            let takers = apps
                .iter()
                .filter(|app| app.reviews)
                .map(|app| (app.conn, app.out.clone()))
                .collect();
            (!apps.is_empty(), takers)
        };
        if !any {
            return Err("not_connected");
        }
        if takers.is_empty() {
            return Err("reviews_unsupported");
        }
        let id = format!("h{}", self.next());
        request["v"] = json!(VERSION);
        request["id"] = json!(id);
        request["op"] = json!("reviewRequest");
        {
            let mut reviews = self.reviews.lock().unwrap();
            if reviews.len() >= reviews::MAX_REVIEWS {
                return Err("too_many");
            }
            reviews.insert(
                id.clone(),
                Review {
                    holders: vec![],
                    request: request.clone(),
                    events,
                },
            );
        }
        let mut asked = vec![];
        for (conn, out) in takers {
            let (send, receive): (Sender<Value>, Receiver<Value>) = mpsc::channel();
            self.review_acks
                .lock()
                .unwrap()
                .insert((id.clone(), conn), Ack::First(send, out.clone()));
            if out.notify(line(request.clone())) {
                asked.push((conn, out, receive));
            } else {
                self.review_acks.lock().unwrap().remove(&(id.clone(), conn));
            }
        }
        let deadline = std::time::Instant::now() + ACK_WAIT;
        let mut codes = vec![];
        let mut slow = vec![];
        for (conn, out, receive) in asked {
            match receive
                .recv_timeout(deadline.saturating_duration_since(std::time::Instant::now()))
            {
                // Held already, when its answer was read.
                Ok(answer) if answer.get("queued") == Some(&json!(true)) => {}
                Ok(answer) => codes.push(match answer["error"]["code"].as_str() {
                    Some("too_many") => "too_many",
                    _ => "refused",
                }),
                Err(RecvTimeoutError::Timeout) => {
                    codes.push("no_answer");
                    slow.push((conn, out));
                }
                Err(RecvTimeoutError::Disconnected) => codes.push("not_connected"),
            }
        }
        let held = self
            .reviews
            .lock()
            .unwrap()
            .get(&id)
            .is_some_and(|review| !review.holders.is_empty());
        {
            // A client slow to answer may still queue it, and then holds it as the others do.
            let mut acks = self.review_acks.lock().unwrap();
            for (conn, out) in slow {
                if let Some(ack) = acks.get_mut(&(id.clone(), conn)) {
                    *ack = Ack::Joining(out);
                }
            }
        }
        if held {
            return Ok(id);
        }
        // Every client it was sent to, slow or connected since, is told it was withdrawn.
        self.close_review(&id, None, "withdrawn");
        Err(if codes.contains(&"no_answer") {
            "no_answer"
        } else if !codes.is_empty() && codes.iter().all(|c| *c == "too_many") {
            "too_many"
        } else if codes.contains(&"refused") || codes.contains(&"too_many") {
            "refused"
        } else {
            "not_connected"
        })
    }

    /// Passes a client's answer to the review its command waits for. A no verdict from one of several holders ends
    /// the review for that client only. False when the client holds no such review.
    fn review_event(&self, conn: u64, key: &str, event: Event) -> bool {
        let mut reviews = self.reviews.lock().unwrap();
        let Some(review) = reviews
            .get_mut(key)
            .filter(|review| review.holders.iter().any(|(c, _)| *c == conn))
        else {
            return false;
        };
        if let Event::Done { answer, .. } = &event {
            if review.holders.len() > 1 {
                review.holders.retain(|(c, _)| *c != conn);
                drop(reviews);
                answer.reply_done();
                return true;
            }
        }
        match review.events.send(event) {
            Ok(()) => true,
            Err(mpsc::SendError(Event::Verdict { answer, .. } | Event::Done { answer, .. })) => {
                drop(reviews);
                answer.out.send(error(&answer.id, "no_review"));
                true
            }
            Err(_) => false,
        }
    }

    /// The review is over for every client it was sent to but `except`, each told why: `answered` when another
    /// client gave the verdict, `withdrawn` or `timeout` when the command stopped waiting. That is every holder and
    /// every client that was sent it and has not yet said whether it queued it. Their bars go.
    pub fn close_review(&self, key: &str, except: Option<u64>, why: &str) {
        let review = self.reviews.lock().unwrap().remove(key);
        let mut told: Vec<(u64, Outbox)> = review.map(|r| r.holders).unwrap_or_default();
        self.review_acks.lock().unwrap().retain(|(k, conn), ack| {
            if k != key {
                return true;
            }
            if let Ack::Joining(out) = ack {
                told.push((*conn, out.clone()));
            }
            false
        });
        for (conn, out) in told {
            if Some(conn) != except {
                out.notify(line(
                    json!({"v": VERSION, "op": "reviewWithdrawn", "request": key, "why": why}),
                ));
            }
        }
    }

    /// The command stopped waiting, or its time ran out: every holder is told, and takes the review off its window.
    pub fn withdraw_review(&self, key: &str, why: &str) {
        self.close_review(key, None, why);
    }

    /// Select once. A targeted request may never use a replacement connection.
    pub fn open_request(
        &self,
        mut request: Map<String, Value>,
        path: &Path,
        target: Option<&str>,
    ) -> Delivery {
        let chosen = {
            let apps = self.apps.lock().unwrap();
            if apps.is_empty()
                || target
                    .is_some_and(|id| !apps.iter().any(|app| app.target.as_deref() == Some(id)))
            {
                return Delivery::NotConnected;
            }
            apps.iter()
                .filter(|app| target.is_none() || app.target.as_deref() == target)
                .filter(|app| accepts(path, app.text, app.pdf))
                .max_by_key(|app| app.hello)
                .map(|app| (app.conn, app.out.clone()))
        };
        let Some((conn, out)) = chosen else {
            return Delivery::TooOld;
        };
        let id = format!("h{}", self.next());
        let (send, receive): (Sender<Value>, Receiver<Value>) = mpsc::channel();
        self.pending
            .lock()
            .unwrap()
            .insert(id.clone(), (conn, send));
        request.insert("v".into(), json!(VERSION));
        request.insert("id".into(), json!(id));
        request.insert("op".into(), json!("openRequest"));
        let delivery = if !out.notify(line(Value::Object(request))) {
            Delivery::NotConnected
        } else {
            match receive.recv_timeout(ACK_WAIT) {
                Ok(answer) if answer.get("queued") == Some(&json!(true)) => Delivery::Queued,
                Ok(_) => Delivery::Refused,
                Err(RecvTimeoutError::Timeout) => {
                    let mut pending = self.pending.lock().unwrap();
                    if pending.remove(&id).is_some() {
                        if target.is_some() {
                            return Delivery::NoAnswer(Sent { id, conn });
                        }
                        // From here a late answer finds it in `late` instead.
                        let mut late = self.late.lock().unwrap();
                        if late.len() >= MAX_LATE {
                            late.pop_front();
                        }
                        late.push_back(Late {
                            id: id.clone(),
                            conn,
                            entry: None,
                            queued: false,
                        });
                        Delivery::NoAnswer(Sent {
                            id: id.clone(),
                            conn,
                        })
                    } else {
                        // Answered as the wait ran out.
                        match receive.try_recv() {
                            Ok(answer) if answer.get("queued") == Some(&json!(true)) => {
                                Delivery::Queued
                            }
                            Ok(_) => Delivery::Refused,
                            Err(_) => Delivery::NotConnected,
                        }
                    }
                }
                Err(RecvTimeoutError::Disconnected) => Delivery::NotConnected,
            }
        };
        self.pending.lock().unwrap().remove(&id);
        delivery
    }
}

/// Serves one app connection until it ends. `authenticated` runs once, after a good `hello`.
pub fn serve(
    host: &Host,
    input: impl Read,
    output: impl Write + Send + 'static,
    authenticated: impl FnOnce(),
) {
    serve_gated(host, input, output, authenticated, None);
}

/// `serve`, with a gate in place of the host's token when the connection came from the tailnet.
pub fn serve_gated(
    host: &Host,
    input: impl Read,
    mut output: impl Write + Send + 'static,
    authenticated: impl FnOnce(),
    gate: Option<&dyn Gate>,
) {
    let conn = host.hub.next();
    let out = Outbox::default();
    let writer = {
        let out = out.clone();
        thread::spawn(move || out.drain(&mut output))
    };
    // Leaves the hub even if handling a message panics, so a dead connection never receives requests.
    struct Leave<'a>(&'a Hub, u64);
    impl Drop for Leave<'_> {
        fn drop(&mut self) {
            self.0.leave(self.1);
        }
    }
    let leaving = Leave(&host.hub, conn);
    let mut input = BufReader::new(input);
    let mut session = Session {
        host,
        conn,
        out: out.clone(),
        watches: Watches::new(Arc::clone(&host.root), out.clone()),
        authenticated: Some(authenticated),
        text: false,
        pdf: false,
        gate,
        paired: None,
        inbox: None,
    };
    loop {
        let text = match read_line(&mut input, MAX_LINE) {
            Ok(Line::Text(text)) => text,
            Ok(Line::TooLong) => {
                out.send(error(&Value::Null, "too_long"));
                break;
            }
            Ok(Line::End) | Err(_) => break,
        };
        // Blank lines are skipped, but not before hello, where they could hold a slot open.
        if session.greeted() && text.iter().all(u8::is_ascii_whitespace) {
            continue;
        }
        if !session.handle(&text) {
            break;
        }
    }
    drop(leaving);
    drop(session);
    // Let the last answer, such as a refused token, reach the app before the caller closes the
    // connection.
    out.close();
    let _ = writer.join();
}

struct Session<'a, F: FnOnce()> {
    host: &'a Host,
    conn: u64,
    out: Outbox,
    watches: Watches,
    authenticated: Option<F>,
    /// The client said `textFiles` in its hello: it is served code and other text files too.
    text: bool,
    pdf: bool,
    gate: Option<&'a dyn Gate>,
    /// The device a `pair` on this connection made: its next `hello` needs no token.
    paired: Option<(Credential, bool)>,
    inbox: Option<Credential>,
}

impl<F: FnOnce()> Session<'_, F> {
    fn greeted(&self) -> bool {
        self.authenticated.is_none()
    }

    fn send(&self, text: String) {
        self.out.send(text);
    }

    /// Answers one message; false ends the connection.
    fn handle(&mut self, text: &[u8]) -> bool {
        let Ok(Value::Object(message)) = serde_json::from_slice::<Value>(text) else {
            if !self.greeted() {
                return false;
            }
            self.send(error(&Value::Null, "bad_request"));
            return true;
        };
        let id = message.get("id").cloned().unwrap_or(Value::Null);
        if message.get("v") != Some(&json!(VERSION)) {
            self.send(error(&id, "unsupported_version"));
            return self.greeted();
        }
        let op = message.get("op").and_then(Value::as_str);
        if !self.greeted() {
            if matches!(op, Some("pair" | "inboxPair"))
                && self.gate.is_some()
                && self.paired.is_none()
            {
                return self.pair(&id, &message, op == Some("inboxPair"));
            }
            return match op {
                Some("hello") => self.hello(&id, &message, false),
                // An old host closes the connection before registering this client for live opens.
                Some("inboxHello") if self.gate.is_some() && !id.is_null() => {
                    self.hello(&id, &message, true)
                }
                _ => false,
            };
        }
        if let Some(device) = &self.inbox {
            if id.is_null() {
                self.send(error(&id, "bad_request"));
                return true;
            }
            self.send(match crate::inbox::request(self.host, device, &message) {
                Ok(fields) => reply(&id, object(fields)),
                Err(code) => error(&id, code),
            });
            return true;
        }
        // A review's answer is replied to once its command has it, from the thread that serves the command.
        if matches!(op, Some("reviewVerdict" | "reviewDone")) && !id.is_null() {
            self.review_answer(op == Some("reviewVerdict"), id, &message);
            return true;
        }
        let Some(op) = op else {
            // A message without `op` answers one of the host's own requests.
            if let Some(entry) = self.host.hub.answer(self.conn, &id, Value::Object(message)) {
                // The app queued it after all: it is no longer waiting.
                if self
                    .host
                    .waiting
                    .take(self.host.root.path(), &entry, |_| true)
                    .is_ok_and(|taken| taken.is_some())
                {
                    self.host.hub.broadcast(&waiting_changed());
                }
            }
            return true;
        };
        if id.is_null() {
            self.send(error(&id, "bad_request"));
            return true;
        }
        let path = message
            .get("path")
            .and_then(Value::as_str)
            .map(PathBuf::from);
        let result = match op {
            "ping" => Ok(object(json!({"pong": true}))),
            "hello" => Err(Code::BadRequest.as_str()),
            "open" => self.open(path),
            "read" => self.read(path, message.get("ifHash").and_then(Value::as_str)),
            "image" => self.image(path),
            "pdfChunk" if self.pdf => {
                self.pdf_chunk(path, message.get("offset").and_then(Value::as_u64))
            }
            "list" => self.list(message.get("dir").and_then(Value::as_str)),
            "watch" => self.watch(path, message.get("ifHash").and_then(Value::as_str)),
            "unwatch" => self.unwatch(path),
            "waiting" => self.waiting(),
            "take" => self.take(message.get("entry")),
            "dismiss" => self.dismiss(message.get("entries")),
            "piSessions" => self
                .host
                .pi
                .list(&self.host.root, message.get("path").and_then(Value::as_str)),
            "piSend" => self.host.pi.send(
                &self.host.root,
                message.get("session").and_then(Value::as_str),
                message.get("message"),
            ),
            "piStatus" => self.host.pi.status(
                &self.host.root,
                message.get("session").and_then(Value::as_str),
                message.get("request").and_then(Value::as_str),
            ),
            "piAnswer" => self.host.pi.answer(
                &self.host.root,
                message.get("session").and_then(Value::as_str),
                message.get("request").and_then(Value::as_str),
            ),
            "claudeSessions" => self
                .host
                .claude
                .list(&self.host.root, message.get("path").and_then(Value::as_str)),
            "claudeSend" => self.host.claude.send(&self.host.root, &message),
            "claudeStatus" => self.host.claude.status(&message),
            "claudeAnswer" => self.host.claude.answer(&message),
            _ => Err("unknown_op"),
        };
        self.send(match result {
            Ok(fields) => reply(&id, fields),
            Err(code) => error(&id, code),
        });
        true
    }

    /// A client from the tailnet pairs with a code: a right one makes it a device and gives it its token, a wrong one
    /// ends the connection. Either way one fixed code, so a refusal says nothing of why.
    fn pair(&mut self, id: &Value, message: &Map<String, Value>, inbox: bool) -> bool {
        let Some(gate) = self.gate else {
            return false;
        };
        let text = |name: &str| message.get(name).and_then(Value::as_str).unwrap_or("");
        match gate.pair(text("code"), text("label"), inbox) {
            Ok((token, credential)) => {
                self.send(reply(
                    id,
                    object(json!({"token": token, "label": credential.0})),
                ));
                self.paired = Some((credential, inbox));
                true
            }
            Err(code) => {
                self.send(error(id, code));
                false
            }
        }
    }

    fn hello(&mut self, id: &Value, message: &Map<String, Value>, inbox: bool) -> bool {
        if let Some(gate) = self.gate {
            let credential = match &self.paired {
                Some((credential, kind)) => (*kind == inbox).then(|| credential.clone()),
                None => message
                    .get("token")
                    .and_then(Value::as_str)
                    .and_then(|given| gate.token(given, inbox)),
            };
            let Some(device) = credential.filter(|credential| gate.admit(credential)) else {
                self.send(error(id, Code::Denied.as_str()));
                return false;
            };
            if inbox {
                self.inbox = Some(device);
            }
        } else if let Some(expected) = &self.host.token {
            let given = message.get("token").and_then(Value::as_str).unwrap_or("");
            if !same_token(given.as_bytes(), expected.as_bytes()) {
                self.send(error(id, Code::Denied.as_str()));
                return false;
            }
        }
        if let Some(authenticated) = self.authenticated.take() {
            authenticated();
        }
        if self.inbox.is_some() {
            self.send(reply(
                id,
                object(json!({
                    "version": env!("CARGO_PKG_VERSION"),
                    "protocols": [VERSION], "machine": self.host.machine, "capabilities": ["inbox"],
                })),
            ));
            return true;
        }
        let takes = |name: &str| {
            message
                .get("capabilities")
                .and_then(Value::as_array)
                .is_some_and(|list| list.iter().take(32).any(|c| c == name))
        };
        self.text = takes(TEXT_FILES);
        self.pdf = takes(crate::files::PDF_FILES);
        self.host.hub.join(
            self.conn,
            self.out.clone(),
            takes(REVIEWS),
            self.text,
            self.pdf,
            message.get("clientLabel").and_then(Value::as_str),
        );
        self.send(reply(
            id,
            object(json!({
                "version": env!("CARGO_PKG_VERSION"),
                "protocols": [VERSION],
                "root": self.host.root.path().to_string_lossy(),
                "machine": self.host.machine,
                "maxBytes": MAX_BYTES,
                "capabilities": [pi::CAPABILITY, pi::ANSWERS, REVIEWS, TEXT_FILES, claude::CAPABILITY, crate::files::PDF_FILES],
            })),
        ));
        true
    }

    fn review_answer(&self, verdict: bool, id: Value, message: &Map<String, Value>) {
        let answer = Answer {
            out: self.out.clone(),
            id,
            conn: self.conn,
        };
        let key = message.get("request").and_then(Value::as_str).unwrap_or("");
        let event = if verdict {
            let kind = message.get("verdict").and_then(Value::as_str).unwrap_or("");
            let text = message.get("text").and_then(Value::as_str).unwrap_or("");
            // The same bound and first line as the command holds it to.
            if !crate::cli::verdict_ok(kind, text) {
                return answer.error("bad_request");
            }
            Event::Verdict {
                verdict: kind.to_string(),
                text: text.to_string(),
                answer,
            }
        } else {
            let Some(why) = message
                .get("why")
                .and_then(Value::as_str)
                .and_then(reviews::why)
            else {
                return answer.error("bad_request");
            };
            Event::Done { why, answer }
        };
        let (out, id) = match &event {
            Event::Verdict { answer, .. } | Event::Done { answer, .. } => {
                (answer.out.clone(), answer.id.clone())
            }
            _ => unreachable!(),
        };
        if !self.host.hub.review_event(self.conn, key, event) {
            out.send(error(&id, "no_review"));
        }
    }

    fn open(&self, path: Option<PathBuf>) -> Result<Map<String, Value>, &'static str> {
        let path = self
            .host
            .root
            .document(&path.ok_or("bad_request")?, self.text)
            .map_err(Code::as_str)?;
        let snapshot = self.host.root.snapshot(&path).map_err(Code::as_str)?;
        Ok(object(
            json!({"path": path.to_string_lossy(), "snapshot": snapshot}),
        ))
    }

    fn read(
        &self,
        path: Option<PathBuf>,
        if_hash: Option<&str>,
    ) -> Result<Map<String, Value>, &'static str> {
        let path = self
            .host
            .root
            .opened(&path.ok_or("bad_request")?, self.text)
            .map_err(Code::as_str)?;
        let snapshot = self.host.root.snapshot(&path).map_err(Code::as_str)?;
        if if_hash == Some(snapshot.hash.as_str()) {
            return Ok(object(json!({"unchanged": true})));
        }
        Ok(object(json!({"snapshot": snapshot})))
    }

    fn pdf_chunk(
        &self,
        path: Option<PathBuf>,
        offset: Option<u64>,
    ) -> Result<Map<String, Value>, &'static str> {
        let path = path.ok_or("bad_request")?;
        let offset = offset.ok_or("bad_request")?;
        let (size, revision, bytes) = self
            .host
            .root
            .pdf_chunk(&path, offset, false)
            .map_err(Code::as_str)?;
        Ok(object(
            json!({"path":path, "offset":offset, "size":size, "revision":revision, "data":base64(&bytes)}),
        ))
    }

    /// An image's bytes in base64, in one answer line: at most about 22 MiB for `maxBytes`.
    fn image(&self, path: Option<PathBuf>) -> Result<Map<String, Value>, &'static str> {
        let (path, kind, bytes) = self
            .host
            .root
            .image(&path.ok_or("bad_request")?)
            .map_err(Code::as_str)?;
        Ok(object(json!({
            "path": path.to_string_lossy(),
            "type": kind,
            "data": base64(&bytes),
        })))
    }

    fn list(&self, dir: Option<&str>) -> Result<Map<String, Value>, &'static str> {
        let listing = self
            .host
            .root
            .list(Path::new(dir.ok_or("bad_request")?))
            .map_err(Code::as_str)?;
        let entries: Vec<Value> = listing
            .entries
            .iter()
            .map(|e| json!({"name": e.name, "kind": if e.folder { "folder" } else { "document" }}))
            .collect();
        Ok(object(json!({
            "dir": listing.dir.to_string_lossy(),
            "entries": entries,
            "truncated": listing.truncated,
        })))
    }

    fn watch(
        &mut self,
        path: Option<PathBuf>,
        seen: Option<&str>,
    ) -> Result<Map<String, Value>, &'static str> {
        let path = self
            .host
            .root
            .watchable(&path.ok_or("bad_request")?, self.text)
            .map_err(Code::as_str)?;
        self.watches
            .watch(path, seen.map(str::to_owned))
            .map_err(Code::as_str)?;
        Ok(object(json!({"watching": true})))
    }

    fn unwatch(&mut self, path: Option<PathBuf>) -> Result<Map<String, Value>, &'static str> {
        self.watches.unwatch(&path.ok_or("bad_request")?);
        Ok(object(json!({"watching": false})))
    }

    /// Apply the same capabilities to waiting entries as to live requests.
    fn lists(&self, entry: &waiting::Entry) -> bool {
        accepts(Path::new(&entry.path), self.text, self.pdf)
    }

    /// The requests kept while no app took them, inside this host's root, newest first.
    fn waiting(&self) -> Result<Map<String, Value>, &'static str> {
        let entries = self
            .host
            .waiting
            .list(self.host.root.path())
            .map_err(|_| "unavailable")?;
        let entries: Vec<Value> = entries
            .iter()
            .filter(|entry| self.lists(entry))
            .map(waiting::Entry::listed)
            .collect();
        Ok(object(json!({"entries": entries})))
    }

    /// Takes an entry off the list for every client and returns it whole, stops included.
    fn take(&self, entry: Option<&Value>) -> Result<Map<String, Value>, &'static str> {
        let id = entry_id(entry).ok_or("bad_request")?;
        let taken = self
            .host
            .waiting
            .take(self.host.root.path(), id, |entry| self.lists(entry))
            .map_err(|_| "unavailable")?
            .ok_or(Code::NotFound.as_str())?;
        self.host.hub.broadcast(&waiting_changed());
        Ok(object(json!({"entry": taken.whole()})))
    }

    fn dismiss(&self, entries: Option<&Value>) -> Result<Map<String, Value>, &'static str> {
        let list = entries.and_then(Value::as_array).ok_or("bad_request")?;
        if list.is_empty() || list.len() > waiting::MAX_ENTRIES {
            return Err("bad_request");
        }
        let ids = list
            .iter()
            .map(|v| entry_id(Some(v)).map(str::to_owned))
            .collect::<Option<Vec<String>>>()
            .ok_or("bad_request")?;
        let gone = self
            .host
            .waiting
            .dismiss(self.host.root.path(), &ids)
            .map_err(|_| "unavailable")?;
        if gone > 0 {
            self.host.hub.broadcast(&waiting_changed());
        }
        Ok(object(json!({"dismissed": gone})))
    }
}

/// Standard base64 with padding, as the app decodes it.
pub(crate) fn base64(bytes: &[u8]) -> String {
    use base64::{engine::general_purpose::STANDARD, Engine};
    STANDARD.encode(bytes)
}

/// An entry's id as a client names it: the host made it, so it is short and plain.
fn entry_id(value: Option<&Value>) -> Option<&str> {
    value.and_then(Value::as_str).filter(|id| {
        (1..=waiting::MAX_ID).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lines_are_bounded() {
        let mut input = io::Cursor::new(b"short\n\nlast".to_vec());
        assert!(matches!(read_line(&mut input, 8).unwrap(), Line::Text(t) if t == b"short"));
        assert!(matches!(read_line(&mut input, 8).unwrap(), Line::Text(t) if t.is_empty()));
        assert!(matches!(read_line(&mut input, 8).unwrap(), Line::Text(t) if t == b"last"));
        assert!(matches!(read_line(&mut input, 8).unwrap(), Line::End));
        let mut long = BufReader::with_capacity(4, io::Cursor::new(b"0123456789\n".to_vec()));
        assert!(matches!(read_line(&mut long, 8).unwrap(), Line::TooLong));
        let mut exact = io::Cursor::new(b"01234567\n".to_vec());
        assert!(matches!(read_line(&mut exact, 8).unwrap(), Line::Text(t) if t.len() == 8));
    }

    #[test]
    fn base64_is_standard_and_padded() {
        for (bytes, text) in [
            (&b""[..], ""),
            (b"f", "Zg=="),
            (b"fo", "Zm8="),
            (b"foo", "Zm9v"),
            (b"foob", "Zm9vYg=="),
            (b"\xff\xfe\xfd\x00", "//79AA=="),
        ] {
            assert_eq!(base64(bytes), text);
        }
    }

    #[test]
    fn tokens_compare_whole() {
        assert!(same_token(b"abcd", b"abcd"));
        assert!(!same_token(b"abcd", b"abce"));
        assert!(!same_token(b"abcd", b"abc"));
        assert!(!same_token(b"", b"a"));
    }

    #[test]
    fn open_requests_go_to_the_latest_hello_and_never_wait_long() {
        let hub = Hub::default();
        assert_eq!(
            hub.open_request(Map::new(), Path::new("/a.md"), None),
            Delivery::NotConnected
        );
        let first = Outbox::default();
        let second = Outbox::default();
        hub.join(1, first.clone(), false, false, false, None);
        hub.join(2, second.clone(), false, false, false, None);
        let next = |out: &Outbox| loop {
            if let Some(text) = out.0 .0.lock().unwrap().lines.pop_front() {
                return text;
            }
            thread::sleep(Duration::from_millis(5));
        };
        let answering = thread::scope(|scope| {
            let waiting = scope.spawn(|| hub.open_request(Map::new(), Path::new("/a.md"), None));
            let sent: Value = serde_json::from_str(&next(&second)).unwrap();
            assert_eq!(sent["op"], "openRequest");
            // An answer from another connection is not this app's answer.
            hub.answer(1, &sent["id"], json!({"queued": true}));
            hub.answer(2, &sent["id"], json!({"queued": true}));
            waiting.join().unwrap()
        });
        assert_eq!(answering, Delivery::Queued);
        hub.leave(2);
        let start = std::time::Instant::now();
        assert!(matches!(
            hub.open_request(Map::new(), Path::new("/a.md"), None),
            Delivery::NoAnswer(_)
        ));
        assert!(start.elapsed() < ACK_WAIT + Duration::from_secs(1));
        hub.leave(1);
        assert_eq!(
            hub.open_request(Map::new(), Path::new("/a.md"), None),
            Delivery::NotConnected
        );
        drop(first);
    }

    #[test]
    fn a_late_queued_answer_is_never_lost_between_waiting_and_keeping() {
        let hub = Hub::default();
        let out = Outbox::default();
        hub.join(1, out.clone(), false, false, false, None);
        let unanswered = |hub: &Hub| {
            let Delivery::NoAnswer(sent) = hub.open_request(Map::new(), Path::new("/a.md"), None)
            else {
                panic!("expected no answer");
            };
            out.0 .0.lock().unwrap().lines.clear();
            sent
        };
        // Queued after the wait ran out but before the entry was kept.
        let sent = unanswered(&hub);
        let id = json!(sent.id.clone());
        assert_eq!(hub.answer(1, &id, json!({"queued": true})), None);
        assert!(hub.kept_late(&sent, "e1"), "kept, then taken off again");
        // Queued after the entry was kept.
        let sent = unanswered(&hub);
        assert!(!hub.kept_late(&sent, "e2"));
        let id = json!(sent.id.clone());
        assert_eq!(
            hub.answer(2, &id, json!({"queued": true})),
            None,
            "another app"
        );
        assert_eq!(
            hub.answer(1, &id, json!({"queued": true})),
            Some("e2".into())
        );
        assert_eq!(hub.answer(1, &id, json!({"queued": true})), None, "once");
        // Refused late: the entry stays.
        let sent = unanswered(&hub);
        assert!(!hub.kept_late(&sent, "e3"));
        assert_eq!(
            hub.answer(1, &json!(sent.id), json!({"queued": false})),
            None
        );
    }

    #[test]
    fn the_outbox_waits_on_bytes_and_ends_when_closed() {
        let out = Outbox::default();
        let big = "x".repeat(OUTBOX_BYTES);
        assert!(out.send(big.clone()));
        // A second large answer waits for the first to be written.
        let waiting = {
            let out = out.clone();
            thread::spawn(move || out.send("y".repeat(10)))
        };
        thread::sleep(Duration::from_millis(100));
        assert!(!waiting.is_finished());
        assert!(out.notify("event".into()), "events never wait");
        let mut written = Vec::new();
        let draining = {
            let out = out.clone();
            thread::spawn(move || {
                out.drain(&mut written);
                written
            })
        };
        assert!(waiting.join().unwrap());
        out.close();
        let written = draining.join().unwrap();
        assert_eq!(written.len(), OUTBOX_BYTES + 5 + 10);
        assert!(!out.send("late".into()));
    }
}
