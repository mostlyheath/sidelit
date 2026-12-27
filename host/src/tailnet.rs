//! The opt-in listener on the machine's own Tailscale addresses (SID-35): the switch and the paired devices kept in
//! one private file beside the list of documents waiting, the pairing code, who may connect, and the commands
//! `setup --tailnet`, `pair`, `devices`, and `unpair`. A connection is let in only when Tailscale itself says its peer
//! is a device of the same person as this machine (`tailscaled.rs`), and then only with a device token the person
//! paired. An inbox-only pairing can only fetch and acknowledge its own deliveries.
//! Nothing here writes a token, a code, a peer's address, or a document's name to standard error, and the file keeps
//! only the SHA-256 of each token.
use crate::{
    local, protocol,
    protocol::{same_token, Credential, Host},
    tailscaled, waiting,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{self, Read, Write},
    net::{IpAddr, TcpListener, TcpStream},
    os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt, PermissionsExt},
    os::unix::io::AsRawFd,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, AtomicUsize, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

pub const FILE: &str = "tailnet.json";
const LOCK: &str = "tailnet.lock";
const FORMAT: u64 = 1;
pub const MAX_DEVICES: usize = 8;
pub const MAX_LABEL: usize = 40;
const MAX_BYTES: u64 = 16 * 1024;
/// Connections from the tailnet at once, and how long one may stay unanswered before its `hello`.
pub const MAX_CONNECTIONS: usize = 8;
pub const HELLO_WAIT: Duration = Duration::from_secs(5);
/// How often the host looks at its file for a device that is no longer paired.
const REAP_EVERY: Duration = Duration::from_secs(1);
pub const CODE_LEN: usize = 10;
pub const CODE_LIFE: Duration = Duration::from_secs(600);
pub const MAX_WRONG: u8 = 5;
// No letter or digit that reads as another: no 0, O, 1, I.
const ALPHABET: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/// In a debug build only, where to bind instead of the machine's tailnet addresses: a test machine has no such
/// address, so a test names a loopback one, and only when it also names a stand-in `tailscaled`
/// (`SIDELIT_TEST_TAILSCALED`). A release build never reads either variable, so no setting in a person's
/// environment can move the listener off the tailnet or point it at another `tailscaled`.
#[cfg(debug_assertions)]
const TEST_BIND: &str = "SIDELIT_TEST_TAILNET_BIND";

#[cfg(debug_assertions)]
fn test_bind() -> Option<IpAddr> {
    test_bind_from(|name| std::env::var(name).ok())
}

#[cfg(debug_assertions)]
fn test_bind_from(get: impl Fn(&str) -> Option<String>) -> Option<IpAddr> {
    get("SIDELIT_TEST_TAILSCALED")?;
    get(TEST_BIND)?
        .parse::<IpAddr>()
        .ok()
        .filter(IpAddr::is_loopback)
}

#[cfg(not(debug_assertions))]
fn test_bind() -> Option<IpAddr> {
    None
}

/// Whether this machine can run the listener: Linux, or a test with a stand-in.
fn supported() -> bool {
    cfg!(target_os = "linux") || test_bind().is_some()
}

pub const MAC_SENTENCE: &str =
    "the tailnet listener is not supported on a Mac yet; nothing was changed";

fn uid() -> u32 {
    unsafe { libc::getuid() }
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn sha_hex(text: &str) -> String {
    format!("{:x}", Sha256::digest(text.as_bytes()))
}

// The prefix cannot occur in a UTF-8 protocol token. Even a previous host
// ignoring inboxOnly will never authenticate this token for desktop access.
fn token_hash(token: &str, inbox: bool) -> String {
    if inbox {
        format!(
            "{:x}",
            Sha256::new()
                .chain_update(b"\xffinbox")
                .chain_update(token)
                .finalize()
        )
    } else {
        sha_hex(token)
    }
}

fn random_hex(bytes: usize) -> Option<String> {
    let mut buf = vec![0u8; bytes];
    getrandom::fill(&mut buf).ok()?;
    Some(buf.iter().map(|b| format!("{b:02x}")).collect())
}

// ---- the file ----

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Device {
    pub label: String,
    /// When it was paired, in seconds since the epoch.
    pub at: u64,
    /// The SHA-256 of its token, in hex. The token is never kept.
    pub sha256: String,
    /// The node Tailscale named when it paired. Its token opens nothing from any other node, so a token copied to
    /// another device of the same person is no use there.
    pub node: String,
    #[serde(
        default,
        rename = "inboxOnly",
        skip_serializing_if = "std::ops::Not::not"
    )]
    pub inbox_only: bool,
    #[serde(flatten)]
    extra: Map<String, Value>,
}

