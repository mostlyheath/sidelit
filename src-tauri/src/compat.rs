//! The moving compatibility check (SID-25, `scripts/compat.py`): this crate's real writers write every saved format it
//! owns into a folder, and its real readers read such a folder and say, for each format, whether they read it, left it
//! alone as a newer Sidelit's, or could not. The script runs the writer of one release and the reader of the other, so
//! a release is checked against the one before it both ways. Each test does nothing unless its variable is set, so a
//! plain `cargo test` runs none of this. A release that has this file takes part in both directions with no change.
//!
//! Folder layout (a later release may add names; a name a reader does not have is not in its report):
//! `data/` is the app's data folder, `home/` the person's home folder.
use crate::{
    agents, annotations, baselines, files, frame, history, integrations, log, reading, recovery,
    review, updates,
};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs,
    panic::{catch_unwind, AssertUnwindSafe},
    path::{Path, PathBuf},
};

const WRITE: &str = "SIDELIT_COMPAT_WRITE";
const READ: &str = "SIDELIT_COMPAT_READ";
const REPORT: &str = "SIDELIT_COMPAT_REPORT";
const WIRE: &str = "SIDELIT_COMPAT_WIRE";

const DOCUMENT: &str = "/repo/compat.md";
const FRAME: &str = "#eaedf6";
const PI_FOLDER: &str = "/opt/compat/pi-agent";
const REX_FOLDER: &str = "/opt/compat/rex";
const MACHINE: &str = "compat@arthur";
const PACKAGE_FILE: (&str, &str) = ("index.ts", "export default () => {};\n");

fn folder(name: &str) -> Option<PathBuf> {
    std::env::var_os(name).map(PathBuf::from)
}
fn data(dir: &Path) -> PathBuf {
    dir.join("data")
}
fn home(dir: &Path) -> PathBuf {
    dir.join("home")
}
fn package_link(dir: &Path) -> PathBuf {
    home(dir).join(".pi/agent/extensions/sidelit")
}

fn note(id: &str, instruction: &str, intent: &str) -> Value {
    json!({"id":id,"source":"sidelit","projectRoot":"/repo","document":{"format":"markdown","path":"/repo/doc.md"},
        "selection":{"text":"Keep this","type":"text"},"instruction":instruction,"intent":intent})
}

