//! Durable, opt-in Markdown copies. Only the same-user command can enqueue. A
//! device polls with its original pairing and never joins the live handoff hub.
use crate::{
    files, local,
    protocol::{Credential, Host, VERSION},
    tailnet, waiting,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt, PermissionsExt},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

const FORMAT: u64 = 1;
// Keep in sync with SCORRO_LIMIT in packages/engine/src/document.ts.
const MAX_UTF16: usize = 4 * 1024 * 1024;
const MAX_PENDING: usize = 128;
const MAX_STORAGE: u64 = 256 * 1024 * 1024;
const MAX_RECEIPTS: usize = 1024;
const MAX_INDEX: u64 = 8 * 1024 * 1024;
const UNAVAILABLE: &str = "unavailable";
const BAD: &str = "bad_request";
// A previous host serving the home folder as plain text must also refuse these files.
const HEADER: &[u8] = b"\xffSidelitInbox\x01";
type Result<T> = std::result::Result<T, &'static str>;
type Fields = Map<String, Value>;

#[derive(Clone, Copy, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "lowercase")]
enum State {
    Queued,
    Transferred,
    Offline,
    Opened,
    Revoked,
}

#[derive(Serialize, Deserialize)]
struct Entry {
    delivery: String,
    key: Option<String>,
    device: String,
    root: String,
    document: String,
    revision: String,
    at: u64,
    bytes: u64,
    state: State,
    title: Option<String>,
    note: Option<String>,
    find: Option<String>,
    #[serde(flatten)]
    extra: Fields,
}

impl Entry {
    fn pending(&self) -> bool {
        self.state < State::Offline
    }

    fn item(&self) -> Value {
        json!({"delivery": self.delivery, "document": self.document, "revision": self.revision,
            "at":self.at, "bytes": self.bytes, "title": self.title, "note": self.note, "find": self.find})
    }

    fn receipt(&self) -> Value {
        json!({"v": VERSION, "delivery": self.delivery, "revision": self.revision, "state": self.state})
    }

    fn advance(&mut self, state: State) {
        self.state = state;
        if !self.pending() {
            self.title = None;
            self.note = None;
            self.find = None;
        }
    }
}

#[derive(Serialize, Deserialize)]
struct Index {
    version: u64,
    entries: Vec<Entry>,
    #[serde(flatten)]
    extra: Fields,
}

fn digest(value: &Value) -> String {
    files::hash(value.to_string().as_bytes())
}

fn hex(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| matches!(b, b'0'..=b'9'|b'a'..=b'f'))
}

fn private_file(path: &Path, lock: bool) -> io::Result<File> {
    let file = OpenOptions::new()
        .read(true)
        .write(lock)
        .create(lock)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC | libc::O_NONBLOCK)
        .open(path)?;
    let meta = file.metadata()?;
    if !meta.is_file()
        || meta.nlink() != 1
        || meta.uid() != unsafe { libc::getuid() }
        || meta.mode() & 0o077 != 0
    {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    Ok(file)
}

fn read(mut file: File, limit: u64) -> Result<Vec<u8>> {
    let mut header = [0; HEADER.len()];
    file.read_exact(&mut header).map_err(|_| UNAVAILABLE)?;
    if header != HEADER {
        return Err("unsupported_version");
    }
    let mut body = Vec::new();
    file.take(limit + 1)
        .read_to_end(&mut body)
        .map_err(|_| UNAVAILABLE)?;
    if body.len() as u64 > limit {
        return Err(UNAVAILABLE);
    }
    Ok(body)
}

fn write(dir: &Path, name: &str, body: &[u8]) -> Result<()> {
    let mut temp = tempfile::Builder::new()
        .prefix(".stage-")
        .permissions(fs::Permissions::from_mode(0o600))
        .tempfile_in(dir)
        .map_err(|_| UNAVAILABLE)?;
    temp.write_all(HEADER)
        .and_then(|_| temp.write_all(body))
        .and_then(|_| temp.as_file().sync_all())
        .map_err(|_| UNAVAILABLE)?;
    temp.persist(dir.join(name)).map_err(|_| UNAVAILABLE)?;
    File::open(dir)
        .and_then(|dir| dir.sync_all())
        .map_err(|_| UNAVAILABLE)
}

// The lock covers every process, from loading device state through committing
// index changes. A crash may leave an unreferenced copy, never a published
// entry pointing at a partially written copy.
struct Store {
    _lock: File,
    dir: PathBuf,
    index: Index,
    devices: tailnet::State,
}

