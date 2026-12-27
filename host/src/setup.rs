//! `sidelit-host setup` installs the agent skill on this machine, and `sidelit-host doctor` says
//! what is in place. Setup follows the app's own rules (`src-tauri/src/integrations.rs`): the
//! functions between the markers below are copied from there unchanged, and a test holds them to
//! it, so a skill installed by either one is recognized by the other and a custom installation is
//! never replaced. Neither command names a document.
use crate::{local, waiting};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    env,
    ffi::OsStr,
    fs,
    io::Write,
    path::{Path, PathBuf},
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

/// How Pi's agent folder was decided, as the app says it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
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
/// The host's setup takes no `--agent-dir`; the type is the app's, so the copied rule below reads the same.
#[allow(dead_code)]
pub enum Choice {
    Folder(PathBuf),
    Default,
}
pub struct AgentFolder {
    pub path: PathBuf,
    pub from: Origin,
    pub missing: Option<PathBuf>,
}
const REMEMBERED_LIMIT: u64 = 4096;

// Copied from src-tauri/src/integrations.rs; keep identical.
fn remembered_file(home: &Path) -> PathBuf {
    base(home).join("integrations/pi-agent-folder")
}
fn remembered_in(file: &Path) -> Option<PathBuf> {
    let bytes = crate::files::read_bytes(file, REMEMBERED_LIMIT).ok()?;
    let path = PathBuf::from(String::from_utf8(bytes).ok()?);
    path.is_absolute().then_some(path)
}
fn remembered(home: &Path) -> Option<PathBuf> {
    remembered_in(&remembered_file(home))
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
fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn base(home: &Path) -> PathBuf {
    if cfg!(target_os = "macos") {
        home.join("Library/Application Support/Sidelit")
    } else {
        home.join(".local/share/sidelit")
    }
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
// End of the copy.

fn home() -> Result<PathBuf> {
    env::var_os("HOME")
        .map(PathBuf::from)
        .filter(|home| home.is_absolute())
        .ok_or("HOME is not set".into())
}

fn skill_path(home: &Path) -> PathBuf {
    home.join(".agents/skills/sidelit")
}

/// Pi's agent folder, by the app's rule: `PI_CODING_AGENT_DIR`, the folder the app's setup remembers, then
/// `~/.pi/agent`, which is Pi's own default on Linux as on macOS.
fn agent_folder(home: &Path, environment: Option<std::ffi::OsString>) -> AgentFolder {
    agent_folder_in(home, None, environment)
}

/// Where the Pi extension goes in that folder, as the app puts it, and whether to install it there: only when the
/// folder exists, so a machine without Pi gets no `~/.pi`.
fn pi_place(folder: &AgentFolder) -> (PathBuf, bool) {
    (
        folder.path.join("extensions/sidelit"),
        fs::metadata(&folder.path).is_ok_and(|m| m.is_dir()),
    )
}

/// Where each agent finds the skill: one link per place, all to the same package. Codex and Pi read
/// `~/.agents/skills` (Codex's binary names it as its user skills folder; Pi's docs/skills.md says
/// so). Claude Code reads `~/.claude/skills` and not `~/.agents/skills`, so it gets its own link,
/// only when `~/.claude` already exists. Returns (agents, link, whether to install there).
fn skill_places(home: &Path) -> Vec<(&'static str, PathBuf, bool)> {
    vec![
        ("Codex and Pi", skill_path(home), true),
        (
            "Claude Code",
            home.join(".claude/skills/sidelit"),
            fs::metadata(home.join(".claude")).is_ok_and(|m| m.is_dir()),
        ),
    ]
}

/// Where the install script puts each version, and where it links them.
fn versions(home: &Path) -> PathBuf {
    home.join(".local/share/sidelit/host")
}

fn bin(home: &Path) -> PathBuf {
    home.join(".local/bin")
}

const LINKS: [&str; 2] = ["sidelit-host", "sidelit"];

/// Asks the running host, if any, for its version, how many apps it has, its process id, and whether it runs in the
/// background. Read only.
fn status() -> Value {
    let mut status = socket_status();
    // A host in the background that the socket no longer reaches: a plain `serve` took the socket over.
    if let local::Behind::Host(pid) = local::behind() {
        if status["pid"].as_u64() != Some(pid as u64) {
            status["unreached"] = json!(pid);
        }
    }
    status
}

fn socket_status() -> Value {
    match local::send(&json!({"v": 1, "op": "status"})) {
        local::Outcome::Answer(answer) if answer["apps"].is_u64() => {
            // A host from before `--detach` says neither of the last two.
            let pid = answer["pid"].as_u64().filter(|&pid| pid > 1);
            let detached = answer["detached"].as_bool();
            json!({"running": true, "version": answer["version"], "apps": answer["apps"], "pid": pid, "detached": detached, "tailnet": answer["tailnet"]})
        }
        // A host from before `status` answers bad_request: it runs, but cannot say more.
        local::Outcome::Answer(_) => {
            json!({"running": true, "version": null, "apps": null, "pid": null, "detached": null})
        }
        local::Outcome::NoHost => json!({"running": false}),
        local::Outcome::NotPrivate => {
            json!({"running": null, "problem": "the host's socket folder is not private to you"})
        }
        local::Outcome::NoAnswer => json!({"running": null, "problem": NO_ANSWER}),
    }
}

const NO_ANSWER: &str = "a host is listening but did not answer";

/// Where the running host runs and how to stop it, for doctor's text.
fn running_how(status: &Value) -> Option<String> {
    if status["problem"] == NO_ANSWER {
        // It holds the socket, so stop finds it.
        return Some("To stop it: sidelit-host stop.".to_string());
    }
    if status["running"] != true {
        return None;
    }
    Some(match (status["pid"].as_u64(), status["detached"].as_bool()) {
        (Some(pid), Some(true)) => format!(
            "It runs in the background, as process {pid}, with no terminal or tab. To stop it: sidelit-host stop. The Sidelit app starts it again when it connects."
        ),
        (Some(pid), _) => format!(
            "It runs as process {pid}, in the terminal or Rex tab that started it. To stop it, close that, or: sidelit-host stop."
        ),
        _ => "To stop it: sidelit-host stop.".to_string(),
    })
}

fn unreached(pid: u64) -> String {
    format!(
        "A Sidelit host is running in the background, as process {pid}, that the socket no longer reaches; the Sidelit app cannot start another while it runs. To stop it: sidelit-host stop."
    )
}

fn running_note(status: &Value) -> Option<String> {
    let version = status["version"].as_str()?;
    (version != env!("CARGO_PKG_VERSION")).then(|| {
        format!("The Sidelit host running now is version {version}. It keeps running that version until it is restarted.")
    })
}

fn flags(args: &[String], allowed: &[&str]) -> Result<Vec<String>> {
    for arg in args {
        if !allowed.contains(&arg.as_str()) {
            return Err(format!(
                "unknown option for this command; it takes {}",
                allowed.join(", ")
            ));
        }
    }
    Ok(args.to_vec())
}

fn setup_report(
    home: &Path,
    dry: bool,
    status: &Value,
    pi_dir: Option<std::ffi::OsString>,
) -> Result<(Value, i32)> {
    let mut results = vec![];
    let mut notes = vec![];
    for (agents, path, present) in skill_places(home) {
        if !present {
            notes.push(format!(
                "{agents}: not set up on this machine, so the skill was not linked at {}.",
                path.display()
            ));
            continue;
        }
        // The same name for every place, so every link points to the one package.
        let mut result = install(home, &path, "skill", SKILL, dry)?;
        result["agents"] = json!(agents);
        results.push(result);
    }
    // The extension that lets the app's requests reach Pi here, through this host.
    let folder = agent_folder(home, pi_dir);
    let (pi_path, pi_present) = pi_place(&folder);
    if pi_present {
        let mut result = install(home, &pi_path, "pi", PI, dry)?;
        result["agents"] = json!("Pi");
        result["agentDir"] = json!({"path": folder.path, "from": folder.from.words()});
        results.push(result);
    } else {
        notes.push(format!(
            "Pi: no agent folder at {}, so the Pi extension was not installed. If Pi keeps it elsewhere, set PI_CODING_AGENT_DIR to that folder and run setup again.",
            folder.path.display()
        ));
    }
    let code = if results.iter().any(|r| r["status"] == "conflict") {
        1
    } else {
        0
    };
    if pi_present {
        notes.push("In each Pi session already running on this machine, run /reload so it loads the extension, then /sidelit-status. Setup never types into a terminal.".to_string());
    }
    notes.extend([
        "Nothing else was changed. Agents find the skill the next time they load their skills."
            .to_string(),
    ]);
    notes.extend(running_note(status));
    Ok((
        json!({"schemaVersion": 1, "version": env!("CARGO_PKG_VERSION"), "dryRun": dry, "results": results, "notes": notes}),
        code,
    ))
}

/// Claude Code's settings file, and the command the plan hook entry runs: this program, through the `sidelit` link
/// when that leads here.
fn claude_hook(home: &Path) -> Result<(PathBuf, String)> {
    let exe = env::current_exe().map_err(|e| e.to_string())?;
    let file =
        crate::hooks::claude_folder(home, env::var_os("CLAUDE_CONFIG_DIR")).join("settings.json");
    Ok((
        file,
        crate::hooks::command_line(&crate::hooks::program(home, &exe))?,
    ))
}

/// Whether this machine's entries for requests to Claude Code are on in Claude Code's settings, read once.
pub fn requests_on() -> bool {
    let Ok((file, command)) = home().and_then(|home| claude_hook(&home)) else {
        return false;
    };
    crate::hooks::switch_state(crate::hooks::Switch::Requests, &file, &command).state == "current"
}

/// What doctor says of Claude Code's plan hook. The app's words, but where they say setup points the entry at this
/// program: here plain `sidelit-host setup` never touches Claude Code's settings, so the command that does is named.
fn plans_words(state: &str) -> &'static str {
    match state {
        "broken" => "on, but the Sidelit it runs is gone; sidelit-host setup --claude-hook points it at this one",
        state => crate::hooks::state_words(state),
    }
}

/// What doctor says of requests to Claude Code, by the same rule.
fn requests_words(state: &str) -> &'static str {
    match state {
        "broken" => "on, but some of its entries are missing or run a Sidelit that is gone; sidelit-host setup --claude-requests mends them",
        state => crate::hooks::switch_state_words(crate::hooks::Switch::Requests, state),
    }
}

