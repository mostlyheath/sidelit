use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    env, fs,
    io::Write,
    path::{Path, PathBuf},
    process::Command,
};

type Result<T> = std::result::Result<T, String>;
const PI: &[(&str, &str)] = &[
    (
        "index.ts",
        include_str!("../../extensions/pi-sidelit/index.ts"),
    ),
    (
        "protocol.ts",
        include_str!("../../extensions/pi-sidelit/protocol.ts"),
    ),
    (
        "README.md",
        include_str!("../../extensions/pi-sidelit/README.md"),
    ),
];
const SKILL: &[(&str, &str)] = &[("SKILL.md", include_str!("../../skills/sidelit/SKILL.md"))];
fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
pub(crate) fn home() -> Result<PathBuf> {
    env::var_os("HOME")
        .map(PathBuf::from)
        .ok_or("HOME is unavailable".into())
}
fn base(home: &Path) -> PathBuf {
    if cfg!(target_os = "macos") {
        home.join("Library/Application Support/Sidelit")
    } else {
        home.join(".local/share/sidelit")
    }
}
/// How Pi's agent folder was decided, in this order: `--agent-dir` for one run, `PI_CODING_AGENT_DIR`, the folder
/// setup remembers, then `~/.pi/agent`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Origin {
    Given,
    Environment,
    Remembered,
    Default,
}
impl Origin {
    fn words(self) -> &'static str {
        match self {
            Origin::Given => "named for this run",
            Origin::Environment => "from PI_CODING_AGENT_DIR",
            Origin::Remembered => "remembered",
            Origin::Default => "the default",
        }
    }
}
/// What `--agent-dir` said: a folder, or `default`, which sets the remembered folder aside.
pub enum Choice {
    Folder(PathBuf),
    Default,
}
pub struct AgentFolder {
    pub path: PathBuf,
    pub from: Origin,
    /// A remembered folder that is no longer there, so it was passed over.
    pub missing: Option<PathBuf>,
}
// The one remembered path is plain text; anything longer is not ours.
const REMEMBERED_LIMIT: u64 = 4096;
fn remembered_file(home: &Path) -> PathBuf {
    base(home).join("integrations/pi-agent-folder")
}
/// The machines the person added over SSH (`remote/ssh.rs`), beside the other things setup remembers.
pub(crate) fn ssh_file(home: &Path) -> PathBuf {
    base(home).join("integrations/ssh-machines")
}
pub(crate) fn rex_preference_file(home: &Path) -> PathBuf {
    base(home).join("integrations/rex.json")
}
fn rex_file(home: &Path) -> PathBuf {
    base(home).join("integrations/rex-folder")
}
fn remembered_in(file: &Path) -> Option<PathBuf> {
    let bytes = crate::files::read_bytes(file, REMEMBERED_LIMIT).ok()?;
    let path = PathBuf::from(String::from_utf8(bytes).ok()?);
    path.is_absolute().then_some(path)
}
fn remembered(home: &Path) -> Option<PathBuf> {
    remembered_in(&remembered_file(home))
}
/// The folder Rex keeps its `rex` command in, as a `sidelit` run in a Rex terminal last saw it.
/// It names a program the app runs, so it is read only from this person's own plain file in
/// their own private folder.
pub fn rex_folder(home: &Path) -> Option<PathBuf> {
    let file = rex_file(home);
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let me = unsafe { libc::geteuid() };
        let folder = fs::symlink_metadata(file.parent()?).ok()?;
        let own = fs::symlink_metadata(&file).ok()?;
        if !folder.is_dir() || folder.uid() != me || folder.mode() & 0o077 != 0 {
            return None;
        }
        if !own.is_file() || own.uid() != me || own.mode() & 0o022 != 0 {
            return None;
        }
    }
    remembered_in(&file)
}
/// Remembers that folder, or forgets it with `None`. The file is private and holds only the path.
pub fn remember_rex(home: &Path, folder: Option<&Path>) -> Result<()> {
    remember_in(&rex_file(home), folder)
}
fn agent_folder_in(
    home: &Path,
    choice: Option<&Choice>,
    environment: Option<std::ffi::OsString>,
) -> AgentFolder {
    let folder = |path, from, missing| AgentFolder {
        path,
        from,
        missing,
    };
    if let Some(Choice::Folder(path)) = choice {
        return folder(path.clone(), Origin::Given, None);
    }
    if let Some(path) = environment.filter(|p| !p.is_empty()) {
        return folder(PathBuf::from(path), Origin::Environment, None);
    }
    let mut missing = None;
    if choice.is_none() {
        if let Some(path) = remembered(home) {
            if fs::metadata(&path).is_ok_and(|m| m.is_dir()) {
                return folder(path, Origin::Remembered, None);
            }
            missing = Some(path);
        }
    }
    folder(home.join(".pi/agent"), Origin::Default, missing)
}
/// Pi's agent folder, decided the same way for setup, doctor, the Set Up Agents dialog, and Copy Diagnostics.
pub fn agent_folder(home: &Path, choice: Option<&Choice>) -> AgentFolder {
    // Tests never reach the Pi agent folder of the shell that runs them.
    let configured = if cfg!(test) {
        None
    } else {
        env::var_os("PI_CODING_AGENT_DIR")
    };
    agent_folder_in(home, choice, configured)
}
/// Remembers Pi's agent folder for later runs, or forgets it with `None`. The file is private and holds only the path.
pub fn remember(home: &Path, folder: Option<&Path>) -> Result<()> {
    remember_in(&remembered_file(home), folder)
}
fn remember_in(file: &Path, folder: Option<&Path>) -> Result<()> {
    let directory = file.parent().ok_or("Invalid folder")?;
    // Only a plain file of ours, in the private folder, is replaced or removed; anything else there is left alone.
    let ours = || match fs::symlink_metadata(file) {
        Ok(m) if !m.is_file() => Err(format!(
            "Something other than Sidelit's own file is at {}",
            file.display()
        )),
        _ => Ok(()),
    };
    let Some(folder) = folder else {
        if !fs::symlink_metadata(directory).is_ok_and(|m| m.is_dir()) {
            return Ok(());
        }
        private_directory(directory)?;
        ours()?;
        return match fs::remove_file(file) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        };
    };
    let text = folder
        .to_str()
        .filter(|t| folder.is_absolute() && (t.len() as u64) < REMEMBERED_LIMIT)
        .ok_or("Sidelit can remember only a full folder path in plain text")?;
    private_directory(directory)?;
    ours()?;
    // A named temporary file is readable only by its owner, and the rename replaces the old one whole.
    let mut temp = tempfile::NamedTempFile::new_in(directory).map_err(|e| e.to_string())?;
    temp.write_all(text.as_bytes())
        .and_then(|_| temp.as_file().sync_all())
        .map_err(|e| e.to_string())?;
    temp.persist(file).map_err(|e| e.to_string())?;
    Ok(())
}
/// A path as the person reads it, with their home folder as `~`.
pub fn shown(home: &Path, path: &Path) -> String {
    match path.strip_prefix(home) {
        Ok(rest) if !rest.as_os_str().is_empty() => format!("~/{}", rest.display()),
        _ => path.display().to_string(),
    }
}
/// Claude Code reads `~/.claude/skills` and not `~/.agents/skills`, so it gets its own link, only
/// where `~/.claude` already exists. The host's setup has the same rule.
fn claude_skill(home: &Path) -> Option<PathBuf> {
    fs::metadata(home.join(".claude"))
        .is_ok_and(|m| m.is_dir())
        .then(|| home.join(".claude/skills/sidelit"))
}
/// The same check for another private folder of the app's own (the SSH machines file).
pub(crate) fn private_folder(path: &Path) -> Result<()> {
    private_directory(path)
}
fn private_directory(path: &Path) -> Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::{DirBuilderExt, MetadataExt};
        fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(path)
            .map_err(|e| e.to_string())?;
        let m = fs::symlink_metadata(path).map_err(|e| e.to_string())?;
        if !m.is_dir() || m.uid() != unsafe { libc::geteuid() } || m.mode() & 0o077 != 0 {
            return Err(format!(
                "Expected a private, owned directory: {}",
                path.display()
            ));
        }
        Ok(())
    }
    #[cfg(not(unix))]
    {
        let _ = path;
        Err("Integration setup currently requires macOS or Linux".into())
    }
}
fn same_files(path: &Path, files: &[(&str, &str)]) -> bool {
    files.iter().all(|(name, content)| {
        fs::symlink_metadata(path.join(name)).is_ok_and(|m| m.is_file())
            && crate::files::read_bytes(&path.join(name), 256 * 1024)
                .is_ok_and(|b| b == content.as_bytes())
    })
}
fn unmodified_package(path: &Path) -> bool {
    if !fs::symlink_metadata(path).is_ok_and(|m| m.is_dir()) {
        return false;
    }
    let Ok(bytes) = crate::files::read_bytes(&path.join(".sidelit.json"), 16000) else {
        return false;
    };
    let Ok(manifest) = serde_json::from_slice::<Value>(&bytes) else {
        return false;
    };
    let Some(mut files) = manifest
        .as_object()
        .filter(|m| !m.is_empty() && m.len() <= 32)
        .cloned()
    else {
        return false;
    };
    // `.format` is the manifest's own version; 0.12's has none and is 1. A later one is a newer Sidelit's package,
    // which this one leaves alone as it would the person's own. No file's name starts with a dot, so any other such
    // name is a field this version does not know, and is passed over.
    if files.get(".format").is_some_and(|format| format != 1) {
        return false;
    }
    files.retain(|name, _| !name.starts_with('.'));
    let Ok(entries) = fs::read_dir(path) else {
        return false;
    };
    if entries.into_iter().any(|entry| {
        !entry.is_ok_and(|entry| {
            entry
                .file_name()
                .to_str()
                .is_some_and(|name| name == ".sidelit.json" || files.contains_key(name))
        })
    }) {
        return false;
    }
    files.iter().all(|(name, hash)| {
        Path::new(name).components().count() == 1
            && !name.starts_with('.')
            && fs::symlink_metadata(path.join(name)).is_ok_and(|m| m.is_file())
            && crate::files::read_bytes(&path.join(name), 256 * 1024)
                .is_ok_and(|b| hash.as_str() == Some(digest(&b).as_str()))
    })
}

