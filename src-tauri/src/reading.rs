//! Reading places. Loading a record never asks the filesystem about a document.
use crate::{
    annotations,
    files::{self, Result},
    service::{in_staged_plan, Service},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs::{File, Permissions},
    io::{self, Read},
    os::unix::{
        fs::{MetadataExt, PermissionsExt},
        io::AsRawFd,
    },
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{AppHandle, Manager, State};

const FORMAT: u64 = 1;
const LIMIT: usize = 500;
const BYTES: u64 = 5 * 1024 * 1024;
const MAX_TIME: u64 = 8_640_000_000_000_000;
const FAILED: &str = "Sidelit could not use the saved reading places.";
const NEWER: &str = "A newer Sidelit saved the reading places. They were left alone.";

#[derive(Default)]
pub struct Reading(Mutex<Vec<Option<String>>>);

impl Reading {
    // Slots belong to the startup list. Pruning or forgetting leaves a hole, never another file.
    pub(crate) fn listed(&self, index: usize) -> Result<PathBuf> {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(index)
            .and_then(Option::as_ref)
            .map(PathBuf::from)
            .ok_or_else(|| FAILED.into())
    }
}

#[derive(Debug, Deserialize, Serialize, PartialEq)]
struct Anchor {
    block: u32,
    offset: u32,
}

// Unlike an explicit annotation, an automatic reading place never stores
// excerpts. Keep the revision and optional block fingerprint strictly bounded.
#[derive(Debug, Deserialize, Serialize, PartialEq)]
struct ScorroPlace {
    block: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    total: Option<u32>,
    offset: u32,
    revision: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    character: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    fingerprint: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    unique: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    end: Option<bool>,
}

pub(crate) fn lower_hex(value: &str, width: usize) -> bool {
    value.len() == width
        && value
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

impl ScorroPlace {
    fn valid(&self) -> bool {
        const LIMIT: u32 = 4 * 1024 * 1024;
        let id =
            |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-');
        self.block <= LIMIT
            && self.total.is_none_or(|n| self.block < n && n <= LIMIT)
            && self.character.is_none_or(|n| n <= LIMIT)
            && self.offset <= 1_000_000
            && self.revision.len() <= 128
            && (self.revision.strip_prefix("disk:").is_some_and(id)
                || self
                    .revision
                    .strip_prefix("draft:")
                    .and_then(|s| s.split_once(':'))
                    .is_some_and(|(session, count)| {
                        id(session)
                            && !count.is_empty()
                            && count.bytes().all(|b| b.is_ascii_digit())
                    }))
            && match &self.fingerprint {
                Some(value) => lower_hex(value, 16),
                None => self.unique.is_none(),
            }
    }
}

#[derive(Debug, Deserialize, Serialize, PartialEq)]
struct Seen {
    at: u64,
    hash: String,
}

#[derive(Debug, Deserialize, Serialize, PartialEq)]
pub struct Entry {
    path: String,
    updated: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    seen: Option<Seen>,
    #[serde(skip_serializing_if = "Option::is_none")]
    handed: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    read: Option<Anchor>,
    #[serde(skip_serializing_if = "Option::is_none")]
    edit: Option<Anchor>,
    #[serde(skip_serializing_if = "Option::is_none")]
    source: Option<Anchor>,
    #[serde(skip_serializing_if = "Option::is_none")]
    scorro: Option<ScorroPlace>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pdf: Option<PdfPlace>,
}

#[derive(Debug, Deserialize, Serialize, PartialEq)]
struct PdfPlace {
    page: u32,
    total: u32,
    level: u8,
}

impl Entry {
    fn valid(&self) -> bool {
        self.path.starts_with('/')
            && self.path.len() <= 4096
            && !self
                .path
                .chars()
                .any(|c| c.is_control() || crate::cli::direction_mark(c))
            && self.path[1..]
                .split('/')
                .all(|p| !matches!(p, "" | "." | ".."))
            && self.updated <= MAX_TIME
            && self.handed.is_none_or(|at| at <= MAX_TIME)
            && self
                .seen
                .as_ref()
                .is_none_or(|s| s.at <= MAX_TIME && lower_hex(&s.hash, 64))
            && self.scorro.as_ref().is_none_or(ScorroPlace::valid)
            && self.pdf.as_ref().is_none_or(|pdf| {
                files::pdf(Path::new(&self.path))
                    && (1..=pdf.total).contains(&pdf.page)
                    && pdf.level < 9
            })
            && [&self.read, &self.edit, &self.source]
                .into_iter()
                .flatten()
                .all(|a| a.block <= files::MAX_BYTES as u32 && a.offset <= 1_000_000)
    }
}

fn bounded(mut entries: Vec<Entry>) -> Vec<Entry> {
    entries.retain(Entry::valid);
    entries.sort_by_key(|e| std::cmp::Reverse(e.updated));
    let mut paths = HashSet::new();
    entries.retain(|e| paths.insert(e.path.clone()));
    entries.truncate(LIMIT);
    entries
}

#[derive(Serialize)]
pub struct Loaded {
    pub(crate) entries: Vec<Entry>,
    pub(crate) newer: Option<u64>,
}

#[derive(Deserialize)]
struct Version {
    #[serde(default = "first")]
    version: u64,
}
fn first() -> u64 {
    1
}

#[derive(Serialize)]
struct Record {
    version: u64,
    entries: Vec<Entry>,
}

pub(crate) fn private(file: &File, mode: u32) -> Result<()> {
    let m = file.metadata().map_err(|_| FAILED)?;
    if m.uid() != unsafe { libc::geteuid() } || m.mode() & 0o777 != mode {
        return Err(FAILED.into());
    }
    Ok(())
}

fn read_in(dir: &File) -> Result<Loaded> {
    private(dir, 0o700)?;
    let file = match files::open_beneath(dir, Path::new("places.json"), false) {
        Ok(file) => file,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(empty()),
        Err(_) => return Err(FAILED.into()),
    };
    private(&file, 0o600)?;
    let meta = file.metadata().map_err(|_| FAILED)?;
    if !meta.is_file() || meta.nlink() != 1 {
        return Err(FAILED.into());
    }
    // Probe even an oversized file for its version. Decode entries only for our own format.
    let bytes = files::read_file(&file, BYTES).ok();
    let Version { version } = match &bytes {
        Some(b) => serde_json::from_slice(b),
        None => serde_json::from_reader(io::BufReader::new(file.take(files::MAX_VERSION_PROBE))),
    }
    .map_err(|_| FAILED)?;
    if version > FORMAT {
        return Ok(Loaded {
            entries: vec![],
            newer: Some(version),
        });
    }
    if version != FORMAT {
        return Err(FAILED.into());
    }
    #[derive(Deserialize)]
    struct Saved {
        entries: Vec<serde_json::Value>,
    }
    let saved: Saved = serde_json::from_slice(&bytes.ok_or(FAILED)?).map_err(|_| FAILED)?;
    Ok(Loaded {
        entries: bounded(
            saved
                .entries
                .into_iter()
                .filter_map(|e| serde_json::from_value(e).ok())
                .collect(),
        ),
        newer: None,
    })
}

fn empty() -> Loaded {
    Loaded {
        entries: vec![],
        newer: None,
    }
}

pub(crate) fn read(folder: &Path) -> Result<Loaded> {
    match files::open_canonical(folder, true) {
        Ok(dir) => read_in(&dir),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(empty()),
        Err(_) => Err(FAILED.into()),
    }
}

pub(crate) fn folder_for_write(folder: &Path) -> io::Result<File> {
    match files::open_canonical(folder, true) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            let parent = folder_for_write(folder.parent().ok_or(io::ErrorKind::InvalidInput)?)?;
            let name = folder.file_name().ok_or(io::ErrorKind::InvalidInput)?;
            let c = std::ffi::CString::new(name.as_encoded_bytes())?;
            if unsafe { libc::mkdirat(parent.as_raw_fd(), c.as_ptr(), 0o700) } != 0 {
                let error = io::Error::last_os_error();
                if error.kind() != io::ErrorKind::AlreadyExists {
                    return Err(error);
                }
            }
            files::open_beneath(&parent, Path::new(name), true)
        }
        result => result,
    }
}