fn plain_node(node: &str) -> bool {
    !node.is_empty()
        && node.len() <= 64
        && node.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

impl Device {
    fn ok(&self) -> bool {
        clean_label(&self.label).as_deref() == Some(self.label.as_str())
            && plain_node(&self.node)
            && self.sha256.len() == 64
            && self
                .sha256
                .bytes()
                .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct State {
    pub on: bool,
    /// The fixed port, chosen when the switch was first turned on; 0 while it never was.
    pub port: u16,
    pub devices: Vec<Device>,
    extra: Map<String, Value>,
}

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Problem {
    /// Written by a newer Sidelit host: left as it is, and the listener stays off.
    Newer,
    Unreadable,
    Unavailable,
}

/// A change that did not happen: the file's trouble, or a refusal in a fixed code.
#[derive(Debug, PartialEq, Eq)]
pub enum Fail {
    File(Problem),
    Said(&'static str),
}

pub fn clean_label(label: &str) -> Option<String> {
    let label = label.trim();
    let count = label.chars().count();
    ((1..=MAX_LABEL).contains(&count) && !label.chars().any(char::is_control))
        .then(|| label.to_string())
}

fn parse(bytes: &[u8]) -> Result<State, Problem> {
    let Ok(Value::Object(mut file)) = serde_json::from_slice::<Value>(bytes) else {
        return Err(Problem::Unreadable);
    };
    match file.get("version").and_then(Value::as_u64) {
        Some(FORMAT) => {}
        Some(v) if v > FORMAT => return Err(Problem::Newer),
        _ => return Err(Problem::Unreadable),
    }
    if file
        .get("ownerID")
        .is_some_and(|id| !id.as_i64().is_some_and(|v| v > 0))
    {
        return Err(Problem::Unreadable);
    }
    let on = match file.get("on") {
        Some(Value::Bool(on)) => *on,
        _ => return Err(Problem::Unreadable),
    };
    let port = match file.get("port") {
        None | Some(Value::Null) => 0,
        Some(port) => port
            .as_u64()
            .filter(|p| (1024..=65535).contains(p))
            .ok_or(Problem::Unreadable)? as u16,
    };
    if on && port == 0 {
        return Err(Problem::Unreadable);
    }
    // A device entry that cannot be read is left out, so it never lets anyone in.
    let mut devices: Vec<Device> = file
        .get("devices")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(|v| serde_json::from_value::<Device>(v.clone()).ok())
                .filter(Device::ok)
                .take(MAX_DEVICES)
                .collect()
        })
        .unwrap_or_default();
    // One label, once: the first.
    let mut seen = Vec::new();
    devices.retain(|d| {
        let new = !seen.contains(&d.label);
        seen.push(d.label.clone());
        new
    });
    for known in ["version", "on", "port", "devices"] {
        file.remove(known);
    }
    Ok(State {
        on,
        port,
        devices,
        extra: file,
    })
}

fn render(state: &State, extra: &Map<String, Value>) -> String {
    let mut file = extra.clone();
    file.insert("version".into(), json!(FORMAT));
    file.insert("on".into(), json!(state.on));
    if let Some(owner) = state.extra.get("ownerID") {
        file.insert("ownerID".into(), owner.clone());
    }
    file.insert(
        "port".into(),
        if state.port == 0 {
            Value::Null
        } else {
            json!(state.port)
        },
    );
    file.insert("devices".into(), json!(state.devices));
    Value::Object(file).to_string()
}

fn dir() -> Result<PathBuf, Problem> {
    waiting::folder().ok_or(Problem::Unavailable)
}

/// The state folder as a real folder of this user's; made, and closed to others, when `make`.
fn private(dir: &Path, make: bool) -> Result<bool, Problem> {
    if make {
        match fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(dir)
        {
            Ok(()) => {}
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
            Err(_) => return Err(Problem::Unavailable),
        }
    }
    let meta = match fs::symlink_metadata(dir) {
        Ok(meta) => meta,
        Err(e) if e.kind() == io::ErrorKind::NotFound && !make => return Ok(false),
        Err(_) => return Err(Problem::Unavailable),
    };
    if !meta.file_type().is_dir() || meta.uid() != uid() {
        return Err(Problem::Unavailable);
    }
    if meta.mode() & 0o077 != 0
        && (!make || fs::set_permissions(dir, fs::Permissions::from_mode(0o700)).is_err())
    {
        return Err(Problem::Unavailable);
    }
    Ok(true)
}

/// The file's state, `Default` (off, no devices) while there is none. Only a regular file of this user's that no
/// one else can write is believed; its devices decide who is let in.
fn read(dir: &Path) -> Result<State, Problem> {
    let path = dir.join(FILE);
    match fs::symlink_metadata(&path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(State::default()),
        Err(_) => return Err(Problem::Unavailable),
        Ok(meta) if !meta.file_type().is_file() || meta.len() > MAX_BYTES => {
            return Err(Problem::Unreadable)
        }
        Ok(_) => {}
    }
    let file = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(&path)
        .map_err(|_| Problem::Unavailable)?;
    let meta = file.metadata().map_err(|_| Problem::Unavailable)?;
    if meta.uid() != uid() || meta.mode() & 0o022 != 0 {
        return Err(Problem::Unreadable);
    }
    let mut bytes = Vec::new();
    file.take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| Problem::Unavailable)?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(Problem::Unreadable);
    }
    parse(&bytes)
}

/// The state now, without making or locking anything: a write is a rename, so a read sees one whole file.
pub fn load() -> Result<State, Problem> {
    let dir = dir()?;
    if !private(&dir, false)? {
        return Ok(State::default());
    }
    read(&dir)
}

struct Locked(fs::File);

impl Drop for Locked {
    fn drop(&mut self) {
        unsafe { libc::flock(self.0.as_raw_fd(), libc::LOCK_UN) };
    }
}

