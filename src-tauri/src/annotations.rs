//! Scorro annotations are private to a local document. The canonical name
//! determines identity but isn't stored here.
use crate::{
    files::{self, Result},
    reading,
    service::Service,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::HashSet,
    ffi::CString,
    fs::{File, Permissions},
    io::{self, Read},
    os::unix::{
        fs::{MetadataExt, PermissionsExt},
        io::AsRawFd,
    },
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager, State};

// A v1 reader would mistake a linked question for an unanswered one.
// Only the enclosing record changes format. Scorro anchors stay at v1.
const FORMAT: u64 = 2;
const ANCHOR_FORMAT: u64 = 1;
const BYTES: u64 = 2 * 1024 * 1024;
const MARKS: usize = 512;
const SCAN_BYTES: u64 = 16 * 1024 * 1024;
const QUESTION_BYTES: usize = 512 * 1024;
const QUESTIONS: usize = 1024;
const FAILED: &str = "Sidelit couldn’t use the private annotations.";
const NEWER: &str = "A newer version saved these annotations. They were left alone.";
const CONFLICT: &str = "The saved annotations changed. They were left alone.";
const FULL: &str = "These annotations exceed the limit for one document.";

#[derive(Serialize)]
pub struct Loaded {
    id: String,
    token: Option<String>,
    pub(crate) data: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) newer: Option<u64>,
}

fn empty(id: &str) -> Loaded {
    Loaded {
        id: id.into(),
        token: None,
        data: None,
        newer: None,
    }
}

// Read the known fields without re-encoding them. Unknown fields travel with the
// original JSON on both sides of IPC, including on the anchor and its ranges.
#[derive(Deserialize)]
struct Range {
    start: usize,
    end: usize,
}

#[derive(Deserialize)]
struct Anchor<'a> {
    version: u64,
    id: &'a str,
    revision: &'a str,
    kind: &'a str,
    path: Vec<&'a str>,
    r#match: Range,
    ranges: Vec<Range>,
    quote: &'a str,
    #[serde(rename = "repeated")]
    _repeated: bool,
    before: &'a str,
    after: &'a str,
    source: &'a str,
}

fn units(text: &str) -> usize {
    text.encode_utf16().count()
}

