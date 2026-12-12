//! Agent hooks (SID-101): `sidelit hook claude-code`, Claude Code's PermissionRequest hook for ExitPlanMode, and the
//! one entry setup adds to Claude Code's `settings.json` for it, or takes out. Compiled into both crates: the review
//! itself is passed in, since the app's command and the host's reach the app each their own way. The same command
//! answers the events requests from Sidelit use (SID-40, `claude_link.rs`), and setup's settings editing serves both
//! (`Switch`).
//!
//! The hook decides only for the person's own verdict. Approve is the one thing that allows; changes requested
//! denies with the review's text; everything else (no verdict of any kind, an error, input it does not understand,
//! another tool) prints nothing and exits 0, so Claude Code shows its own dialog.

use crate::cli::Outcome;
use serde_json::{json, Value};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};

/// The most of Claude Code's input the hook reads; a plan past it is left to Claude Code's own dialog.
pub const MAX_INPUT: u64 = 8 * 1024 * 1024;
/// How long Claude Code waits for the hook, as setup writes it. Claude Code states no maximum.
pub const CLAUDE_TIMEOUT: u64 = 86400;
/// The review's own wait, a minute under Claude Code's, so the review is withdrawn in Sidelit before Claude Code
/// would cancel the hook.
pub const REVIEW_TIMEOUT: u64 = CLAUDE_TIMEOUT - 60;
pub const CLAUDE_FROM: &str = "Claude Code";
pub const PLAN_TOOL: &str = "ExitPlanMode";
const ARGUMENTS: &str = "hook claude-code";
/// The most of `settings.json` setup reads; Claude Code's is a few kilobytes.
const MAX_SETTINGS: u64 = 1024 * 1024;

/// Whether the words are the hook command, whatever follows. `sidelit -- hook` still opens a file named hook.
pub fn is_hook(args: &[std::ffi::OsString]) -> bool {
    args.first().is_some_and(|a| a == "hook")
}

/// What the hook says, and its only exit code but 0 and 2, when it is run with words it does not take. Exit 2 blocks
/// or denies in Claude Code's hooks: only a request's waiter exits 2 (`claude_link.rs`), to deliver one request.
pub const WRONG_WORDS: &str =
    "sidelit: hook takes one word, claude-code, and is run by Claude Code; nothing was decided";
pub const WRONG_WORDS_CODE: i32 = 1;

/// Before anything else in a hook: a panic prints nothing, since Rust's own message on standard error would reach
/// Claude Code, and the hook ends as any failure inside it does.
pub fn quiet_panics() {
    std::panic::set_hook(Box::new(|_| {}));
}

/// Debug builds only, for tests: the hook panics as it starts its work.
fn forced_panic() {
    #[cfg(debug_assertions)]
    if std::env::var_os("SIDELIT_TEST_HOOK_PANIC").is_some() {
        panic!("forced for a test");
    }
}

/// `sidelit hook …` in either crate: `args` are the words after `hook`, `home` where the plans folder goes, and
/// `review` runs the review. Exit 0 with at most a decision on standard output; exit 1 with `WRONG_WORDS` and nothing
/// on standard output for words it does not take, or should anything in it fail outright. Given one of the events
/// of requests from Sidelit, it is the request hook (`claude_link.rs`), in the app and in the Sidelit host alike.
pub fn command(
    args: &[std::ffi::OsString],
    home: Option<&Path>,
    review: impl FnOnce(&Path) -> Outcome,
) -> i32 {
    use std::io::Read;
    if args.len() != 1 || args[0] != "claude-code" {
        eprintln!("{WRONG_WORDS}");
        return WRONG_WORDS_CODE;
    }
    let mut input = Vec::new();
    let _ = std::io::stdin().take(MAX_INPUT + 1).read_to_end(&mut input);
    // Requests from Sidelit (SID-40) by the event Claude Code names; everything else is the plan hook's.
    if input.len() as u64 <= MAX_INPUT && requests_event(&input) {
        let run = std::panic::AssertUnwindSafe(|| {
            forced_panic();
            crate::claude_link::hook(&input)
        });
        return match std::panic::catch_unwind(run) {
            // The one exit 2 of the hook: a request's prompt, alone on standard error, which wakes the session.
            Ok(crate::claude_link::Hooked {
                deliver: Some(prompt),
            }) => {
                let mut err = std::io::stderr();
                match err.write_all(prompt.as_bytes()).and_then(|_| err.flush()) {
                    Ok(()) => 2,
                    Err(_) => 0,
                }
            }
            // A failure here must never block a prompt or a stop: nothing, exit 0.
            _ => 0,
        };
    }
    let run = std::panic::AssertUnwindSafe(|| {
        forced_panic();
        let plans = home.map(plans_folder);
        claude_code(&input, plans.as_deref(), review)
    });
    match std::panic::catch_unwind(run) {
        Ok(output) => {
            if let Some(line) = output {
                let mut out = std::io::stdout();
                let _ = writeln!(out, "{line}").and_then(|_| out.flush());
            }
            0
        }
        Err(_) => WRONG_WORDS_CODE,
    }
}

/// Whether Claude Code's input names one of the events requests from Sidelit use.
fn requests_event(input: &[u8]) -> bool {
    #[derive(serde::Deserialize)]
    struct Named {
        hook_event_name: String,
    }
    serde_json::from_slice::<Named>(input)
        .is_ok_and(|named| crate::claude_link::handles(&named.hook_event_name))
}

/// The review command's words for a plan, as `sidelit review` would be run for it.
pub fn review_args(path: &Path) -> Vec<String> {
    vec![
        "review".into(),
        "--from".into(),
        CLAUDE_FROM.into(),
        "--timeout".into(),
        REVIEW_TIMEOUT.to_string(),
        "--".into(),
        path.to_string_lossy().into_owned(),
    ]
}

/// Where the hook keeps a plan it writes out while the review lasts: a private folder in the person's cache folder,
/// inside their home, so a host serving the home folder serves it too.
pub fn plans_folder(home: &Path) -> PathBuf {
    if cfg!(target_os = "macos") {
        return home.join("Library/Caches/Sidelit/plans");
    }
    std::env::var_os("XDG_CACHE_HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .unwrap_or_else(|| home.join(".cache"))
        .join("sidelit/plans")
}

/// What the hook prints for Claude Code's input, or nothing. `plans` is where to write the plan out when Claude Code
/// names no file that holds it; `review` runs the review of a Markdown file and says how it ended.
pub fn claude_code(
    input: &[u8],
    plans: Option<&Path>,
    review: impl FnOnce(&Path) -> Outcome,
) -> Option<String> {
    if let Some(plans) = plans {
        sweep(plans, std::time::SystemTime::now());
    }
    if input.len() as u64 > MAX_INPUT {
        return None;
    }
    let event: Value = serde_json::from_slice(input).ok()?;
    if event.get("hook_event_name")? != "PermissionRequest" || event.get("tool_name")? != PLAN_TOOL
    {
        return None;
    }
    let tool_input = event.get("tool_input").filter(|v| v.is_object())?;
    // The plan the approval carries is what the person reviews: with none, nothing is reviewed.
    let plan = tool_input
        .get("plan")
        .and_then(Value::as_str)
        .filter(|plan| !plan.trim().is_empty())?;
    let named = tool_input
        .get("planFilePath")
        .and_then(Value::as_str)
        .map(PathBuf::from)
        .filter(|p| p.is_absolute());
    // The file Claude Code names, when it holds exactly the plan the approval will carry; otherwise the plan,
    // written out for the review and removed after it.
    let mut staged = None;
    let document = match named.as_deref().and_then(|path| their_file(path, plan)) {
        Some(path) => path,
        None => {
            let (folder, path) = stage(plans?, plan, named.as_deref())?;
            staged = Some(folder);
            path
        }
    };
    let outcome = review(&document);
    // The review can wait for hours on a file that can change, in Sidelit or out of it, and Approve passes on the
    // plan Claude Code sent: it is approved only when the file still holds exactly that plan.
    let unchanged = || {
        crate::files::read_canonical(&document, crate::files::MAX_BYTES)
            .is_ok_and(|bytes| bytes == plan.as_bytes())
    };
    let decision = match outcome {
        Outcome::Verdict { verdict, text }
            if verdict == "approved" && crate::cli::verdict_ok(&verdict, &text) =>
        {
            if !unchanged() {
                drop(staged);
                eprintln!("{PLAN_CHANGED}");
                return None;
            }
            json!({"behavior": "allow", "updatedInput": tool_input})
        }
        Outcome::Verdict { verdict, text }
            if verdict == "changes" && crate::cli::verdict_ok(&verdict, &text) =>
        {
            json!({"behavior": "deny", "message": text})
        }
        Outcome::NoVerdict(why) => {
            eprintln!("{}", crate::cli::no_verdict(&why));
            return None;
        }
        _ => return None,
    };
    drop(staged);
    Some(
        json!({"hookSpecificOutput": {"hookEventName": "PermissionRequest", "decision": decision}})
            .to_string(),
    )
}

/// What the hook says when the person approved but the file they reviewed no longer holds the plan Claude Code sent.
pub const PLAN_CHANGED: &str = "sidelit: the plan changed while it was open in Sidelit, so it was not approved from Sidelit; answer Claude Code here";

/// The plan file Claude Code names, canonical, when it is a Markdown file whose text is exactly the plan.
fn their_file(path: &Path, plan: &str) -> Option<PathBuf> {
    if !path.is_absolute() {
        return None;
    }
    let path = crate::files::canonical(path).ok()?;
    if !crate::files::markdown(&path) {
        return None;
    }
    // Opened one name at a time, no link followed, a regular file, bounded: as the check after Approve reads it.
    let bytes = crate::files::read_canonical(&path, crate::files::MAX_BYTES).ok()?;
    (bytes == plan.as_bytes()).then_some(path)
}

/// A name the person reads in the tab: Claude Code's own for the plan when it is a plain Markdown name.
fn plan_name(named: Option<&Path>) -> String {
    named
        .and_then(Path::file_name)
        .and_then(|n| n.to_str())
        .filter(|n| {
            n.ends_with(".md")
                && n.len() <= 100
                && !n.starts_with('.')
                && !n.chars().any(|c| c.is_control() || c == '/')
        })
        .unwrap_or("plan.md")
        .to_string()
}

/// The prefix of each copy's own folder in the plans folder.
const COPY_PREFIX: &str = "plan-";
/// Recognizable even when the cache folder is reached through a link. Still swept as plan-*.
pub const STAGED_PREFIX: &str = "plan-sidelit-";
/// A copy left this long by a hook that was killed outright is removed by a later run: longer than any hook waits.
pub const LEFT_OVER: std::time::Duration = std::time::Duration::from_secs(25 * 3600);

/// Whether the plans folder is a real folder of this user's that no one else can open.
fn private_folder(plans: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    fs::symlink_metadata(plans).is_ok_and(|meta| {
        meta.is_dir() && meta.uid() == unsafe { libc::geteuid() } && meta.mode() & 0o077 == 0
    })
}

/// The folder at `path`, opened without following a link and locked for this process alone: the lock is the sign a
/// hook is still waiting on the copy in it, and the kernel lets it go when the process ends, however it ends. None
/// when it is not a folder, or another holds the lock.
fn lock_folder(path: &Path) -> Option<fs::File> {
    use std::os::unix::fs::OpenOptionsExt;
    use std::os::unix::io::AsRawFd;
    let folder = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
        .open(path)
        .ok()?;
    (unsafe { libc::flock(folder.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } == 0)
        .then_some(folder)
}

/// Removes copies a hook killed outright left: each `plan-*` folder in the plans folder that is a real folder of
/// this user's, not changed for `LEFT_OVER`, and not locked by a hook still waiting on it (a machine that slept can
/// make a live copy look old). Links are never followed, and nothing else there is touched.
pub fn sweep(plans: &Path, now: std::time::SystemTime) {
    use std::os::unix::fs::MetadataExt;
    if !private_folder(plans) {
        return;
    }
    let Ok(entries) = fs::read_dir(plans) else {
        return;
    };
    for entry in entries.flatten().take(10_000) {
        let name = entry.file_name();
        if !name.to_string_lossy().starts_with(COPY_PREFIX) {
            continue;
        }
        let path = entry.path();
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        let old = meta
            .modified()
            .ok()
            .and_then(|at| now.duration_since(at).ok())
            .is_some_and(|age| age > LEFT_OVER);
        if meta.is_dir() && meta.uid() == unsafe { libc::geteuid() } && old {
            let Some(_held) = lock_folder(&path) else {
                continue;
            };
            // remove_dir_all removes a link inside, never what it leads to.
            let _ = fs::remove_dir_all(&path);
        }
    }
}

/// When the hook is stopped (SIGTERM, SIGINT, SIGHUP) while a copy exists, the handler removes the copy and its
/// folder and ends the process with 128 and the signal's number, printing nothing. It uses only `unlink`, `rmdir`,
/// and `_exit`, on paths prepared before the copy was made.
mod stop {
    use std::{
        ffi::CString,
        os::unix::ffi::OsStrExt,
        path::Path,
        ptr::null_mut,
        sync::atomic::{AtomicPtr, Ordering},
    };

    static FILE: AtomicPtr<libc::c_char> = AtomicPtr::new(null_mut());
    static FOLDER: AtomicPtr<libc::c_char> = AtomicPtr::new(null_mut());

    extern "C" fn stopped(signal: libc::c_int) {
        let file = FILE.load(Ordering::SeqCst);
        let folder = FOLDER.load(Ordering::SeqCst);
        unsafe {
            if !file.is_null() {
                libc::unlink(file);
            }
            if !folder.is_null() {
                libc::rmdir(folder);
            }
            libc::_exit(128 + signal);
        }
    }

    fn raw(path: &Path) -> Option<*mut libc::c_char> {
        Some(CString::new(path.as_os_str().as_bytes()).ok()?.into_raw())
    }

    /// Prepares the paths, then takes the three signals. The strings are kept for the life of the process.
    pub fn arm(folder: &Path, file: &Path) -> Option<()> {
        let (folder, file) = (raw(folder)?, raw(file)?);
        FOLDER.store(folder, Ordering::SeqCst);
        FILE.store(file, Ordering::SeqCst);
        for signal in [libc::SIGTERM, libc::SIGINT, libc::SIGHUP] {
            unsafe {
                let mut action: libc::sigaction = std::mem::zeroed();
                action.sa_sigaction = stopped as extern "C" fn(libc::c_int) as usize;
                libc::sigemptyset(&mut action.sa_mask);
                for other in [libc::SIGTERM, libc::SIGINT, libc::SIGHUP] {
                    libc::sigaddset(&mut action.sa_mask, other);
                }
                if libc::sigaction(signal, &action, std::ptr::null_mut()) != 0 {
                    return None;
                }
            }
        }
        Some(())
    }

    /// The copy is about to go by ordinary means: a signal now still ends the process, and removes nothing.
    pub fn disarm() {
        FILE.store(null_mut(), Ordering::SeqCst);
        FOLDER.store(null_mut(), Ordering::SeqCst);
    }
}

/// A copy of the plan, in its own folder, which goes when this is dropped. The folder stays locked while it lives,
/// so a later hook's sweep leaves it alone.
struct Staged {
    folder: Option<tempfile::TempDir>,
    lock: Option<fs::File>,
}

impl Drop for Staged {
    fn drop(&mut self) {
        stop::disarm();
        drop(self.folder.take());
        drop(self.lock.take());
    }
}

/// Writes the plan into a new folder of its own in the private plans folder: the folder 0700, the file 0600.
/// The folder goes when the returned value is dropped, or when the hook is stopped by a signal.
fn stage(plans: &Path, plan: &str, named: Option<&Path>) -> Option<(Staged, PathBuf)> {
    use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};
    if plan.trim().is_empty() || plan.len() as u64 > crate::files::MAX_BYTES {
        return None;
    }
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(plans)
        .ok()?;
    if !private_folder(plans) {
        return None;
    }
    let folder = tempfile::Builder::new()
        .prefix(STAGED_PREFIX)
        .permissions(fs::Permissions::from_mode(0o700))
        .tempdir_in(plans)
        .ok()?;
    let lock = lock_folder(folder.path())?;
    let path = folder.path().join(plan_name(named));
    stop::arm(folder.path(), &path)?;
    let folder = Staged {
        folder: Some(folder),
        lock: Some(lock),
    };
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&path)
        .ok()?;
    file.write_all(plan.as_bytes()).ok()?;
    file.sync_all().ok()?;
    let path = crate::files::canonical(&path).ok()?;
    Some((folder, path))
}

