//! The private Unix socket between the host's `sidelit` command and the running host.
use crate::{
    protocol::{line, read_line, waiting_changed, Delivery, Host, Line, VERSION},
    waiting::Stop,
};
use serde_json::{json, Map, Value};
use std::{
    env, fs, io,
    io::{BufReader, Write},
    os::unix::{
        fs::{DirBuilderExt, FileTypeExt, MetadataExt, OpenOptionsExt, PermissionsExt},
        io::AsRawFd,
        net::{UnixListener, UnixStream},
    },
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicUsize, Ordering},
        mpsc::{self, RecvTimeoutError},
        Arc,
    },
    thread,
    time::Duration,
};

// Twenty stops of 300 and 500 characters, each up to four bytes, with room for JSON.
pub const MAX_REQUEST: usize = 256 * 1024;
const MAX_CLIENTS: usize = 8;
// The command never waits longer than this for the host, which itself waits at most ACK_WAIT.
pub const COMMAND_WAIT: Duration = Duration::from_secs(5);

fn uid() -> u32 {
    unsafe { libc::getuid() }
}

/// `$XDG_RUNTIME_DIR/sidelit`, or `sidelit-<uid>` in the temporary folder when there is none.
pub fn folder() -> PathBuf {
    match env::var_os("XDG_RUNTIME_DIR").map(PathBuf::from) {
        Some(dir) if dir.is_absolute() => dir.join("sidelit"),
        _ => env::temp_dir().join(format!("sidelit-{}", uid())),
    }
}

pub fn socket() -> PathBuf {
    folder().join("host.sock")
}

/// The folder must be a real folder, ours, and closed to everyone else. The fallback lives in a
/// shared temporary folder, where someone else could have made it first.
pub fn private(dir: &Path) -> Result<(), &'static str> {
    let meta = fs::symlink_metadata(dir).map_err(|_| "missing")?;
    if !meta.file_type().is_dir() || meta.uid() != uid() || meta.mode() & 0o077 != 0 {
        return Err("not private");
    }
    Ok(())
}

pub struct Bound {
    pub listener: UnixListener,
    path: PathBuf,
    identity: (u64, u64),
}

impl Bound {
    /// Removes the socket, unless a newer host has taken its place.
    pub fn remove(&self) {
        if fs::symlink_metadata(&self.path).is_ok_and(|m| (m.dev(), m.ino()) == self.identity) {
            let _ = fs::remove_file(&self.path);
        }
    }
}

/// Binds the socket. A host that starts later takes the socket over, so the command reaches the
/// newest host; an older one keeps its app connections but no longer receives requests.
pub fn bind() -> Result<Bound, &'static str> {
    let path = socket();
    let dir = path.parent().ok_or("no folder")?;
    made_private(dir)?;
    match fs::symlink_metadata(&path) {
        Ok(meta) if meta.file_type().is_socket() => {
            fs::remove_file(&path).map_err(|_| "cannot replace the old socket")?
        }
        Ok(_) => return Err("something other than a socket is in the socket's place"),
        Err(_) => {}
    }
    let listener = UnixListener::bind(&path).map_err(|_| "cannot open the socket")?;
    fs::set_permissions(&path, fs::Permissions::from_mode(0o600))
        .map_err(|_| "cannot set the socket's permissions")?;
    let meta = fs::symlink_metadata(&path).map_err(|_| "cannot open the socket")?;
    Ok(Bound {
        listener,
        path,
        identity: (meta.dev(), meta.ino()),
    })
}

/// The socket folder, made private if it is not there, and refused when it is there but not private.
fn made_private(dir: &Path) -> Result<(), &'static str> {
    match fs::DirBuilder::new().mode(0o700).create(dir) {
        Ok(()) => {}
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
        Err(_) => return Err("cannot make the socket folder"),
    }
    private(dir).map_err(|_| "the socket folder is not private")
}