// Match Scorro's wire bounds. A bad member must block the whole write, never
// disappear on the next edit to an unrelated highlight.
fn valid_anchor(value: &Value, id: &str) -> bool {
    const LIMIT: usize = 4 * 1024 * 1024;
    let Ok(a) = Anchor::deserialize(value) else {
        return false;
    };
    let mut last = 0;
    let mut length = 0;
    for r in &a.ranges {
        if r.start < last || r.start >= r.end || r.end > LIMIT {
            return false;
        }
        last = r.end;
        length += r.end - r.start;
    }
    let before = units(a.before);
    a.version == ANCHOR_FORMAT
        && a.id == id
        && !a.revision.trim().is_empty()
        && units(a.revision) <= 4096
        && !a.kind.is_empty()
        && units(a.kind) <= 64
        && a.path.len() <= 6
        && a.path.iter().all(|s| units(s) <= 160)
        && !a.quote.trim().is_empty()
        && units(a.quote) <= 4096
        && before <= 64
        && units(a.after) <= 64
        && before <= a.r#match.start
        && (before == a.r#match.start || before >= 63)
        && a.r#match.end <= LIMIT
        && a.r#match.end.checked_sub(a.r#match.start) == Some(units(a.quote))
        && value["match"]["block"]
            .as_u64()
            .is_some_and(|n| n <= LIMIT as u64)
        && (1..=256).contains(&a.ranges.len())
        && length == units(a.source)
        && length <= 8192
}

fn newer(data: &Value) -> Option<u64> {
    if let Some(v) = files::newer_format(data, "version", FORMAT) {
        return Some(v);
    }
    let version = |value: &Value| files::newer_format(value, "version", ANCHOR_FORMAT);
    let items = |key: &str| data[key].as_array().into_iter().flatten();
    items("highlights")
        .find_map(version)
        .or_else(|| items("bookmarks").find_map(|b| version(&b["passage"])))
        .or_else(|| {
            items("notes").chain(data.get("draft")).find_map(|q| {
                ["passage", "answer", "linkedAnswer"]
                    .iter()
                    .find_map(|key| version(&q[*key]))
            })
        })
}

fn validate(data: &Value, id: &str) -> Result<()> {
    if newer(data).is_some() {
        return Err(NEWER.into());
    }
    let highlights = data["highlights"].as_array().ok_or(FAILED)?;
    let notes = data["notes"].as_array().ok_or(FAILED)?;
    let bookmarks = match data.get("bookmarks") {
        None => &[][..],
        Some(value) => value.as_array().ok_or(FAILED)?.as_slice(),
    };
    let draft = data.get("draft");
    if highlights.len() + notes.len() + bookmarks.len() + usize::from(draft.is_some()) > MARKS {
        return Err(FULL.into());
    }
    if !matches!(data["version"].as_u64(), Some(1 | FORMAT))
        || !highlights.iter().all(|h| valid_anchor(h, id))
    {
        return Err(FAILED.into());
    }
    for bookmark in bookmarks {
        if !valid_anchor(&bookmark["passage"], id)
            || !bookmark["offset"].as_u64().is_some_and(|n| n <= 1_000_000)
        {
            return Err(FAILED.into());
        }
    }
    let mut ids = HashSet::new();
    for (i, q) in notes.iter().chain(draft).enumerate() {
        let key = q["id"].as_str().ok_or(FAILED)?;
        let text = q["text"].as_str().ok_or(FAILED)?;
        let editing = i == notes.len();
        let question = match q["kind"].as_str() {
            Some("question") => true,
            Some("thought") => false,
            _ => return Err(FAILED.into()),
        };
        let answer = q.get("answer");
        let linked = q.get("linkedAnswer");
        if key.trim().is_empty()
            || units(key) > 128
            || !ids.insert(key)
            || units(text) > 2048
            || (!editing && text.trim().is_empty())
            || !valid_anchor(&q["passage"], id)
            || ((editing || !question) && (answer.is_some() || linked.is_some()))
            || (linked.is_some() && data["version"] != FORMAT)
            || answer.is_some_and(|a| linked.is_some() || !valid_anchor(a, id))
            || linked.is_some_and(|a| {
                !a["id"].as_str().is_some_and(|target| {
                    target != id && reading::lower_hex(target, 64) && valid_anchor(a, target)
                })
            })
        {
            return Err(FAILED.into());
        }
    }
    Ok(())
}

fn open_record(dir: &File, id: &str) -> Result<Option<(File, u64)>> {
    reading::private(dir, 0o700).map_err(|_| FAILED)?;
    let file = match files::open_beneath(dir, Path::new(&format!("{id}.json")), false) {
        Ok(file) => file,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(FAILED.into()),
    };
    reading::private(&file, 0o600).map_err(|_| FAILED)?;
    let meta = file.metadata().map_err(|_| FAILED)?;
    if !meta.is_file() || meta.nlink() != 1 {
        return Err(FAILED.into());
    }
    Ok(Some((file, meta.len())))
}

fn read_in(dir: &File, id: &str) -> Result<Loaded> {
    let Some((file, size)) = open_record(dir, id)? else {
        return Ok(empty(id));
    };
    if size > BYTES {
        // A newer writer may have raised the limit. Probe only its version.
        #[derive(Deserialize)]
        struct Version {
            version: u64,
        }
        let Version { version } =
            serde_json::from_reader(io::BufReader::new(file.take(files::MAX_VERSION_PROBE)))
                .map_err(|_| FAILED)?;
        if version > FORMAT {
            return Ok(Loaded {
                newer: Some(version),
                ..empty(id)
            });
        }
        return Err(FULL.into());
    }
    let bytes = files::read_file(&file, BYTES).map_err(|_| FAILED)?;
    let data = serde_json::from_slice(&bytes).map_err(|_| FAILED)?;
    if let Some(version) = newer(&data) {
        return Ok(Loaded {
            newer: Some(version),
            ..empty(id)
        });
    }
    validate(&data, id)?;
    Ok(Loaded {
        id: id.into(),
        token: Some(files::hash(&bytes)),
        data: Some(data),
        newer: None,
    })
}

pub(crate) fn load(folder: &Path, id: &str) -> Result<Loaded> {
    match files::open_canonical(folder, true) {
        Ok(dir) => read_in(&dir, id),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(empty(id)),
        Err(_) => Err(FAILED.into()),
    }
}

pub(crate) fn store(
    folder: &Path,
    id: &str,
    expected: Option<&str>,
    data: &Value,
) -> Result<Option<String>> {
    let dir = reading::folder_for_write(folder).map_err(|_| FAILED)?;
    // Serialize the compare and replace across windows and app instances. A
    // record lock would be lost on rename, so hold the containing folder.
    dir.lock().map_err(|_| FAILED)?;
    let old = read_in(&dir, id)?;
    if old.newer.is_some() {
        return Err(NEWER.into());
    }
    if old.token.as_deref() != expected {
        return Err(CONFLICT.into());
    }
    let name = CString::new(format!("{id}.json")).map_err(|_| FAILED)?;
    if data.is_null() {
        if old.token.is_some() {
            if unsafe { libc::unlinkat(dir.as_raw_fd(), name.as_ptr(), 0) } != 0 {
                return Err(FAILED.into());
            }
            dir.sync_all().map_err(|_| FAILED)?;
        }
        return Ok(None);
    }
    validate(data, id)?;
    if data["version"] == 1
        && old
            .data
            .as_ref()
            .is_some_and(|saved| saved["version"] == FORMAT)
    {
        return Err(FAILED.into());
    }
    let body = serde_json::to_string(data).map_err(|_| FAILED)?;
    if body.len() as u64 > BYTES {
        return Err(FULL.into());
    }
    let token = files::hash(body.as_bytes());
    files::Place::in_folder(dir, &name)
        .replace(
            &body,
            Some(Permissions::from_mode(0o600)),
            old.token.is_none(),
        )
        .map_err(|_| FAILED)?;
    Ok(Some(token))
}

#[derive(Serialize)]
pub(crate) struct Library {
    documents: Vec<Document>,
    truncated: bool,
}

#[derive(Serialize)]
struct Document {
    path: String,
    id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    token: Option<String>,
    questions: Vec<Question>,
}

#[derive(Serialize)]
struct Question {
    id: String,
    text: String,
    answered: bool,
    #[serde(rename = "linkedId", skip_serializing_if = "Option::is_none")]
    linked_id: Option<String>,
}

// Only project finished questions. Never send anchors, drafts, unknown fields
// or arbitrary files discovered in the annotations directory to the library.
fn summaries(
    dir: &File,
    doc: &mut Document,
    scan: &mut u64,
    count: &mut usize,
    bytes: &mut usize,
) -> Result<()> {
    let Some((file, size)) = open_record(dir, &doc.id)? else {
        return Ok(());
    };
    // The full reader can probe oversized records for a newer version. A
    // library scan skips them and charges even malformed files to its budget.
    if size > BYTES || size > *scan {
        return Err(FULL.into());
    }
    *scan -= size;
    let body = files::read_file(&file, size).map_err(|_| FAILED)?;
    let data: Value = serde_json::from_slice(&body).map_err(|_| FAILED)?;
    validate(&data, &doc.id)?;
    doc.token = Some(files::hash(&body));
    for note in data["notes"].as_array().ok_or(FAILED)? {
        if note["kind"] != "question" {
            continue;
        }
        let id = note["id"].as_str().ok_or(FAILED)?;
        let text = note["text"].as_str().ok_or(FAILED)?;
        if *count == 0 || id.len() + text.len() > *bytes {
            return Err(FULL.into());
        }
        *count -= 1;
        *bytes -= id.len() + text.len();
        let linked_id = note["linkedAnswer"]["id"].as_str().map(str::to_owned);
        doc.questions.push(Question {
            id: id.to_owned(),
            text: text.to_owned(),
            answered: linked_id.is_some() || note.get("answer").is_some(),
            linked_id,
        });
    }
    Ok(())
}

pub(crate) fn questions(folder: &Path, paths: impl Iterator<Item = String>) -> Result<Library> {
    // Keep the identity map complete even when some questions are unavailable.
    // Paths come only from the bounded reading list. Never resolve or open them.
    let mut library = Library {
        documents: paths
            .map(|path| Document {
                id: files::hash(path.as_bytes()),
                path,
                token: None,
                questions: vec![],
            })
            .collect(),
        truncated: false,
    };
    let dir = match files::open_canonical(folder, true) {
        Ok(dir) => dir,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(library),
        Err(_) => return Err(FAILED.into()),
    };
    reading::private(&dir, 0o700).map_err(|_| FAILED)?;
    let (mut scan, mut count, mut bytes) = (SCAN_BYTES, QUESTIONS, QUESTION_BYTES);
    for doc in &mut library.documents {
        if summaries(&dir, doc, &mut scan, &mut count, &mut bytes).is_err() {
            library.truncated = true;
        }
    }
    Ok(library)
}

// A listed question can be answered while its document is closed. Change
// only that one field, preserving unknown data and using the ordinary CAS.
pub(crate) fn link_answer(
    folder: &Path,
    service: &Service,
    id: &str,
    token: &str,
    note_id: &str,
    evidence: Value,
) -> Result<String> {
    if !reading::lower_hex(id, 64) || !reading::lower_hex(token, 64) {
        return Err(FAILED.into());
    }
    let old = load(folder, id)?;
    if old.newer.is_some() {
        return Err(NEWER.into());
    }
    if old.token.as_deref() != Some(token) {
        return Err(CONFLICT.into());
    }
    let mut data = old.data.ok_or(CONFLICT)?;
    let question = data["notes"]
        .as_array_mut()
        .ok_or(FAILED)?
        .iter_mut()
        .find(|q| q["id"] == note_id && q["kind"] == "question")
        .ok_or(CONFLICT)?;
    if evidence.is_null() {
        question
            .as_object_mut()
            .ok_or(FAILED)?
            .remove("linkedAnswer")
            .ok_or(CONFLICT)?;
    } else {
        if question.get("answer").is_some() || question.get("linkedAnswer").is_some() {
            return Err(CONFLICT.into());
        }
        let target = evidence["id"].as_str().ok_or(FAILED)?;
        if !service.open_documents().iter().any(|path| {
            files::markdown(path)
                && !crate::service::in_staged_plan(path)
                && service.covers(path)
                && files::hash(path.as_os_str().as_encoded_bytes()) == target
        }) {
            return Err(FAILED.into());
        }
        question["linkedAnswer"] = evidence;
        data["version"] = Value::from(FORMAT);
    }
    store(folder, id, Some(token), &data)?.ok_or_else(|| FAILED.into())
}

pub(crate) fn folder(app: &AppHandle) -> Result<PathBuf> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|_| FAILED)?
        .join("annotations"))
}