fn write_all(dir: &Path) {
    let data = data(dir);
    let home = home(dir);
    fs::create_dir_all(&data).unwrap();
    // Review notes: two notes and the record of a batch sent to Pi.
    let notes: review::Record = serde_json::from_value(json!({"version":1,
        "notes":[note("one","","edit"), note("two","Explain this","explain")],
        "attempt":{"target":"pi-1","message":{"id":"batch-1","source":"sidelit","projectRoot":"/repo",
            "notes":[note("two","Explain this","explain")]},
            "ack":{"id":"batch-1","status":"received","delivery":"queued"}}}))
    .unwrap();
    review::save(&data.join("review/notes.json"), &notes).unwrap();
    // A saved baseline.
    baselines::store(
        &data.join("review/baselines"),
        Path::new(DOCUMENT),
        "# Before\n\nReviewed text.\n",
    )
    .unwrap();
    // The recovery checkpoint, with an unsent request.
    let session: recovery::Session = serde_json::from_value(json!({
        "documents":[{"path":"/notes/a.md","text":"draft","disk":files::text_snapshot("baseline"),"mode":"source"}],
        "workspace":"/notes","active":"/notes/a.md",
        "unsent":{"kind":"request","message":{"id":"request-1","source":"sidelit",
            "document":{"diskHash":"h","format":"markdown","path":"/notes/a.md","revision":3},
            "selection":{"text":"Keep this","type":"text"},"instruction":"Half writ","intent":"edit"}}}))
    .unwrap();
    let mut store = recovery::Store::default();
    store
        .enable(&data.join("recovery/session.json"), true)
        .unwrap();
    store
        .checkpoint(&data.join("recovery/session.json"), session)
        .unwrap();
    reading::save(&data.join("reading"), vec![place(true)], |_| true).unwrap();
    let id = files::hash(DOCUMENT.as_bytes());
    annotations::store(
        &data.join("annotations"),
        &id,
        None,
        &annotations::example(&id),
    )
    .unwrap();
    // The request history: an answered request on another machine and one still waiting.
    let entries: Vec<history::Entry> = serde_json::from_value(json!([
        {"id":"req-1","intent":"explain","instruction":"Why this order?",
         "quote":{"type":"text","text":"The second paragraph explains.","prefix":"First. ","suffix":" Third."},
         "document":{"path":"remote://arthur/home/me/plan.md","format":"markdown","unsaved":false,"changes":true},
         "target":{"label":"Claude Code","route":"claude","agent":"claude","machine":"arthur"},
         "sent":1765000000000u64,"state":"settled",
         "answer":{"state":"answered","text":"Because the first depends on it.","cut":false}},
        {"id":"req-2","intent":"edit","instruction":"Shorten it.","quote":{"type":"document","text":""},
         "document":{"path":"/Users/me/plan.md","format":"markdown","unsaved":true,"changes":false},
         "target":{"label":"Pi"},"sent":1765000100000u64,"state":"waiting"}]))
    .unwrap();
    history::save(&data.join("history/requests.json"), entries).unwrap();
    // The update channel the person chose.
    updates::keep(
        &data.join("updates/channel.json"),
        updates::Channel::Nightly,
    )
    .unwrap()
    .unwrap();
    // The error log: a window error and a panic.
    let mut writer = log::Writer::new(data.join("logs"), Some("/Users/someone".into()));
    writer
        .append("window", "error", "TypeError", "x is undefined", &[])
        .unwrap();
    writer
        .append("rust", "panic", "panic", "later", &[])
        .unwrap();
    frame::remember(&data.join("frame-color"), FRAME);
    frame::cache(&data.join(frame::CACHE), &sample_frame()).unwrap();
    // What setup remembers, and an installed package.
    integrations::remember(&home, Some(Path::new(PI_FOLDER))).unwrap();
    integrations::remember_rex(&home, Some(Path::new(REX_FOLDER))).unwrap();
    crate::remote::ssh::Store::at(integrations::ssh_file(&home))
        .add(MACHINE)
        .unwrap();
    let status =
        integrations::for_compat::install(&home, &package_link(dir), &[PACKAGE_FILE]).unwrap();
    assert_eq!(status["status"], "installed");
}