fn install(
    home: &Path,
    destination: &Path,
    name: &str,
    files: &[(&str, &str)],
    dry: bool,
) -> Result<Value> {
    let version = digest(
        files
            .iter()
            .flat_map(|(name, content)| name.bytes().chain(content.bytes()))
            .collect::<Vec<_>>()
            .as_slice(),
    );
    let packages = base(home).join("integrations");
    let package = packages.join(format!("{name}-{}", &version[..16]));
    if same_files(destination, files) {
        return Ok(json!({"component":name,"status":"current","path":destination}));
    }
    let existing = fs::symlink_metadata(destination).ok();
    let previous = fs::read_link(destination).ok();
    if existing.is_some() {
        let managed = previous
            .as_ref()
            .is_some_and(|p| p.parent() == Some(packages.as_path()) && unmodified_package(p));
        if !managed {
            return Ok(
                json!({"component":name,"status":"conflict","path":destination,"error":"Existing custom or modified installation was preserved. Move it aside deliberately before installing."}),
            );
        }
    }
    if dry {
        return Ok(
            json!({"component":name,"status":"planned","path":destination,"resource":package}),
        );
    }
    private_directory(&packages)?;
    if package.exists() {
        if !same_files(&package, files) {
            return Err(format!(
                "Bundled installation was modified: {}",
                package.display()
            ));
        }
    } else {
        let staging = tempfile::Builder::new()
            .prefix("install-")
            .tempdir_in(&packages)
            .map_err(|e| e.to_string())?;
        let mut manifest = serde_json::Map::new();
        manifest.insert(".format".into(), json!(1));
        for (file, content) in files {
            let mut output =
                fs::File::create(staging.path().join(file)).map_err(|e| e.to_string())?;
            output
                .write_all(content.as_bytes())
                .and_then(|_| output.sync_all())
                .map_err(|e| e.to_string())?;
            manifest.insert(file.to_string(), json!(digest(content.as_bytes())));
        }
        fs::write(
            staging.path().join(".sidelit.json"),
            serde_json::to_vec(&manifest).unwrap(),
        )
        .map_err(|e| e.to_string())?;
        fs::rename(staging.path(), &package).map_err(|e| e.to_string())?;
    }
    let parent = destination
        .parent()
        .ok_or("Invalid installation destination")?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        if existing.is_none() {
            std::os::unix::fs::symlink(&package, destination)
                .map_err(|e| format!("Could not install {}: {e}", destination.display()))?;
        } else {
            let staging = tempfile::Builder::new()
                .prefix(".sidelit-link-")
                .tempdir_in(parent)
                .map_err(|e| e.to_string())?;
            let link = staging.path().join("link");
            std::os::unix::fs::symlink(&package, &link).map_err(|e| e.to_string())?;
            if fs::read_link(destination).ok() != previous {
                return Err("Installation changed during setup; retry after reviewing it".into());
            }
            fs::rename(link, destination).map_err(|e| e.to_string())?;
        }
    }
    #[cfg(not(unix))]
    return Err("Integration setup requires macOS or Linux".into());
    Ok(json!({"component":name,"status":"installed","path":destination,"resource":package}))
}

/// What is at a place setup installs to, by `install`'s own rules: `current`; `missing`; `older`, a link to a package
/// setup made and nobody changed, which setup replaces; or `yours`, anything else, which setup keeps.
fn state(home: &Path, destination: &Path, files: &[(&str, &str)]) -> &'static str {
    if same_files(destination, files) {
        return "current";
    }
    if fs::symlink_metadata(destination).is_err() {
        return "missing";
    }
    let packages = base(home).join("integrations");
    match fs::read_link(destination) {
        Ok(p) if p.parent() == Some(packages.as_path()) && unmodified_package(&p) => "older",
        _ => "yours",
    }
}
fn state_words(state: &str) -> &'static str {
    match state {
        "current" => "current",
        "missing" => "not installed",
        "older" => "from an older Sidelit; setup updates it",
        _ => "yours; setup keeps it",
    }
}

/// One place Set Up Agents writes to, as the dialog shows it.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Place {
    id: &'static str,
    path: String,
    state: &'static str,
    /// After Install: `installed` or `updated`.
    outcome: Option<&'static str>,
    error: Option<String>,
}
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    path: String,
    from: Origin,
    missing: Option<String>,
}
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSetup {
    version: &'static str,
    folder: Folder,
    places: Vec<Place>,
    /// `~/.claude` exists, so Claude Code gets the skill too.
    claude: bool,
    /// Claude Code's plan hook, which is off unless the person turns it on.
    hook: Hook,
    /// Requests from Sidelit into running Claude Code sessions (SID-40): off unless the person turns them on.
    requests: Hook,
}

/// Claude Code's plan hook as the dialog shows it: the settings file, what is there (`hooks::Found`'s states), and
/// after a change what it did.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hook {
    path: String,
    state: &'static str,
    reason: Option<String>,
    /// A sentence about the same file, such as that it allows plans outright.
    note: Option<String>,
    /// After a change: `installed`, `updated`, or `removed`.
    outcome: Option<&'static str>,
    error: Option<String>,
    /// Why this app does not turn the hook on at all.
    refused: Option<&'static str>,
}

/// Claude Code's settings file, and the command the plan hook entry runs for this app: the `sidelit` link when it
/// leads to this app, otherwise the app's own program.
pub fn claude_hook(home: &Path, exe: &Path) -> Result<(PathBuf, String)> {
    // Tests never reach the Claude Code folder of the shell that runs them.
    let configured = if cfg!(test) {
        None
    } else {
        env::var_os("CLAUDE_CONFIG_DIR")
    };
    let file = crate::hooks::claude_folder(home, configured).join("settings.json");
    Ok((
        file,
        crate::hooks::command_line(&crate::hooks::program(home, exe))?,
    ))
}

/// Whether this app's entries for requests to Claude Code are on in Claude Code's settings, read once.
pub fn requests_on() -> bool {
    let Ok((file, command)) = home().and_then(|home| claude_hook(&home, &this_exe())) else {
        return false;
    };
    crate::hooks::switch_state(crate::hooks::Switch::Requests, &file, &command).state == "current"
}

/// A test build never puts itself in Claude Code's settings, where real sessions would run it.
fn hook_refused() -> Option<&'static str> {
    cfg!(feature = "desktop-test").then_some(
        "This is a test build of Sidelit, so it does not add itself to Claude Code's settings.",
    )
}

fn hook_status(home: &Path, exe: &Path) -> Hook {
    switch_status(crate::hooks::Switch::Plans, home, exe)
}

fn switch_status(switch: crate::hooks::Switch, home: &Path, exe: &Path) -> Hook {
    let (path, found) = match claude_hook(home, exe) {
        // In full: an app started from Finder does not see a shell's CLAUDE_CONFIG_DIR, so the row says which file.
        Ok((file, command)) => (
            file.display().to_string(),
            crate::hooks::switch_state(switch, &file, &command),
        ),
        Err(error) => (
            String::new(),
            crate::hooks::Found {
                state: "unreadable",
                reason: Some(error),
                note: None,
            },
        ),
    };
    Hook {
        path,
        state: found.state,
        reason: found.reason,
        note: found.note.or_else(|| folder_note(switch)),
        outcome: None,
        error: None,
        refused: hook_refused(),
    }
}

/// For requests, the sentence saying their folder cannot be used, naming it when it can be named.
fn folder_note(switch: crate::hooks::Switch) -> Option<String> {
    if switch != crate::hooks::Switch::Requests {
        return None;
    }
    let dir = crate::claude_link::folder();
    crate::claude_link::unusable(dir.as_deref()).then(|| match dir {
        Some(dir) => format!(
            "{} ({})",
            crate::claude_link::folder_words(&dir),
            dir.display()
        ),
        None => crate::claude_link::FOLDER_MISSING.to_string(),
    })
}