pub(crate) fn save(
    folder: &Path,
    entries: Vec<Entry>,
    granted: impl Fn(&Path) -> bool,
) -> Result<HashSet<String>> {
    let dir = folder_for_write(folder).map_err(|_| FAILED)?;
    let old = read_in(&dir)?;
    if old.newer.is_some() {
        return Err(NEWER.into());
    }
    let entries = bounded(entries);
    // A delayed write may outlive the tab. Without a grant an old entry may only stay as it was or go.
    for entry in &entries {
        if !granted(Path::new(&entry.path)) && !old.entries.contains(entry) {
            return Err(FAILED.into());
        }
    }
    let record = Record {
        version: FORMAT,
        entries,
    };
    let text = serde_json::to_string(&record).map_err(|_| FAILED)?;
    if text.len() as u64 > BYTES {
        return Err(FAILED.into());
    }
    files::Place::in_folder(dir, c"places.json")
        .replace(&text, Some(Permissions::from_mode(0o600)), false)
        .map_err(|_| FAILED)?;
    Ok(record.entries.into_iter().map(|e| e.path).collect())
}

fn folder(app: &AppHandle) -> Result<PathBuf> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|_| FAILED)?
        .join("reading"))
}

#[tauri::command]
pub async fn load_reading(app: AppHandle, reading: State<'_, Reading>) -> Result<Loaded> {
    let mut listed = reading.0.lock().unwrap_or_else(|e| e.into_inner());
    let loaded = read(&folder(&app)?)?;
    *listed = loaded
        .entries
        .iter()
        .map(|e| Some(e.path.clone()))
        .collect();
    Ok(loaded)
}

