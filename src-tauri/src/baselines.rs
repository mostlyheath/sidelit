use crate::files::{self, Result, Snapshot};
use crate::service::Service;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, SystemTime},
};
use tauri::{AppHandle, Manager, State};

// "What you last reviewed", so marks outlast a closed tab or a restart. This keeps a copy of
// document text: private, bounded, and deleted when the person marks the document reviewed.
const MAX_TEXT_BYTES: usize = 2 * 1024 * 1024;
const MAX_ENTRIES: usize = 200;
const MAX_AGE: Duration = Duration::from_secs(90 * 24 * 60 * 60);

/// Each entry's format. An entry with no `version` is read as 1, which is what 0.12 wrote. An entry with a later one
/// is from a newer Sidelit: it is not read, not replaced, and not deleted, and the window says so.
pub const FORMAT: u64 = 1;

/// The entries from a newer Sidelit met since the app started, by file name, for Copy Diagnostics.
#[derive(Default)]
pub struct Baselines(Mutex<HashSet<String>>);

impl Baselines {
    pub fn newer(&self) -> usize {
        self.0.lock().unwrap().len()
    }
}

// Fields this version does not know are passed over. An entry is replaced whole when a new baseline is marked, so
// they are not carried into it: they described the text being replaced.
#[derive(Deserialize, Serialize)]
struct Stored {
    #[serde(default = "first")]
    version: u64,
    path: PathBuf,
    text: String,
}
fn first() -> u64 {
    1
}

/// What the window is given: the baseline, or that one from a newer Sidelit was left alone.
#[derive(Debug, PartialEq, Serialize)]
#[serde(untagged)]
pub enum Saved {
    Baseline(Snapshot),
    Newer { newer: u64 },
}

fn entry(directory: &Path, document: &Path) -> PathBuf {
    let name = files::hash(document.to_string_lossy().as_bytes());
    directory.join(format!("{name}.json"))
}

/// The version of an entry from a newer Sidelit, if that is what is at `path`.
fn newer_at(path: &Path) -> Option<u64> {
    files::newer_file(path, "version", FORMAT)
}

pub(crate) fn load(directory: &Path, document: &Path) -> Result<Option<Saved>> {
    let path = entry(directory, document);
    if !path.try_exists().map_err(|e| e.to_string())? {
        return Ok(None);
    }
    // A damaged entry only loses marks, so it is not worth an error on every open.
    let Some(value) = files::read_bytes(&path, files::MAX_BYTES)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
    else {
        // Past this version's bound, it may still be a newer one's.
        return Ok(newer_at(&path).map(|newer| Saved::Newer { newer }));
    };
    if let Some(newer) = files::newer_format(&value, "version", FORMAT) {
        return Ok(Some(Saved::Newer { newer }));
    }
    Ok(serde_json::from_value::<Stored>(value)
        .ok()
        .filter(|stored| stored.version == FORMAT && stored.path == document)
        .map(|stored| Saved::Baseline(files::text_snapshot(&stored.text))))
}

fn sync_directory(directory: &Path) -> Result<()> {
    fs::File::open(directory)
        .and_then(|file| file.sync_all())
        .map_err(|e| e.to_string())
}