/// Turns the plan hook on or off, as Set Up Agents asks. Only the entry setup writes is added or taken out. Turn On
/// is the one way this copy takes over another Sidelit's entry.
pub fn set_hook(home: &Path, exe: &Path, on: bool) -> Result<AgentSetup> {
    set_hook_in(home, exe, on, hook_refused())
}

/// Turns requests from Sidelit into running Claude Code sessions on or off, as Set Up Agents asks. A separate
/// choice from the plan hook; only setup's own entries are added or taken out, and other hooks under the same events
/// are kept.
pub fn set_requests(home: &Path, exe: &Path, on: bool) -> Result<AgentSetup> {
    set_switch_in(
        crate::hooks::Switch::Requests,
        home,
        exe,
        on,
        hook_refused(),
    )
}

fn set_hook_in(
    home: &Path,
    exe: &Path,
    on: bool,
    refused: Option<&'static str>,
) -> Result<AgentSetup> {
    set_switch_in(crate::hooks::Switch::Plans, home, exe, on, refused)
}

fn set_switch_in(
    switch: crate::hooks::Switch,
    home: &Path,
    exe: &Path,
    on: bool,
    refused: Option<&'static str>,
) -> Result<AgentSetup> {
    if on {
        if let Some(reason) = refused {
            return Err(reason.into());
        }
    }
    let (file, command) = claude_hook(home, exe)?;
    let done = if on {
        crate::hooks::switch_add(switch, &file, &command, false)
    } else {
        crate::hooks::switch_remove(switch, &file, &command, false)
    };
    let mut setup = agent_setup_for(home, exe);
    let row = match switch {
        crate::hooks::Switch::Plans => &mut setup.hook,
        crate::hooks::Switch::Requests => &mut setup.requests,
    };
    match done {
        Ok("installed") => row.outcome = Some("installed"),
        Ok("updated") => row.outcome = Some("updated"),
        Ok("removed") => row.outcome = Some("removed"),
        Ok(_) => {}
        Err(error) => row.error = Some(error),
    }
    Ok(setup)
}

fn this_exe() -> PathBuf {
    env::current_exe().unwrap_or_default()
}
type Target = (
    &'static str,
    &'static str,
    PathBuf,
    &'static [(&'static str, &'static str)],
);
fn targets(home: &Path, folder: &Path) -> Vec<Target> {
    let mut out: Vec<Target> = vec![
        ("pi", "pi", folder.join("extensions/sidelit"), PI),
        ("skill", "skill", home.join(".agents/skills/sidelit"), SKILL),
    ];
    if let Some(path) = claude_skill(home) {
        out.push(("claude", "skill", path, SKILL));
    }
    out
}
/// What Set Up Agents shows: Pi's agent folder and each place setup would write, with its state.
pub fn agent_setup(home: &Path) -> AgentSetup {
    agent_setup_for(home, &this_exe())
}

fn agent_setup_for(home: &Path, exe: &Path) -> AgentSetup {
    let folder = agent_folder(home, None);
    let places = targets(home, &folder.path)
        .into_iter()
        .map(|(id, _, path, files)| Place {
            id,
            state: state(home, &path, files),
            path: shown(home, &path),
            outcome: None,
            error: None,
        })
        .collect();
    AgentSetup {
        version: env!("CARGO_PKG_VERSION"),
        folder: Folder {
            path: shown(home, &folder.path),
            from: folder.from,
            missing: folder.missing.as_deref().map(|p| shown(home, p)),
        },
        places,
        claude: claude_skill(home).is_some(),
        hook: hook_status(home, exe),
        requests: switch_status(crate::hooks::Switch::Requests, home, exe),
    }
}
/// Installs or updates every place that is missing or older, as `sidelit setup` does, and keeps the person's own.
/// `shown_folder` is Pi's agent folder as the dialog showed it; if it is no longer the folder, nothing is installed.
pub fn install_agents(home: &Path, shown_folder: &str) -> Result<AgentSetup> {
    install_agents_in(home, shown_folder, &this_exe(), hook_refused())
}

fn install_agents_in(
    home: &Path,
    shown_folder: &str,
    exe: &Path,
    refused: Option<&'static str>,
) -> Result<AgentSetup> {
    let folder = agent_folder(home, None);
    if shown(home, &folder.path) != shown_folder {
        return Err(
            "Pi's agent folder changed while the dialog was open. Look at it again.".into(),
        );
    }
    let mut done = vec![];
    for (id, name, path, files) in targets(home, &folder.path) {
        let before = state(home, &path, files);
        if before != "missing" && before != "older" {
            continue;
        }
        let result = match install(home, &path, name, files, false) {
            Ok(value) if value["status"] == "installed" => Ok(if before == "older" {
                "updated"
            } else {
                "installed"
            }),
            Ok(value) => Err(value["error"]
                .as_str()
                .unwrap_or("It changed while setup ran, so it was kept.")
                .to_string()),
            Err(error) => Err(error),
        };
        done.push((id, result));
    }
    // The plan hook is the person's choice: Install never turns it on, and mends only an entry of setup's whose
    // Sidelit is gone. Another copy's entry stays that copy's until the person turns the hook on here.
    let mend = |switch: crate::hooks::Switch| {
        (switch_status(switch, home, exe).state == "broken" && refused.is_none()).then(|| {
            claude_hook(home, exe).and_then(|(file, command)| {
                crate::hooks::switch_add(switch, &file, &command, false)
            })
        })
    };
    let hook = mend(crate::hooks::Switch::Plans);
    // Requests are mended the same way: only entries of setup's that are missing or run a Sidelit that is gone.
    let requests = mend(crate::hooks::Switch::Requests);
    let mut setup = agent_setup_for(home, exe);
    for (done, row) in [(hook, &mut setup.hook), (requests, &mut setup.requests)] {
        match done {
            Some(Ok("updated")) => row.outcome = Some("updated"),
            Some(Err(error)) => row.error = Some(error),
            _ => {}
        }
    }
    for place in &mut setup.places {
        if let Some((_, result)) = done.iter().find(|(id, _)| *id == place.id) {
            match result {
                Ok(outcome) => place.outcome = Some(outcome),
                Err(error) => place.error = Some(error.clone()),
            }
        }
    }
    Ok(setup)
}

pub fn build_info() -> Value {
    json!({"version":env!("CARGO_PKG_VERSION"),"buildId":env!("SIDELIT_BUILD_ID"),"desktopTest":cfg!(feature="desktop-test"),"executable":env::current_exe().ok()})
}
fn system_version() -> Option<String> {
    #[cfg(target_os = "macos")]
    {
        let output = Command::new("/usr/bin/sw_vers")
            .arg("-productVersion")
            .output()
            .ok()?;
        let version = String::from_utf8(output.stdout).ok()?.trim().to_string();
        (!version.is_empty() && version.len() < 32).then_some(version)
    }
    #[cfg(not(target_os = "macos"))]
    None
}
/// For Copy Diagnostics: the build, the system, and whether the bundled integrations are installed and current.
/// No paths, so nothing names the person or their projects.
pub fn diagnostics() -> Value {
    let installed = |path: &Path, files: &[(&str, &str)], entry: &str| json!({"installed":path.join(entry).is_file(),"current":same_files(path,files)});
    let (pi, skill, folder) = match home() {
        Ok(home) => {
            let folder = agent_folder(&home, None);
            (
                installed(&folder.path.join("extensions/sidelit"), PI, "index.ts"),
                installed(&home.join(".agents/skills/sidelit"), SKILL, "SKILL.md"),
                // Where Pi's agent folder came from, never the path.
                json!({"from":folder.from,"rememberedMissing":folder.missing.is_some()}),
            )
        }
        Err(_) => (Value::Null, Value::Null, Value::Null),
    };
    json!({"version":env!("CARGO_PKG_VERSION"),"buildId":env!("SIDELIT_BUILD_ID"),"desktopTest":cfg!(feature="desktop-test"),
        "os":env::consts::OS,"osVersion":system_version(),"arch":env::consts::ARCH,
        "pi":pi,"skill":skill,"agentFolder":folder,"rex":crate::agents::rex_available()})
}
pub struct Instance(PathBuf);
impl Drop for Instance {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}
pub fn register_instance() -> Result<Instance> {
    let directory = base(&home()?).join("instances");
    private_directory(&directory)?;
    let path = directory.join(format!("{}.json", std::process::id()));
    let mut file = tempfile::NamedTempFile::new_in(&directory).map_err(|e| e.to_string())?;
    let mut info = build_info();
    info["pid"] = json!(std::process::id());
    // The record's format. `doctor` passes a record through as it finds it, so one with no `v` (0.12's) or a later
    // one is shown as it is.
    info["v"] = json!(1);
    file.write_all(serde_json::to_string(&info).unwrap().as_bytes())
        .map_err(|e| e.to_string())?;
    file.persist(&path).map_err(|e| e.to_string())?;
    Ok(Instance(path))
}
fn running_apps(home: &Path) -> Vec<Value> {
    let records: Vec<Value> = fs::read_dir(base(home).join("instances"))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| crate::files::read_bytes(&entry.path(), 16000).ok())
        .filter_map(|bytes| serde_json::from_slice(&bytes).ok())
        .collect();
    let Ok(output) = Command::new("ps").args(["-axo", "pid=,comm="]).output() else {
        return vec![];
    };
    String::from_utf8_lossy(&output.stdout).lines().filter_map(|line| {
        let (pid, exe) = line.trim().split_once(char::is_whitespace)?;
        let pid: u32 = pid.parse().ok()?; let exe = exe.trim();
        if pid == std::process::id() || Path::new(exe).file_name()?.to_str()? != "sidelit" { return None; }
        let recorded = records.iter().any(|v| v["pid"] == pid && v["executable"] == exe);
        if !recorded && is_command(pid) { return None; }
        Some(records.iter().find(|v| v["pid"] == pid && v["executable"] == exe).cloned().unwrap_or_else(|| json!({"pid":pid,"executable":exe,"buildId":null,"status":"unreported; quit and reopen to use this build"})))
    }).collect()
}