#[tauri::command]
pub async fn store_reading(
    app: AppHandle,
    reading: State<'_, Reading>,
    state: State<'_, Service>,
    entries: Vec<Entry>,
) -> Result<()> {
    let mut listed = reading.0.lock().unwrap_or_else(|e| e.into_inner());
    let keep = save(&folder(&app)?, entries, |path| state.covers_reading(path))?;
    for slot in listed.iter_mut() {
        if slot.as_ref().is_some_and(|p| !keep.contains(p)) {
            *slot = None;
        }
    }
    Ok(())
}

// Open documents already have disk snapshots, including a conflict's pending version.
// Nothing here resolves a name, even to ask if it exists, before the in-memory grant check.
fn changes(entries: Vec<Entry>, state: &Service) -> Vec<String> {
    entries
        .into_iter()
        .filter_map(|entry| {
            if entry.handed.is_some() {
                return None;
            }
            let seen = entry.seen?;
            let path = Path::new(&entry.path);
            if !state.closed_and_granted(path) {
                return None;
            }
            let bytes = files::read_canonical(path, files::MAX_BYTES).ok()?;
            (files::hash(&bytes) != seen.hash).then_some(entry.path)
        })
        .collect()
}

#[tauri::command]
pub async fn reading_changes(app: AppHandle) -> Result<Vec<String>> {
    tauri::async_runtime::spawn_blocking(move || {
        let loaded = read(&folder(&app)?)?;
        Ok(changes(loaded.entries, &app.state::<Service>()))
    })
    .await
    .map_err(|_| FAILED)?
}

fn question_paths(reading: &Path) -> Result<impl Iterator<Item = String>> {
    let loaded = read(reading)?;
    if loaded.newer.is_some() {
        return Err(NEWER.into());
    }
    Ok(loaded.entries.into_iter().filter_map(|entry| {
        let path = Path::new(&entry.path);
        (entry.seen.is_some()
            && entry.handed.is_none()
            && files::markdown(path)
            && !in_staged_plan(path))
        .then_some(entry.path)
    }))
}

fn questions(reading: &Path, annotations: &Path) -> Result<annotations::Library> {
    annotations::questions(annotations, question_paths(reading)?)
}

