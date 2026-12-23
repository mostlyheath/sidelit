use crate::{
    agents::{self, FeedbackMessage},
    files::{self, Result, Snapshot},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs,
    io::{self, BufRead, BufReader, BufWriter, Seek, Write},
    path::{Component, Path, PathBuf},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

const MAX_SESSION_BYTES: u64 = 64 * 1024 * 1024;
const RETENTION_SECONDS: u64 = 7 * 24 * 60 * 60;

// Bound the encoded record as it is streamed to the private temporary file.
// JSON escaping can exceed the size of an otherwise valid session.
struct CheckpointWriter<'a> {
    file: &'a mut fs::File,
    remaining: u64,
}

impl Write for CheckpointWriter<'_> {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        if bytes.len() as u64 > self.remaining {
            return Err(io::Error::other(
                "Encoded recovery session exceeds 64 MiB; the previous checkpoint was kept",
            ));
        }
        let n = self.file.write(bytes)?;
        self.remaining -= n as u64;
        Ok(n)
    }

    fn flush(&mut self) -> io::Result<()> {
        self.file.flush()
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Rendered,
    Source,
}

// Fields this version does not know are passed over. A session is written whole from the window's tabs each time, so
// those inside it are not kept; those beside it in the record are.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Draft<T = String> {
    pub path: PathBuf,
    pub text: T,
    pub disk: Snapshot,
    pub mode: Mode,
}

/// A request not yet sent, or an edit to a saved note not yet saved, as the composer held it. Restoring puts it back
/// in the composer as a draft; nothing is sent or saved by restoring.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Unsent {
    pub kind: String,
    pub message: FeedbackMessage,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Session<T = String> {
    pub documents: Vec<Draft<T>>,
    pub workspace: Option<PathBuf>,
    pub active: Option<PathBuf>,
    // Left out when there is none, so a checkpoint without one is the file an older Sidelit wrote and can read.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unsent: Option<Unsent>,
}

// Only the IPC input accepts a reference. A stored checkpoint always
// contains both strings, even when the draft equals the supplied baseline.
#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
pub enum DraftInput {
    Text(String),
    Reference { from: TextSource },
}

#[derive(Deserialize)]
pub enum TextSource {
    #[serde(rename = "disk-v1")]
    Disk,
}

impl Session<DraftInput> {
    pub fn expand(self) -> Session {
        let documents = self
            .documents
            .into_iter()
            .map(|doc| Draft {
                path: doc.path,
                text: match doc.text {
                    DraftInput::Text(text) => text,
                    DraftInput::Reference {
                        from: TextSource::Disk,
                    } => doc.disk.text.clone(),
                },
                disk: doc.disk,
                mode: doc.mode,
            })
            .collect();
        Session {
            documents,
            active: self.active,
            workspace: self.workspace,
            unsent: self.unsent,
        }
    }
}

impl Session {
    pub fn validate(&self) -> Result<()> {
        let valid_path = |p: &Path| {
            p.is_absolute()
                && p.components()
                    .all(|c| matches!(c, Component::RootDir | Component::Normal(_)))
        };
        let mut paths = HashSet::new();
        let mut bytes = 0u64;
        if self.documents.len() > 100 {
            return Err("Recovery supports at most 100 tabs".into());
        }
        for doc in &self.documents {
            if !valid_path(&doc.path)
                || !files::supported_document(&doc.path)
                || !paths.insert(doc.path.clone())
            {
                return Err("Invalid or duplicate recovery path".into());
            }
            if doc.text.len() as u64 > files::MAX_BYTES
                || doc.disk.text.len() as u64 > files::MAX_BYTES
            {
                return Err("A recovery document exceeds 16 MiB".into());
            }
            bytes += (doc.text.len() + doc.disk.text.len()) as u64;
            if bytes > MAX_SESSION_BYTES {
                return Err("Recovery session exceeds 64 MiB".into());
            }
            if files::hash(doc.disk.text.as_bytes()) != doc.disk.hash {
                return Err("Recovery baseline hash does not match its text".into());
            }
        }
        if self.active.as_ref().is_some_and(|p| !paths.contains(p))
            || self.workspace.as_ref().is_some_and(|p| !valid_path(p))
        {
            return Err("Invalid recovery workspace or active tab".into());
        }
        if let Some(unsent) = &self.unsent {
            self.check_unsent(unsent)?;
        }
        Ok(())
    }
    fn check_unsent(&self, unsent: &Unsent) -> Result<()> {
        agents::validate_note(&unsent.message, true)?;
        let document = &unsent.message.document;
        let note = unsent.kind == "note";
        // A request about a document goes with that document's tab; one about a page has no path. A note can be
        // edited with its document closed: its path is only kept, never read or granted.
        let path_ok = |p: &str| {
            let p = Path::new(p);
            p.is_absolute()
                && p.components()
                    .all(|c| matches!(c, Component::RootDir | Component::Normal(_)))
                && (note || self.documents.iter().any(|d| d.path == p))
        };
        let documents: u64 = self
            .documents
            .iter()
            .map(|d| (d.text.len() + d.disk.text.len()) as u64)
            .sum();
        let own = serde_json::to_vec(unsent).map_or(u64::MAX, |b| b.len() as u64);
        if !matches!(unsent.kind.as_str(), "request" | "note")
            || document.get("unsavedChanges").is_some()
            || document
                .get("path")
                .is_some_and(|p| p.as_str().is_none_or(|p| !path_ok(p)))
            || documents.saturating_add(own) > MAX_SESSION_BYTES
        {
            return Err("Invalid unsent request in recovery".into());
        }
        Ok(())
    }
    /// Leaves out an unsent request that fails its checks, so it cannot cost the drafts their checkpoint.
    pub fn drop_invalid_unsent(&mut self) {
        if self
            .unsent
            .as_ref()
            .is_some_and(|u| self.check_unsent(u).is_err())
        {
            self.unsent = None;
        }
    }
}

