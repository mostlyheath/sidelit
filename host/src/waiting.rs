//! The documents an agent handed over while no app took them: the one state a host keeps.
//!
//! One file, `waiting.json`, in the user's state folder (`$XDG_STATE_HOME/sidelit`, or
//! `~/.local/state/sidelit`): the folder 0700, the file 0600, written whole to a temporary file
//! in the same folder and renamed over the old one. It holds each request's canonical path, when it
//! was kept, and its own fields (source, stops, append), never a document's text. At most
//! MAX_ENTRIES are kept and the oldest fall off; a path handed over again replaces its entry.
//!
//! The file is the state: every change takes the lock, reads the file, changes it, and writes it,
//! so two hosts of the same user (an older one keeps its clients after a newer one starts) never
//! undo each other's changes. A file from a newer host is left as it is and nothing more is kept;
//! a file that cannot be read is set aside, never deleted, and a new list started. Fields this host does not
//! know, in the file, an entry, or a stop, are kept when it writes the list again.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    env, fs,
    io::{self, Read, Write},
    os::unix::{
        fs::{DirBuilderExt, MetadataExt, OpenOptionsExt, PermissionsExt},
        io::AsRawFd,
    },
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};

pub const FORMAT: u64 = 1;
pub const MAX_ENTRIES: usize = 200;
// Real entries are a path and a few short stops. These bound the file however long the stops are.
const MAX_BYTES: usize = 8 * 1024 * 1024;
const MAX_READ: u64 = 16 * 1024 * 1024;
pub const MAX_ID: usize = 64;
const FILE: &str = "waiting.json";
const LOCK: &str = "waiting.lock";

type Extra = serde_json::Map<String, Value>;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Stop {
    pub find: String,
    #[serde(default)]
    pub note: Option<String>,
    #[serde(flatten)]
    pub extra: Extra,
}

/// One request kept for later. Unknown fields in the file are kept, and not sent.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Entry {
    pub id: String,
    pub path: String,
    /// Seconds since 1970, on this machine's clock.
    pub at: u64,
    #[serde(default)]
    pub source: bool,
    #[serde(default)]
    pub stops: Vec<Stop>,
    #[serde(default)]
    pub append: bool,
    #[serde(flatten)]
    pub extra: Extra,
}

impl Entry {
    /// As `waiting` lists it: the stops are counted, not sent.
    pub fn listed(&self) -> Value {
        json!({"id": self.id, "path": self.path, "at": self.at, "source": self.source,
            "append": self.append, "stopCount": self.stops.len()})
    }

    /// As `take` returns it, with its stops. Fields only the file holds are not sent.
    pub fn whole(&self) -> Value {
        let stops: Vec<Value> = self
            .stops
            .iter()
            .map(|stop| json!({"find": stop.find, "note": stop.note}))
            .collect();
        json!({"id": self.id, "path": self.path, "at": self.at, "source": self.source,
            "append": self.append, "stops": stops})
    }

    /// The same entry without the fields this version does not know.
    fn known(&self) -> Entry {
        Entry {
            extra: Extra::new(),
            stops: self
                .stops
                .iter()
                .map(|stop| Stop {
                    extra: Extra::new(),
                    ..stop.clone()
                })
                .collect(),
            ..self.clone()
        }
    }

    fn ok(&self) -> bool {
        !self.id.is_empty()
            && self.id.len() <= MAX_ID
            && self.path.starts_with('/')
            && self.stops.len() <= 20
    }
}

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Problem {
    /// The file was written by a newer host; it is left as it is.
    Newer,
    /// No private state folder could be found or made, or the file could not be written.
    Unavailable,
}

/// `$XDG_STATE_HOME/sidelit`, or `~/.local/state/sidelit`.
pub fn folder() -> Option<PathBuf> {
    let absolute = |name: &str| {
        env::var_os(name)
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
    };
    absolute("XDG_STATE_HOME")
        .or_else(|| absolute("HOME").map(|home| home.join(".local/state")))
        .map(|dir| dir.join("sidelit"))
}

