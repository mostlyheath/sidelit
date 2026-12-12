use crate::{
    agents::{self, DeliveryAck, FeedbackBatch, FeedbackMessage},
    files::{self, Result},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{AppHandle, Manager, State};

const MAX_BYTES: u64 = 512 * 1024;
/// The notes file's format. A file with no `version` is read as 1, which is what 0.12 wrote. A file with a later one
/// is from a newer Sidelit: it is not read, not rewritten, and not deleted. Version 2 is written only while the delivery
/// record holds what a version 1 reader refuses (`Record::written`): a batch sent to Claude Code, or a receipt that
/// says the turn ended. Every other record is still written as 1, which every 0.12 reads.
pub const FORMAT: u64 = 2;
const LEFT_ALONE: &str = "Notes saved by a newer Sidelit were left alone: this version cannot read them, and saves no notes beside them.";
/// Held for every read and write of the notes file. It keeps the one delivery record for Claude Code that was first
/// saved since the app started, and how far its one send has got: only such a record can be shown not to have been
/// sent, and only one send can claim it.
#[derive(Default)]
pub struct Review(pub Mutex<Option<Tracked>>);
#[derive(Clone, Debug, PartialEq)]
pub struct Tracked {
    id: String,
    stage: Stage,
}
/// `Saved`: on disk, never handed to a send. `Sending`: the one send that claimed it is working. `Finished`: that
/// send is over, whatever came of it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Stage {
    Saved,
    Sending,
    Finished,
}

// Fields this version does not know are kept and written back.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Attempt {
    target: String,
    message: FeedbackBatch,
    /// `claude` for a batch sent to a Claude Code session through its hook (`claude.rs`); none for Pi.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    route: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    ack: Option<DeliveryAck>,
    #[serde(flatten)]
    extra: serde_json::Map<String, serde_json::Value>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Record {
    #[serde(default = "first")]
    version: u64,
    notes: Vec<FeedbackMessage>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    attempt: Option<Attempt>,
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
            notes: Vec::new(),
            attempt: None,
            extra: Default::default(),
        }
    }
}
/// What the window is given: the notes, or none and the version of a newer file left alone.
#[derive(Serialize)]
pub struct Loaded {
    record: Record,
    #[serde(skip_serializing_if = "Option::is_none")]
    newer: Option<u64>,
}
impl Record {
    /// The version this record is written with: 2 when its delivery record went to Claude Code or says a turn ended,
    /// which a version 1 reader refuses as a receipt it does not know; otherwise 1.
    fn written(&self) -> u64 {
        match &self.attempt {
            Some(attempt)
                if attempt.route.is_some()
                    || attempt.ack.as_ref().is_some_and(|a| a.status == "settled") =>
            {
                2
            }
            _ => 1,
        }
    }