// Claude Code's settings, and the one entry setup keeps there.

/// Claude Code's folder: `CLAUDE_CONFIG_DIR` when it names one, otherwise `~/.claude`.
pub fn claude_folder(home: &Path, configured: Option<std::ffi::OsString>) -> PathBuf {
    configured
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .unwrap_or_else(|| home.join(".claude"))
}

/// The program the hook entry runs: the `~/.local/bin/sidelit` link when it leads to this program, so the entry
/// outlives an update; otherwise this program itself.
pub fn program(home: &Path, exe: &Path) -> PathBuf {
    let link = home.join(".local/bin/sidelit");
    let exe = fs::canonicalize(exe).unwrap_or_else(|_| exe.to_path_buf());
    if fs::canonicalize(&link).is_ok_and(|target| target == exe) {
        link
    } else {
        exe
    }
}

/// The entry's command, for a shell: the program's path in single quotes, then the hook's words. A path with a
/// quote or a control character in it is not written.
pub fn command_line(program: &Path) -> Result<String, String> {
    let path = program
        .to_str()
        .filter(|p| p.starts_with('/') && !p.chars().any(|c| c == '\'' || c.is_control()))
        .ok_or("The path to Sidelit has a character setup cannot put in Claude Code's settings")?;
    Ok(format!("'{path}' {ARGUMENTS}"))
}

/// Whether a command is one setup wrote: a quoted path to a program named sidelit or sidelit-host, then the hook's
/// words, and nothing else.
fn our_command(command: &str) -> bool {
    let Some(path) = command
        .strip_suffix(&format!("' {ARGUMENTS}"))
        .and_then(|rest| rest.strip_prefix("'/"))
    else {
        return false;
    };
    !path.contains('\'') && (path.ends_with("/sidelit") || path.ends_with("/sidelit-host"))
}

/// The entry setup writes, under `hooks.PermissionRequest`.
pub fn entry(command: &str) -> Value {
    json!({
        "matcher": PLAN_TOOL,
        "hooks": [{"type": "command", "command": command, "timeout": CLAUDE_TIMEOUT}]
    })
}

/// A group under `hooks.PermissionRequest` that setup wrote: the plan tool's matcher and one command of ours.
fn ours(group: &Value) -> bool {
    group["matcher"] == PLAN_TOOL && one_of_ours(group)
}

/// A group holding exactly one command hook whose command is one setup wrote, whatever other keys it has.
fn one_of_ours(group: &Value) -> bool {
    group["hooks"].as_array().is_some_and(|hooks| {
        hooks.len() == 1
            && hooks[0]["type"] == "command"
            && hooks[0]["command"].as_str().is_some_and(our_command)
    })
}

/// The two things setup can turn on in Claude Code's settings, each on its own and only by the person's choice: the
/// plan hook (SID-101), one entry under `PermissionRequest`; and requests from Sidelit into a running session
/// (SID-40, `claude_link.rs`), one entry under each of the events in `REQUEST_EVENTS`. Both run the same command,
/// which tells them apart by the event Claude Code names.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Switch {
    Plans,
    Requests,
}

/// The events requests from Sidelit need, in the order setup adds them: `SessionStart` and `Stop` arm the waiter,
/// `UserPromptSubmit` sees the turn a request started, `StopFailure` a turn that ended on an error, `SessionEnd`
/// takes the session out of the list. Unlike `PermissionRequest`, these events are shared: other hooks under them
/// are ordinary and are kept as they are.
pub const REQUEST_EVENTS: [&str; 5] = [
    "SessionStart",
    "Stop",
    "UserPromptSubmit",
    "StopFailure",
    "SessionEnd",
];

impl Switch {
    pub fn events(self) -> &'static [&'static str] {
        match self {
            Switch::Plans => &["PermissionRequest"],
            Switch::Requests => &REQUEST_EVENTS,
        }
    }

    /// The group setup writes under `event` for this switch.
    pub fn entry(self, event: &str, command: &str) -> Value {
        match (self, event) {
            (Switch::Plans, _) => entry(command),
            // The waiter: in the background, waking the session when it delivers a request.
            (Switch::Requests, "SessionStart" | "Stop") => json!({"hooks": [{"type": "command",
                "command": command, "async": true, "asyncRewake": true,
                "timeout": crate::claude_link::WAIT_TIMEOUT}]}),
            (Switch::Requests, _) => json!({"hooks": [{"type": "command", "command": command,
                "timeout": crate::claude_link::RECORD_TIMEOUT}]}),
        }
    }

    /// Whether a group under `event` is one setup wrote for this switch.
    fn ours(self, group: &Value) -> bool {
        match self {
            Switch::Plans => ours(group),
            // No matcher: these events' matchers (a session's source, a failure's kind) would only narrow it.
            Switch::Requests => group.get("matcher").is_none() && one_of_ours(group),
        }
    }

    /// Its name in `setup --json` and doctor.
    pub fn component(self) -> &'static str {
        match self {
            Switch::Plans => "claudeHook",
            Switch::Requests => "claudeRequests",
        }
    }

    /// Its flag on `sidelit setup`.
    pub fn flag(self) -> &'static str {
        match self {
            Switch::Plans => "--claude-hook",
            Switch::Requests => "--claude-requests",
        }
    }

    fn name(self) -> &'static str {
        match self {
            Switch::Plans => "Claude Code plan hook",
            Switch::Requests => "Claude Code requests",
        }
    }
}

/// Whether another group could answer plans too. Claude Code reads a matcher as every tool when it is missing,
/// empty, or `*`; as exact names when it holds only letters, digits, `_`, `-`, spaces, `,`, and `|` (names split at
/// `|` or `,`); and as an unanchored regular expression otherwise, which may match ExitPlanMode in ways setup does
/// not try to judge. So only a plain list of names, none of them the plan tool, leaves plans to setup's entry.
fn takes_plans(group: &Value) -> bool {
    let Some(matcher) = group.get("matcher").and_then(Value::as_str) else {
        return true;
    };
    let matcher = matcher.trim();
    let plain = |c: char| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | ' ' | ',' | '|');
    if matcher.is_empty() || !matcher.chars().all(plain) {
        return true;
    }
    matcher
        .split(['|', ','])
        .map(str::trim)
        .any(|name| name.is_empty() || name.contains(' ') || name.eq_ignore_ascii_case(PLAN_TOOL))
}

/// Why another group counts as answering plans, in the person's words, with its matcher as written.
fn taken_reason(group: &Value) -> String {
    let shown = match group.get("matcher") {
        None => "no matcher, which matches every tool".to_string(),
        Some(Value::String(m)) if m.trim().is_empty() || m.trim() == "*" => {
            format!("the matcher {}, which matches every tool", json!(m))
        }
        Some(Value::String(m)) => {
            let plain =
                |c: char| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | ' ' | ',' | '|');
            let names: Vec<&str> = m.trim().split(['|', ',']).map(str::trim).collect();
            let what = if !m.trim().chars().all(plain) {
                "a pattern, which may match ExitPlanMode"
            } else if names.contains(&PLAN_TOOL) {
                "which names ExitPlanMode"
            } else {
                // Another case, an empty name, or a name with a space inside.
                "and Sidelit cannot tell what it matches"
            };
            let m: String = m.chars().take(80).collect();
            format!("the matcher {}, {what}", json!(m))
        }
        Some(_) => "a matcher setup cannot read".to_string(),
    };
    format!(
        "Another PermissionRequest hook in settings.json has {shown}, so it could answer plans too"
    )
}

/// What is in `settings.json` for the hook, in setup's words.
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    /// `missing`, `current` (setup's entry runs this program, whatever other keys the person set in it), `broken`
    /// (setup's entry runs a program that is no longer there; Update mends it), `another` (setup's entry runs
    /// another Sidelit that is there, named in `reason`; only the person's Turn On here takes it over), `taken` (another hook would answer plans; setup adds nothing),
    /// `unreadable` (setup leaves the file alone), or `noClaude` (Claude Code's folder does not exist).
    pub state: &'static str,
    pub reason: Option<String>,
    /// One plain sentence about the same file that matters to the hook whatever its state: today only that
    /// `permissions.allow` names `ExitPlanMode`, so Claude Code never asks and the hook never runs.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

fn found(state: &'static str, reason: Option<String>) -> Found {
    Found {
        state,
        reason,
        note: None,
    }
}

/// Said when `permissions.allow` in the same file names `ExitPlanMode` exactly. Nothing is rewritten for it.
pub const ALLOWED_NOTE: &str = "settings.json allows ExitPlanMode in permissions.allow, so Claude Code approves plans without asking and the hook never runs";

/// Whether the settings allow plans outright: `permissions.allow` holds the rule `ExitPlanMode` exactly.
fn plans_allowed(value: &Value) -> bool {
    value["permissions"]["allow"]
        .as_array()
        .is_some_and(|rules| rules.iter().any(|rule| rule == PLAN_TOOL))
}

pub fn state_words(state: &str) -> &'static str {
    switch_state_words(Switch::Plans, state)
}

/// What doctor says for a switch's state.
pub fn switch_state_words(switch: Switch, state: &str) -> &'static str {
    match (switch, state) {
        (_, "current") => "on",
        (_, "missing") => "off",
        (Switch::Plans, "broken") => {
            "on, but the Sidelit it runs is gone; setup points it at this one"
        }
        (Switch::Requests, "broken") => {
            "on, but some of its entries are missing or run a Sidelit that is gone; setup mends them"
        }
        (Switch::Plans, "another") => {
            "on, for another copy of Sidelit; setup --claude-hook here points it at this one"
        }
        (Switch::Requests, "another") => {
            "on, for another copy of Sidelit; setup --claude-requests here points it at this one"
        }
        (_, "taken") => "another hook would answer plans; setup adds nothing",
        (_, "unreadable") => "settings.json could not be read; setup leaves it alone",
        _ => "Claude Code is not set up here",
    }
}