impl Store {
    fn open() -> Result<Self> {
        let base = waiting::folder().ok_or(UNAVAILABLE)?;
        local::private(&base).map_err(|_| UNAVAILABLE)?;
        let dir = base.join(".sidelit-inbox");
        match fs::DirBuilder::new().mode(0o700).create(&dir) {
            Ok(()) => File::open(&base)
                .and_then(|file| file.sync_all())
                .map_err(|_| UNAVAILABLE)?,
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => (),
            Err(_) => return Err(UNAVAILABLE),
        }
        local::private(&dir).map_err(|_| UNAVAILABLE)?;
        let lock = private_file(&dir.join("lock"), true).map_err(|_| UNAVAILABLE)?;
        lock.lock().map_err(|_| UNAVAILABLE)?;
        let devices = tailnet::load().map_err(|_| UNAVAILABLE)?;
        let index = match private_file(&dir.join("index"), false) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => Index {
                version: FORMAT,
                entries: Vec::new(),
                extra: Fields::new(),
            },
            Err(_) => return Err(UNAVAILABLE),
            Ok(file) => {
                let value: Value =
                    serde_json::from_slice(&read(file, MAX_INDEX)?).map_err(|_| UNAVAILABLE)?;
                if value["version"] != FORMAT {
                    return Err("unsupported_version");
                }
                let index: Index = serde_json::from_value(value).map_err(|_| UNAVAILABLE)?;
                if index.entries.len() > MAX_PENDING + MAX_RECEIPTS
                    || index
                        .entries
                        .iter()
                        .any(|e| !hex(&e.delivery) || e.bytes > files::MAX_BYTES)
                {
                    return Err(UNAVAILABLE);
                }
                index
            }
        };
        let mut store = Self {
            _lock: lock,
            dir,
            index,
            devices,
        };
        let mut changed = false;
        for entry in &mut store.index.entries {
            if entry.pending()
                && !(store.devices.on
                    && store
                        .devices
                        .devices
                        .iter()
                        .any(|d| d.inbox_only && d.sha256 == entry.device))
            {
                entry.advance(State::Revoked);
                changed = true;
            }
        }
        if changed {
            store.save()?;
        } else {
            store.clean()?;
        }
        Ok(store)
    }

    fn clean(&self) -> Result<()> {
        for file in fs::read_dir(&self.dir).map_err(|_| UNAVAILABLE)? {
            let file = file.map_err(|_| UNAVAILABLE)?;
            let name = file.file_name();
            let name = name.to_string_lossy();
            if name.starts_with(".stage-")
                || (hex(&name)
                    && !self
                        .index
                        .entries
                        .iter()
                        .any(|e| e.pending() && e.delivery == name))
            {
                fs::remove_file(file.path()).map_err(|_| UNAVAILABLE)?;
            }
        }
        Ok(())
    }

    fn save(&mut self) -> Result<()> {
        let entries = &mut self.index.entries;
        let mut excess = entries
            .iter()
            .filter(|e| !e.pending())
            .count()
            .saturating_sub(MAX_RECEIPTS);
        entries.retain(|e| {
            if !e.pending() && excess > 0 {
                excess -= 1;
                false
            } else {
                true
            }
        });
        let data = serde_json::to_vec(&self.index).map_err(|_| UNAVAILABLE)?;
        if data.len() as u64 > MAX_INDEX {
            return Err("too_many");
        }
        write(&self.dir, "index", &data)?;
        self.clean()
    }

    fn enqueue(&mut self, entry: Entry, body: &[u8]) -> Result<Value> {
        if let Some(existing) =
            self.index.entries.iter().find(|e| {
                e.delivery == entry.delivery || (entry.key.is_some() && e.key == entry.key)
            })
        {
            if existing.delivery != entry.delivery {
                return Err("conflict");
            }
            return Ok(existing.receipt());
        }
        let pending = self.index.entries.iter().filter(|e| e.pending());
        if pending.clone().count() >= MAX_PENDING
            || pending.map(|e| e.bytes).sum::<u64>() + entry.bytes > MAX_STORAGE
        {
            return Err("too_many");
        }
        write(&self.dir, &entry.delivery, body)?;
        let answer = entry.receipt();
        self.index.entries.push(entry);
        self.save()?;
        Ok(answer)
    }
}