#[tauri::command]
pub async fn load_annotations(
    app: AppHandle,
    service: State<'_, Service>,
    path: PathBuf,
) -> Result<Loaded> {
    let id = service.annotation_id(&path)?;
    load(&folder(&app)?, &id)
}

#[tauri::command]
pub async fn store_annotations(
    app: AppHandle,
    service: State<'_, Service>,
    path: PathBuf,
    expected: Value,
    data: Value,
) -> Result<Option<String>> {
    let id = service.annotation_id(&path)?;
    let token = match &expected {
        Value::Null => None,
        Value::String(hash) => Some(hash.as_str()),
        _ => return Err(FAILED.into()),
    };
    store(&folder(&app)?, &id, token, &data)
}

#[cfg(test)]
pub(crate) fn example(id: &str) -> Value {
    use serde_json::json;
    let anchor = json!({
        "version":1,"id":id,"revision":"disk-1","kind":"paragraph","path":["Fruit"],
        "match":{"block":1,"start":0,"end":3},"ranges":[{"start":9,"end":12}],
        "quote":"x🍊","repeated":false,"before":"","after":"","source":"x🍊"
    });
    json!({
        "version":1,"highlights":[anchor],"bookmarks":[{"passage":anchor,"offset":375000}],
        "notes":[
            {"id":"first","kind":"question","passage":anchor,"text":"Why?","answer":anchor},
            {"id":"aside","kind":"thought","passage":anchor,"text":"A personal note."}
        ],
        "draft":{"id":"next","kind":"thought","passage":anchor,"text":"How"}
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::{fs, os::unix::fs::symlink};

    fn setup() -> (tempfile::TempDir, PathBuf, String) {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().canonicalize().unwrap().join("annotations");
        (root, folder, files::hash(b"/repo/one.md"))
    }

    #[test]
    fn legacy_annotations_stay_v1_on_ordinary_edits() {
        let (_root, folder, id) = setup();
        let mut data = example(&id);
        assert_eq!(data["version"], 1);
        let token = store(&folder, &id, None, &data).unwrap().unwrap();
        data["notes"][0]["text"] = json!("Why now?");
        store(&folder, &id, Some(&token), &data).unwrap();
        assert_eq!(load(&folder, &id).unwrap().data, Some(data));
    }

    #[test]
    fn linked_answers_require_another_document_and_a_finished_unanswered_question() {
        let (_root, folder, id) = setup();
        let mut record = example(&id);
        record["version"] = json!(2);
        let target = files::hash(b"/repo/other.md");
        let mut answer = example(&target)["highlights"][0].clone();
        answer["future"] = json!(true);
        record["notes"][0]["linkedAnswer"] = answer.clone();
        assert!(validate(&record, &id).is_err()); // Also has a local answer.
        record["notes"][0].as_object_mut().unwrap().remove("answer");
        let mut invalid_v1 = record.clone();
        invalid_v1["version"] = json!(1);
        assert!(store(&folder, &id, None, &invalid_v1).is_err());
        let token = store(&folder, &id, None, &record).unwrap().unwrap();
        assert_eq!(load(&folder, &id).unwrap().data.as_ref(), Some(&record));
        assert_eq!(files::newer_format(&record, "version", 1), Some(2));
        for field in ["/notes/1", "/draft"] {
            let mut invalid = record.clone();
            invalid["draft"]["kind"] = json!("question");
            invalid.pointer_mut(field).unwrap()["linkedAnswer"] = answer.clone();
            assert!(validate(&invalid, &id).is_err());
        }
        for invalid in [
            json!(id),
            json!(target.to_uppercase()),
            json!(&target[..63]),
            json!("/repo/other.md"),
            Value::Null,
        ] {
            let mut bad = record.clone();
            bad["notes"][0]["linkedAnswer"]["id"] = invalid;
            assert!(validate(&bad, &id).is_err());
        }
        let mut bad = record.clone();
        bad["notes"][0]["linkedAnswer"]["quote"] = json!("");
        assert!(store(&folder, &id, Some(&token), &bad).is_err());
        record["notes"][0]["linkedAnswer"]["version"] = json!(2);
        let file = folder.join(format!("{id}.json"));
        let raw = record.to_string();
        fs::write(&file, &raw).unwrap();
        assert_eq!(load(&folder, &id).unwrap().newer, Some(2));
        assert_eq!(
            store(&folder, &id, Some(&token), &Value::Null).unwrap_err(),
            NEWER
        );
        assert_eq!(fs::read_to_string(file).unwrap(), raw);
    }

    #[test]
    fn summaries_skip_unsafe_invalid_or_newer_records_but_keep_their_identities() {
        let (_root, folder, id) = setup();
        let safe = "/repo/one.md";
        store(&folder, &id, None, &example(&id)).unwrap();
        let paths = [
            "/unsafe.md",
            "/newer.md",
            "/damaged.md",
            "/exposed.md",
            safe,
        ];
        for path in &paths[..4] {
            let key = files::hash(path.as_bytes());
            let mut record = example(&key);
            store(&folder, &key, None, &record).unwrap();
            let file = folder.join(format!("{key}.json"));
            match *path {
                "/unsafe.md" => {
                    let target = folder.join("other");
                    fs::rename(&file, &target).unwrap();
                    symlink(target, file).unwrap();
                }
                "/newer.md" => {
                    record["version"] = json!(3);
                    fs::write(file, record.to_string()).unwrap();
                }
                "/damaged.md" => fs::write(file, "private text").unwrap(),
                _ => fs::set_permissions(file, Permissions::from_mode(0o644)).unwrap(),
            }
        }
        let library = questions(&folder, paths.into_iter().map(str::to_owned)).unwrap();
        assert!(library.truncated);
        assert_eq!(library.documents.len(), paths.len());
        assert!(library.documents[..4]
            .iter()
            .all(|doc| doc.questions.is_empty()));
        assert_eq!(library.documents[4].questions.len(), 1);
    }

    #[test]
    fn summaries_charge_all_input_and_only_return_complete_questions() {
        let (_root, folder, id) = setup();
        let mut data = example(&id);
        data["notes"][1]["kind"] = json!("question");
        store(&folder, &id, None, &data).unwrap();
        let dir = files::open_canonical(&folder, true).unwrap();
        let size = fs::metadata(folder.join(format!("{id}.json")))
            .unwrap()
            .len();
        for (mut scan, mut count, mut bytes, returned) in [
            (size - 1, 2, 128, 0),
            (size, 1, 128, 1),
            (size, 2, "firstWhy?".len(), 1),
        ] {
            let mut doc = Document {
                path: "/repo/one.md".into(),
                id: id.clone(),
                token: None,
                questions: vec![],
            };
            assert!(summaries(&dir, &mut doc, &mut scan, &mut count, &mut bytes).is_err());
            assert_eq!(doc.questions.len(), returned);
            if returned > 0 {
                assert_eq!(scan, 0);
                assert_eq!(doc.questions[0].text, "Why?");
            }
        }
    }

    #[test]
    fn round_trip_keeps_unknown_fields_and_uses_only_private_files() {
        let (_root, folder, id) = setup();
        let mut record = example(&id);
        record["later"] = json!(true);
        record["notes"][0]["answer"]["future"] = json!([1, 2]);
        record["bookmarks"][0]["future"] = json!("kept");
        record["bookmarks"][0]["passage"]["match"]["future"] = json!(true);
        assert_eq!(
            serde_json::to_value(load(&folder, &id).unwrap()).unwrap(),
            json!({"id":id,"token":null,"data":null})
        );
        assert!(!folder.exists());
        let token = store(&folder, &id, None, &record).unwrap().unwrap();
        let file = folder.join(format!("{id}.json"));
        assert_eq!(fs::metadata(&folder).unwrap().mode() & 0o777, 0o700);
        assert_eq!(fs::metadata(&file).unwrap().mode() & 0o777, 0o600);
        let raw = fs::read_to_string(file).unwrap();
        assert_eq!(token, files::hash(raw.as_bytes()));
        assert!(!raw.contains("/repo/"));
        let loaded = load(&folder, &id).unwrap();
        assert_eq!(loaded.data.as_ref(), Some(&record));
        assert_eq!(loaded.token.as_ref(), Some(&token));
        assert!(load(&folder, &files::hash(b"/repo/two.md"))
            .unwrap()
            .data
            .is_none());
        assert_eq!(
            store(&folder, &id, Some(&token), &Value::Null).unwrap(),
            None
        );
        assert_eq!(fs::read_dir(folder).unwrap().count(), 0);
    }

    #[test]
    fn only_finished_questions_can_have_answers_and_unknown_kinds_are_preserved() {
        let (_root, folder, id) = setup();
        let mut data = example(&id);
        data["draft"]["kind"] = json!("question");
        validate(&data, &id).unwrap();

        let token = store(&folder, &id, None, &data).unwrap().unwrap();
        let answer = data["highlights"][0].clone();
        let file = folder.join(format!("{id}.json"));
        for field in ["/notes/1", "/draft"] {
            let mut missing = data.clone();
            missing
                .pointer_mut(field)
                .unwrap()
                .as_object_mut()
                .unwrap()
                .remove("kind");
            assert!(store(&folder, &id, Some(&token), &missing).is_err());
            for kind in [json!("later"), Value::Null, json!(false)] {
                let mut invalid = data.clone();
                invalid.pointer_mut(field).unwrap()["kind"] = kind;
                assert!(store(&folder, &id, Some(&token), &invalid).is_err());
            }
            let mut invalid = data.clone();
            invalid.pointer_mut(field).unwrap()["answer"] = answer.clone();
            assert!(store(&folder, &id, Some(&token), &invalid).is_err());
            invalid.pointer_mut(field).unwrap()["kind"] = json!("thought");
            assert!(store(&folder, &id, Some(&token), &invalid).is_err());
        }
        assert_eq!(load(&folder, &id).unwrap().data.as_ref(), Some(&data));
        data["notes"][1]["kind"] = json!("later");
        let raw = data.to_string();
        fs::write(&file, &raw).unwrap();
        assert!(load(&folder, &id).is_err());
        assert!(store(
            &folder,
            &id,
            Some(&files::hash(raw.as_bytes())),
            &Value::Null
        )
        .is_err());
        assert_eq!(fs::read_to_string(file).unwrap(), raw);
    }

    #[test]
    fn stale_updates_including_removal_never_replace_a_newer_edit() {
        let (_root, folder, id) = setup();
        let before = example(&id);
        let token = store(&folder, &id, None, &before).unwrap().unwrap();
        let mut after = before.clone();
        after["draft"]["text"] = json!("A later thought");
        let new = store(&folder, &id, Some(&token), &after).unwrap().unwrap();
        for value in [&before, &Value::Null] {
            assert_eq!(
                store(&folder, &id, Some(&token), value).unwrap_err(),
                CONFLICT
            );
            assert_eq!(store(&folder, &id, None, value).unwrap_err(), CONFLICT);
        }
        assert_eq!(load(&folder, &id).unwrap().data, Some(after));
        store(&folder, &id, Some(&new), &Value::Null).unwrap();
        assert_eq!(
            store(&folder, &id, Some(&new), &before).unwrap_err(),
            CONFLICT
        );
    }

    #[test]
    fn two_writers_with_one_token_cannot_both_commit() {
        let (_root, folder, id) = setup();
        let first = example(&id);
        let token = store(&folder, &id, None, &first).unwrap().unwrap();
        std::thread::scope(|scope| {
            let write = |text: &str| {
                let mut data = first.clone();
                data["draft"]["text"] = json!(text);
                store(&folder, &id, Some(&token), &data)
            };
            let one = scope.spawn(move || write("one"));
            let two = scope.spawn(move || write("two"));
            let outcomes = [one.join().unwrap(), two.join().unwrap()];
            assert_eq!(outcomes.iter().filter(|r| r.is_ok()).count(), 1);
            assert!(outcomes.contains(&Err(CONFLICT.into())));
        });
    }

    #[test]
    fn refuses_corrupt_wrong_document_oversized_and_newer_records_even_on_delete() {
        let (_root, folder, id) = setup();
        let file = folder.join(format!("{id}.json"));
        let valid = example(&id);
        store(&folder, &id, None, &valid).unwrap();
        let mut nested = valid.clone();
        nested["notes"][0]["answer"] = json!({"version":3});
        let mut bookmark = valid.clone();
        bookmark["bookmarks"][0]["passage"] = json!({"version":5});
        for (raw, version) in [
            ("broken".into(), None),
            (example("another document").to_string(), None),
            (format!("{}{}", valid, " ".repeat(BYTES as usize)), None),
            (json!({"version":3}).to_string(), Some(3)),
            (nested.to_string(), Some(3)),
            (bookmark.to_string(), Some(5)),
            (
                json!({"version":7,"x":"x".repeat(BYTES as usize)}).to_string(),
                Some(7),
            ),
        ] {
            fs::write(&file, &raw).unwrap();
            let read = load(&folder, &id);
            if let Some(version) = version {
                let result = read.unwrap();
                assert_eq!(result.newer, Some(version));
                assert!(result.data.is_none());
                assert!(result.token.is_none());
            } else {
                assert!(read.is_err());
            }
            for value in [&valid, &Value::Null] {
                assert!(store(&folder, &id, Some(&files::hash(raw.as_bytes())), value).is_err());
            }
            assert_eq!(fs::read_to_string(&file).unwrap(), raw);
        }
    }

    #[test]
    fn bookmarks_are_optional_and_an_invalid_bookmark_blocks_the_entire_write() {
        let (_root, folder, id) = setup();
        let mut legacy = example(&id);
        let bookmarks = legacy.as_object_mut().unwrap().remove("bookmarks").unwrap();
        let token = store(&folder, &id, None, &legacy).unwrap().unwrap();
        let passage = &bookmarks[0]["passage"];
        for bad in [
            Value::Null,
            json!({}),
            json!([null]),
            json!([{"passage":passage}]),
            json!([{"offset":0}]),
            json!([{"offset":0,"passage":example("other")["highlights"][0]}]),
            json!([{"offset":-1,"passage":passage}]),
            json!([{"offset":0.75,"passage":passage}]),
            json!([{"offset":1000001,"passage":passage}]),
        ] {
            let mut changed = legacy.clone();
            changed["bookmarks"] = bad;
            assert!(store(&folder, &id, Some(&token), &changed).is_err());
        }
        assert_eq!(load(&folder, &id).unwrap().data, Some(legacy));
        let only_bookmarks = json!({
            "version":1,"notes":[],"highlights":[],
            "bookmarks":[{"passage":passage,"offset":0},{"passage":passage,"offset":1000000}]
        });
        store(&folder, &id, Some(&token), &only_bookmarks).unwrap();
        assert_eq!(load(&folder, &id).unwrap().data, Some(only_bookmarks));
    }

    #[test]
    fn refuses_one_invalid_member_or_overflow_without_pruning_the_others() {
        let (_root, folder, id) = setup();
        let mut data = example(&id);
        data["draft"]["text"] = json!("");
        data["highlights"] = Value::Array(vec![data["highlights"][0].clone(); MARKS - 4]);
        let token = store(&folder, &id, None, &data).unwrap().unwrap();
        let refuse = |mutate: fn(&mut Value)| {
            let mut changed = data.clone();
            mutate(&mut changed);
            assert!(store(&folder, &id, Some(&token), &changed).is_err());
        };
        refuse(|v| v["notes"][0]["passage"]["id"] = json!("wrong"));
        refuse(|v| v["notes"][0]["text"] = json!(""));
        refuse(|v| v["draft"]["id"] = json!("first"));
        refuse(|v| v["draft"]["text"] = json!("🍊".repeat(1025)));
        refuse(|v| v["highlights"][0]["match"]["end"] = json!(2));
        refuse(|v| v["highlights"][0]["ranges"][0]["end"] = json!(11));
        refuse(|v| v["padding"] = json!("x".repeat(BYTES as usize)));
        refuse(|v| {
            let list = v["bookmarks"].as_array_mut().unwrap();
            list.push(list[0].clone());
        });
        refuse(|v| {
            let list = v["highlights"].as_array_mut().unwrap();
            list.push(list[0].clone());
        });
        assert_eq!(load(&folder, &id).unwrap().data, Some(data));
    }

    #[test]
    fn refuses_shared_permissions_or_links_at_the_folder_or_file() {
        let (root, folder, id) = setup();
        let file = folder.join(format!("{id}.json"));
        let record = example(&id);
        let token = store(&folder, &id, None, &record).unwrap().unwrap();
        let refuse = || {
            assert!(load(&folder, &id).is_err());
            assert!(store(&folder, &id, Some(&token), &Value::Null).is_err());
            assert!(store(&folder, &id, Some(&token), &record).is_err());
        };
        fs::set_permissions(&folder, Permissions::from_mode(0o750)).unwrap();
        refuse();
        fs::set_permissions(&folder, Permissions::from_mode(0o700)).unwrap();
        fs::set_permissions(&file, Permissions::from_mode(0o644)).unwrap();
        refuse();
        fs::set_permissions(&file, Permissions::from_mode(0o600)).unwrap();
        let other = root.path().join("copy");
        fs::hard_link(&file, &other).unwrap();
        refuse();
        fs::remove_file(&file).unwrap();
        symlink(&other, &file).unwrap();
        refuse();
        fs::remove_file(&file).unwrap();
        fs::rename(&other, &file).unwrap();
        let original = root.path().join("original");
        fs::rename(&folder, &original).unwrap();
        symlink(&original, &folder).unwrap();
        refuse();
        assert_eq!(fs::read_to_string(file).unwrap(), record.to_string());
    }
}