fn uid() -> u32 {
    unsafe { libc::getuid() }
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn new_id() -> Option<String> {
    let mut bytes = [0u8; 8];
    getrandom::fill(&mut bytes).ok()?;
    Some(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

/// What reading the file found.
enum Found {
    Entries(Vec<Entry>, Extra),
    Newer,
    Unreadable,
}

fn parse(bytes: &[u8]) -> Found {
    let Ok(Value::Object(mut file)) = serde_json::from_slice::<Value>(bytes) else {
        return Found::Unreadable;
    };
    match file.get("version").and_then(Value::as_u64) {
        Some(FORMAT) => {}
        Some(v) if v > FORMAT => return Found::Newer,
        _ => return Found::Unreadable,
    }
    let Some(list) = file.get("entries").and_then(Value::as_array) else {
        return Found::Unreadable;
    };
    // One entry that cannot be read is left out, not the whole list.
    let mut entries: Vec<Entry> = list
        .iter()
        .filter_map(|v| serde_json::from_value::<Entry>(v.clone()).ok())
        .filter(Entry::ok)
        .collect();
    let excess = entries.len().saturating_sub(MAX_ENTRIES);
    entries.drain(..excess);
    file.remove("version");
    file.remove("entries");
    Found::Entries(entries, file)
}

fn render(entries: &[Entry], extra: &Extra) -> String {
    let mut file = extra.clone();
    file.insert("version".into(), json!(FORMAT));
    file.insert("entries".into(), json!(entries));
    Value::Object(file).to_string()
}

/// The list in one folder. Every call takes the folder's lock for its whole read and write.
pub struct Store {
    dir: Option<PathBuf>,
    said: AtomicBool,
}

struct Locked(fs::File);

impl Drop for Locked {
    fn drop(&mut self) {
        unsafe { libc::flock(self.0.as_raw_fd(), libc::LOCK_UN) };
    }
}

impl Store {
    pub fn new(dir: Option<PathBuf>) -> Store {
        Store {
            dir,
            said: AtomicBool::new(false),
        }
    }

    /// Standard error, once per process: never a document's name, only the state file's.
    fn say(&self, text: &str) {
        if !self.said.swap(true, Ordering::SeqCst) {
            eprintln!("sidelit-host: {text}");
        }
    }

    /// Makes the folder if needed. It must be a real folder of this user's; one that others could
    /// read is closed to them first.
    fn private(&self, make: bool) -> Result<Option<&Path>, Problem> {
        let dir = self.dir.as_deref().ok_or(Problem::Unavailable)?;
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
            Err(_) if !make => return Ok(None),
            Err(_) => return Err(Problem::Unavailable),
        };
        if !meta.file_type().is_dir() || meta.uid() != uid() {
            return Err(Problem::Unavailable);
        }
        if meta.mode() & 0o077 != 0
            && fs::set_permissions(dir, fs::Permissions::from_mode(0o700)).is_err()
        {
            return Err(Problem::Unavailable);
        }
        Ok(Some(dir))
    }

    fn lock(dir: &Path) -> Result<Locked, Problem> {
        let file = fs::OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
            .open(dir.join(LOCK))
            .map_err(|_| Problem::Unavailable)?;
        if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX) } != 0 {
            return Err(Problem::Unavailable);
        }
        Ok(Locked(file))
    }

    /// Reads the list under the lock. A file that cannot be read is set aside and the list starts
    /// empty; one from a newer host is left alone.
    fn read(&self, dir: &Path) -> Result<(Vec<Entry>, Extra), Problem> {
        let path = dir.join(FILE);
        let found = match fs::symlink_metadata(&path) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Default::default()),
            Err(_) => return Err(Problem::Unavailable),
            Ok(meta) if !meta.file_type().is_file() || meta.len() > MAX_READ => Found::Unreadable,
            Ok(_) => {
                let mut bytes = Vec::new();
                let opened = fs::OpenOptions::new()
                    .read(true)
                    .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
                    .open(&path);
                let Ok(file) = opened else {
                    return Err(Problem::Unavailable);
                };
                // Only a file this user wrote and no one else can write is believed: its entries
                // become grants in the app when the person opens them.
                match file.metadata() {
                    Ok(meta) if meta.uid() != uid() || meta.mode() & 0o002 != 0 => {
                        Found::Unreadable
                    }
                    Ok(_) => match file.take(MAX_READ + 1).read_to_end(&mut bytes) {
                        Ok(_) => parse(&bytes),
                        Err(_) => return Err(Problem::Unavailable),
                    },
                    Err(_) => return Err(Problem::Unavailable),
                }
            }
        };
        match found {
            Found::Entries(entries, extra) => Ok((entries, extra)),
            Found::Newer => {
                self.say(&format!(
                    "{} was written by a newer Sidelit host; it is left as it is, and no request is kept until that host runs again",
                    path.display()
                ));
                Err(Problem::Newer)
            }
            Found::Unreadable => {
                let aside = dir.join(format!("{FILE}.unreadable-{}", now()));
                if fs::rename(&path, &aside).is_err() {
                    return Err(Problem::Unavailable);
                }
                eprintln!(
                    "sidelit-host: {} could not be read; it was set aside as {} and a new list started",
                    path.display(),
                    aside.display()
                );
                Ok(Default::default())
            }
        }
    }

    fn write(dir: &Path, entries: &[Entry], extra: &Extra) -> Result<(), Problem> {
        let fail = |_| Problem::Unavailable;
        // A host killed between writing and renaming leaves its temporary copy. Under the lock no
        // other write is under way, so any found now is such a leftover.
        if let Ok(names) = fs::read_dir(dir) {
            for name in names.flatten() {
                if name.file_name().to_string_lossy().starts_with(".waiting-") {
                    let _ = fs::remove_file(name.path());
                }
            }
        }
        let mut temp = tempfile::Builder::new()
            .prefix(".waiting-")
            .permissions(fs::Permissions::from_mode(0o600))
            .tempfile_in(dir)
            .map_err(fail)?;
        // The bound holds whatever the fields beside the list hold: past it, they are not kept.
        let mut text = render(entries, extra);
        if text.len() > MAX_BYTES {
            text = render(entries, &Extra::new());
        }
        if text.len() > MAX_BYTES {
            let known: Vec<Entry> = entries.iter().map(Entry::known).collect();
            text = render(&known, &Extra::new());
        }
        temp.write_all(text.as_bytes()).map_err(fail)?;
        temp.as_file().sync_all().map_err(fail)?;
        temp.persist(dir.join(FILE))
            .map_err(|_| Problem::Unavailable)?;
        if let Ok(folder) = fs::File::open(dir) {
            let _ = folder.sync_all();
        }
        Ok(())
    }

    /// Runs `change` on the list under the lock and writes it when `change` says it changed.
    fn change<T>(
        &self,
        make: bool,
        change: impl FnOnce(&mut Vec<Entry>) -> (T, bool),
    ) -> Result<Option<T>, Problem> {
        let Some(dir) = self.private(make)? else {
            return Ok(None);
        };
        let _lock = Self::lock(dir)?;
        let (mut entries, extra) = self.read(dir)?;
        let (result, changed) = change(&mut entries);
        if changed {
            Self::write(dir, &entries, &extra)?;
        }
        Ok(Some(result))
    }

    /// Keeps a request. A path kept before is replaced, as the newest; past the bounds the oldest
    /// fall off. Returns the new entry's id.
    pub fn keep(
        &self,
        path: &str,
        source: bool,
        stops: Vec<Stop>,
        append: bool,
    ) -> Result<String, Problem> {
        let id = new_id().ok_or(Problem::Unavailable)?;
        let entry = Entry {
            id: id.clone(),
            path: path.to_string(),
            at: now(),
            source,
            stops,
            append,
            extra: Extra::new(),
        };
        self.change(true, |entries| {
            entries.retain(|e| e.path != entry.path);
            entries.push(entry);
            let excess = entries.len().saturating_sub(MAX_ENTRIES);
            entries.drain(..excess);
            while entries.len() > 1 && render(entries, &Extra::new()).len() > MAX_BYTES {
                entries.remove(0);
            }
            ((), true)
        })?;
        Ok(id)
    }

    /// The entries inside `root`, newest first.
    pub fn list(&self, root: &Path) -> Result<Vec<Entry>, Problem> {
        let entries = self
            .change(false, |entries| (entries.clone(), false))?
            .unwrap_or_default();
        Ok(entries
            .into_iter()
            .rev()
            .filter(|e| Path::new(&e.path).starts_with(root))
            .collect())
    }

    /// Removes one entry inside `root` and returns it. `None` when another client took or dismissed
    /// it first, or when it is not one `mine` says the asking client is told of.
    pub fn take(
        &self,
        root: &Path,
        id: &str,
        mine: impl Fn(&Entry) -> bool,
    ) -> Result<Option<Entry>, Problem> {
        Ok(self
            .change(false, |entries| {
                let at = entries
                    .iter()
                    .position(|e| e.id == id && Path::new(&e.path).starts_with(root) && mine(e));
                match at {
                    Some(at) => (Some(entries.remove(at)), true),
                    None => (None, false),
                }
            })?
            .flatten())
    }

    /// Removes the entries inside `root` with these ids, and says how many there were.
    pub fn dismiss(&self, root: &Path, ids: &[String]) -> Result<usize, Problem> {
        Ok(self
            .change(false, |entries| {
                let before = entries.len();
                entries.retain(|e| !(ids.contains(&e.id) && Path::new(&e.path).starts_with(root)));
                let gone = before - entries.len();
                (gone, gone > 0)
            })?
            .unwrap_or(0))
    }
}