pub fn purge_revoked() {
    if waiting::folder().is_some_and(|dir| dir.join(".sidelit-inbox").exists())
        && Store::open().is_err()
    {
        eprintln!("sidelit-host: unable to remove revoked inbox snapshots");
    }
}

fn string<'a>(message: &'a Fields, name: &str) -> Result<&'a str> {
    message.get(name).and_then(Value::as_str).ok_or(BAD)
}

fn optional(message: &Fields, name: &str, max: usize) -> Result<Option<String>> {
    if !message.contains_key(name) {
        return Ok(None);
    }
    let s = string(message, name)?;
    if s.trim().is_empty()
        || s.len() > max
        || s.chars().any(|c| c.is_control() && c != '\n' && c != '\t')
    {
        return Err(BAD);
    }
    Ok(Some(s.to_owned()))
}

pub fn local_request(host: &Host, op: &str, message: &Fields) -> Result<Value> {
    let mut store = Store::open()?;
    let root = digest(&json!(host.root.path()));
    if op == "inboxStatus" {
        let delivery = string(message, "delivery")?;
        return store
            .index
            .entries
            .iter()
            .find(|e| e.root == root && e.delivery == delivery)
            .map(Entry::receipt)
            .ok_or("not_found");
    }
    let label = string(message, "to")?;
    let device = store
        .devices
        .devices
        .iter()
        .find(|d| store.devices.on && d.inbox_only && d.label == label)
        .ok_or("no_device")?
        .sha256
        .clone();
    let path = Path::new(string(message, "path")?);
    let path = host.root.opened_here(path).map_err(|e| e.as_str())?;
    let title = optional(message, "title", 512)?.unwrap_or_else(|| {
        path.file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned()
    });
    if title.trim().is_empty() || title.chars().any(char::is_control) {
        return Err(BAD);
    }
    let note = optional(message, "note", 2048)?;
    let find = optional(message, "find", 1024)?;
    let key = optional(message, "key", 128)?.map(|k| files::hash(k.as_bytes()));
    let snapshot = host.root.snapshot(&path).map_err(|e| e.as_str())?;
    if snapshot.text.len() > MAX_UTF16 && snapshot.text.encode_utf16().count() > MAX_UTF16 {
        return Err("too_large");
    }
    let revision = snapshot.hash;
    // A report may still be generated in place, or atomically replaced.
    if host.root.fingerprint(&path).as_ref() != Some(&revision) {
        return Err("changed");
    }
    let document = digest(&json!(path));
    let delivery = digest(&json!([
        root, device, document, revision, title, note, find, key
    ]));
    let entry = Entry {
        delivery,
        key,
        root,
        device,
        document,
        revision,
        title: Some(title),
        note,
        find,
        at: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| UNAVAILABLE)?
            .as_secs(),
        bytes: snapshot.text.len() as u64,
        state: State::Queued,
        extra: Fields::new(),
    };
    store.enqueue(entry, snapshot.text.as_bytes())
}

pub fn request(host: &Host, credential: &Credential, message: &Fields) -> Result<Value> {
    let op = string(message, "op")?;
    let mut store = Store::open()?;
    let authorized = |s: &tailnet::State| {
        s.on && s
            .devices
            .iter()
            .any(|d| d.inbox_only && d.label == credential.0 && d.sha256 == credential.1)
    };
    if !authorized(&store.devices) {
        return Err("denied");
    }
    let root = digest(&json!(host.root.path()));
    let mine = |e: &Entry| e.root == root && e.device == credential.1;
    if op == "inbox" {
        let items = store
            .index
            .entries
            .iter()
            .filter(|e| e.pending() && mine(e))
            .map(Entry::item)
            .collect::<Vec<_>>();
        return Ok(json!({"items": items}));
    }
    if !matches!(op, "inboxRead" | "inboxAck") {
        return Err("unknown_op");
    }
    let delivery = string(message, "delivery")?;
    let index = store
        .index
        .entries
        .iter()
        .position(|e| e.delivery == delivery && mine(e))
        .ok_or("not_found")?;
    let entry = &mut store.index.entries[index];
    if op == "inboxRead" {
        if !entry.pending() {
            return Err("not_found");
        }
        let file = private_file(&store.dir.join(delivery), false).map_err(|_| UNAVAILABLE)?;
        let data = read(file, entry.bytes)?;
        if data.len() as u64 != entry.bytes || files::hash(&data) != entry.revision {
            return Err(UNAVAILABLE);
        }
        let revision = entry.revision.clone();
        drop(store);
        let data = STANDARD.encode(data);
        if !tailnet::load().is_ok_and(|s| authorized(&s)) {
            return Err("denied");
        }
        return Ok(json!({"delivery": delivery, "revision": revision, "data": data}));
    }
    if string(message, "revision")? != entry.revision {
        return Err("conflict");
    }
    let next = match string(message, "state")? {
        "transferred" => State::Transferred,
        "offline" if entry.state >= State::Transferred => State::Offline,
        "opened" if entry.state >= State::Offline => State::Opened,
        _ => return Err(BAD),
    };
    let state = entry.state.max(next);
    if entry.state < next {
        entry.advance(next);
        // A delivery that was pending for months is a new receipt today.
        if !entry.pending() {
            let receipt = store.index.entries.remove(index);
            store.index.entries.push(receipt);
        }
        store.save()?;
    }
    Ok(json!({"delivery": delivery, "state":state}))
}