/// Runs `change` on the state under the folder's lock and writes the result by temporary file and rename. A file
/// from a newer Sidelit, or one that cannot be read, is never written over.
pub fn change<T>(change: impl FnOnce(&mut State) -> Result<T, &'static str>) -> Result<T, Fail> {
    let dir = dir().map_err(Fail::File)?;
    private(&dir, true).map_err(Fail::File)?;
    let lock = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(dir.join(LOCK))
        .map_err(|_| Fail::File(Problem::Unavailable))?;
    if unsafe { libc::flock(lock.as_raw_fd(), libc::LOCK_EX) } != 0 {
        return Err(Fail::File(Problem::Unavailable));
    }
    let _locked = Locked(lock);
    let mut state = read(&dir).map_err(Fail::File)?;
    let result = change(&mut state).map_err(Fail::Said)?;
    write(&dir, &state).map_err(Fail::File)?;
    Ok(result)
}

fn write(dir: &Path, state: &State) -> Result<(), Problem> {
    let fail = |_| Problem::Unavailable;
    if let Ok(names) = fs::read_dir(dir) {
        for name in names.flatten() {
            if name.file_name().to_string_lossy().starts_with(".tailnet-") {
                let _ = fs::remove_file(name.path());
            }
        }
    }
    let mut text = render(state, &state.extra);
    // The bound holds whatever the fields beside the known ones hold.
    if text.len() as u64 > MAX_BYTES {
        text = render(state, &Map::new());
    }
    if text.len() as u64 > MAX_BYTES {
        return Err(Problem::Unavailable);
    }
    let mut temp = tempfile::Builder::new()
        .prefix(".tailnet-")
        .permissions(fs::Permissions::from_mode(0o600))
        .tempfile_in(dir)
        .map_err(fail)?;
    temp.write_all(text.as_bytes()).map_err(fail)?;
    temp.as_file().sync_all().map_err(fail)?;
    temp.persist(dir.join(FILE))
        .map_err(|_| Problem::Unavailable)?;
    if let Ok(folder) = fs::File::open(dir) {
        let _ = folder.sync_all();
    }
    Ok(())
}

// ---- the pairing code ----

pub struct Pairing {
    code: String,
    until: Instant,
    wrong: u8,
}

pub fn new_code() -> Option<String> {
    let mut bytes = [0u8; CODE_LEN];
    getrandom::fill(&mut bytes).ok()?;
    // 32 letters and digits, so a byte's low five bits are not biased.
    Some(
        bytes
            .iter()
            .map(|b| ALPHABET[(b & 31) as usize] as char)
            .collect(),
    )
}

#[derive(Debug, PartialEq, Eq)]
pub enum Check {
    Right,
    Wrong,
}

/// Checks a code a client gave against the outstanding one, in time that depends only on the lengths. A wrong code
/// counts, and past `MAX_WRONG` the outstanding code is void; an expired one is gone. A right code stays until the
/// caller has used it.
pub fn check_code(slot: &mut Option<Pairing>, given: &str, now: Instant) -> Check {
    let Some(pairing) = slot.as_mut() else {
        return Check::Wrong;
    };
    if now >= pairing.until {
        *slot = None;
        return Check::Wrong;
    }
    let given = given.trim().to_ascii_uppercase();
    if same_token(given.as_bytes(), pairing.code.as_bytes()) {
        return Check::Right;
    }
    pairing.wrong += 1;
    if pairing.wrong >= MAX_WRONG {
        *slot = None;
    }
    Check::Wrong
}

// ---- what the running host holds ----

/// What the host found when it started, for `status` and doctor.
#[derive(Default, Clone)]
pub struct Info {
    /// The switch was on when the host started.
    pub tried: bool,
    pub listening: bool,
    pub reason: Option<&'static str>,
    pub name: String,
    pub port: u16,
}

struct Live {
    id: u64,
    credential: Credential,
    stream: TcpStream,
}

#[derive(Default)]
pub struct Runtime {
    info: Mutex<Info>,
    pairing: Mutex<Option<Pairing>>,
    live: Mutex<Vec<Live>>,
    sequence: AtomicU64,
    active: Arc<AtomicUsize>,
}

impl Runtime {
    pub fn status(&self) -> Value {
        let info = self.info.lock().unwrap().clone();
        json!({"tried": info.tried, "listening": info.listening, "reason": info.reason})
    }