/// Whether a process named `sidelit` that left no record is the command at work, not the app: a hook waiting beside a
/// Claude Code session for as long as it runs, a review waiting for its verdict, or setup, doctor, or sessions.
fn is_command(pid: u32) -> bool {
    let Ok(output) = Command::new("ps")
        .args(["-o", "args=", "-p", &pid.to_string()])
        .output()
    else {
        return false;
    };
    command_line(&String::from_utf8_lossy(&output.stdout))
}
/// The word after the program is one of the command's own. A path with a space in it still ends in `sidelit`.
fn command_line(line: &str) -> bool {
    let mut words = line.split_whitespace();
    words.any(|word| Path::new(word).file_name().and_then(|n| n.to_str()) == Some("sidelit"))
        && words
            .next()
            .is_some_and(|word| matches!(word, "hook" | "review" | "setup" | "doctor" | "sessions"))
}

pub fn dispatch(args: &[String], cwd: &Path) -> Option<i32> {
    if !args
        .first()
        .is_some_and(|a| matches!(a.as_str(), "setup" | "doctor" | "sessions"))
    {
        return None;
    }
    let json_output = args.iter().any(|a| a == "--json");
    let result = run(args, cwd);
    match result {
        Ok((value, code)) => {
            if json_output {
                println!("{}", serde_json::to_string_pretty(&value).unwrap());
            } else {
                println!("Sidelit {} · {}", args[0], env!("SIDELIT_BUILD_ID"));
                let folder = &value["agentDir"];
                if let Some(missing) = folder["rememberedMissing"].as_str() {
                    println!("The remembered Pi agent folder is gone: {missing}");
                }
                if let Some(path) = folder["path"].as_str() {
                    println!(
                        "Pi agent folder: {path} ({})",
                        folder["words"].as_str().unwrap_or("")
                    );
                }
                if folder["remembered"] == true {
                    println!("Setup remembers this folder. --agent-dir default forgets it.");
                }
                if folder["forgotten"] == true {
                    println!("Setup no longer remembers a Pi agent folder.");
                }
                if let Some(items) = value["results"].as_array() {
                    for item in items {
                        if item["component"] == "claudeHook"
                            || item["component"] == "claudeRequests"
                        {
                            println!("{}", crate::hooks::setup_words(item));
                            continue;
                        }
                        let status = item["status"].as_str().unwrap_or("");
                        println!(
                            "{}: {} — {}",
                            item["component"].as_str().unwrap_or(""),
                            match item["state"].as_str() {
                                Some(state) => format!("{status} ({})", state_words(state)),
                                None => status.to_string(),
                            },
                            item["path"].as_str().unwrap_or("")
                        );
                        if let Some(error) = item["error"].as_str() {
                            println!("  {error}");
                        }
                    }
                }
                if let Some(items) = value["sessions"].as_array() {
                    for item in items {
                        println!(
                            "{} · {} · {}",
                            item["label"].as_str().unwrap_or("Pi"),
                            item["projectRoot"].as_str().unwrap_or(""),
                            item["health"]["status"].as_str().unwrap_or("setup needed")
                        );
                    }
                }
                if let Some(items) = value["nextSteps"].as_array() {
                    for item in items {
                        println!("{}", item.as_str().unwrap_or(""));
                    }
                }
                let hook = &value["integrations"]["claudeHook"];
                if let Some(state) = hook["state"].as_str() {
                    println!(
                        "Claude Code plan hook: {}{}",
                        crate::hooks::state_words(state),
                        hook["reason"]
                            .as_str()
                            .map(|r| format!("; {r}"))
                            .unwrap_or_default()
                    );
                    if let Some(note) = hook["note"].as_str() {
                        println!("  {note}.");
                    }
                }
                let requests = &value["integrations"]["claudeRequests"];
                if let Some(state) = requests["state"].as_str() {
                    println!(
                        "Claude Code requests: {}{}",
                        crate::hooks::switch_state_words(crate::hooks::Switch::Requests, state),
                        requests["reason"]
                            .as_str()
                            .map(|r| format!("; {r}"))
                            .unwrap_or_default()
                    );
                }
                if args[0] == "doctor" {
                    println!("Use --json for executable, running builds, installation paths and protocol details.");
                }
            }
            Some(code)
        }
        Err(error) => {
            if json_output {
                println!("{}", error_json(&error));
            } else {
                eprintln!("sidelit: {error}");
            }
            Some(2)
        }
    }
}
/// What setup, doctor, and sessions print with --json when they cannot run.
fn error_json(error: &str) -> Value {
    json!({"schemaVersion":1,"error":error})
}
fn run(args: &[String], cwd: &Path) -> Result<(Value, i32)> {
    run_in(args, cwd, &home()?)
}
fn run_in(args: &[String], cwd: &Path, home: &Path) -> Result<(Value, i32)> {
    run_with(args, cwd, home, &this_exe())
}
fn run_with(args: &[String], cwd: &Path, home: &Path, exe: &Path) -> Result<(Value, i32)> {
    let command = args[0].as_str();
    let mut pi = false;
    let mut skill = false;
    let mut dry = false;
    let mut hook = false;
    let mut requests = false;
    let mut removing = false;
    let mut project = cwd.to_path_buf();
    let mut agent_dir = None;
    let mut index = 1;
    while index < args.len() {
        match args[index].as_str() {
            "--json" => {}
            "--pi" if command == "setup" => pi = true,
            "--skill" if command == "setup" => skill = true,
            "--dry-run" if command == "setup" => dry = true,
            "--claude-hook" if command == "setup" => hook = true,
            "--claude-requests" if command == "setup" => requests = true,
            "--remove" if command == "setup" => removing = true,
            // Pi's own name for it: a Pi started with another agent folder finds extensions there.
            "--agent-dir" if command != "sessions" => {
                index += 1;
                let named = args.get(index).ok_or("--agent-dir needs a folder")?;
                // `default` sets the remembered folder aside; setup forgets it.
                if named == "default" {
                    agent_dir = Some(Choice::Default);
                } else {
                    let dir = cwd.join(named);
                    if !dir.is_dir() {
                        return Err(
                            "--agent-dir must name Pi's agent folder, which was not found".into(),
                        );
                    }
                    let dir = fs::canonicalize(&dir).map_err(|e| e.to_string())?;
                    agent_dir = Some(Choice::Folder(dir));
                }
            }
            "--project" if command != "setup" => {
                index += 1;
                project = cwd.join(args.get(index).ok_or("--project needs a directory")?);
            }
            arg => {
                return Err(format!(
                    "Unknown {command} option: {arg}. Use sidelit --help."
                ))
            }
        }
        index += 1;
    }
    let folder = agent_folder(home, agent_dir.as_ref());
    let pi_path = folder.path.join("extensions/sidelit");
    let skill_path = home.join(".agents/skills/sidelit");
    let claude_path = claude_skill(home);
    let mut folder_value = json!({"path":folder.path,"from":folder.from,"words":folder.from.words(),"rememberedMissing":folder.missing});
    if removing && !hook && !requests {
        return Err("--remove takes out what Sidelit added to Claude Code's settings; use it with --claude-hook or --claude-requests".into());
    }
    if hook && requests {
        return Err(
            "--claude-hook and --claude-requests are separate choices; run each on its own".into(),
        );
    }
    if hook || requests {
        // Only the switch the person chose by name.
        let switch = if hook {
            crate::hooks::Switch::Plans
        } else {
            crate::hooks::Switch::Requests
        };
        if pi || skill || agent_dir.is_some() {
            return Err(format!(
                "{} changes only Claude Code's settings; run it on its own",
                switch.flag()
            ));
        }
        if let (false, Some(reason)) = (removing, hook_refused()) {
            return Err(reason.into());
        }
        let (file, line) = claude_hook(home, exe)?;
        let result = crate::hooks::switch_setup_result(switch, &file, &line, dry, removing);
        let code = if result["status"] == "conflict" { 1 } else { 0 };
        return Ok((
            json!({"schemaVersion":1,"build":build_info(),"dryRun":dry,"results":[result],"nextSteps":["Claude Code reads the change in sessions it starts from now on. Setup never types into a terminal."]}),
            code,
        ));
    }
    if command == "setup" {
        if !pi && !skill {
            pi = true;
            skill = true;
        }
        let mut results = vec![];
        let mut run = |name: &str, path: &Path, files: &[(&str, &str)]| -> Result<()> {
            // What --dry-run says of each place, in the words the Set Up Agents dialog uses.
            let before = state(home, path, files);
            let mut result = install(home, path, name, files, dry)?;
            if dry {
                result["state"] = json!(before);
            }
            results.push(result);
            Ok(())
        };
        if pi {
            run("pi", &pi_path, PI)?;
        }
        if skill {
            run("skill", &skill_path, SKILL)?;
            // The same name, so both links point to the one package.
            if let Some(path) = &claude_path {
                run("skill", path, SKILL)?;
            }
        }
        if !dry {
            match &agent_dir {
                Some(Choice::Folder(dir)) => {
                    remember(home, Some(dir))?;
                    folder_value["remembered"] = json!(true);
                }
                Some(Choice::Default) => {
                    remember(home, None)?;
                    folder_value["forgotten"] = json!(true);
                }
                None => {}
            }
        }
        let code = if results.iter().any(|r| r["status"] == "conflict") {
            1
        } else {
            0
        };
        return Ok((
            json!({"schemaVersion":1,"build":build_info(),"dryRun":dry,"agentDir":folder_value,"results":results,"nextSteps":["In the intended existing Pi session run /reload, then /sidelit-status. Setup never types into a terminal.","Run sidelit doctor --project /absolute/project/path to verify a live bridge. No Rex plugin is required."]}),
            code,
        ));
    }
    project = fs::canonicalize(&project).map_err(|e| format!("Could not open project: {e}"))?;
    if !project.is_dir() {
        return Err("--project must name a directory".into());
    }
    let sessions: Vec<Value> =
        crate::agents::discover_targets(Some(project.to_string_lossy().into_owned()))
            .into_iter()
            .map(|target| {
                let health = if target.connected {
                    crate::agents::bridge_health(&target.id)
                        .unwrap_or_else(|error| json!({"status":"unavailable","error":error}))
                } else {
                    json!({"status":"extension_not_loaded"})
                };
                let mut value = serde_json::to_value(target).unwrap();
                value["health"] = health;
                value
            })
            .collect();
    let ready = sessions.iter().any(|v| v["health"]["status"] == "ready");
    let rex_available = crate::agents::rex_available();
    let pi_installed = pi_path.join("index.ts").is_file();
    let claude_settings = claude_hook(home, exe);
    let claude_hook = match &claude_settings {
        Ok((file, line)) => crate::hooks::doctor_value(file, line),
        Err(error) => json!({"state": null, "reason": error}),
    };
    let claude_requests = match &claude_settings {
        Ok((file, line)) => {
            let mut value =
                crate::hooks::switch_doctor_value(crate::hooks::Switch::Requests, file, line);
            if let Some(note) = folder_note(crate::hooks::Switch::Requests) {
                value["note"] = json!(note);
            }
            value
        }
        Err(error) => json!({"state": null, "reason": error}),
    };
    let steps = if ready {
        vec!["Select the intended Pi session in Sidelit. The health check did not send an agent instruction."]
    } else if pi_installed {
        vec!["The Pi extension is installed, but no healthy session matched this project. In the intended Pi session run /reload and /sidelit-status, then retry."]
    } else {
        vec!["Run sidelit setup --pi --skill, then /reload and /sidelit-status in the intended existing Pi session."]
    };
    Ok((
        json!({"schemaVersion":1,"build":build_info(),"projectRoot":project,"runningApps":running_apps(home),"rex":{"available":rex_available,"pluginRequired":false},"agentDir":folder_value,"integrations":{"pi":{"installed":pi_installed,"current":same_files(&pi_path,PI),"path":pi_path},"skill":{"installed":skill_path.join("SKILL.md").is_file(),"current":same_files(&skill_path,SKILL),"path":skill_path},"claudeCode":claude_path.map(|path| json!({"installed":path.join("SKILL.md").is_file(),"current":same_files(&path,SKILL),"path":path})),"claudeHook":claude_hook,"claudeRequests":claude_requests},"sessions":sessions,"nextSteps":steps}),
        if command == "doctor" && !ready { 1 } else { 0 },
    ))
}

