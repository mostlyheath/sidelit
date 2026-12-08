use crate::{
    agents::{self, FeedbackMessage},
    files::{self, Result, Snapshot},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs,
    io::Write,
    path::{Component, Path, PathBuf},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

const MAX_SESSION_BYTES: u64 = 64 * 1024 * 1024;
const RETENTION_SECONDS: u64 = 7 * 24 * 60 * 60;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Rendered,
    Source,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Draft {
    pub path: PathBuf,
    pub text: String,
    pub disk: Snapshot,
    pub mode: Mode,
}

/// A request not yet sent, or an edit to a saved note not yet saved, as the composer held it. Restoring puts it back
/// in the composer as a draft; nothing is sent or saved by restoring.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Unsent {
    pub kind: String,
    pub message: FeedbackMessage,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Session {
    pub documents: Vec<Draft>,
    pub workspace: Option<PathBuf>,
    pub active: Option<PathBuf>,
    // Left out when there is none, so a checkpoint without one is the file an older Sidelit wrote and can read.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unsent: Option<Unsent>,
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

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Record {
    version: u32,
    pub enabled: bool,
    saved_at: u64,
    pub session: Option<Session>,
}
impl Default for Record {
    fn default() -> Self {
        Self {
            version: 1,
            enabled: false,
            saved_at: 0,
            session: None,
        }
    }
}

#[derive(Serialize)]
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
        }
    }
}

#[derive(Default)]
pub struct Recovery(pub Mutex<Store>);
#[derive(Default)]
pub struct Store {
    record: Option<Record>,
    by_default: bool,
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

impl Store {
    pub fn load(&mut self, path: &Path) -> Result<&Record> {
        if self.record.is_none() {
            let mut record: Record = if path.try_exists().map_err(|e| e.to_string())? {
                serde_json::from_slice(&files::read_bytes(path, MAX_SESSION_BYTES)?).map_err(|e| format!("Cannot read recovery data: {e}. Delete it in Session & Recovery to start again."))?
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
            if record.version != 1 {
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
        self.record.as_ref().map(|r| r.status(self.by_default))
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
        let parent = Self::private_folder(path)?;
        record.saved_at = now();
        let bytes = serde_json::to_vec(&record).map_err(|e| e.to_string())?;
        if bytes.len() as u64 > MAX_SESSION_BYTES {
            return Err(
                "Encoded recovery session exceeds 64 MiB; the previous checkpoint was kept".into(),
            );
        }
        let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
        temp.write_all(&bytes)
            .and_then(|_| temp.as_file().sync_all())
            .map_err(|e| e.to_string())?;
        temp.persist(path).map_err(|e| e.to_string())?;
        fs::File::open(parent)
            .and_then(|f| f.sync_all())
            .map_err(|e| e.to_string())?;
        self.record = Some(record);
        self.by_default = false;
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
        } else {
            let mut record = self.load(path)?.clone();
            record.enabled = true;
            self.write(path, record)?;
        }
        Ok(self.record.as_ref().unwrap().status(false))
    }
    pub fn checkpoint(&mut self, path: &Path, session: Session) -> Result<()> {
        if !self.load(path)?.enabled {
            return Err("Recovery is turned off".into());
        }
        session.validate()?;
        self.write(
            path,
            Record {
                version: 1,
                enabled: true,
                saved_at: now(),
                session: Some(session),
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
            },
        }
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
        };
        fs::write(&path, serde_json::to_vec(&record).unwrap()).unwrap();
        let mut store = Store::default();
        let loaded = store.load(&path).unwrap();
        assert!(loaded.enabled && loaded.session.is_none());
    }

    // Run once, before formats gained versions, to keep what 0.12 writes: `cargo test -- --ignored write_0_12`.
    #[test]
    #[ignore]
    fn write_0_12_fixture() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../tests/fixtures/compat/0.12")
            .join("recovery/session.json");
        let mut store = Store::default();
        store.enable(&path, true).unwrap();
        store.checkpoint(&path, session()).unwrap();
    }
}