/// The lock a host in the background takes before it looks for a running host, and holds for its life, so two
/// started at once cannot both find none and the second take the socket from the first. Not state: it holds
/// nothing, and the system lets it go when the host ends.
pub const START_LOCK: &str = "host.lock";

pub enum Started {
    Locked(fs::File),
    /// Another host in the background is starting or running.
    Busy,
    Failed(&'static str),
}

/// Takes the start lock, waiting at most `wait` for a host that is starting to finish.
pub fn start_lock(wait: Duration) -> Started {
    let path = socket();
    let Some(dir) = path.parent() else {
        return Started::Failed("no folder");
    };
    if let Err(reason) = made_private(dir) {
        return Started::Failed(reason);
    }
    let Ok(file) = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(dir.join(START_LOCK))
    else {
        return Started::Failed("cannot open the start lock in the socket folder");
    };
    let ours = file
        .metadata()
        .is_ok_and(|m| m.file_type().is_file() && m.uid() == uid() && m.mode() & 0o077 == 0);
    if !ours {
        return Started::Failed("the start lock in the socket folder is not private");
    }
    let deadline = std::time::Instant::now() + wait;
    loop {
        if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } == 0 {
            return Started::Locked(file);
        }
        if std::time::Instant::now() >= deadline {
            return Started::Busy;
        }
        thread::sleep(Duration::from_millis(50));
    }
}

/// Writes this process's id into the start lock it holds, one line, so that `stop` and `doctor` can find a host in
/// the background that the socket no longer reaches (a plain `serve` took the socket over). Not state: it is read
/// only while the lock is held, and a host that is not running is never named by it.
pub fn name_in_lock(lock: std::os::unix::io::RawFd) {
    let line = format!("{}\n", std::process::id());
    unsafe {
        if libc::ftruncate(lock, 0) == 0 {
            let _ = libc::pwrite(lock, line.as_ptr().cast(), line.len(), 0);
        }
    }
}

/// What the start lock says about a host in the background.
#[derive(Debug, PartialEq)]
pub enum Behind {
    /// No process holds the lock, so no host started with `--detach` runs; the file says nothing.
    None,
    /// A process of this user's holds the lock and its id is the one the file names.
    Host(i32),
    /// The lock is held, but the file does not name a process of this user's.
    Unknown,
}

/// The host in the background that holds the start lock, whether or not it still holds the socket. The lock file
/// is opened as `start_lock` opens it (never a link, a regular file of this user's, private), but never created,
/// and its process id is read only when the lock cannot be taken: when it can, no such host runs, it is released
/// at once, and whatever the file says is ignored.
pub fn behind() -> Behind {
    let path = socket();
    let Some(dir) = path.parent() else {
        return Behind::None;
    };
    if private(dir).is_err() {
        return Behind::None;
    }
    let Ok(mut file) = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(dir.join(START_LOCK))
    else {
        return Behind::None;
    };
    let ours = file
        .metadata()
        .is_ok_and(|m| m.file_type().is_file() && m.uid() == uid() && m.mode() & 0o077 == 0);
    if !ours {
        return Behind::None;
    }
    if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } == 0 {
        // Free: released as the file closes.
        return Behind::None;
    }
    let mut line = String::new();
    let _ = std::io::Read::read_to_string(&mut std::io::Read::take(&mut file, 32), &mut line);
    match line.trim().parse::<i32>() {
        Ok(pid)
            if pid > 1 && pid as u32 != std::process::id() && process_uid(pid) == Some(uid()) =>
        {
            Behind::Host(pid)
        }
        _ => Behind::Unknown,
    }
}