fn parse(args: &[String]) -> Option<(Value, bool)> {
    let [mode, target, rest @ ..] = args else {
        return None;
    };
    let mut json_output = false;
    let mut args = rest.iter();
    let mut request = json!({"v":VERSION});
    match mode.as_str() {
        "--status" if hex(target) => {
            request["op"] = json!("inboxStatus");
            request["delivery"] = json!(target);
            if let Some(arg) = args.next() {
                if arg != "--json" || args.next().is_some() {
                    return None;
                }
                json_output = true;
            }
        }
        "--to" if tailnet::clean_label(target).as_ref() == Some(target) => {
            request["op"] = json!("inboxSend");
            request["to"] = json!(target);
            loop {
                match args.next()?.as_str() {
                    "--json" if !json_output => json_output = true,
                    "--" => {
                        let path = args.next()?;
                        if args.next().is_some() || !files::markdown(Path::new(path)) {
                            return None;
                        }
                        request["path"] = json!(fs::canonicalize(path).ok()?.to_str()?);
                        break;
                    }
                    flag @ ("--title" | "--find" | "--note" | "--key") => {
                        let name = &flag[2..];
                        if !request[name].is_null() {
                            return None;
                        }
                        request[name] = json!(args.next()?);
                    }
                    _ => return None,
                }
            }
        }
        _ => return None,
    }
    Some((request, json_output))
}

pub fn command(args: &[String]) -> i32 {
    let Some((request, json_output)) = parse(args) else {
        eprintln!("sidelit: use send --to LABEL [--title TEXT] [--note TEXT] [--find TEXT] [--key KEY] [--json] -- EXISTING.md or send --status DELIVERY [--json]");
        return crate::USAGE;
    };
    let local::Outcome::Answer(answer) = local::send(&request) else {
        eprintln!("sidelit: no receipt from the host. Delivery is uncertain. Check the running host before retrying.");
        return crate::NOT_OPENED;
    };
    if let (Some(delivery), Some(revision), Some(state)) = (
        answer["delivery"].as_str().filter(|id| hex(id)),
        answer["revision"].as_str().filter(|id| hex(id)),
        answer["state"].as_str().filter(|s| {
            matches!(
                *s,
                "queued" | "transferred" | "offline" | "opened" | "revoked"
            )
        }),
    ) {
        if answer["v"] == VERSION {
            if json_output {
                println!(
                    "{}",
                    json!({"schemaVersion":1,"delivery":delivery,"revision":revision,"state":state})
                );
            } else {
                println!("{state} {delivery}");
            }
            return 0;
        }
    }
    let reason = match answer["error"]["code"].as_str() {
        Some("too_many") => "the inbox is full. Sync the paired devices first",
        Some("no_device") => "no paired inbox with that exact label. Use sidelit-host devices",
        Some("not_found") => "no retained delivery here with that ID",
        Some("changed") => "the document changed during the snapshot. Wait for a complete file",
        Some("conflict") => {
            "that key was used with another payload or pairing. Check before sending again"
        }
        Some("unsupported_version") => "a newer Sidelit wrote the inbox. Update the host",
        Some("bad_request") => {
            "check the options and update the running host if it lacks inbox support"
        }
        Some("not_supported" | "not_text" | "too_large" | "denied") => {
            "use UTF-8 Markdown inside the served root, up to 4,194,304 UTF-16 units"
        }
        _ => "delivery uncertain. Check the running host and private inbox storage",
    };
    eprintln!("sidelit: {reason}");
    crate::NOT_OPENED
}
