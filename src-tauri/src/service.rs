use crate::{
    cli::{self, Request},
    files::{self, Result, SaveResult, Snapshot},
    recovery::{Recovery, Session, Status},
    search, svg,
};
use base64::Engine;
use notify_debouncer_full::{
    new_debouncer,
    notify::{RecommendedWatcher, RecursiveMode},
    DebounceEventResult, Debouncer, RecommendedCache,
};
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet, VecDeque},
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use tauri_plugin_opener::OpenerExt;

#[derive(Serialize)]
pub struct Queued {
    #[serde(flatten)]
    request: Request,
    handed: bool,
}

#[derive(Default)]
pub struct Inner {
    roots: HashSet<PathBuf>,
    grants: HashSet<PathBuf>,
    open: HashSet<PathBuf>,
    // At most one recent large open, consumed by its first clean checkpoint.
    pending_snapshot: Option<(PathBuf, Snapshot)>,
    directories: HashSet<PathBuf>,
    assets: HashMap<PathBuf, HashSet<PathBuf>>,
    watchers: HashMap<PathBuf, Debouncer<RecommendedWatcher, RecommendedCache>>,
    unwatchable: HashSet<PathBuf>,
    requests: VecDeque<Queued>,
}
// The first lock also serves native file-open events on the app's event loop, so it
// must never be held across disk access. The second keeps each save's check and replace
// together without blocking anything but other saves.
#[derive(Default)]
pub struct Service(pub Mutex<Inner>, Mutex<()>);

impl Service {
    // For a saved canonical name, before even asking whether it exists.
    pub(crate) fn covers_reading(&self, path: &Path) -> bool {
        if files::pdf(path) {
            return self.0.lock().unwrap().grants.contains(path);
        }
        self.covers(path)
    }
    pub(crate) fn covers(&self, path: &Path) -> bool {
        let inner = self.0.lock().unwrap();
        inner.covers(path)
    }
    // A document granted itself, or strictly inside a granted folder. The folder's own name, now a file, is not.
    fn covers_document(&self, path: &Path) -> bool {
        let inner = self.0.lock().unwrap();
        inner.grants.contains(path)
            || inner
                .roots
                .iter()
                .any(|root| path != root && path.starts_with(root))
    }
    pub(crate) fn closed_and_granted(&self, path: &Path) -> bool {
        let inner = self.0.lock().unwrap();
        inner.covers(path) && !inner.open.contains(path)
    }
    pub(crate) fn allowed(&self, path: &Path) -> Result<PathBuf> {
        let p = files::identity(path)?;
        if self.covers(&p) {
            Ok(p)
        } else {
            Err("This path has not been authorized. Use Open File or Open Folder.".into())
        }
    }
    /// Open Markdown, HTML, and MDX documents; a code or other text file open read only is not one.
    pub(crate) fn open_documents(&self) -> Vec<PathBuf> {
        self.0
            .lock()
            .unwrap()
            .open
            .iter()
            .filter(|p| files::supported_document(p))
            .cloned()
            .collect()
    }
    pub(crate) fn annotation_id(&self, path: &Path) -> Result<String> {
        const BLOCKED: &str = "Open a local Markdown file or PDF to use private annotations.";
        // PDF snapshots have no editor registration. A folder grant alone
        // must never reveal notes on a paper in that folder.
        if files::pdf(path) {
            if !path.is_absolute()
                || !self.0.lock().unwrap().grants.contains(path)
                || files::canonical(path).as_deref() != Ok(path)
            {
                return Err(BLOCKED.into());
            }
            return Ok(files::hash(path.as_os_str().as_encoded_bytes()));
        }
        let document = self.document(path).map_err(|_| BLOCKED)?;
        if !files::markdown(&document) || in_staged_plan(&document) {
            return Err(BLOCKED.into());
        }
        Ok(files::hash(document.as_os_str().as_encoded_bytes()))
    }
    pub(crate) fn document(&self, path: &Path) -> Result<PathBuf> {
        let p = self.allowed(path)?;
        if p != path || !self.0.lock().unwrap().open.contains(&p) {
            return Err("Document is not open, or its path now points elsewhere".into());
        }
        Ok(p)
    }
}

impl Inner {
    fn close(&mut self, path: &Path) {
        self.open.remove(path);
        if self
            .pending_snapshot
            .as_ref()
            .is_some_and(|(p, _)| p == path)
        {
            self.pending_snapshot = None;
        }
        self.assets.remove(path);
    }

    fn covers(&self, path: &Path) -> bool {
        self.grants.contains(path) || self.roots.iter().any(|root| path.starts_with(root))
    }
    fn registered(&self, path: &Path) -> Result<()> {
        if self.open.contains(path) {
            Ok(())
        } else {
            Err("Document is not open".into())
        }
    }
    fn validate_session(&self, session: &Session) -> Result<()> {
        session.validate()?;
        for doc in &session.documents {
            self.registered(&doc.path)?;
        }
        if session
            .workspace
            .as_ref()
            .is_some_and(|p| !self.roots.contains(p) && !self.directories.contains(p))
        {
            return Err("Recovery workspace has not been authorized".into());
        }
        Ok(())
    }
    fn grant(&mut self, request: &Request) {
        if request.directory {
            self.roots.insert(request.path.clone());
        } else {
            self.grants.insert(request.path.clone());
        }
    }
    fn wanted_watches(&self) -> HashSet<PathBuf> {
        let mut wanted = self.directories.clone();
        wanted.extend(self.assets.values().flat_map(|paths| paths.iter().cloned()));
        wanted.extend(
            self.open
                .iter()
                .filter_map(|p| p.parent().map(Path::to_path_buf)),
        );
        wanted
    }
}

// A folder that cannot be watched (such as past the OS watch limit) only loses live
// updates; it is reported, and never blocks opening or browsing.
fn sync_watches(app: &AppHandle, state: &Service) {
    for error in update_watches(app, state) {
        let _ = app.emit("service-error", format!("File watcher: {error}"));
    }
}

fn update_watches(app: &AppHandle, state: &Service) -> Vec<String> {
    let missing: Vec<PathBuf> = {
        let mut inner = state.0.lock().unwrap();
        let wanted = inner.wanted_watches();
        inner.watchers.retain(|p, _| wanted.contains(p));
        wanted
            .into_iter()
            .filter(|p| !inner.watchers.contains_key(p))
            .collect()
    };
    let mut built = Vec::new();
    let mut errors = Vec::new();
    for path in missing {
        if !path.is_dir() || !files::canonical(&path).is_ok_and(|p| p == path) {
            continue;
        }
        let handle = app.clone();
        let watcher = new_debouncer(
            Duration::from_millis(350),
            None,
            move |event: DebounceEventResult| match event {
                Ok(_) => {
                    let _ = handle.emit("disk-changed", ());
                }
                Err(errors) => {
                    let _ = handle.emit("service-error", format!("File watcher: {errors:?}"));
                }
            },
        )
        .map_err(|e| e.to_string())
        .and_then(|mut watcher| {
            watcher
                .watch(&path, RecursiveMode::NonRecursive)
                .map_err(|e| format!("{}: {e}", path.display()))?;
            Ok(watcher)
        });
        match watcher {
            Ok(watcher) => built.push((path, watcher)),
            Err(error) => errors.push((path, error)),
        }
    }
    // A document may have closed while these were being built.
    let mut inner = state.0.lock().unwrap();
    let wanted = inner.wanted_watches();
    for (path, watcher) in built {
        if wanted.contains(&path) {
            inner.unwatchable.remove(&path);
            inner.watchers.entry(path).or_insert(watcher);
        }
    }
    inner.unwatchable.retain(|p| wanted.contains(p));
    // Retried on every change, but reported once per folder.
    errors
        .into_iter()
        .filter(|(path, _)| wanted.contains(path) && inner.unwatchable.insert(path.clone()))
        .map(|(_, error)| error)
        .collect()
}

pub fn enqueue(app: &AppHandle, request: Request) {
    queue_local(app, request, true, false);
}

/// `forward` is false for a document that arrives while the window is behind another app and a notification
/// will say so instead (`arrivals::holds`): the tab opens, and the window stays where it is.
pub fn enqueue_then(app: &AppHandle, request: Request, forward: bool) {
    queue_local(app, request, forward, true);
}

fn queue_local(app: &AppHandle, request: Request, forward: bool, handed: bool) {
    let service = app.state::<Service>();
    let mut inner = service.0.lock().unwrap();
    inner.grant(&request);
    inner.requests.push_back(Queued { request, handed });
    drop(inner);
    let _ = app.emit("open-requests", ());
    if forward {
        bring_forward(app);
    }
}

/// Requests from Sidelit hosts on other machines wait here too, but in bounded number, since an
/// agent there can send them faster than anyone reads them.
pub const MAX_REMOTE_QUEUED: usize = 64;

impl Inner {
    fn queue_remote(&mut self, request: Request) -> bool {
        let waiting = self
            .requests
            .iter()
            .filter(|r| r.request.machine.is_some())
            .count();
        if request.machine.is_none() || waiting >= MAX_REMOTE_QUEUED {
            return false;
        }
        // No local grant: the path is a remote identity, which only remote.rs's grants cover.
        self.requests.push_back(Queued {
            request,
            handed: true,
        });
        true
    }
}

/// Queues a request from a Sidelit host for the window, as `enqueue` does a command-line one.
/// True once it is queued, which is when the host is told so.
pub fn enqueue_remote(app: &AppHandle, request: Request, forward: bool) -> bool {
    let service = app.state::<Service>();
    if !service.0.lock().unwrap().queue_remote(request) {
        return false;
    }
    let _ = app.emit("open-requests", ());
    if forward {
        bring_forward(app);
    }
    true
}