/// The process that listens on a Unix socket this process connected to, from the system's record of the peer.
#[cfg(any(target_os = "linux", target_os = "android"))]
pub fn peer_pid(stream: &UnixStream) -> io::Result<i32> {
    let mut cred: libc::ucred = unsafe { std::mem::zeroed() };
    let mut len = std::mem::size_of::<libc::ucred>() as libc::socklen_t;
    let result = unsafe {
        libc::getsockopt(
            stream.as_raw_fd(),
            libc::SOL_SOCKET,
            libc::SO_PEERCRED,
            (&mut cred as *mut libc::ucred).cast(),
            &mut len,
        )
    };
    if result != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(cred.pid)
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
pub fn peer_pid(stream: &UnixStream) -> io::Result<i32> {
    let mut pid: libc::pid_t = 0;
    let mut len = std::mem::size_of::<libc::pid_t>() as libc::socklen_t;
    let result = unsafe {
        libc::getsockopt(
            stream.as_raw_fd(),
            libc::SOL_LOCAL,
            libc::LOCAL_PEERPID,
            (&mut pid as *mut libc::pid_t).cast(),
            &mut len,
        )
    };
    if result != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(pid)
}

#[cfg(not(any(
    target_os = "linux",
    target_os = "android",
    target_os = "macos",
    target_os = "ios"
)))]
pub fn peer_pid(_: &UnixStream) -> io::Result<i32> {
    Err(io::Error::from(io::ErrorKind::Unsupported))
}

/// Whether a process has ended: the system knows no such process, or it has ended and waits only to be reaped.
pub fn gone(pid: i32) -> bool {
    if unsafe { libc::kill(pid, 0) } != 0 {
        return io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH);
    }
    zombie(pid)
}

#[cfg(target_os = "linux")]
fn zombie(pid: i32) -> bool {
    // The state follows the name, which is in parentheses and may hold anything.
    fs::read_to_string(format!("/proc/{pid}/stat"))
        .ok()
        .and_then(|stat| {
            let after = &stat[stat.rfind(')')? + 1..];
            after.split_whitespace().next().map(|state| state == "Z")
        })
        .unwrap_or(false)
}

#[cfg(target_os = "macos")]
fn zombie(pid: i32) -> bool {
    // macOS gives no information about a process that has ended and is not yet reaped: the question fails with "no
    // such process" although a signal can still be addressed to it. `gone` asks only after that signal succeeded.
    let mut info: libc::proc_bsdinfo = unsafe { std::mem::zeroed() };
    let size = std::mem::size_of::<libc::proc_bsdinfo>() as libc::c_int;
    let got = unsafe {
        libc::proc_pidinfo(
            pid,
            libc::PROC_PIDTBSDINFO,
            0,
            (&mut info as *mut libc::proc_bsdinfo).cast(),
            size,
        )
    };
    if got == size {
        return info.pbi_status == libc::SZOMB;
    }
    io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH)
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
fn zombie(_: i32) -> bool {
    false
}

#[cfg(target_os = "macos")]
fn bsd_info(pid: i32) -> Option<libc::proc_bsdinfo> {
    let mut info: libc::proc_bsdinfo = unsafe { std::mem::zeroed() };
    let size = std::mem::size_of::<libc::proc_bsdinfo>() as libc::c_int;
    let got = unsafe {
        libc::proc_pidinfo(
            pid,
            libc::PROC_PIDTBSDINFO,
            0,
            (&mut info as *mut libc::proc_bsdinfo).cast(),
            size,
        )
    };
    (got == size).then_some(info)
}

/// The user a running process belongs to.
#[cfg(target_os = "linux")]
pub fn process_uid(pid: i32) -> Option<u32> {
    fs::metadata(format!("/proc/{pid}")).ok().map(|m| m.uid())
}