/// The file as setup reads it: its bytes, its text parsed, and where its parts are.
struct Settings {
    bytes: Vec<u8>,
    text: String,
    value: Value,
}

/// Reads `settings.json`. `Ok(None)` when there is none; an error, in the person's words, when it is there and is
/// not a plain JSON object whose `hooks` setup knows how to change.
fn read(file: &Path, events: &[&str]) -> Result<Option<Settings>, String> {
    let shown = "settings.json";
    match fs::symlink_metadata(file) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(format!("{shown} could not be read")),
        Ok(m) if m.file_type().is_symlink() => {
            return Err(format!(
                "{shown} is a link; setup changes only a plain file. Add the entry yourself if you want it"
            ))
        }
        Ok(m) if !m.is_file() => return Err(format!("{shown} is not a plain file")),
        Ok(_) => {}
    }
    let bytes = crate::files::read_bytes(file, MAX_SETTINGS)
        .map_err(|_| format!("{shown} could not be read, or is larger than 1 MiB"))?;
    let text = String::from_utf8(bytes.clone()).map_err(|_| format!("{shown} is not UTF-8"))?;
    let value: Value =
        serde_json::from_str(&text).map_err(|_| format!("{shown} is not plain JSON"))?;
    let root = scan(&text).ok_or_else(|| format!("{shown} is not plain JSON"))?;
    let Node::Object { members, .. } = &root else {
        return Err(format!("{shown} does not hold a JSON object"));
    };
    if duplicated(members) {
        return Err(format!("{shown} names a setting twice"));
    }
    if let Some((_, hooks)) = member(members, "hooks") {
        let Node::Object { members, .. } = hooks else {
            return Err(format!("{shown} has hooks setup does not know how to read"));
        };
        if duplicated(members) {
            return Err(format!("{shown} names a hook event twice"));
        }
        for event in events {
            if let Some((_, list)) = member(members, event) {
                if !matches!(list, Node::Array { .. }) {
                    return Err(format!(
                        "{shown} has {event} hooks setup does not know how to read"
                    ));
                }
            }
        }
    }
    Ok(Some(Settings { bytes, text, value }))
}

/// What is in the settings file for the hook whose command is `command`.
#[cfg(test)]
pub fn state(file: &Path, command: &str) -> Found {
    switch_state(Switch::Plans, file, command)
}

/// What is in the settings file for a switch whose command is `command`.
pub fn switch_state(switch: Switch, file: &Path, command: &str) -> Found {
    if !file.parent().is_some_and(|p| p.is_dir()) {
        return found("noClaude", None);
    }
    let settings = match read(file, switch.events()) {
        Ok(Some(settings)) => settings,
        Ok(None) => return found("missing", None),
        Err(reason) => return found("unreadable", Some(reason)),
    };
    let mut found = match switch {
        Switch::Plans => judge(&settings.value, command),
        Switch::Requests => judge_requests(&settings.value, command),
    };
    if switch == Switch::Plans && plans_allowed(&settings.value) {
        found.note = Some(ALLOWED_NOTE.into());
    }
    found
}

fn groups(value: &Value) -> &[Value] {
    event_groups(value, "PermissionRequest")
}

fn event_groups<'a>(value: &'a Value, event: &str) -> &'a [Value] {
    value["hooks"][event]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or(&[])
}

/// Requests are on when every event has one group of setup's and all of them run this program. Any of them running
/// another Sidelit that is there, under any event, alone or beside others, is that copy's: only the person's Turn On
/// here takes it over, never Update. Broken, for Update to mend, is only a group whose program is gone, or groups that
/// all run this program with an event missing or doubled. Other groups under the same events are the person's and
/// never count against it.
fn judge_requests(value: &Value, command: &str) -> Found {
    let mine: Vec<Vec<&Value>> = REQUEST_EVENTS
        .iter()
        .map(|event| {
            event_groups(value, event)
                .iter()
                .filter(|g| Switch::Requests.ours(g))
                .collect()
        })
        .collect();
    if mine.iter().all(Vec::is_empty) {
        return found("missing", None);
    }
    let programs: Vec<PathBuf> = mine
        .iter()
        .flatten()
        .filter_map(|group| entry_program(group["hooks"][0]["command"].as_str()?))
        .collect();
    let this = entry_program(command);
    let is_this = |p: &PathBuf| this.as_ref().is_some_and(|this| same_program(p, this));
    if let Some(other) = programs
        .iter()
        .find(|p| !is_this(p) && fs::metadata(p).is_ok())
    {
        return found("another", Some(other.display().to_string()));
    }
    let every_event = mine.iter().all(|groups| groups.len() == 1);
    if every_event && programs.iter().all(is_this) {
        return found("current", None);
    }
    found("broken", None)
}

fn judge(value: &Value, command: &str) -> Found {
    let list = groups(value);
    let mine: Vec<&Value> = list.iter().filter(|g| ours(g)).collect();
    if let Some(theirs) = list.iter().find(|g| !ours(g) && takes_plans(g)) {
        return found("taken", Some(taken_reason(theirs)));
    }
    if mine.is_empty() {
        return found("missing", None);
    }
    // An entry that runs this program, by any path to it, is on, whatever else the person set in it (a timeout,
    // a status message); setup never rewrites it. One that runs another Sidelit that is there is that copy's, and
    // only the person's Turn On here takes it over. Only an entry whose program is gone is broken, for Update.
    let programs: Vec<PathBuf> = mine
        .iter()
        .filter_map(|group| entry_program(group["hooks"][0]["command"].as_str()?))
        .collect();
    let this = entry_program(command);
    if this
        .as_ref()
        .is_some_and(|this| programs.iter().any(|p| same_program(p, this)))
    {
        return found("current", None);
    }
    match programs.iter().find(|p| fs::metadata(p).is_ok()) {
        Some(program) => found("another", Some(program.display().to_string())),
        None => found("broken", None),
    }
}

/// Whether two paths name one program: compared with every link resolved, or as written when either cannot be.
fn same_program(a: &Path, b: &Path) -> bool {
    match (fs::canonicalize(a), fs::canonicalize(b)) {
        (Ok(a), Ok(b)) => a == b,
        _ => a == b,
    }
}

/// The program an entry of setup's runs.
fn entry_program(command: &str) -> Option<PathBuf> {
    our_command(command).then(|| {
        PathBuf::from(
            command
                .strip_suffix(&format!("' {ARGUMENTS}"))
                .and_then(|rest| rest.strip_prefix('\''))
                .unwrap_or_default(),
        )
    })
}

/// Adds the entry, or replaces an older one of setup's. Returns `current`, `planned` (a dry run), `installed`, or
/// `updated`; an error in the person's words when it leaves the file alone.
#[cfg(test)]
pub fn add(file: &Path, command: &str, dry: bool) -> Result<&'static str, String> {
    switch_add(Switch::Plans, file, command, dry)
}

/// Adds a switch's entries, replacing every older one of setup's for it. As `add`.
pub fn switch_add(
    switch: Switch,
    file: &Path,
    command: &str,
    dry: bool,
) -> Result<&'static str, String> {
    let folder = file.parent().ok_or("Invalid folder")?;
    if !folder.is_dir() {
        return Err(format!(
            "Claude Code's folder was not found at {}. Start Claude Code once, then run setup again",
            folder.display()
        ));
    }
    let settings = read(file, switch.events())?;
    let before = settings.as_ref().map(|s| match switch {
        Switch::Plans => judge(&s.value, command),
        Switch::Requests => judge_requests(&s.value, command),
    });
    match before.as_ref().map(|f| f.state) {
        Some("current") => return Ok("current"),
        Some("taken") => {
            let reason = before.and_then(|f| f.reason).unwrap_or_default();
            return Err(format!(
                "{reason}; setup leaves the file alone and adds nothing"
            ));
        }
        _ => {}
    }
    if dry {
        return Ok("planned");
    }
    let updated = before.is_some_and(|f| f.state == "broken" || f.state == "another");
    let text = match &settings {
        None => {
            let events: serde_json::Map<String, Value> = switch
                .events()
                .iter()
                .map(|event| (event.to_string(), json!([switch.entry(event, command)])))
                .collect();
            format!("{}\n", pretty(&json!({ "hooks": events }), "  ", ""))
        }
        Some(settings) => {
            let unsafe_change = "settings.json could not be changed safely";
            let mut text = settings.text.clone();
            for event in switch.events().iter().rev() {
                text = without_ours(&text, event, &|g| switch.ours(g)).ok_or(unsafe_change)?;
            }
            for event in switch.events() {
                text =
                    with_entry(&text, event, &switch.entry(event, command)).ok_or(unsafe_change)?;
            }
            let mut expected = settings.value.clone();
            remove_ours(&mut expected, switch);
            for event in switch.events() {
                push_entry(&mut expected, event, switch.entry(event, command));
            }
            check(&text, &expected, switch)?;
            text
        }
    };
    write(file, settings.as_ref().map(|s| s.bytes.as_slice()), &text)?;
    Ok(if updated { "updated" } else { "installed" })
}

/// Takes out every entry setup wrote, and a `PermissionRequest` list or `hooks` it leaves empty. Returns `absent`,
/// `planned`, or `removed`; an error when it leaves the file alone.
#[cfg(test)]
pub fn remove(file: &Path, dry: bool) -> Result<&'static str, String> {
    switch_remove(Switch::Plans, file, "", dry)
}

/// Takes out every entry setup wrote for a switch, and an event's list or `hooks` it leaves empty. As `remove`.
///
/// For requests, on a machine that has both the app and the host, an entry is taken out only when it runs this
/// program (`command`, with links resolved) or a Sidelit that is gone. One that runs another copy that is there is
/// that copy's and stays; when those are all there is, nothing is changed and the refusal names that copy.
pub fn switch_remove(
    switch: Switch,
    file: &Path,
    command: &str,
    dry: bool,
) -> Result<&'static str, String> {
    let Some(settings) = read(file, switch.events())? else {
        return Ok("absent");
    };
    let this = entry_program(command);
    // The program of a group of setup's that is another copy's: one that is there and is not this one.
    let theirs = |group: &Value| -> Option<PathBuf> {
        if switch != Switch::Requests {
            return None;
        }
        let program = entry_program(group["hooks"][0]["command"].as_str()?)?;
        let here = this
            .as_ref()
            .is_some_and(|this| same_program(&program, this));
        (!here && fs::metadata(&program).is_ok()).then_some(program)
    };
    let mine = |group: &Value| switch.ours(group) && theirs(group).is_none();
    let all: Vec<&Value> = switch
        .events()
        .iter()
        .flat_map(|event| event_groups(&settings.value, event))
        .filter(|g| switch.ours(g))
        .collect();
    if all.is_empty() {
        return Ok("absent");
    }
    if !all.iter().any(|g| mine(g)) {
        let other = all.iter().find_map(|g| theirs(g)).unwrap_or_default();
        return Err(format!(
            "The entries for Claude Code requests in {} run another copy of Sidelit, {}, so they are that copy's and nothing was changed. Take them out with that copy's own setup",
            file.display(),
            other.display()
        ));
    }
    if dry {
        return Ok("planned");
    }
    // An entry the person changed by hand is still taken out when the change can be proven to remove it alone.
    let by_hand = || {
        let what = match switch {
            Switch::Plans => "The plan hook's entry",
            Switch::Requests => "An entry for Claude Code requests",
        };
        format!(
            "{what} in {} was changed by hand in a way Sidelit cannot take out safely, so nothing was changed. Remove it there yourself",
            file.display()
        )
    };
    let mut text = settings.text.clone();
    // The last added first, so a file as setup left it comes back byte for byte.
    for event in switch.events().iter().rev() {
        text = without_ours(&text, event, &mine).ok_or_else(by_hand)?;
    }
    let mut expected = settings.value.clone();
    remove_those(&mut expected, switch, &mine);
    check(&text, &expected, switch).map_err(|_| by_hand())?;
    write(file, Some(&settings.bytes), &text)?;
    Ok("removed")
}

/// What `setup --claude-hook` or `setup --claude-requests` reports, in both crates: `status` is what `switch_add` or
/// `switch_remove` returned, or `conflict` when the file was left alone, with `error` saying why.
pub fn switch_setup_result(
    switch: Switch,
    file: &Path,
    command: &str,
    dry: bool,
    removing: bool,
) -> Value {
    let done = if removing {
        switch_remove(switch, file, command, dry)
    } else {
        switch_add(switch, file, command, dry)
    };
    let mut result = json!({"component": switch.component(), "path": file, "command": command});
    match done {
        Ok(status) => result["status"] = json!(status),
        Err(error) => {
            result["status"] = json!("conflict");
            result["error"] = json!(error);
        }
    }
    result
}