/// For `sidelit-host doctor`: how many are waiting, read without the lock and without changing
/// anything, not even a file that cannot be read.
pub fn count(dir: Option<&Path>) -> Result<usize, &'static str> {
    let dir = dir.ok_or("no state folder")?;
    let path = dir.join(FILE);
    let meta = match fs::symlink_metadata(&path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(0),
        Err(_) => return Err("the list cannot be read"),
        Ok(meta) => meta,
    };
    if !meta.file_type().is_file() || meta.len() > MAX_READ {
        return Err("the list cannot be read");
    }
    let bytes = fs::read(&path).map_err(|_| "the list cannot be read")?;
    match parse(&bytes) {
        Found::Entries(entries, _) => Ok(entries.len()),
        Found::Newer => Err("the list was written by a newer Sidelit host"),
        Found::Unreadable => {
            Err("the list cannot be read; the host sets it aside when it next changes it")
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> (tempfile::TempDir, Store, PathBuf) {
        let base = tempfile::tempdir().unwrap();
        let dir = base.path().join("state/sidelit");
        (base, Store::new(Some(dir.clone())), dir)
    }

    fn mode(path: &Path) -> u32 {
        fs::symlink_metadata(path).unwrap().permissions().mode() & 0o777
    }

    #[test]
    fn nothing_is_made_until_something_is_kept() {
        let (_base, store, dir) = store();
        assert_eq!(store.list(Path::new("/")).unwrap(), vec![]);
        assert_eq!(store.take(Path::new("/"), "x", |_| true).unwrap(), None);
        assert_eq!(store.dismiss(Path::new("/"), &["x".into()]).unwrap(), 0);
        assert!(!dir.exists());
        store.keep("/r/a.md", false, vec![], false).unwrap();
        assert_eq!(mode(&dir), 0o700);
        assert_eq!(mode(&dir.join(FILE)), 0o600);
        assert_eq!(mode(&dir.join(LOCK)), 0o600);
    }

    #[test]
    fn kept_newest_first_once_each_and_bounded() {
        let (_base, store, dir) = store();
        let stops = vec![Stop {
            find: "Results".into(),
            note: Some("why".into()),
            extra: Default::default(),
        }];
        let first = store.keep("/r/a.md", false, vec![], false).unwrap();
        store.keep("/r/b.md", true, stops.clone(), true).unwrap();
        let again = store.keep("/r/a.md", false, vec![], false).unwrap();
        assert_ne!(first, again);
        let listed = store.list(Path::new("/r")).unwrap();
        assert_eq!(
            listed.iter().map(|e| e.path.as_str()).collect::<Vec<_>>(),
            ["/r/a.md", "/r/b.md"]
        );
        assert_eq!(listed[0].id, again);
        assert_eq!(listed[1].stops, stops);
        assert!(listed[1].source && listed[1].append);
        assert_eq!(listed[1].listed()["stopCount"], 1);
        assert!(listed[1].listed().get("stops").is_none());
        assert_eq!(store.list(Path::new("/elsewhere")).unwrap(), vec![]);

        for i in 0..MAX_ENTRIES + 5 {
            store
                .keep(&format!("/r/{i}.md"), false, vec![], false)
                .unwrap();
        }
        let listed = store.list(Path::new("/r")).unwrap();
        assert_eq!(listed.len(), MAX_ENTRIES);
        assert_eq!(listed[0].path, format!("/r/{}.md", MAX_ENTRIES + 4));
        assert_eq!(listed.last().unwrap().path, "/r/5.md");
        let text = fs::read_to_string(dir.join(FILE)).unwrap();
        assert!(!text.contains("a.md"), "the oldest fell off");
    }

    #[test]
    fn the_file_bounds_its_bytes() {
        let (_base, store, dir) = store();
        let big: Vec<Stop> = (0..20)
            .map(|_| Stop {
                find: "\u{1}".repeat(300),
                note: Some("\u{1}".repeat(500)),
                extra: Default::default(),
            })
            .collect();
        for i in 0..MAX_ENTRIES {
            store
                .keep(&format!("/r/{i}.md"), false, big.clone(), true)
                .unwrap();
        }
        assert!(fs::metadata(dir.join(FILE)).unwrap().len() as usize <= MAX_BYTES);
        let listed = store.list(Path::new("/r")).unwrap();
        assert!(listed.len() < MAX_ENTRIES);
        assert_eq!(listed[0].path, format!("/r/{}.md", MAX_ENTRIES - 1));
    }

    #[test]
    fn take_and_dismiss_remove_once() {
        let (_base, store, _dir) = store();
        let a = store.keep("/r/a.md", false, vec![], false).unwrap();
        let b = store.keep("/r/b.md", false, vec![], false).unwrap();
        let c = store.keep("/r/c.md", false, vec![], false).unwrap();
        assert_eq!(store.take(Path::new("/other"), &a, |_| true).unwrap(), None);
        assert_eq!(
            store
                .take(Path::new("/r"), &a, |_| true)
                .unwrap()
                .unwrap()
                .path,
            "/r/a.md"
        );
        assert_eq!(store.take(Path::new("/r"), &a, |_| true).unwrap(), None);
        assert_eq!(
            store
                .dismiss(Path::new("/r"), &[b.clone(), c.clone(), a.clone()])
                .unwrap(),
            2
        );
        assert_eq!(store.dismiss(Path::new("/r"), &[b]).unwrap(), 0);
        assert!(store.list(Path::new("/r")).unwrap().is_empty());
    }

    #[test]
    fn a_newer_file_is_left_alone_and_a_broken_one_set_aside() {
        let (_base, store, dir) = store();
        fs::create_dir_all(&dir).unwrap();
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o755)).unwrap();
        let newer = r#"{"version":2,"entries":[{"what":"is this"}]}"#;
        fs::write(dir.join(FILE), newer).unwrap();
        assert_eq!(store.list(Path::new("/")), Err(Problem::Newer));
        assert_eq!(
            store.keep("/r/a.md", false, vec![], false),
            Err(Problem::Newer)
        );
        assert_eq!(fs::read_to_string(dir.join(FILE)).unwrap(), newer);
        assert_eq!(mode(&dir), 0o700, "the folder is closed to others");
        assert_eq!(
            count(Some(&dir)),
            Err("the list was written by a newer Sidelit host")
        );

        fs::write(dir.join(FILE), "{not json").unwrap();
        assert!(count(Some(&dir)).is_err());
        assert!(dir.join(FILE).exists(), "doctor changes nothing");
        assert_eq!(store.list(Path::new("/")).unwrap(), vec![]);
        let aside: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| n.starts_with("waiting.json.unreadable-"))
            .collect();
        assert_eq!(aside.len(), 1);
        assert_eq!(
            fs::read_to_string(dir.join(&aside[0])).unwrap(),
            "{not json"
        );
        store.keep("/r/a.md", false, vec![], false).unwrap();
        assert_eq!(count(Some(&dir)), Ok(1));
    }

    #[test]
    fn unknown_fields_and_bad_entries_are_passed_over() {
        let (_base, store, dir) = store();
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join(FILE),
            r#"{"version":1,"later":true,"entries":[
                {"id":"a1","path":"/r/a.md","at":5,"source":true,"stops":[],"append":false,"colour":"blue"},
                {"id":"b1","path":"relative.md","at":6},
                {"id":7,"path":"/r/c.md","at":7},
                {"id":"d1","path":"/r/d.md","at":8}
            ]}"#,
        )
        .unwrap();
        let listed = store.list(Path::new("/r")).unwrap();
        assert_eq!(
            listed.iter().map(|e| e.id.as_str()).collect::<Vec<_>>(),
            ["d1", "a1"]
        );
        assert!(listed[1].source);
    }

    #[test]
    fn a_file_others_could_write_is_set_aside_and_leftovers_go() {
        let (_base, store, dir) = store();
        store.keep("/r/a.md", false, vec![], false).unwrap();
        fs::set_permissions(dir.join(FILE), fs::Permissions::from_mode(0o666)).unwrap();
        fs::write(dir.join(".waiting-leftover"), "old copy").unwrap();
        assert_eq!(store.list(Path::new("/r")).unwrap(), vec![], "not believed");
        store.keep("/r/b.md", false, vec![], false).unwrap();
        assert!(!dir.join(".waiting-leftover").exists());
        assert_eq!(store.list(Path::new("/r")).unwrap().len(), 1);
    }

    #[test]
    fn a_folder_that_is_not_ours_is_not_used() {
        let base = tempfile::tempdir().unwrap();
        let real = base.path().join("real");
        fs::create_dir(&real).unwrap();
        let link = base.path().join("link");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        let store = Store::new(Some(link));
        assert_eq!(
            store.keep("/r/a.md", false, vec![], false),
            Err(Problem::Unavailable)
        );
        assert_eq!(
            Store::new(None).keep("/r/a.md", false, vec![], false),
            Err(Problem::Unavailable)
        );
    }

    // Written by 0.12's own `keep`, in the commit that added tests/fixtures/compat.
    fn fixture() -> Vec<u8> {
        fs::read(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../tests/fixtures/compat/0.12/host/waiting.json"),
        )
        .unwrap()
    }

    #[test]
    fn the_list_0_12_kept_is_read_and_written_back_the_same() {
        let (_base, store, dir) = store();
        fs::create_dir_all(&dir).unwrap();
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).unwrap();
        fs::write(dir.join(FILE), fixture()).unwrap();
        fs::set_permissions(dir.join(FILE), fs::Permissions::from_mode(0o600)).unwrap();
        let listed = store.list(Path::new("/home/someone")).unwrap();
        assert_eq!(listed.len(), 2);
        assert_eq!(listed[0].stops[0].note.as_deref(), Some("Start here"));
        assert_eq!(store.dismiss(Path::new("/"), &["none".into()]).unwrap(), 0);
        // Taking nothing writes nothing; dismissing one writes the rest as 0.12 wrote them.
        assert_eq!(fs::read(dir.join(FILE)).unwrap(), fixture());
        let id = listed[1].id.clone();
        store.dismiss(Path::new("/"), &[id]).unwrap();
        let written: Value = serde_json::from_slice(&fs::read(dir.join(FILE)).unwrap()).unwrap();
        let mut expected: Value = serde_json::from_slice(&fixture()).unwrap();
        expected["entries"].as_array_mut().unwrap().remove(0);
        assert_eq!(written, expected);
    }

    #[test]
    fn unknown_fields_are_kept_when_the_list_is_written_again_and_never_sent() {
        let (_base, store, dir) = store();
        fs::create_dir_all(&dir).unwrap();
        let mut value: Value = serde_json::from_slice(&fixture()).unwrap();
        value["later"] = json!({"a": 1});
        value["entries"][1]["colour"] = json!("blue");
        value["entries"][1]["stops"][0]["at"] = json!(3);
        fs::write(dir.join(FILE), value.to_string()).unwrap();
        let listed = store.list(Path::new("/")).unwrap();
        assert!(listed
            .iter()
            .any(|entry| entry.extra.contains_key("colour")));
        for entry in &listed {
            let (listed, whole) = (entry.listed().to_string(), entry.whole().to_string());
            assert!(!listed.contains("colour") && !whole.contains("colour"));
            assert!(!whole.contains("\"at\":3"), "{whole}");
        }
        store
            .keep("/home/someone/notes/c.md", false, vec![], false)
            .unwrap();
        let written: Value = serde_json::from_slice(&fs::read(dir.join(FILE)).unwrap()).unwrap();
        assert_eq!(written["later"]["a"], 1);
        assert_eq!(written["entries"][1]["colour"], "blue");
        assert_eq!(written["entries"][1]["stops"][0]["at"], 3);
        assert_eq!(written["version"], FORMAT);
        // A field so large the list would pass its bound is not kept, inside an entry as beside the list.
        value["entries"][1]["stops"][0]["at"] = json!("x".repeat(MAX_BYTES));
        fs::write(dir.join(FILE), value.to_string()).unwrap();
        store
            .keep("/home/someone/notes/d.md", false, vec![], false)
            .unwrap();
        assert!(fs::metadata(dir.join(FILE)).unwrap().len() as usize <= MAX_BYTES);
    }
}