    /// A new code, which voids the one outstanding; only while this host listens on the tailnet. Returns the code,
    /// the machine's name on the tailnet, and the port.
    pub fn issue_code(&self, now: Instant) -> Result<(String, String, u16), &'static str> {
        let info = self.info.lock().unwrap().clone();
        if !info.listening {
            return Err("not_listening");
        }
        let code = new_code().ok_or("unavailable")?;
        *self.pairing.lock().unwrap() = Some(Pairing {
            code: code.clone(),
            until: now + CODE_LIFE,
            wrong: 0,
        });
        Ok((code, info.name, info.port))
    }

    /// A client's `pair`: with the right code, a new device is stored under its label, bound to the node Tailscale
    /// named (a label paired before is replaced, and the connections of the old one end), and its new token
    /// returned; the code is used up. The pairing lock is held throughout, so two clients cannot both use one code.
    pub fn pair(
        &self,
        code: &str,
        label: &str,
        node: &str,
        inbox: bool,
        now: Instant,
    ) -> Result<(String, Credential), &'static str> {
        let label = clean_label(label).ok_or("bad_request")?;
        let paired = {
            let mut slot = self.pairing.lock().unwrap();
            if check_code(&mut slot, code, now) != Check::Right {
                return Err("bad_code");
            }
            let token = random_hex(32).ok_or("unavailable")?;
            let device = Device {
                label: label.clone(),
                at: now_secs(),
                sha256: token_hash(&token, inbox),
                inbox_only: inbox,
                node: node.to_string(),
                extra: Map::new(),
            };
            let credential = (label, device.sha256.clone());
            change(|state| {
                if !state.on {
                    return Err("unavailable");
                }
                match state.devices.iter().position(|d| d.label == device.label) {
                    Some(at) => state.devices[at] = device,
                    None if state.devices.len() >= MAX_DEVICES => return Err("too_many_devices"),
                    None => state.devices.push(device),
                }
                Ok(())
            })
            .map_err(|fail| match fail {
                Fail::Said(code) => code,
                Fail::File(_) => "unavailable",
            })?;
            *slot = None;
            (token, credential)
        };
        // A device that held the label before is no longer paired.
        self.reap();
        crate::inbox::purge_revoked();
        Ok(paired)
    }

    /// The device whose token this is and which is on `node`. Every stored hash is compared, whichever matches.
    pub fn token(&self, given: &str, node: &str, inbox: bool) -> Option<Credential> {
        let state = load().ok().filter(|s| s.on)?;
        let hash = token_hash(given, inbox);
        let mut found = None;
        for device in &state.devices {
            if same_token(hash.as_bytes(), device.sha256.as_bytes())
                && device.node == node
                && device.inbox_only == inbox
            {
                found = Some((device.label.clone(), device.sha256.clone()));
            }
        }
        found
    }

    fn paired(credential: &Credential) -> bool {
        load().is_ok_and(|s| {
            s.on && s
                .devices
                .iter()
                .any(|d| d.label == credential.0 && d.sha256 == credential.1)
        })
    }

    /// Registers a connection of a device so it can be ended, then checks the device is still paired as it was: one
    /// removed or paired again in between is refused, and one after is ended by `reap`.
    fn admit(&self, id: u64, credential: &Credential, stream: &TcpStream) -> bool {
        let Ok(stream) = stream.try_clone() else {
            return false;
        };
        self.live.lock().unwrap().push(Live {
            id,
            credential: credential.clone(),
            stream,
        });
        let paired = Self::paired(credential);
        if !paired {
            self.forget(id);
        }
        paired
    }

    fn forget(&self, id: u64) {
        self.live.lock().unwrap().retain(|live| live.id != id);
    }

    /// Ends every connection of a device that the state file no longer lists as it was, all of them when the switch
    /// is off or the file cannot be used, and with the switch off forgets the pairing code. How many it ended. Run
    /// by `unpair`, by `setup --tailnet --remove`, and every second by the host itself, so a host that lost its
    /// private socket to a newer one still ends them.
    pub fn reap(&self) -> usize {
        let state = load().ok().filter(|s| s.on);
        if state.is_none() {
            *self.pairing.lock().unwrap() = None;
        }
        let mut live = self.live.lock().unwrap();
        let mut ended = 0;
        live.retain(|l| {
            let kept = state.as_ref().is_some_and(|s| {
                s.devices
                    .iter()
                    .any(|d| d.label == l.credential.0 && d.sha256 == l.credential.1)
            });
            if !kept {
                let _ = l.stream.shutdown(std::net::Shutdown::Both);
                ended += 1;
            }
            kept
        });
        ended
    }
}

/// One connection's side of `protocol::Gate`.
pub struct DeviceGate<'a> {
    runtime: &'a Runtime,
    stream: TcpStream,
    /// The node Tailscale says is on the other end.
    node: String,
    id: u64,
}

impl<'a> DeviceGate<'a> {
    pub fn new(runtime: &'a Runtime, stream: TcpStream, node: String) -> Self {
        DeviceGate {
            runtime,
            stream,
            node,
            id: runtime.sequence.fetch_add(1, Ordering::Relaxed) + 1,
        }
    }
}

impl Drop for DeviceGate<'_> {
    fn drop(&mut self) {
        self.runtime.forget(self.id);
    }
}

impl protocol::Gate for DeviceGate<'_> {
    fn token(&self, given: &str, inbox: bool) -> Option<Credential> {
        self.runtime.token(given, &self.node, inbox)
    }

    fn pair(
        &self,
        code: &str,
        label: &str,
        inbox: bool,
    ) -> Result<(String, Credential), &'static str> {
        self.runtime
            .pair(code, label, &self.node, inbox, Instant::now())
    }

    fn admit(&self, credential: &Credential) -> bool {
        self.runtime.admit(self.id, credential, &self.stream)
    }
}

// ---- listening ----

fn reason_of(problem: Problem) -> &'static str {
    match problem {
        Problem::Newer => {
            "the tailnet file was written by a newer Sidelit host, and is left as it is"
        }
        Problem::Unreadable => "the tailnet file cannot be read",
        Problem::Unavailable => "the tailnet file cannot be opened",
    }
}

/// Starts the listener when the switch is on: binds the machine's own tailnet addresses at the fixed port and
/// serves them. A host that cannot says why, in fixed words, and serves as before without it. Before any thread of
/// the host's other work, but after it has left the terminal.
pub fn launch(host: &Arc<Host>) {
    let mut info = Info::default();
    match start(&mut info) {
        Ok(listeners) => {
            info.listening = true;
            for listener in listeners {
                let host = Arc::clone(host);
                thread::spawn(move || accept(&host, listener));
            }
            // Revocation does not depend on anyone telling this process: it looks at the file itself.
            let host = Arc::clone(host);
            thread::spawn(move || loop {
                thread::sleep(REAP_EVERY);
                host.tailnet.reap();
            });
        }
        Err(None) => {}
        Err(Some(reason)) => {
            info.reason = Some(reason);
            eprintln!("sidelit-host: the tailnet listener is on but not listening: {reason}");
        }
    }
    *host.tailnet.info.lock().unwrap() = info;
}