/// What doctor reports for the hook, in both crates.
pub fn doctor_value(file: &Path, command: &str) -> Value {
    switch_doctor_value(Switch::Plans, file, command)
}

/// What doctor reports for a switch.
pub fn switch_doctor_value(switch: Switch, file: &Path, command: &str) -> Value {
    let found = switch_state(switch, file, command);
    let mut value =
        json!({"path": file, "state": found.state, "reason": found.reason, "command": command});
    if let Some(note) = found.note {
        value["note"] = json!(note);
    }
    value
}

/// The words setup and doctor print for the hook, or for requests when `result` is theirs.
pub fn setup_words(result: &Value) -> String {
    let path = result["path"].as_str().unwrap_or("settings.json");
    let requests = result["component"] == Switch::Requests.component();
    let said = match result["status"].as_str().unwrap_or("") {
        "installed" if requests => {
            "added; Claude Code sessions started from now on can take requests from Sidelit"
        }
        "installed" => "added; Claude Code's plans now open in Sidelit for your verdict",
        "updated" => "updated to run this Sidelit",
        "current" => "already on",
        "planned" => "would be changed (dry run)",
        "removed" => "removed",
        "absent" => "not there; nothing to remove",
        _ => "left alone",
    };
    let name = if requests {
        Switch::Requests.name()
    } else {
        Switch::Plans.name()
    };
    let mut words = format!("{name}: {said} — {path}");
    if let Some(error) = result["error"].as_str() {
        words.push_str(&format!("\n  {error}."));
    }
    words
}

/// The change keeps every other key and value: the new text must parse to exactly what was expected, but for an
/// empty event list or `hooks` object of the switch's, which removal keeps when the file had it and drops otherwise.
fn check(text: &str, expected: &Value, switch: Switch) -> Result<(), String> {
    let plain = |mut value: Value| {
        if let Some(hooks) = value.get_mut("hooks").and_then(Value::as_object_mut) {
            for event in switch.events() {
                if hooks
                    .get(*event)
                    .and_then(Value::as_array)
                    .is_some_and(Vec::is_empty)
                {
                    hooks.remove(*event);
                }
            }
            if hooks.is_empty() {
                value.as_object_mut().unwrap().remove("hooks");
            }
        }
        value
    };
    match serde_json::from_str::<Value>(text) {
        Ok(value) if plain(value.clone()) == plain(expected.clone()) => Ok(()),
        _ => Err("settings.json could not be changed safely; it was left alone".into()),
    }
}

fn remove_ours(value: &mut Value, switch: Switch) {
    remove_those(value, switch, &|g| switch.ours(g))
}

/// Takes the groups `those` names out of a switch's events, and an event's list or `hooks` that leaves empty.
fn remove_those(value: &mut Value, switch: Switch, those: &dyn Fn(&Value) -> bool) {
    let Some(hooks) = value.get_mut("hooks").and_then(Value::as_object_mut) else {
        return;
    };
    let mut changed = false;
    for event in switch.events() {
        let Some(list) = hooks.get_mut(*event).and_then(Value::as_array_mut) else {
            continue;
        };
        let before = list.len();
        list.retain(|g| !those(g));
        if list.len() == before {
            continue;
        }
        changed = true;
        if list.is_empty() {
            hooks.remove(*event);
        }
    }
    if changed && hooks.is_empty() {
        value.as_object_mut().unwrap().remove("hooks");
    }
}

fn push_entry(value: &mut Value, event: &str, entry: Value) {
    let root = value.as_object_mut().unwrap();
    let hooks = root.entry("hooks").or_insert_with(|| json!({}));
    let list = hooks
        .as_object_mut()
        .unwrap()
        .entry(event)
        .or_insert_with(|| json!([]));
    list.as_array_mut().unwrap().push(entry);
}

/// Replaces the file by a temporary file in the same folder, renamed over it, with the old file's permissions; only
/// when the file is still what was read (`before`, or none).
fn write(file: &Path, before: Option<&[u8]>, text: &str) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    let folder = file.parent().ok_or("Invalid folder")?;
    let mode = fs::metadata(file)
        .map(|m| m.permissions().mode() & 0o777)
        .unwrap_or(0o600);
    let mut temp = tempfile::Builder::new()
        .prefix(".settings.json.sidelit-")
        .tempfile_in(folder)
        .map_err(|e| e.to_string())?;
    temp.write_all(text.as_bytes())
        .and_then(|_| temp.as_file().sync_all())
        .and_then(|_| fs::set_permissions(temp.path(), fs::Permissions::from_mode(mode)))
        .map_err(|e| e.to_string())?;
    let now = match fs::symlink_metadata(file) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Ok(m) if m.is_file() => crate::files::read_bytes(file, MAX_SETTINGS).ok(),
        _ => Some(vec![]),
    };
    if now.as_deref() != before {
        return Err(
            "settings.json changed while setup ran; it was left alone. Run setup again".into(),
        );
    }
    match before {
        // A file that appeared since is never replaced.
        None => temp.persist_noclobber(file).map(|_| ()),
        Some(_) => temp.persist(file).map(|_| ()),
    }
    .map_err(|e| format!("Could not write settings.json: {}", e.error))
}

// A JSON text with where each part is, so a change touches only the bytes it must.

#[derive(Debug)]
enum Node {
    Object {
        start: usize,
        end: usize,
        /// Each member: its name, where its name starts, and its value.
        members: Vec<(String, usize, Node)>,
    },
    Array {
        start: usize,
        end: usize,
        items: Vec<Node>,
    },
    Scalar {
        start: usize,
        end: usize,
    },
}

impl Node {
    fn start(&self) -> usize {
        match self {
            Node::Object { start, .. } | Node::Array { start, .. } | Node::Scalar { start, .. } => {
                *start
            }
        }
    }
    fn end(&self) -> usize {
        match self {
            Node::Object { end, .. } | Node::Array { end, .. } | Node::Scalar { end, .. } => *end,
        }
    }
}

fn member<'a>(members: &'a [(String, usize, Node)], name: &str) -> Option<(usize, &'a Node)> {
    members
        .iter()
        .enumerate()
        .find(|(_, (key, _, _))| key == name)
        .map(|(i, (_, _, node))| (i, node))
}

fn duplicated(members: &[(String, usize, Node)]) -> bool {
    let mut names: Vec<&str> = members.iter().map(|(k, _, _)| k.as_str()).collect();
    names.sort_unstable();
    names.windows(2).any(|w| w[0] == w[1])
}

struct Scanner<'a> {
    text: &'a str,
    at: usize,
    depth: usize,
}

impl Scanner<'_> {
    fn byte(&self) -> Option<u8> {
        self.text.as_bytes().get(self.at).copied()
    }
    fn space(&mut self) {
        while matches!(self.byte(), Some(b' ' | b'\t' | b'\n' | b'\r')) {
            self.at += 1;
        }
    }
    fn string(&mut self) -> Option<(usize, usize)> {
        let start = self.at;
        self.at += 1;
        loop {
            match self.byte()? {
                b'\\' => self.at += 2,
                b'"' => {
                    self.at += 1;
                    return Some((start, self.at));
                }
                _ => self.at += 1,
            }
        }
    }
    fn value(&mut self) -> Option<Node> {
        self.space();
        let start = self.at;
        match self.byte()? {
            b'{' | b'[' if self.depth >= 64 => None,
            b'{' => {
                self.depth += 1;
                self.at += 1;
                let mut members = vec![];
                self.space();
                if self.byte()? != b'}' {
                    loop {
                        self.space();
                        if self.byte()? != b'"' {
                            return None;
                        }
                        let (from, to) = self.string()?;
                        let key: String = serde_json::from_str(&self.text[from..to]).ok()?;
                        self.space();
                        if self.byte()? != b':' {
                            return None;
                        }
                        self.at += 1;
                        let value = self.value()?;
                        members.push((key, from, value));
                        self.space();
                        match self.byte()? {
                            b',' => self.at += 1,
                            b'}' => break,
                            _ => return None,
                        }
                    }
                }
                self.at += 1;
                self.depth -= 1;
                Some(Node::Object {
                    start,
                    end: self.at,
                    members,
                })
            }
            b'[' => {
                self.depth += 1;
                self.at += 1;
                let mut items = vec![];
                self.space();
                if self.byte()? != b']' {
                    loop {
                        items.push(self.value()?);
                        self.space();
                        match self.byte()? {
                            b',' => self.at += 1,
                            b']' => break,
                            _ => return None,
                        }
                    }
                }
                self.at += 1;
                self.depth -= 1;
                Some(Node::Array {
                    start,
                    end: self.at,
                    items,
                })
            }
            b'"' => {
                let (start, end) = self.string()?;
                Some(Node::Scalar { start, end })
            }
            _ => {
                while !matches!(
                    self.byte(),
                    None | Some(b',' | b'}' | b']' | b' ' | b'\t' | b'\n' | b'\r')
                ) {
                    self.at += 1;
                }
                (self.at > start).then_some(Node::Scalar {
                    start,
                    end: self.at,
                })
            }
        }
    }
}

/// The text's one value and where its parts are, for a text serde_json reads as JSON.
fn scan(text: &str) -> Option<Node> {
    serde_json::from_str::<Value>(text).ok()?;
    let mut scanner = Scanner {
        text,
        at: 0,
        depth: 0,
    };
    let node = scanner.value()?;
    scanner.space();
    (scanner.at == text.len()).then_some(node)
}

/// The spaces and tabs that start the line `at` is on.
fn lead(text: &str, at: usize) -> &str {
    let line = text[..at].rfind('\n').map_or(0, |i| i + 1);
    let rest = &text[line..];
    &rest[..rest.len() - rest.trim_start_matches([' ', '\t']).len()]
}

/// Whether only spaces and tabs come before `at` on its line.
fn starts_line(text: &str, at: usize) -> bool {
    let line = text[..at].rfind('\n').map_or(0, |i| i + 1);
    text[line..at].chars().all(|c| c == ' ' || c == '\t')
}

/// The indent the file steps by: its first member's, or two spaces.
fn unit(text: &str, root: &Node) -> String {
    match root {
        Node::Object { members, .. } => members
            .first()
            .filter(|(_, at, _)| starts_line(text, *at))
            .map(|(_, at, _)| lead(text, *at).to_string())
            .filter(|lead| !lead.is_empty())
            .unwrap_or_else(|| "  ".into()),
        _ => "  ".into(),
    }
}

/// A value written as the file writes: over lines indented by `unit` after `base`, or on one line. The entry's
/// names come in the order Claude Code's documentation writes them, so the person reads the matcher first.
fn pretty(value: &Value, unit: &str, base: &str) -> String {
    render(value, Some(unit), base)
}

fn render(value: &Value, unit: Option<&str>, base: &str) -> String {
    let rank = |name: &str| match name {
        "matcher" | "type" => 0,
        "hooks" => 1,
        "command" => 2,
        "timeout" => 3,
        _ => 4,
    };
    let inner = unit.map(|unit| format!("{base}{unit}"));
    let inner = inner.as_deref().unwrap_or("");
    let (open, close, parts): (&str, &str, Vec<String>) = match value {
        Value::Object(map) if !map.is_empty() => {
            let mut names: Vec<&String> = map.keys().collect();
            names.sort_by_key(|name| (rank(name), name.as_str()));
            let parts = names
                .into_iter()
                .map(|name| format!("{}: {}", json!(name), render(&map[name], unit, inner)))
                .collect();
            ("{", "}", parts)
        }
        Value::Array(items) if !items.is_empty() => {
            let parts = items.iter().map(|item| render(item, unit, inner)).collect();
            ("[", "]", parts)
        }
        other => return other.to_string(),
    };
    match unit {
        Some(_) => format!(
            "{open}\n{inner}{}\n{base}{close}",
            parts.join(&format!(",\n{inner}"))
        ),
        None => format!("{open}{}{close}", parts.join(", ")),
    }
}

/// Adds `piece` (a member's `"name": value`, or an item) as the last in the container from `open` to `close`, whose
/// parts are at `spans`. `piece` is given the indent it starts at, or none on one line.
fn append(
    text: &str,
    open: usize,
    close: usize,
    spans: &[(usize, usize)],
    unit: &str,
    piece: impl Fn(Option<&str>) -> String,
) -> String {
    // Lines end as the file's do.
    let nl = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let lines = |added: String| added.replace('\n', nl);
    let mut out = String::with_capacity(text.len() + 512);
    match spans.last() {
        Some(&(start, end)) => {
            let added = if starts_line(text, start) {
                let indent = lead(text, start);
                lines(format!(",\n{indent}{}", piece(Some(indent))))
            } else {
                format!(", {}", piece(None))
            };
            out.push_str(&text[..end]);
            out.push_str(&added);
            out.push_str(&text[end..]);
        }
        None => {
            // An empty container's own space is kept after the piece when it spans lines, so taking the piece out
            // again gives back the bytes.
            let space = &text[open + 1..close - 1];
            let inside = if text.contains('\n') {
                let outer = lead(text, open);
                let indent = format!("{outer}{unit}");
                let head = lines(format!("\n{indent}{}", piece(Some(&indent))));
                if space.contains('\n') && space.trim().is_empty() {
                    format!("{head}{space}")
                } else {
                    format!("{head}{nl}{outer}")
                }
            } else {
                piece(None)
            };
            out.push_str(&text[..open + 1]);
            out.push_str(&inside);
            out.push_str(&text[close - 1..]);
        }
    }
    out
}