// An entry from a newer Sidelit stays: its marks were never shown here, so this version cannot have reviewed them.
fn remove(directory: &Path, document: &Path) -> Result<()> {
    if newer_at(&entry(directory, document)).is_some() {
        return Ok(());
    }
    match fs::remove_file(entry(directory, document)) {
        Ok(()) => sync_directory(directory),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

// Too large to keep is not a failure: the marks still last until the tab closes. Neither is an entry from a newer
// Sidelit, which is not replaced.
pub(crate) fn store(directory: &Path, document: &Path, text: &str) -> Result<()> {
    if text.len() > MAX_TEXT_BYTES {
        return remove(directory, document);
    }
    if newer_at(&entry(directory, document)).is_some() {
        return Ok(());
    }
    fs::create_dir_all(directory).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(directory, fs::Permissions::from_mode(0o700))
            .map_err(|e| e.to_string())?;
    }
    let bytes = serde_json::to_vec(&Stored {
        version: FORMAT,
        path: document.to_path_buf(),
        text: text.to_string(),
    })
    .map_err(|e| e.to_string())?;
    let mut temp = tempfile::NamedTempFile::new_in(directory).map_err(|e| e.to_string())?;
    temp.write_all(&bytes)
        .and_then(|_| temp.as_file().sync_all())
        .map_err(|e| e.to_string())?;
    temp.persist(entry(directory, document))
        .map_err(|e| e.to_string())?;
    sync_directory(directory)?;
    prune(directory);
    Ok(())
}

fn prune(directory: &Path) {
    let Ok(entries) = fs::read_dir(directory) else {
        return;
    };
    let mut kept: Vec<(SystemTime, PathBuf)> = entries
        .flatten()
        .filter(|item| item.path().extension().is_some_and(|e| e == "json"))
        .filter_map(|item| Some((item.metadata().ok()?.modified().ok()?, item.path())))
        .collect();
    kept.sort();
    let extra = kept.len().saturating_sub(MAX_ENTRIES);
    let now = SystemTime::now();
    // Only the few past the bounds are read, and one from a newer Sidelit is passed over. Its own version bounds it.
    for (index, (modified, path)) in kept.iter().enumerate() {
        let old = now.duration_since(*modified).unwrap_or_default() > MAX_AGE;
        if (index < extra || old) && newer_at(path).is_none() {
            let _ = fs::remove_file(path);
        }
    }
}

fn directory(app: &AppHandle) -> Result<PathBuf> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("review/baselines"))
}

#[tauri::command]
pub async fn load_baseline(
    app: AppHandle,
    service: State<'_, Service>,
    baselines: State<'_, Baselines>,
    path: PathBuf,
) -> Result<Option<Saved>> {
    let document = service.document(&path)?;
    let mut newer = baselines.0.lock().unwrap();
    let saved = load(&directory(&app)?, &document)?;
    if matches!(saved, Some(Saved::Newer { .. })) {
        newer.insert(files::hash(document.to_string_lossy().as_bytes()));
    }
    Ok(saved)
}