/// `Err(None)`: the switch is off, nothing to say.
fn start(info: &mut Info) -> Result<Vec<TcpListener>, Option<&'static str>> {
    let state = match load() {
        Ok(state) => state,
        Err(Problem::Unavailable) => return Err(None),
        Err(problem) => {
            info.tried = true;
            return Err(Some(reason_of(problem)));
        }
    };
    if !state.on {
        return Err(None);
    }
    info.tried = true;
    info.port = state.port;
    if !supported() {
        return Err(Some(
            "this host runs on a Mac, where the tailnet listener is not supported yet",
        ));
    }
    let owner = state.extra.get("ownerID").and_then(Value::as_i64);
    let own = tailscaled::own(owner).map_err(Some)?;
    info.name = own.name.clone();
    let addresses = match test_bind() {
        Some(ip) => vec![ip],
        None => own.ips,
    };
    let mut listeners = Vec::new();
    let mut named = None;
    let mut missed = false;
    for ip in addresses {
        match TcpListener::bind((ip, state.port)) {
            Ok(listener) => {
                named.get_or_insert(ip);
                listeners.push(listener);
            }
            Err(_) => missed = true,
        }
    }
    // A name that resolves to an address nothing here listens on could send a pairing code or a token to whatever
    // else holds the port there: with any address missed, only one that is bound is given out.
    if let (true, Some(ip)) = (missed || owner.is_some(), named) {
        info.name = ip.to_string();
    }
    if listeners.is_empty() {
        return Err(Some("the tailnet port could not be opened"));
    }
    Ok(listeners)
}

fn accept(host: &Arc<Host>, listener: TcpListener) {
    for stream in listener.incoming() {
        let Ok(stream) = stream else {
            thread::sleep(Duration::from_millis(100));
            continue;
        };
        let slot = crate::Slot(Arc::clone(&host.tailnet.active));
        if host.tailnet.active.fetch_add(1, Ordering::SeqCst) >= MAX_CONNECTIONS {
            continue;
        }
        let host = Arc::clone(host);
        thread::spawn(move || {
            let _slot = slot;
            greet(&host, stream);
        });
    }
}

/// Decides, before it answers a byte, whether a connection may speak at all: the switch is still on, Tailscale
/// names the peer, and the peer is a device of the same person as this machine, not tagged, not shared in, and not
/// this machine itself. Any other answer, and any failure to ask, closes it with no reply.
fn greet(host: &Host, stream: TcpStream) {
    let _ = stream.set_read_timeout(Some(HELLO_WAIT));
    let _ = stream.set_write_timeout(Some(HELLO_WAIT));
    let Ok(peer) = stream.peer_addr() else {
        return;
    };
    let Ok(state) = load() else {
        return;
    };
    if !state.on {
        return;
    }
    let Ok(own) = tailscaled::own(state.extra.get("ownerID").and_then(Value::as_i64)) else {
        return;
    };
    // The tailnet's own addresses only, and never this machine's: a process here that dials the machine's tailnet
    // address would be named as the machine itself. A test names a loopback peer, and Tailscale's answer decides.
    if (test_bind().is_none() && !tailscaled::in_tailnet(&peer.ip()))
        || own.ips.contains(&peer.ip())
    {
        return;
    }
    let Ok(who) = tailscaled::whois(&peer) else {
        return;
    };
    if !tailscaled::same_person(&who, own.user) {
        return;
    }
    let Ok(clone) = stream.try_clone() else {
        return;
    };
    let Some(node) = tailscaled::node_id(&who) else {
        return;
    };
    let gate = DeviceGate::new(&host.tailnet, clone, node);
    crate::connection(host, stream, HELLO_WAIT, Some(&gate));
}

// ---- commands ----

fn civil(secs: u64) -> String {
    let z = (secs / 86400) as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}")
}

fn said(problem: Problem) -> &'static str {
    match problem {
        Problem::Newer => "the tailnet file was written by a newer Sidelit and is left as it is",
        Problem::Unreadable => "the tailnet file cannot be read; remove tailnet.json from Sidelit's state folder to start over",
        Problem::Unavailable => "the tailnet file cannot be opened or written",
    }
}

fn failure(fail: Fail) -> &'static str {
    match fail {
        Fail::File(problem) => said(problem),
        Fail::Said(code) => code,
    }
}

fn random_port() -> u16 {
    let mut bytes = [0u8; 2];
    let _ = getrandom::fill(&mut bytes);
    // Below Linux's range for ports a program is given when it connects out.
    20_000 + u16::from_be_bytes(bytes) % 12_000
}