/// The recovery file's format. A file with no `version` is read as 1, which is what 0.12 wrote. A file with a later one
/// is from a newer Sidelit: it is not read, not rewritten, and not deleted unless the person deletes it.
pub const FORMAT: u64 = 1;
const LEFT_ALONE: &str = "Recovery data saved by a newer Sidelit was left alone: this version cannot read it, so recovery stays off.";

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Record {
    #[serde(default = "first")]
    version: u64,
    pub enabled: bool,
    saved_at: u64,
    pub session: Option<Session>,
    #[serde(flatten)]
    extra: serde_json::Map<String, serde_json::Value>,
}
fn first() -> u64 {
    1
}
impl Default for Record {
    fn default() -> Self {
        Self {
            version: FORMAT,
            enabled: false,
            saved_at: 0,
            session: None,
            extra: Default::default(),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    enabled: bool,
    available: bool,
    saved_at: u64,
    count: usize,
    dirty: usize,
    // On because this copy of Sidelit never chose, not because the person turned it on.
    by_default: bool,
    // "request" or "note" when the saved session holds one not yet sent or saved.
    unsent: Option<String>,
    /// The version of recovery data from a newer Sidelit, left alone.
    #[serde(skip_serializing_if = "Option::is_none")]
    newer: Option<u64>,
}
impl Record {
    pub fn status(&self, by_default: bool) -> Status {
        let docs = self
            .session
            .as_ref()
            .map(|s| s.documents.as_slice())
            .unwrap_or_default();
        Status {
            enabled: self.enabled,
            available: self.session.as_ref().is_some_and(|s| {
                !s.documents.is_empty() || s.workspace.is_some() || s.unsent.is_some()
            }),
            saved_at: self.saved_at,
            count: docs.len(),
            dirty: docs.iter().filter(|d| d.text != d.disk.text).count(),
            by_default,
            unsent: self
                .session
                .as_ref()
                .and_then(|s| s.unsent.as_ref())
                .map(|u| u.kind.clone()),
            newer: None,
        }
    }
}

#[derive(Default)]
pub struct Recovery(pub Mutex<Store>);
#[derive(Default)]
pub struct Store {
    record: Option<Record>,
    by_default: bool,
    /// The file on disk is from a newer Sidelit, of this version.
    newer: Option<u64>,
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

// The previous session is already in memory. Compare its serialized bytes
// with the file in bounded chunks, falling back to the version probe on any
// difference. Never infer that a checkpoint is unchanged from its metadata.
struct CompareCheckpoint<R>(R);

impl<R: BufRead> Write for CompareCheckpoint<R> {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        let disk = self.0.fill_buf()?;
        let n = disk.len().min(bytes.len());
        if disk[..n] != bytes[..n] {
            return Err(io::Error::other("Checkpoint changed"));
        }
        self.0.consume(n);
        Ok(n)
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

fn newer_checkpoint(path: &Path, previous: Option<&Record>) -> Option<u64> {
    let mut file = files::open_private(path).ok()?;
    if let Some(record) = previous {
        let bounded = files::bounded_reader(&file, files::MAX_VERSION_PROBE).ok()?;
        let mut disk = CompareCheckpoint(BufReader::with_capacity(64 * 1024, bounded));
        let mut writer = BufWriter::with_capacity(64 * 1024, &mut disk);
        let matched = serde_json::to_writer(&mut writer, record).is_ok() && writer.flush().is_ok();
        drop(writer);
        if matched && disk.0.fill_buf().is_ok_and(|tail| tail.is_empty()) {
            return None;
        }
        file.rewind().ok()?;
    }
    let bytes = files::read_file(&file, files::MAX_VERSION_PROBE).ok()?;
    files::newer_format(&serde_json::from_slice(&bytes).ok()?, "version", FORMAT)
}

impl Store {
    /// The version of recovery data from a newer Sidelit, once loaded. For Copy Diagnostics.
    pub fn newer(&self) -> Option<u64> {
        self.newer
    }
    pub fn load(&mut self, path: &Path) -> Result<&Record> {
        if self.record.is_none() {
            let unreadable = |e: String| {
                format!("Cannot read recovery data: {e}. Delete it in Session & Recovery to start again.")
            };
            let mut record: Record = if path.try_exists().map_err(|e| e.to_string())? {
                // A newer version's data may be past this version's bound, or in a shape it cannot parse.
                let value = files::read_bytes(path, MAX_SESSION_BYTES).and_then(|bytes| {
                    serde_json::from_slice::<serde_json::Value>(&bytes)
                        .map_err(|e| unreadable(e.to_string()))
                });
                let newer = match &value {
                    Ok(value) => files::newer_format(value, "version", FORMAT),
                    Err(_) => files::newer_file(path, "version", FORMAT),
                };
                if let Some(version) = newer {
                    // Read as off and empty; nothing here writes until the person deletes it.
                    self.newer = Some(version);
                    self.record = Some(Record::default());
                    return Ok(self.record.as_ref().unwrap());
                }
                serde_json::from_value(value?).map_err(|e| unreadable(e.to_string()))?
            } else {
                // On unless the person turned it off. Turning it off deletes the file and keeps its private folder,
                // which nothing else makes: every Sidelit made it only on turning recovery on, and kept it on
                // turning recovery off. So no folder means this copy never chose.
                let chosen = path
                    .parent()
                    .map_or(Ok(false), Path::try_exists)
                    .map_err(|e| e.to_string())?;
                self.by_default = !chosen;
                Record {
                    enabled: !chosen,
                    ..Record::default()
                }
            };
            if record.version != FORMAT {
                return Err("Unsupported recovery version; the saved data was not changed".into());
            }
            if let Some(session) = &record.session {
                session.validate()?;
            }
            if record.session.is_some() && now().saturating_sub(record.saved_at) > RETENTION_SECONDS
            {
                record.session = None;
                self.write(path, record)?;
            } else {
                self.record = Some(record);
            }
        }
        Ok(self.record.as_ref().unwrap())
    }
    /// The status of what `load` read, or None before it has.
    pub fn status(&self) -> Option<Status> {
        self.record.as_ref().map(|r| Status {
            newer: self.newer,
            ..r.status(self.by_default)
        })
    }
    fn private_folder(path: &Path) -> Result<&Path> {
        let parent = path.parent().ok_or("Missing recovery directory")?;
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(parent, fs::Permissions::from_mode(0o700))
                .map_err(|e| e.to_string())?;
        }
        Ok(parent)
    }
    fn write(&mut self, path: &Path, mut record: Record) -> Result<()> {
        // A newer Sidelit may have written here since this one read the file.
        if let Some(version) = newer_checkpoint(path, self.record.as_ref()) {
            self.newer = Some(version);
            self.record = Some(Record::default());
            self.by_default = false;
            return Err(LEFT_ALONE.into());
        }
        record.saved_at = now();
        // Only an intentional opt-out should leave an empty recovery folder. Never remove a
        // pre-existing folder or one containing a checkpoint, even if syncing it failed.
        let parent = path.parent().ok_or("Missing recovery directory")?;
        let fresh = !parent.try_exists().map_err(|e| e.to_string())?;
        if let Err(error) = Self::persist(path, &record) {
            if fresh {
                let _ = fs::remove_dir(parent);
            }
            return Err(error);
        }
        self.record = Some(record);
        self.by_default = false;
        Ok(())
    }
    fn persist(path: &Path, record: &Record) -> Result<()> {
        let parent = Self::private_folder(path)?;
        let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
        {
            let mut writer = BufWriter::with_capacity(
                64 * 1024,
                CheckpointWriter {
                    file: temp.as_file_mut(),
                    remaining: MAX_SESSION_BYTES,
                },
            );
            serde_json::to_writer(&mut writer, record).map_err(|e| e.to_string())?;
            writer.flush().map_err(|e| e.to_string())?;
        }
        temp.as_file().sync_all().map_err(|e| e.to_string())?;
        temp.persist(path).map_err(|e| e.to_string())?;
        fs::File::open(parent)
            .and_then(|f| f.sync_all())
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    pub fn enable(&mut self, path: &Path, enabled: bool) -> Result<Status> {
        if !enabled {
            match fs::remove_file(path) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(e.to_string()),
            }
            // The empty folder is what says the person chose off (see `load`).
            let parent = Self::private_folder(path)?;
            fs::File::open(parent)
                .and_then(|f| f.sync_all())
                .map_err(|e| e.to_string())?;
            self.record = Some(Record::default());
            self.by_default = false;
            self.newer = None;
        } else {
            let mut record = self.load(path)?.clone();
            if self.newer.is_some() {
                return Err(LEFT_ALONE.into());
            }
            record.enabled = true;
            self.write(path, record)?;
        }
        Ok(self.record.as_ref().unwrap().status(false))
    }
    pub fn checkpoint(&mut self, path: &Path, session: Session) -> Result<()> {
        let record = self.load(path)?;
        let (enabled, extra) = (record.enabled, record.extra.clone());
        if self.newer.is_some() {
            return Err(LEFT_ALONE.into());
        }
        if !enabled {
            return Err("Recovery is turned off".into());
        }
        session.validate()?;
        self.write(
            path,
            Record {
                version: FORMAT,
                enabled: true,
                saved_at: now(),
                session: Some(session),
                extra,
            },
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn session() -> Session {
        Session {
            documents: vec![Draft {
                path: "/notes/a.md".into(),
                text: "draft".into(),
                disk: files::text_snapshot("baseline"),
                mode: Mode::Source,
            }],
            workspace: Some("/notes".into()),
            active: Some("/notes/a.md".into()),
            unsent: None,
        }
    }
    #[test]
    fn checkpoint_references_expand_only_in_ipc_and_preserve_the_entire_session() {
        let mut expected = session();
        let clean = &mut expected.documents[0];
        clean.disk = files::text_snapshot("α\r\n\"quotes\"\n⭐");
        clean.text = clean.disk.text.clone();
        expected.documents.push(Draft {
            path: "/notes/empty.md".into(),
            text: String::new(),
            disk: files::text_snapshot("deleted in draft"),
            mode: Mode::Rendered,
        });
        expected.unsent = Some(request(Some("/notes/a.md")));
        let stored = serde_json::to_value(&expected).unwrap();
        let mut input = stored.clone();
        input["documents"][0]["text"] = serde_json::json!({"from": "disk-v1"});
        assert!(serde_json::from_value::<Session>(input.clone()).is_err());
        for value in [input, stored.clone()] {
            let session = serde_json::from_value::<Session<DraftInput>>(value)
                .unwrap()
                .expand();
            session.validate().unwrap();
            assert_eq!(serde_json::to_value(session).unwrap(), stored);
        }
    }

    #[test]
    fn recovery_rejects_invalid_references_and_still_checks_the_disk_hash() {
        let mut value = serde_json::to_value(session()).unwrap();
        for invalid in [
            serde_json::Value::Null,
            serde_json::json!({}),
            serde_json::json!({"from": "disk-v2"}),
            serde_json::json!({"from": "disk-v1", "text": "edited"}),
        ] {
            value["documents"][0]["text"] = invalid;
            assert!(serde_json::from_value::<Session<DraftInput>>(value.clone()).is_err());
        }
        value["documents"][0]["text"] = serde_json::json!({"from": "disk-v1"});
        value["documents"][0]["disk"]["text"] = "wrong".into();
        let draft = serde_json::from_value::<Session<DraftInput>>(value)
            .unwrap()
            .expand();
        assert!(draft.validate().is_err());
    }

    fn request(path: Option<&str>) -> Unsent {
        let mut document =
            serde_json::json!({ "format": "markdown", "revision": 3, "diskHash": "h" });
        match path {
            Some(path) => document["path"] = path.into(),
            None => document["url"] = "http://localhost:5173/".into(),
        }
        Unsent {
            kind: "request".into(),
            message: FeedbackMessage {
                id: "request-1".into(),
                source: "sidelit".into(),
                project_root: None,
                document,
                selection: serde_json::json!({ "type": "text", "text": "Keep this" }),
                instruction: "Half writ".into(),
                intent: Some("edit".into()),
                extra: Default::default(),
            },
        }
    }
    #[test]
    fn streamed_checkpoints_preserve_bytes_and_survive_an_oversized_replacement() {
        let dir = tempfile::tempdir().unwrap();
        let parent = dir.path().join("private");
        let path = parent.join("session.json");
        let mut store = Store::default();
        let mut draft = session();
        let text = "µ🌒\r\n\t\"\\\0".repeat(100_000);
        draft.documents[0].text = text.clone();
        store.checkpoint(&path, draft).unwrap();
        let bytes = serde_json::to_vec(store.load(&path).unwrap()).unwrap();
        assert_eq!(fs::read(&path).unwrap(), bytes);

        let mut oversized = session();
        oversized.documents[0].text = "\0".repeat(11 * 1024 * 1024);
        let error = store.checkpoint(&path, oversized).unwrap_err();
        assert!(error.contains("Encoded recovery"), "{error}");
        assert_eq!(fs::read_dir(&parent).unwrap().count(), 1);
        assert_eq!(fs::read(&path).unwrap(), bytes);
        for saved in [&mut store, &mut Store::default()] {
            let restored = saved.load(&path).unwrap().session.as_ref().unwrap();
            assert_eq!(restored.documents[0].text, text);
        }
    }

    #[test]
    fn a_failed_first_checkpoint_does_not_turn_recovery_off() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("private/session.json");
        let mut draft = session();
        // Each NUL takes six bytes in JSON. The draft itself is within both limits.
        draft.documents[0].text = "\0".repeat(11 * 1024 * 1024);
        let error = Store::default().checkpoint(&path, draft).unwrap_err();
        assert!(error.contains("Encoded recovery"), "{error}");
        let mut restarted = Store::default();
        assert!(restarted.load(&path).unwrap().enabled);
        assert!(restarted.status().unwrap().by_default);
    }

    #[test]
    fn a_failed_rename_leaves_only_an_existing_opt_out_folder() {
        let dir = tempfile::tempdir().unwrap();
        let parent = dir.path().join("private");
        let path = parent.join("x".repeat(300));
        // Too long a file name to persist the temporary file under.
        assert!(Store::default().checkpoint(&path, session()).is_err());
        assert!(!parent.exists());
        let regular = parent.join("session.json");
        let mut store = Store::default();
        store.enable(&regular, false).unwrap();
        assert!(store.enable(&path, true).is_err());
        assert!(!Store::default().load(&regular).unwrap().enabled);
    }

    #[test]
    fn private_atomic_recovery_survives_restart_and_can_be_deleted() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("private/session.json");
        let mut store = Store::default();
        store.enable(&path, false).unwrap();
        assert!(!store.load(&path).unwrap().enabled);
        assert!(store.checkpoint(&path, session()).is_err());
        store.enable(&path, true).unwrap();
        store.checkpoint(&path, session()).unwrap();
        let mut restarted = Store::default();
        assert_eq!(
            restarted
                .load(&path)
                .unwrap()
                .session
                .as_ref()
                .unwrap()
                .documents[0]
                .text,
            "draft"
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(&path).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        restarted.enable(&path, false).unwrap();
        assert!(!path.exists());
        // Off stays off across a restart: the empty private folder says the person chose.
        let mut again = Store::default();
        assert!(!again.load(&path).unwrap().enabled);
        assert!(!again.status().unwrap().by_default);
        assert!(again.checkpoint(&path, session()).is_err());
        assert!(!path.exists());
    }
    #[test]
    fn a_copy_that_never_chose_has_recovery_on() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("recovery/session.json");
        let mut store = Store::default();
        assert!(store.load(&path).unwrap().enabled);
        assert!(store.status().unwrap().by_default);
        // Nothing is written until there is something to keep.
        assert!(!path.parent().unwrap().exists());
        store.checkpoint(&path, session()).unwrap();
        assert!(!store.status().unwrap().by_default);
        let mut restarted = Store::default();
        let loaded = restarted.load(&path).unwrap();
        assert!(loaded.enabled && loaded.session.is_some());
        assert!(!restarted.status().unwrap().by_default);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(path.parent().unwrap())
                    .unwrap()
                    .permissions()
                    .mode()
                    & 0o777,
                0o700
            );
        }
    }
    #[test]
    fn turning_off_a_default_deletes_and_is_remembered() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("recovery/session.json");
        let mut store = Store::default();
        store.checkpoint(&path, session()).unwrap();
        store.enable(&path, false).unwrap();
        assert!(!path.exists());
        let mut restarted = Store::default();
        assert!(!restarted.load(&path).unwrap().enabled);
        // Turned off before anything was written: still remembered.
        let fresh = dir.path().join("other/session.json");
        let mut store = Store::default();
        assert!(store.load(&fresh).unwrap().enabled);
        store.enable(&fresh, false).unwrap();
        assert!(!Store::default().load(&fresh).unwrap().enabled);
    }
    #[test]
    fn an_earlier_sidelit_that_turned_recovery_on_then_off_stays_off() {
        // What 0.11 and earlier left: the private folder, without the file.
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("recovery/session.json");
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let mut store = Store::default();
        assert!(!store.load(&path).unwrap().enabled);
        assert!(!store.status().unwrap().by_default);
    }
    #[test]
    fn the_unsent_request_is_kept_and_checked() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("recovery/session.json");
        let mut store = Store::default();
        let mut with = session();
        with.unsent = Some(request(Some("/notes/a.md")));
        store.checkpoint(&path, with).unwrap();
        let mut restarted = Store::default();
        let loaded = restarted.load(&path).unwrap();
        let unsent = loaded.session.as_ref().unwrap().unsent.as_ref().unwrap();
        assert_eq!(unsent.message.instruction, "Half writ");
        assert_eq!(
            restarted.status().unwrap().unsent.as_deref(),
            Some("request")
        );
        // A request about a page has no path.
        let mut page = session();
        page.unsent = Some(request(None));
        assert!(page.validate().is_ok());
        // One about a document that is not in the session, of an unknown kind, or carrying the draft's text is refused.
        let mut elsewhere = session();
        elsewhere.unsent = Some(request(Some("/elsewhere/b.md")));
        assert!(elsewhere.validate().is_err());
        // save_session leaves such a request out and keeps the drafts.
        elsewhere.drop_invalid_unsent();
        assert!(elsewhere.unsent.is_none() && elsewhere.validate().is_ok());
        let mut kept = session();
        kept.unsent = Some(request(Some("/notes/a.md")));
        kept.drop_invalid_unsent();
        assert!(kept.unsent.is_some());
        // A note edit may be about a document whose tab is closed, but never one on another machine.
        let mut note = session();
        note.unsent = Some(Unsent {
            kind: "note".into(),
            ..request(Some("/elsewhere/b.md"))
        });
        assert!(note.validate().is_ok());
        note.unsent.as_mut().unwrap().message.document["path"] = "remote://arthur/b.md".into();
        assert!(note.validate().is_err());
        // A request that would take a session that fits past the limit is left out, and the drafts kept.
        let mut full = session();
        let most = "x".repeat(files::MAX_BYTES as usize);
        full.documents = ["/notes/a.md", "/notes/b.md"]
            .into_iter()
            .map(|path| Draft {
                path: path.into(),
                text: most.clone(),
                disk: files::text_snapshot(&most),
                mode: Mode::Source,
            })
            .collect();
        full.documents[1].text.truncate(most.len() - 8);
        assert!(full.validate().is_ok());
        full.unsent = Some(request(Some("/notes/a.md")));
        assert!(full.validate().is_err());
        full.drop_invalid_unsent();
        assert!(full.unsent.is_none() && full.validate().is_ok());
        let mut remote = session();
        remote.unsent = Some(request(Some("remote://arthur/notes/a.md")));
        assert!(remote.validate().is_err());
        let mut kind = session();
        kind.unsent = Some(Unsent {
            kind: "sent".into(),
            ..request(Some("/notes/a.md"))
        });
        assert!(kind.validate().is_err());
        let mut carrying = session();
        let mut message = request(Some("/notes/a.md"));
        message.message.document["unsavedChanges"] = "draft".into();
        carrying.unsent = Some(message);
        assert!(carrying.validate().is_err());
        // A checkpoint without one is written as before, so an older Sidelit still reads it.
        let plain = serde_json::to_string(&session()).unwrap();
        assert!(!plain.contains("unsent"));
    }
    #[test]
    fn malformed_sessions_are_rejected_without_replacing_the_checkpoint() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("session.json");
        let mut store = Store::default();
        store.enable(&path, true).unwrap();
        store.checkpoint(&path, session()).unwrap();
        let bytes = fs::read(&path).unwrap();
        let mut bad = session();
        bad.documents[0].disk.hash = "incorrect".into();
        assert!(store.checkpoint(&path, bad).is_err());
        assert_eq!(fs::read(&path).unwrap(), bytes);
        let mut duplicate = session();
        duplicate.documents.push(duplicate.documents[0].clone());
        assert!(duplicate.validate().is_err());
        let mut relative = session();
        relative.documents[0].path = "../a.md".into();
        assert!(relative.validate().is_err());
    }
    #[test]
    fn old_checkpoints_expire_but_keep_the_preference() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("session.json");
        let record = Record {
            version: 1,
            enabled: true,
            saved_at: 1,
            session: Some(session()),
            extra: Default::default(),
        };
        fs::write(&path, serde_json::to_vec(&record).unwrap()).unwrap();
        let mut store = Store::default();
        let loaded = store.load(&path).unwrap();
        assert!(loaded.enabled && loaded.session.is_none());
    }

    // Written by 0.12's own `checkpoint`, in the commit that added tests/fixtures/compat.
    fn fixture() -> serde_json::Value {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../tests/fixtures/compat/0.12/recovery/session.json");
        let mut value: serde_json::Value =
            serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
        // Recent, so it has not expired.
        value["savedAt"] = now().into();
        value
    }

    #[test]
    fn a_checkpoint_0_12_wrote_is_read_and_restored() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("session.json");
        fs::write(&path, fixture().to_string()).unwrap();
        let mut store = Store::default();
        let record = store.load(&path).unwrap();
        assert!(record.enabled);
        assert_eq!(record.session.as_ref().unwrap().documents[0].text, "draft");
        store.load(&path).unwrap();
        assert!(store.status().unwrap().available);
        // A file with no version is read as the first.
        let mut value = fixture();
        value.as_object_mut().unwrap().remove("version");
        fs::write(&path, value.to_string()).unwrap();
        assert!(Store::default().load(&path).unwrap().enabled);
    }

    // Written by 0.9.1's and 0.10.0's own `enable` and `checkpoint`, from worktrees at those tags; the writer is
    // the same code in both. No old version wrote an `unsent`, and writing the session back leaves none out.
    #[test]
    fn a_checkpoint_0_9_1_and_0_10_0_wrote_is_read_and_restored() {
        for release in ["0.9.1", "0.10.0"] {
            let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join(format!(
                "../tests/fixtures/compat/{release}/recovery/session.json"
            ));
            let mut value: serde_json::Value =
                serde_json::from_slice(&fs::read(&fixture).unwrap()).unwrap();
            value["savedAt"] = now().into();
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("session.json");
            fs::write(&path, value.to_string()).unwrap();
            let mut store = Store::default();
            let record = store.load(&path).unwrap();
            assert!(record.enabled);
            let session = record.session.clone().unwrap();
            assert_eq!(
                session.documents[0].path,
                Path::new("/Users/sample/project/plan.md")
            );
            assert_eq!(
                session.documents[0].text,
                "# Sample plan\n\nA draft with sample changes.\n"
            );
            assert_eq!(
                session.workspace.as_deref(),
                Some(Path::new("/Users/sample/project"))
            );
            assert_eq!(session.active, Some(session.documents[0].path.clone()));
            assert!(session.unsent.is_none());
            store.checkpoint(&path, session).unwrap();
            let written: serde_json::Value =
                serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
            assert_eq!(written["version"], 1);
            assert!(written["session"].get("unsent").is_none());
        }
    }

    #[test]
    fn unknown_fields_are_passed_over_and_kept_beside_the_session() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("session.json");
        let mut value = fixture();
        value["later"] = "kept".into();
        value["session"]["windows"] = 2.into();
        value["session"]["documents"][0]["scroll"] = 40.into();
        fs::write(&path, value.to_string()).unwrap();
        let mut store = Store::default();
        assert_eq!(
            store
                .load(&path)
                .unwrap()
                .session
                .as_ref()
                .unwrap()
                .documents[0]
                .text,
            "draft"
        );
        store.checkpoint(&path, session()).unwrap();
        let written: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(written["later"], "kept");
        assert_eq!(written["version"], 1);
    }

    #[test]
    fn recovery_from_a_newer_sidelit_is_left_alone_until_the_person_deletes_it() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("session.json");
        let newer = br#"{"version":2,"enabled":true,"savedAt":1,"sessions":[]}"#;
        fs::write(&path, newer).unwrap();
        let mut store = Store::default();
        store.load(&path).unwrap();
        let status = store.status().unwrap();
        assert!(!status.by_default);
        assert_eq!(status.newer, Some(2));
        assert!(!status.enabled && !status.available);
        assert_eq!(store.newer(), Some(2));
        assert_eq!(store.checkpoint(&path, session()).unwrap_err(), LEFT_ALONE);
        assert_eq!(store.enable(&path, true).unwrap_err(), LEFT_ALONE);
        assert_eq!(fs::read(&path).unwrap(), newer);
        // Turning recovery off deletes saved data, and only the person does that.
        let status = store.enable(&path, false).unwrap();
        assert_eq!(status.newer, None);
        assert!(!path.exists());
    }

    #[test]
    fn checkpoint_comparison_handles_short_reads_and_detects_late_changes() {
        let bytes = "☀🌖\r\n".repeat(32_768).into_bytes();
        let mut disk = CompareCheckpoint(BufReader::with_capacity(13, bytes.as_slice()));
        disk.write_all(&bytes).unwrap();
        assert!(disk.0.fill_buf().unwrap().is_empty());

        let mut short = CompareCheckpoint(&bytes[..bytes.len() - 1]);
        assert_eq!(
            short.write_all(&bytes).unwrap_err().kind(),
            io::ErrorKind::WriteZero
        );

        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("private/session.json");
        let mut store = Store::default();
        let mut draft = session();
        draft.documents[0].text = String::from_utf8(bytes).unwrap();
        store.checkpoint(&path, draft).unwrap();
        let mut edited = fs::read(&path).unwrap();
        assert_eq!(edited.pop(), Some(b'}'));
        // The file agrees for many chunks before a duplicate version at the end.
        edited.extend_from_slice(br#","version":2}"#);
        fs::write(&path, &edited).unwrap();
        assert_eq!(store.checkpoint(&path, session()).unwrap_err(), LEFT_ALONE);
        assert_eq!(fs::read(&path).unwrap(), edited);
    }

    #[test]
    fn streamed_version_check_matches_the_file_probe() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("session.json");
        let large = format!(r#"{{"extra":"{}","version":3}}"#, "x".repeat(130_000));
        for json in [
            &large[..],
            r#"{"nested":{"version":4},"version":1}"#,
            r#"{"version":1,"version":2}"#,
            r#"{"version":2,"version":1}"#,
            r#" {"version":3}"#,
            r#"{"version":2"#,
            r#"{"version":2}{}"#,
            r#"{"enabled":true}"#,
            "[2]",
        ] {
            fs::write(&path, json).unwrap();
            assert_eq!(
                newer_checkpoint(&path, Some(&Record::default())),
                files::newer_file(&path, "version", FORMAT)
            );
        }
    }

    #[test]
    fn a_newer_sidelit_writing_while_this_one_runs_is_not_written_over() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("session.json");
        let mut store = Store::default();
        store.enable(&path, true).unwrap();
        store.checkpoint(&path, session()).unwrap();
        let newer = br#"{"version":2,"enabled":true}"#;
        fs::write(&path, newer).unwrap();
        assert_eq!(store.checkpoint(&path, session()).unwrap_err(), LEFT_ALONE);
        assert_eq!(store.newer(), Some(2));
        assert_eq!(fs::read(&path).unwrap(), newer);
    }

    #[test]
    fn newer_recovery_data_past_this_versions_bound_is_still_left_alone() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("session.json");
        // Not JSON this version can parse within its bound: a newer file it can only read the version of.
        let newer = format!(
            r#"{{"version":2,"enabled":true,"pad":"{}"}}"#,
            "x".repeat(MAX_SESSION_BYTES as usize)
        );
        fs::write(&path, &newer).unwrap();
        let mut store = Store::default();
        store.load(&path).unwrap();
        assert_eq!(store.status().unwrap().newer, Some(2));
        assert_eq!(store.checkpoint(&path, session()).unwrap_err(), LEFT_ALONE);
        assert_eq!(fs::read(&path).unwrap().len(), newer.len());
    }

    fn fixture_0_12_4() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../tests/fixtures/compat/0.12.4/recovery/session.json")
    }

    /// Writes what 0.12.4 checkpoints, with an unsent request, by `checkpoint`. 0.12.4's writer is this one less the
    /// fields this version passes over, which are empty here, so the bytes are the same. Run once:
    /// `cargo test --manifest-path src-tauri/Cargo.toml write_0_12_4_fixture -- --ignored`.
    #[test]
    #[ignore]
    fn write_0_12_4_fixture() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("recovery/session.json");
        let mut store = Store::default();
        let mut with = session();
        with.unsent = Some(request(Some("/notes/a.md")));
        store.checkpoint(&path, with).unwrap();
        fs::create_dir_all(fixture_0_12_4().parent().unwrap()).unwrap();
        fs::copy(&path, fixture_0_12_4()).unwrap();
    }

    #[test]
    fn a_checkpoint_0_12_4_wrote_with_an_unsent_request_is_read_and_kept() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("recovery/session.json");
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let mut value: serde_json::Value =
            serde_json::from_slice(&fs::read(fixture_0_12_4()).unwrap()).unwrap();
        value["savedAt"] = now().into();
        fs::write(&path, value.to_string()).unwrap();
        let mut store = Store::default();
        let record = store.load(&path).unwrap();
        assert!(record.enabled);
        let session = record.session.clone().unwrap();
        assert_eq!(session.unsent.as_ref().unwrap().kind, "request");
        assert_eq!(store.status().unwrap().unsent.as_deref(), Some("request"));
        // Written again as it was read.
        store.checkpoint(&path, session).unwrap();
        let mut written: serde_json::Value =
            serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        written["savedAt"] = value["savedAt"].clone();
        assert_eq!(written, value);
        // A field a later version adds to the request is passed over, not refused as 0.12.4 refused it.
        value["session"]["unsent"]["later"] = "kept or not, not refused".into();
        fs::write(&path, value.to_string()).unwrap();
        assert!(Store::default().load(&path).unwrap().session.is_some());
    }

    #[test]
    fn newer_recovery_data_is_not_never_chose_and_turns_nothing_on() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("recovery/session.json");
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let newer = br#"{"version":2,"enabled":true,"sessions":[]}"#;
        fs::write(&path, newer).unwrap();
        let mut store = Store::default();
        assert!(!store.load(&path).unwrap().enabled);
        let status = store.status().unwrap();
        assert!(!status.enabled && !status.by_default && !status.available);
        assert_eq!(status.newer, Some(2));
        assert!(store.checkpoint(&path, session()).is_err());
        assert_eq!(fs::read(&path).unwrap(), newer);
        // Turning recovery off is the person's choice, and is remembered as before.
        store.enable(&path, false).unwrap();
        assert!(!path.exists() && path.parent().unwrap().exists());
        let mut restarted = Store::default();
        assert!(!restarted.load(&path).unwrap().enabled);
        assert!(!restarted.status().unwrap().by_default);
    }
}