#[cfg(target_os = "macos")]
pub fn process_uid(pid: i32) -> Option<u32> {
    bsd_info(pid).map(|info| info.pbi_uid)
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
pub fn process_uid(_: i32) -> Option<u32> {
    None
}

/// The process id of the host that holds the private socket, as the system knows the socket's peer: the same
/// folder and privacy checks as every command, and a peer of this user's only. Sends the host nothing.
pub fn host_pid() -> Result<i32, Outcome> {
    let path = socket();
    let Some(dir) = path.parent() else {
        return Err(Outcome::NoHost);
    };
    match private(dir) {
        Ok(()) => {}
        Err("missing") => return Err(Outcome::NoHost),
        Err(_) => return Err(Outcome::NotPrivate),
    }
    let Ok(stream) = UnixStream::connect(&path) else {
        return Err(Outcome::NoHost);
    };
    if !peer_uid(&stream).is_ok_and(|peer| peer == uid()) {
        return Err(Outcome::NotPrivate);
    }
    peer_pid(&stream).map_err(|_| Outcome::NoAnswer)
}

#[cfg(any(target_os = "linux", target_os = "android"))]
pub fn peer_uid(stream: &UnixStream) -> io::Result<u32> {
    let mut cred: libc::ucred = unsafe { std::mem::zeroed() };
    let mut len = std::mem::size_of::<libc::ucred>() as libc::socklen_t;
    let result = unsafe {
        libc::getsockopt(
            stream.as_raw_fd(),
            libc::SOL_SOCKET,
            libc::SO_PEERCRED,
            (&mut cred as *mut libc::ucred).cast(),
            &mut len,
        )
    };
    if result != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(cred.uid)
}

#[cfg(not(any(target_os = "linux", target_os = "android")))]
pub fn peer_uid(stream: &UnixStream) -> io::Result<u32> {
    let mut uid: libc::uid_t = 0;
    let mut gid: libc::gid_t = 0;
    if unsafe { libc::getpeereid(stream.as_raw_fd(), &mut uid, &mut gid) } != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(uid)
}

pub fn serve(bound: &Bound, host: Arc<Host>) {
    let clients = Arc::new(AtomicUsize::new(0));
    for stream in bound.listener.incoming() {
        let Ok(stream) = stream else {
            thread::sleep(Duration::from_millis(100));
            continue;
        };
        if !peer_uid(&stream).is_ok_and(|peer| peer == uid()) {
            continue;
        }
        if clients.fetch_add(1, Ordering::SeqCst) >= MAX_CLIENTS {
            clients.fetch_sub(1, Ordering::SeqCst);
            continue;
        }
        let host = Arc::clone(&host);
        struct Slot(Arc<AtomicUsize>);
        impl Drop for Slot {
            fn drop(&mut self) {
                self.0.fetch_sub(1, Ordering::SeqCst);
            }
        }
        // Reserve before spawning so a failed spawn releases the slot too.
        let slot = Slot(Arc::clone(&clients));
        let _ = thread::Builder::new().spawn(move || {
            // Bound request receipt even for slow senders. A review or a validated
            // snapshot request has a separate deadline once the command arrives.
            // Dropping the sender immediately releases the watchdog and its
            // descriptor, even when many short commands arrive in one burst.
            let (deadline, change) = mpsc::channel();
            let Ok(watchdog) = stream.try_clone() else {
                return;
            };
            let timer = thread::Builder::new().spawn(move || {
                let outcome = match change.recv_timeout(COMMAND_WAIT) {
                    Ok(()) => change.recv_timeout(crate::snapshot::TRANSFER_WAIT),
                    Err(error) => Err(error),
                };
                if matches!(outcome, Err(RecvTimeoutError::Timeout)) {
                    let _ = watchdog.shutdown(std::net::Shutdown::Both);
                }
            });
            if timer.is_err() {
                return;
            }
            let _ = stream.set_read_timeout(Some(COMMAND_WAIT));
            let _ = stream.set_write_timeout(Some(COMMAND_WAIT));
            match request(&host, &stream) {
                Handled::Answer(answer) => {
                    let _ = (&stream).write_all(line(answer).as_bytes());
                }
                Handled::Snapshot(path) => {
                    if deadline.send(()).is_err() {
                        return;
                    }
                    crate::snapshot::serve(&host, &stream, &path);
                    // End a refused or partial snapshot even while the watchdog holds its descriptor.
                    let _ = stream.shutdown(std::net::Shutdown::Write);
                }
                Handled::Review(message) => {
                    // Reviews are bounded by their own count, not by the command's slots.
                    drop(deadline);
                    drop(slot);
                    let _ = stream.set_read_timeout(None);
                    crate::reviews::serve(&host, stream, &message);
                }
            }
        });
    }
}

enum Handled {
    Answer(Value),
    Snapshot(String),
    /// A review: served for as long as its command waits.
    Review(Map<String, Value>),
}

fn request(host: &Host, stream: &UnixStream) -> Handled {
    let failed = |code: &str| Handled::Answer(json!({"v": VERSION, "error": {"code": code}}));
    // The command writes nothing more until it is answered, so nothing past this line is read here.
    let text = match read_line(&mut BufReader::new(stream), MAX_REQUEST) {
        Ok(Line::Text(text)) => text,
        _ => return failed("bad_request"),
    };
    let Ok(Value::Object(message)) = serde_json::from_slice::<Value>(&text) else {
        return failed("bad_request");
    };
    if message.get("v") != Some(&json!(VERSION)) {
        return failed("bad_request");
    }
    if matches!(
        message.get("op").and_then(Value::as_str),
        Some("issueSnapshot" | "redeemSnapshot")
    ) {
        return crate::snapshot::ticket(host, &message)
            .map(Handled::Answer)
            .unwrap_or_else(|| failed("denied"));
    }
    if message.get("op") == Some(&json!("refreshSnapshot")) {
        return crate::snapshot::refresh(host, &message)
            .map(Handled::Answer)
            .unwrap_or_else(|| failed("denied"));
    }
    if message.get("op") == Some(&json!("snapshot")) {
        return match message.get("path").and_then(Value::as_str) {
            Some(path) => Handled::Snapshot(path.to_owned()),
            None => failed("bad_request"),
        };
    }
    if message.get("op") == Some(&json!("review")) {
        return Handled::Review(message);
    }
    Handled::Answer(answer(host, message))
}

fn answer(host: &Host, message: Map<String, Value>) -> Value {
    let failed = |code: &str| json!({"v": VERSION, "error": {"code": code}});
    if message.get("op") == Some(&json!("listening")) {
        // Only this user reaches the socket, and this user can already read the host's memory.
        return match (&host.token, host.port) {
            (Some(token), Some(port)) => json!({
                "v": VERSION, "port": port, "token": token, "version": env!("CARGO_PKG_VERSION"),
            }),
            _ => failed("not_listening"),
        };
    }
    // For `sidelit-host doctor`: whether a host runs here, its version, how many apps it has, its process id, and
    // whether it runs in the background.
    if message.get("op") == Some(&json!("status")) {
        return json!({"v": VERSION, "version": env!("CARGO_PKG_VERSION"), "apps": host.hub.apps(),
            "pid": std::process::id(), "detached": host.detached, "tailnet": host.tailnet.status()});
    }
    // `sidelit-host pair`: a one-time code for a device, only while this host listens on the tailnet.
    if message.get("op") == Some(&json!("pair")) {
        return match host.tailnet.issue_code(std::time::Instant::now()) {
            Ok((code, name, port)) => {
                json!({"v": VERSION, "code": code, "name": name, "port": port})
            }
            Err(code) => {
                json!({"v": VERSION, "error": {"code": code, "reason": host.tailnet.status()["reason"]}})
            }
        };
    }
    // `sidelit-host unpair` and `setup --tailnet --remove`: end the connections of a device that is no longer paired.
    if message.get("op") == Some(&json!("tailnetDrop")) {
        return json!({"v": VERSION, "dropped": host.tailnet.reap()});
    }
    if let Some(op @ ("inboxSend" | "inboxStatus")) = message.get("op").and_then(Value::as_str) {
        return crate::inbox::local_request(host, op, &message).unwrap_or_else(failed);
    }
    // A distinct operation ensures an older host cannot silently ignore a target.
    let target = match message.get("op").and_then(Value::as_str) {
        Some("clients") => return json!({"v": VERSION, "clients":host.hub.clients()}),
        Some("open") if !message.contains_key("target") => None,
        Some("openTarget") => match message.get("target").and_then(Value::as_str) {
            Some(id) if crate::protocol::valid_target(id) => Some(id),
            _ => return failed("bad_request"),
        },
        _ => return failed("bad_request"),
    };
    let Some(path) = message.get("path").and_then(Value::as_str) else {
        return failed("bad_request");
    };
    // The command checked the path as its own user sees it; check again against this host's root.
    let path = match host.root.document(Path::new(path), true) {
        Ok(path) => path,
        Err(code) => return failed(code.as_str()),
    };
    // A code or other text file is read here first, so one that is not UTF-8 text, or is too large, is said to the
    // agent that named it and never reaches the app or the list. Markdown is handed over unread, as before.
    let pdf = crate::files::pdf(&path);
    if pdf {
        if let Err(code) = host.root.pdf_chunk(&path, 0, true) {
            return failed(code.as_str());
        }
    } else if !crate::files::markdown(&path) {
        if let Err(code) = host.root.snapshot(&path) {
            return failed(code.as_str());
        }
    }
    let Some(stops) = stops(message.get("stops")) else {
        return failed("bad_request");
    };
    let source = message.get("source") == Some(&json!(true));
    let append = message.get("append") == Some(&json!(true));
    if pdf && (source || append || stops.as_array().is_some_and(|list| !list.is_empty())) {
        return failed("bad_request");
    }
    let mut request = Map::new();
    request.insert("path".into(), json!(path.to_string_lossy()));
    request.insert("source".into(), json!(source));
    request.insert("stops".into(), stops.clone());
    request.insert("append".into(), json!(append));
    // With no app to take it, or none that answered, the request is kept for the list a client
    // asks for when it connects. An app that refused it decided; that is not kept.
    let (code, sent) = match host.hub.open_request(request, &path, target) {
        Delivery::Queued => return json!({"v": VERSION, "queued": true}),
        Delivery::Refused => return failed("refused"),
        // None of the connected apps could see a waiting entry in this format.
        Delivery::TooOld => return failed("app_too_old"),
        Delivery::NotConnected if target.is_some() => return failed("target_unavailable"),
        Delivery::NoAnswer(_) if target.is_some() => return failed("target_uncertain"),
        Delivery::NotConnected => ("not_connected", None),
        Delivery::NoAnswer(sent) => ("no_answer", Some(sent)),
    };
    let stops: Vec<Stop> = serde_json::from_value(stops).unwrap_or_default();
    let path = path.to_string_lossy();
    match host.waiting.keep(&path, source, stops, append) {
        Ok(entry) => {
            // An app that queued it while it was being kept has it open: not waiting after all.
            if sent
                .as_ref()
                .is_some_and(|sent| host.hub.kept_late(sent, &entry))
            {
                let _ = host.waiting.take(host.root.path(), &entry, |_| true);
            }
            host.hub.broadcast(&waiting_changed());
            json!({"v": VERSION, "kept": true, "because": code})
        }
        Err(_) => {
            if let Some(sent) = &sent {
                host.hub.not_kept(sent);
            }
            failed(code)
        }
    }
}

// The same limits as the command's parser, held again here since anything of this user's can
// write to the socket.
fn stops(value: Option<&Value>) -> Option<Value> {
    let Some(value) = value else {
        return Some(json!([]));
    };
    let list = value.as_array()?;
    if list.len() > 20 {
        return None;
    }
    let mut stops = Vec::new();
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
                Some(note)
            }
        };
        stops.push(json!({"find": find, "note": note}));
    }
    Some(Value::Array(stops))
}