#[tauri::command]
pub(crate) async fn reading_questions(app: AppHandle) -> Result<annotations::Library> {
    tauri::async_runtime::spawn_blocking(move || {
        questions(&folder(&app)?, &annotations::folder(&app)?)
    })
    .await
    .map_err(|_| FAILED)?
}

fn link_answer(
    reading: &Path,
    annotations: &Path,
    service: &Service,
    id: &str,
    token: &str,
    note_id: &str,
    evidence: serde_json::Value,
) -> Result<String> {
    if !question_paths(reading)?.any(|path| files::hash(path.as_bytes()) == id) {
        return Err(FAILED.into());
    }
    annotations::link_answer(annotations, service, id, token, note_id, evidence)
}

#[tauri::command]
pub(crate) async fn link_reading_answer(
    app: AppHandle,
    id: String,
    token: String,
    note_id: String,
    evidence: serde_json::Value,
) -> Result<String> {
    tauri::async_runtime::spawn_blocking(move || {
        // Keep a concurrent Forget from removing the source between the
        // membership check and the private annotation update.
        let reading = app.state::<Reading>();
        let _listed = reading.0.lock().unwrap_or_else(|e| e.into_inner());
        link_answer(
            &folder(&app)?,
            &annotations::folder(&app)?,
            &app.state::<Service>(),
            &id,
            &token,
            &note_id,
            evidence,
        )
    })
    .await
    .map_err(|_| FAILED)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::{fs, os::unix::fs::symlink};

    fn root() -> (tempfile::TempDir, PathBuf) {
        let t = tempfile::tempdir().unwrap();
        let dir = t.path().canonicalize().unwrap().join("reading");
        save(&dir, vec![], |_| true).unwrap();
        (t, dir)
    }

    fn entry(i: u64) -> Entry {
        serde_json::from_value(json!({"path":format!("/notes/{i}.rs"),"updated":i,"seen":{"at":i,"hash":files::hash(b"draft")}})).unwrap()
    }

    #[test]
    fn only_listed_seen_markdown_contributes_questions_without_opening_sources() {
        let (_t, dir) = root();
        let folder = dir.with_file_name("annotations");
        let origin = "/missing/paper.md";
        let target = "/missing/appendix.MARKDOWN";
        let listed = |path: &str, updated| Entry {
            path: path.to_owned(),
            ..entry(updated)
        };
        let mut handed = listed("/missing/unread.md", 3);
        handed.handed = Some(4);
        let mut unseen = listed("/missing/unseen.md", 4);
        unseen.seen = None;
        save(
            &dir,
            vec![
                listed(target, 1),
                listed(origin, 2),
                handed,
                unseen,
                listed("/missing/other.mdx", 5),
                listed("/home/sidelit/plans/plan-sidelit-123/report.md", 6),
                listed("remote://host/report.md", 7),
            ],
            |_| true,
        )
        .unwrap();
        let initial = serde_json::to_value(questions(&dir, &folder).unwrap()).unwrap();
        assert_eq!(initial["documents"].as_array().unwrap().len(), 2);
        assert!(!folder.exists());

        let id = files::hash(origin.as_bytes());
        let other = files::hash(target.as_bytes());
        let mut data = annotations::example(&id);
        data["version"] = json!(2);
        let mut linked = data["notes"][0].clone();
        linked["id"] = json!("linked");
        linked["text"] = json!("Elsewhere?");
        let anchor = linked.as_object_mut().unwrap().remove("answer").unwrap();
        linked["linkedAnswer"] = anchor;
        linked["linkedAnswer"]["id"] = json!(other);
        let mut open = linked.clone();
        open["id"] = json!("open");
        open["text"] = json!("Still open?");
        open.as_object_mut().unwrap().remove("linkedAnswer");
        data["notes"].as_array_mut().unwrap().extend([linked, open]);
        data["draft"]["kind"] = json!("question");
        let token = annotations::store(&folder, &id, None, &data)
            .unwrap()
            .unwrap();
        let hidden = files::hash(b"/missing/forgotten.md");
        annotations::store(&folder, &hidden, None, &annotations::example(&hidden)).unwrap();
        assert_eq!(
            serde_json::to_value(questions(&dir, &folder).unwrap()).unwrap(),
            json!({
                "documents":[
                    {"path":origin,"id":id,"token":token,"questions":[
                        {"id":"first","text":"Why?","answered":true},
                        {"id":"linked","text":"Elsewhere?","answered":true,"linkedId":other},
                        {"id":"open","text":"Still open?","answered":false}
                    ]},
                    {"path":target,"id":other,"questions":[]}
                ],
                "truncated":false
            })
        );
        let file = dir.join("places.json");
        let newer = r#"{"version":2,"entries":[]}"#;
        fs::write(&file, newer).unwrap();
        assert_eq!(questions(&dir, &folder).err().as_deref(), Some(NEWER));
        assert_eq!(fs::read_to_string(file).unwrap(), newer);
    }

    #[test]
    fn linking_only_mutates_the_listed_question_at_its_reviewed_token() {
        let (_t, dir) = root();
        let folder = dir.with_file_name("annotations");
        let service = Service::default();
        let source = "/absent/paper.md";
        let id = files::hash(source.as_bytes());
        let mut data = annotations::example(&id);
        data["notes"][0].as_object_mut().unwrap().remove("answer");
        data["notes"][0]["future"] = json!([1, 2]);
        data["draft"]["kind"] = json!("question");
        let token = annotations::store(&folder, &id, None, &data)
            .unwrap()
            .unwrap();
        let target = dir.with_file_name("appendix.md");
        let other = files::hash(target.as_os_str().as_encoded_bytes());
        let answer = annotations::example(&other)["highlights"][0].clone();
        let link = |expected: &str, note: &str, evidence| {
            link_answer(&dir, &folder, &service, &id, expected, note, evidence)
        };

        save(
            &dir,
            vec![Entry {
                path: source.into(),
                ..entry(1)
            }],
            |_| true,
        )
        .unwrap();
        // No target is open. The ID alone cannot authorize a new link.
        assert!(link(&token, "first", answer.clone()).is_err());
        fs::write(&target, "evidence").unwrap();
        let listed = Reading(Mutex::new(vec![Some(target.to_str().unwrap().into())]));
        crate::service::open_listed(&service, &listed, 0, |_| true)
            .unwrap()
            .unwrap();
        assert!(!service.covers(Path::new(source)));
        for invalid in ["aside", "next", "unknown"] {
            assert!(link(&token, invalid, answer.clone()).is_err());
        }
        assert!(link(&token, "first", json!(null)).is_err());
        let mut invalid = answer.clone();
        invalid["quote"] = json!("");
        assert!(link(&token, "first", invalid).is_err());
        let linked = link(&token, "first", answer.clone()).unwrap();
        let mut expected = data.clone();
        expected["version"] = json!(2);
        expected["notes"][0]["linkedAnswer"] = answer.clone();
        assert_eq!(
            annotations::load(&folder, &id).unwrap().data,
            Some(expected)
        );
        assert!(!service.covers(Path::new(source)));
        assert_eq!(fs::read_to_string(&target).unwrap(), "evidence");
        assert!(link(&token, "first", json!(null)).is_err());
        assert!(link(&linked, "first", answer.clone()).is_err());
        let undone = link(&linked, "first", json!(null)).unwrap();
        assert_ne!(undone, token);
        assert!(annotations::store(&folder, &id, Some(&undone), &data).is_err());
        data["version"] = json!(2);
        assert_eq!(undone, files::hash(data.to_string().as_bytes()));
        save(&dir, vec![], |_| true).unwrap();
        assert!(link(&undone, "first", answer).is_err());
        assert_eq!(annotations::load(&folder, &id).unwrap().data, Some(data));
    }

    #[test]
    fn listed_pdf_needs_exact_approval_and_grants_no_folder() {
        use crate::service::{open_listed, open_listed_pdf};
        let (_t, dir) = root();
        let path = dir.join("sample.PDF");
        let link = dir.join("linked.pdf");
        let bytes = b"%PDF-1.7\n%\xff\x00";
        fs::write(&path, bytes).unwrap();
        symlink(&path, &link).unwrap();
        let reading = Reading(Mutex::new(vec![
            Some(path.to_str().unwrap().into()),
            Some(link.to_str().unwrap().into()),
        ]));
        let state = Service::default();
        let entry: Entry = serde_json::from_value(json!({
            "path":path, "updated":10, "pdf":{"page":2,"total":8,"level":3}
        }))
        .unwrap();
        assert!(entry.valid());
        assert!(open_listed_pdf(&state, &reading, 0, |_| false)
            .unwrap()
            .is_empty());
        assert!(!state.covers_reading(&path));
        assert!(open_listed(&state, &reading, 0, |_| true).is_err());
        assert!(open_listed_pdf(&state, &reading, 1, |_| true).is_err());
        assert!(!state.covers(&link));
        assert_eq!(
            open_listed_pdf(&state, &reading, 0, |p| p == path).unwrap(),
            bytes
        );
        assert!(state.covers_reading(&path));
        assert!(!state.covers(&dir));
        assert!(state.document(&path).is_err());
        save(&dir, vec![entry], |p| state.covers_reading(p)).unwrap();
        assert_eq!(read(&dir).unwrap().entries[0].pdf.as_ref().unwrap().page, 2);
        let other = Service::default();
        assert!(open_listed_pdf(&other, &reading, 0, |_| {
            reading.0.lock().unwrap()[0] = None;
            true
        })
        .is_err());
        assert!(!other.covers(&path));
    }

    #[test]
    fn only_the_listed_name_after_approval_then_only_its_folder() {
        use crate::service::open_listed;
        let (_t, dir) = root();
        let path = dir.join("plan.md");
        let other = dir.join("main.rs");
        let linked = dir.join("link.md");
        fs::write(&path, "plan").unwrap();
        fs::write(&other, "before").unwrap();
        symlink(&other, &linked).unwrap();
        let reading = Reading(Mutex::new(vec![
            Some(path.to_str().unwrap().into()),
            None,
            Some(linked.to_str().unwrap().into()),
        ]));
        let state = Service::default();
        let entries = || {
            [&path, &other, &linked]
                .map(|p| Entry {
                    path: p.to_str().unwrap().into(),
                    ..entry(1)
                })
                .into()
        };
        assert!(changes(entries(), &state).is_empty());
        for index in [1, 3] {
            assert!(open_listed(&state, &reading, index, |_| panic!(
                "asked for an unknown id"
            ))
            .is_err());
        }
        assert!(open_listed(&state, &reading, 0, |p| {
            assert_eq!(p, path);
            false
        })
        .unwrap()
        .is_none());
        assert!(!state.covers(&path));
        assert!(open_listed(&state, &reading, 2, |_| true).is_err());
        assert!(!state.covers(&other));
        assert!(open_listed(&state, &reading, 0, |p| p == path)
            .unwrap()
            .is_some());
        assert!(state.covers(&other));
        assert!(!state.covers(dir.parent().unwrap()));
        assert_eq!(changes(entries(), &state), [other.to_str().unwrap()]);
        fs::write(&other, "draft").unwrap();
        assert!(changes(entries(), &state).is_empty());
        assert!(
            open_listed(&state, &reading, 0, |_| panic!("already granted"))
                .unwrap()
                .is_some()
        );
        assert!(open_listed(&state, &reading, 2, |_| panic!("already granted")).is_err());
    }

    #[test]
    fn a_granted_folder_now_a_file_is_asked_about_first() {
        use crate::service::open_listed;
        let (_t, dir) = root();
        let sub = dir.join("project");
        fs::create_dir(&sub).unwrap();
        let inside = sub.join("a.md");
        fs::write(&inside, "words").unwrap();
        let state = Service::default();
        let reading = Reading(Mutex::new(vec![
            Some(inside.to_str().unwrap().into()),
            Some(sub.to_str().unwrap().into()),
        ]));
        assert!(open_listed(&state, &reading, 0, |_| true)
            .unwrap()
            .is_some());
        assert!(state.covers(&sub));
        fs::remove_dir_all(&sub).unwrap();
        fs::write(&sub, "now a file").unwrap();
        let mut asked = false;
        assert!(open_listed(&state, &reading, 1, |p| {
            asked = p == sub;
            false
        })
        .unwrap()
        .is_none());
        assert!(asked);
        assert!(!state.covers(&dir.join("sibling.md")));
    }

    #[test]
    fn a_name_with_a_direction_mark_is_dropped() {
        let mut e = entry(1);
        e.path = "/notes/txt.\u{202e}dm.rs".into();
        assert!(!e.valid());
    }

    #[test]
    fn a_place_forgotten_during_the_question_opens_nothing() {
        let (_t, dir) = root();
        let path = dir.join("a.md");
        fs::write(&path, "words").unwrap();
        let state = Service::default();
        let reading = Reading(Mutex::new(vec![Some(path.to_str().unwrap().into())]));
        assert!(crate::service::open_listed(&state, &reading, 0, |_| {
            reading.0.lock().unwrap()[0] = None;
            true
        })
        .is_err());
        assert!(!state.covers(&path));
    }

    #[test]
    fn private_bounded_newest_first_and_no_ungranted_insert() {
        let (_t, dir) = root();
        let file = dir.join("places.json");
        save(&dir, (0..510).map(entry).collect(), |_| true).unwrap();
        assert_eq!(fs::metadata(&dir).unwrap().mode() & 0o777, 0o700);
        assert_eq!(fs::metadata(&file).unwrap().mode() & 0o777, 0o600);
        let loaded = read(&dir).unwrap().entries;
        assert_eq!(loaded.len(), LIMIT);
        assert_eq!(loaded[0], entry(509));
        assert_eq!(loaded[499], entry(10));
        save(&dir, loaded, |_| false).unwrap();
        assert!(save(&dir, vec![entry(1)], |_| false).is_err());
        fs::set_permissions(&file, Permissions::from_mode(0o644)).unwrap();
        assert!(read(&dir).is_err());
        assert!(save(&dir, vec![], |_| true).is_err());
    }

    #[test]
    fn skips_bad_entries_and_unknown_fields_and_accepts_missing_version() {
        let (_t, dir) = root();
        let mut good = serde_json::to_value(entry(7)).unwrap();
        good["unknown"] = json!("future");
        fs::write(dir.join("places.json"), json!({"more":true,"entries":[
            3, {}, {"path":"remote://m/a.md","updated":2},
            {"path":"/a/../b","updated":2}, {"path":"/a","updated":2,"read":{"block":1,"offset":1000001}},
            {"path":"/a","updated":2,"seen":{"at":0,"hash":"draft"}},good
        ]}).to_string()).unwrap();
        assert_eq!(read(&dir).unwrap().entries, [entry(7)]);
    }

    #[test]
    fn scorro_keeps_its_own_place_without_saving_an_excerpt_or_widening_grants() {
        let (_t, dir) = root();
        for revision in [
            format!("disk:{}", files::hash(b"hello")),
            "draft:49b61a07-7d6e-4ce0-a215-e58c1451a331:7".into(),
        ] {
            let mut value = serde_json::to_value(entry(2)).unwrap();
            value["read"] = json!({"block":2,"offset":50});
            value["scorro"] = json!({
                "revision":revision, "block":7, "offset":1000000, "character":4194304,
                "fingerprint":"0123456789abcdef", "unique":true, "end":false, "total":10
            });
            let mut incoming = value.clone();
            incoming["scorro"]["quote"] = json!("private text");
            let entry = serde_json::from_value(incoming).unwrap();
            save(&dir, vec![entry], |_| true).unwrap();
            let restored = read(&dir).unwrap().entries;
            assert_eq!(serde_json::to_value(&restored[0]).unwrap(), value);
            assert!(!fs::read_to_string(dir.join("places.json"))
                .unwrap()
                .contains("private text"));
            save(&dir, restored, |_| false).unwrap();
            value["scorro"]["block"] = json!(9);
            assert!(
                save(&dir, vec![serde_json::from_value(value).unwrap()], |_| {
                    false
                })
                .is_err()
            );
        }
    }

    #[test]
    fn scorro_bounds_every_location_and_excludes_invalid_identifiers() {
        let minimal = json!({"revision":"disk:h1-4","block":0,"offset":0});
        let valid = |place| serde_json::from_value::<ScorroPlace>(place).is_ok_and(|s| s.valid());
        assert!(valid(minimal.clone()));
        assert!(valid(
            json!({"revision":"disk:h1","block":6,"offset":0,"total":7})
        ));
        assert!(!valid(
            json!({"revision":"disk:h1","block":6,"offset":0,"total":6})
        ));
        for (key, value) in [
            ("block", json!(4194305)),
            ("total", json!(0)),
            ("total", json!(4194305)),
            ("total", json!(1.5)),
            ("offset", json!(-1)),
            ("offset", json!(1000001)),
            ("character", json!(4194305)),
            ("character", json!(1.5)),
            ("revision", json!("disk:")),
            ("revision", json!("disk:this is a sentence")),
            ("revision", json!("disk:/notes/a.md")),
            ("revision", json!(format!("disk:{}", "a".repeat(124)))),
            ("revision", json!("draft::2")),
            ("revision", json!("draft:tab")),
            ("revision", json!("draft:tab:-1")),
            ("revision", json!("other:123")),
            ("fingerprint", json!("0123456789abcdeF")),
            ("fingerprint", json!("0123456789abcdef0")),
            ("unique", json!(true)),
            ("end", json!(1)),
        ] {
            let mut bad = minimal.clone();
            bad[key] = value;
            assert!(!valid(bad), "unexpected valid {key}");
        }
    }

    #[test]
    fn newer_even_oversize_and_damaged_are_never_replaced_or_cleared() {
        let (_t, dir) = root();
        let file = dir.join("places.json");
        for size in [0, BYTES as usize] {
            let body = json!({"version":2,"entries":"x".repeat(size)}).to_string();
            fs::write(&file, &body).unwrap();
            assert_eq!(read(&dir).unwrap().newer, Some(2));
            assert!(save(&dir, vec![entry(1)], |_| true).is_err());
            assert!(save(&dir, vec![], |_| true).is_err());
            assert_eq!(fs::read_to_string(&file).unwrap(), body);
        }
        fs::write(&file, "{").unwrap();
        assert!(save(&dir, vec![], |_| true).is_err());
        assert_eq!(fs::read_to_string(file).unwrap(), "{");
    }

    #[test]
    fn an_oversized_file_of_our_own_or_an_exposed_directory_stays_untouched() {
        let (_t, dir) = root();
        let file = dir.join("places.json");
        let mut bytes = fs::read(&file).unwrap();
        bytes.resize(BYTES as usize + 1, b' ');
        fs::write(&file, &bytes).unwrap();
        assert!(read(&dir).is_err());
        assert!(save(&dir, vec![], |_| true).is_err());
        assert_eq!(fs::read(&file).unwrap(), bytes);
        fs::write(&file, r#"{"version":1,"entries":[]}"#).unwrap();
        fs::set_permissions(&dir, Permissions::from_mode(0o755)).unwrap();
        assert!(read(&dir).is_err());
        assert!(save(&dir, vec![], |_| true).is_err());
    }

    #[test]
    fn refuses_links_including_the_folder() {
        let (_t, dir) = root();
        let file = dir.join("places.json");
        let elsewhere = dir.join("elsewhere");
        fs::rename(&file, &elsewhere).unwrap();
        symlink(&elsewhere, &file).unwrap();
        assert!(read(&dir).is_err());
        assert!(save(&dir, vec![entry(1)], |_| true).is_err());
        assert!(file.is_symlink());
        let linked = dir.with_file_name("linked");
        symlink(&dir, &linked).unwrap();
        assert!(read(&linked).is_err());
        assert!(save(&linked, vec![], |_| true).is_err());
        assert!(save(&linked.join("sub"), vec![], |_| true).is_err());
        assert!(!dir.join("sub").exists());
    }
}