pub fn bring_forward(app: &AppHandle) {
    #[cfg(feature = "desktop-test")]
    if crate::test_window::background() {
        return;
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

#[tauri::command]
pub fn ready(state: State<Service>, reviews: State<crate::verdicts::Verdicts>) -> Vec<Queued> {
    // A command can withdraw before the window even starts listening for review-ended.
    let mut queued = std::mem::take(&mut state.0.lock().unwrap().requests);
    queued.retain(|q| {
        q.request
            .review
            .as_ref()
            .is_none_or(|r| reviews.waiting(&r.id))
    });
    queued.into()
}

#[tauri::command]
pub async fn choose(app: AppHandle, folder: bool, pdf_only: Option<bool>) -> Result<()> {
    let dialog = app.dialog().file();
    let selected = if folder {
        dialog.blocking_pick_folder()
    } else if pdf_only == Some(true) {
        dialog.add_filter("PDF", &["pdf"]).blocking_pick_file()
    } else {
        // Local PDFs use a bounded binary read. Other files must be UTF-8.
        dialog.blocking_pick_file()
    };
    if let Some(path) = selected {
        let path = path.into_path().map_err(|e| e.to_string())?;
        let request =
            cli::parse(&[path.to_string_lossy().into()], Path::new("/"))?.ok_or("No path")?;
        enqueue(
            &app,
            Request {
                chosen: true,
                ..request
            },
        );
    }
    Ok(())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Opened {
    path: PathBuf,
    snapshot: Snapshot,
    parent: PathBuf,
    staged_plan: bool,
}

// The hook removes the entire plan-* folder, including any copy saved beside the plan. Only its own
// staged folders count, in a plans folder of Sidelit's cache, whatever cache folder the hook was given.
pub(crate) fn in_staged_plan(path: &Path) -> bool {
    path.ancestors().skip(1).any(|folder| {
        let Some(name) = folder.file_name().and_then(|n| n.to_str()) else {
            return false;
        };
        name.starts_with(crate::hooks::STAGED_PREFIX)
            && folder.parent().is_some_and(|p| {
                p.ends_with("Library/Caches/Sidelit/plans") || p.ends_with("sidelit/plans")
            })
    })
}

// Only the exact canonical file granted by a native open. A PDF does
// not need an editor registration or a new grant for its parent folder.
fn pdf_bytes(state: &Service, path: &Path) -> Result<Vec<u8>> {
    const FAILED: &str = "Could not read this PDF.";
    if !path.is_absolute() || !files::pdf(path) || !state.0.lock().unwrap().grants.contains(path) {
        return Err(FAILED.into());
    }
    read_pdf(path)
}

fn read_pdf(path: &Path) -> Result<Vec<u8>> {
    const FAILED: &str = "Could not read this PDF.";
    let bytes = files::read_canonical(path, files::PDF_LIMIT).map_err(|_| FAILED)?;
    if !files::pdf_header(&bytes) {
        return Err(FAILED.into());
    }
    Ok(bytes)
}

#[tauri::command]
pub async fn open_pdf(state: State<'_, Service>, path: PathBuf) -> Result<tauri::ipc::Response> {
    pdf_bytes(&state, &path).map(tauri::ipc::Response::new)
}

// A history slot identifies a candidate, never a grant. Recheck after
// approval and read without following symlinks before granting just the PDF.
pub(crate) fn open_listed_pdf(
    state: &Service,
    reading: &crate::reading::Reading,
    index: usize,
    approve: impl FnOnce(&Path) -> bool,
) -> Result<Vec<u8>> {
    let path = reading.listed(index)?;
    if !path.is_absolute() || !files::pdf(&path) {
        return Err("Invalid PDF entry.".into());
    }
    let granted = state.0.lock().unwrap().grants.contains(&path);
    if !granted && !approve(&path) {
        return Ok(Vec::new());
    }
    if reading.listed(index)? != path {
        return Err("This reading place changed.".into());
    }
    let bytes = read_pdf(&path)?;
    state.0.lock().unwrap().grants.insert(path);
    Ok(bytes)
}

#[tauri::command]
pub async fn open_reading_pdf(
    app: AppHandle,
    state: State<'_, Service>,
    reading: State<'_, crate::reading::Reading>,
    index: usize,
) -> Result<tauri::ipc::Response> {
    open_listed_pdf(&state, &reading, index, |path| {
        app.dialog()
            .message(format!(
                "Open {}?\n\nThis allows access to this PDF only.",
                path.display()
            ))
            .title("Open a PDF you read before")
            .buttons(MessageDialogButtons::OkCancel)
            .blocking_show()
    })
    .map(tauri::ipc::Response::new)
}

#[tauri::command]
pub async fn open_document(
    app: AppHandle,
    recovery: State<'_, Recovery>,
    state: State<'_, Service>,
    path: PathBuf,
    utf8_version: Option<u8>,
    request: tauri::ipc::Request<'_>,
) -> Result<tauri::ipc::Response> {
    let opened = open_granted(&state, &path)?;
    sync_watches(&app, &state);
    // Tauri 2's postMessage fallback serializes raw bytes as a JSON number
    // array on Mac. Only the fetch transport supplies this callback header.
    let version = utf8_version.filter(|_| request.headers().contains_key("tauri-callback"));
    state.remember_open(&opened, version, &recovery);
    open_response(opened, version)
}

fn open_response(opened: Opened, utf8_version: Option<u8>) -> Result<tauri::ipc::Response> {
    if utf8_version != Some(1) || opened.snapshot.text.len() < 128 * 1024 {
        return serde_json::to_string(&opened)
            .map(tauri::ipc::Response::new)
            .map_err(|_| "Could not encode the opened document.".into());
    }
    // Keep the validated file bytes intact. Only the small envelope needs
    // JSON escaping. The final four bytes give its little-endian length.
    let mut bytes = opened.snapshot.text.into_bytes();
    let length = bytes.len();
    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct Metadata {
        version: u8,
        length: usize,
        path: PathBuf,
        parent: PathBuf,
        hash: String,
        staged_plan: bool,
    }
    let metadata = Metadata {
        version: 1,
        length,
        path: opened.path,
        parent: opened.parent,
        hash: opened.snapshot.hash,
        staged_plan: opened.staged_plan,
    };
    serde_json::to_writer(&mut bytes, &metadata)
        .map_err(|_| "Could not encode the opened document.")?;
    let size = (bytes.len() - length) as u32;
    bytes.extend_from_slice(&size.to_le_bytes());
    Ok(tauri::ipc::Response::new(bytes))
}

/// Any granted UTF-8 file opens. One that is not Markdown, HTML, or MDX is read only (`save_document`).
fn open_granted(state: &Service, path: &Path) -> Result<Opened> {
    let path = state.allowed(path)?;
    register_document(state, path)
}

fn register_document(state: &Service, path: PathBuf) -> Result<Opened> {
    let snapshot = files::snapshot(&path)?;
    let parent = path.parent().ok_or("Missing parent")?.to_path_buf();
    let mut inner = state.0.lock().unwrap();
    inner.open.insert(path.clone());
    // A selected document grants browsing its parent, but not arbitrary ancestors.
    inner.roots.insert(parent.clone());
    Ok(Opened {
        staged_plan: in_staged_plan(&path),
        path,
        snapshot,
        parent,
    })
}

// Use only a name Rust listed. A yes covers the document and its parent, as Open File does.
// Read the exact saved name without resolving it through a link. A failed open adds no grants.
pub(crate) fn open_listed(
    state: &Service,
    reading: &crate::reading::Reading,
    index: usize,
    approve: impl FnOnce(&Path) -> bool,
) -> Result<Option<Opened>> {
    let path = reading.listed(index)?;
    if files::pdf(&path) {
        return Err("Open this file in the PDF reader.".into());
    }
    if !state.covers_document(&path) && !approve(&path) {
        return Ok(None);
    }
    if reading.listed(index)? != path {
        return Ok(None);
    }
    register_document(state, path)
        .map(Some)
        .map_err(|_| "Sidelit could not reopen that document.".into())
}

#[tauri::command]
pub async fn open_reading(
    app: AppHandle,
    state: State<'_, Service>,
    reading: State<'_, crate::reading::Reading>,
    index: usize,
) -> Result<Option<Opened>> {
    let opened = open_listed(&state, &reading, index, |path| {
        app.dialog()
            .message(format!(
                "Open {}?\n\nThis permits access to its folder.",
                path.display()
            ))
            .title("Open a document you read before")
            .buttons(MessageDialogButtons::OkCancel)
            .blocking_show()
    })?;
    if opened.is_some() {
        sync_watches(&app, &state);
    }
    Ok(opened)
}

#[tauri::command]
pub async fn read_document(state: State<'_, Service>, path: PathBuf) -> Result<Snapshot> {
    files::snapshot(&state.document(&path)?)
}
#[tauri::command]
pub async fn save_document(
    state: State<'_, Service>,
    path: PathBuf,
    expected: String,
    text: String,
) -> Result<SaveResult> {
    save_granted(&state, &path, &expected, &text)
}
fn save_granted(state: &Service, path: &Path, expected: &str, text: &str) -> Result<SaveResult> {
    let path = state.document(path)?;
    if in_staged_plan(&path) {
        return Err(
            "This temporary Claude Code plan is read only. Use Save As to keep a copy.".into(),
        );
    }
    // Code and other text files open read only; nothing writes them.
    if !files::supported_document(&path) {
        return Err("This file is read only in Sidelit".into());
    }
    let _saving = state.1.lock().unwrap();
    files::save(&path, expected, text)
}
#[tauri::command]
pub fn close_document(app: AppHandle, state: State<Service>, path: PathBuf) -> Result<()> {
    state.0.lock().unwrap().close(&path);
    sync_watches(&app, &state);
    Ok(())
}
#[tauri::command]
pub fn set_workspace(app: AppHandle, state: State<Service>, path: PathBuf) -> Result<()> {
    let path = state.allowed(&path)?;
    if !path.is_dir() {
        return Err("Not a directory".into());
    }
    {
        let mut inner = state.0.lock().unwrap();
        inner.directories.clear();
        inner.directories.insert(path);
    }
    sync_watches(&app, &state);
    Ok(())
}
#[tauri::command]
pub async fn list_directory(
    app: AppHandle,
    state: State<'_, Service>,
    path: PathBuf,
) -> Result<Vec<search::Entry>> {
    let path = state.allowed(&path)?;
    let entries = search::entries(&path)?;
    state.0.lock().unwrap().directories.insert(path);
    sync_watches(&app, &state);
    Ok(entries)
}
#[tauri::command]
pub fn collapse_directory(app: AppHandle, state: State<Service>, path: PathBuf) -> Result<()> {
    state
        .0
        .lock()
        .unwrap()
        .directories
        .retain(|p| !p.starts_with(&path));
    sync_watches(&app, &state);
    Ok(())
}

#[tauri::command]
pub async fn save_copy(
    app: AppHandle,
    state: State<'_, Service>,
    path: Option<PathBuf>,
    text: String,
    name: Option<String>,
) -> Result<Option<Opened>> {
    if let Some(path) = &path {
        state.0.lock().unwrap().registered(path)?;
    }
    let name = path
        .as_ref()
        .map(|p| {
            format!(
                "{}-copy.{}",
                p.file_stem().unwrap_or_default().to_string_lossy(),
                p.extension().unwrap_or_default().to_string_lossy()
            )
        })
        .or_else(|| name.as_deref().and_then(suggested_name))
        .unwrap_or_else(|| "Untitled.md".into());
    let selected = app
        .dialog()
        .file()
        .set_file_name(name)
        .add_filter("Documents", &["md", "markdown", "mdx", "html", "htm"])
        .blocking_save_file();
    let Some(selected) = selected else {
        return Ok(None);
    };
    let opened = create_selected(
        &state,
        &selected.into_path().map_err(|e| e.to_string())?,
        &text,
    )?;
    sync_watches(&app, &state);
    Ok(Some(opened))
}

// Only a plain file name is suggested; the person still chooses the folder in the dialog.
fn suggested_name(name: &str) -> Option<String> {
    let file = Path::new(name).file_name()?.to_str()?;
    (file == name
        && file.chars().count() <= 120
        && !file.starts_with('.')
        && !file.chars().any(char::is_control)
        && files::supported_document(Path::new(file)))
    .then(|| file.to_string())
}

fn create_selected(state: &Service, selected: &Path, text: &str) -> Result<Opened> {
    let target = files::identity(selected)?;
    if in_staged_plan(&target) {
        return Err("Choose a folder outside the temporary Claude Code plan folder.".into());
    }
    if !files::supported_document(&target) {
        return Err("Use a .md, .markdown, .mdx, .html, or .htm extension".into());
    }
    if target.exists() {
        return Err("Choose a new file name; no existing file was overwritten.".into());
    }
    files::atomic_write(&target, text, true)?;
    let snapshot = files::text_snapshot(text);
    let parent = target.parent().unwrap().to_path_buf();
    let mut inner = state.0.lock().unwrap();
    inner.grants.insert(target.clone());
    inner.roots.insert(parent.clone());
    inner.open.insert(target.clone());
    Ok(Opened {
        staged_plan: false,
        path: target,
        parent,
        snapshot,
    })
}

/// Writes a page that Export as HTML made (src/export-page.ts) where the person chooses in a native Save dialog. The
/// window gives the page and a file name to suggest, never a path. Nothing is granted or opened, and a document open in
/// Sidelit is never the target. False when the person cancels.
#[tauri::command]
pub async fn export_html(
    app: AppHandle,
    state: State<'_, Service>,
    html: String,
    name: Option<String>,
) -> Result<bool> {
    if html.len() as u64 > files::MAX_BYTES {
        return Err(TOO_LARGE_TO_EXPORT.into());
    }
    let suggested = name
        .as_deref()
        .and_then(exported_name)
        .unwrap_or_else(|| "Page.html".into());
    let selected = app
        .dialog()
        .file()
        .set_file_name(suggested)
        .add_filter("Web page", &["html", "htm"])
        .blocking_save_file();
    let Some(selected) = selected else {
        return Ok(false);
    };
    write_export(
        &state,
        &selected.into_path().map_err(|e| e.to_string())?,
        &html,
    )?;
    Ok(true)
}

const TOO_LARGE_TO_EXPORT: &str =
    "This page is too large to export: with its images inside, the file would pass 16 MiB.";

/// How every exported page begins (`exportFile` in src/export-page.ts, held to this by tests/export-page.test.ts): its
/// policy comes before anything else in the file, so even a page the window got wrong could run and load nothing.
pub const EXPORT_PREFIX: &str = "<!DOCTYPE html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'\">\n";

fn is_html(path: &Path) -> bool {
    path.extension()
        .and_then(|s| s.to_str())
        .is_some_and(|s| matches!(s.to_ascii_lowercase().as_str(), "html" | "htm"))
}

// The document's own file name with `.html`; the person still chooses the folder in the dialog.
fn exported_name(name: &str) -> Option<String> {
    let file = Path::new(name).file_name()?.to_str()?;
    let stem = Path::new(file).file_stem()?.to_str()?;
    (file == name
        && stem.chars().count() <= 120
        && !stem.is_empty()
        && !stem.starts_with('.')
        && !stem.chars().any(char::is_control))
    .then(|| format!("{stem}.html"))
}

fn write_export(state: &Service, selected: &Path, html: &str) -> Result<()> {
    if html.len() as u64 > files::MAX_BYTES {
        return Err(TOO_LARGE_TO_EXPORT.into());
    }
    if !html.starts_with(EXPORT_PREFIX) {
        return Err("This page could not be exported safely, so nothing was written.".into());
    }
    if std::fs::symlink_metadata(selected).is_ok_and(|m| !m.is_file()) {
        return Err("Choose a file that is not a link or a folder; nothing was written.".into());
    }
    // Only the folder is resolved. The name is never followed: a link put there after the check above is replaced by
    // the rename, not written through, and files.rs opens the folder refusing a link at every step.
    let name = selected.file_name().ok_or("Missing file name")?;
    let folder = selected.parent().ok_or("Missing parent directory")?;
    if !selected.is_absolute() {
        return Err("Not an absolute path".into());
    }
    let target = files::canonical(folder)?.join(name);
    if !is_html(&target) {
        return Err("Use a .html or .htm extension; nothing was written.".into());
    }
    {
        let inner = state.0.lock().unwrap();
        if inner.open.contains(&target) || inner.grants.contains(&target) {
            return Err(
                "That file is open in Sidelit. Choose another name; nothing was written.".into(),
            );
        }
    }
    // The Save dialog asked before replacing a file already there; a name that was free takes only a free name.
    let exists = std::fs::symlink_metadata(&target).is_ok();
    files::atomic_write(&target, html, !exists)
}

/// Opens the system's print dialog for the window. Print put the page in the one part of the window that prints
/// (style.css); the window names nothing here.
#[tauri::command]
pub fn print_page(window: tauri::WebviewWindow) -> Result<()> {
    window.print().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn image_data(
    app: AppHandle,
    state: State<'_, Service>,
    document: PathBuf,
    reference: String,
) -> Result<Image> {
    let (doc, target, mime) = image_target(&state, &document, &reference)?;
    watch_asset(&app, &state, doc, &target)?;
    image_url(&target, mime)
}

/// A granted local image and its type, by extension; its bytes are checked when read.
fn image_target(
    state: &Service,
    document: &Path,
    reference: &str,
) -> Result<(PathBuf, PathBuf, &'static str)> {
    let (doc, target) = local_asset(state, document, reference)?;
    let mime = image_type(&target)?;
    Ok((doc, target, mime))
}

/// The image types Sidelit draws, by extension. The Sidelit host serves the same list.
pub(crate) fn image_type(path: &Path) -> Result<&'static str> {
    let ext = path
        .extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_lowercase();
    Ok(match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        _ => return Err("Only PNG, JPEG, GIF, WebP and SVG images are allowed".into()),
    })
}

#[derive(Debug, Serialize)]
pub struct Image {
    pub(crate) url: String,
    /// The size to draw an SVG at that gives none of its own; see `svg::check`.
    pub(crate) size: Option<(f64, f64)>,
}

fn image_url(target: &Path, mime: &str) -> Result<Image> {
    image_of(files::read_canonical(target, files::MAX_BYTES)?, mime)
}

/// An image's bytes as the window draws them: a data: URL, and an SVG only once `svg::check` passes it.
pub(crate) fn image_of(bytes: Vec<u8>, mime: &str) -> Result<Image> {
    let size = if mime == "image/svg+xml" {
        svg::check(&bytes)?
    } else {
        None
    };
    Ok(Image {
        url: format!(
            "data:{mime};base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        ),
        size,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewAsset {
    kind: &'static str,
    value: String,
    path: PathBuf,
    mime: Option<&'static str>,
}

/// A `file:` URL's path on this machine. A URL naming another host is refused before anything touches the file
/// system: on Windows it would become a UNC path, and resolving that can reach the network.
pub(crate) fn local_file(target: &url::Url) -> Option<PathBuf> {
    if target.scheme() != "file"
        || target
            .host_str()
            .is_some_and(|host| !host.is_empty() && host != "localhost")
    {
        return None;
    }
    target.to_file_path().ok()
}

fn local_asset(state: &Service, document: &Path, reference: &str) -> Result<(PathBuf, PathBuf)> {
    let doc = state.document(document)?;
    let base = url::Url::from_file_path(&doc).map_err(|_| "Invalid document path")?;
    let target = base.join(reference).map_err(|e| e.to_string())?;
    if target.scheme() != "file" {
        return Err("Only local assets are allowed".into());
    }
    let target = files::canonical(&local_file(&target).ok_or("Invalid asset path")?)?;
    if !target.starts_with(doc.parent().unwrap())
        && !state
            .0
            .lock()
            .unwrap()
            .roots
            .iter()
            .any(|r| target.starts_with(r))
    {
        return Err("Asset is outside the authorized folders".into());
    }
    Ok((doc, target))
}

fn watch_asset(app: &AppHandle, state: &Service, doc: PathBuf, target: &Path) -> Result<()> {
    let parent = target.parent().ok_or("Missing asset parent")?.to_path_buf();
    {
        let mut inner = state.0.lock().unwrap();
        let paths = inner.assets.entry(doc).or_default();
        if paths.len() >= 128 && !paths.contains(&parent) {
            return Err("Asset directory limit reached".into());
        }
        paths.insert(parent);
    }
    sync_watches(app, state);
    Ok(())
}

#[tauri::command]
pub async fn preview_asset(
    app: AppHandle,
    state: State<'_, Service>,
    document: PathBuf,
    reference: String,
) -> Result<PreviewAsset> {
    let (doc, target) = local_asset(&state, &document, &reference)?;
    let (kind, mime) = preview_kind(&target)?;
    watch_asset(&app, &state, doc, &target)?;
    preview_read(target, kind, mime)
}

fn preview_kind(target: &Path) -> Result<(&'static str, &'static str)> {
    let ext = target
        .extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase();
    Ok(match ext.as_str() {
        "css" => ("style", "text/css"),
        "js" | "mjs" => ("script", "text/javascript"),
        "png" => ("data", "image/png"),
        "jpg" | "jpeg" => ("data", "image/jpeg"),
        "gif" => ("data", "image/gif"),
        "webp" => ("data", "image/webp"),
        "svg" => ("data", "image/svg+xml"),
        "woff" => ("data", "font/woff"),
        "woff2" => ("data", "font/woff2"),
        "ttf" => ("data", "font/ttf"),
        _ => {
            return Err(
                "Unsupported preview asset; use a development server for this resource type".into(),
            )
        }
    })
}

fn preview_read(target: PathBuf, kind: &'static str, mime: &'static str) -> Result<PreviewAsset> {
    let bytes = files::read_canonical(&target, files::MAX_BYTES)?;
    let value = if kind == "data" {
        format!(
            "data:{mime};base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        )
    } else {
        String::from_utf8(bytes).map_err(|_| "Preview asset is not UTF-8")?
    };
    Ok(PreviewAsset {
        kind,
        value,
        path: target,
        mime: Some(mime),
    })
}

#[tauri::command]
pub async fn open_link(
    app: AppHandle,
    state: State<'_, Service>,
    document: Option<PathBuf>,
    reference: String,
) -> Result<()> {
    // A clipboard page has no base folder or grant. Only an absolute web or mail link can open.
    let Some(document) = document else {
        return open_web_link(app, reference);
    };
    let doc = state.document(&document)?;
    let base = url::Url::from_file_path(&doc).map_err(|_| "Invalid document path")?;
    let target = base.join(&reference).map_err(|e| e.to_string())?;
    match target.scheme() {
        "https" | "http" | "mailto" => app
            .opener()
            .open_url(target.to_string(), None::<&str>)
            .map_err(|e| e.to_string()),
        "file" => {
            let path = local_file(&target).ok_or("Invalid file link")?;
            let mut request = cli::parse(
                &["--".into(), path.to_string_lossy().into()],
                Path::new("/"),
            )?
            .ok_or("No path")?;
            // An empty anchor distinguishes a link without a fragment from a file chosen in Finder.
            request.anchor = Some(target.fragment().unwrap_or_default().to_string());
            let authorized = state.allowed(&request.path).is_ok();
            if !authorized
                && !app
                    .dialog()
                    .message(format!(
                        "Open {}? This grants access to its folder.",
                        request.path.display()
                    ))
                    .title("Open document link")
                    .buttons(MessageDialogButtons::OkCancel)
                    .blocking_show()
            {
                return Ok(());
            }
            enqueue(
                &app,
                Request {
                    chosen: true,
                    ..request
                },
            );
            Ok(())
        }
        _ => Err("This link scheme is not allowed".into()),
    }
}
/// A web or mail address, as a link in a document on another machine gives it. It needs no document on this Mac:
/// only an absolute http, https, or mailto address is accepted, as `open_link` accepts for a local document.
fn web_address(url: &str) -> Result<url::Url> {
    let target = url::Url::parse(url).map_err(|_| "That link could not be read.")?;
    match target.scheme() {
        "https" | "http" | "mailto" => Ok(target),
        _ => Err("This link scheme is not allowed".into()),
    }
}

#[tauri::command]
pub fn open_web_link(app: AppHandle, url: String) -> Result<()> {
    let target = web_address(&url)?;
    app.opener()
        .open_url(target.to_string(), None::<&str>)
        .map_err(|e| e.to_string())
}

/// What Reveal in Finder may show: a granted file or folder on this Mac, by its canonical path. A document on
/// another machine is refused. Nothing is read. The sentences name no path, so none reaches a message.
fn reveal_target(state: &Service, path: &Path) -> Result<PathBuf> {
    if path.to_string_lossy().starts_with(crate::remote::PREFIX) {
        return Err("That file is on another machine, so the Finder cannot show it.".into());
    }
    let target = state.allowed(path).map_err(|_| {
        if path.is_absolute() && std::fs::symlink_metadata(path).is_err() {
            "That file is no longer there.".to_string()
        } else {
            "Sidelit was not given that file. Open its folder first.".to_string()
        }
    })?;
    if std::fs::symlink_metadata(&target).is_err() {
        return Err("That file is no longer there.".into());
    }
    Ok(target)
}

#[tauri::command]
pub async fn reveal_in_finder(
    app: AppHandle,
    state: State<'_, Service>,
    path: PathBuf,
) -> Result<()> {
    let target = reveal_target(&state, &path)?;
    reveal(&app, &target)
}

#[cfg(all(target_os = "macos", not(feature = "desktop-test")))]
fn reveal(app: &AppHandle, target: &Path) -> Result<()> {
    // NSWorkspace through the opener plugin, called from Rust: the window has no opener permission.
    app.opener()
        .reveal_item_in_dir(target)
        .map_err(|_| "The Finder could not show that file.".into())
}

// A test build does every check and stops there: the Finder would come forward and take focus.
#[cfg(all(target_os = "macos", feature = "desktop-test"))]
fn reveal(_app: &AppHandle, _target: &Path) -> Result<()> {
    Ok(())
}

#[cfg(not(target_os = "macos"))]
fn reveal(_app: &AppHandle, _target: &Path) -> Result<()> {
    Err("Reveal in Finder works only on a Mac.".into())
}

const MAX_LINK_TARGETS: usize = 500;
const MAX_LINKED_TEXT: u64 = 2 * 1024 * 1024;

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LinkTarget {
    reference: String,
    status: &'static str,
    text: Option<String>,
}

// Reports only whether local links resolve, and never on paths outside the grants.
fn link_target(state: &Service, doc: &Path, reference: &str) -> LinkTarget {
    let result = |status, text| LinkTarget {
        reference: reference.to_string(),
        status,
        text,
    };
    let Some(target) = url::Url::from_file_path(doc)
        .ok()
        .and_then(|base| base.join(reference).ok())
        .and_then(|target| local_file(&target))
    else {
        return result("missing", None);
    };
    let parent = doc.parent().unwrap_or(doc);
    let granted = |path: &Path| {
        path.starts_with(parent)
            || state
                .0
                .lock()
                .unwrap()
                .roots
                .iter()
                .any(|r| path.starts_with(r))
    };
    // URL joining already removed `..`; check before touching the disk, then again after
    // resolving symlinks.
    if !granted(&target) {
        return result("outside", None);
    }
    let Ok(target) = files::identity(&target) else {
        return result("missing", None);
    };
    if !granted(&target) {
        return result("outside", None);
    }
    if !target.exists() {
        return result("missing", None);
    }
    if !files::supported_document(&target) || !target.is_file() {
        return result("file", None);
    }
    // Text is only needed to check a heading anchor in the linked document.
    let text = reference
        .contains('#')
        .then(|| files::read_canonical(&target, MAX_LINKED_TEXT).ok())
        .flatten()
        .and_then(|bytes| String::from_utf8(bytes).ok());
    result("document", text)
}

#[tauri::command]
pub async fn link_targets(
    state: State<'_, Service>,
    document: PathBuf,
    references: Vec<String>,
) -> Result<Vec<LinkTarget>> {
    let doc = state.document(&document)?;
    if references.len() > MAX_LINK_TARGETS {
        return Err(format!("Check at most {MAX_LINK_TARGETS} links at once"));
    }
    Ok(references
        .iter()
        .map(|reference| link_target(&state, &doc, reference))
        .collect())
}

#[tauri::command]
pub async fn search_contents(
    state: State<'_, Service>,
    path: PathBuf,
    query: String,
) -> Result<search::ContentMatches> {
    let root = state.allowed(&path)?;
    if !root.is_dir() {
        return Err("Not a directory".into());
    }
    tauri::async_runtime::spawn_blocking(move || search::contents(&root, &query))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn search_documents(
    state: State<'_, Service>,
    path: PathBuf,
    query: String,
) -> Result<search::Matches> {
    let root = state.allowed(&path)?;
    if !root.is_dir() {
        return Err("Not a directory".into());
    }
    tauri::async_runtime::spawn_blocking(move || search::documents(&root, &query))
        .await
        .map_err(|e| e.to_string())?
}

fn recovery_path(app: &AppHandle) -> Result<PathBuf> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("recovery/session.json"))
}

#[tauri::command]
pub async fn recovery_status(app: AppHandle, recovery: State<'_, Recovery>) -> Result<Status> {
    let mut store = recovery.0.lock().unwrap();
    store.load(&recovery_path(&app)?)?;
    store
        .status()
        .ok_or_else(|| "Recovery data was not read".into())
}

/// Whether a recovery file is on disk, readable or not, so a corrupt or unsupported one can still be deleted.
#[tauri::command]
pub async fn recovery_stored(app: AppHandle) -> Result<bool> {
    recovery_path(&app)?.try_exists().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_recovery(
    app: AppHandle,
    state: State<'_, Service>,
    recovery: State<'_, Recovery>,
    enabled: bool,
) -> Result<Status> {
    let mut store = recovery.0.lock().unwrap();
    let status = store.enable(&recovery_path(&app)?, enabled)?;
    if !enabled {
        state.0.lock().unwrap().pending_snapshot = None;
    }
    Ok(status)
}

#[derive(serde::Deserialize)]
pub struct OpenCheckpoint {
    version: u8,
    path: PathBuf,
    hash: String,
    mode: crate::recovery::Mode,
    workspace: Option<PathBuf>,
    active: Option<PathBuf>,
}

impl Service {
    fn remember_open(&self, opened: &Opened, version: Option<u8>, recovery: &Recovery) {
        if version == Some(1)
            && files::markdown(&opened.path)
            && (128 * 1024..=4 * 1024 * 1024).contains(&opened.snapshot.text.len())
        {
            // Opening must never wait for a checkpoint. Hold the choice
            // through registration so Turn off also clears a racing open.
            let Ok(store) = recovery.0.try_lock() else {
                return;
            };
            if !store.accepts_checkpoint() {
                return;
            }
            let candidate = (opened.path.clone(), opened.snapshot.clone());
            let mut inner = self.0.lock().unwrap();
            if inner.open.len() == 1 && inner.open.contains(&opened.path) {
                inner.pending_snapshot = Some(candidate);
            }
        }
    }

    fn consume_open(&self, saved: OpenCheckpoint) -> Result<Option<Session>> {
        if saved.version != 1 {
            return Err("Unknown checkpoint version".into());
        }
        let disk = {
            let mut inner = self.0.lock().unwrap();
            inner.registered(&saved.path)?;
            let Some((path, disk)) = inner.pending_snapshot.as_ref() else {
                return Ok(None);
            };
            if *path != saved.path || disk.hash != saved.hash {
                return Ok(None);
            }
            inner.pending_snapshot.take().unwrap().1
        };
        Ok(Some(Session {
            documents: vec![crate::recovery::Draft {
                path: saved.path,
                text: disk.text.clone(),
                mode: saved.mode,
                disk,
            }],
            workspace: saved.workspace,
            active: saved.active,
            unsent: None,
        }))
    }
}

// A miss has no side effects. Never reopen the path for a checkpoint:
// another program may already have replaced the file.
#[tauri::command]
pub async fn save_open_session(
    app: AppHandle,
    state: State<'_, Service>,
    recovery: State<'_, Recovery>,
    opened: OpenCheckpoint,
) -> Result<bool> {
    let Some(session) = state.consume_open(opened)? else {
        return Ok(false);
    };
    save_session(app, state, recovery, session).await?;
    Ok(true)
}

#[tauri::command]
pub async fn save_session(
    app: AppHandle,
    state: State<'_, Service>,
    recovery: State<'_, Recovery>,
    mut session: Session,
) -> Result<()> {
    // A request that fails its checks must not cost the drafts their checkpoint.
    session.drop_invalid_unsent();
    {
        let mut inner = state.0.lock().unwrap();
        inner.validate_session(&session)?;
        // A full checkpoint (for example after an edit) supersedes the
        // opening copy too. Keep an unrelated concurrent open intact.
        if inner
            .pending_snapshot
            .as_ref()
            .is_some_and(|(path, _)| session.documents.iter().any(|doc| doc.path == *path))
        {
            inner.pending_snapshot = None;
        }
    }
    recovery
        .0
        .lock()
        .unwrap()
        .checkpoint(&recovery_path(&app)?, session)
}

#[tauri::command]
pub async fn restore_session(
    app: AppHandle,
    state: State<'_, Service>,
    recovery: State<'_, Recovery>,
) -> Result<Option<Session>> {
    let session = recovery
        .0
        .lock()
        .unwrap()
        .load(&recovery_path(&app)?)?
        .session
        .clone();
    let Some(mut session) = session else {
        return Ok(None);
    };
    let mut folders: Vec<_> = session
        .documents
        .iter()
        .filter_map(|d| d.path.parent())
        .map(|p| p.display().to_string())
        .collect();
    if let Some(root) = &session.workspace {
        folders.push(root.display().to_string());
    }
    folders.sort();
    folders.dedup();
    if !app.dialog().message(format!("Restore {} tabs and permit access to these folders?\n\n{}\n\nDrafts will not overwrite files. Changed files will show a conflict.", session.documents.len(), folders.join("\n")))
        .title("Restore Sidelit session").buttons(MessageDialogButtons::OkCancel).blocking_show() {
        return Ok(None);
    }
    let workspace_valid = session
        .workspace
        .as_ref()
        .is_some_and(|root| root.is_dir() && files::canonical(root).is_ok_and(|p| p == *root));
    let mut inner = state.0.lock().unwrap();
    for doc in &session.documents {
        inner.grants.insert(doc.path.clone());
        inner.open.insert(doc.path.clone());
        if let Some(parent) = doc.path.parent() {
            inner.roots.insert(parent.into());
        }
    }
    if !workspace_valid {
        session.workspace = None;
    }
    if let Some(root) = &session.workspace {
        inner.roots.insert(root.clone());
    }
    drop(inner);
    sync_watches(&app, &state);
    Ok(Some(session))
}

#[tauri::command]
pub fn quit(app: AppHandle) {
    app.exit(0);
}

#[cfg(test)]
mod tests {
    #[test]
    fn only_the_same_open_revision_can_supply_a_clean_checkpoint_once() {
        let temp = tempfile::tempdir().unwrap();
        let root = files::canonical(temp.path()).unwrap();
        let service = Service::default();
        let path = root.join("report.md");
        let text = "\u{feff}🙂\r\n\0".repeat(25000);
        fs::write(&path, &text).unwrap();
        service.0.lock().unwrap().grants.insert(path.clone());
        let opened = open_granted(&service, &path).unwrap();
        let request = || OpenCheckpoint {
            version: 1,
            path: path.clone(),
            hash: opened.snapshot.hash.clone(),
            mode: crate::recovery::Mode::Rendered,
            workspace: Some(root.clone()),
            active: Some(path.clone()),
        };
        let recovery = Recovery::default();
        let file = root.join("recovery/session.json");
        service.remember_open(&opened, Some(1), &recovery);
        assert!(service.consume_open(request()).unwrap().is_none());
        {
            let mut store = recovery.0.lock().unwrap();
            store.load(&file).unwrap();
            service.remember_open(&opened, Some(1), &recovery);
            assert!(service.consume_open(request()).unwrap().is_none());
            store.enable(&file, false).unwrap();
        }
        service.remember_open(&opened, Some(1), &recovery);
        assert!(service.consume_open(request()).unwrap().is_none());
        recovery.0.lock().unwrap().enable(&file, true).unwrap();
        for version in [None, Some(2)] {
            service.remember_open(&opened, version, &recovery);
            assert!(service.consume_open(request()).unwrap().is_none());
        }
        service.remember_open(&opened, Some(1), &recovery);
        fs::write(&path, "external change").unwrap();
        assert!(service
            .consume_open(OpenCheckpoint {
                version: 2,
                ..request()
            })
            .is_err());
        assert!(service
            .consume_open(OpenCheckpoint {
                hash: files::hash(b"external change"),
                ..request()
            })
            .unwrap()
            .is_none());
        let mut other = request();
        other.path = root.join("other.md");
        assert!(service
            .consume_open(OpenCheckpoint {
                path: other.path.clone(),
                ..request()
            })
            .is_err());
        service.0.lock().unwrap().open.insert(other.path.clone());
        let other_path = other.path.clone();
        assert!(service.consume_open(other).unwrap().is_none());
        service.0.lock().unwrap().close(&other_path);
        let session = service.consume_open(request()).unwrap().unwrap();
        service
            .0
            .lock()
            .unwrap()
            .validate_session(&session)
            .unwrap();
        assert_eq!(session.documents[0].disk, opened.snapshot);
        assert_eq!(session.documents[0].text, text);
        assert_eq!(session.active.as_ref(), Some(&path));
        assert_eq!(session.workspace.as_ref(), Some(&root));
        recovery
            .0
            .lock()
            .unwrap()
            .checkpoint(&file, session)
            .unwrap();
        let mut restart = crate::recovery::Store::default();
        let restored = restart.load(&file).unwrap().session.as_ref().unwrap();
        assert_eq!(restored.documents[0].disk, opened.snapshot);
        assert_eq!(restored.documents[0].text, text);
        assert_eq!(fs::read_to_string(&path).unwrap(), "external change");
        assert!(service.consume_open(request()).unwrap().is_none());
        service.remember_open(&opened, Some(1), &recovery);
        service.0.lock().unwrap().close(&path);
        assert!(service.consume_open(request()).is_err());
        service.0.lock().unwrap().open.insert(path.clone());
        assert!(service.consume_open(request()).unwrap().is_none());
    }

    #[test]
    fn utf8_open_preserves_snapshot_bytes_and_only_changes_negotiated_large_replies() {
        use tauri::ipc::{InvokeResponseBody, IpcResponse};
        let text = format!("\u{feff}{}\r\n\0", "🙂\n".repeat(30000));
        let response = |text: &str, version| {
            let opened = Opened {
                path: "/μ/a\nb.md".into(),
                parent: "/μ".into(),
                staged_plan: true,
                snapshot: files::text_snapshot(text),
            };
            open_response(opened, version).unwrap().body().unwrap()
        };
        for (input, version) in [("short", Some(1)), (&text, None), (&text, Some(2))] {
            let InvokeResponseBody::Json(json) = response(input, version) else {
                panic!("expected original JSON")
            };
            let value: serde_json::Value = serde_json::from_str(&json).unwrap();
            assert_eq!(value["snapshot"]["text"], input);
        }
        let InvokeResponseBody::Raw(bytes) = response(&text, Some(1)) else {
            panic!("expected raw bytes")
        };
        let end = bytes.len() - 4;
        let start = end - u32::from_le_bytes(bytes[end..].try_into().unwrap()) as usize;
        assert_eq!(&bytes[..start], text.as_bytes());
        let meta: serde_json::Value = serde_json::from_slice(&bytes[start..end]).unwrap();
        assert_eq!(meta["version"], 1);
        assert_eq!(meta["length"], text.len());
        assert_eq!(meta["hash"], files::hash(text.as_bytes()));
        assert_eq!(meta["path"], "/μ/a\nb.md");
        assert_eq!(meta["parent"], "/μ");
        assert_eq!(meta["stagedPlan"], true);
    }

    #[test]
    fn a_file_url_naming_another_host_is_refused_before_the_file_system() {
        let base = url::Url::parse("file:///home/a/doc.md").unwrap();
        for reference in [
            "//attacker.invalid/share/a.png",
            "file://attacker.invalid/share/a.png",
            "\\\\attacker.invalid\\share\\a.png",
        ] {
            let target = base.join(reference).unwrap();
            assert_eq!(super::local_file(&target), None, "{reference}");
        }
        assert_eq!(
            super::local_file(&base.join("a.png").unwrap()),
            Some(PathBuf::from("/home/a/a.png"))
        );
        assert_eq!(
            super::local_file(&url::Url::parse("file://localhost/home/a/a.png").unwrap()),
            Some(PathBuf::from("/home/a/a.png"))
        );
    }

    use super::*;
    use std::fs;
    #[test]
    fn pdf_reads_require_an_exact_grant_and_leave_editor_state_untouched() {
        let temp = tempfile::tempdir().unwrap();
        let folder = files::canonical(temp.path()).unwrap();
        let service = Service::default();
        let path = folder.join("paper.PDF");
        let content = b"%PDF-1.7\n%\xff\x00";
        fs::write(&path, content).unwrap();
        assert!(!pdf_bytes(&service, &path).unwrap_err().contains("paper"));
        assert!(service
            .annotation_id(Path::new("remote://host/paper.pdf"))
            .is_err());
        service.0.lock().unwrap().roots.insert(folder.clone());
        assert!(service.annotation_id(&path).is_err());
        service.0.lock().unwrap().roots.clear();
        service.0.lock().unwrap().grants.insert(path.clone());
        assert_eq!(
            service.annotation_id(&path).unwrap(),
            files::hash(path.as_os_str().as_encoded_bytes())
        );
        assert_eq!(pdf_bytes(&service, &path).unwrap(), content);
        assert!(service.document(&path).is_err());
        assert!(!service.covers(&folder));
        let other = folder.join("other.md");
        fs::write(&other, content).unwrap();
        service.0.lock().unwrap().grants.insert(other.clone());
        assert!(pdf_bytes(&service, &other).is_err());
        fs::write(&path, "plain text").unwrap();
        assert!(pdf_bytes(&service, &path).is_err());
        let file = fs::File::create(&path).unwrap();
        file.set_len(64 * 1024 * 1024 + 1).unwrap();
        assert!(pdf_bytes(&service, &path).is_err());
        #[cfg(unix)]
        {
            fs::remove_file(&path).unwrap();
            std::os::unix::fs::symlink(&other, &path).unwrap();
            assert!(service.annotation_id(&path).is_err());
            assert!(pdf_bytes(&service, &path).is_err());
        }
    }

    #[test]
    fn annotation_identity_requires_the_current_open_canonical_markdown_path() {
        let temp = tempfile::tempdir().unwrap();
        let folder = files::canonical(temp.path()).unwrap();
        let service = Service::default();
        let path = folder.join("private.md");
        fs::write(&path, "# Original").unwrap();
        assert!(!service
            .annotation_id(&path)
            .unwrap_err()
            .contains("private.md"));
        assert!(service
            .annotation_id(Path::new("remote://host/private.md"))
            .is_err());
        service.0.lock().unwrap().grants.insert(path.clone());
        assert!(service.annotation_id(&path).is_err());
        register_document(&service, path.clone()).unwrap();
        let id = service.annotation_id(&path).unwrap();
        assert_eq!(id, files::hash(path.as_os_str().as_encoded_bytes()));
        fs::write(&path, "New text").unwrap();
        assert_eq!(service.annotation_id(&path).unwrap(), id);
        service.0.lock().unwrap().open.remove(&path);
        assert!(service.annotation_id(&path).is_err());
        register_document(&service, path.clone()).unwrap();
        let staged = folder.join("sidelit/plans/plan-sidelit-1/staged.md");
        fs::create_dir_all(staged.parent().unwrap()).unwrap();
        fs::write(&staged, "# Staged").unwrap();
        register_document(&service, staged.clone()).unwrap();
        assert!(service.annotation_id(&staged).is_err());
        let other = folder.join("page.html");
        fs::write(&other, "Other text").unwrap();
        register_document(&service, other.clone()).unwrap();
        assert!(service.annotation_id(&other).is_err());
        fs::remove_file(&path).unwrap();
        std::os::unix::fs::symlink(&other, &path).unwrap();
        assert!(service.annotation_id(&path).is_err());
    }

    #[test]
    fn export_suggests_the_documents_name_and_writes_only_a_new_or_closed_html_file() {
        assert_eq!(exported_name("Report.md").as_deref(), Some("Report.html"));
        assert_eq!(exported_name("plan.markdown").as_deref(), Some("plan.html"));
        for bad in [
            "../Report.md",
            "/abs/Report.md",
            ".hidden.md",
            "a\u{7}.md",
            "",
        ] {
            assert_eq!(exported_name(bad), None, "{bad:?}");
        }
        let page_of = |text: &str| format!("{EXPORT_PREFIX}{text}");
        let (one, two, x) = (
            page_of("<p>one</p>"),
            page_of("<p>two</p>"),
            page_of("<p>x</p>"),
        );
        let dir = tempfile::tempdir().unwrap();
        let root = files::canonical(dir.path()).unwrap();
        let service = Service::default();
        let page = root.join("page.html");
        write_export(&service, &page, &one).unwrap();
        assert_eq!(fs::read_to_string(&page).unwrap(), one);
        // Writing a page grants nothing.
        assert!(service.allowed(&page).is_err());
        // The dialog asked before replacing it.
        write_export(&service, &page, &two).unwrap();
        assert_eq!(fs::read_to_string(&page).unwrap(), two);
        assert!(write_export(&service, &root.join("page.md"), &x).is_err());
        assert!(!root.join("page.md").exists());
        assert!(write_export(&service, &root.join("absent/page.html"), &x).is_err());
        // A document open in Sidelit is never replaced, even when it is HTML.
        let open = root.join("open.html");
        create_selected(&service, &open, "<h1>Open</h1>").unwrap();
        assert!(write_export(&service, &open, &x).is_err());
        assert_eq!(fs::read_to_string(&open).unwrap(), "<h1>Open</h1>");
        // Nor what a link points to, nor a folder.
        let elsewhere = root.join("elsewhere.html");
        fs::write(&elsewhere, "kept").unwrap();
        std::os::unix::fs::symlink(&elsewhere, root.join("link.html")).unwrap();
        assert!(write_export(&service, &root.join("link.html"), &x).is_err());
        assert_eq!(fs::read_to_string(&elsewhere).unwrap(), "kept");
        fs::create_dir(root.join("folder.html")).unwrap();
        assert!(write_export(&service, &root.join("folder.html"), &x).is_err());
        // Only a page that begins with the export's policy is written.
        assert!(write_export(&service, &root.join("bare.html"), "<p>x</p>").is_err());
        assert!(write_export(
            &service,
            &root.join("bare.html"),
            &format!("<script>x</script>{x}")
        )
        .is_err());
        assert!(!root.join("bare.html").exists());
        // A link put at the chosen name is replaced, never written through.
        let target = root.join("target.html");
        fs::write(&target, "kept").unwrap();
        let swapped = root.join("swapped.html");
        std::os::unix::fs::symlink(&target, &swapped).unwrap();
        let folder_target = files::canonical(&root).unwrap().join("swapped.html");
        files::atomic_write(&folder_target, &x, false).unwrap_err();
        assert_eq!(fs::read_to_string(&target).unwrap(), "kept");
        // A name that was free when checked takes only a free name.
        let late = root.join("late.html");
        files::atomic_write(&late, &x, true).unwrap();
        assert!(files::atomic_write(&late, &two, true).is_err());
        assert_eq!(fs::read_to_string(&late).unwrap(), x);
        let large = "x".repeat(files::MAX_BYTES as usize + 1);
        assert!(write_export(&service, &root.join("large.html"), &large).is_err());
        assert!(!root.join("large.html").exists());
    }
    #[test]
    fn new_and_save_as_grant_only_native_selected_new_paths() {
        let dir = tempfile::tempdir().unwrap();
        let root = files::canonical(dir.path()).unwrap();
        let target = root.join("new.md");
        let service = Service::default();
        assert!(service.allowed(&target).is_err());
        let opened = create_selected(&service, &target, "draft").unwrap();
        assert_eq!(opened.snapshot, files::text_snapshot("draft"));
        assert!(service.document(&target).is_ok());
        assert!(create_selected(&service, &target, "overwrite").is_err());
        assert_eq!(files::snapshot(&target).unwrap().text, "draft");
        assert!(create_selected(&service, &root.join("bad.txt"), "draft").is_err());
        assert!(create_selected(&service, &root.join("absent/new.md"), "draft").is_err());
        assert_eq!(
            create_selected(&service, &root.join("empty.md"), "")
                .unwrap()
                .snapshot
                .text,
            ""
        );
    }

    #[test]
    fn suggested_names_are_plain_document_file_names() {
        assert_eq!(suggested_name("Notes.md").as_deref(), Some("Notes.md"));
        assert_eq!(
            suggested_name("Meeting notes.md").as_deref(),
            Some("Meeting notes.md")
        );
        for bad in [
            "../x.md",
            "/tmp/x.md",
            "a/b.md",
            ".hidden.md",
            "x.txt",
            "",
            "a\nb.md",
        ] {
            assert!(suggested_name(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn reveal_shows_only_granted_files_on_this_mac() {
        let dir = tempfile::tempdir().unwrap();
        let root = files::canonical(dir.path()).unwrap();
        let folder = root.join("granted");
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(folder.join("a.md"), "# A").unwrap();
        std::fs::write(root.join("outside.md"), "# B").unwrap();
        let service = Service::default();
        let refused = reveal_target(&service, &folder.join("a.md")).unwrap_err();
        assert!(refused.contains("not given"), "{refused}");
        assert!(!refused.contains(root.to_str().unwrap()));
        service.0.lock().unwrap().roots.insert(folder.clone());
        assert_eq!(
            reveal_target(&service, &folder.join("a.md")).unwrap(),
            folder.join("a.md")
        );
        assert_eq!(reveal_target(&service, &folder).unwrap(), folder);
        // Granting a folder does not grant its parent or a sibling, nor `..` out of it.
        for outside in [
            root.join("outside.md"),
            folder.join("../outside.md"),
            root.clone(),
        ] {
            assert!(reveal_target(&service, &outside).is_err(), "{outside:?}");
        }
        let gone = reveal_target(&service, &folder.join("gone.md")).unwrap_err();
        assert!(gone.contains("no longer there"), "{gone}");
        for remote in [
            "remote://arthur/x.md",
            "remote://arthur/home/me/a.md",
            "notes.md",
        ] {
            let error = reveal_target(&service, Path::new(remote)).unwrap_err();
            assert!(!error.contains("arthur"), "{error}");
        }
        assert!(reveal_target(&service, Path::new("remote://arthur/x.md"))
            .unwrap_err()
            .contains("another machine"));
    }

    #[cfg(unix)]
    #[test]
    fn reveal_refuses_a_link_that_leads_out_of_the_grant() {
        let dir = tempfile::tempdir().unwrap();
        let root = files::canonical(dir.path()).unwrap();
        let folder = root.join("granted");
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(root.join("secret.md"), "x").unwrap();
        std::os::unix::fs::symlink(root.join("secret.md"), folder.join("link.md")).unwrap();
        let service = Service::default();
        service.0.lock().unwrap().roots.insert(folder.clone());
        assert!(reveal_target(&service, &folder.join("link.md")).is_err());
    }

    #[test]
    fn web_links_take_only_web_and_mail_addresses() {
        assert!(web_address("https://example.com/a?b#c").is_ok());
        assert!(web_address("mailto:me@example.com").is_ok());
        for refused in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "remote://arthur/x.md",
            "notes.md",
            "/etc/passwd",
            "",
        ] {
            assert!(web_address(refused).is_err(), "{refused}");
        }
    }

    #[test]
    fn link_targets_resolve_only_inside_grants() {
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        let root = files::canonical(a.path()).unwrap();
        let outside = files::canonical(b.path()).unwrap();
        fs::create_dir(root.join("docs")).unwrap();
        fs::write(root.join("docs/guide.md"), "# Setup\n").unwrap();
        fs::write(root.join("image.png"), "png").unwrap();
        fs::write(outside.join("secret.md"), "# Secret\n").unwrap();
        let service = Service::default();
        let doc = root.join("index.md");
        create_selected(&service, &doc, "draft").unwrap();
        let status = |reference: &str| link_target(&service, &doc, reference);
        assert_eq!(status("docs/guide.md").status, "document");
        assert_eq!(status("docs/guide.md").text, None);
        assert_eq!(
            status("docs/guide.md#setup").text.as_deref(),
            Some("# Setup\n")
        );
        assert_eq!(status("docs/My%20Guide.md").status, "missing");
        assert_eq!(status("image.png").status, "file");
        assert_eq!(status("docs").status, "file");
        let secret = url::Url::from_file_path(outside.join("secret.md")).unwrap();
        assert_eq!(status(secret.as_str()).status, "outside");
        assert_eq!(status("../../../../../../no/such.md").status, "outside");
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&outside, root.join("escape")).unwrap();
            assert_eq!(status("escape/secret.md").status, "outside");
        }
    }

    #[test]
    fn missing_parent_does_not_revoke_draft_recovery() {
        let dir = tempfile::tempdir().unwrap();
        let parent = files::canonical(dir.path()).unwrap().join("removed");
        fs::create_dir(&parent).unwrap();
        let path = parent.join("draft.md");
        fs::write(&path, "baseline").unwrap();
        let service = Service::default();
        {
            let mut inner = service.0.lock().unwrap();
            inner.open.insert(path.clone());
            inner.grants.insert(path.clone());
        }
        fs::remove_dir_all(&parent).unwrap();
        assert!(service.document(&path).is_err());
        let inner = service.0.lock().unwrap();
        assert!(inner.registered(&path).is_ok());
        assert!(inner.registered(&parent.join("other.md")).is_err());
        let session = Session {
            documents: vec![],
            workspace: Some("/ungranted".into()),
            active: None,
            unsent: None,
        };
        assert!(inner.validate_session(&session).is_err());
    }

    #[test]
    fn remote_identities_never_reach_local_commands() {
        let dir = tempfile::tempdir().unwrap();
        let root = files::canonical(dir.path()).unwrap();
        // Even a folder on disk named like one, inside a granted root, is not reached.
        fs::create_dir_all(root.join("remote:/arthur/home")).unwrap();
        fs::write(root.join("remote:/arthur/home/a.md"), "local").unwrap();
        let service = Service::default();
        let id = "remote://arthur/home/a.md";
        {
            let mut inner = service.0.lock().unwrap();
            inner.roots.insert(root.clone());
            inner.open.insert(PathBuf::from(id));
            inner.grants.insert(PathBuf::from(id));
        }
        // Relative paths resolve against the working folder, which could be that root; they are
        // refused before any resolving.
        assert!(service.allowed(Path::new(id)).is_err());
        assert!(service.document(Path::new(id)).is_err());
        assert!(service
            .allowed(Path::new("remote:/arthur/home/a.md"))
            .is_err());
        assert!(files::identity(Path::new(id)).is_err());
        assert!(service
            .allowed(&root.join("remote:/arthur/home/a.md"))
            .is_ok());
    }

    #[test]
    fn remote_requests_queue_in_bounded_number_without_a_local_grant() {
        let mut inner = Inner::default();
        let request = |machine: Option<&str>| Request {
            path: PathBuf::from("remote://arthur/home/a.md"),
            directory: false,
            chosen: false,
            source: false,
            stops: vec![],
            append: false,
            anchor: None,
            machine: machine.map(str::to_string),
            review: None,
        };
        assert!(!inner.queue_remote(request(None)));
        for _ in 0..MAX_REMOTE_QUEUED {
            assert!(inner.queue_remote(request(Some("arthur"))));
        }
        assert!(!inner.queue_remote(request(Some("arthur"))));
        assert!(inner.grants.is_empty() && inner.roots.is_empty());
        inner.requests.clear();
        assert!(inner.queue_remote(request(Some("arthur"))));
        let queued = serde_json::to_value(&inner.requests[0]).unwrap();
        assert_eq!(queued["machine"], "arthur");
        assert_eq!(queued["path"], "remote://arthur/home/a.md");
    }

    #[test]
    fn scopes_reject_ungranted_paths_and_symlink_escapes() {
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        let service = Service::default();
        service
            .0
            .lock()
            .unwrap()
            .roots
            .insert(files::canonical(a.path()).unwrap());
        assert!(service.allowed(&a.path().join("new.md")).is_ok());
        assert!(service.allowed(&b.path().join("no.md")).is_err());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(b.path(), a.path().join("escape")).unwrap();
            assert!(service.allowed(&a.path().join("escape/no.md")).is_err());
        }
    }

    #[test]
    fn a_staged_plan_cannot_be_saved_in_the_folder_the_hook_deletes() {
        let temp = tempfile::tempdir().unwrap();
        let root = files::canonical(temp.path()).unwrap();
        let folder = root.join("Library/Caches/Sidelit/plans/plan-sidelit-abcdef");
        fs::create_dir_all(&folder).unwrap();
        assert!(in_staged_plan(
            &root.join(".cache/sidelit/plans/plan-sidelit-123456/plan.md")
        ));
        // A person's own folders are never taken for the hook's.
        assert!(!in_staged_plan(
            &root.join("docs/plans/plan-sidelit-june/trip.md")
        ));
        assert!(!in_staged_plan(
            &root.join(".cache/sidelit/plans/plan-abcdef/plan.md")
        ));
        assert!(!in_staged_plan(
            &root.join("work/plan-sidelit-launch/plan.md")
        ));
        let path = folder.join("named.md");
        fs::write(&path, "Plan").unwrap();
        let service = Service::default();
        service.0.lock().unwrap().roots.insert(root.clone());
        let opened = open_granted(&service, &path).unwrap();
        assert!(save_granted(&service, &path, &opened.snapshot.hash, "changed").is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "Plan");
        assert_eq!(serde_json::to_value(opened).unwrap()["stagedPlan"], true);
        assert!(create_selected(&service, &folder.join("copy.md"), "Plan").is_err());
        let copy = create_selected(&service, &root.join("copy.md"), "Plan").unwrap();
        fs::remove_dir_all(folder).unwrap();
        assert_eq!(fs::read_to_string(copy.path).unwrap(), "Plan");
    }

    #[test]
    fn text_files_open_read_only_when_granted_utf8_and_small_enough() {
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        let root = files::canonical(a.path()).unwrap();
        let outside = files::canonical(b.path()).unwrap();
        fs::write(root.join("main.rs"), "fn main() {}\n").unwrap();
        fs::write(root.join("notes.md"), "# Notes\n").unwrap();
        fs::write(root.join("image.png"), [0x89, b'P', b'N', b'G', 0xff, 0xfe]).unwrap();
        fs::File::create(root.join("huge.log"))
            .unwrap()
            .set_len(files::MAX_BYTES + 1)
            .unwrap();
        fs::write(outside.join("secret.rs"), "fn secret() {}\n").unwrap();
        let service = Service::default();
        service.0.lock().unwrap().roots.insert(root.clone());

        let opened = open_granted(&service, &root.join("main.rs")).unwrap();
        assert_eq!(opened.snapshot.text, "fn main() {}\n");
        assert!(service.document(&root.join("main.rs")).is_ok());
        let refused = open_granted(&service, &root.join("image.png")).unwrap_err();
        assert!(refused.contains("UTF-8"), "{refused}");
        let refused = open_granted(&service, &root.join("huge.log")).unwrap_err();
        assert!(refused.contains("larger than 16 MiB"), "{refused}");
        assert!(open_granted(&service, &root).is_err());
        assert!(open_granted(&service, &outside.join("secret.rs")).is_err());

        // Open, granted, and its hash known: still never written.
        let expected = opened.snapshot.hash.clone();
        let refused =
            save_granted(&service, &root.join("main.rs"), &expected, "changed").unwrap_err();
        assert!(refused.contains("read only"), "{refused}");
        assert_eq!(
            fs::read_to_string(root.join("main.rs")).unwrap(),
            "fn main() {}\n"
        );
        let notes = open_granted(&service, &root.join("notes.md")).unwrap();
        assert!(save_granted(
            &service,
            &root.join("notes.md"),
            &notes.snapshot.hash,
            "# Saved\n"
        )
        .is_ok());
        assert_eq!(
            fs::read_to_string(root.join("notes.md")).unwrap(),
            "# Saved\n"
        );
        // A request captures open documents; a code file is not one.
        assert_eq!(service.open_documents(), vec![root.join("notes.md")]);
    }

    #[test]
    fn preview_assets_require_open_document_and_canonical_folder_grants() {
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        let root = files::canonical(a.path()).unwrap();
        let outside = files::canonical(b.path()).unwrap();
        fs::write(outside.join("secret.css"), "private").unwrap();
        fs::create_dir(root.join("css")).unwrap();
        fs::write(root.join("css/local.css"), "h1{}").unwrap();
        let service = Service::default();
        let doc = root.join("page.html");
        create_selected(&service, &doc, "<h1>Preview</h1>").unwrap();
        assert_eq!(
            local_asset(&service, &doc, "./css/local.css").unwrap().1,
            root.join("css/local.css")
        );
        assert!(local_asset(&service, &doc, "https://example.com/a.css").is_err());
        assert!(local_asset(
            &service,
            &doc,
            url::Url::from_file_path(outside.join("secret.css"))
                .unwrap()
                .as_str()
        )
        .is_err());
        assert!(local_asset(&service, &root.join("unopened.html"), "css/local.css").is_err());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&outside, root.join("escape")).unwrap();
            assert!(local_asset(&service, &doc, "escape/secret.css").is_err());
        }
    }

    #[test]
    fn svg_images_load_under_image_grants_only_as_svg_documents() {
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        let root = files::canonical(a.path()).unwrap();
        let outside = files::canonical(b.path()).unwrap();
        let svg = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><script>alert(1)</script></svg>"#;
        fs::create_dir(root.join("assets")).unwrap();
        fs::write(root.join("assets/diagram.svg"), svg).unwrap();
        fs::write(root.join("assets/upper.SVG"), svg).unwrap();
        fs::write(outside.join("secret.svg"), svg).unwrap();
        fs::write(root.join("assets/png.svg"), b"\x89PNG\r\n\x1a\n").unwrap();
        fs::write(root.join("assets/page.svg"), "<html><body>x</body></html>").unwrap();
        fs::write(
            root.join("assets/entities.svg"),
            r#"<!DOCTYPE svg [<!ENTITY a "aa">]><svg xmlns="http://www.w3.org/2000/svg">&a;</svg>"#,
        )
        .unwrap();
        fs::write(root.join("assets/drawing.svgz"), svg).unwrap();
        let large = fs::File::create(root.join("assets/large.svg")).unwrap();
        large.set_len(files::MAX_BYTES + 1).unwrap();
        let service = Service::default();
        let doc = root.join("index.md");
        create_selected(&service, &doc, "draft").unwrap();
        let load = |reference: &str| {
            image_target(&service, &doc, reference)
                .and_then(|(_, target, mime)| image_url(&target, mime))
        };

        let image = load("assets/diagram.svg").unwrap();
        assert_eq!(image.size, Some((4.0, 4.0)));
        // The bytes are passed through unchanged; an image context is what keeps the script from running.
        assert_eq!(
            image.url,
            format!(
                "data:image/svg+xml;base64,{}",
                base64::engine::general_purpose::STANDARD.encode(svg)
            )
        );
        assert!(load("assets/upper.SVG")
            .unwrap()
            .url
            .starts_with("data:image/svg+xml;base64,"));
        let secret = url::Url::from_file_path(outside.join("secret.svg")).unwrap();
        assert!(load(secret.as_str()).is_err());
        assert!(load("https://attacker.invalid/badge.svg").is_err());
        assert!(load("//attacker.invalid/share/badge.svg").is_err());
        for refused in [
            "assets/png.svg",
            "assets/page.svg",
            "assets/entities.svg",
            "assets/drawing.svgz",
            "assets/large.svg",
            "assets/missing.svg",
        ] {
            assert!(load(refused).is_err(), "{refused}");
        }
        assert_eq!(
            load("assets/large.svg").unwrap_err(),
            "Not a regular file, or larger than 16 MiB"
        );
        // A document whose path was never opened grants nothing.
        assert!(image_target(&service, &root.join("unopened.md"), "assets/diagram.svg").is_err());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&outside, root.join("escape")).unwrap();
            assert!(load("escape/secret.svg").is_err());
            std::os::unix::fs::symlink(outside.join("secret.svg"), root.join("link.svg")).unwrap();
            assert!(load("link.svg").is_err());
        }
    }

    // A granted folder holding `sub/` with a document, an image, and a stylesheet, and a folder
    // outside the grant holding files of the same names. Between each check and its read, `sub`
    // is renamed away and a link to the outside folder put in its place.
    #[test]
    fn reads_after_a_check_do_not_follow_a_folder_swapped_for_a_link() {
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        let root = files::canonical(a.path()).unwrap();
        let outside = files::canonical(b.path()).unwrap();
        let svg = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"/>"#;
        let secret = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"/>"#;
        let swap = || {
            fs::rename(root.join("sub"), root.join("old")).unwrap();
            std::os::unix::fs::symlink(&outside, root.join("sub")).unwrap();
        };
        let restore = || {
            fs::remove_file(root.join("sub")).unwrap();
            fs::rename(root.join("old"), root.join("sub")).unwrap();
        };
        fs::create_dir(root.join("sub")).unwrap();
        for (name, mine, theirs) in [
            ("a.md", "mine", "secret"),
            ("i.svg", svg, secret),
            ("s.css", "h1{}", "private"),
        ] {
            fs::write(root.join("sub").join(name), mine).unwrap();
            fs::write(outside.join(name), theirs).unwrap();
        }
        let service = Service::default();
        let index = root.join("index.html");
        create_selected(&service, &index, "<h1>Page</h1>").unwrap();
        let doc = root.join("sub/a.md");
        {
            let mut inner = service.0.lock().unwrap();
            inner.grants.insert(doc.clone());
            inner.open.insert(doc.clone());
        }

        // A document: Read, then Save.
        let checked = service.document(&doc).unwrap();
        let before = files::snapshot(&checked).unwrap();
        swap();
        assert_eq!(fs::read_to_string(&checked).unwrap(), "secret");
        assert!(files::snapshot(&checked).is_err());
        assert!(matches!(
            files::save(&checked, &before.hash, "draft").unwrap(),
            SaveResult::Conflict { snapshot: None, .. }
        ));
        restore();

        // An image.
        let (_, target, mime) = image_target(&service, &index, "sub/i.svg").unwrap();
        assert_eq!(image_url(&target, mime).unwrap().size, Some((4.0, 4.0)));
        swap();
        assert!(image_url(&target, mime).is_err());
        restore();

        // A preview's stylesheet and image.
        for reference in ["sub/s.css", "sub/i.svg"] {
            let (_, target) = local_asset(&service, &index, reference).unwrap();
            let (kind, mime) = preview_kind(&target).unwrap();
            assert!(preview_read(target.clone(), kind, mime).is_ok());
            swap();
            assert!(preview_read(target, kind, mime).is_err(), "{reference}");
            restore();
        }
        assert_eq!(
            preview_read(root.join("sub/s.css"), "style", "text/css")
                .unwrap()
                .value,
            "h1{}"
        );
        assert_eq!(fs::read_to_string(outside.join("a.md")).unwrap(), "secret");
        assert_eq!(fs::read_dir(&outside).unwrap().count(), 3);
    }
}