#[derive(Debug, PartialEq)]
enum Outcome {
    Read,
    Newer,
    Absent,
}
type Check = (&'static str, fn(&Path) -> Result<Outcome, String>);

fn present(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok()
}
fn expect(ok: bool, what: &str) -> Result<Outcome, String> {
    if ok {
        Ok(Outcome::Read)
    } else {
        Err(format!("read, but not what was written: {what}"))
    }
}

fn check_notes(dir: &Path) -> Result<Outcome, String> {
    let path = data(dir).join("review/notes.json");
    if !present(&path) {
        return Ok(Outcome::Absent);
    }
    match review::read(&path)? {
        Err(_) => Ok(Outcome::Newer),
        Ok(record) => {
            let record = serde_json::to_value(&record).map_err(|e| e.to_string())?;
            expect(
                record["notes"].as_array().is_some_and(|n| n.len() == 2)
                    && record["attempt"]["message"]["id"] == "batch-1",
                "two notes and the batch",
            )
        }
    }
}
fn check_baseline(dir: &Path) -> Result<Outcome, String> {
    let base = data(dir).join("review/baselines");
    if !present(&base) {
        return Ok(Outcome::Absent);
    }
    match baselines::load(&base, Path::new(DOCUMENT))? {
        None => Err("no baseline for the document".into()),
        Some(baselines::Saved::Newer { .. }) => Ok(Outcome::Newer),
        Some(baselines::Saved::Baseline(snapshot)) => expect(
            snapshot == files::text_snapshot("# Before\n\nReviewed text.\n"),
            "the baseline text",
        ),
    }
}
fn check_recovery(dir: &Path) -> Result<Outcome, String> {
    let path = data(dir).join("recovery/session.json");
    if !present(&path) {
        return Ok(Outcome::Absent);
    }
    let mut store = recovery::Store::default();
    let record = store.load(&path)?;
    let loaded = record.enabled
        && record.session.as_ref().is_some_and(|s| {
            s.documents.len() == 1 && s.documents[0].text == "draft" && s.unsent.is_some()
        });
    if store.newer().is_some() {
        return Ok(Outcome::Newer);
    }
    expect(loaded, "the session with its unsent request")
}
fn place(with_scorro: bool) -> reading::Entry {
    let mut place = json!({
        "path": DOCUMENT, "updated": 100, "handed": 100,
        "seen": {"at": 99, "hash": files::hash(b"compat")},
        "read": {"block": 3, "offset": 500000},
        "edit": {"block": 5, "offset": 0},
        "source": {"block": 12, "offset": 4000}
    });
    if with_scorro {
        place["scorro"] = json!({
            "revision":format!("disk:{}", files::hash(b"compat")),
            "block":7,"offset":750000,"character":25,"fingerprint":"0123456789abcdef","unique":true
        });
    }
    serde_json::from_value(place).unwrap()
}

fn check_reading(dir: &Path) -> Result<Outcome, String> {
    let folder = data(dir).join("reading");
    if !present(&folder.join("places.json")) {
        return Ok(Outcome::Absent);
    }
    let loaded = reading::read(&folder)?;
    if loaded.newer.is_some() {
        return Ok(Outcome::Newer);
    }
    expect(
        loaded.entries == [place(false)] || loaded.entries == [place(true)],
        "the reading places and hash",
    )
}

fn check_annotations(dir: &Path) -> Result<Outcome, String> {
    let folder = data(dir).join("annotations");
    if !present(&folder) {
        return Ok(Outcome::Absent);
    }
    let id = files::hash(DOCUMENT.as_bytes());
    let loaded = annotations::load(&folder, &id)?;
    if loaded.newer.is_some() {
        return Ok(Outcome::Newer);
    }
    let data = loaded.data.ok_or("missing annotations")?;
    expect(
        data["highlights"][0]["quote"] == "x🍊"
            && data.get("bookmarks").is_none_or(|marks| {
                marks[0]["passage"]["id"] == id && marks[0]["offset"] == 375000
            })
            && data["notes"][0]["answer"]["id"] == id
            && data["notes"][1]["kind"] == "thought"
            && data["notes"][1]["text"] == "A personal note."
            && data["draft"]["kind"] == "thought"
            && data["draft"]["text"] == "How",
        "a highlight, answered question, thought, draft and optional bookmark",
    )
}

fn check_history(dir: &Path) -> Result<Outcome, String> {
    let path = data(dir).join("history/requests.json");
    if !present(&path) {
        return Ok(Outcome::Absent);
    }
    match history::read(&path)? {
        Err(_) => Ok(Outcome::Newer),
        // An entry this version cannot read is left out, not an error, so the count is the check.
        Ok(record) => {
            let record = serde_json::to_value(&record).map_err(|e| e.to_string())?;
            let entries = record["entries"].as_array().cloned().unwrap_or_default();
            expect(
                entries.len() == 2
                    && entries[0]["target"]["machine"] == "arthur"
                    && entries[0]["answer"]["text"] == "Because the first depends on it."
                    && entries[1]["state"] == "waiting",
                "two requests and the answer",
            )
        }
    }
}
fn check_channel(dir: &Path) -> Result<Outcome, String> {
    let path = data(dir).join("updates/channel.json");
    if !present(&path) {
        return Ok(Outcome::Absent);
    }
    match updates::read(&path)? {
        Err(_) => Ok(Outcome::Newer),
        Ok(choice) => {
            let choice = serde_json::to_value(&choice).map_err(|e| e.to_string())?;
            expect(choice["channel"] == "nightly", "the Nightly choice")
        }
    }
}
fn check_log(dir: &Path) -> Result<Outcome, String> {
    let writer = log::Writer::new(data(dir).join("logs"), Some("/Users/someone".into()));
    if !present(&writer.path()) {
        return Ok(Outcome::Absent);
    }
    let lines = writer.tail(10);
    if lines
        .iter()
        .any(|l| log::entry_text(l).contains("an entry from a newer Sidelit"))
    {
        return Ok(Outcome::Newer);
    }
    expect(
        lines.len() == 2
            && log::entry_text(&lines[0]).contains("TypeError: x is undefined")
            && log::entry_text(&lines[1]).ends_with("panic: later"),
        "the two lines",
    )
}
fn check_frame(dir: &Path) -> Result<Outcome, String> {
    let path = data(dir).join("frame-color");
    if !present(&path) {
        return Ok(Outcome::Absent);
    }
    expect(frame::read(&path).as_deref() == Some(FRAME), "the color")
}
fn sample_frame() -> frame::Frame {
    frame::Frame::new(frame::Mode::System, FRAME.into(), "#191c26".into()).unwrap()
}
fn check_appearance(dir: &Path) -> Result<Outcome, String> {
    match frame::cached(&data(dir).join(frame::CACHE)) {
        frame::Cache::Missing => Ok(Outcome::Absent),
        frame::Cache::Newer(_) => Ok(Outcome::Newer),
        frame::Cache::Ready(frame) => expect(frame == sample_frame(), "the launch frame"),
        frame::Cache::Unreadable => Err("unreadable launch frame".into()),
    }
}
fn check_pi_folder(dir: &Path) -> Result<Outcome, String> {
    if !present(&integrations::for_compat::remembered_file(&home(dir))) {
        return Ok(Outcome::Absent);
    }
    expect(
        integrations::for_compat::remembered(&home(dir)) == Some(PathBuf::from(PI_FOLDER)),
        "the folder",
    )
}
fn check_rex_folder(dir: &Path) -> Result<Outcome, String> {
    if !present(&integrations::for_compat::rex_file(&home(dir))) {
        return Ok(Outcome::Absent);
    }
    expect(
        integrations::rex_folder(&home(dir)) == Some(PathBuf::from(REX_FOLDER)),
        "the folder",
    )
}
fn check_ssh(dir: &Path) -> Result<Outcome, String> {
    let file = integrations::ssh_file(&home(dir));
    if !present(&file) {
        return Ok(Outcome::Absent);
    }
    match crate::remote::ssh::Store::at(file).read() {
        Err(words) if words == crate::remote::ssh::NEWER => Ok(Outcome::Newer),
        Err(words) => Err(words.into()),
        Ok(machines) => expect(machines == [MACHINE], "the machine"),
    }
}
fn check_package(dir: &Path) -> Result<Outcome, String> {
    let link = package_link(dir);
    let Ok(package) = fs::read_link(&link) else {
        return Ok(Outcome::Absent);
    };
    if integrations::for_compat::unmodified_package(&package) {
        return Ok(Outcome::Read);
    }
    // A manifest of a newer format is the person's own as far as setup is concerned.
    let format = fs::read(package.join(".sidelit.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
        .and_then(|manifest| manifest[".format"].as_u64());
    match format {
        Some(format) if format > 1 => Ok(Outcome::Newer),
        _ => Err("setup does not know the package as its own".into()),
    }
}

const CHECKS: [Check; 14] = [
    ("review-notes", check_notes),
    ("review-marks", check_baseline),
    ("recovery-checkpoint", check_recovery),
    ("reading-places", check_reading),
    ("annotations", check_annotations),
    ("request-history", check_history),
    ("update-channel", check_channel),
    ("error-log", check_log),
    ("frame-color", check_frame),
    (frame::CACHE, check_appearance),
    ("pi-agent-folder", check_pi_folder),
    ("rex-folder", check_rex_folder),
    ("ssh-machines", check_ssh),
    ("package-manifest", check_package),
];

/// The SHA-256 of every file under `dir`, by path, and the target of every link, which is not followed.
fn hashes(dir: &Path) -> BTreeMap<String, String> {
    fn walk(root: &Path, dir: &Path, into: &mut BTreeMap<String, String>) {
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(meta) = fs::symlink_metadata(&path) else {
                continue;
            };
            if meta.is_symlink() {
                let name = path
                    .strip_prefix(root)
                    .unwrap()
                    .to_string_lossy()
                    .to_string();
                let target = fs::read_link(&path).unwrap_or_default();
                into.insert(name, format!("link to {}", target.display()));
            } else if meta.is_dir() {
                walk(root, &path, into);
            } else if meta.is_file() {
                let name = path
                    .strip_prefix(root)
                    .unwrap()
                    .to_string_lossy()
                    .to_string();
                let sum = Sha256::digest(fs::read(&path).unwrap_or_default());
                into.insert(name, format!("{sum:x}"));
            }
        }
    }
    let mut into = BTreeMap::new();
    walk(dir, dir, &mut into);
    into
}

fn read_all(dir: &Path) -> Value {
    let before = hashes(dir);
    let mut formats = serde_json::Map::new();
    for (name, check) in CHECKS {
        let result = catch_unwind(AssertUnwindSafe(|| check(dir)));
        let said = match result {
            Ok(Ok(Outcome::Read)) => json!({"result":"read"}),
            Ok(Ok(Outcome::Newer)) => json!({"result":"newer"}),
            Ok(Ok(Outcome::Absent)) => json!({"result":"absent"}),
            Ok(Err(why)) => json!({"result":"failed","why":why}),
            Err(_) => json!({"result":"failed","why":"the reader panicked"}),
        };
        formats.insert(name.into(), said);
    }
    json!({"crate":"app","formats":formats,"before":before,"after":hashes(dir)})
}

#[test]
fn write_saved_files() {
    if let Some(dir) = folder(WRITE) {
        write_all(&dir);
    }
}

#[test]
fn read_saved_files() {
    if let (Some(dir), Some(report)) = (folder(READ), folder(REPORT)) {
        fs::write(report, read_all(&dir).to_string()).unwrap();
    }
}

/// What this app sends a Pi extension that names protocol 1: the line each message goes out as.
#[test]
fn write_pi_link_messages() {
    let Some(dir) = folder(WIRE) else { return };
    let wire = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/compat/0.12/wire");
    let read = |name: &str| -> Value {
        serde_json::from_slice(&fs::read(wire.join(name)).unwrap()).unwrap()
    };
    let stand_in =
        agents::tests::StandIn::start("compat", json!({"protocol":1,"oldestProtocol":1}), 4);
    agents::bridge_health(&stand_in.id).unwrap();
    agents::delivery(stand_in.id.clone(), Some(read("app-note.json")), "note-1").unwrap();
    agents::delivery(stand_in.id.clone(), None, "note-1").unwrap();
    agents::delivery(stand_in.id.clone(), Some(read("app-batch.json")), "batch-1").unwrap();
    let lines = stand_in.lines();
    assert_eq!(lines.len(), 4);
    fs::create_dir_all(&dir).unwrap();
    for (name, line) in ["ping", "note", "status", "batch"].iter().zip(lines) {
        let value: Value = serde_json::from_str(&line).unwrap();
        fs::write(dir.join(format!("app-{name}.json")), value.to_string()).unwrap();
    }
}

#[test]
fn reads_frozen_reading_places() {
    let root = tempfile::tempdir().unwrap();
    let dir = root.path().canonicalize().unwrap().join("reading");
    reading::save(&dir, vec![], |_| true).unwrap();
    fs::write(
        dir.join("places.json"),
        include_bytes!("../../tests/fixtures/compat/reading-1/places.json"),
    )
    .unwrap();
    assert_eq!(reading::read(&dir).unwrap().entries, [place(false)]);
}
