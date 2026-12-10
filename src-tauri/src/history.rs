//! The request history that survives a restart (SID-45): what the Requests tab shows for each request sent, and an
//! agent's answer to an Explain or Review. One private file in the app's data folder, written by temporary file and
//! rename. It holds the person's words, the quoted passage, and the agent's untrusted text, so it is bounded here
//! on write and again on read, and it never holds the unsaved-changes draft attached to a request, the document
//! captures of `requests.rs`, a review's verdict, or a draft that was not sent.
use crate::{
    files::{self, Result},
    pi_link::safe_id,
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{AppHandle, Manager, State};

/// The file's format. A file with no `version` is read as 1. A file with a later one is from a newer Sidelit: it is
/// not read, not rewritten, and not deleted.
pub const FORMAT: u64 = 1;
pub const MAX_ENTRIES: usize = 100;
const MAX_BYTES: u64 = 4 * 1024 * 1024;
const MAX_ANSWER: usize = crate::pi_link::MAX_ANSWER_TEXT;
const MAX_INSTRUCTION: usize = 8000;
const MAX_QUOTE: usize = 8000;
const MAX_CONTEXT: usize = 2000;
const MAX_PATH: usize = 4096;
const MAX_LABEL: usize = 256;
const LINKED: &str =
    "The request history's folder is not a plain folder, so the history was left as it is.";
/// The latest time a window's `Date` can hold.
const MAX_TIME: u64 = 8_640_000_000_000_000;
const LEFT_ALONE: &str = "The request history saved by a newer Sidelit was left alone: this version cannot read it, and saves no history beside it.";

/// Held for every read and write of the file.
#[derive(Default)]
pub struct History(pub Mutex<()>);

#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq)]
pub struct Quote {
    #[serde(rename = "type", default)]
    kind: String,
    #[serde(default)]
    text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    prefix: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    suffix: Option<String>,
}
#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq)]
pub struct Place {
    /// A path, or a `remote://MACHINE/PATH` identity.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    url: Option<String>,
    #[serde(default)]
    format: String,
    /// The request was captured from an unsaved draft.
    #[serde(default)]
    unsaved: bool,
    /// Unsaved changes went with it. Only the fact: their text is never kept.
    #[serde(default)]
    changes: bool,
}
#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq)]
pub struct Who {
    #[serde(default)]
    label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    route: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    agent: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    machine: Option<String>,
}
#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq)]
pub struct Answer {
    #[serde(default)]
    state: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    text: Option<String>,
    #[serde(default, skip_serializing_if = "is_false")]
    cut: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    stopped: bool,
}
fn is_false(value: &bool) -> bool {
    !*value
}
// Fields this version does not know are kept and written back.
#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq)]
pub struct Entry {
    id: String,
    #[serde(default)]
    intent: String,
    #[serde(default)]
    instruction: String,
    #[serde(default)]
    quote: Quote,
    #[serde(default)]
    document: Place,
    #[serde(default)]
    target: Who,
    /// Milliseconds since 1970.
    #[serde(default)]
    sent: u64,
    /// The last state it reached: `settled` (a turn ended), `waiting`, `failed` (nothing reached the agent), or
    /// `uncertain`.
    #[serde(default)]
    state: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    answer: Option<Answer>,
    #[serde(flatten)]
    extra: Map<String, Value>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Record {
    #[serde(default = "first")]
    version: u64,
    #[serde(default)]
    entries: Vec<Entry>,
    #[serde(flatten)]
    extra: Map<String, Value>,
}
fn first() -> u64 {
    1
}
impl Default for Record {
    fn default() -> Self {
        Self {
            version: FORMAT,
            entries: Vec::new(),
            extra: Map::new(),
        }
    }
}
/// What the window is given: the entries, or none and the version of a newer file left alone.
#[derive(Serialize)]
pub struct Loaded {
    entries: Vec<Entry>,
    #[serde(skip_serializing_if = "Option::is_none")]
    newer: Option<u64>,
}

/// At most `limit` bytes, cut at a character boundary.
fn cut(text: &mut String, limit: usize) -> bool {
    if text.len() <= limit {
        return false;
    }
    let mut end = limit;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    text.truncate(end);
    true
}
fn clip(text: &mut Option<String>, limit: usize) {
    if let Some(value) = text {
        cut(value, limit);
    }
}
fn word(value: &str, known: &[&str]) -> bool {
    known.contains(&value)
}

impl Entry {
    /// This entry as it may be kept: every string bounded, and every field that names a kind one this version knows.
    /// An entry that cannot be made so is not kept.
    fn bounded(mut self) -> Option<Entry> {
        if !safe_id(&self.id)
            || !word(&self.intent, &["explain", "review", "edit"])
            || !word(&self.state, &["settled", "waiting", "failed", "uncertain"])
            || !word(&self.quote.kind, &["text", "element", "document"])
            || !word(
                &self.document.format,
                &["markdown", "html", "mdx", "text", "url"],
            )
            || self.document.path.is_none() && self.document.url.is_none()
            || !self
                .target
                .route
                .as_deref()
                .is_none_or(|v| word(v, &["pane", "claude"]))
            || !self
                .target
                .agent
                .as_deref()
                .is_none_or(|v| word(v, &["claude", "codex", "other"]))
        {
            return None;
        }
        self.sent = self.sent.min(MAX_TIME);
        cut(&mut self.instruction, MAX_INSTRUCTION);
        cut(&mut self.quote.text, MAX_QUOTE);
        clip(&mut self.quote.prefix, MAX_CONTEXT);
        clip(&mut self.quote.suffix, MAX_CONTEXT);
        clip(&mut self.document.path, MAX_PATH);
        clip(&mut self.document.url, MAX_PATH);
        cut(&mut self.target.label, MAX_LABEL);
        clip(&mut self.target.machine, MAX_LABEL);
        if let Some(answer) = &mut self.answer {
            if !word(
                &answer.state,
                &[
                    "answered",
                    "waiting",
                    "none",
                    "older",
                    "hostOlder",
                    "joined",
                    "failed",
                    "interrupted",
                    "gone",
                ],
            ) {
                return None;
            }
            // Only an answer that was given has text.
            if answer.state != "answered" {
                answer.text = None;
            }
            if let Some(text) = &mut answer.text {
                if cut(text, MAX_ANSWER) {
                    answer.cut = true;
                }
            }
        }
        Some(self)
    }
}

impl Record {
    /// The entries as they may be kept: at most 100, the newest first as given, and so that the file stays within its
    /// bound, the oldest going first.
    fn bounded(self) -> Record {
        let mut record = Record {
            version: FORMAT,
            entries: self
                .entries
                .into_iter()
                .filter_map(Entry::bounded)
                .take(MAX_ENTRIES)
                .collect(),
            extra: self.extra,
        };
        while record.entries.len() > 1 && size(&record) > MAX_BYTES {
            record.entries.pop();
        }
        record
    }
}
fn size(record: &Record) -> u64 {
    serde_json::to_vec(record).map_or(u64::MAX, |bytes| bytes.len() as u64)
}

/// The history's folder is ours alone: a link in its place is never followed, so nothing is read from, written to, or
/// made private beyond the app's own data folder.
fn folder(path: &Path) -> Result<()> {
    match path.parent().map(fs::symlink_metadata) {
        Some(Ok(meta)) if !meta.is_dir() => Err(LINKED.into()),
        Some(Err(e)) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

/// The saved history, or the version of a newer file, which is left as it is.
pub(crate) fn read(path: &Path) -> Result<std::result::Result<Record, u64>> {
    folder(path)?;
    if !path.try_exists().map_err(|e| e.to_string())? {
        return Ok(Ok(Record::default()));
    }
    let unreadable = |e: String| {
        format!("Cannot read the request history: {e}. The saved file was not changed.")
    };
    // A newer version's file may be past this version's bound, or written in a way it cannot parse.
    let newer = || files::newer_file(path, "version", FORMAT);
    let bytes = match files::read_bytes(path, MAX_BYTES) {
        Ok(bytes) => bytes,
        // The error names a file; this one does not.
        Err(_) => {
            return newer()
                .map(Err)
                .ok_or_else(|| unreadable("it could not be opened".into()))
        }
    };
    let value: Value = match serde_json::from_slice(&bytes) {
        Ok(value) => value,
        Err(e) => return newer().map(Err).ok_or_else(|| unreadable(e.to_string())),
    };
    if let Some(version) = files::newer_format(&value, "version", FORMAT) {
        return Ok(Err(version));
    }
    // One entry this version cannot make sense of is left out, not the whole history.
    let mut record: Record = match &value {
        Value::Object(_) => {
            // An `entries` that is not a list is not a history this version can keep beside.
            if value.get("entries").is_some_and(|e| !e.is_array()) {
                return Err(unreadable(
                    "it is not in the form this version keeps".into(),
                ));
            }
            let entries = value.get("entries").and_then(Value::as_array);
            let mut extra = value.as_object().cloned().unwrap_or_default();
            extra.remove("version");
            extra.remove("entries");
            Record {
                version: 1,
                entries: entries
                    .into_iter()
                    .flatten()
                    .filter_map(|item| serde_json::from_value(item.clone()).ok())
                    .collect(),
                extra,
            }
        }
        _ => return Err(unreadable("not a history file".into())),
    };
    record.version = FORMAT;
    Ok(Ok(record.bounded()))
}

/// The version of the saved history from a newer Sidelit, if it is there. For Copy Diagnostics.
pub fn newer(app: &AppHandle) -> Option<u64> {
    read(&path(app).ok()?).ok()?.err()
}

fn write(path: &Path, record: &Record) -> Result<()> {
    folder(path)?;
    let parent = path.parent().ok_or("Missing history directory")?;
    if record.entries.is_empty() {
        return remove(path);
    }
    let bytes = serde_json::to_vec(record).map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err("The request history is too large to keep".into());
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
fn remove(path: &Path) -> Result<()> {
    match fs::remove_file(path) {
        Ok(()) => {
            if let Some(parent) = path.parent() {
                fs::File::open(parent)
                    .and_then(|f| f.sync_all())
                    .map_err(|e| e.to_string())?;
            }
            Ok(())
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

/// Keeps `entries`, bounded, in place of what was saved. A newer Sidelit's file is neither replaced nor deleted.
pub(crate) fn save(path: &Path, entries: Vec<Entry>) -> Result<()> {
    // A file that cannot be read stays as it is until the person clears it: it may be a newer Sidelit's.
    let old = read(path)?.map_err(|_| LEFT_ALONE.to_string())?;
    // The fields of the file this version does not know stay with it.
    let record = Record {
        version: FORMAT,
        entries,
        extra: old.extra,
    }
    .bounded();
    write(path, &record)
}
/// Removes the file: the person's Clear History. A newer Sidelit's is left alone.
fn clear(path: &Path) -> Result<()> {
    folder(path)?;
    match read(path) {
        Ok(Err(_)) => return Err(LEFT_ALONE.into()),
        // Damaged, or past what this version reads. Only a file as small as this version writes is removed: a larger
        // one may be a newer Sidelit's, whose version cannot be told.
        Err(_) => {
            let big = fs::symlink_metadata(path).is_ok_and(|m| !m.is_file() || m.len() > MAX_BYTES);
            if big {
                return Err(LEFT_ALONE.into());
            }
        }
        Ok(Ok(_)) => {}
    }
    remove(path)
}
fn path(app: &AppHandle) -> Result<PathBuf> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("history/requests.json"))
}

#[tauri::command]
pub async fn load_history(app: AppHandle, history: State<'_, History>) -> Result<Loaded> {
    let _guard = history.0.lock().unwrap_or_else(|e| e.into_inner());
    Ok(match read(&path(&app)?)? {
        Ok(record) => Loaded {
            entries: record.entries,
            newer: None,
        },
        Err(version) => Loaded {
            entries: Vec::new(),
            newer: Some(version),
        },
    })
}

#[tauri::command]
pub async fn store_history(
    app: AppHandle,
    history: State<'_, History>,
    entries: Vec<Entry>,
) -> Result<()> {
    let _guard = history.0.lock().unwrap_or_else(|e| e.into_inner());
    save(&path(&app)?, entries)
}

#[tauri::command]
pub async fn clear_history(app: AppHandle, history: State<'_, History>) -> Result<()> {
    let _guard = history.0.lock().unwrap_or_else(|e| e.into_inner());
    clear(&path(&app)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn entry(id: &str) -> Entry {
        serde_json::from_value(json!({
            "id": id, "intent": "explain", "instruction": "What is this?",
            "quote": {"type": "text", "text": "A passage", "prefix": "before ", "suffix": " after"},
            "document": {"path": "/repo/doc.md", "format": "markdown", "unsaved": false, "changes": true},
            "target": {"label": "Claude Code", "route": "claude", "agent": "claude"},
            "sent": 1_700_000_000_000u64, "state": "settled",
            "answer": {"state": "answered", "text": "It is a passage.", "cut": false}
        }))
        .unwrap()
    }
    fn file() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("history/requests.json");
        (dir, path)
    }

    #[test]
    fn history_is_private_atomic_and_read_back() {
        let (_dir, path) = file();
        save(&path, vec![entry("one"), entry("two")]).unwrap();
        let back = read(&path).unwrap().unwrap();
        assert_eq!(back.entries, vec![entry("one"), entry("two")]);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = |p: &Path| fs::metadata(p).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode(&path), 0o600);
            assert_eq!(mode(path.parent().unwrap()), 0o700);
        }
        // Nothing but the file is left behind by the temporary one.
        assert_eq!(fs::read_dir(path.parent().unwrap()).unwrap().count(), 1);
        clear(&path).unwrap();
        assert!(!path.exists());
        // Clearing what is not there is no error; an empty history is no file.
        clear(&path).unwrap();
        save(&path, vec![entry("one")]).unwrap();
        save(&path, vec![]).unwrap();
        assert!(!path.exists());
    }

    #[test]
    fn a_link_in_place_of_the_file_is_not_followed() {
        let (dir, path) = file();
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let elsewhere = dir.path().join("elsewhere.json");
        fs::write(&elsewhere, br#"{"version":1,"entries":[]}"#).unwrap();
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&elsewhere, &path).unwrap();
            assert!(read(&path).is_err());
            assert!(save(&path, vec![entry("one")]).is_err());
            assert_eq!(
                fs::read(&elsewhere).unwrap(),
                br#"{"version":1,"entries":[]}"#
            );
        }
    }

    #[test]
    fn every_bound_holds_on_write_and_on_read() {
        let (_dir, path) = file();
        let many: Vec<Entry> = (0..130).map(|n| entry(&format!("id-{n}"))).collect();
        save(&path, many).unwrap();
        let back = read(&path).unwrap().unwrap();
        assert_eq!(back.entries.len(), MAX_ENTRIES);
        assert_eq!(back.entries[0].id, "id-0");

        let mut long = entry("long");
        long.instruction = "語".repeat(MAX_INSTRUCTION);
        long.quote.text = "x".repeat(MAX_QUOTE * 2);
        long.target.label = "l".repeat(5000);
        long.answer = Some(Answer {
            state: "answered".into(),
            text: Some("é".repeat(MAX_ANSWER)),
            cut: false,
            stopped: false,
        });
        let kept = long.bounded().unwrap();
        assert!(kept.instruction.len() <= MAX_INSTRUCTION);
        assert!(kept.quote.text.len() <= MAX_QUOTE);
        assert_eq!(kept.target.label.len(), MAX_LABEL);
        let answer = kept.answer.unwrap();
        assert!(answer.text.unwrap().len() <= MAX_ANSWER);
        assert!(answer.cut);

        // A hand-edited file is bounded again when it is read.
        let mut huge = entry("huge");
        huge.quote.text = "y".repeat(MAX_QUOTE * 50);
        fs::write(
            &path,
            serde_json::to_vec(&json!({"version":1,"entries":[huge]})).unwrap(),
        )
        .unwrap();
        assert!(read(&path).unwrap().unwrap().entries[0].quote.text.len() <= MAX_QUOTE);
    }

    #[test]
    fn the_file_stays_within_four_mebibytes_and_the_oldest_go_first() {
        let (_dir, path) = file();
        let mut entries = Vec::new();
        for n in 0..100 {
            let mut e = entry(&format!("id-{n}"));
            e.answer.as_mut().unwrap().text = Some("a".repeat(MAX_ANSWER));
            entries.push(e);
        }
        save(&path, entries).unwrap();
        let length = fs::metadata(&path).unwrap().len();
        assert!(length <= MAX_BYTES, "{length}");
        let back = read(&path).unwrap().unwrap();
        assert!(back.entries.len() < 100 && back.entries.len() >= 50);
        // The newest, first in the list, are the ones that stay.
        assert_eq!(back.entries[0].id, "id-0");
    }

    #[test]
    fn what_must_not_be_kept_is_not() {
        // The draft's text and the like have nowhere to go: a field of a document or target this version does not
        // list is dropped when it is read.
        let (_dir, path) = file();
        let mut e = serde_json::to_value(entry("one")).unwrap();
        e["document"]["unsavedChanges"] = json!("DRAFT TEXT");
        e["document"]["diskHash"] = json!("x");
        e["target"]["id"] = json!("session-id");
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(
            &path,
            serde_json::to_vec(&json!({"version":1,"entries":[e]})).unwrap(),
        )
        .unwrap();
        let back = read(&path).unwrap().unwrap();
        save(&path, back.entries).unwrap();
        let text = fs::read_to_string(&path).unwrap();
        for gone in ["DRAFT TEXT", "diskHash", "session-id"] {
            assert!(!text.contains(gone), "{gone}");
        }
        // Only an answer that was given keeps text.
        let mut e = entry("waiting");
        e.answer = Some(Answer {
            state: "waiting".into(),
            text: Some("not an answer".into()),
            ..Default::default()
        });
        assert!(e.bounded().unwrap().answer.unwrap().text.is_none());
    }

    #[test]
    fn entries_this_version_cannot_know_are_left_out_and_unknown_fields_pass() {
        let (_dir, path) = file();
        let mut odd = serde_json::to_value(entry("odd")).unwrap();
        odd["intent"] = json!("shout");
        let mut future = serde_json::to_value(entry("future")).unwrap();
        future["later"] = json!({"a": 1});
        let file = json!({"version":1,"entries":[odd, future, {"nonsense": true}],"top":"kept"});
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, serde_json::to_vec(&file).unwrap()).unwrap();
        let back = read(&path).unwrap().unwrap();
        assert_eq!(back.entries.len(), 1);
        assert_eq!(back.entries[0].id, "future");
        save(&path, back.entries).unwrap();
        let again: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(again["top"], "kept");
        assert_eq!(again["entries"][0]["later"]["a"], 1);
    }

    #[test]
    fn a_newer_file_is_left_alone_even_past_the_bound() {
        let (_dir, path) = file();
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let newer = br#"{"version":2,"entries":"in a shape this version does not know"}"#;
        fs::write(&path, newer).unwrap();
        assert_eq!(read(&path).unwrap().unwrap_err(), 2);
        assert!(save(&path, vec![entry("one")]).is_err());
        assert!(save(&path, vec![]).is_err());
        assert!(clear(&path).is_err());
        assert_eq!(fs::read(&path).unwrap(), newer);
        // Past this version's own size bound, it is still known as newer.
        let big = format!(
            r#"{{"version":3,"pad":"{}"}}"#,
            "p".repeat(MAX_BYTES as usize + 10)
        );
        fs::write(&path, &big).unwrap();
        assert_eq!(read(&path).unwrap().unwrap_err(), 3);
        assert!(clear(&path).is_err());
        assert_eq!(fs::read(&path).unwrap(), big.as_bytes());
    }

    #[test]
    fn the_first_version_is_still_read_and_written_as_it_was() {
        // The first version's file, as `save` wrote it (tests/fixtures/compat/history-1): it must read, and be written
        // again with the same content, so a later version that changes the format has to say so.
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../tests/fixtures/compat/history-1/requests.json");
        let (_dir, path) = file();
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::copy(&fixture, &path).unwrap();
        let record = read(&path).unwrap().unwrap();
        assert_eq!(record.entries.len(), 2);
        assert_eq!(record.entries[0].target.machine.as_deref(), Some("arthur"));
        assert_eq!(record.entries[1].state, "waiting");
        save(&path, record.entries).unwrap();
        assert_eq!(
            serde_json::from_slice::<Value>(&fs::read(&path).unwrap()).unwrap(),
            serde_json::from_slice::<Value>(&fs::read(&fixture).unwrap()).unwrap()
        );
    }

    #[test]
    fn a_linked_folder_is_never_followed_or_made_private() {
        let (dir, path) = file();
        let elsewhere = dir.path().join("elsewhere");
        fs::create_dir_all(&elsewhere).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&elsewhere, fs::Permissions::from_mode(0o755)).unwrap();
            std::os::unix::fs::symlink(&elsewhere, path.parent().unwrap()).unwrap();
            assert!(save(&path, vec![entry("one")]).is_err());
            assert!(read(&path).is_err());
            assert!(clear(&path).is_err());
            assert_eq!(fs::read_dir(&elsewhere).unwrap().count(), 0);
            assert_eq!(
                fs::metadata(&elsewhere).unwrap().permissions().mode() & 0o777,
                0o755
            );
        }
    }

    #[test]
    fn damage_is_not_overwritten_and_a_huge_file_is_not_cleared() {
        let (_dir, path) = file();
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        // Entries that are not a list: unreadable, so a save leaves them.
        fs::write(&path, br#"{"version":1,"entries":{"a":1}}"#).unwrap();
        assert!(read(&path).is_err());
        assert!(save(&path, vec![entry("one")]).is_err());
        // A file larger than this version writes may be a newer Sidelit's: Clear leaves it.
        let big = vec![b' '; MAX_BYTES as usize + 1];
        fs::write(&path, &big).unwrap();
        assert!(clear(&path).is_err());
        assert!(path.exists());
    }

    #[test]
    fn a_time_a_window_cannot_hold_is_clamped() {
        let mut late = entry("late");
        late.sent = u64::MAX;
        assert_eq!(late.bounded().unwrap().sent, MAX_TIME);
    }

    #[test]
    fn an_unreadable_file_is_kept_as_it_is() {
        let (_dir, path) = file();
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, b"not json").unwrap();
        let error = read(&path).unwrap_err();
        assert!(error.contains("was not changed"));
        // The message names no file.
        assert!(!error.contains("requests.json"));
        assert!(save(&path, vec![entry("one")]).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"not json");
        // Only the person's Clear removes it.
        clear(&path).unwrap();
        assert!(!path.exists());
    }
}
