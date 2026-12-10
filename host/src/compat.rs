//! The moving compatibility check (SID-25, `scripts/compat.py`), the host's half: the real writers write the files
//! this crate keeps into a folder, and the real readers read such a folder and say, for each format, whether they
//! read it, left it alone as a newer host's, or could not. The same variables and report as the app's
//! `src-tauri/src/compat.rs`. Each test does nothing unless its variable is set.
//!
//! `state/sidelit/` in the folder is the host's state folder, so `XDG_STATE_HOME` must be the folder's `state`.
use crate::{tailnet, waiting};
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

fn folder(name: &str) -> Option<PathBuf> {
    std::env::var_os(name).map(PathBuf::from)
}

/// The state folder, which the tailnet file finds by `XDG_STATE_HOME` as the host does.
fn state(dir: &Path) -> PathBuf {
    let base = dir.join("state");
    assert_eq!(
        std::env::var_os("XDG_STATE_HOME")
            .map(PathBuf::from)
            .as_deref(),
        Some(base.as_path()),
        "XDG_STATE_HOME must be the folder's `state`"
    );
    base.join("sidelit")
}

fn write_all(dir: &Path) {
    let state = state(dir);
    let store = waiting::Store::new(Some(state.clone()));
    let stops: Vec<waiting::Stop> =
        serde_json::from_value(json!([{"find":"Results","note":"Start here"}])).unwrap();
    store
        .keep("/home/someone/a.md", false, stops, false)
        .unwrap();
    store
        .keep("/home/someone/b.md", true, vec![], true)
        .unwrap();
    tailnet::change(|s| {
        s.on = true;
        s.port = 23456;
        s.devices.push(
            serde_json::from_value(json!({"label":"Phone","at":1_765_000_000u64,
                "sha256":tailnet::sha_hex("token"),"node":"id5"}))
            .unwrap(),
        );
        Ok(())
    })
    .unwrap();
}

#[derive(Debug, PartialEq)]
enum Outcome {
    Read,
    Newer,
    Absent,
}

fn expect(ok: bool, what: &str) -> Result<Outcome, String> {
    if ok {
        Ok(Outcome::Read)
    } else {
        Err(format!("read, but not what was written: {what}"))
    }
}

fn check_waiting(dir: &Path) -> Result<Outcome, String> {
    let state = state(dir);
    if fs::symlink_metadata(state.join("waiting.json")).is_err() {
        return Ok(Outcome::Absent);
    }
    match waiting::Store::new(Some(state)).list(Path::new("/")) {
        Err(waiting::Problem::Newer) => Ok(Outcome::Newer),
        Err(_) => Err("the list cannot be read".into()),
        // Newest first.
        Ok(entries) => expect(
            entries.len() == 2
                && entries[0].path == "/home/someone/b.md"
                && entries[0].append
                && entries[1].stops.len() == 1
                && entries[1].stops[0].note.as_deref() == Some("Start here"),
            "two requests and the stop",
        ),
    }
}

fn check_tailnet(dir: &Path) -> Result<Outcome, String> {
    if fs::symlink_metadata(state(dir).join("tailnet.json")).is_err() {
        return Ok(Outcome::Absent);
    }
    match tailnet::load() {
        Err(tailnet::Problem::Newer) => Ok(Outcome::Newer),
        Err(_) => Err("the file cannot be read".into()),
        Ok(s) => expect(
            s.on && s.port == 23456
                && s.devices.len() == 1
                && s.devices[0].label == "Phone"
                && s.devices[0].sha256 == tailnet::sha_hex("token"),
            "the switch and the device",
        ),
    }
}

type Check = (&'static str, fn(&Path) -> Result<Outcome, String>);
const CHECKS: [Check; 2] = [
    ("host-waiting", check_waiting),
    ("host-tailnet", check_tailnet),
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
        let said = match catch_unwind(AssertUnwindSafe(|| check(dir))) {
            Ok(Ok(Outcome::Read)) => json!({"result":"read"}),
            Ok(Ok(Outcome::Newer)) => json!({"result":"newer"}),
            Ok(Ok(Outcome::Absent)) => json!({"result":"absent"}),
            Ok(Err(why)) => json!({"result":"failed","why":why}),
            Err(_) => json!({"result":"failed","why":"the reader panicked"}),
        };
        formats.insert(name.into(), said);
    }
    json!({"crate":"host","formats":formats,"before":before,"after":hashes(dir)})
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