#[tauri::command]
pub async fn store_baseline(
    app: AppHandle,
    service: State<'_, Service>,
    baselines: State<'_, Baselines>,
    path: PathBuf,
    text: Option<String>,
) -> Result<()> {
    let document = service.document(&path)?;
    // A code or other text file keeps its marks in memory only.
    if !crate::files::supported_document(&document) {
        return Err("Marks on this file are not saved".into());
    }
    let _guard = baselines.0.lock().unwrap();
    let directory = directory(&app)?;
    match text {
        Some(text) => store(&directory, &document, &text),
        None => remove(&directory, &document),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn baselines_are_private_keyed_to_their_document_and_deletable() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().join("baselines");
        let (one, two) = (Path::new("/repo/one.md"), Path::new("/repo/two.md"));
        assert!(load(&base, one).unwrap().is_none());
        store(&base, one, "before\n").unwrap();
        let loaded = load(&base, one).unwrap().unwrap();
        assert_eq!(loaded, Saved::Baseline(files::text_snapshot("before\n")));
        assert!(load(&base, two).unwrap().is_none());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = |path: &Path| fs::metadata(path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode(&base), 0o700);
            assert_eq!(mode(&entry(&base, one)), 0o600);
        }
        remove(&base, one).unwrap();
        assert!(load(&base, one).unwrap().is_none());
        remove(&base, one).unwrap();
    }

    #[test]
    fn damaged_misfiled_and_oversized_entries_are_ignored() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path();
        let (one, two) = (Path::new("/repo/one.md"), Path::new("/repo/two.md"));
        store(base, one, "text").unwrap();
        fs::copy(entry(base, one), entry(base, two)).unwrap();
        assert!(load(base, two).unwrap().is_none());
        fs::write(entry(base, one), b"not json").unwrap();
        assert!(load(base, one).unwrap().is_none());
        store(base, one, &"x".repeat(MAX_TEXT_BYTES + 1)).unwrap();
        assert!(!entry(base, one).exists());
    }

    #[test]
    fn old_entries_are_pruned_past_the_limit() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path();
        for index in 0..MAX_ENTRIES + 5 {
            store(base, Path::new(&format!("/repo/{index}.md")), "x").unwrap();
        }
        assert_eq!(fs::read_dir(base).unwrap().count(), MAX_ENTRIES);
    }

    // Written by 0.12's own `store`, in the commit that added tests/fixtures/compat.
    fn fixture_dir() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/compat/0.12/review/baselines")
    }

    #[test]
    fn marks_0_12_saved_are_read() {
        let doc = Path::new("/repo/doc.md");
        assert_eq!(
            load(&fixture_dir(), doc).unwrap(),
            Some(Saved::Baseline(files::text_snapshot(
                "# Before\n\nReviewed text.\n"
            )))
        );
        // An entry with no version is read as the first, and one with fields this version does not know is read.
        let dir = tempfile::tempdir().unwrap();
        let mut value: serde_json::Value =
            serde_json::from_slice(&fs::read(entry(&fixture_dir(), doc)).unwrap()).unwrap();
        value.as_object_mut().unwrap().remove("version");
        value["savedAt"] = 5.into();
        fs::write(entry(dir.path(), doc), value.to_string()).unwrap();
        assert!(matches!(
            load(dir.path(), doc).unwrap(),
            Some(Saved::Baseline(_))
        ));
    }

    // Written by 0.9.1's and 0.10.0's own `store`, from worktrees at those tags; the writer is the same code in
    // both, and the entry name the same SHA-256 of the document's path.
    #[test]
    fn marks_0_9_1_and_0_10_0_saved_are_read() {
        let doc = Path::new("/Users/sample/project/plan.md");
        for release in ["0.9.1", "0.10.0"] {
            let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join(format!(
                "../tests/fixtures/compat/{release}/review/baselines"
            ));
            assert_eq!(
                load(&dir, doc).unwrap(),
                Some(Saved::Baseline(files::text_snapshot(
                    "# Sample plan\n\nText the person last reviewed.\n"
                )))
            );
        }
    }

    #[test]
    fn marks_from_a_newer_sidelit_are_not_read_replaced_or_deleted() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path();
        let doc = Path::new("/repo/doc.md");
        let newer = br#"{"version":2,"path":"/repo/doc.md","marks":[]}"#;
        fs::write(entry(base, doc), newer).unwrap();
        assert_eq!(load(base, doc).unwrap(), Some(Saved::Newer { newer: 2 }));
        store(base, doc, "reviewed here").unwrap();
        remove(base, doc).unwrap();
        store(base, doc, &"x".repeat(MAX_TEXT_BYTES + 1)).unwrap();
        assert_eq!(fs::read(entry(base, doc)).unwrap(), newer);
        // Past the bounds, it is passed over.
        let old = fs::File::options()
            .write(true)
            .open(entry(base, doc))
            .unwrap();
        old.set_modified(SystemTime::now() - MAX_AGE - Duration::from_secs(60))
            .unwrap();
        prune(base);
        assert_eq!(fs::read(entry(base, doc)).unwrap(), newer);
        assert_eq!(
            serde_json::to_value(Saved::Newer { newer: 2 }).unwrap(),
            serde_json::json!({"newer": 2})
        );
        // Past this version's bound, so read only for its version.
        let large = format!(
            r#"{{"version":2,"path":"/repo/doc.md","pad":"{}"}}"#,
            "x".repeat(files::MAX_BYTES as usize)
        );
        fs::write(entry(base, doc), &large).unwrap();
        assert_eq!(load(base, doc).unwrap(), Some(Saved::Newer { newer: 2 }));
        store(base, doc, "reviewed here").unwrap();
        remove(base, doc).unwrap();
        prune(base);
        assert_eq!(fs::read(entry(base, doc)).unwrap().len(), large.len());
    }
}