    fn validate(&self) -> Result<()> {
        if !(1..=FORMAT).contains(&self.version) || self.notes.len() > 20 {
            return Err("Unsupported review record or more than 20 notes".into());
        }
        let mut ids = HashSet::new();
        for note in &self.notes {
            agents::validate_note(note, true)?;
            if !ids.insert(&note.id) {
                return Err("Duplicate review note ID".into());
            }
        }
        if let Some(attempt) = &self.attempt {
            agents::validate_batch(&attempt.message)?;
            if !agents::safe_id(&attempt.target)
                || attempt
                    .message
                    .notes
                    .iter()
                    .any(|note| !ids.contains(&note.id))
            {
                return Err("Invalid review delivery target or missing note".into());
            }
            let claude = match attempt.route.as_deref() {
                None => false,
                Some("claude") => true,
                Some(_) => return Err("Invalid review delivery route".into()),
            };
            if let Some(ack) = &attempt.ack {
                let known = if claude {
                    matches!(ack.status.as_str(), "taken" | "started" | "settled")
                        && ack.delivery == "hook"
                } else {
                    matches!(
                        ack.status.as_str(),
                        "received" | "accepted" | "duplicate" | "settled"
                    ) && matches!(ack.delivery.as_str(), "submitted" | "queued" | "consumed")
                };
                if ack.id != attempt.message.id || !known {
                    return Err("Invalid review receipt".into());
                }
            }
        }
        Ok(())
    }
}
/// The saved notes, or the version of a newer file, which is left as it is.
pub(crate) fn read(path: &Path) -> Result<std::result::Result<Record, u64>> {
    if !path.try_exists().map_err(|e| e.to_string())? {
        return Ok(Ok(Record::default()));
    }
    let unreadable =
        |e: String| format!("Cannot read review notes: {e}. The saved file was not changed.");
    // A newer version's notes may be past this version's bound, or written in a way it cannot parse.
    let newer = || files::newer_file(path, "version", FORMAT);
    let bytes = match files::read_bytes(path, MAX_BYTES) {
        Ok(bytes) => bytes,
        Err(e) => return newer().map(Err).ok_or(e),
    };
    let value: serde_json::Value = match serde_json::from_slice(&bytes) {
        Ok(value) => value,
        Err(e) => return newer().map(Err).ok_or_else(|| unreadable(e.to_string())),
    };
    if let Some(version) = files::newer_format(&value, "version", FORMAT) {
        return Ok(Err(version));
    }
    let record: Record = serde_json::from_value(value).map_err(|e| unreadable(e.to_string()))?;
    record.validate()?;
    Ok(Ok(record))
}
fn load(path: &Path) -> Result<Record> {
    read(path)?.map_err(|_| LEFT_ALONE.to_string())
}
/// The version of saved notes from a newer Sidelit, if they are there. For Copy Diagnostics.
pub fn newer(app: &AppHandle) -> Option<u64> {
    read(&path(app).ok()?).ok()?.err()
}
pub(crate) fn save(path: &Path, record: &Record) -> Result<()> {
    record.validate()?;
    // Not replaced, and not deleted either, even by an empty record.
    if matches!(read(path), Ok(Err(_))) {
        return Err(LEFT_ALONE.into());
    }
    // Only an explicit empty record can replace unreadable saved notes.
    if !record.notes.is_empty() {
        let old = load(path)?;
        if let Some(previous) = old.attempt {
            if let Some(next) = &record.attempt {
                if next.target != previous.target
                    || next.route != previous.route
                    || next.message != previous.message
                    || previous.message.notes.iter().any(|sent| {
                        old.notes.iter().find(|note| note.id == sent.id)
                            != record.notes.iter().find(|note| note.id == sent.id)
                    })
                {
                    return Err(
                        "A review delivery attempt cannot change its target or payload".into(),
                    );
                }
            } else if previous
                .message
                .notes
                .iter()
                .any(|sent| record.notes.iter().any(|note| note.id == sent.id))
            {
                return Err("Remove attempted notes together with their delivery record".into());
            }
        }
    }
    write(path, record)
}
/// Takes back the attempt to send batch `id`, when Rust refused it before anything reached the session: its
/// extension speaks no protocol this app can use. Only an attempt with that ID and no receipt; its notes stay.
pub fn withdraw(app: &AppHandle, review: &Review, id: &str) -> Result<()> {
    let _guard = review.0.lock().unwrap();
    take_back(&path(app)?, id).map(|_| ())
}
/// Whether the file now holds no attempt to send batch `id`: there was none, or it had no receipt and was removed.
fn take_back(path: &Path, id: &str) -> Result<bool> {
    let mut record = load(path)?;
    match &record.attempt {
        Some(attempt) if attempt.message.id == id => {
            if attempt.ack.is_some() {
                return Ok(false);
            }
            record.attempt = None;
            write(path, &record)?;
            Ok(true)
        }
        _ => Ok(true),
    }
}
/// Whether the file holds the attempt to send batch `id` to Claude Code, with no receipt.
fn unsent_for_claude(path: &Path, id: &str) -> bool {
    load(path).ok().and_then(|r| r.attempt).is_some_and(|a| {
        a.message.id == id && a.route.as_deref() == Some("claude") && a.ack.is_none()
    })
}
/// Saves the notes. A delivery record for Claude Code is tracked from here only when a read just showed the file held
/// no delivery record, so whatever the file holds under that ID afterwards came from this run and was handed to no
/// send, even when the write then fails half way. The same record saved again keeps its stage; any other ends it.
fn store(tracked: &mut Option<Tracked>, path: &Path, record: &Record) -> Result<()> {
    let absent = matches!(load(path), Ok(old) if old.attempt.is_none());
    match &record.attempt {
        Some(attempt) if absent => {
            let for_claude = attempt.route.as_deref() == Some("claude") && attempt.ack.is_none();
            *tracked = for_claude.then(|| Tracked {
                id: attempt.message.id.clone(),
                stage: Stage::Saved,
            });
        }
        Some(attempt) if tracked.as_ref().is_some_and(|t| t.id == attempt.message.id) => {}
        _ => *tracked = None,
    }
    save(path, record)
}
/// Claims the saved record of batch `id` for one send. At most one send ever gets it: it must be this run's, not yet
/// handed to a send, and on disk as an attempt for Claude Code with no receipt.
fn claimed(tracked: &mut Option<Tracked>, path: &Path, id: &str) -> bool {
    match tracked {
        Some(t) if t.id == id && t.stage == Stage::Saved && unsent_for_claude(path, id) => {
            t.stage = Stage::Sending;
            true
        }
        _ => false,
    }
}
/// Takes the tracked record of batch `id` back, when it is at stage `from`: the caller has shown that nothing was
/// handed over (never claimed; refused by the send that claimed it; or, once that send is over, proven not taken).
/// True only when the file then holds no such attempt. On a failed write the record stays, as one never handed over.
fn released(tracked: &mut Option<Tracked>, path: &Path, id: &str, from: Stage) -> Result<bool> {
    if !tracked
        .as_ref()
        .is_some_and(|t| t.id == id && t.stage == from)
    {
        return Ok(false);
    }
    match take_back(path, id) {
        Ok(gone) => {
            if gone {
                *tracked = None;
            }
            Ok(gone)
        }
        Err(why) => {
            if from == Stage::Sending {
                *tracked = Some(Tracked {
                    id: id.into(),
                    stage: Stage::Saved,
                });
            }
            Err(why)
        }
    }
}
pub fn claim(app: &AppHandle, review: &Review, id: &str) -> bool {
    let mut tracked = review.0.lock().unwrap();
    path(app).is_ok_and(|path| claimed(&mut tracked, &path, id))
}
pub fn release(app: &AppHandle, review: &Review, id: &str, from: Stage) -> Result<bool> {
    let mut tracked = review.0.lock().unwrap();
    released(&mut tracked, &path(app)?, id, from)
}
/// The send that claimed batch `id` is over.
pub fn finish(review: &Review, id: &str) {
    if let Some(t) = review.0.lock().unwrap().as_mut() {
        if t.id == id && t.stage == Stage::Sending {
            t.stage = Stage::Finished;
        }
    }
}
pub fn finished(review: &Review, id: &str) -> bool {
    review
        .0
        .lock()
        .unwrap()
        .as_ref()
        .is_some_and(|t| t.id == id && t.stage == Stage::Finished)
}
fn write(path: &Path, record: &Record) -> Result<()> {
    let mut written = record.clone();
    written.version = record.written();
    let bytes = serde_json::to_vec(&written).map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err("Notes exceed 512 KiB; the previous notes were kept".into());
    }
    let parent = path.parent().ok_or("Missing review directory")?;
    if record.notes.is_empty() {
        match fs::remove_file(path) {
            Ok(()) => {
                fs::File::open(parent)
                    .and_then(|f| f.sync_all())
                    .map_err(|e| e.to_string())?;
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.to_string()),
        }
        return Ok(());
    }
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(parent, fs::Permissions::from_mode(0o700))
            .map_err(|e| e.to_string())?;
    }
    let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    temp.write_all(&bytes)
        .and_then(|_| temp.as_file().sync_all())
        .map_err(|e| e.to_string())?;
    temp.persist(path).map_err(|e| e.to_string())?;
    fs::File::open(parent)
        .and_then(|f| f.sync_all())
        .map_err(|e| e.to_string())?;
    Ok(())
}
fn path(app: &AppHandle) -> Result<PathBuf> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("review/notes.json"))
}
#[tauri::command]
pub async fn load_review(app: AppHandle, review: State<'_, Review>) -> Result<Loaded> {
    let _guard = review.0.lock().unwrap();
    Ok(match read(&path(&app)?)? {
        Ok(record) => Loaded {
            record,
            newer: None,
        },
        Err(version) => Loaded {
            record: Record::default(),
            newer: Some(version),
        },
    })
}
#[tauri::command]
pub async fn store_review(app: AppHandle, review: State<'_, Review>, record: Record) -> Result<()> {
    let mut tracked = review.0.lock().unwrap();
    store(&mut tracked, &path(&app)?, &record)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn record() -> Record {
        serde_json::from_value(serde_json::json!({"version":1,"notes":[{
            "id":"one","source":"sidelit","projectRoot":"/repo","intent":"edit",
            "document":{"path":"/repo/doc.md","format":"markdown"},
            "selection":{"type":"text","text":"Keep this"},"instruction":""
        }]}))
        .unwrap()
    }
    #[test]
    fn notes_are_private_atomic_bounded_and_explicitly_deleted() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("review/notes.json");
        save(&path, &record()).unwrap();
        assert_eq!(load(&path).unwrap().notes[0].selection["text"], "Keep this");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(&path).unwrap().permissions().mode() & 0o777,
                0o600
            );
            assert_eq!(
                fs::metadata(path.parent().unwrap())
                    .unwrap()
                    .permissions()
                    .mode()
                    & 0o777,
                0o700
            );
        }
        let before = fs::read(&path).unwrap();
        let mut bad = record();
        bad.notes.push(bad.notes[0].clone());
        assert!(save(&path, &bad).is_err());
        assert_eq!(fs::read(&path).unwrap(), before);
        bad.notes = vec![record().notes[0].clone(); 21];
        assert!(save(&path, &bad).is_err());
        fs::write(&path, b"invalid").unwrap();
        assert!(load(&path).is_err());
        assert!(save(&path, &record()).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"invalid");
        save(&path, &Record::default()).unwrap();
        assert!(!path.exists());
    }
    #[test]
    fn malformed_capture_metadata_is_rejected_before_display() {
        for (field, value) in [
            ("path", serde_json::json!(42)),
            ("capturedAt", serde_json::json!({})),
            ("unsaved", serde_json::json!("yes")),
        ] {
            let mut bad = record();
            bad.notes[0].document[field] = value;
            assert!(bad.validate().is_err());
        }
        for field in ["tag", "selector", "prefix", "anchorText"] {
            let mut bad = record();
            bad.notes[0].selection[field] = serde_json::json!(["not text"]);
            assert!(bad.validate().is_err());
        }
    }

    #[cfg(unix)]
    #[test]
    fn pi_reloading_an_incompatible_extension_during_capture_leaves_notes_unsent() {
        use agents::tests::StandIn;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notes.json");
        let pi = StandIn::start("reload", serde_json::json!({"protocol": 1}), 0);
        let batch: serde_json::Value = serde_json::from_str(include_str!(
            "../../tests/fixtures/compat/0.12/wire/app-batch.json"
        ))
        .unwrap();
        let saved: Record = serde_json::from_value(serde_json::json!({
            "notes": batch["notes"], "attempt": {"message": batch, "target": pi.id}
        }))
        .unwrap();
        save(&path, &saved).unwrap();
        assert!(agents::registrations()
            .iter()
            .any(|r| r.id == pi.id && r.protocol_problem().is_none()));
        drop(pi);
        let reloaded = StandIn::start("reload", serde_json::json!({"protocol": 0}), 0);
        let refused = agents::checked_delivery(reloaded.id.clone(), Some(batch), "batch-1", |id| {
            take_back(&path, id).map(|_| ())
        });
        assert_eq!(refused.unwrap_err(), agents::protocol_words("older"));
        let restored = load(&path).unwrap();
        assert!(restored.attempt.is_none());
        assert_eq!(restored.notes, saved.notes);
    }

    #[test]
    fn frozen_attempt_survives_restart_and_cannot_be_retargeted() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notes.json");
        let mut r = record();
        let mut note = r.notes[0].clone();
        note.instruction = "Edit this".into();
        r.attempt = Some(Attempt {
            target: "pi-1".into(),
            message: FeedbackBatch {
                id: "batch-1".into(),
                source: "sidelit".into(),
                project_root: Some("/repo".into()),
                notes: vec![note],
                extra: Default::default(),
            },
            route: None,
            ack: None,
            extra: Default::default(),
        });
        save(&path, &r).unwrap();
        let mut restored = load(&path).unwrap();
        assert_eq!(restored.attempt.as_ref().unwrap().message.id, "batch-1");
        restored.attempt.as_mut().unwrap().target = "pi-2".into();
        assert!(save(&path, &restored).is_err());
        restored.attempt = None;
        assert!(save(&path, &restored).is_err());
        // Only Rust takes an attempt back, when nothing reached the session: that batch, with no receipt.
        take_back(&path, "batch-2").unwrap();
        assert!(load(&path).unwrap().attempt.is_some());
        take_back(&path, "batch-1").unwrap();
        let back = load(&path).unwrap();
        assert!(back.attempt.is_none());
        assert_eq!(back.notes.len(), 1);
        r.attempt.as_mut().unwrap().ack = Some(DeliveryAck {
            id: "batch-1".into(),
            status: "received".into(),
            delivery: "queued".into(),
        });
        save(&path, &Record::default()).unwrap();
        save(&path, &r).unwrap();
        take_back(&path, "batch-1").unwrap();
        assert!(load(&path).unwrap().attempt.is_some());
        save(&path, &Record::default()).unwrap();
    }
    #[test]
    fn a_record_for_claude_code_is_claimed_by_one_send_and_taken_back_only_at_its_stage() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("review/notes.json");
        let mut r = record();
        let mut note = r.notes[0].clone();
        note.instruction = "Edit this".into();
        r.attempt = Some(Attempt {
            target: "claude-1".into(),
            message: FeedbackBatch {
                id: "batch-1".into(),
                source: "sidelit".into(),
                project_root: Some("/repo".into()),
                notes: vec![note],
                extra: Default::default(),
            },
            route: Some("claude".into()),
            ack: None,
            extra: Default::default(),
        });
        // Saved by an earlier run: nothing here can show it was never sent. It is not tracked, so no send claims it
        // and nothing takes it back, and saving it again does not make it this run's.
        save(&path, &r).unwrap();
        let mut tracked = None;
        store(&mut tracked, &path, &r).unwrap();
        assert_eq!(tracked, None);
        assert!(!claimed(&mut tracked, &path, "batch-1"));
        for from in [Stage::Saved, Stage::Sending, Stage::Finished] {
            assert!(!released(&mut tracked, &path, "batch-1", from).unwrap());
        }
        assert!(load(&path).unwrap().attempt.is_some());
        // First saved in this run, with the file read first and holding no record: tracked, and taken back while no
        // send has claimed it, under its own ID only, its notes kept.
        let fresh = |tracked: &mut Option<Tracked>, r: &Record| {
            save(&path, &Record::default()).unwrap();
            save(&path, &record()).unwrap();
            store(tracked, &path, r).unwrap();
        };
        fresh(&mut tracked, &r);
        assert!(!released(&mut tracked, &path, "batch-2", Stage::Saved).unwrap());
        assert!(!released(&mut tracked, &path, "batch-1", Stage::Finished).unwrap());
        assert!(released(&mut tracked, &path, "batch-1", Stage::Saved).unwrap());
        assert_eq!(tracked, None);
        let back = load(&path).unwrap();
        assert!(back.attempt.is_none());
        assert_eq!(back.notes.len(), 1);
        // One send claims it, and no other: a second claim, and a take-back as never handed over, are refused.
        fresh(&mut tracked, &r);
        assert!(claimed(&mut tracked, &path, "batch-1"));
        assert!(!claimed(&mut tracked, &path, "batch-1"));
        assert!(!released(&mut tracked, &path, "batch-1", Stage::Saved).unwrap());
        assert!(load(&path).unwrap().attempt.is_some());
        // Saving the same record again, or other notes beside it, keeps its stage.
        store(&mut tracked, &path, &r).unwrap();
        assert!(!claimed(&mut tracked, &path, "batch-1"));
        // The send that claimed it was refused: taken back.
        assert!(released(&mut tracked, &path, "batch-1", Stage::Sending).unwrap());
        assert!(load(&path).unwrap().attempt.is_none());
        // A record with a receipt is never taken back, at any stage.
        fresh(&mut tracked, &r);
        assert!(claimed(&mut tracked, &path, "batch-1"));
        tracked.as_mut().unwrap().stage = Stage::Finished;
        let mut taken = r.clone();
        taken.attempt.as_mut().unwrap().ack = Some(DeliveryAck {
            id: "batch-1".into(),
            status: "taken".into(),
            delivery: "hook".into(),
        });
        store(&mut tracked, &path, &taken).unwrap();
        assert!(!released(&mut tracked, &path, "batch-1", Stage::Finished).unwrap());
        assert!(load(&path).unwrap().attempt.unwrap().ack.is_some());
        // A batch for Pi is never tracked, and a record saved over another is not this run's.
        save(&path, &Record::default()).unwrap();
        save(&path, &record()).unwrap();
        let mut pi = r.clone();
        pi.attempt.as_mut().unwrap().route = None;
        store(&mut tracked, &path, &pi).unwrap();
        assert_eq!(tracked, None);
        assert!(!claimed(&mut tracked, &path, "batch-1"));
        save(&path, &Record::default()).unwrap();
    }
    #[test]
    fn a_batch_to_claude_code_keeps_its_route_and_receipts_and_is_written_as_version_2() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notes.json");
        let mut r = record();
        r.notes[0].instruction = "Edit this".into();
        let attempt = |route: Option<&str>, ack: Option<(&str, &str)>| Attempt {
            target: "claude-0123456789abcdef01234567".into(),
            message: FeedbackBatch {
                id: "batch-1".into(),
                source: "sidelit".into(),
                project_root: Some("/repo".into()),
                notes: vec![r.notes[0].clone()],
                extra: Default::default(),
            },
            route: route.map(str::to_string),
            ack: ack.map(|(status, delivery)| DeliveryAck {
                id: "batch-1".into(),
                status: status.into(),
                delivery: delivery.into(),
            }),
            extra: Default::default(),
        };
        let version = || -> u64 {
            serde_json::from_slice::<serde_json::Value>(&fs::read(&path).unwrap()).unwrap()
                ["version"]
                .as_u64()
                .unwrap()
        };
        // Saved before sending, with no receipt: an older Sidelit refuses a receipt it does not know, so the record
        // is one it leaves alone from the start.
        r.attempt = Some(attempt(Some("claude"), None));
        save(&path, &r).unwrap();
        assert_eq!(version(), 2);
        assert_eq!(
            load(&path).unwrap().attempt.unwrap().route.as_deref(),
            Some("claude")
        );
        for status in ["taken", "started", "settled"] {
            r.attempt = Some(attempt(Some("claude"), Some((status, "hook"))));
            save(&path, &r).unwrap();
            assert_eq!(
                load(&path).unwrap().attempt.unwrap().ack.unwrap().status,
                status
            );
        }
        // The route cannot change once the attempt is saved, and a Claude Code receipt is not Pi's, nor Pi's Claude's.
        r.attempt = Some(attempt(None, Some(("settled", "consumed"))));
        assert!(save(&path, &r).is_err());
        save(&path, &Record::default()).unwrap();
        assert!(save(&path, &r).is_ok());
        r.attempt = Some(attempt(None, Some(("taken", "hook"))));
        assert!(save(&path, &r).is_err());
        r.attempt = Some(attempt(Some("claude"), Some(("accepted", "queued"))));
        assert!(save(&path, &Record::default()).is_ok() && save(&path, &r).is_err());
        r.attempt = Some(attempt(Some("pane"), None));
        assert!(save(&path, &r).is_err());
        // Pi's receipt that its turn ended is kept too, as version 2; anything else is written as 1.
        r.attempt = Some(attempt(None, Some(("settled", "consumed"))));
        save(&path, &r).unwrap();
        assert_eq!(version(), 2);
        save(&path, &Record::default()).unwrap();
        r.attempt = Some(attempt(None, Some(("accepted", "consumed"))));
        save(&path, &r).unwrap();
        assert_eq!(version(), 1);
        r.attempt = None;
        save(&path, &Record::default()).unwrap();
        save(&path, &r).unwrap();
        assert_eq!(version(), 1);
    }

    // Written by 0.12's own `save`, in the commit that added tests/fixtures/compat.
    fn fixture() -> Vec<u8> {
        fs::read(
            std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../tests/fixtures/compat/0.12/review/notes.json"),
        )
        .unwrap()
    }

    #[test]
    fn notes_0_12_wrote_are_read_and_written_back_the_same() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notes.json");
        fs::write(&path, fixture()).unwrap();
        let record = load(&path).unwrap();
        assert_eq!(record.notes.len(), 2);
        assert_eq!(record.attempt.as_ref().unwrap().message.id, "batch-1");
        save(&path, &record).unwrap();
        assert_eq!(fs::read(&path).unwrap(), fixture());
        // A file with no version is read as the first.
        let mut value: serde_json::Value = serde_json::from_slice(&fixture()).unwrap();
        value.as_object_mut().unwrap().remove("version");
        fs::write(&path, value.to_string()).unwrap();
        assert_eq!(load(&path).unwrap().notes.len(), 2);
    }

    // Written by 0.9.1's and 0.10.0's own `save`, from worktrees at those tags; the writer is the same code in
    // both. No Claude route and no settled receipt, so writing the record back keeps version 1.
    #[test]
    fn notes_0_9_1_and_0_10_0_wrote_are_read_and_written_back_the_same() {
        for release in ["0.9.1", "0.10.0"] {
            let fixture = fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join(format!(
                "../tests/fixtures/compat/{release}/review/notes.json"
            )))
            .unwrap();
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("notes.json");
            fs::write(&path, &fixture).unwrap();
            let record = load(&path).unwrap();
            assert_eq!(record.version, 1);
            assert_eq!(record.notes.len(), 2);
            let attempt = record.attempt.as_ref().unwrap();
            assert_eq!(attempt.message.id, "batch-1");
            assert!(attempt.route.is_none());
            save(&path, &record).unwrap();
            assert_eq!(fs::read(&path).unwrap(), fixture);
            // A file with no version is read as the first.
            let mut value: serde_json::Value = serde_json::from_slice(&fixture).unwrap();
            value.as_object_mut().unwrap().remove("version");
            fs::write(&path, value.to_string()).unwrap();
            assert_eq!(load(&path).unwrap().notes.len(), 2);
        }
    }

    #[test]
    fn unknown_fields_are_kept_when_the_notes_are_written_again() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notes.json");
        let mut value: serde_json::Value = serde_json::from_slice(&fixture()).unwrap();
        value["later"] = serde_json::json!({"a": 1});
        value["notes"][0]["colour"] = "blue".into();
        value["attempt"]["sentFrom"] = "laptop".into();
        value["attempt"]["message"]["later"] = true.into();
        fs::write(&path, value.to_string()).unwrap();
        let mut record = load(&path).unwrap();
        record.notes[0].instruction = "Changed".into();
        save(&path, &record).unwrap();
        let written: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(written["later"]["a"], 1);
        assert_eq!(written["notes"][0]["colour"], "blue");
        assert_eq!(written["notes"][0]["instruction"], "Changed");
        assert_eq!(written["attempt"]["sentFrom"], "laptop");
        assert_eq!(written["attempt"]["message"]["later"], true);
    }

    #[test]
    fn notes_from_a_newer_sidelit_are_not_read_rewritten_or_deleted() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notes.json");
        let newer = br#"{"version":3,"notes":"in some new shape"}"#;
        fs::write(&path, newer).unwrap();
        assert_eq!(read(&path).unwrap().unwrap_err(), 3);
        assert_eq!(load(&path).unwrap_err(), LEFT_ALONE);
        assert_eq!(save(&path, &record()).unwrap_err(), LEFT_ALONE);
        assert_eq!(save(&path, &Record::default()).unwrap_err(), LEFT_ALONE);
        assert_eq!(fs::read(&path).unwrap(), newer);
        // Past this version's bound, so read only for its version: Delete all still leaves it.
        let large = format!(
            r#"{{"version":3,"notes":[],"pad":"{}"}}"#,
            "x".repeat(MAX_BYTES as usize)
        );
        fs::write(&path, &large).unwrap();
        assert_eq!(load(&path).unwrap_err(), LEFT_ALONE);
        assert_eq!(save(&path, &Record::default()).unwrap_err(), LEFT_ALONE);
        assert_eq!(fs::read(&path).unwrap().len(), large.len());
        // A damaged file of this version can still be replaced by Delete all, as before.
        fs::write(&path, b"{not json").unwrap();
        assert!(load(&path).is_err());
        save(&path, &Record::default()).unwrap();
    }
}