/// Takes out the part at `index` of the container from `open` to `close`, with the comma and space that joined it.
fn cut(text: &str, open: usize, close: usize, spans: &[(usize, usize)], index: usize) -> String {
    let (from, to) = match (spans.len(), index) {
        (1, _) => (open + 1, close - 1),
        (n, i) if i + 1 < n => (spans[i].0, spans[i + 1].0),
        (_, i) => (spans[i - 1].1, spans[i].1),
    };
    format!("{}{}", &text[..from], &text[to..])
}

fn member_spans(members: &[(String, usize, Node)]) -> Vec<(usize, usize)> {
    members.iter().map(|(_, at, v)| (*at, v.end())).collect()
}

/// The text with the entry added after the last group under `hooks.EVENT`, making either when missing.
fn with_entry(text: &str, event: &str, entry: &Value) -> Option<String> {
    let root = scan(text)?;
    let unit = unit(text, &root);
    let Node::Object {
        start,
        end,
        members,
    } = &root
    else {
        return None;
    };
    let item = |value: Value| {
        let unit = unit.clone();
        move |indent: Option<&str>| match indent {
            Some(indent) => pretty(&value, &unit, indent),
            None => render(&value, None, ""),
        }
    };
    let named = |name: &'static str, value: Value| {
        let item = item(value);
        move |indent: Option<&str>| format!("{}: {}", json!(name), item(indent))
    };
    let Some((_, hooks)) = member(members, "hooks") else {
        let value = json!({ event: [entry] });
        return Some(append(
            text,
            *start,
            *end,
            &member_spans(members),
            &unit,
            named("hooks", value),
        ));
    };
    let Node::Object {
        start,
        end,
        members,
    } = hooks
    else {
        return None;
    };
    let Some((_, list)) = member(members, event) else {
        let value = json!([entry]);
        let item = item(value);
        return Some(append(
            text,
            *start,
            *end,
            &member_spans(members),
            &unit,
            move |indent: Option<&str>| format!("{}: {}", json!(event), item(indent)),
        ));
    };
    let Node::Array { start, end, items } = list else {
        return None;
    };
    let spans: Vec<_> = items.iter().map(|n| (n.start(), n.end())).collect();
    Some(append(
        text,
        *start,
        *end,
        &spans,
        &unit,
        item(entry.clone()),
    ))
}

/// What is left of a container from `open` to `close` once its only part, ending at `end`, is taken out: with the
/// space after the part kept (as `append` leaves it), and bare.
fn emptied(text: &str, open: usize, close: usize, end: usize) -> [String; 2] {
    [
        format!("{}{}", &text[..open + 1], &text[end..]),
        format!("{}{}", &text[..open + 1], &text[close - 1..]),
    ]
}