/// What the command learned from the host.
pub enum Outcome {
    Answer(Value),
    NoHost,
    NotPrivate,
    NoAnswer,
}

/// Opens a connection to the running host and sends one request on it, for an exchange that goes on: a review.
pub fn connect(request: &Value) -> Result<UnixStream, Outcome> {
    let path = socket();
    let Some(dir) = path.parent() else {
        return Err(Outcome::NoHost);
    };
    match private(dir) {
        Ok(()) => {}
        Err("missing") => return Err(Outcome::NoHost),
        Err(_) => return Err(Outcome::NotPrivate),
    }
    let Ok(stream) = UnixStream::connect(&path) else {
        return Err(Outcome::NoHost);
    };
    if !peer_uid(&stream).is_ok_and(|peer| peer == uid()) {
        return Err(Outcome::NotPrivate);
    }
    let _ = stream.set_write_timeout(Some(COMMAND_WAIT));
    if (&stream)
        .write_all(line(request.clone()).as_bytes())
        .is_err()
    {
        return Err(Outcome::NoHost);
    }
    Ok(stream)
}

/// Sends one request to the running host and reads its one answer.
pub fn send(request: &Value) -> Outcome {
    let path = socket();
    let Some(dir) = path.parent() else {
        return Outcome::NoHost;
    };
    match private(dir) {
        Ok(()) => {}
        Err("missing") => return Outcome::NoHost,
        Err(_) => return Outcome::NotPrivate,
    }
    let Ok(stream) = UnixStream::connect(&path) else {
        return Outcome::NoHost;
    };
    // A socket of someone else's is never sent a path.
    if !peer_uid(&stream).is_ok_and(|peer| peer == uid()) {
        return Outcome::NotPrivate;
    }
    let _ = stream.set_read_timeout(Some(COMMAND_WAIT));
    let _ = stream.set_write_timeout(Some(COMMAND_WAIT));
    if (&stream)
        .write_all(line(request.clone()).as_bytes())
        .is_err()
    {
        return Outcome::NoHost;
    }
    match read_line(&mut BufReader::new(&stream), MAX_REQUEST) {
        Ok(Line::Text(text)) => match serde_json::from_slice(&text) {
            Ok(value) => Outcome::Answer(value),
            Err(_) => Outcome::NoAnswer,
        },
        Ok(Line::End) => Outcome::NoHost,
        _ => Outcome::NoAnswer,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stops_keep_the_parser_limits() {
        assert_eq!(stops(None), Some(json!([])));
        assert_eq!(
            stops(Some(&json!([{"find": "a", "note": "b"}, {"find": "c"}]))),
            Some(json!([{"find": "a", "note": "b"}, {"find": "c", "note": null}]))
        );
        for bad in [
            json!("x"),
            json!([{"note": "b"}]),
            json!([{"find": " "}]),
            json!([{"find": "x".repeat(301)}]),
            json!([{"find": "a", "note": "x".repeat(501)}]),
            json!([{"find": "a", "note": 3}]),
            Value::Array(vec![json!({"find": "a"}); 21]),
        ] {
            assert_eq!(stops(Some(&bad)), None, "{bad}");
        }
    }

    #[test]
    fn a_shared_folder_is_not_private() {
        let dir = tempfile::tempdir().unwrap();
        let open = dir.path().join("open");
        fs::create_dir(&open).unwrap();
        fs::set_permissions(&open, fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(private(&open), Err("not private"));
        fs::set_permissions(&open, fs::Permissions::from_mode(0o700)).unwrap();
        assert_eq!(private(&open), Ok(()));
        std::os::unix::fs::symlink(&open, dir.path().join("link")).unwrap();
        assert_eq!(private(&dir.path().join("link")), Err("not private"));
        assert_eq!(private(&dir.path().join("none")), Err("missing"));
    }
}