/// `sidelit-host setup --tailnet [--remove] [--dry-run] [--json]`; `host` is the running host's status, if any.
pub fn setup(owner: Option<i64>, remove: bool, dry: bool, as_json: bool, host: &Value) -> i32 {
    let report = |value: Value, text: Vec<String>, code: i32| {
        if as_json {
            println!("{}", serde_json::to_string_pretty(&value).unwrap());
        } else {
            for line in text {
                println!("{line}");
            }
        }
        code
    };
    let refuse = |sentence: &str| {
        if as_json {
            println!("{}", json!({"schemaVersion": 1, "error": sentence}));
        } else {
            eprintln!("sidelit-host: {sentence}");
        }
        1
    };
    if !supported() {
        return refuse(MAC_SENTENCE);
    }
    let before = match load() {
        Ok(state) => state,
        Err(problem) => return refuse(said(problem)),
    };
    let running = host["running"] == true;
    if remove {
        let forgotten = before.devices.len();
        if !dry && (before.on || forgotten > 0) {
            let result = change(|state| {
                state.on = false;
                state.extra.remove("ownerID");
                state.devices.clear();
                Ok(())
            });
            if let Err(fail) = result {
                return refuse(failure(fail));
            }
            crate::inbox::purge_revoked();
            if running {
                // The host now running refuses every device at once, though its listener stays bound until it restarts.
                let _ = local::send(&json!({"v": protocol::VERSION, "op": "tailnetDrop"}));
            }
        }
        let value = json!({"schemaVersion": 1, "tailnet": {"on": false, "changed": before.on || forgotten > 0,
            "devicesForgotten": forgotten, "dryRun": dry}});
        let mut text = vec![format!(
            "Tailnet listener: off{}. {forgotten} paired device(s) forgotten.",
            if dry {
                " (dry run: nothing changed)"
            } else {
                ""
            }
        )];
        if running && !dry {
            text.push("The host running now accepts no device from now on. Its listener closes when it next starts: run sidelit-host stop, and Sidelit starts it again.".into());
        }
        return report(value, text, 0);
    }
    if let Some(id) = owner {
        if before.on && before.extra.get("ownerID") != Some(&json!(id)) {
            return refuse("remove tailnet access before changing its owner");
        }
        if let Err(reason) = tailscaled::own(owner) {
            return refuse(reason);
        }
    }
    let port = if before.port == 0 {
        random_port()
    } else {
        before.port
    };
    if !dry && !before.on {
        let result = change(|state| {
            if state.on {
                return Err("setup changed, try again");
            }
            if let Some(id) = owner {
                state.extra.insert("ownerID".into(), json!(id));
            } else {
                state.extra.remove("ownerID");
            }
            state.on = true;
            if state.port == 0 {
                state.port = port;
            }
            Ok(())
        });
        if let Err(fail) = result {
            return refuse(failure(fail));
        }
    }
    let value = json!({"schemaVersion": 1, "tailnet": {"on": true, "port": port, "changed": !before.on,
        "devices": before.devices.len(), "dryRun": dry, "hostRunning": running}});
    let mut text = vec![format!(
        "Tailnet listener: on, port {port}{}.",
        if dry {
            " (dry run: nothing changed)"
        } else {
            ""
        }
    )];
    text.push(format!(
        "{} device(s) paired. Once a host listens, sidelit-host pair prints a one-time code to pair one.",
        before.devices.len()
    ));
    if running {
        text.push("The host running now keeps what it started with. Run sidelit-host stop and Sidelit starts it again, listening; or the next host that starts will listen.".into());
    } else {
        text.push("No host is running; the next one that starts will listen.".into());
    }
    text.push("No Sidelit app uses this yet; it is for a client that is written from docs/host-protocol.md.".into());
    report(value, text, 0)
}

/// `sidelit-host pair`: asks the running host for a code, and prints the code, the name, and the port.
pub fn pair() -> i32 {
    match load() {
        Ok(state) if state.on => {}
        Ok(_) => {
            eprintln!("sidelit-host: the tailnet listener is off; turn it on with sidelit-host setup --tailnet");
            return 1;
        }
        Err(problem) => {
            eprintln!("sidelit-host: {}", said(problem));
            return 1;
        }
    }
    let answer = match local::send(&json!({"v": protocol::VERSION, "op": "pair"})) {
        local::Outcome::Answer(answer) => answer,
        local::Outcome::NotPrivate => {
            eprintln!("sidelit-host: the Sidelit host's socket folder is not private to you");
            return 1;
        }
        local::Outcome::NoHost | local::Outcome::NoAnswer => {
            eprintln!("sidelit-host: no Sidelit host is running on this machine");
            return 1;
        }
    };
    let (Some(code), Some(name), Some(port)) = (
        answer["code"].as_str(),
        answer["name"].as_str(),
        answer["port"].as_u64(),
    ) else {
        match answer["error"]["reason"].as_str() {
            Some(reason) => eprintln!("sidelit-host: the host running now is not listening on the tailnet: {reason}; if the switch was turned on after it started, run sidelit-host stop and Sidelit starts it again"),
            None => eprintln!("sidelit-host: the host running now cannot pair a device; it may be from before this, so run sidelit-host stop and Sidelit starts it again"),
        }
        return 1;
    };
    println!("code: {code}");
    println!("host: {name}");
    println!("port: {port}");
    0
}

/// `sidelit-host devices`: label and date, one device a line.
pub fn devices() -> i32 {
    match load() {
        Ok(state) => {
            if state.devices.is_empty() {
                println!("No devices are paired.");
            }
            for device in &state.devices {
                println!("{}\t{}", device.label, civil(device.at));
            }
            0
        }
        Err(problem) => {
            eprintln!("sidelit-host: {}", said(problem));
            1
        }
    }
}