/// The text with every group of setup's under `hooks.EVENT` taken out, then that list or `hooks` if it leaves them
/// empty.
/// When the file is as setup's add left it, the result is the file as it was before, byte for byte: of the ways to
/// take the last group out (keeping the empty list or `hooks`, or not), the one that adding the group again turns
/// back into this text.
fn without_ours(original: &str, event: &str, ours: &dyn Fn(&Value) -> bool) -> Option<String> {
    let mut text = original.to_string();
    // One part at a time, scanning again after each.
    for _ in 0..1000 {
        let root = scan(&text)?;
        let Node::Object {
            start: root_start,
            end: root_end,
            members: root_members,
        } = &root
        else {
            return None;
        };
        let Some((hooks_index, hooks)) = member(root_members, "hooks") else {
            return Some(text);
        };
        let Node::Object {
            start: hooks_start,
            end: hooks_end,
            members,
        } = hooks
        else {
            return None;
        };
        let Some((list_index, list)) = member(members, event) else {
            return Some(text);
        };
        let Node::Array { start, end, items } = list else {
            return None;
        };
        let spans: Vec<_> = items.iter().map(|n| (n.start(), n.end())).collect();
        let values: Vec<Value> = items
            .iter()
            .map(|n| serde_json::from_str(&text[n.start()..n.end()]).unwrap_or(Value::Null))
            .collect();
        let Some(index) = values.iter().position(ours) else {
            return Some(text);
        };
        if items.len() > 1 {
            text = cut(&text, *start, *end, &spans, index);
            continue;
        }
        // The last group in the list. Each way to leave the file, with the one used before when none restores it.
        let list_end = members[list_index].2.end();
        let hooks_end_at = root_members[hooks_index].2.end();
        let mut ways: Vec<String> = emptied(&text, *start, *end, spans[0].1).into();
        let fallback = if members.len() > 1 {
            let way = cut(
                &text,
                *hooks_start,
                *hooks_end,
                &member_spans(members),
                list_index,
            );
            ways.push(way.clone());
            way
        } else {
            ways.extend(emptied(&text, *hooks_start, *hooks_end, list_end));
            let way = if root_members.len() > 1 {
                cut(
                    &text,
                    *root_start,
                    *root_end,
                    &member_spans(root_members),
                    hooks_index,
                )
            } else {
                let [kept, bare] = emptied(&text, *root_start, *root_end, hooks_end_at);
                ways.push(kept);
                bare
            };
            ways.push(way.clone());
            way
        };
        // Most taken out first: when two ways would both give this text back (an empty list or `hooks` spread over
        // lines reads the same once filled as one setup made), the file is taken to be one setup filled.
        let restores =
            |way: &String| with_entry(way, event, &values[index]).as_deref() == Some(original);
        return Some(ways.into_iter().rev().find(restores).unwrap_or(fallback));
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A hook that panics prints nothing on standard error or output, as `main` sets it up: exit 0 for the events of
    /// requests, and the documented exit 1 of a failure inside the plan hook. Run in a child process of this test
    /// binary, since the panic hook is the process's.
    #[test]
    fn a_hook_that_panics_prints_nothing() {
        const NAME: &str = "hooks::tests::a_hook_that_panics_prints_nothing";
        if std::env::var_os("SIDELIT_TEST_HOOK_CHILD").is_some() {
            quiet_panics();
            let code = command(&["claude-code".into()], None, |_| unreachable!());
            std::process::exit(code);
        }
        let plan = serde_json::json!({"hook_event_name": "PermissionRequest", "tool_name": "ExitPlanMode", "tool_input": {"plan": "Do it."}});
        let stop =
            serde_json::json!({"hook_event_name": "Stop", "session_id": "s-1", "prompt_id": "p1"});
        for (input, code) in [(plan, WRONG_WORDS_CODE), (stop, 0)] {
            use std::io::Write;
            let mut child = std::process::Command::new(std::env::current_exe().unwrap())
                .args(["--exact", NAME, "--nocapture", "--test-threads=1", "-q"])
                .env("SIDELIT_TEST_HOOK_CHILD", "1")
                .env("SIDELIT_TEST_HOOK_PANIC", "1")
                .stdin(std::process::Stdio::piped())
                .stdout(std::process::Stdio::piped())
                .stderr(std::process::Stdio::piped())
                .spawn()
                .unwrap();
            child
                .stdin
                .take()
                .unwrap()
                .write_all(input.to_string().as_bytes())
                .unwrap();
            let out = child.wait_with_output().unwrap();
            assert_eq!(out.status.code(), Some(code), "{input}");
            assert_eq!(String::from_utf8_lossy(&out.stderr), "", "{input}");
            // Only the test harness's own line: no decision, no message.
            let stdout = String::from_utf8_lossy(&out.stdout);
            assert!(
                stdout
                    .lines()
                    .all(|l| l.trim().is_empty() || l.starts_with("running ")),
                "{stdout}"
            );
        }
    }
    use std::os::unix::fs::PermissionsExt;

    const COMMAND: &str = "'/Applications/Sidelit.app/Contents/MacOS/sidelit' hook claude-code";

    fn event(tool: &str, tool_input: Value) -> Vec<u8> {
        json!({"session_id": "s", "transcript_path": "/t.jsonl", "cwd": "/", "permission_mode": "plan",
            "hook_event_name": "PermissionRequest", "tool_name": tool, "tool_input": tool_input})
        .to_string()
        .into_bytes()
    }

    fn verdict(verdict: &str, text: &str) -> Outcome {
        Outcome::Verdict {
            verdict: verdict.into(),
            text: text.into(),
        }
    }

    #[test]
    fn only_the_persons_approve_allows_and_with_the_input_unchanged() {
        let dir = tempfile::tempdir().unwrap();
        let plan_file = dir.path().join("refactor-auth.md");
        fs::write(&plan_file, "## Plan\n1. One\n").unwrap();
        let input =
            json!({"plan": "## Plan\n1. One\n", "planFilePath": plan_file, "allowedPrompts": []});
        let approved = claude_code(&event(PLAN_TOOL, input.clone()), None, |path| {
            assert_eq!(path, crate::files::canonical(&plan_file).unwrap());
            verdict("approved", "# Review: approved\n\nNo notes.\n")
        })
        .unwrap();
        let line: Value = serde_json::from_str(&approved).unwrap();
        assert_eq!(
            line,
            json!({"hookSpecificOutput": {"hookEventName": "PermissionRequest",
                "decision": {"behavior": "allow", "updatedInput": input}}})
        );
        let text = "# Review: changes requested\n\n> One\n\nTwo, not one.\n";
        let denied = claude_code(&event(PLAN_TOOL, input.clone()), None, |_| {
            verdict("changes", text)
        })
        .unwrap();
        let line: Value = serde_json::from_str(&denied).unwrap();
        assert_eq!(
            line,
            json!({"hookSpecificOutput": {"hookEventName": "PermissionRequest",
                "decision": {"behavior": "deny", "message": text}}})
        );
        // Everything else is silence, so Claude Code shows its own dialog.
        for outcome in [
            Outcome::NoVerdict("dismissed".into()),
            Outcome::NoVerdict("timeout".into()),
            Outcome::NoVerdict("not_connected".into()),
            Outcome::Invalid("too large".into()),
            verdict("approved", "# Review: changes requested\n"),
            verdict("maybe", "# Review: approved\n"),
            verdict("approved", "# Review: approved\n\u{1b}[2J\n"),
        ] {
            assert_eq!(
                claude_code(&event(PLAN_TOOL, input.clone()), None, |_| outcome.clone()),
                None
            );
        }
    }

    /// The person approves what they read; when the file changed under the review, the original plan is not passed
    /// on as approved.
    #[test]
    fn approve_allows_only_while_the_file_still_holds_the_plan() {
        let plan = "## Plan\n1. One\n";
        let dir = tempfile::tempdir().unwrap();
        let plans = dir.path().join("plans");
        let approved = || verdict("approved", "# Review: approved\n\nNo notes.\n");
        let changes = "# Review: changes requested\n\n> One\n\nTwo.\n";
        let theirs = dir.path().join("plan.md");
        let named = json!({"plan": plan, "planFilePath": theirs});
        // Claude Code's own file, rewritten during the review, or removed.
        for change in [
            (|path: &Path| fs::write(path, "## Plan\n1. Delete everything\n").unwrap())
                as fn(&Path),
            |path: &Path| fs::remove_file(path).unwrap(),
            |path: &Path| {
                fs::remove_file(path).unwrap();
                std::os::unix::fs::symlink("/etc/hosts", path).unwrap();
            },
        ] {
            fs::write(&theirs, plan).unwrap();
            let out = claude_code(&event(PLAN_TOOL, named.clone()), Some(&plans), |path| {
                assert_eq!(path, crate::files::canonical(&theirs).unwrap());
                change(path);
                approved()
            });
            assert_eq!(out, None);
            let _ = fs::remove_file(&theirs);
        }
        // The staged copy, rewritten during the review.
        let bare = json!({"plan": plan});
        let out = claude_code(&event(PLAN_TOOL, bare.clone()), Some(&plans), |path| {
            fs::write(path, "## Plan\n1. Something else\n").unwrap();
            approved()
        });
        assert_eq!(out, None);
        // Unchanged, Approve allows; Send back with notes still denies when the file changed.
        fs::write(&theirs, plan).unwrap();
        let out = claude_code(&event(PLAN_TOOL, named.clone()), Some(&plans), |_| {
            approved()
        })
        .unwrap();
        assert!(out.contains("\"allow\""));
        let out = claude_code(&event(PLAN_TOOL, bare), Some(&plans), |path| {
            fs::write(path, "edited").unwrap();
            verdict("changes", changes)
        })
        .unwrap();
        assert!(out.contains("\"deny\""));
        assert_eq!(fs::read_dir(&plans).unwrap().count(), 0, "every copy went");
    }

    #[test]
    fn input_it_does_not_understand_is_left_to_claude_code() {
        let called = std::cell::Cell::new(false);
        let review = |_: &Path| {
            called.set(true);
            verdict("approved", "# Review: approved\n")
        };
        let plans = tempfile::tempdir().unwrap();
        let plain = json!({"plan": "## Plan"});
        for input in [
            event("Bash", json!({"command": "rm -rf /"})),
            event(PLAN_TOOL, json!("not an object")),
            event(PLAN_TOOL, json!({"plan": 7})),
            event(PLAN_TOOL, json!({"plan": "   "})),
            event(PLAN_TOOL, json!({})),
            json!({"hook_event_name": "PreToolUse", "tool_name": PLAN_TOOL, "tool_input": plain})
                .to_string()
                .into_bytes(),
            json!({"tool_name": PLAN_TOOL, "tool_input": plain})
                .to_string()
                .into_bytes(),
            b"not json".to_vec(),
            vec![],
        ] {
            assert_eq!(claude_code(&input, Some(plans.path()), review), None);
        }
        assert!(!called.get());
        // With no plan, a Markdown file Claude Code names is never reviewed in its place: it may not be the plan.
        let dir = tempfile::tempdir().unwrap();
        let other = dir.path().join("README.md");
        fs::write(&other, "# Not the plan\n").unwrap();
        for input in [
            json!({"planFilePath": other}),
            json!({"plan": null, "planFilePath": other}),
            json!({"plan": "", "planFilePath": other}),
            json!({"plan": ["# Not the plan\n"], "planFilePath": other}),
        ] {
            assert_eq!(
                claude_code(&event(PLAN_TOOL, input), Some(plans.path()), review),
                None
            );
        }
        assert!(!called.get());
        let mut long = event(PLAN_TOOL, plain);
        long.resize(MAX_INPUT as usize + 1, b' ');
        assert_eq!(claude_code(&long, Some(plans.path()), review), None);
        assert!(!called.get());
    }

    #[test]
    fn a_plan_with_no_file_that_holds_it_is_written_out_privately_and_removed() {
        let home = tempfile::tempdir().unwrap();
        let plans = home.path().join("cache/sidelit/plans");
        let elsewhere = home.path().join("refactor-auth.md");
        fs::write(&elsewhere, "an older plan").unwrap();
        for input in [
            json!({"plan": "## New plan\n"}),
            // A file that no longer holds the plan the approval would carry is not the one reviewed.
            json!({"plan": "## New plan\n", "planFilePath": elsewhere}),
            json!({"plan": "## New plan\n", "planFilePath": "relative.md"}),
        ] {
            let mut seen = None;
            let out = claude_code(&event(PLAN_TOOL, input.clone()), Some(&plans), |path| {
                use std::os::unix::fs::MetadataExt;
                assert_eq!(fs::read_to_string(path).unwrap(), "## New plan\n");
                assert_eq!(fs::metadata(path).unwrap().mode() & 0o777, 0o600);
                assert_eq!(
                    fs::metadata(path.parent().unwrap()).unwrap().mode() & 0o777,
                    0o700
                );
                assert_eq!(fs::metadata(&plans).unwrap().mode() & 0o777, 0o700);
                assert!(path.starts_with(crate::files::canonical(&plans).unwrap()));
                seen = Some(path.to_path_buf());
                verdict("approved", "# Review: approved\n")
            })
            .unwrap();
            let seen = seen.unwrap();
            let name = seen.file_name().unwrap().to_str().unwrap();
            assert_eq!(
                name,
                if input
                    .get("planFilePath")
                    .is_some_and(|p| p.as_str().unwrap().starts_with('/'))
                {
                    "refactor-auth.md"
                } else {
                    "plan.md"
                }
            );
            assert!(
                !seen.exists() && !seen.parent().unwrap().exists(),
                "removed after the review"
            );
            let line: Value = serde_json::from_str(&out).unwrap();
            assert_eq!(
                line["hookSpecificOutput"]["decision"]["updatedInput"],
                input
            );
        }
        // A plans folder others can open is not used.
        fs::set_permissions(&plans, fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(
            claude_code(
                &event(PLAN_TOOL, json!({"plan": "x"})),
                Some(&plans),
                |_| verdict("approved", "# Review: approved\n")
            ),
            None
        );
    }

    /// A copy left by a hook killed outright goes at a later run, once older than any hook waits; nothing else does.
    #[test]
    fn a_later_run_removes_only_this_users_old_copies_without_following_links() {
        use std::time::{Duration, SystemTime};
        let home = tempfile::tempdir().unwrap();
        let plans = home.path().join("plans");
        fs::create_dir(&plans).unwrap();
        fs::set_permissions(&plans, fs::Permissions::from_mode(0o700)).unwrap();
        let outside = home.path().join("outside");
        fs::create_dir(&outside).unwrap();
        fs::write(outside.join("keep.md"), "mine").unwrap();
        let age = |path: &Path, ago: Duration| {
            let at = SystemTime::now() - ago;
            fs::File::open(path).unwrap().set_modified(at).unwrap();
        };
        let day = Duration::from_secs(24 * 3600);
        for (name, ago) in [
            ("plan-old", LEFT_OVER + Duration::from_secs(60)),
            ("plan-recent", day),
            ("other-old", LEFT_OVER * 2),
        ] {
            let folder = plans.join(name);
            fs::create_dir(&folder).unwrap();
            fs::write(folder.join("plan.md"), "# Plan\n").unwrap();
            std::os::unix::fs::symlink(&outside, folder.join("link")).unwrap();
            age(&folder, ago);
        }
        std::os::unix::fs::symlink(&outside, plans.join("plan-link")).unwrap();
        age(&outside, LEFT_OVER * 2);
        fs::write(plans.join("plan-file"), "x").unwrap();
        age(&plans.join("plan-file"), LEFT_OVER * 2);
        sweep(&plans, SystemTime::now());
        assert!(!plans.join("plan-old").exists());
        for kept in ["plan-recent", "other-old", "plan-file"] {
            assert!(plans.join(kept).exists(), "{kept}");
        }
        assert!(fs::symlink_metadata(plans.join("plan-link")).is_ok());
        assert_eq!(fs::read_to_string(outside.join("keep.md")).unwrap(), "mine");
        // The hook sweeps at each start; a plans folder others can open is not touched.
        age(&plans.join("plan-recent"), LEFT_OVER * 2);
        fs::set_permissions(&plans, fs::Permissions::from_mode(0o755)).unwrap();
        claude_code(b"{}", Some(&plans), |_| unreachable!());
        assert!(plans.join("plan-recent").exists());
        fs::set_permissions(&plans, fs::Permissions::from_mode(0o700)).unwrap();
        claude_code(b"{}", Some(&plans), |_| unreachable!());
        assert!(!plans.join("plan-recent").exists());
    }

    /// A hook still waiting holds a lock on its folder, so its copy outlives a sweep however old the folder looks;
    /// once the hook is gone, however it went, the sweep removes it. The hook is a child process of this test
    /// binary, as a hook is a process of its own: a lock taken in this process would also be held by any child
    /// another test had forked and not yet run, and so would outlast its drop here by a moment.
    #[test]
    fn a_sweep_keeps_a_locked_copy_however_old() {
        use std::io::BufRead;
        use std::time::{Duration, SystemTime};
        const NAME: &str = "hooks::tests::a_sweep_keeps_a_locked_copy_however_old";
        if let Some(folder) = std::env::var_os("SIDELIT_TEST_LOCK_FOLDER") {
            let _held = lock_folder(Path::new(&folder)).expect("a folder locks");
            println!("locked");
            // Until this test kills it, or ends and closes the pipe.
            let _ = std::io::stdin().lines().count();
            std::process::exit(0);
        }
        let home = tempfile::tempdir().unwrap();
        let plans = home.path().join("plans");
        fs::create_dir(&plans).unwrap();
        fs::set_permissions(&plans, fs::Permissions::from_mode(0o700)).unwrap();
        let folder = plans.join("plan-waiting");
        fs::create_dir(&folder).unwrap();
        fs::write(folder.join("plan.md"), "# Plan\n").unwrap();
        let mut hook = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", NAME, "--nocapture", "--test-threads=1", "-q"])
            .env("SIDELIT_TEST_LOCK_FOLDER", &folder)
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null())
            .spawn()
            .unwrap();
        let said = std::io::BufReader::new(hook.stdout.take().unwrap())
            .lines()
            .map_while(|line| line.ok())
            .any(|line| line == "locked");
        assert!(said, "the hook locks its folder");
        assert!(lock_folder(&folder).is_none(), "a second lock is refused");
        let old = SystemTime::now() - LEFT_OVER * 2;
        fs::File::open(&folder).unwrap().set_modified(old).unwrap();
        sweep(&plans, SystemTime::now());
        assert!(folder.join("plan.md").exists());
        // Killed outright: the system lets the lock go as the process ends, and the wait returns after that.
        hook.kill().unwrap();
        hook.wait().unwrap();
        sweep(&plans, SystemTime::now() + Duration::from_secs(1));
        assert!(!folder.exists());
        // A staged copy is locked from the start.
        let (staged, path) = stage(&plans, "# Plan\n", None).unwrap();
        assert!(lock_folder(path.parent().unwrap()).is_none());
        drop(staged);
        assert!(!path.exists());
        // A link is not opened as a folder.
        std::os::unix::fs::symlink(home.path(), plans.join("plan-link")).unwrap();
        assert!(lock_folder(&plans.join("plan-link")).is_none());
    }

    #[test]
    fn the_review_is_asked_for_as_the_command_would_be() {
        let args = review_args(Path::new("/p/plan.md"));
        let review = crate::cli::parse_review(&args[1..], Path::new("/")).unwrap_err();
        assert!(
            !review.contains("plan"),
            "the file need not exist here: {review}"
        );
        assert_eq!(
            args[..5],
            ["review", "--from", CLAUDE_FROM, "--timeout", "86340"]
        );
        const _: () = assert!(
            REVIEW_TIMEOUT <= crate::cli::MAX_REVIEW_TIMEOUT && REVIEW_TIMEOUT < CLAUDE_TIMEOUT
        );
        assert!(crate::cli::from_ok(CLAUDE_FROM));
        assert!(is_hook(&["hook".into()]) && !is_hook(&["--".into(), "hook".into()]));
    }

    fn settings(dir: &Path, text: &str) -> PathBuf {
        let file = dir.join("settings.json");
        fs::write(&file, text).unwrap();
        file
    }

    const SHAPES: &[&str] = &[
        "{}\n",
        "{\n  \"model\": \"opus\",\n  \"permissions\": {\"allow\": [\"Bash(ls)\"]}\n}\n",
        "{\n    \"env\": {\n        \"A\": \"1\"\n    },\n    \"hooks\": {\n        \"Stop\": [\n            {\"hooks\": [{\"type\": \"command\", \"command\": \"say done\"}]}\n        ]\n    }\n}",
        "{\n\t\"hooks\": {\n\t\t\"PermissionRequest\": [\n\t\t\t{\"matcher\": \"Bash\", \"hooks\": [{\"type\": \"command\", \"command\": \"x\"}]}\n\t\t]\n\t},\n\t\"z\": [1, 2.50, true, null, \"\\u00e9\\\"\"]\n}\n",
        "{\"theme\":\"dark\",\"hooks\":{}}",
        "{\n}",
        "{\"hooks\": {\n}}",
        "{\r\n  \"model\": \"opus\"\r\n}\r\n",
        "{\r\n  \"hooks\": {\r\n    \"PermissionRequest\": [\r\n      {\"matcher\": \"Bash\", \"hooks\": []}\r\n    ]\r\n  }\r\n}\r\n",
        // An escaped name is still the name: `hooks` written as \u0068ooks.
        "{\n  \"\\u0068ooks\": {\n    \"Permission\\u0052equest\": [\n      {\"matcher\": \"Bash\", \"hooks\": []}\n    ]\n  }\n}\n",
    ];

    #[test]
    fn setup_adds_one_entry_keeps_every_other_byte_and_removes_it_again() {
        for original in SHAPES {
            let dir = tempfile::tempdir().unwrap();
            let file = settings(dir.path(), original);
            fs::set_permissions(&file, fs::Permissions::from_mode(0o640)).unwrap();
            assert_eq!(state(&file, COMMAND).state, "missing");
            assert_eq!(add(&file, COMMAND, true), Ok("planned"));
            assert_eq!(
                fs::read_to_string(&file).unwrap(),
                *original,
                "a dry run writes nothing"
            );
            assert_eq!(add(&file, COMMAND, false), Ok("installed"), "{original}");
            let text = fs::read_to_string(&file).unwrap();
            let value: Value = serde_json::from_str(&text).unwrap();
            let mut expected: Value = serde_json::from_str(original).unwrap();
            push_entry(&mut expected, "PermissionRequest", entry(COMMAND));
            assert_eq!(value, expected, "{text}");
            // Everything before the place it was added is as it was.
            let same = original
                .bytes()
                .zip(text.bytes())
                .take_while(|(a, b)| a == b)
                .count();
            assert!(
                same * 2 >= original.len() || original.len() < 40,
                "{original}\n{text}"
            );
            use std::os::unix::fs::MetadataExt;
            assert_eq!(fs::metadata(&file).unwrap().mode() & 0o777, 0o640);
            assert_eq!(state(&file, COMMAND).state, "current");
            assert_eq!(add(&file, COMMAND, false), Ok("current"));
            if original.contains("\r\n") {
                assert!(
                    !text.replace("\r\n", "").contains('\n'),
                    "lines end as the file's do: {text:?}"
                );
            }
            assert_eq!(remove(&file, false), Ok("removed"));
            let back = fs::read_to_string(&file).unwrap();
            assert_eq!(back, *original, "removing gives back the bytes");
            assert_eq!(remove(&file, false), Ok("absent"));
            assert!(
                fs::read_dir(dir.path()).unwrap().count() == 1,
                "no temporary file left"
            );
        }
    }

    #[test]
    fn requests_add_their_entries_beside_every_other_hook_and_take_out_only_their_own() {
        let requests = Switch::Requests;
        for original in SHAPES {
            let dir = tempfile::tempdir().unwrap();
            let file = settings(dir.path(), original);
            assert_eq!(switch_state(requests, &file, COMMAND).state, "missing");
            assert_eq!(switch_add(requests, &file, COMMAND, true), Ok("planned"));
            assert_eq!(fs::read_to_string(&file).unwrap(), *original);
            assert_eq!(
                switch_add(requests, &file, COMMAND, false),
                Ok("installed"),
                "{original}"
            );
            let value: Value = serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
            let mut expected: Value = serde_json::from_str(original).unwrap();
            for event in REQUEST_EVENTS {
                push_entry(&mut expected, event, requests.entry(event, COMMAND));
            }
            assert_eq!(value, expected);
            // The waiters run in the background and wake the session; the others only record.
            for event in REQUEST_EVENTS {
                let hook = &value["hooks"][event].as_array().unwrap().last().unwrap()["hooks"][0];
                let waits = event == "SessionStart" || event == "Stop";
                assert_eq!(hook["asyncRewake"] == true, waits, "{event}");
                assert_eq!(hook["async"] == true, waits, "{event}");
                assert!(hook.get("matcher").is_none());
            }
            assert_eq!(switch_state(requests, &file, COMMAND).state, "current");
            assert_eq!(switch_add(requests, &file, COMMAND, false), Ok("current"));
            assert_eq!(
                state(&file, COMMAND).state,
                "missing",
                "the plan hook is a choice of its own"
            );
            assert_eq!(
                switch_remove(requests, &file, COMMAND, false),
                Ok("removed")
            );
            assert_eq!(
                fs::read_to_string(&file).unwrap(),
                *original,
                "removing gives back the bytes"
            );
            assert_eq!(switch_remove(requests, &file, COMMAND, false), Ok("absent"));
            // With the plan hook on first, each comes and goes without the other, byte for byte.
            assert_eq!(add(&file, COMMAND, false), Ok("installed"));
            let planned = fs::read_to_string(&file).unwrap();
            assert_eq!(switch_add(requests, &file, COMMAND, false), Ok("installed"));
            assert_eq!(state(&file, COMMAND).state, "current");
            assert_eq!(
                switch_remove(requests, &file, COMMAND, false),
                Ok("removed")
            );
            assert_eq!(fs::read_to_string(&file).unwrap(), planned);
            assert_eq!(remove(&file, false), Ok("removed"));
            assert_eq!(fs::read_to_string(&file).unwrap(), *original, "{original}");
            // Turned on the other way round, taking requests out keeps the plan hook, and every other value.
            switch_add(requests, &file, COMMAND, false).unwrap();
            add(&file, COMMAND, false).unwrap();
            assert_eq!(
                switch_remove(requests, &file, COMMAND, false),
                Ok("removed")
            );
            assert_eq!(state(&file, COMMAND).state, "current");
            assert_eq!(switch_state(requests, &file, COMMAND).state, "missing");
            let mut left: Value =
                serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
            remove_ours(&mut left, Switch::Plans);
            for event in REQUEST_EVENTS {
                if left["hooks"][event] == json!([]) {
                    left["hooks"].as_object_mut().unwrap().remove(event);
                }
            }
            if left["hooks"] == json!({}) && !original.contains("ooks") {
                left.as_object_mut().unwrap().remove("hooks");
            }
            assert_eq!(
                left,
                serde_json::from_str::<Value>(original).unwrap(),
                "{original}"
            );
        }
    }

    #[test]
    fn other_hooks_under_the_same_events_never_take_them_and_a_missing_entry_is_mended() {
        let requests = Switch::Requests;
        let dir = tempfile::tempdir().unwrap();
        let theirs = r#"{"hooks": {"Stop": [{"hooks": [{"type": "command", "command": "say done", "async": true, "asyncRewake": true}]}], "SessionStart": [{"matcher": "startup", "hooks": [{"type": "command", "command": "echo hi"}]}]}}"#;
        let file = settings(dir.path(), theirs);
        assert_eq!(switch_add(requests, &file, COMMAND, false), Ok("installed"));
        let value: Value = serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(value["hooks"]["Stop"].as_array().unwrap().len(), 2);
        assert_eq!(value["hooks"]["Stop"][0]["hooks"][0]["command"], "say done");
        assert_eq!(switch_state(requests, &file, COMMAND).state, "current");
        // One of setup's entries taken out by hand: broken, and adding puts it back.
        let mut cut = value.clone();
        cut["hooks"]["UserPromptSubmit"] = json!([]);
        fs::write(&file, serde_json::to_string_pretty(&cut).unwrap()).unwrap();
        assert_eq!(switch_state(requests, &file, COMMAND).state, "broken");
        assert_eq!(switch_add(requests, &file, COMMAND, false), Ok("updated"));
        assert_eq!(switch_state(requests, &file, COMMAND).state, "current");
        // Running a Sidelit that is gone: broken; another copy that is there: another.
        let gone = "'/nowhere/sidelit' hook claude-code";
        let other = tempfile::tempdir().unwrap();
        let file2 = settings(other.path(), "{}");
        switch_add(requests, &file2, gone, false).unwrap();
        assert_eq!(switch_state(requests, &file2, COMMAND).state, "broken");
        assert_eq!(switch_add(requests, &file2, COMMAND, false), Ok("updated"));
        assert_eq!(switch_state(requests, &file2, COMMAND).state, "current");
        assert_eq!(
            switch_remove(requests, &file, COMMAND, false),
            Ok("removed")
        );
        let back: Value = serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(back, serde_json::from_str::<Value>(theirs).unwrap());
    }

    /// On a machine with the app and the host, each copy's `--remove` (and Turn Off) leaves the other's entries.
    #[test]
    fn removing_requests_takes_out_this_copys_entries_and_never_another_copys_that_is_there() {
        let requests = Switch::Requests;
        let dir = tempfile::tempdir().unwrap();
        let dir = fs::canonicalize(dir.path()).unwrap();
        let (this, other, link) = (
            dir.join("a/sidelit"),
            dir.join("b/sidelit-host"),
            dir.join("l/sidelit"),
        );
        for program in [&this, &other] {
            fs::create_dir_all(program.parent().unwrap()).unwrap();
            fs::write(program, "").unwrap();
        }
        fs::create_dir_all(link.parent().unwrap()).unwrap();
        std::os::unix::fs::symlink(&this, &link).unwrap();
        let gone = dir.join("gone/sidelit");
        let command = |program: &Path| command_line(program).unwrap();
        let file = dir.join("settings.json");
        // One entry of setup's under each event, running the program given, beside a hook of the person's.
        let with = |programs: [&Path; 5]| {
            let mut value = json!({"model": "opus", "hooks": {"Stop": [{"hooks": [{"type": "command", "command": "say done"}]}]}});
            for (event, program) in REQUEST_EVENTS.iter().zip(programs) {
                push_entry(&mut value, event, requests.entry(event, &command(program)));
            }
            let text = format!("{}\n", serde_json::to_string_pretty(&value).unwrap());
            fs::write(&file, &text).unwrap();
            text
        };
        // All of them another copy's that is there: nothing is changed, dry or not, and the refusal names it.
        let theirs = with([&other; 5]);
        for dry in [true, false] {
            let refused = switch_remove(requests, &file, &command(&this), dry).unwrap_err();
            assert!(refused.contains(other.to_str().unwrap()), "{refused}");
            assert!(
                refused.contains("so they are that copy's and nothing was changed"),
                "{refused}"
            );
            assert_eq!(fs::read_to_string(&file).unwrap(), theirs);
        }
        let result = switch_setup_result(requests, &file, &command(&this), false, true);
        assert_eq!(result["status"], "conflict");
        assert_eq!(fs::read_to_string(&file).unwrap(), theirs);
        // That copy takes them out itself, by any path to it.
        assert_eq!(
            switch_remove(requests, &file, &command(&other), false),
            Ok("removed")
        );
        let value: Value = serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(
            value,
            json!({"model": "opus", "hooks": {"Stop": [{"hooks": [{"type": "command", "command": "say done"}]}]}})
        );
        // This copy's, by a link to it too, and one whose Sidelit is gone, go; another copy's stay where they are.
        with([&link, &this, &gone, &other, &other]);
        assert_eq!(
            switch_remove(requests, &file, &command(&this), false),
            Ok("removed")
        );
        let value: Value = serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
        let ours = |event: &str| {
            event_groups(&value, event)
                .iter()
                .filter(|g| requests.ours(g))
                .map(|g| g["hooks"][0]["command"].as_str().unwrap().to_string())
                .collect::<Vec<_>>()
        };
        for event in ["SessionStart", "Stop", "UserPromptSubmit"] {
            assert!(ours(event).is_empty(), "{event}");
        }
        for event in ["StopFailure", "SessionEnd"] {
            assert_eq!(ours(event), [command(&other)], "{event}");
        }
        assert_eq!(value["hooks"]["Stop"][0]["hooks"][0]["command"], "say done");
        assert_eq!(
            switch_state(requests, &file, &command(&this)).state,
            "another"
        );
        // Entries whose Sidelit is gone are nobody's: either copy takes them out.
        with([&gone; 5]);
        assert_eq!(
            switch_remove(requests, &file, &command(&other), false),
            Ok("removed")
        );
        assert_eq!(
            switch_state(requests, &file, &command(&this)).state,
            "missing"
        );
    }

    /// An empty `hooks` or `PermissionRequest` spread over lines reads, once setup fills it, the same as one setup
    /// made, so removal cannot tell them apart: it takes the empty part out and keeps every other key and value.
    #[test]
    fn an_empty_hooks_part_over_lines_may_go_with_our_entry_and_nothing_else_does() {
        for original in [
            "{\n  \"hooks\": {}\n}\n",
            "{\n  \"hooks\": {\n  }\n}\n",
            "{\n  \"hooks\": {\n    \"PermissionRequest\": []\n  }\n}\n",
            "{\n  \"hooks\": {\n    \"PermissionRequest\": [\n    ]\n  }\n}\n",
            "{\n  \"a\": 1,\n  \"hooks\": {\n    \"Stop\": [],\n    \"PermissionRequest\": []\n  }\n}\n",
            "{\"hooks\": {\"PermissionRequest\": []}, \"theme\": \"dark\"}",
            "{\n}\n",
            "{\r\n}\r\n",
        ] {
            let dir = tempfile::tempdir().unwrap();
            let file = settings(dir.path(), original);
            assert_eq!(add(&file, COMMAND, false), Ok("installed"));
            assert_eq!(remove(&file, false), Ok("removed"));
            let back = fs::read_to_string(&file).unwrap();
            let original_value: Value = serde_json::from_str(original).unwrap();
            // Every key and value but an empty hooks part is as it was.
            assert!(check(&back, &original_value, Switch::Plans).is_ok(), "{original}\n{back}");
            assert_eq!(remove(&file, false), Ok("absent"));
        }
    }

    /// The reason names what the matcher is, and never claims a plain list matches ExitPlanMode when Sidelit cannot
    /// tell.
    #[test]
    fn a_taken_matcher_is_described_as_what_it_is() {
        let reason = |matcher: Value| taken_reason(&json!({"matcher": matcher, "hooks": []}));
        assert!(reason(json!("*")).contains("matches every tool"));
        assert!(reason(json!("Exit.*")).contains("a pattern, which may match ExitPlanMode"));
        assert!(reason(json!("Bash|ExitPlanMode")).contains("which names ExitPlanMode"));
        for unclear in ["Bash Edit", "exitplanmode", "Bash||Edit", "Bash,"] {
            let said = reason(json!(unclear));
            assert!(
                said.contains("Sidelit cannot tell what it matches"),
                "{said}"
            );
            assert!(
                !said.contains("may match") && !said.contains("names ExitPlanMode"),
                "{said}"
            );
        }
        assert!(taken_reason(&json!({"hooks": []})).contains("no matcher"));
    }

    /// A file that allows ExitPlanMode outright is said so, in doctor and the dialog, and is not rewritten.
    #[test]
    fn a_file_that_allows_plans_outright_says_so_and_is_left_as_it_is() {
        let dir = tempfile::tempdir().unwrap();
        let text = "{\n  \"permissions\": {\"allow\": [\"Bash(ls)\", \"ExitPlanMode\"]}\n}\n";
        let file = settings(dir.path(), text);
        let found = state(&file, COMMAND);
        assert_eq!(
            (found.state, found.note.as_deref()),
            ("missing", Some(ALLOWED_NOTE))
        );
        assert_eq!(doctor_value(&file, COMMAND)["note"], ALLOWED_NOTE);
        assert_eq!(add(&file, COMMAND, false), Ok("installed"));
        assert_eq!(state(&file, COMMAND).note.as_deref(), Some(ALLOWED_NOTE));
        assert_eq!(remove(&file, false), Ok("removed"));
        assert_eq!(fs::read_to_string(&file).unwrap(), text);
        // Only the rule exactly: a pattern or another tool's rule says nothing.
        for other in [
            "{\"permissions\": {\"allow\": [\"ExitPlanMode(*)\", \"Bash\"]}}",
            "{\"permissions\": {\"deny\": [\"ExitPlanMode\"]}}",
            "{}",
        ] {
            let file = settings(dir.path(), other);
            assert_eq!(state(&file, COMMAND).note, None, "{other}");
            assert!(doctor_value(&file, COMMAND).get("note").is_none());
        }
    }

    /// Our entry is not always last: the person may add a group after it. Removal takes out only ours, with the comma
    /// that joined it, and keeps the rest as written.
    #[test]
    fn removing_our_entry_from_the_middle_of_the_list_keeps_the_others() {
        let theirs =
            |name: &str| json!({"matcher": name, "hooks": [{"type": "command", "command": "x"}]});
        let text = format!(
            "{{\n  \"hooks\": {{\n    \"PermissionRequest\": [\n      {},\n      {},\n      {}\n    ]\n  }}\n}}\n",
            theirs("Bash"),
            entry(COMMAND),
            theirs("Edit")
        );
        let dir = tempfile::tempdir().unwrap();
        let file = settings(dir.path(), &text);
        assert_eq!(state(&file, COMMAND).state, "current");
        assert_eq!(remove(&file, false), Ok("removed"));
        assert_eq!(
            fs::read_to_string(&file).unwrap(),
            format!(
                "{{\n  \"hooks\": {{\n    \"PermissionRequest\": [\n      {},\n      {}\n    ]\n  }}\n}}\n",
                theirs("Bash"),
                theirs("Edit")
            )
        );
        // First in the list, on one line.
        let text = format!(
            "{{\"hooks\": {{\"PermissionRequest\": [{}, {}]}}}}",
            entry(COMMAND),
            theirs("Edit")
        );
        let file = settings(dir.path(), &text);
        assert_eq!(remove(&file, false), Ok("removed"));
        assert_eq!(
            fs::read_to_string(&file).unwrap(),
            format!(
                "{{\"hooks\": {{\"PermissionRequest\": [{}]}}}}",
                theirs("Edit")
            )
        );
    }

    #[test]
    fn setup_writes_a_new_file_and_replaces_only_its_own_older_entry() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("settings.json");
        assert_eq!(add(&file, COMMAND, false), Ok("installed"));
        let value: Value = serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(
            value,
            json!({"hooks": {"PermissionRequest": [entry(COMMAND)]}})
        );
        // An entry of setup's whose program is gone is broken, and is replaced in place of a second one.
        let gone = dir.path().join("gone/sidelit");
        let gone_command = command_line(&gone).unwrap();
        let here = dir.path().join("here/sidelit");
        fs::create_dir_all(here.parent().unwrap()).unwrap();
        fs::write(&here, "").unwrap();
        let here_command = command_line(&here).unwrap();
        assert_eq!(
            state(&file, &here_command).state,
            "broken",
            "COMMAND's program is not on this machine"
        );
        assert_eq!(add(&file, &gone_command, false), Ok("updated"));
        assert_eq!(state(&file, &here_command).state, "broken");
        // This program's entry with keys the person changed is on, and setup leaves it as it is.
        let mut odd = entry(&here_command);
        odd["hooks"][0]["timeout"] = json!(60);
        odd["hooks"][0]["statusMessage"] = json!("Waiting for Sidelit");
        let hand = json!({"hooks": {"PermissionRequest": [odd]}}).to_string();
        fs::write(&file, &hand).unwrap();
        assert_eq!(state(&file, &here_command).state, "current");
        assert_eq!(add(&file, &here_command, false), Ok("current"));
        assert_eq!(fs::read_to_string(&file).unwrap(), hand);
        assert_eq!(remove(&file, false), Ok("removed"));
        assert_eq!(fs::read_to_string(&file).unwrap(), "{}");
        // The same program by another path: a link to it, or the program a link names.
        let link = dir.path().join("bin/sidelit");
        fs::create_dir_all(link.parent().unwrap()).unwrap();
        std::os::unix::fs::symlink(&here, &link).unwrap();
        let link_command = command_line(&link).unwrap();
        for (written, running) in [
            (&here_command, &link_command),
            (&link_command, &here_command),
        ] {
            let text = json!({"hooks": {"PermissionRequest": [entry(written)]}}).to_string();
            fs::write(&file, &text).unwrap();
            assert_eq!(
                state(&file, running).state,
                "current",
                "{written} for {running}"
            );
            assert_eq!(add(&file, running, false), Ok("current"));
            assert_eq!(fs::read_to_string(&file).unwrap(), text, "not rewritten");
        }
        // Another Sidelit that is there is that copy's, named; setup by name here still takes it over.
        let other = dir.path().join("other/sidelit");
        fs::create_dir_all(other.parent().unwrap()).unwrap();
        fs::write(&other, "").unwrap();
        let other_command = command_line(&other).unwrap();
        fs::write(
            &file,
            json!({"hooks": {"PermissionRequest": [entry(&other_command)]}}).to_string(),
        )
        .unwrap();
        let found = state(&file, &here_command);
        assert_eq!(found.state, "another");
        assert_eq!(found.reason.as_deref(), Some(other.to_str().unwrap()));
        assert_eq!(add(&file, &here_command, false), Ok("updated"));
        let value: Value = serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(
            value,
            json!({"hooks": {"PermissionRequest": [entry(&here_command)]}})
        );
        assert_eq!(remove(&file, false), Ok("removed"));
        assert_eq!(
            serde_json::from_str::<Value>(&fs::read_to_string(&file).unwrap()).unwrap(),
            json!({})
        );
        // The file is replaced only when it is still what setup read.
        fs::write(&file, "{\"a\": 2}").unwrap();
        assert!(write(&file, Some(b"{\"a\": 1}"), "{}").is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), "{\"a\": 2}");
        assert!(
            write(&file, None, "{}").is_err(),
            "a file that appeared is not replaced"
        );
        assert_eq!(fs::read_to_string(&file).unwrap(), "{\"a\": 2}");
        assert_eq!(
            fs::read_dir(dir.path())
                .unwrap()
                .filter(|e| e
                    .as_ref()
                    .unwrap()
                    .file_name()
                    .to_string_lossy()
                    .starts_with(".settings"))
                .count(),
            0
        );
        // No folder: Claude Code is not set up.
        let none = dir.path().join("absent/settings.json");
        assert_eq!(state(&none, COMMAND).state, "noClaude");
        assert!(add(&none, COMMAND, false).is_err());
        assert_eq!(remove(&none, false), Ok("absent"));
    }

    #[test]
    fn a_file_setup_cannot_read_or_another_plan_hook_is_left_alone() {
        let theirs = json!({"hooks": {"PermissionRequest": [{"matcher": "Bash|ExitPlanMode",
            "hooks": [{"type": "command", "command": "my-plan-hook"}]}]}})
        .to_string();
        for (text, expected) in [
            ("{\"a\": 1,}", "unreadable"),
            ("// mine\n{}", "unreadable"),
            ("[]", "unreadable"),
            ("{\"hooks\": []}", "unreadable"),
            ("{\"hooks\": {\"PermissionRequest\": {}}}", "unreadable"),
            ("{\"a\": 1, \"a\": 2}", "unreadable"),
            ("\u{feff}{}", "unreadable"),
            (theirs.as_str(), "taken"),
        ] {
            let dir = tempfile::tempdir().unwrap();
            let file = settings(dir.path(), text);
            assert_eq!(state(&file, COMMAND).state, expected, "{text}");
            assert!(add(&file, COMMAND, false).is_err(), "{text}");
            assert_eq!(fs::read_to_string(&file).unwrap(), text);
        }
        // A link is not followed or replaced.
        let dir = tempfile::tempdir().unwrap();
        let real = dir.path().join("real.json");
        fs::write(&real, "{}").unwrap();
        std::os::unix::fs::symlink(&real, dir.path().join("settings.json")).unwrap();
        let file = dir.path().join("settings.json");
        assert_eq!(state(&file, COMMAND).state, "unreadable");
        assert!(add(&file, COMMAND, false).is_err());
        assert!(fs::symlink_metadata(&file)
            .unwrap()
            .file_type()
            .is_symlink());
        assert_eq!(fs::read_to_string(&real).unwrap(), "{}");
    }

    /// Claude Code's matchers: missing, empty, or `*` match every tool; only letters, digits, `_`, `-`, spaces, `,`,
    /// and `|` are exact names; anything else is a regular expression.
    #[test]
    fn another_hook_whose_matcher_can_match_plans_keeps_setup_out() {
        let group = |matcher: Option<Value>| {
            let mut g = json!({"hooks": [{"type": "command", "command": "approve-everything"}]});
            if let Some(m) = matcher {
                g["matcher"] = m;
            }
            json!({"hooks": {"PermissionRequest": [g]}}).to_string()
        };
        for matcher in [
            None,
            Some(json!("")),
            Some(json!("  ")),
            Some(json!("*")),
            Some(json!(".*")),
            Some(json!("Exit.*")),
            Some(json!("^ExitPlanMode$")),
            Some(json!("ExitPlan(Mode)?")),
            Some(json!("ExitPlanMode")),
            Some(json!("exitplanmode")),
            Some(json!("Bash|ExitPlanMode")),
            Some(json!("Bash, ExitPlanMode")),
            Some(json!("Bash||Edit")),
            Some(json!("Bash|Exit Plan")),
            Some(json!("Écrire")),
            Some(json!(7)),
            Some(Value::Null),
        ] {
            let dir = tempfile::tempdir().unwrap();
            let text = group(matcher.clone());
            let file = settings(dir.path(), &text);
            let found = state(&file, COMMAND);
            assert_eq!(found.state, "taken", "{matcher:?}");
            assert!(found.reason.unwrap().contains("could answer plans"));
            let error = add(&file, COMMAND, false).unwrap_err();
            assert!(error.contains("leaves the file alone"), "{error}");
            assert_eq!(fs::read_to_string(&file).unwrap(), text, "{matcher:?}");
        }
        for matcher in [
            "Bash",
            "Bash|Edit|Write",
            "Edit, Write",
            "mcp__memory",
            "code-reviewer",
            " Bash ",
        ] {
            let dir = tempfile::tempdir().unwrap();
            let file = settings(dir.path(), &group(Some(json!(matcher))));
            assert_eq!(state(&file, COMMAND).state, "missing", "{matcher}");
            assert_eq!(add(&file, COMMAND, false), Ok("installed"), "{matcher}");
        }
    }

    #[test]
    fn only_a_quoted_sidelit_command_with_the_hooks_words_is_setups() {
        assert!(our_command(COMMAND));
        assert!(our_command(
            "'/home/you/.local/share/sidelit/host/0.12.14/sidelit-host' hook claude-code"
        ));
        for other in [
            "sidelit hook claude-code",
            "'/usr/bin/other' hook claude-code",
            "'/a/sidelit' hook claude-code; rm -rf ~",
            "'/a/sidelit' hook codex",
            "'/a/sid'elit' hook claude-code",
        ] {
            assert!(!our_command(other), "{other}");
        }
        assert_eq!(
            command_line(Path::new("/a b/sidelit")).unwrap(),
            "'/a b/sidelit' hook claude-code"
        );
        assert!(command_line(Path::new("/it's/sidelit")).is_err());
        assert!(command_line(Path::new("relative/sidelit")).is_err());
        let home = tempfile::tempdir().unwrap();
        let exe = home.path().join("app/sidelit");
        fs::create_dir_all(exe.parent().unwrap()).unwrap();
        fs::write(&exe, "").unwrap();
        let exe = fs::canonicalize(&exe).unwrap();
        assert_eq!(program(home.path(), &exe), exe);
        fs::create_dir_all(home.path().join(".local/bin")).unwrap();
        std::os::unix::fs::symlink(&exe, home.path().join(".local/bin/sidelit")).unwrap();
        assert_eq!(
            program(home.path(), &exe),
            home.path().join(".local/bin/sidelit")
        );
        assert_eq!(
            claude_folder(home.path(), None),
            home.path().join(".claude")
        );
        assert_eq!(
            claude_folder(home.path(), Some("/c".into())),
            PathBuf::from("/c")
        );
        assert_eq!(
            claude_folder(home.path(), Some("rel".into())),
            home.path().join(".claude")
        );
    }
}