/// For requests, the sentence saying their folder cannot be used, naming it when it can be named: the app's words
/// (`integrations.rs`'s `folder_note`).
fn folder_note() -> Option<String> {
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

/// `sidelit-host setup --claude-hook [--remove] [--dry-run] [--json]`, or the same with `--claude-requests`: adds or
/// takes out the one thing the person named in Claude Code's settings, and nothing else. Exit 1 when the file was
/// left alone.
fn setup_claude_hook(
    switch: crate::hooks::Switch,
    home: &Path,
    dry: bool,
    removing: bool,
) -> Result<(Value, i32)> {
    let (file, command) = claude_hook(home)?;
    let result = crate::hooks::switch_setup_result(switch, &file, &command, dry, removing);
    let code = if result["status"] == "conflict" { 1 } else { 0 };
    let mut notes = vec![
        "Claude Code reads the change in sessions it starts from now on. Nothing else was changed."
            .to_string(),
    ];
    // Requests are passed on by the host that runs, which must be one that can: an older one keeps its version.
    if switch == crate::hooks::Switch::Requests && !removing {
        notes.extend(running_note(&status()).map(|note| format!("{note} To stop it: sidelit-host stop; the Sidelit app starts this one when it next connects.")));
    }
    Ok((
        json!({"schemaVersion": 1, "version": env!("CARGO_PKG_VERSION"), "dryRun": dry, "results": [result], "notes": notes}),
        code,
    ))
}

/// `sidelit-host setup [--dry-run] [--json]`: installs the skill and nothing else; with `--claude-hook`, only the
/// plan hook; with `--claude-requests`, only the entries for requests from Sidelit to Claude Code on this machine.
pub fn setup(args: &[String]) -> i32 {
    let mut options = args.to_vec();
    let mut owner = None;
    if let Some(i) = options.iter().position(|s| s.starts_with("--owner-id=")) {
        owner = options.remove(i)["--owner-id=".len()..]
            .parse::<i64>()
            .ok()
            .filter(|id| *id > 0);
        if owner.is_none()
            || !options.iter().any(|s| s == "--tailnet")
            || options.iter().any(|s| s == "--remove")
        {
            return fail(
                "--owner-id=NUMBER requires --tailnet and a positive Tailscale user ID",
                false,
            );
        }
    }
    let args = &options;
    let args = match flags(
        args,
        &[
            "--dry-run",
            "--json",
            "--claude-hook",
            "--claude-requests",
            "--tailnet",
            "--remove",
        ],
    ) {
        Ok(args) => args,
        Err(error) => return fail(&error, false),
    };
    let as_json = args.iter().any(|a| a == "--json");
    let dry = args.iter().any(|a| a == "--dry-run");
    let hook = args.iter().any(|a| a == "--claude-hook");
    let requests = args.iter().any(|a| a == "--claude-requests");
    let removing = args.iter().any(|a| a == "--remove");
    let tailnet = args.iter().any(|a| a == "--tailnet");
    if tailnet {
        if hook || requests {
            return fail(
                "--tailnet is its own choice; run it without --claude-hook or --claude-requests",
                as_json,
            );
        }
        return crate::tailnet::setup(owner, removing, dry, as_json, &status());
    }
    if removing && !hook && !requests {
        return fail(
            "--remove takes out what Sidelit added; use it with --claude-hook, --claude-requests, or --tailnet",
            as_json,
        );
    }
    if hook && requests {
        return fail(
            "--claude-hook and --claude-requests are separate choices; run each on its own",
            as_json,
        );
    }
    if hook || requests {
        // Only the switch the person chose by name.
        let switch = if hook {
            crate::hooks::Switch::Plans
        } else {
            crate::hooks::Switch::Requests
        };
        return match home().and_then(|home| setup_claude_hook(switch, &home, dry, removing)) {
            Ok((value, code)) => {
                if as_json {
                    println!("{}", serde_json::to_string_pretty(&value).unwrap());
                } else {
                    for item in value["results"].as_array().into_iter().flatten() {
                        println!("{}", crate::hooks::setup_words(item));
                    }
                    for note in value["notes"].as_array().into_iter().flatten() {
                        println!("{}", note.as_str().unwrap_or(""));
                    }
                }
                code
            }
            Err(error) => fail(&error, as_json),
        };
    }
    let report = home()
        .and_then(|home| setup_report(&home, dry, &status(), env::var_os("PI_CODING_AGENT_DIR")));
    match report {
        Ok((value, code)) => {
            if as_json {
                println!("{}", serde_json::to_string_pretty(&value).unwrap());
            } else {
                println!(
                    "Sidelit host {} setup{}",
                    env!("CARGO_PKG_VERSION"),
                    if dry {
                        " (dry run: nothing changed)"
                    } else {
                        ""
                    }
                );
                for item in value["results"].as_array().into_iter().flatten() {
                    let what = if item["component"] == "pi" {
                        "Pi extension".to_string()
                    } else {
                        format!("skill for {}", item["agents"].as_str().unwrap_or(""))
                    };
                    println!(
                        "{what}: {} — {}",
                        item["status"].as_str().unwrap_or(""),
                        item["path"].as_str().unwrap_or("")
                    );
                    if let (Some(files), "installed") = (
                        item["resource"].as_str(),
                        item["status"].as_str().unwrap_or(""),
                    ) {
                        println!("  Its files are kept in {files}");
                    }
                    if let Some(error) = item["error"].as_str() {
                        println!("  {error}");
                    }
                }
                for note in value["notes"].as_array().into_iter().flatten() {
                    println!("{}", note.as_str().unwrap_or(""));
                }
            }
            code
        }
        Err(error) => fail(&error, as_json),
    }
}

fn fail(error: &str, as_json: bool) -> i32 {
    if as_json {
        println!("{}", json!({"schemaVersion": 1, "error": error}));
    } else {
        eprintln!("sidelit-host: {error}");
    }
    2
}

fn link(home: &Path, name: &str, this: Option<&Path>) -> Value {
    let path = bin(home).join(name);
    let Ok(meta) = fs::symlink_metadata(&path) else {
        return json!({"path": path, "status": "missing"});
    };
    let Ok(target) = fs::read_link(&path) else {
        let found = if meta.is_dir() { "a folder" } else { "a file" };
        return json!({"path": path, "status": "foreign", "found": found});
    };
    let version = target
        .strip_prefix(versions(home))
        .ok()
        .filter(|rest| rest.components().count() == 2 && rest.ends_with("sidelit-host"))
        .and_then(|rest| rest.parent())
        .map(|v| v.to_string_lossy().into_owned());
    let Some(version) = version else {
        return json!({"path": path, "status": "foreign", "found": "a link to somewhere else", "target": target});
    };
    let resolved = fs::canonicalize(&path).ok();
    let status = if resolved.is_none() {
        "broken"
    } else if this.is_some() && resolved.as_deref() == this {
        "this"
    } else {
        "other"
    };
    json!({"path": path, "status": status, "target": target, "version": version})
}

/// The first `sidelit` on PATH, as a shell would find it.
fn on_path(path_var: Option<&OsStr>) -> Option<PathBuf> {
    use std::os::unix::fs::PermissionsExt;
    env::split_paths(path_var?)
        .filter(|dir| dir.is_absolute())
        .map(|dir| dir.join("sidelit"))
        .find(|candidate| {
            fs::metadata(candidate)
                .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
        })
}

/// The skill's state for each agent.
fn skill_status(home: &Path) -> Value {
    Value::Array(
        skill_places(home)
            .into_iter()
            .map(|(agents, path, present)| {
                let mut state = skill_state(home, path);
                if !present {
                    state["status"] = json!("no_agent");
                }
                state["agents"] = json!(agents);
                state
            })
            .collect(),
    )
}

fn skill_state(home: &Path, path: PathBuf) -> Value {
    installed_state(home, path, SKILL)
}

/// The Pi extension's state in Pi's agent folder, and how many Pi sessions of this user are running here: a count,
/// with nothing about them.
fn pi_status(home: &Path, folder: &AgentFolder, sessions: usize) -> Value {
    let (path, present) = pi_place(folder);
    let mut state = installed_state(home, path, PI);
    if !present {
        state["status"] = json!("no_agent");
    }
    json!({"agentDir": {"path": folder.path, "from": folder.from.words(), "rememberedMissing": folder.missing}, "extension": state, "sessions": sessions})
}

fn installed_state(home: &Path, path: PathBuf, files: &[(&str, &str)]) -> Value {
    let status = if same_files(&path, files) {
        "current"
    } else if fs::symlink_metadata(&path).is_err() {
        "missing"
    } else if fs::read_link(&path).is_ok_and(|p| {
        p.parent() == Some(base(home).join("integrations").as_path()) && unmodified_package(&p)
    }) {
        "other_version"
    } else {
        "custom"
    };
    json!({"path": path, "status": status})
}

fn doctor_report(
    home: &Path,
    this: Option<&Path>,
    path_var: Option<&OsStr>,
    host: Value,
) -> (Value, i32) {
    let ready = host["running"] == true && host["apps"].as_u64().is_some_and(|n| n > 0);
    let links: serde_json::Map<String, Value> = LINKS
        .iter()
        .map(|name| (name.to_string(), link(home, name, this)))
        .collect();
    let first = on_path(path_var);
    let ours = bin(home).join("sidelit");
    let path = json!({
        "sidelit": first,
        "isLink": first.as_deref() == Some(ours.as_path()),
        "binOnPath": path_var.is_some_and(|p| env::split_paths(p).any(|d| d == bin(home))),
    });
    (
        json!({"schemaVersion": 1, "version": env!("CARGO_PKG_VERSION"), "executable": this, "host": host, "links": links, "path": path, "skill": skill_status(home)}),
        if ready { 0 } else { 1 },
    )
}

fn doctor_text(value: &Value) {
    println!("Sidelit host {} doctor", env!("CARGO_PKG_VERSION"));
    let host = &value["host"];
    if let Some(problem) = host["problem"].as_str() {
        println!("Host: unknown; {problem}.");
    } else if host["running"] != true && host["unreached"].is_u64() {
        println!("Host: not reached through this machine's socket.");
    } else if host["running"] != true {
        println!("Host: not running on this machine. The Sidelit app starts it when it connects.");
    } else {
        let version = host["version"].as_str().unwrap_or("an older version");
        match host["apps"].as_u64() {
            None => println!("Host: running, {version}."),
            Some(0) => println!("Host: running, version {version}; no Sidelit app is connected."),
            Some(1) => println!("Host: running, version {version}; 1 Sidelit app is connected."),
            Some(n) => {
                println!("Host: running, version {version}; {n} Sidelit apps are connected.")
            }
        }
    }
    if let Some(how) = running_how(host) {
        println!("  {how}");
    }
    if let Some(note) = running_note(host) {
        println!("  {note}");
    }
    if let Some(pid) = host["unreached"].as_u64() {
        println!("  {}", unreached(pid));
    }
    // A count only: the list is the person's, and their app shows it.
    let waiting = &value["waiting"];
    match waiting["count"].as_u64() {
        Some(0) => println!("Documents waiting: none."),
        Some(1) => {
            println!("Documents waiting: 1, kept until a Sidelit app connects and lists it.")
        }
        Some(n) => {
            println!("Documents waiting: {n}, kept until a Sidelit app connects and lists them.")
        }
        None => println!(
            "Documents waiting: unknown; {}.",
            waiting["problem"]
                .as_str()
                .unwrap_or("the list cannot be read")
        ),
    }
    for name in LINKS {
        let link = &value["links"][name];
        let path = link["path"].as_str().unwrap_or("");
        let version = link["version"].as_str().unwrap_or("");
        match link["status"].as_str().unwrap_or("") {
            "this" => println!("{path}: version {version}, this binary"),
            "other" => println!("{path}: version {version}, not this binary"),
            "broken" => println!("{path}: links to version {version}, which is missing"),
            "missing" => println!("{path}: missing"),
            _ => println!(
                "{path}: {}, not installed by Sidelit",
                link["found"].as_str().unwrap_or("something else")
            ),
        }
    }
    let path = &value["path"];
    let bin = Path::new(value["links"]["sidelit"]["path"].as_str().unwrap_or(""))
        .parent()
        .map(|p| p.display().to_string())
        .unwrap_or_default();
    match path["sidelit"].as_str() {
        _ if path["binOnPath"] != true => {
            println!("PATH: {bin} is not on PATH; run the commands by their full paths above.")
        }
        Some(found) if path["isLink"] != true => {
            println!("PATH: sidelit runs {found}, which comes before {bin}.")
        }
        Some(found) => println!("PATH: sidelit runs {found}."),
        None => println!("PATH: no sidelit command found."),
    }
    for skill in value["skill"].as_array().into_iter().flatten() {
        let agents = skill["agents"].as_str().unwrap_or("");
        let path = skill["path"].as_str().unwrap_or("");
        match skill["status"].as_str().unwrap_or("") {
            "current" => println!("Skill for {agents}: current, {path}"),
            "missing" => println!("Skill for {agents}: not installed; run sidelit-host setup."),
            "no_agent" => println!("Skill for {agents}: not set up on this machine."),
            "other_version" => println!(
                "Skill for {agents}: from another Sidelit version, {path}; run sidelit-host setup to update it."
            ),
            _ => println!(
                "Skill for {agents}: a custom installation, {path}; setup leaves it as it is."
            ),
        }
    }
    let pi = &value["pi"];
    if pi.is_object() {
        let path = pi["extension"]["path"].as_str().unwrap_or("");
        let folder = pi["agentDir"]["path"].as_str().unwrap_or("");
        match pi["extension"]["status"].as_str().unwrap_or("") {
            "current" => println!("Pi extension: current, {path}"),
            "missing" => println!("Pi extension: not installed; run sidelit-host setup, then /reload in Pi."),
            "no_agent" => println!("Pi extension: no Pi agent folder at {folder}."),
            "other_version" => println!(
                "Pi extension: from another Sidelit version, {path}; run sidelit-host setup, then /reload in Pi."
            ),
            _ => println!(
                "Pi extension: a custom installation, {path}; setup leaves it as it is."
            ),
        }
        match pi["sessions"].as_u64() {
            Some(1) => println!("Pi sessions: 1 running with the extension loaded."),
            Some(n) => println!("Pi sessions: {n} running with the extension loaded."),
            None => {}
        }
    }
    if value["tailnet"].is_object() {
        crate::tailnet::doctor_text(&value["tailnet"]);
    }
    let hook = &value["claudeHook"];
    if hook.is_object() {
        println!(
            "Claude Code plan hook: {}{}",
            hook["state"].as_str().map(plans_words).unwrap_or("unknown"),
            hook["reason"]
                .as_str()
                .map(|r| format!("; {r}"))
                .unwrap_or_default()
        );
        if let Some(note) = hook["note"].as_str() {
            println!("  {note}.");
        }
    }
    let requests = &value["claudeRequests"];
    if requests.is_object() {
        println!(
            "Claude Code requests: {}{}",
            requests["state"]
                .as_str()
                .map(requests_words)
                .unwrap_or("unknown"),
            requests["reason"]
                .as_str()
                .map(|r| format!("; {r}"))
                .unwrap_or_default()
        );
        if let Some(note) = requests["note"].as_str() {
            println!("  {note}.");
        }
    }
}

/// `sidelit-host doctor [--json]`: read only. Exit 0 when a host runs and an app is connected.
pub fn doctor(args: &[String]) -> i32 {
    let args = match flags(args, &["--json"]) {
        Ok(args) => args,
        Err(error) => return fail(&error, false),
    };
    let as_json = !args.is_empty();
    let home = match home() {
        Ok(home) => home,
        Err(error) => return fail(&error, as_json),
    };
    let this = env::current_exe().and_then(fs::canonicalize).ok();
    let path_var = env::var_os("PATH");
    let (mut value, code) = doctor_report(&home, this.as_deref(), path_var.as_deref(), status());
    value["waiting"] = match waiting::count(waiting::folder().as_deref()) {
        Ok(count) => json!({"count": count}),
        Err(problem) => json!({"count": null, "problem": problem}),
    };
    value["pi"] = pi_status(
        &home,
        &agent_folder(&home, env::var_os("PI_CODING_AGENT_DIR")),
        crate::pi::Sessions::default().count(),
    );
    let settings = claude_hook(&home);
    value["claudeHook"] = match &settings {
        Ok((file, command)) => crate::hooks::doctor_value(file, command),
        Err(error) => json!({"state": null, "reason": error}),
    };
    value["tailnet"] = crate::tailnet::doctor_value(&value["host"]);
    // What the host said of its listener is in `tailnet` now.
    if let Some(host) = value["host"].as_object_mut() {
        host.remove("tailnet");
    }
    value["claudeRequests"] = match &settings {
        Ok((file, command)) => {
            let mut requests =
                crate::hooks::switch_doctor_value(crate::hooks::Switch::Requests, file, command);
            if let Some(note) = folder_note() {
                requests["note"] = json!(note);
            }
            requests
        }
        Err(error) => json!({"state": null, "reason": error}),
    };
    if as_json {
        println!("{}", serde_json::to_string_pretty(&value).unwrap());
    } else {
        doctor_text(&value);
    }
    code
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ffi::OsString;
    use std::os::unix::fs::{symlink, PermissionsExt};

    /// The top-level function `name` as written in `source`, from `fn name(` to its closing brace.
    fn function<'a>(source: &'a str, name: &str) -> &'a str {
        let start = source
            .find(&format!("\nfn {name}("))
            .unwrap_or_else(|| panic!("fn {name} is missing"))
            + 1;
        let end = start + source[start..].find("\n}\n").unwrap() + 2;
        &source[start..end]
    }

    #[test]
    fn the_install_rules_are_the_apps() {
        let app = include_str!("../../src-tauri/src/integrations.rs");
        let ours = include_str!("setup.rs");
        for name in [
            "digest",
            "base",
            "private_directory",
            "same_files",
            "unmodified_package",
            "install",
            "remembered_file",
            "remembered_in",
            "remembered",
            "agent_folder_in",
        ] {
            assert_eq!(
                function(ours, name),
                function(app, name),
                "fn {name} differs from src-tauri/src/integrations.rs; copy it again"
            );
        }
        assert!(app.contains(
            r#"const SKILL: &[(&str, &str)] = &[("SKILL.md", include_str!("../../skills/sidelit/SKILL.md"))];"#
        ));
        assert!(app.contains(r#"let skill_path = home.join(".agents/skills/sidelit");"#));
        // The same extension files, under the same names, in the same place in Pi's agent folder.
        let pi = |source: &'static str| {
            let start = source.find("const PI: &[(&str, &str)] = &[").unwrap();
            &source[start..start + source[start..].find("\n];\n").unwrap()]
        };
        assert_eq!(pi(ours), pi(app));
        assert!(app.contains(r#"("pi", "pi", folder.join("extensions/sidelit"), PI)"#));
    }

    #[test]
    fn setup_installs_the_pi_extension_where_pi_keeps_its_agent_folder() {
        let none = json!({"running": false});
        // No Pi here: nothing is made for it.
        let home = tempfile::tempdir().unwrap();
        let home = home.path();
        let (value, _) = setup_report(home, false, &none, None).unwrap();
        assert!(value["results"]
            .as_array()
            .unwrap()
            .iter()
            .all(|r| r["component"] != "pi"));
        assert!(
            fs::symlink_metadata(home.join(".pi")).is_err(),
            "never makes ~/.pi"
        );
        assert!(value["notes"]
            .as_array()
            .unwrap()
            .iter()
            .any(|n| n.as_str().unwrap().starts_with("Pi: no agent folder")));
        // Pi's default folder.
        fs::create_dir_all(home.join(".pi/agent")).unwrap();
        let (dry, _) = setup_report(home, true, &none, None).unwrap();
        assert_eq!(dry["results"][1]["status"], "planned");
        assert!(fs::symlink_metadata(home.join(".pi/agent/extensions")).is_err());
        let (value, code) = setup_report(home, false, &none, None).unwrap();
        assert_eq!(code, 0);
        let pi = &value["results"][1];
        assert_eq!(
            (pi["component"].as_str(), pi["status"].as_str()),
            (Some("pi"), Some("installed"))
        );
        for (name, content) in PI {
            assert_eq!(
                fs::read_to_string(home.join(".pi/agent/extensions/sidelit").join(name)).unwrap(),
                *content
            );
        }
        let folder = agent_folder(home, None);
        assert_eq!(
            pi_status(home, &folder, 2)["extension"]["status"],
            "current"
        );
        assert_eq!(pi_status(home, &folder, 2)["sessions"], 2);
        // PI_CODING_AGENT_DIR is honoured, and a custom extension there is kept.
        let elsewhere = home.join("pi-agent");
        fs::create_dir_all(elsewhere.join("extensions/sidelit")).unwrap();
        fs::write(elsewhere.join("extensions/sidelit/index.ts"), "mine").unwrap();
        let (kept, code) =
            setup_report(home, false, &none, Some(elsewhere.clone().into())).unwrap();
        assert_eq!(code, 1);
        assert_eq!(kept["results"][1]["status"], "conflict");
        assert_eq!(
            fs::read_to_string(elsewhere.join("extensions/sidelit/index.ts")).unwrap(),
            "mine"
        );
        let there = agent_folder(home, Some(elsewhere.into()));
        assert_eq!(there.from, Origin::Environment);
        assert_eq!(pi_status(home, &there, 0)["extension"]["status"], "custom");
    }

    fn walk(root: &Path) -> Vec<String> {
        let mut found = vec![];
        let mut stack = vec![root.to_path_buf()];
        while let Some(dir) = stack.pop() {
            for entry in fs::read_dir(&dir).unwrap().flatten() {
                let path = entry.path();
                found.push(
                    path.strip_prefix(root)
                        .unwrap()
                        .to_string_lossy()
                        .into_owned(),
                );
                if entry.file_type().unwrap().is_dir() {
                    stack.push(path);
                }
            }
        }
        found
    }

    #[test]
    fn setup_installs_the_skill_once_and_keeps_a_custom_one() {
        let home = tempfile::tempdir().unwrap();
        let home = home.path();
        let none = json!({"running": false});
        let (dry, code) = setup_report(home, true, &none, None).unwrap();
        assert_eq!(
            (dry["results"][0]["status"].as_str(), code),
            (Some("planned"), 0)
        );
        assert!(walk(home).is_empty(), "a dry run changes nothing");
        let (first, code) = setup_report(home, false, &none, None).unwrap();
        assert_eq!(
            (first["results"][0]["status"].as_str(), code),
            (Some("installed"), 0)
        );
        assert_eq!(
            fs::read_to_string(skill_path(home).join("SKILL.md")).unwrap(),
            SKILL[0].1
        );
        assert_eq!(skill_status(home)[0]["status"], "current");
        let (again, _) = setup_report(home, false, &none, None).unwrap();
        assert_eq!(again["results"][0]["status"], "current");
        // The skill's link and its package, and nothing else in the home folder.
        // The package's folder differs by system (see `base`), so name it from there.
        let packages = base(home).join("integrations");
        let packages = packages.strip_prefix(home).unwrap();
        for made in walk(home) {
            let made = Path::new(&made);
            assert!(
                made.starts_with(".agents/skills")
                    || made.starts_with(packages)
                    || Path::new(".agents").starts_with(made)
                    || packages.starts_with(made),
                "{}",
                made.display()
            );
        }

        // An edited copy is a custom installation: reported, never replaced.
        let custom = tempfile::tempdir().unwrap();
        let custom = custom.path();
        fs::create_dir_all(skill_path(custom)).unwrap();
        fs::write(skill_path(custom).join("SKILL.md"), "mine").unwrap();
        let (kept, code) = setup_report(custom, false, &none, None).unwrap();
        assert_eq!(
            (kept["results"][0]["status"].as_str(), code),
            (Some("conflict"), 1)
        );
        assert_eq!(
            fs::read_to_string(skill_path(custom).join("SKILL.md")).unwrap(),
            "mine"
        );
        assert_eq!(skill_status(custom)[0]["status"], "custom");
        assert!(fs::symlink_metadata(base(custom)).is_err(), "made nothing");
    }

    #[test]
    fn setup_updates_a_skill_it_installed_from_another_version() {
        let home = tempfile::tempdir().unwrap();
        let home = home.path();
        install(
            home,
            &skill_path(home),
            "skill",
            &[("SKILL.md", "older")],
            false,
        )
        .unwrap();
        assert_eq!(skill_status(home)[0]["status"], "other_version");
        let (value, code) = setup_report(home, false, &json!({"running": false}), None).unwrap();
        assert_eq!(
            (value["results"][0]["status"].as_str(), code),
            (Some("installed"), 0)
        );
        assert_eq!(skill_status(home)[0]["status"], "current");
    }

    fn claude(home: &Path) -> PathBuf {
        home.join(".claude/skills/sidelit")
    }

    #[test]
    fn claude_code_gets_a_link_only_when_it_is_set_up() {
        let none = json!({"running": false});
        let without = tempfile::tempdir().unwrap();
        let without = without.path();
        let (value, code) = setup_report(without, false, &none, None).unwrap();
        assert_eq!(code, 0);
        assert_eq!(value["results"].as_array().unwrap().len(), 1);
        assert!(value["notes"][0]
            .as_str()
            .unwrap()
            .starts_with("Claude Code: not set up"));
        assert!(
            fs::symlink_metadata(without.join(".claude")).is_err(),
            "never makes ~/.claude"
        );
        assert_eq!(skill_status(without)[1]["status"], "no_agent");

        let with = tempfile::tempdir().unwrap();
        let with = with.path();
        fs::create_dir(with.join(".claude")).unwrap();
        let (dry, _) = setup_report(with, true, &none, None).unwrap();
        assert_eq!(dry["results"][1]["status"], "planned");
        assert_eq!(dry["results"][1]["agents"], "Claude Code");
        assert!(fs::symlink_metadata(with.join(".claude/skills")).is_err());
        let (value, code) = setup_report(with, false, &none, None).unwrap();
        assert_eq!(code, 0);
        for result in value["results"].as_array().unwrap() {
            assert_eq!(result["status"], "installed", "{result}");
        }
        assert_eq!(
            fs::read_link(claude(with)).unwrap(),
            fs::read_link(skill_path(with)).unwrap(),
            "both links point to the one package"
        );
        assert_eq!(skill_status(with)[1]["status"], "current");
    }

    #[test]
    fn a_foreign_claude_code_skill_is_kept() {
        let home = tempfile::tempdir().unwrap();
        let home = home.path();
        fs::create_dir_all(home.join(".claude/skills")).unwrap();
        let theirs = home.join("elsewhere");
        fs::create_dir(&theirs).unwrap();
        fs::write(theirs.join("SKILL.md"), "theirs").unwrap();
        symlink(&theirs, claude(home)).unwrap();
        let (value, code) = setup_report(home, false, &json!({"running": false}), None).unwrap();
        assert_eq!(code, 1);
        assert_eq!(value["results"][0]["status"], "installed");
        assert_eq!(value["results"][1]["status"], "conflict");
        assert_eq!(fs::read_link(claude(home)).unwrap(), theirs);
        assert_eq!(skill_status(home)[1]["status"], "custom");
    }

    #[test]
    fn an_update_switches_every_link() {
        let home = tempfile::tempdir().unwrap();
        let home = home.path();
        fs::create_dir(home.join(".claude")).unwrap();
        let older = &[("SKILL.md", "older")];
        install(home, &skill_path(home), "skill", older, false).unwrap();
        install(home, &claude(home), "skill", older, false).unwrap();
        for place in skill_status(home).as_array().unwrap() {
            assert_eq!(place["status"], "other_version");
        }
        let (value, code) = setup_report(home, false, &json!({"running": false}), None).unwrap();
        assert_eq!(code, 0, "{value}");
        for place in skill_status(home).as_array().unwrap() {
            assert_eq!(place["status"], "current");
        }
        assert_eq!(
            fs::read_link(claude(home)).unwrap(),
            fs::read_link(skill_path(home)).unwrap()
        );
    }

    #[test]
    fn setup_says_when_an_older_host_is_running() {
        let home = tempfile::tempdir().unwrap();
        let (value, _) = setup_report(
            home.path(),
            true,
            &json!({"running": true, "version": "0.0.1", "apps": 1}),
            None,
        )
        .unwrap();
        assert!(value["notes"]
            .as_array()
            .unwrap()
            .iter()
            .any(|n| n.as_str().unwrap().contains("0.0.1. It keeps running")));
    }

    #[test]
    fn doctor_says_where_the_host_runs_and_how_to_stop_it() {
        let running = |pid: Value, detached: Value| {
            running_how(
                &json!({"running": true, "version": "0.2.0", "apps": 0, "pid": pid, "detached": detached}),
            )
            .unwrap()
        };
        let away = running(json!(4242), json!(true));
        assert!(
            away.starts_with("It runs in the background, as process 4242,"),
            "{away}"
        );
        assert!(away.contains("To stop it: sidelit-host stop."), "{away}");
        let tab = running(json!(4242), json!(false));
        assert!(
            tab.contains("process 4242, in the terminal or Rex tab"),
            "{tab}"
        );
        assert!(tab.contains("sidelit-host stop"), "{tab}");
        // A host from before says neither.
        assert_eq!(
            running(Value::Null, Value::Null),
            "To stop it: sidelit-host stop."
        );
        assert_eq!(running_how(&json!({"running": false})), None);
        assert_eq!(running_how(&json!({"running": null, "problem": "x"})), None);
        assert_eq!(
            running_how(
                &json!({"running": null, "problem": "a host is listening but did not answer"})
            )
            .as_deref(),
            Some("To stop it: sidelit-host stop.")
        );
    }

    #[test]
    fn doctor_reads_links_path_and_skill() {
        let home = tempfile::tempdir().unwrap();
        let home = &fs::canonicalize(home.path()).unwrap();
        let none = json!({"running": false});
        let (empty, code) = doctor_report(home, None, None, none.clone());
        assert_eq!(code, 1);
        assert_eq!(empty["links"]["sidelit"]["status"], "missing");
        assert_eq!(empty["skill"][0]["status"], "missing");
        assert_eq!(empty["path"]["binOnPath"], false);

        let one = versions(home).join("0.1.0");
        let two = versions(home).join("0.2.0");
        for dir in [&one, &two] {
            fs::create_dir_all(dir).unwrap();
            fs::write(dir.join("sidelit-host"), "").unwrap();
            fs::set_permissions(dir.join("sidelit-host"), fs::Permissions::from_mode(0o755))
                .unwrap();
        }
        fs::create_dir_all(bin(home)).unwrap();
        symlink(two.join("sidelit-host"), bin(home).join("sidelit-host")).unwrap();
        symlink(one.join("sidelit-host"), bin(home).join("sidelit")).unwrap();
        let path_var = OsString::from(format!("{}:/usr/bin", bin(home).display()));
        let this = two.join("sidelit-host");
        let (value, code) = doctor_report(
            home,
            Some(&this),
            Some(&path_var),
            json!({"running": true, "version": "0.2.0", "apps": 1}),
        );
        assert_eq!(code, 0);
        assert_eq!(value["links"]["sidelit-host"]["status"], "this");
        assert_eq!(value["links"]["sidelit-host"]["version"], "0.2.0");
        assert_eq!(value["links"]["sidelit"]["status"], "other");
        assert_eq!(value["path"]["isLink"], true);
        assert_eq!(value["path"]["binOnPath"], true);

        fs::remove_file(bin(home).join("sidelit")).unwrap();
        fs::write(bin(home).join("sidelit"), "#!/bin/sh\n").unwrap();
        let (value, code) = doctor_report(
            home,
            Some(&this),
            Some(&path_var),
            json!({"running": true, "version": "0.2.0", "apps": 0}),
        );
        assert_eq!(code, 1);
        assert_eq!(value["links"]["sidelit"]["status"], "foreign");
        assert_eq!(value["links"]["sidelit"]["found"], "a file");

        fs::remove_file(bin(home).join("sidelit")).unwrap();
        fs::remove_dir_all(&one).unwrap();
        symlink(one.join("sidelit-host"), bin(home).join("sidelit")).unwrap();
        let (value, _) = doctor_report(home, Some(&this), Some(&path_var), none);
        assert_eq!(value["links"]["sidelit"]["status"], "broken");
        assert_eq!(value["path"]["isLink"], false);
    }
}