/// `sidelit-host unpair LABEL`: removes the device, and a host that runs drops its connections.
pub fn unpair(label: &str) -> i32 {
    let result = change(|state| {
        let before = state.devices.len();
        state.devices.retain(|d| d.label != label);
        if state.devices.len() == before {
            return Err("no_device");
        }
        Ok(())
    });
    match result {
        Ok(()) => {
            let _ = local::send(&json!({"v": protocol::VERSION, "op": "tailnetDrop"}));
            crate::inbox::purge_revoked();
            println!("Unpaired {label}.");
            0
        }
        Err(Fail::Said(_)) => {
            eprintln!(
                "sidelit-host: no paired device has that label; sidelit-host devices lists them"
            );
            1
        }
        Err(fail) => {
            eprintln!("sidelit-host: {}", failure(fail));
            1
        }
    }
}

/// For doctor: the switch, the fixed port, the devices, and what the host now running says of itself. No name and
/// no address.
pub fn doctor_value(host: &Value) -> Value {
    let state = match load() {
        Ok(state) => state,
        Err(problem) => {
            let word = match problem {
                Problem::Newer => "newer",
                Problem::Unreadable => "unreadable",
                Problem::Unavailable => "unavailable",
            };
            return json!({"state": word, "port": null, "devices": null, "host": null, "reason": null});
        }
    };
    if !state.on {
        return json!({"state": "off", "port": null, "devices": state.devices.len(), "host": null, "reason": null});
    }
    let tailnet = &host["tailnet"];
    let (now, reason) = if host["running"] != true {
        ("not_running", Value::Null)
    } else if tailnet["listening"] == true {
        ("listening", Value::Null)
    } else if tailnet["tried"] == true {
        ("not_listening", tailnet["reason"].clone())
    } else {
        ("started_before", Value::Null)
    };
    json!({"state": "on", "port": state.port, "devices": state.devices.len(), "host": now, "reason": reason})
}