/// What `compat.rs` (SID-25) reaches. The functions the Sidelit host copies stay private, since a host test holds the
/// copies to this file's text.
#[cfg(test)]
pub(crate) mod for_compat {
    use super::*;
    pub fn install(home: &Path, destination: &Path, files: &[(&str, &str)]) -> Result<Value> {
        super::install(home, destination, "pi", files, false)
    }
    pub fn unmodified_package(path: &Path) -> bool {
        super::unmodified_package(path)
    }
    pub fn remembered(home: &Path) -> Option<PathBuf> {
        super::remembered(home)
    }
    pub fn remembered_file(home: &Path) -> PathBuf {
        super::remembered_file(home)
    }
    pub fn rex_file(home: &Path) -> PathBuf {
        super::rex_file(home)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_hook_or_review_at_work_is_not_a_running_app() {
        for line in [
            "/Applications/Sidelit.app/Contents/MacOS/sidelit hook claude-code",
            "/Users/me/My Apps/Sidelit.app/Contents/MacOS/sidelit hook claude-code\n",
            "sidelit review --from Claude -- plan.md",
            "/home/me/.local/bin/sidelit doctor --json",
        ] {
            assert!(command_line(line), "{line}");
        }
        for line in [
            "/Applications/Sidelit.app/Contents/MacOS/sidelit",
            "/Applications/Sidelit.app/Contents/MacOS/sidelit -- hook",
            "/Applications/Sidelit.app/Contents/MacOS/sidelit /Users/me/hook.md",
            "/usr/bin/other hook claude-code",
            "",
        ] {
            assert!(!command_line(line), "{line}");
        }
    }
    #[test]
    fn setup_is_idempotent_dry_and_preserves_custom_content() {
        let home = tempfile::tempdir().unwrap();
        let dest = home.path().join("extensions/sidelit");
        let files = &[("index.ts", "first")];
        assert_eq!(
            install(home.path(), &dest, "pi", files, true).unwrap()["status"],
            "planned"
        );
        assert!(!dest.exists());
        assert_eq!(
            install(home.path(), &dest, "pi", files, false).unwrap()["status"],
            "installed"
        );
        assert_eq!(
            install(home.path(), &dest, "pi", files, false).unwrap()["status"],
            "current"
        );
        assert_eq!(
            install(home.path(), &dest, "pi", &[("index.ts", "second")], false).unwrap()["status"],
            "installed"
        );
        fs::write(dest.join("index.ts"), "custom").unwrap();
        assert_eq!(
            install(home.path(), &dest, "pi", files, false).unwrap()["status"],
            "conflict"
        );
        assert_eq!(fs::read_to_string(dest.join("index.ts")).unwrap(), "custom");
    }
    /// The Claude Code plans row names, in full, the file it would change, so a person whose shell sets
    /// CLAUDE_CONFIG_DIR sees that the app (started from Finder) acts on ~/.claude.
    #[test]
    fn the_plan_hook_row_names_the_settings_file_in_full() {
        let home = tempfile::tempdir().unwrap();
        let home = fs::canonicalize(home.path()).unwrap();
        fs::create_dir(home.join(".claude")).unwrap();
        let setup = agent_setup_for(
            &home,
            Path::new("/Applications/Sidelit.app/Contents/MacOS/sidelit"),
        );
        assert_eq!(
            setup.hook.path,
            home.join(".claude/settings.json").display().to_string()
        );
        assert!(setup.hook.path.starts_with('/'));
    }
    #[test]
    fn install_never_turns_the_hook_on_and_mends_only_a_broken_entry() {
        let home = tempfile::tempdir().unwrap();
        let home = fs::canonicalize(home.path()).unwrap();
        fs::create_dir(home.join(".claude")).unwrap();
        let program = |name: &str| {
            let path = home.join(name).join("sidelit");
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, "").unwrap();
            path
        };
        let exe = program("this");
        let other = program("other");
        let file = home.join(".claude/settings.json");
        let folder = shown(&home, &agent_folder(&home, None).path);
        let with = |path: &Path| {
            let command = crate::hooks::command_line(path).unwrap();
            let text = json!({"hooks": {"PermissionRequest": [crate::hooks::entry(&command)]}})
                .to_string();
            fs::write(&file, &text).unwrap();
            text
        };
        // Off: Install adds nothing.
        let setup = install_agents_in(&home, &folder, &exe, None).unwrap();
        assert_eq!(setup.hook.state, "missing");
        assert!(!file.exists());
        // Another Sidelit that is there: left as it is, named, and not re-pointed.
        let theirs = with(&other);
        let setup = install_agents_in(&home, &folder, &exe, None).unwrap();
        assert_eq!(setup.hook.state, "another");
        assert_eq!(setup.hook.reason.as_deref(), Some(other.to_str().unwrap()));
        assert_eq!(setup.hook.outcome, None);
        assert_eq!(fs::read_to_string(&file).unwrap(), theirs);
        // A Sidelit that is gone: Install points it at this one.
        with(&home.join("gone/sidelit"));
        let setup = install_agents_in(&home, &folder, &exe, None).unwrap();
        assert_eq!(
            (setup.hook.state, setup.hook.outcome),
            ("current", Some("updated"))
        );
        // This copy's entry with a key the person changed is on, and Install leaves it as it is.
        let mut hand = crate::hooks::entry(&crate::hooks::command_line(&exe).unwrap());
        hand["hooks"][0]["timeout"] = json!(600);
        let hand = json!({"hooks": {"PermissionRequest": [hand]}}).to_string();
        fs::write(&file, &hand).unwrap();
        let setup = install_agents_in(&home, &folder, &exe, None).unwrap();
        assert_eq!((setup.hook.state, setup.hook.outcome), ("current", None));
        assert_eq!(fs::read_to_string(&file).unwrap(), hand);
        // A test build mends nothing, and cannot turn the hook on, but can turn it off.
        let refused = Some("test build");
        let broken = with(&home.join("gone/sidelit"));
        let setup = install_agents_in(&home, &folder, &exe, refused).unwrap();
        assert_eq!(setup.hook.state, "broken");
        assert_eq!(fs::read_to_string(&file).unwrap(), broken);
        assert!(set_hook_in(&home, &exe, true, refused).is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), broken);
        let setup = set_hook_in(&home, &exe, false, refused).unwrap();
        assert_eq!(
            (setup.hook.state, setup.hook.outcome),
            ("missing", Some("removed"))
        );
        // Only the person's Turn On here takes another copy's entry over.
        with(&other);
        let setup = set_hook_in(&home, &exe, true, None).unwrap();
        assert_eq!(
            (setup.hook.state, setup.hook.outcome),
            ("current", Some("updated"))
        );
    }

    /// Update mends requests only where they are this copy's or their program is gone: another copy that is there, under
    /// one event or all, alone or with an event missing, or beside a third copy, is left byte for byte.
    #[test]
    fn install_never_takes_requests_over_from_another_copy_that_is_there() {
        use crate::hooks::{Switch, REQUEST_EVENTS};
        let home = tempfile::tempdir().unwrap();
        let home = fs::canonicalize(home.path()).unwrap();
        fs::create_dir(home.join(".claude")).unwrap();
        let program = |name: &str| {
            let path = home.join(name).join("sidelit");
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, "").unwrap();
            path
        };
        let exe = program("this");
        let other = program("other");
        let third = program("third");
        let gone = home.join("gone/sidelit");
        let file = home.join(".claude/settings.json");
        let folder = shown(&home, &agent_folder(&home, None).path);
        // Each event's entry runs the program given for it; None leaves the event out.
        let with = |programs: [Option<&Path>; 5]| {
            let mut hooks = serde_json::Map::new();
            for (event, path) in REQUEST_EVENTS.iter().zip(programs) {
                if let Some(path) = path {
                    let command = crate::hooks::command_line(path).unwrap();
                    hooks.insert(
                        event.to_string(),
                        json!([Switch::Requests.entry(event, &command)]),
                    );
                }
            }
            let text = json!({ "hooks": hooks }).to_string();
            fs::write(&file, &text).unwrap();
            text
        };
        let (o, t, x, g) = (
            Some(other.as_path()),
            Some(third.as_path()),
            Some(exe.as_path()),
            Some(gone.as_path()),
        );
        for (programs, said) in [
            ([o, o, o, o, None], "one event missing"),
            ([o, o, t, t, t], "two other copies"),
            ([x, x, x, x, o], "this copy beside another"),
            ([o, o, o, o, g], "another beside one that is gone"),
        ] {
            let theirs = with(programs);
            let setup = install_agents_in(&home, &folder, &exe, None).unwrap();
            assert_eq!(setup.requests.state, "another", "{said}");
            assert_eq!(setup.requests.outcome, None, "{said}");
            assert_eq!(fs::read_to_string(&file).unwrap(), theirs, "{said}");
        }
        // Mended: this copy's with an event missing, or a program that is gone.
        for programs in [[x, x, None, x, x], [g, g, g, g, g], [x, x, x, g, x]] {
            with(programs);
            let setup = install_agents_in(&home, &folder, &exe, None).unwrap();
            assert_eq!(
                (setup.requests.state, setup.requests.outcome),
                ("current", Some("updated"))
            );
        }
        // Only the person's Turn On here takes another copy's over.
        with([o, o, o, o, None]);
        let setup = set_switch_in(Switch::Requests, &home, &exe, true, None).unwrap();
        assert_eq!(setup.requests.state, "current");
    }

    fn setup(home: &Path, args: &[&str]) -> Result<(Value, i32)> {
        let args: Vec<String> = args.iter().map(|a| a.to_string()).collect();
        run_in(&args, home, home)
    }
    #[test]
    fn setup_puts_the_extension_in_the_agent_folder_named() {
        let home = tempfile::tempdir().unwrap();
        let agent = home
            .path()
            .join("Library/Application Support/other tool/.pi/agent");
        fs::create_dir_all(&agent).unwrap();
        let dir = agent.to_str().unwrap();
        let (value, code) = setup(
            home.path(),
            &["setup", "--pi", "--skill", "--agent-dir", dir],
        )
        .unwrap();
        assert_eq!(code, 0);
        assert_eq!(value["results"].as_array().unwrap().len(), 2);
        assert!(same_files(&agent.join("extensions/sidelit"), PI));
        assert!(same_files(
            &home.path().join(".agents/skills/sidelit"),
            SKILL
        ));
        assert!(!home.path().join(".pi").exists());
        assert!(!home.path().join(".claude").exists());
        // A second run changes nothing, and a folder that is not there is refused, not made.
        let (again, _) = setup(home.path(), &["setup", "--agent-dir", dir]).unwrap();
        assert!(again["results"]
            .as_array()
            .unwrap()
            .iter()
            .all(|r| r["status"] == "current"));
        assert!(setup(home.path(), &["setup", "--agent-dir", "missing"]).is_err());
        assert!(!home.path().join("missing").exists());
        assert!(setup(home.path(), &["sessions", "--agent-dir", dir]).is_err());
    }
    #[test]
    fn setup_links_the_skill_for_claude_code_only_where_it_is_set_up() {
        let home = tempfile::tempdir().unwrap();
        let agent = home.path().join("agent");
        fs::create_dir_all(&agent).unwrap();
        fs::create_dir(home.path().join(".claude")).unwrap();
        let dir = agent.to_str().unwrap();
        let (value, code) = setup(home.path(), &["setup", "--skill", "--agent-dir", dir]).unwrap();
        assert_eq!(code, 0);
        assert_eq!(value["results"].as_array().unwrap().len(), 2);
        let claude = home.path().join(".claude/skills/sidelit");
        assert!(same_files(&claude, SKILL));
        assert_eq!(
            fs::read_link(&claude).unwrap(),
            fs::read_link(home.path().join(".agents/skills/sidelit")).unwrap()
        );
        assert!(!agent.join("extensions").exists());
        // A skill of the person's own there is kept, and setup says so.
        fs::remove_file(&claude).unwrap();
        fs::create_dir(&claude).unwrap();
        fs::write(claude.join("SKILL.md"), "mine").unwrap();
        let (value, code) = setup(home.path(), &["setup", "--skill", "--agent-dir", dir]).unwrap();
        assert_eq!(code, 1);
        assert_eq!(value["results"][1]["status"], "conflict");
        assert_eq!(fs::read_to_string(claude.join("SKILL.md")).unwrap(), "mine");
    }
    #[test]
    fn existing_directory_and_broken_link_are_not_overwritten() {
        let home = tempfile::tempdir().unwrap();
        let dest = home.path().join("existing");
        fs::create_dir(&dest).unwrap();
        assert_eq!(
            install(home.path(), &dest, "pi", PI, false).unwrap()["status"],
            "conflict"
        );
        #[cfg(unix)]
        {
            let link = home.path().join("broken");
            std::os::unix::fs::symlink("missing", &link).unwrap();
            assert_eq!(
                install(home.path(), &link, "pi", PI, false).unwrap()["status"],
                "conflict"
            );
        }
    }
    #[test]
    fn the_agent_folder_is_given_then_environment_then_remembered_then_the_default() {
        let home = tempfile::tempdir().unwrap();
        let h = home.path();
        let given = h.join("given");
        let other = h.join("other tool/.pi/agent");
        fs::create_dir_all(&given).unwrap();
        fs::create_dir_all(&other).unwrap();
        let env = Some(std::ffi::OsString::from("/from/environment"));
        let at = |choice: Option<&Choice>, env: Option<std::ffi::OsString>| {
            let f = agent_folder_in(h, choice, env);
            (f.path, f.from, f.missing)
        };
        assert_eq!(at(None, None), (h.join(".pi/agent"), Origin::Default, None));
        remember(h, Some(&other)).unwrap();
        assert_eq!(at(None, None), (other.clone(), Origin::Remembered, None));
        assert_eq!(
            at(None, env.clone()),
            (
                PathBuf::from("/from/environment"),
                Origin::Environment,
                None
            )
        );
        let folder = Choice::Folder(given.clone());
        assert_eq!(
            at(Some(&folder), env.clone()),
            (given.clone(), Origin::Given, None)
        );
        // `default` sets the remembered folder aside but not the environment.
        assert_eq!(
            at(Some(&Choice::Default), None),
            (h.join(".pi/agent"), Origin::Default, None)
        );
        assert_eq!(at(Some(&Choice::Default), env).1, Origin::Environment);
        // A remembered folder that is gone is passed over, and said.
        fs::remove_dir_all(h.join("other tool")).unwrap();
        assert_eq!(
            at(None, None),
            (h.join(".pi/agent"), Origin::Default, Some(other.clone()))
        );
        remember(h, None).unwrap();
        assert_eq!(at(None, None), (h.join(".pi/agent"), Origin::Default, None));
        // Forgetting twice is not an error.
        remember(h, None).unwrap();
    }
    #[cfg(unix)]
    #[test]
    fn the_remembered_folder_is_one_private_bounded_path() {
        use std::os::unix::fs::PermissionsExt;
        let home = tempfile::tempdir().unwrap();
        let h = home.path();
        let folder = h.join("agent");
        fs::create_dir(&folder).unwrap();
        remember(h, Some(&folder)).unwrap();
        let file = remembered_file(h);
        assert_eq!(fs::read_to_string(&file).unwrap(), folder.to_str().unwrap());
        assert_eq!(
            fs::metadata(&file).unwrap().permissions().mode() & 0o777,
            0o600
        );
        assert_eq!(
            fs::metadata(file.parent().unwrap())
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o700
        );
        // Only the file is in the folder, beside what setup installs.
        assert_eq!(fs::read_dir(file.parent().unwrap()).unwrap().count(), 1);
        assert!(remember(h, Some(Path::new("relative/agent"))).is_err());
        assert!(remember(h, Some(&h.join("x".repeat(5000)))).is_err());
        // What is there is not read past the bound, or when it is not a full path.
        fs::write(&file, "/".repeat(5000)).unwrap();
        assert_eq!(remembered(h), None);
        fs::write(&file, "relative").unwrap();
        assert_eq!(remembered(h), None);
        // Something other than a plain file there is neither replaced nor removed.
        fs::remove_file(&file).unwrap();
        let elsewhere = h.join("elsewhere");
        fs::write(&elsewhere, "keep").unwrap();
        std::os::unix::fs::symlink(&elsewhere, &file).unwrap();
        assert!(remember(h, Some(&folder)).is_err());
        assert!(remember(h, None).is_err());
        assert_eq!(fs::read_link(&file).unwrap(), elsewhere);
        assert_eq!(fs::read_to_string(&elsewhere).unwrap(), "keep");
    }
    #[test]
    fn set_up_agents_installs_nothing_when_the_folder_changed_since_it_was_shown() {
        let home = tempfile::tempdir().unwrap();
        let h = home.path();
        assert!(install_agents(h, "~/Library/Application Support/Work/.pi/agent").is_err());
        assert!(!h.join(".pi").exists() && !h.join(".agents").exists());
    }
    #[test]
    fn setup_remembers_the_folder_named_and_forgets_it_with_default() {
        let home = tempfile::tempdir().unwrap();
        let h = home.path();
        let agent = h.join("other/.pi/agent");
        fs::create_dir_all(&agent).unwrap();
        let dir = agent.to_str().unwrap();
        // A dry run remembers nothing.
        setup(h, &["setup", "--pi", "--dry-run", "--agent-dir", dir]).unwrap();
        assert_eq!(remembered(h), None);
        setup(h, &["setup", "--pi", "--agent-dir", dir]).unwrap();
        assert_eq!(remembered(h), Some(fs::canonicalize(&agent).unwrap()));
        // The next run, and doctor, find it without being told.
        let (value, _) = setup(h, &["setup", "--pi", "--dry-run"]).unwrap();
        assert_eq!(value["agentDir"]["from"], "remembered");
        assert_eq!(value["results"][0]["state"], "current");
        assert_eq!(agent_setup(h).folder.from, Origin::Remembered);
        let (value, _) = setup(h, &["setup", "--pi", "--agent-dir", "default"]).unwrap();
        assert_eq!(value["agentDir"]["forgotten"], true);
        assert_eq!(remembered(h), None);
        assert!(same_files(&h.join(".pi/agent/extensions/sidelit"), PI));
        // The extension in the other folder is left where it is.
        assert!(same_files(&agent.join("extensions/sidelit"), PI));
    }
    #[test]
    fn set_up_agents_says_each_state_and_installs_only_what_is_missing_or_older() {
        let home = tempfile::tempdir().unwrap();
        let h = home.path();
        let state_of = |id: &str| {
            agent_setup(h)
                .places
                .iter()
                .find(|p| p.id == id)
                .map(|p| p.state)
        };
        let setup_now = agent_setup(h);
        assert_eq!(
            setup_now.places.iter().map(|p| p.id).collect::<Vec<_>>(),
            ["pi", "skill"]
        );
        assert!(!setup_now.claude);
        assert_eq!(setup_now.places[0].path, "~/.pi/agent/extensions/sidelit");
        assert_eq!(setup_now.folder.path, "~/.pi/agent");
        assert_eq!(state_of("pi"), Some("missing"));
        // Claude Code gets a row once ~/.claude exists.
        fs::create_dir(h.join(".claude")).unwrap();
        assert!(agent_setup(h).claude);
        assert_eq!(state_of("claude"), Some("missing"));
        // A skill of the person's own for Claude Code.
        let claude = h.join(".claude/skills/sidelit");
        fs::create_dir_all(&claude).unwrap();
        fs::write(claude.join("SKILL.md"), "mine").unwrap();
        assert_eq!(state_of("claude"), Some("yours"));
        let done = install_agents(h, "~/.pi/agent").unwrap();
        let by = |id: &str| done.places.iter().find(|p| p.id == id).unwrap();
        assert_eq!(
            (by("pi").state, by("pi").outcome),
            ("current", Some("installed"))
        );
        assert_eq!(
            (by("skill").state, by("skill").outcome),
            ("current", Some("installed"))
        );
        assert_eq!((by("claude").state, by("claude").outcome), ("yours", None));
        assert_eq!(fs::read_to_string(claude.join("SKILL.md")).unwrap(), "mine");
        // An older Sidelit's package: setup's own link to a package nobody changed, which is updated.
        let pi = h.join(".pi/agent/extensions/sidelit");
        fs::remove_file(&pi).unwrap();
        install(h, &pi, "pi", &[("index.ts", "older")], false).unwrap();
        assert_eq!(state_of("pi"), Some("older"));
        let done = install_agents(h, "~/.pi/agent").unwrap();
        let pi_place = done.places.iter().find(|p| p.id == "pi").unwrap();
        assert_eq!(
            (pi_place.state, pi_place.outcome),
            ("current", Some("updated"))
        );
        // An older package someone changed is theirs.
        fs::remove_file(&pi).unwrap();
        install(h, &pi, "pi", &[("index.ts", "older")], false).unwrap();
        fs::write(pi.join("index.ts"), "changed").unwrap();
        assert_eq!(state_of("pi"), Some("yours"));
        let done = install_agents(h, "~/.pi/agent").unwrap();
        assert_eq!(done.places[0].outcome, None);
        assert_eq!(fs::read_to_string(pi.join("index.ts")).unwrap(), "changed");
        // Nothing to do changes nothing.
        let again = install_agents(h, "~/.pi/agent").unwrap();
        assert!(again
            .places
            .iter()
            .all(|p| p.outcome.is_none() && p.error.is_none()));
    }
    #[test]
    fn setup_preserves_extra_files_in_managed_installations() {
        let home = tempfile::tempdir().unwrap();
        let dest = home.path().join("extensions/sidelit");
        install(home.path(), &dest, "pi", &[("index.ts", "first")], false).unwrap();
        fs::create_dir(dest.join("custom")).unwrap();
        fs::write(dest.join("custom/config.json"), "{}").unwrap();
        assert_eq!(
            install(home.path(), &dest, "pi", &[("index.ts", "second")], false).unwrap()["status"],
            "conflict"
        );
        assert_eq!(fs::read_to_string(dest.join("index.ts")).unwrap(), "first");
        assert!(dest.join("custom/config.json").is_file());
    }

    fn fixture(name: &str) -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../tests/fixtures/compat/0.12/integrations")
            .join(name)
    }

    // Written by 0.12's own `remember`, in the commit that added tests/fixtures/compat. Format 1 is the whole file
    // being one absolute path; it has no room for a version, so a later format would use a file of another name.
    #[test]
    fn the_agent_folder_0_12_remembered_is_read() {
        let home = tempfile::tempdir().unwrap();
        let file = remembered_file(home.path());
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::copy(fixture("pi-agent-folder"), &file).unwrap();
        assert_eq!(
            remembered(home.path()),
            Some(PathBuf::from("/Users/someone/work/pi-agent"))
        );
    }

    // A package installed by 0.12 has a manifest with no `.format`, and setup still knows it as its own.
    #[test]
    fn a_package_0_12_installed_is_still_setups_and_a_newer_ones_is_left_alone() {
        let home = tempfile::tempdir().unwrap();
        let h = home.path();
        let pi = h.join(".pi/agent/extensions/sidelit");
        install(h, &pi, "pi", &[("index.ts", "older")], false).unwrap();
        let package = fs::read_link(&pi).unwrap();
        let manifest = package.join(".sidelit.json");
        let written: Value = serde_json::from_slice(&fs::read(&manifest).unwrap()).unwrap();
        assert_eq!(written[".format"], 1);
        let mut old = written.clone();
        old.as_object_mut().unwrap().remove(".format");
        fs::write(&manifest, old.to_string()).unwrap();
        assert!(unmodified_package(&package));
        assert_eq!(state(h, &pi, PI), "older");
        // The real 0.12 manifest names exactly the files 0.12 shipped.
        let shipped: Value =
            serde_json::from_slice(&fs::read(fixture("package-manifest.json")).unwrap()).unwrap();
        assert!(shipped.get(".format").is_none());
        assert_eq!(
            shipped.as_object().unwrap().keys().collect::<Vec<_>>(),
            ["README.md", "index.ts", "protocol.ts"]
        );
        let mut newer = written.clone();
        newer[".format"] = 2.into();
        fs::write(&manifest, newer.to_string()).unwrap();
        assert!(!unmodified_package(&package));
        assert_eq!(state(h, &pi, PI), "yours");
        let mut later = written;
        later[".later"] = true.into();
        fs::write(&manifest, later.to_string()).unwrap();
        assert!(
            unmodified_package(&package),
            "a field it does not know is passed over"
        );
    }

    /// Runs setup, doctor, and sessions as a person would in each case COMPATIBILITY.md names, and holds every
    /// `--json` shape and exit code there to what they print and return.
    #[cfg(unix)]
    #[test]
    fn the_command_prints_and_returns_what_compatibility_md_says() {
        use crate::documented::{assert_shape, exit_codes};
        use std::collections::{BTreeMap, BTreeSet};
        let home = tempfile::tempdir().unwrap();
        let home = fs::canonicalize(home.path()).unwrap();
        fs::create_dir_all(home.join(".claude")).unwrap();
        let other = home.join("work/pi-agent");
        fs::create_dir_all(&other).unwrap();
        let project = home.join("project");
        fs::create_dir_all(&project).unwrap();
        let run = |args: &[&str]| -> (Value, i32) {
            let args: Vec<String> = args.iter().map(|a| a.to_string()).collect();
            match run_in(&args, &home, &home) {
                Ok(done) => done,
                Err(error) => (error_json(&error), 2),
            }
        };
        let mut codes: BTreeMap<&str, BTreeSet<i32>> = Default::default();
        let mut outputs: BTreeMap<&str, Vec<Value>> = Default::default();
        let mut keep = |name: &'static str, (value, code): (Value, i32), expected: i32| {
            assert_eq!(code, expected, "{name}: {value:#}");
            codes.entry(name).or_default().insert(code);
            outputs
                .entry(if code == 2 { "error" } else { name })
                .or_default()
                .push(value);
        };
        keep("setup", run(&["setup", "--dry-run", "--json"]), 0);
        keep("setup", run(&["setup", "--json"]), 0);
        keep(
            "setup",
            run(&["setup", "--agent-dir", "work/pi-agent", "--json"]),
            0,
        );
        keep(
            "setup",
            run(&["setup", "--agent-dir", "default", "--pi", "--json"]),
            0,
        );
        let skill = home.join(".agents/skills/sidelit");
        let resource = fs::canonicalize(&skill).unwrap();
        fs::remove_file(&skill).unwrap();
        fs::create_dir(&skill).unwrap();
        fs::write(skill.join("SKILL.md"), "mine").unwrap();
        keep("setup", run(&["setup", "--skill", "--json"]), 1);
        assert!(resource.exists());
        keep("setup", run(&["setup", "--bogus", "--json"]), 2);
        // Claude Code's plan hook: added, then a settings file it leaves alone, and never with other setup.
        keep("setup", run(&["setup", "--claude-hook", "--json"]), 0);
        fs::write(home.join(".claude/settings.json"), "{ // mine\n}").unwrap();
        keep("setup", run(&["setup", "--claude-hook", "--json"]), 1);
        fs::write(home.join(".claude/settings.json"), "{}\n").unwrap();
        keep(
            "setup",
            run(&["setup", "--claude-hook", "--pi", "--json"]),
            2,
        );
        // Requests to Claude Code: a choice of their own, added beside the plan hook and taken out alone. Setup knows
        // its entries by a program named sidelit, which this test's own binary is not.
        let app = home.join("Sidelit.app/Contents/MacOS");
        fs::create_dir_all(&app).unwrap();
        fs::write(app.join("sidelit"), "").unwrap();
        let run = |args: &[&str]| -> (Value, i32) {
            let args: Vec<String> = args.iter().map(|a| a.to_string()).collect();
            match run_with(&args, &home, &home, &app.join("sidelit")) {
                Ok(done) => done,
                Err(error) => (error_json(&error), 2),
            }
        };
        keep("setup", run(&["setup", "--claude-hook", "--json"]), 0);
        let (added, code) = run(&["setup", "--claude-requests", "--json"]);
        assert_eq!(added["results"][0]["component"], "claudeRequests");
        assert_eq!(added["results"][0]["status"], "installed");
        keep("setup", (added, code), 0);
        let doctor = run(&["doctor", "--project", "project", "--json"]).0;
        assert_eq!(doctor["integrations"]["claudeRequests"]["state"], "current");
        assert_eq!(doctor["integrations"]["claudeHook"]["state"], "current");
        let (removed, code) = run(&["setup", "--claude-requests", "--remove", "--json"]);
        assert_eq!(removed["results"][0]["status"], "removed");
        keep("setup", (removed, code), 0);
        let doctor = run(&["doctor", "--project", "project", "--json"]).0;
        assert_eq!(doctor["integrations"]["claudeRequests"]["state"], "missing");
        assert_eq!(doctor["integrations"]["claudeHook"]["state"], "current");
        for alone in [
            &["setup", "--claude-requests", "--claude-hook", "--json"][..],
            &["setup", "--claude-requests", "--skill", "--json"],
            &["doctor", "--claude-requests", "--json"],
        ] {
            keep("setup", run(alone), 2);
        }
        keep(
            "setup",
            run(&["setup", "--claude-hook", "--remove", "--json"]),
            0,
        );
        // A remembered folder that has gone.
        remember(&home, Some(&other)).unwrap();
        fs::remove_dir_all(&other).unwrap();
        keep(
            "doctor",
            run(&["doctor", "--project", "project", "--json"]),
            1,
        );
        keep(
            "doctor",
            run(&["doctor", "--project", "nowhere", "--json"]),
            2,
        );
        keep(
            "sessions",
            run(&["sessions", "--project", "project", "--json"]),
            0,
        );
        keep("sessions", run(&["sessions", "--pi", "--json"]), 2);
        {
            let _pi = crate::agents::tests::StandIn::start(
                "documented",
                json!({"projectRoot": project, "protocol": 1, "oldestProtocol": 1, "answers": true}),
                2,
            );
            keep(
                "doctor",
                run(&["doctor", "--project", "project", "--json"]),
                0,
            );
            keep(
                "sessions",
                run(&["sessions", "--project", "project", "--json"]),
                0,
            );
        }
        if std::env::var_os("SIDELIT_PRINT_DOCUMENTED").is_some() {
            for (name, values) in &outputs {
                for value in values {
                    eprintln!("== {name}\n{value:#}");
                }
            }
        }
        for name in ["setup", "doctor", "sessions", "error"] {
            assert_shape(&format!("sidelit {name}"), &outputs[name]);
        }
        for command in ["setup", "doctor", "sessions"] {
            assert_eq!(
                codes[command],
                exit_codes(&format!("sidelit {command}")),
                "the exit codes of sidelit {command}"
            );
        }
    }
}