pub fn doctor_text(value: &Value) {
    let devices = value["devices"].as_u64().unwrap_or(0);
    match value["state"].as_str().unwrap_or("") {
        "off" => println!("Tailnet listener: off."),
        "newer" => println!(
            "Tailnet listener: off; its file was written by a newer Sidelit and is left as it is."
        ),
        "unreadable" => println!("Tailnet listener: off; its file cannot be read."),
        "on" => {
            println!(
                "Tailnet listener: on, port {}; {devices} device(s) paired.",
                value["port"]
            );
            match value["host"].as_str().unwrap_or("") {
                "listening" => println!("  The host running now listens there."),
                "not_listening" => println!(
                    "  The host running now is not listening there: {}.",
                    value["reason"].as_str().unwrap_or("it did not say why")
                ),
                "started_before" => println!("  The host running now started before the switch was on. Run sidelit-host stop, and Sidelit starts it again."),
                _ => println!("  No host is running; the next one that starts will listen."),
            }
        }
        _ => println!("Tailnet listener: unknown; its file cannot be opened."),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn device(label: &str) -> Value {
        json!({"label": label, "at": 1_765_000_000u64, "sha256": sha_hex(label), "node": "id5"})
    }

    #[test]
    fn labels_are_short_and_plain() {
        assert_eq!(clean_label("  Phone "), Some("Phone".into()));
        assert_eq!(
            clean_label("Heath's iPhone 15"),
            Some("Heath's iPhone 15".into())
        );
        assert_eq!(clean_label(&"x".repeat(40)), Some("x".repeat(40)));
        for bad in ["", "   ", "a\nb", "a\u{7f}b", "x\u{85}y", &"x".repeat(41)] {
            assert_eq!(clean_label(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn the_state_keeps_only_what_it_can_read_and_leaves_a_newer_one() {
        let text = json!({"version": 1, "on": true, "port": 23456, "future": [1],
            "devices": [device("a"), device("b"), device("a"), {"label": "c"},
                {"label": "d", "at": 1, "sha256": "ABC", "node": "id5"}, {"label": "e\n", "at": 1, "sha256": sha_hex("e"), "node": "id5"}, {"label": "f", "at": 1, "sha256": sha_hex("f")}, {"label": "g", "at": 1, "sha256": sha_hex("g"), "node": "a b"}]})
        .to_string();
        let state = parse(text.as_bytes()).unwrap();
        assert!(state.on);
        assert_eq!(state.port, 23456);
        assert_eq!(
            state
                .devices
                .iter()
                .map(|d| d.label.as_str())
                .collect::<Vec<_>>(),
            ["a", "b"]
        );
        // What it does not know goes back as it was.
        assert!(render(&state, &state.extra).contains("\"future\":[1]"));
        let first = render(&state, &state.extra);
        assert_eq!(parse(first.as_bytes()).unwrap(), state);

        assert_eq!(parse(br#"{"version": 2, "on": true}"#), Err(Problem::Newer));
        assert_eq!(
            parse(br#"{"version": 99, "anything": []}"#),
            Err(Problem::Newer)
        );
        for bad in [
            &b"not json"[..],
            br#"[]"#,
            br#"{"on": true, "port": 2000}"#,
            br#"{"version": 0, "on": false}"#,
            br#"{"version": 1, "on": "yes"}"#,
            br#"{"version": 1, "on": true}"#,
            br#"{"version": 1, "on": true, "port": 80}"#,
            br#"{"version": 1, "on": true, "port": 70000}"#,
            br#"{"version": 1, "on": false, "port": "x"}"#,
        ] {
            assert_eq!(
                parse(bad),
                Err(Problem::Unreadable),
                "{}",
                String::from_utf8_lossy(bad)
            );
        }
        // Off needs no port.
        assert!(!parse(br#"{"version": 1, "on": false}"#).unwrap().on);
    }

    #[test]
    fn at_most_eight_devices_are_read() {
        let list: Vec<Value> = (0..12).map(|i| device(&format!("d{i}"))).collect();
        let text = json!({"version": 1, "on": false, "devices": list}).to_string();
        assert_eq!(parse(text.as_bytes()).unwrap().devices.len(), MAX_DEVICES);
    }

    #[test]
    fn a_code_is_ten_unambiguous_characters() {
        for _ in 0..200 {
            let code = new_code().unwrap();
            assert_eq!(code.len(), CODE_LEN);
            assert!(code.bytes().all(|b| ALPHABET.contains(&b)), "{code}");
        }
        assert_ne!(new_code(), new_code());
        for ambiguous in ['0', 'O', '1', 'I'] {
            assert!(!ALPHABET.contains(&(ambiguous as u8)));
        }
    }

    fn outstanding(now: Instant) -> Option<Pairing> {
        Some(Pairing {
            code: "ABCDEFGHJK".into(),
            until: now + CODE_LIFE,
            wrong: 0,
        })
    }

    #[test]
    fn a_right_code_is_right_in_either_case_until_it_expires() {
        let now = Instant::now();
        let mut slot = outstanding(now);
        assert_eq!(check_code(&mut slot, "abcdefghjk", now), Check::Right);
        assert_eq!(check_code(&mut slot, " ABCDEFGHJK ", now), Check::Right);
        assert!(slot.is_some());
        assert_eq!(
            check_code(
                &mut slot,
                "ABCDEFGHJK",
                now + CODE_LIFE - Duration::from_secs(1)
            ),
            Check::Right
        );
        assert_eq!(
            check_code(&mut slot, "ABCDEFGHJK", now + CODE_LIFE),
            Check::Wrong
        );
        assert!(slot.is_none());
        assert_eq!(check_code(&mut slot, "ABCDEFGHJK", now), Check::Wrong);
    }

    #[test]
    fn five_wrong_codes_void_the_code() {
        let now = Instant::now();
        let mut slot = outstanding(now);
        for _ in 0..MAX_WRONG - 1 {
            assert_eq!(check_code(&mut slot, "AAAAAAAAAA", now), Check::Wrong);
            assert!(slot.is_some());
        }
        // A right one still works before the fifth wrong.
        assert_eq!(check_code(&mut slot, "ABCDEFGHJK", now), Check::Right);
        assert_eq!(check_code(&mut slot, "short", now), Check::Wrong);
        assert!(slot.is_none());
        assert_eq!(check_code(&mut slot, "ABCDEFGHJK", now), Check::Wrong);
    }

    #[test]
    fn a_new_code_while_one_is_outstanding_replaces_it() {
        let runtime = Runtime::default();
        assert_eq!(runtime.issue_code(Instant::now()), Err("not_listening"));
        runtime.info.lock().unwrap().listening = true;
        let (first, ..) = runtime.issue_code(Instant::now()).unwrap();
        let (second, ..) = runtime.issue_code(Instant::now()).unwrap();
        let mut slot = runtime.pairing.lock().unwrap();
        assert_ne!(first, second);
        assert_eq!(check_code(&mut slot, &first, Instant::now()), Check::Wrong);
        assert_eq!(check_code(&mut slot, &second, Instant::now()), Check::Right);
    }

    #[test]
    fn dates_are_calendar_days_in_utc() {
        assert_eq!(civil(0), "1970-01-01");
        assert_eq!(civil(951_782_400), "2000-02-29");
        assert_eq!(civil(1_765_000_000), "2025-12-06");
        assert_eq!(civil(1_796_860_800), "2026-12-10");
    }

    #[cfg(debug_assertions)]
    #[test]
    fn a_test_bind_is_loopback_and_needs_a_stand_in() {
        let vars = |both: bool, bind: &'static str| {
            move |name: &str| match name {
                "SIDELIT_TEST_TAILSCALED" => both.then(|| "/x".to_string()),
                TEST_BIND => Some(bind.to_string()),
                _ => None,
            }
        };
        assert_eq!(
            test_bind_from(vars(true, "127.0.0.1")),
            Some("127.0.0.1".parse().unwrap())
        );
        assert_eq!(
            test_bind_from(vars(true, "::1")),
            Some("::1".parse().unwrap())
        );
        for bind in ["0.0.0.0", "::", "192.168.1.2", "100.64.0.1", "nonsense", ""] {
            assert_eq!(test_bind_from(vars(true, bind)), None, "{bind}");
        }
        assert_eq!(test_bind_from(vars(false, "127.0.0.1")), None);
    }

    /// Run with `cargo test --release -- --test-threads=1`: it sets the variables a debug build reads, and a
    /// release build must read neither.
    #[cfg(not(debug_assertions))]
    #[test]
    fn a_release_build_ignores_the_test_variables() {
        std::env::set_var("SIDELIT_TEST_TAILSCALED", "/tmp/stand-in.sock");
        std::env::set_var("SIDELIT_TEST_TAILNET_BIND", "127.0.0.1");
        assert_eq!(test_bind(), None);
        assert_eq!(
            tailscaled::socket(),
            PathBuf::from("/var/run/tailscale/tailscaled.sock")
        );
    }
}
