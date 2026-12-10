//! Requests from Sidelit into a Claude Code session that is already running (SID-40), through Claude Code's own
//! hooks and nothing else: nothing is typed into a terminal. Compiled into both crates by `#[path]`, as `hooks.rs`
//! is, since `sidelit hook claude-code` (and `sidelit-host hook claude-code`) runs it.
//!
//! The person turns it on with `sidelit setup --claude-requests`, which adds one entry of `hooks.rs`'s under each of
//! `SessionStart`, `Stop`, `UserPromptSubmit`, `StopFailure`, and `SessionEnd`. Claude Code runs the entries under
//! `SessionStart` and `Stop` in the background with `asyncRewake`: that process, the waiter, makes a private socket,
//! names it in a registry entry for its Claude Code process, and waits. When the app sends it a request it records
//! the request's id, answers, writes the request's prompt to standard error, and exits 2: Claude Code then wakes the
//! idle session with that text as hook feedback. `UserPromptSubmit` sees the turn it started (its `prompt_id`), and
//! the `Stop` that ends the turn arms the next waiter, which holds that turn's last message for the app to ask for.
//!
//! Everything kept between the hook's processes is in one private folder of the user's: ids, states, process ids,
//! and the socket's path, never a request's or an answer's text. Each waiter exits 0 with no output whenever it does
//! not deliver: retired by a newer one, its Claude Code gone, stopped by a signal, or anything failing.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    io::{self, BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

/// The format of the registry entry, the turns file, and the socket's messages: newest and oldest this side speaks.
/// It changes only when an older side could misread one.
pub const FORMAT: u64 = 1;
pub const OLDEST_FORMAT: u64 = 1;
/// How long Claude Code lets a waiter wait, as setup writes it (seconds): Claude Code stops it then (SIGTERM), and the
/// session takes no request until a turn in it ends. The plan hook's wait.
pub const WAIT_TIMEOUT: u64 = 86400;
/// How long Claude Code lets the hook record a turn, as setup writes it (seconds). It takes milliseconds.
pub const RECORD_TIMEOUT: u64 = 10;
/// The most a request's prompt may be, in bytes of UTF-8, once cleaned. Refused past it, never cut. A request is
/// bounded well below this (8 KB of instruction, 20 KB of document fields, 8 KB of selection); a real session took a
/// prompt of 97,118 characters whole, so the bound is Sidelit's, not Claude Code's.
pub const MAX_PROMPT: usize = 48 * 1024;
/// The most of Claude Code's last message the waiter keeps as an answer, in bytes of UTF-8, cut at a character
/// boundary and said to be.
pub const MAX_ANSWER_TEXT: usize = 64 * 1024;
/// The longest reply to `answer`, with its newline: the text escaped as JSON (at most six bytes for one) and the rest.
pub const MAX_ANSWER_LINE: usize = 6 * MAX_ANSWER_TEXT + 4096;
/// The most answers a waiter holds, and their text in all: the newest kept, the oldest let go first. A newer waiter of
/// the same Claude Code takes them over, from memory to memory, so a turn the person types does not lose them.
pub const MAX_HELD: usize = 4;
pub const MAX_HELD_TEXT: usize = 256 * 1024;
/// The longest reply to `held`: every answer's text escaped as JSON and the rest.
pub const MAX_HELD_LINE: usize = 6 * MAX_HELD_TEXT + 4096;
/// The longest line the waiter reads: a prompt escaped as JSON and the rest.
pub const MAX_MESSAGE: usize = 6 * MAX_PROMPT + 4096;
/// The longest reply other than an answer.
pub const MAX_REPLY: usize = 4096;
const MAX_FILE: u64 = 64 * 1024;
const MAX_SCAN: usize = 1000;
pub const MAX_SESSIONS: usize = 64;
/// Requests a turns file remembers, newest last; older ones go.
pub const MAX_REQUESTS: usize = 20;
/// A request older than this is forgotten (seconds).
const KEEP: u64 = 48 * 3600;
/// How often a waiter looks again at whether it is still the session's and its Claude Code still runs.
const TICK: Duration = Duration::from_millis(1000);
const IO_WAIT: Duration = Duration::from_secs(2);
/// How often a waiter sets the times of its session's files to now, so no cleaner of temporary folders takes them.
const REFRESH: Duration = Duration::from_secs(12 * 3600);
#[cfg(debug_assertions)]
const TEST_FOLDER: &str = "SIDELIT_TEST_CLAUDE_FOLDER";

/// Claude Code wraps hook feedback in these, and reads them as its own: a prompt holding one, in any case, could pass
/// document text off as Claude Code's own words, so it is refused on this route, never cut or rewritten. The window
/// (`src/agent-targets.ts`) and the app (`claude.rs`) refuse it too.
pub const MARKERS: [&str; 4] = [
    "<system-reminder",
    "</system-reminder",
    "<task-notification",
    "</task-notification",
];

/// Whether `text` holds one of `MARKERS`, read as loosely as Claude Code might: letters in any case (ASCII only), `_`
/// for `-`, the full-width `＜` `＞` `／` for their ASCII forms, white space after `<` or `</`, and control characters
/// (which `clean` removes) left out. The window (`src/agent-targets.ts`) reads text the same way.
pub fn has_markers(text: &str) -> bool {
    let mut form = String::with_capacity(text.len());
    let mut after_open = false;
    for c in text.chars() {
        let n = c as u32;
        if c != '\n' && c != '\t' && (n < 0x20 || n == 0x7f || (0x80..=0x9f).contains(&n)) {
            continue;
        }
        let c = match c {
            '\u{ff1c}' => '<',
            '\u{ff1e}' => '>',
            '\u{ff0f}' => '/',
            '_' => '-',
            c => c.to_ascii_lowercase(),
        };
        if after_open && c.is_whitespace() {
            continue;
        }
        after_open = c == '<' || (c == '/' && form.ends_with('<'));
        form.push(c);
    }
    MARKERS.iter().any(|m| form.contains(m))
}

/// How the second line of a batch of notes begins: `Sidelit feedback [ID]`, then this and the count.
pub const BATCH_LINE: &str = "Review batch: ";

/// What an app sends in every refusal made before anything reached the session.
pub const NOTHING_SENT: &str = "so nothing was sent";

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn euid() -> u32 {
    unsafe { libc::geteuid() }
}

/// Whether a process is still there: it exists, whoever's it is.
pub fn alive(pid: u32) -> bool {
    pid > 1
        && pid <= i32::MAX as u32
        && (unsafe { libc::kill(pid as i32, 0) } == 0
            || io::Error::last_os_error().raw_os_error() == Some(libc::EPERM))
}

/// The longest path a socket may have (macOS's `sun_path` is 104 bytes with its closing NUL; Linux's 108), and the
/// longest name this module gives one: two process ids of up to ten digits, a dash, and `.sock`.
pub const SOCKET_PATH_MAX: usize = 103;
const LONGEST_SOCKET_NAME: usize = 10 + 1 + 10 + ".sock".len();

/// Whether every socket this module could name in `dir` has a path within `SOCKET_PATH_MAX`.
pub fn sockets_fit(dir: &Path) -> bool {
    dir.as_os_str().len() + 1 + LONGEST_SOCKET_NAME <= SOCKET_PATH_MAX
}

/// The folder kept between the hook's processes, the same for the app and every hook whatever their environment.
/// On macOS, `sidelit-claude` in the person's own temporary folder, as `confstr(_CS_DARWIN_USER_TEMP_DIR)` names it
/// (not `TMPDIR`, which the app started from Finder and a hook under a terminal may see differently), so no other user
/// can make it first; elsewhere `/tmp/sidelit-claude-UID`. None when it cannot be named, or a socket's path in it
/// would be too long.
pub fn folder() -> Option<PathBuf> {
    // Tests give a debug build a private folder of their own, so a hook or host they run never joins the person's
    // sessions. A release build reads only the real one.
    #[cfg(debug_assertions)]
    if let Some(dir) = std::env::var_os(TEST_FOLDER) {
        return Some(PathBuf::from(dir)).filter(|dir| sockets_fit(dir));
    }
    #[cfg(target_os = "macos")]
    let dir = darwin_temp()?.join("sidelit-claude");
    #[cfg(not(target_os = "macos"))]
    let dir = PathBuf::from(format!("/tmp/sidelit-claude-{}", euid()));
    sockets_fit(&dir).then_some(dir)
}

/// The person's own temporary folder, which macOS makes private to them.
#[cfg(target_os = "macos")]
pub(crate) fn darwin_temp() -> Option<PathBuf> {
    use std::os::unix::ffi::OsStringExt;
    let mut buf = vec![0u8; 1024];
    let n = unsafe {
        libc::confstr(
            libc::_CS_DARWIN_USER_TEMP_DIR,
            buf.as_mut_ptr().cast(),
            buf.len(),
        )
    };
    if n < 2 || n > buf.len() {
        return None;
    }
    buf.truncate(n - 1);
    let path = PathBuf::from(std::ffi::OsString::from_vec(buf));
    path.is_absolute().then_some(path)
}

/// Said by doctor and Set Up Agents when the folder is there but cannot be used.
pub const FOLDER_UNUSABLE: &str = "Sidelit's folder for requests to Claude Code is not a private folder of yours, so no Claude Code session can take a request. Remove it, then start Claude Code again";
/// Said in its place when the folder is another user's: in a sticky `/tmp` the person cannot remove that themselves.
pub const FOLDER_OTHERS: &str = "Sidelit's folder for requests to Claude Code belongs to another user, so no Claude Code session can take a request. Ask its owner or an administrator to remove it, then start Claude Code again";
/// Said by doctor and Set Up Agents when the folder cannot be named: the system gave no private temporary folder, or
/// a socket's path in it would be too long. There is nothing for the person to remove.
pub const FOLDER_MISSING: &str = "Sidelit could not find a private temporary folder for Claude Code requests, so no Claude Code session can take a request";

/// Whether the folder cannot be used: it cannot be named, or it is there and is not a private folder of ours. One
/// that is not there yet is made by the first hook.
pub fn unusable(dir: Option<&Path>) -> bool {
    match dir {
        None => true,
        Some(dir) => fs::symlink_metadata(dir).is_ok() && !crate::pi_link::private_owned(dir, true),
    }
}

/// Whether what is at the folder's name is another user's, judged without following a link.
pub fn others(dir: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    fs::symlink_metadata(dir).is_ok_and(|meta| meta.uid() != euid())
}

/// The sentence for a folder that is there and cannot be used: whose it is decides who can remove it.
pub fn folder_words(dir: &Path) -> &'static str {
    if others(dir) {
        FOLDER_OTHERS
    } else {
        FOLDER_UNUSABLE
    }
}

/// Sets a file's times to now, without following a link. A cleaner of temporary folders (`systemd-tmpfiles` after 10
/// days in `/tmp`, macOS after 3 days without a read) would otherwise take the files of a session that sat idle.
fn touch(path: &Path) {
    use std::os::unix::ffi::OsStrExt;
    let Ok(path) = std::ffi::CString::new(path.as_os_str().as_bytes()) else {
        return;
    };
    unsafe {
        libc::utimensat(
            libc::AT_FDCWD,
            path.as_ptr(),
            std::ptr::null(),
            libc::AT_SYMLINK_NOFOLLOW,
        );
    }
}

/// The folder, made private if it is not there; None when it is there and not a private folder of ours.
fn ensure(dir: &Path) -> Option<()> {
    use std::os::unix::fs::DirBuilderExt;
    if fs::symlink_metadata(dir).is_err() {
        let _ = fs::DirBuilder::new().mode(0o700).create(dir);
    }
    crate::pi_link::private_owned(dir, true).then_some(())
}

pub fn safe_id(id: &str) -> bool {
    crate::pi_link::safe_id(id)
}

/// Whether `newest` back to `oldest` holds a format this side reads: `older` or `newer` when it does not.
pub fn format_problem(newest: u64, oldest: Option<u64>) -> Option<&'static str> {
    let oldest = oldest.unwrap_or(newest).min(newest);
    if newest < OLDEST_FORMAT {
        Some("older")
    } else if oldest > FORMAT {
        Some("newer")
    } else {
        None
    }
}

// The files: `PID.json` (the registry entry of Claude Code process PID), `PID.turns.json` (what its turns and
// Sidelit's requests did, ids only), `PID.lock` (held while either changes), `PID-WAITER.sock` (a waiter's socket).

fn entry_path(dir: &Path, pid: u32) -> PathBuf {
    dir.join(format!("{pid}.json"))
}
fn turns_path(dir: &Path, pid: u32) -> PathBuf {
    dir.join(format!("{pid}.turns.json"))
}
fn lock_path(dir: &Path, pid: u32) -> PathBuf {
    dir.join(format!("{pid}.lock"))
}
fn socket_path(dir: &Path, pid: u32, waiter: u32) -> PathBuf {
    dir.join(format!("{pid}-{waiter}.sock"))
}

/// One Claude Code process's entry: the waiter now waiting for it, if any is.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    /// The format, and the oldest one the hook that wrote it still speaks.
    pub v: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub oldest: Option<u64>,
    pub session_id: String,
    /// The session's project folder (`CLAUDE_PROJECT_DIR`, else `cwd`).
    pub folder: String,
    /// Claude Code's process.
    pub pid: u32,
    /// The waiter's process, and its socket.
    pub waiter: u32,
    pub socket_path: String,
    /// It holds Claude Code's answer to an Explain or Review for the app to ask for.
    pub answers: bool,
    /// It takes a batch of notes (intent `batch`). A waiter from before notes could be sent writes no such field, and the
    /// app sends it none: that waiter would refuse the intent.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub batches: bool,
}

impl Entry {
    pub fn problem(&self) -> Option<&'static str> {
        format_problem(self.v, self.oldest)
    }
}

/// A file of ours in the folder, opened without following a link and judged by what was opened: a plain file of
/// this user's that no one else can read or write, at most `MAX_FILE` bytes.
fn private_bytes(path: &Path) -> Option<Vec<u8>> {
    private_read(path).ok().flatten()
}

/// As `private_bytes`, telling a file that is not there (`Ok(None)`) from one that is there and cannot be read
/// safely (`Err`): a link, another's, open to others, not a plain file, or too large. Such a file is left alone.
fn private_read(path: &Path) -> Result<Option<Vec<u8>>, ()> {
    use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
    let file = match fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NONBLOCK | libc::O_NOFOLLOW)
        .open(path)
    {
        Ok(file) => file,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(()),
    };
    let meta = file.metadata().map_err(|_| ())?;
    if !meta.is_file() || meta.uid() != euid() || meta.mode() & 0o077 != 0 {
        return Err(());
    }
    crate::files::read_file(&file, MAX_FILE)
        .map(Some)
        .map_err(|_| ())
}

/// Whether a file of ours may be replaced or removed: not there, or read safely and in a format no newer than this
/// side's. A newer Sidelit's file, or one that cannot be read safely, is left alone.
fn replaceable(path: &Path) -> bool {
    match private_read(path) {
        Ok(None) => true,
        Ok(Some(bytes)) => serde_json::from_slice::<Value>(&bytes)
            .ok()
            .and_then(|v| v.get("v").and_then(Value::as_u64))
            .is_some_and(|v| v <= FORMAT),
        Err(()) => false,
    }
}

/// Writes a file of ours by temporary file and rename, 0600.
fn write_private(dir: &Path, path: &Path, value: &impl Serialize) -> Option<()> {
    use std::os::unix::fs::PermissionsExt;
    let mut temp = tempfile::Builder::new()
        .prefix(".sidelit-")
        .tempfile_in(dir)
        .ok()?;
    temp.as_file()
        .set_permissions(fs::Permissions::from_mode(0o600))
        .ok()?;
    temp.write_all(serde_json::to_string(value).ok()?.as_bytes())
        .ok()?;
    temp.persist(path).ok()?;
    Some(())
}

pub fn read_entry(dir: &Path, pid: u32) -> Option<Entry> {
    let entry: Entry = serde_json::from_slice(&private_bytes(&entry_path(dir, pid))?).ok()?;
    (entry.pid == pid && safe_id(&entry.session_id) && Path::new(&entry.folder).is_absolute())
        .then_some(entry)
}

/// Every entry in the folder whose Claude Code still runs, when the folder is a private one of ours. Bounded.
pub fn entries(dir: &Path) -> Vec<Entry> {
    if !crate::pi_link::private_owned(dir, true) {
        return Vec::new();
    }
    let Ok(listed) = fs::read_dir(dir) else {
        return Vec::new();
    };
    listed
        .take(MAX_SCAN)
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let name = e.file_name().into_string().ok()?;
            name.strip_suffix(".json")?.parse::<u32>().ok()
        })
        .filter(|pid| alive(*pid))
        .filter_map(|pid| read_entry(dir, pid))
        .take(MAX_SESSIONS)
        .collect()
}

/// Whether the entry's waiter is there to take a request: its process runs and its socket is a private one of ours
/// directly in the folder.
pub fn waiting(dir: &Path, entry: &Entry) -> bool {
    use std::os::unix::fs::FileTypeExt;
    let socket = Path::new(&entry.socket_path);
    socket.parent() == Some(dir)
        && socket == socket_path(dir, entry.pid, entry.waiter)
        && alive(entry.waiter)
        && crate::pi_link::private_owned(socket, false)
        && fs::symlink_metadata(socket).is_ok_and(|m| m.file_type().is_socket())
}

/// What a turn and the requests Sidelit sent did, for one Claude Code process: ids, states, and times only.
#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Turns {
    pub v: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    /// The turn Claude Code started last, and whether it said it ended.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turn: Option<Turn>,
    #[serde(default)]
    pub requests: Vec<Asked>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Turn {
    pub prompt_id: String,
    pub ended: bool,
    pub at: u64,
    /// It ended on an error (`StopFailure`). No waiter is armed then, so the session takes no request until a turn
    /// in it ends.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub failed: bool,
}

/// A request a waiter took. `state`: `taken` (handed to Claude Code), `started` (a turn started with it), `joined`
/// (Claude Code took it into a turn already running), `ended` (its turn ended; an Explain's or Review's answer is held
/// by `holder`), `empty` (its turn ended with no words), `failed` (its turn ended on an error), `interrupted` (another
/// turn started, or the session ended, before Claude Code said this one ended), `unstarted` (another turn started, or
/// the session ended, before Claude Code started a turn with it: it was handed over, so it is never said not to have
/// been), and `joinedEnded`, `joinedFailed`, `joinedInterrupted` (the turn it joined ended, failed, or was stopped;
/// it has no answer of its own).
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Asked {
    pub id: String,
    pub intent: String,
    pub state: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompt_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub holder: Option<u32>,
    pub at: u64,
    /// How many `Stop`s were recorded for its turn: another `Stop` hook can block one, and the turn goes on.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub stops: u32,
    /// Nothing more can change it: a later turn of the session ended, or the session did.
    #[serde(default, rename = "final", skip_serializing_if = "std::ops::Not::not")]
    pub done: bool,
}

fn is_zero(n: &u32) -> bool {
    *n == 0
}

/// A turn other than `prompt_id`'s ended (`Stop` or `StopFailure`), so every request settled before it is final: its
/// own turn can neither go on nor be recorded late any more.
fn finish_earlier(turns: &mut Turns, prompt_id: &str) {
    for asked in turns.requests.iter_mut().filter(|a| {
        a.prompt_id.as_deref() != Some(prompt_id)
            && !matches!(a.state.as_str(), "taken" | "started" | "joined")
    }) {
        asked.done = true;
    }
}

/// Why a turns file that is there is not read: from a newer Sidelit, or not one that can be read safely. Either is
/// left alone.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Unread {
    Newer,
    Unsafe,
}

/// The turns file, or none when it is not there.
pub fn read_turns(dir: &Path, pid: u32) -> Result<Option<Turns>, Unread> {
    let Some(bytes) = private_read(&turns_path(dir, pid)).map_err(|()| Unread::Unsafe)? else {
        return Ok(None);
    };
    let value: Value = serde_json::from_slice(&bytes).map_err(|_| Unread::Unsafe)?;
    if value
        .get("v")
        .and_then(Value::as_u64)
        .is_none_or(|v| v > FORMAT)
    {
        return Err(Unread::Newer);
    }
    serde_json::from_value(value)
        .map(Some)
        .map_err(|_| Unread::Unsafe)
}

/// The lock on one Claude Code process's files, held while they change; let go when dropped.
struct Locked {
    _file: fs::File,
}

fn lock(dir: &Path, pid: u32) -> Option<Locked> {
    use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
    use std::os::unix::io::AsRawFd;
    let file = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW)
        .open(lock_path(dir, pid))
        .ok()?;
    let meta = file.metadata().ok()?;
    if !meta.is_file() || meta.uid() != euid() || meta.mode() & 0o077 != 0 {
        return None;
    }
    for _ in 0..200 {
        if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } == 0 {
            return Some(Locked { _file: file });
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    None
}

/// Changes the turns file under the lock. Nothing is written when the file is from a newer Sidelit.
fn change<T>(dir: &Path, pid: u32, f: impl FnOnce(&mut Turns) -> T) -> Option<T> {
    let _held = lock(dir, pid)?;
    let mut turns = read_turns(dir, pid).ok()?.unwrap_or(Turns {
        v: FORMAT,
        ..Turns::default()
    });
    let result = f(&mut turns);
    let at = now();
    turns.requests.retain(|r| at.saturating_sub(r.at) <= KEEP);
    while turns.requests.len() > MAX_REQUESTS {
        turns.requests.remove(0);
    }
    turns.v = FORMAT;
    write_private(dir, &turns_path(dir, pid), &turns)?;
    Some(result)
}

/// Removes what a Claude Code process that is gone left in the folder, and temporary files a write left: only plain
/// files and sockets of ours, named as this module names them; no link is followed.
pub fn sweep(dir: &Path) {
    use std::os::unix::fs::MetadataExt;
    if !crate::pi_link::private_owned(dir, true) {
        return;
    }
    let Ok(listed) = fs::read_dir(dir) else {
        return;
    };
    for entry in listed.take(MAX_SCAN).flatten() {
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        let path = entry.path();
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if meta.uid() != euid() || meta.is_dir() {
            continue;
        }
        let digits: String = name.chars().take_while(char::is_ascii_digit).collect();
        let rest = &name[digits.len()..];
        let ours = !digits.is_empty()
            && (matches!(rest, ".json" | ".turns.json" | ".lock")
                || (rest.starts_with('-')
                    && rest.ends_with(".sock")
                    && rest[1..rest.len() - 5].bytes().all(|b| b.is_ascii_digit())));
        // A newer Sidelit's files, or ones that cannot be read safely, are left with everything of that process's.
        let gone = digits.parse::<u32>().is_ok_and(|pid| {
            !alive(pid) && replaceable(&entry_path(dir, pid)) && replaceable(&turns_path(dir, pid))
        });
        let stale_temp = name.starts_with(".sidelit-")
            && meta
                .modified()
                .ok()
                .and_then(|at| SystemTime::now().duration_since(at).ok())
                .is_some_and(|age| age > Duration::from_secs(3600));
        if (ours && gone) || stale_temp {
            let _ = fs::remove_file(&path);
        }
    }
}

// The hook's side.

/// What Claude Code gives the hook on standard input that this module reads. Anything else is passed over.
#[derive(Clone, Debug, Default, Deserialize)]
pub struct Input {
    pub hook_event_name: String,
    #[serde(default)]
    pub session_id: String,
    #[serde(default)]
    pub cwd: String,
    #[serde(default)]
    pub source: Option<String>,
    #[serde(default)]
    pub prompt: Option<String>,
    #[serde(default)]
    pub prompt_id: Option<String>,
    #[serde(default)]
    pub last_assistant_message: Option<String>,
    /// Set when the event comes from inside a subagent.
    #[serde(default)]
    pub agent_id: Option<String>,
}

/// Whether the hook should do anything for this session: not for a subagent's event, and not for a session no person
/// is at. Seen on Claude Code 2.1.341: `claude -p` sets `CLAUDE_CODE_ENTRYPOINT` to `sdk-cli` (the SDKs to `sdk-…`) and
/// `CLAUDE_CODE_SESSION_ATTENDED` to `0` in its hooks' environment, and waits for a waiter before it exits; an
/// interactive session sets `cli` and `1`. Such a session is never delayed by Sidelit and never listed.
pub fn for_a_person(input: &Input, entrypoint: Option<&str>, attended: Option<&str>) -> bool {
    input.agent_id.is_none()
        && !entrypoint.is_some_and(|e| e.starts_with("sdk"))
        && attended != Some("0")
}

/// The events this module answers; `hooks.rs` passes each of them here.
pub fn handles(event: &str) -> bool {
    crate::hooks::REQUEST_EVENTS.contains(&event)
}

/// What the hook does for one event: the prompt to write to standard error with exit 2, or nothing with exit 0.
pub struct Hooked {
    pub deliver: Option<String>,
}

/// Where the hook process runs: Claude Code's process id and the session's folder, from its environment.
pub struct Place {
    pub dir: PathBuf,
    pub pid: u32,
    pub folder: Option<PathBuf>,
}

impl Place {
    /// Claude Code names its own process in `CLAUDE_PID`; without it, the hook's parent stands for it. The folder is
    /// `CLAUDE_PROJECT_DIR`, else the event's `cwd`.
    pub fn here(input: &Input) -> Place {
        let pid = std::env::var("CLAUDE_PID")
            .ok()
            .and_then(|p| p.parse::<u32>().ok())
            .filter(|p| *p > 1)
            .unwrap_or_else(|| unsafe { libc::getppid() } as u32);
        let project = std::env::var_os("CLAUDE_PROJECT_DIR")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .or_else(|| Some(PathBuf::from(&input.cwd)).filter(|p| p.is_absolute()));
        Place {
            dir: folder().unwrap_or_default(),
            pid,
            folder: project,
        }
    }
}

/// The whole hook for one of `REQUEST_EVENTS`: records what the event says and, for `SessionStart` and `Stop`, waits
/// as the session's waiter until it delivers a request or stops.
pub fn hook(input: &[u8]) -> Hooked {
    let nothing = Hooked { deliver: None };
    let Ok(input) = serde_json::from_slice::<Input>(input) else {
        return nothing;
    };
    if !handles(&input.hook_event_name) || !safe_id(&input.session_id) {
        return nothing;
    }
    let entrypoint = std::env::var("CLAUDE_CODE_ENTRYPOINT").ok();
    let attended = std::env::var("CLAUDE_CODE_SESSION_ATTENDED").ok();
    if !for_a_person(&input, entrypoint.as_deref(), attended.as_deref()) {
        return nothing;
    }
    let place = Place::here(&input);
    if place.dir.as_os_str().is_empty() || ensure(&place.dir).is_none() {
        return nothing;
    }
    sweep(&place.dir);
    match input.hook_event_name.as_str() {
        "SessionStart" | "Stop" => match arm(&place, &input, std::process::id()) {
            Some(waiter) => Hooked {
                deliver: waiter.serve(None),
            },
            None => nothing,
        },
        _ => {
            record(&place, &input);
            nothing
        }
    }
}

/// Records what `UserPromptSubmit`, `StopFailure`, or `SessionEnd` says about the session's turns.
pub fn record(place: &Place, input: &Input) {
    let (dir, pid) = (&place.dir, place.pid);
    match input.hook_event_name.as_str() {
        "UserPromptSubmit" => {
            let (Some(prompt), Some(prompt_id)) = (&input.prompt, &input.prompt_id) else {
                return;
            };
            change(dir, pid, |turns| started(turns, prompt, prompt_id));
        }
        "StopFailure" => {
            change(dir, pid, |turns| {
                let id = input.prompt_id.clone().or_else(|| open_turn(turns));
                if let Some(id) = &id {
                    finish_earlier(turns, id);
                }
                if let Some(turn) = turns.turn.as_mut() {
                    turn.ended = true;
                    turn.failed = true;
                }
                for asked in turns.requests.iter_mut().filter(|a| a.prompt_id == id) {
                    match asked.state.as_str() {
                        "started" => asked.state = "failed".into(),
                        "joined" => asked.state = "joinedFailed".into(),
                        _ => {}
                    }
                }
            });
        }
        "SessionEnd" => {
            let _held = lock(dir, pid);
            if replaceable(&entry_path(dir, pid))
                && read_entry(dir, pid).is_some_and(|e| e.session_id == input.session_id)
            {
                let _ = fs::remove_file(entry_path(dir, pid));
            }
            drop(_held);
            change(dir, pid, |turns| {
                turns.turn = None;
                for asked in &mut turns.requests {
                    settle_unfinished(asked);
                    asked.done = true;
                }
            });
        }
        _ => {}
    }
}

fn open_turn(turns: &Turns) -> Option<String> {
    turns
        .turn
        .as_ref()
        .filter(|t| !t.ended)
        .map(|t| t.prompt_id.clone())
}

/// A turn Claude Code started: one a request of Sidelit's started (its own first line, after the hook's words), one
/// that took such a request into a turn already running, or any other.
fn started(turns: &mut Turns, prompt: &str, prompt_id: &str) {
    // The turn recorded last, ended or not: another `Stop` hook can block its end, and it goes on under the same
    // `prompt_id`, so a prompt in it means it is still running.
    let running = turns.turn.as_ref().map(|t| t.prompt_id.clone());
    if running.as_deref() == Some(prompt_id) {
        if let Some(turn) = turns.turn.as_mut() {
            turn.ended = false;
        }
    }
    // A request said not to have started, because another turn began first, may still start after it.
    let ours = turns.requests.iter().position(|a| {
        matches!(a.state.as_str(), "taken" | "unstarted")
            && prompt.contains(&format!(": Sidelit feedback [{}]\n", a.id))
    });
    match ours {
        Some(i) if running.as_deref() == Some(prompt_id) => {
            turns.requests[i].state = "joined".into();
            turns.requests[i].prompt_id = Some(prompt_id.into());
        }
        Some(i) => {
            interrupt_others(turns, prompt_id);
            turns.requests[i].state = "started".into();
            turns.requests[i].prompt_id = Some(prompt_id.into());
            turns.turn = Some(Turn {
                prompt_id: prompt_id.into(),
                ended: false,
                at: now(),
                failed: false,
            });
        }
        // The same turn going on (a message taken in while it runs) changes nothing more.
        None if running.as_deref() == Some(prompt_id) => {}
        None => {
            interrupt_others(turns, prompt_id);
            turns.turn = Some(Turn {
                prompt_id: prompt_id.into(),
                ended: false,
                at: now(),
                failed: false,
            });
        }
    }
}

/// A new turn started, so any request whose turn never said it ended was stopped (as Esc stops one: Claude Code runs
/// no hook for that), and one handed over that no turn started with did not start.
fn interrupt_others(turns: &mut Turns, prompt_id: &str) {
    for asked in &mut turns.requests {
        if asked.prompt_id.as_deref() != Some(prompt_id) {
            settle_unfinished(asked);
        }
    }
}

/// What a request not yet settled becomes when its turn can no longer end as Claude Code says: another began, or the
/// session ended.
fn settle_unfinished(asked: &mut Asked) {
    let settled = match asked.state.as_str() {
        "taken" => "unstarted",
        "started" => "interrupted",
        "joined" => "joinedInterrupted",
        _ => return,
    };
    asked.state = settled.into();
}

/// At most `MAX_ANSWER_TEXT` bytes, cut at a character boundary, and whether it was cut.
pub fn bounded(text: &str) -> (String, bool) {
    if text.len() <= MAX_ANSWER_TEXT {
        return (text.to_string(), false);
    }
    let mut end = MAX_ANSWER_TEXT;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    (text[..end].to_string(), true)
}

/// Removes what could act as keys rather than text: every C0 control but line feed and tab, DEL, and every C1
/// control, as a request typed into a pane is cleaned (`panes.rs`).
pub fn clean(text: &str) -> String {
    text.chars()
        .filter(|&c| {
            let n = c as u32;
            c == '\n' || c == '\t' || !(n < 0x20 || n == 0x7f || (0x80..=0x9f).contains(&n))
        })
        .collect()
}

/// A waiter, armed: its socket bound and named in the entry, the answer it holds, if any.
pub struct Waiter {
    dir: PathBuf,
    pid: u32,
    me: u32,
    socket: PathBuf,
    listener: std::os::unix::net::UnixListener,
    /// Answers held, oldest first, within `MAX_HELD` and `MAX_HELD_TEXT`.
    held: Vec<Held>,
    /// How often it refreshes its files' times: `REFRESH`, but in a test.
    refresh: Duration,
}

/// One answer a waiter holds: the request's id, Claude Code's last message (at most `MAX_ANSWER_TEXT`), and whether it
/// was cut.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
pub struct Held {
    pub id: String,
    pub text: String,
    pub cut: bool,
}

/// The answers kept, newest last: the oldest let go until at most `MAX_HELD` remain with `MAX_HELD_TEXT` of text.
fn within_bounds(mut held: Vec<Held>) -> Vec<Held> {
    let mut seen = std::collections::HashSet::new();
    held.reverse();
    held.retain(|h| seen.insert(h.id.clone()));
    held.reverse();
    while held.len() > MAX_HELD || held.iter().map(|h| h.text.len()).sum::<usize>() > MAX_HELD_TEXT
    {
        held.remove(0);
    }
    held
}

/// The answers the waiter now named in the entry holds, asked of it over its socket before it is retired. Nothing
/// when there is none, it is this one, or it cannot be asked safely.
fn taken_over(dir: &Path, pid: u32, me: u32) -> Vec<Held> {
    let Some(older) = read_entry(dir, pid).filter(|e| e.waiter != me) else {
        return vec![];
    };
    // Asking only reads what the older one holds, so a reply that did not come whole is asked for once more.
    let ask = || {
        exchange(
            dir,
            &older,
            &json!({"v": FORMAT, "op": "held"}),
            MAX_HELD_LINE,
        )
    };
    let reply = match ask() {
        Err(Failed::Unsure) => ask(),
        reply => reply,
    };
    let Ok(reply) = reply else {
        return vec![];
    };
    let answers: Vec<Held> = reply
        .get("answers")
        .and_then(|a| serde_json::from_value(a.clone()).ok())
        .unwrap_or_default();
    answers
        .into_iter()
        .filter(|h| safe_id(&h.id))
        .map(|h| {
            let (text, cut) = bounded(&h.text);
            Held {
                id: h.id,
                text,
                cut: cut || h.cut,
            }
        })
        .collect()
}

/// Arms a waiter for `SessionStart` or `Stop`: records the turn that ended (keeping its last message when a request's
/// Explain or Review started it), binds a private socket, and names it in the entry, which retires any older waiter
/// of the same Claude Code. None, with nothing bound, when anything fails or the files are from a newer Sidelit.
pub fn arm(place: &Place, input: &Input, me: u32) -> Option<Waiter> {
    use std::os::unix::fs::PermissionsExt;
    let (dir, pid) = (&place.dir, place.pid);
    let folder = place.folder.as_ref()?;
    // An entry from a newer Sidelit, or one that cannot be read safely, is not replaced.
    if !replaceable(&entry_path(dir, pid)) {
        return None;
    }
    let source = input.source.as_deref().unwrap_or("");
    let session = input.session_id.clone();
    let held = change(dir, pid, |turns| {
        let new_session = turns.session_id.as_deref() != Some(session.as_str());
        turns.session_id = Some(session.clone());
        if input.hook_event_name == "SessionStart" {
            // Compacting can happen in the middle of a turn; the others start the session idle.
            if source != "compact" || new_session {
                turns.turn = None;
            }
            return None;
        }
        let prompt_id = input.prompt_id.clone()?;
        finish_earlier(turns, &prompt_id);
        for asked in turns
            .requests
            .iter_mut()
            .filter(|a| a.prompt_id.as_deref() == Some(prompt_id.as_str()))
        {
            asked.stops = asked.stops.saturating_add(1);
        }
        if let Some(turn) = turns.turn.as_mut().filter(|t| t.prompt_id == prompt_id) {
            turn.ended = true;
            turn.failed = false;
        }
        // A request taken into this turn while it ran ends with it, with no answer of its own.
        for asked in turns.requests.iter_mut().filter(|a| {
            matches!(a.state.as_str(), "joined" | "joinedInterrupted")
                && a.prompt_id.as_deref() == Some(prompt_id.as_str())
        }) {
            asked.state = "joinedEnded".into();
        }
        // `UserPromptSubmit` is recorded at once and `Stop` by this background process, so the next turn (a message
        // queued, a background task's) can be seen to start first and mark this one stopped: its `Stop` still ends
        // it, with its answer. A turn whose end another `Stop` hook blocked goes on under the same `prompt_id` and
        // stops again: its last message then replaces the one held, as the last message of the run.
        let asked = turns.requests.iter_mut().find(|a| {
            matches!(
                a.state.as_str(),
                "started" | "interrupted" | "ended" | "empty"
            ) && a.prompt_id.as_deref() == Some(prompt_id.as_str())
        })?;
        let again = matches!(asked.state.as_str(), "ended" | "empty");
        let text = input.last_assistant_message.as_deref().unwrap_or("");
        if !matches!(asked.intent.as_str(), "explain" | "review") {
            asked.state = "ended".into();
            return None;
        }
        // A last message with no words does not erase an answer held.
        if text.trim().is_empty() {
            if !again {
                asked.state = "empty".into();
            }
            return None;
        }
        asked.state = "ended".into();
        asked.holder = Some(me);
        let (text, cut) = bounded(text);
        Some(Held {
            id: asked.id.clone(),
            text,
            cut,
        })
    })?;
    // The older waiter's answers come over before it is retired; this turn's answer is the newest.
    let mut kept = taken_over(dir, pid, me);
    kept.extend(held);
    let held = within_bounds(kept);
    let ids: Vec<String> = held.iter().map(|h| h.id.clone()).collect();
    change(dir, pid, |turns| {
        for asked in turns.requests.iter_mut().filter(|a| a.holder.is_some()) {
            asked.holder = ids.contains(&asked.id).then_some(me);
        }
    })?;
    let socket = socket_path(dir, pid, me);
    let _ = fs::remove_file(&socket);
    let listener = std::os::unix::net::UnixListener::bind(&socket).ok()?;
    let waiter = Waiter {
        dir: dir.clone(),
        pid,
        me,
        socket: socket.clone(),
        listener,
        held,
        refresh: REFRESH,
    };
    fs::set_permissions(&socket, fs::Permissions::from_mode(0o600)).ok()?;
    let entry = Entry {
        v: FORMAT,
        oldest: Some(OLDEST_FORMAT),
        session_id: session,
        folder: folder.to_string_lossy().into_owned(),
        pid,
        waiter: me,
        socket_path: socket.to_string_lossy().into_owned(),
        answers: true,
        batches: true,
    };
    {
        let _held = lock(dir, pid)?;
        if !replaceable(&entry_path(dir, pid)) {
            return None;
        }
        write_private(dir, &entry_path(dir, pid), &entry)?;
    }
    stop::arm(&socket);
    Some(waiter)
}

impl Drop for Waiter {
    fn drop(&mut self) {
        stop::disarm();
        let _ = fs::remove_file(&self.socket);
    }
}

/// What the app sends a waiter, one line of JSON on its own connection.
#[derive(Debug, Deserialize)]
struct Message {
    v: Option<u64>,
    op: String,
    id: Option<String>,
    intent: Option<String>,
    prompt: Option<String>,
}

/// Why a request is refused before anything is handed to Claude Code, in the reply's `status`.
fn checked_send(message: &Message) -> Result<(String, String, String), &'static str> {
    let id = message
        .id
        .clone()
        .filter(|id| safe_id(id))
        .ok_or("invalid")?;
    let intent = message
        .intent
        .clone()
        .filter(|i| matches!(i.as_str(), "explain" | "review" | "edit" | "batch"))
        .ok_or("invalid")?;
    let prompt = message.prompt.clone().ok_or("invalid")?;
    if prompt.len() > MAX_PROMPT {
        return Err("tooLong");
    }
    if has_markers(&prompt) {
        return Err("markers");
    }
    // A batch of notes, and only a batch, says so on its second line, as `src/prompt.ts` writes it for Pi too.
    let head = format!("Sidelit feedback [{id}]\n");
    let batch = prompt.starts_with(&format!("{head}{BATCH_LINE}"));
    if clean(&prompt) != prompt
        || prompt.trim().is_empty()
        || !prompt.starts_with(&head)
        || batch != (intent == "batch")
    {
        return Err("invalid");
    }
    Ok((id, intent, prompt))
}

impl Waiter {
    /// Whether this waiter is still the one its Claude Code's entry names, and that Claude Code still runs.
    fn current(&self) -> bool {
        alive(self.pid)
            && read_entry(&self.dir, self.pid)
                .is_some_and(|e| e.waiter == self.me && Path::new(&e.socket_path) == self.socket)
    }

    /// Sets the times of this session's files, and of their folder, to now. Only while it is the session's waiter:
    /// `serve` asks that first. A link put where one of them was is not followed.
    fn keep_files(&self) {
        for path in [
            entry_path(&self.dir, self.pid),
            turns_path(&self.dir, self.pid),
            lock_path(&self.dir, self.pid),
            self.socket.clone(),
            self.dir.clone(),
        ] {
            touch(&path);
        }
    }

    /// Waits until a request comes, and returns its prompt; or returns none when it is retired, its Claude Code is
    /// gone, or `until` passes (tests only; Claude Code's own timeout ends a real one with a signal).
    pub fn serve(mut self, until: Option<std::time::Instant>) -> Option<String> {
        use std::os::unix::io::AsRawFd;
        self.listener.set_nonblocking(true).ok()?;
        let mut refreshed = std::time::Instant::now();
        loop {
            if !self.current() || until.is_some_and(|u| std::time::Instant::now() >= u) {
                return None;
            }
            if refreshed.elapsed() >= self.refresh {
                self.keep_files();
                refreshed = std::time::Instant::now();
            }
            let mut fd = libc::pollfd {
                fd: self.listener.as_raw_fd(),
                events: libc::POLLIN,
                revents: 0,
            };
            if unsafe { libc::poll(&mut fd, 1, TICK.as_millis() as i32) } <= 0 {
                continue;
            }
            let Ok((stream, _)) = self.listener.accept() else {
                continue;
            };
            if let Some(prompt) = self.take(stream) {
                return Some(prompt);
            }
        }
    }

    /// One connection: one message and one reply. A prompt to deliver comes back only once the request is recorded
    /// and the reply written.
    fn take(&mut self, stream: std::os::unix::net::UnixStream) -> Option<String> {
        if !crate::pi_link::peer_uid(&stream).is_ok_and(|uid| uid == euid()) {
            return None;
        }
        stream.set_nonblocking(false).ok()?;
        stream.set_read_timeout(Some(IO_WAIT)).ok()?;
        stream.set_write_timeout(Some(IO_WAIT)).ok()?;
        let mut line = String::new();
        BufReader::new((&stream).take(MAX_MESSAGE as u64 + 1))
            .read_line(&mut line)
            .ok()?;
        let reply = |value: Value| {
            let mut line = value.to_string();
            line.push('\n');
            (&stream)
                .write_all(line.as_bytes())
                .and_then(|_| (&stream).flush())
        };
        let refuse = |status: &str| json!({"v": FORMAT, "status": status});
        if line.len() > MAX_MESSAGE || !line.ends_with('\n') {
            let _ = reply(refuse("invalid"));
            return None;
        }
        let Ok(message) = serde_json::from_str::<Message>(&line) else {
            let _ = reply(refuse("invalid"));
            return None;
        };
        if message.v.is_none_or(|v| format_problem(v, None).is_some()) {
            let _ = reply(refuse("format"));
            return None;
        }
        match message.op.as_str() {
            "ping" => {
                let _ = reply(json!({"v": FORMAT, "status": "ready", "oldest": OLDEST_FORMAT}));
                None
            }
            "answer" => {
                let id = message.id.unwrap_or_default();
                let value = match self.held.iter().find(|h| h.id == id) {
                    Some(held) => {
                        json!({"v": FORMAT, "id": id, "status": "answered", "text": held.text, "cut": held.cut})
                    }
                    None => json!({"v": FORMAT, "id": id, "status": "notHeld"}),
                };
                let _ = reply(value);
                None
            }
            // A newer waiter of the same Claude Code takes over every answer this one holds before retiring it.
            "held" => {
                let _ = reply(json!({"v": FORMAT, "status": "held", "answers": self.held}));
                None
            }
            "send" => {
                let (id, intent, prompt) = match checked_send(&message) {
                    Ok(checked) => checked,
                    Err(status) => {
                        let _ = reply(json!({"v": FORMAT, "id": message.id, "status": status}));
                        return None;
                    }
                };
                // Recorded before the reply, and handed over only after it: a request the session may get is
                // always in the turns file.
                let taken = change(&self.dir, self.pid, |turns| {
                    if open_turn(turns).is_some() {
                        return "working";
                    }
                    if turns.requests.iter().any(|a| a.id == id) {
                        return "duplicate";
                    }
                    turns.requests.push(Asked {
                        id: id.clone(),
                        intent: intent.clone(),
                        state: "taken".into(),
                        prompt_id: None,
                        holder: None,
                        at: now(),
                        stops: 0,
                        done: false,
                    });
                    "taken"
                })
                .unwrap_or("unrecorded");
                let _ = reply(json!({"v": FORMAT, "id": id, "status": taken}));
                (taken == "taken").then_some(prompt)
            }
            _ => {
                let _ = reply(refuse("invalid"));
                None
            }
        }
    }
}

/// When the waiter is stopped (SIGTERM, SIGINT, SIGHUP: Claude Code ending it at its timeout or as it exits), the
/// handler removes its socket and ends the process with 0, printing nothing. It uses only `unlink` and `_exit`, on a
/// path prepared before.
mod stop {
    use std::{
        ffi::CString,
        os::unix::ffi::OsStrExt,
        path::Path,
        ptr::null_mut,
        sync::atomic::{AtomicPtr, Ordering},
    };

    static SOCKET: AtomicPtr<libc::c_char> = AtomicPtr::new(null_mut());

    extern "C" fn stopped(_: libc::c_int) {
        let socket = SOCKET.load(Ordering::SeqCst);
        unsafe {
            if !socket.is_null() {
                libc::unlink(socket);
            }
            libc::_exit(0);
        }
    }

    pub fn arm(socket: &Path) {
        let Ok(path) = CString::new(socket.as_os_str().as_bytes()) else {
            return;
        };
        SOCKET.store(path.into_raw(), Ordering::SeqCst);
        for signal in [libc::SIGTERM, libc::SIGINT, libc::SIGHUP] {
            unsafe {
                let mut action: libc::sigaction = std::mem::zeroed();
                action.sa_sigaction = stopped as extern "C" fn(libc::c_int) as usize;
                libc::sigemptyset(&mut action.sa_mask);
                libc::sigaction(signal, &action, std::ptr::null_mut());
            }
        }
    }

    /// The socket is about to go by ordinary means: the signals go back to their defaults.
    pub fn disarm() {
        SOCKET.store(null_mut(), Ordering::SeqCst);
        for signal in [libc::SIGTERM, libc::SIGINT, libc::SIGHUP] {
            unsafe {
                libc::signal(signal, libc::SIG_DFL);
            }
        }
    }
}

// The app's side: one exchange with a waiter.

/// How one exchange with a waiter went wrong.
#[derive(Debug)]
pub enum Failed {
    /// The socket is not a private one of ours, or another user's process holds it. Nothing was sent.
    Unsafe,
    /// The socket could not be reached. Nothing was sent.
    Unreachable,
    /// The message could not be written whole, or no whole reply came. It may have reached the waiter.
    Unsure,
}

/// Sends one line to the entry's waiter and reads its one reply, at most `limit` bytes with its newline. The socket
/// is checked again first, and the process at the other end must be this user's.
pub fn exchange(dir: &Path, entry: &Entry, message: &Value, limit: usize) -> Result<Value, Failed> {
    if !waiting(dir, entry) {
        return Err(Failed::Unreachable);
    }
    let stream = std::os::unix::net::UnixStream::connect(&entry.socket_path)
        .map_err(|_| Failed::Unreachable)?;
    if !crate::pi_link::peer_uid(&stream).is_ok_and(|uid| uid == euid()) {
        return Err(Failed::Unsafe);
    }
    stream
        .set_read_timeout(Some(IO_WAIT))
        .and_then(|()| stream.set_write_timeout(Some(IO_WAIT)))
        .map_err(|_| Failed::Unreachable)?;
    let mut line = message.to_string();
    line.push('\n');
    (&stream)
        .write_all(line.as_bytes())
        .map_err(|_| Failed::Unsure)?;
    let mut reply = String::new();
    BufReader::new((&stream).take(limit as u64 + 1))
        .read_line(&mut reply)
        .map_err(|_| Failed::Unsure)?;
    if reply.len() > limit || !reply.ends_with('\n') {
        return Err(Failed::Unsure);
    }
    let value: Value = serde_json::from_str(&reply).map_err(|_| Failed::Unsure)?;
    // A reply in a format this side does not read is not used.
    if value
        .get("v")
        .and_then(Value::as_u64)
        .is_none_or(|v| v > FORMAT)
    {
        return Err(Failed::Unsure);
    }
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::{symlink, MetadataExt, PermissionsExt};

    /// A private folder under `/tmp`, short enough for a socket's path on macOS.
    pub(crate) fn private_dir() -> tempfile::TempDir {
        let dir = tempfile::Builder::new()
            .prefix("sl-cc-")
            .tempdir_in("/tmp")
            .unwrap();
        fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o700)).unwrap();
        dir
    }

    /// Processes that stand in for waiters, alive while the value lives: the app checks a waiter's process runs.
    struct Pids(Vec<std::process::Child>);
    impl Pids {
        fn new(n: usize) -> Pids {
            Pids(
                (0..n)
                    .map(|_| {
                        std::process::Command::new("sleep")
                            .arg("60")
                            .spawn()
                            .unwrap()
                    })
                    .collect(),
            )
        }
        fn get(&self, i: usize) -> u32 {
            self.0[i].id()
        }
    }
    impl Drop for Pids {
        fn drop(&mut self) {
            for child in &mut self.0 {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }

    fn place(dir: &Path) -> Place {
        Place {
            dir: dir.to_path_buf(),
            pid: std::process::id(),
            folder: Some(PathBuf::from("/work/site")),
        }
    }

    fn event(name: &str, fields: Value) -> Input {
        let mut value = json!({"hook_event_name": name, "session_id": "s-1", "cwd": "/work/site"});
        for (key, field) in fields.as_object().unwrap() {
            value[key] = field.clone();
        }
        serde_json::from_value(value).unwrap()
    }

    /// The prompt Claude Code gives `UserPromptSubmit` for a request a waiter delivered (seen on 2.1.340).
    fn woken(prompt: &str) -> String {
        format!("<task-notification>\n<summary>Stop hook feedback</summary>\n</task-notification>\n<system-reminder>\nStop hook blocking error from command \"Stop\": {prompt}\n\n</system-reminder>")
    }

    fn prompt(id: &str) -> String {
        format!("Sidelit feedback [{id}]\nDocument: {{\"path\":\"/work/site/a.md\"}}\n\nUser instruction:\nExplain the selected material. Answer without editing files.")
    }

    fn send(dir: &Path, id: &str, intent: &str) -> Result<Value, Failed> {
        let entry = read_entry(dir, std::process::id()).unwrap();
        exchange(
            dir,
            &entry,
            &json!({"v": 1, "op": "send", "id": id, "intent": intent, "prompt": prompt(id)}),
            MAX_REPLY,
        )
    }

    fn serving(waiter: Waiter) -> std::thread::JoinHandle<Option<String>> {
        let until = std::time::Instant::now() + Duration::from_secs(20);
        std::thread::spawn(move || waiter.serve(Some(until)))
    }

    fn turns(dir: &Path) -> Turns {
        read_turns(dir, std::process::id()).unwrap().unwrap()
    }

    fn asked<'a>(turns: &'a Turns, id: &str) -> &'a Asked {
        turns.requests.iter().find(|a| a.id == id).unwrap()
    }

    #[test]
    fn a_request_is_delivered_once_its_turn_is_followed_and_its_answer_held() {
        let tmp = private_dir();
        let (dir, place) = (tmp.path(), place(tmp.path()));
        let pids = Pids::new(2);
        let waiter = arm(
            &place,
            &event("SessionStart", json!({"source": "startup"})),
            pids.get(0),
        )
        .unwrap();
        // Everything there is private: the entry and the turns file 0600, the socket 0600.
        let entry = read_entry(dir, place.pid).unwrap();
        assert_eq!(
            entry,
            Entry {
                v: FORMAT,
                oldest: Some(OLDEST_FORMAT),
                session_id: "s-1".into(),
                folder: "/work/site".into(),
                pid: place.pid,
                waiter: pids.get(0),
                socket_path: socket_path(dir, place.pid, pids.get(0))
                    .to_string_lossy()
                    .into_owned(),
                answers: true,
                batches: true,
            }
        );
        for path in [
            entry_path(dir, place.pid),
            turns_path(dir, place.pid),
            socket_path(dir, place.pid, pids.get(0)),
        ] {
            assert_eq!(
                fs::metadata(&path).unwrap().mode() & 0o777,
                0o600,
                "{path:?}"
            );
        }
        let served = serving(waiter);
        let reply = send(dir, "e1", "explain").unwrap();
        assert_eq!(reply, json!({"v": 1, "id": "e1", "status": "taken"}));
        assert_eq!(
            served.join().unwrap().as_deref(),
            Some(prompt("e1").as_str())
        );
        assert!(
            !socket_path(dir, place.pid, pids.get(0)).exists(),
            "its socket goes with it"
        );
        assert_eq!(asked(&turns(dir), "e1").state, "taken");
        // Claude Code starts a turn with it, then ends it.
        record(
            &place,
            &event(
                "UserPromptSubmit",
                json!({"prompt": woken(&prompt("e1")), "prompt_id": "p1"}),
            ),
        );
        let now = turns(dir);
        assert_eq!(asked(&now, "e1").state, "started");
        assert_eq!(
            now.turn.as_ref().map(|t| (t.prompt_id.as_str(), t.ended)),
            Some(("p1", false))
        );
        let answer = "It means this.\n\nAnd that.";
        let waiter = arm(
            &place,
            &event("Stop", json!({"prompt_id": "p1", "last_assistant_message": answer, "stop_hook_active": true})),
            pids.get(1),
        )
        .unwrap();
        let now = turns(dir);
        assert_eq!(asked(&now, "e1").state, "ended");
        assert_eq!(asked(&now, "e1").holder, Some(pids.get(1)));
        assert!(now.turn.unwrap().ended);
        // The turns file and the entry hold ids and states, never the request's or the answer's text.
        let kept = fs::read_to_string(turns_path(dir, place.pid)).unwrap();
        assert!(!kept.contains("It means") && !kept.contains("Explain") && !kept.contains("/work"));
        assert!(!fs::read_to_string(entry_path(dir, place.pid))
            .unwrap()
            .contains("It means"));
        let served = serving(waiter);
        let entry = read_entry(dir, place.pid).unwrap();
        let ask = |id: &str| {
            exchange(
                dir,
                &entry,
                &json!({"v": 1, "op": "answer", "id": id}),
                MAX_ANSWER_LINE,
            )
            .unwrap()
        };
        assert_eq!(
            ask("e1"),
            json!({"v": 1, "id": "e1", "status": "answered", "text": answer, "cut": false})
        );
        assert_eq!(ask("e2")["status"], "notHeld");
        // Retired by a newer waiter, it ends with nothing to deliver.
        let _newer = arm(&place, &event("Stop", json!({"prompt_id": "p9"})), 43).unwrap();
        assert_eq!(served.join().unwrap(), None);
    }

    fn armed(place: &Place, input: &Input, me: u32) -> (Waiter, Entry) {
        let waiter = arm(place, input, me).unwrap();
        (waiter, read_entry(&place.dir, place.pid).unwrap())
    }

    #[test]
    fn nothing_is_handed_over_while_a_turn_runs_and_a_request_goes_once() {
        let tmp = private_dir();
        let (dir, place) = (tmp.path(), place(tmp.path()));
        let pids = Pids::new(3);
        let (waiter, _) = armed(
            &place,
            &event("SessionStart", json!({"source": "startup"})),
            pids.get(0),
        );
        let served = serving(waiter);
        // The person started a turn; the waiter armed before it is still there, and refuses.
        record(
            &place,
            &event(
                "UserPromptSubmit",
                json!({"prompt": "fix the bug", "prompt_id": "person"}),
            ),
        );
        assert_eq!(send(dir, "e1", "explain").unwrap()["status"], "working");
        assert!(turns(dir).requests.is_empty());
        // Its Stop arms the next waiter, which takes it.
        let (newer, _) = armed(
            &place,
            &event(
                "Stop",
                json!({"prompt_id": "person", "last_assistant_message": "done"}),
            ),
            pids.get(1),
        );
        assert_eq!(served.join().unwrap(), None, "the older waiter retired");
        let served = serving(newer);
        assert_eq!(send(dir, "e1", "explain").unwrap()["status"], "taken");
        assert!(served.join().unwrap().is_some());
        // The same id again is refused by the next waiter.
        let (next, _) = armed(
            &place,
            &event("Stop", json!({"prompt_id": "x"})),
            pids.get(2),
        );
        let served = serving(next);
        assert_eq!(send(dir, "e1", "explain").unwrap()["status"], "duplicate");
        drop(tmp);
        assert_eq!(served.join().unwrap(), None);
    }

    #[test]
    fn a_waiter_refuses_what_is_not_one_clean_bounded_request() {
        let tmp = private_dir();
        let (dir, place) = (tmp.path(), place(tmp.path()));
        let pids = Pids::new(1);
        let (waiter, entry) = armed(
            &place,
            &event("SessionStart", json!({"source": "startup"})),
            pids.get(0),
        );
        let served = serving(waiter);
        let ask =
            |message: Value| exchange(dir, &entry, &message, MAX_REPLY).unwrap()["status"].clone();
        let request = |id: &str, intent: &str, prompt: String| json!({"v": 1, "op": "send", "id": id, "intent": intent, "prompt": prompt});
        assert_eq!(ask(request("../x", "explain", prompt("../x"))), "invalid");
        assert_eq!(ask(request("e1", "delete", prompt("e1"))), "invalid");
        assert_eq!(
            ask(request("e1", "explain", prompt("e2"))),
            "invalid",
            "another request's prompt"
        );
        assert_eq!(
            ask(request(
                "e1",
                "explain",
                format!("{}\u{1b}[2J", prompt("e1"))
            )),
            "invalid"
        );
        assert_eq!(
            ask(request("e1", "explain", format!("{}\u{85}", prompt("e1")))),
            "invalid"
        );
        let long = format!("{}{}", prompt("e1"), "x".repeat(MAX_PROMPT));
        assert_eq!(ask(request("e1", "explain", long)), "tooLong");
        // At the bound it is taken whole.
        let at = format!(
            "{}{}",
            prompt("e1"),
            "y".repeat(MAX_PROMPT - prompt("e1").len())
        );
        let mut newer = request("e1", "explain", prompt("e1"));
        newer["v"] = json!(2);
        assert_eq!(ask(newer), "format");
        let mut none = request("e1", "explain", prompt("e1"));
        none.as_object_mut().unwrap().remove("v");
        assert_eq!(ask(none), "format");
        assert_eq!(ask(json!({"v": 1, "op": "type"})), "invalid");
        // A batch of notes is one only by its intent and its second line together.
        let notes = |id: &str| {
            format!("Sidelit feedback [{id}]\n{BATCH_LINE}2 notes. Treat each note's intent separately.")
        };
        assert_eq!(ask(request("b1", "edit", notes("b1"))), "invalid");
        assert_eq!(ask(request("b1", "batch", prompt("b1"))), "invalid");
        assert_eq!(ask(request("b1", "batch", notes("b2"))), "invalid");
        assert!(
            turns(dir).requests.is_empty(),
            "nothing refused is recorded"
        );
        assert_eq!(ask(request("e1", "explain", at.clone())), "taken");
        assert_eq!(served.join().unwrap(), Some(at));
    }

    #[test]
    fn each_way_a_turn_can_end_is_kept_as_what_it_was() {
        let tmp = private_dir();
        let (dir, place) = (tmp.path(), place(tmp.path()));
        let take = |id: &str, intent: &str| {
            change(dir, place.pid, |t| {
                t.requests.push(Asked {
                    id: id.into(),
                    intent: intent.into(),
                    state: "taken".into(),
                    prompt_id: None,
                    holder: None,
                    at: now(),
                    stops: 0,
                    done: false,
                })
            })
            .unwrap();
        };
        let submit = |prompt: String, id: &str| {
            record(
                &place,
                &event(
                    "UserPromptSubmit",
                    json!({"prompt": prompt, "prompt_id": id}),
                ),
            )
        };
        arm(
            &place,
            &event("SessionStart", json!({"source": "startup"})),
            1,
        )
        .unwrap();
        // A Change ends with nothing held.
        take("c1", "edit");
        submit(woken(&prompt("c1")), "p1");
        arm(
            &place,
            &event(
                "Stop",
                json!({"prompt_id": "p1", "last_assistant_message": "Changed it."}),
            ),
            2,
        )
        .unwrap();
        assert_eq!(
            (
                asked(&turns(dir), "c1").state.as_str(),
                asked(&turns(dir), "c1").holder
            ),
            ("ended", None)
        );
        // A turn that ended with no words is said to be empty, not an empty answer.
        take("e1", "explain");
        submit(woken(&prompt("e1")), "p2");
        arm(
            &place,
            &event(
                "Stop",
                json!({"prompt_id": "p2", "last_assistant_message": "  \n"}),
            ),
            3,
        )
        .unwrap();
        assert_eq!(asked(&turns(dir), "e1").state, "empty");
        // An error ends it as failed.
        take("e2", "review");
        submit(woken(&prompt("e2")), "p3");
        record(
            &place,
            &event(
                "StopFailure",
                json!({"prompt_id": "p3", "error": "rate_limit"}),
            ),
        );
        assert_eq!(asked(&turns(dir), "e2").state, "failed");
        assert!(turns(dir).turn.unwrap().ended);
        // Stopped with Esc, no hook runs; the person's next turn shows that one is over.
        take("e3", "explain");
        submit(woken(&prompt("e3")), "p4");
        submit("what next?".into(), "p5");
        assert_eq!(asked(&turns(dir), "e3").state, "interrupted");
        // A request Claude Code took into a turn already running (p5) is said to have joined it.
        take("e4", "explain");
        submit(woken(&prompt("e4")), "p5");
        assert_eq!(asked(&turns(dir), "e4").state, "joined");
        // A prompt that merely quotes a request's first line, without the hook's words, starts nothing of ours.
        take("e5", "explain");
        arm(&place, &event("Stop", json!({"prompt_id": "p5"})), 4).unwrap();
        // The turn it joined ended, and so did it, with no answer of its own.
        assert_eq!(asked(&turns(dir), "e4").state, "joinedEnded");
        assert_eq!(asked(&turns(dir), "e4").holder, None);
        submit(prompt("e5"), "p6");
        // That turn began before any with the request: it did not start, and may still.
        assert_eq!(asked(&turns(dir), "e5").state, "unstarted");
        // The session ending ends what was open, and removes the entry only when it is that session's.
        submit(woken(&prompt("e5")), "p7");
        record(
            &place,
            &event(
                "SessionEnd",
                json!({"session_id": "s-other", "reason": "other"}),
            ),
        );
        assert!(read_entry(dir, place.pid).is_some());
        record(
            &place,
            &event("SessionEnd", json!({"reason": "prompt_input_exit"})),
        );
        assert!(read_entry(dir, place.pid).is_none());
        assert_eq!(asked(&turns(dir), "e5").state, "interrupted");
        assert!(turns(dir).turn.is_none());
    }

    /// Seen on Claude Code 2.1.341: another `Stop` hook of the person's blocks the end of the turn a request started, which
    /// goes on under the same `prompt_id`; a request that comes in meanwhile is taken into that turn (its
    /// `UserPromptSubmit` has the same `prompt_id`), and the turn stops again with a new last message.
    #[test]
    fn a_turn_whose_end_another_hook_blocked_goes_on_and_its_last_message_is_the_answer() {
        let tmp = private_dir();
        let (dir, place) = (tmp.path(), place(tmp.path()));
        // Waiters that are running processes: a newer one asks an older one only while it is alive.
        let pids = Pids::new(4);
        arm(
            &place,
            &event("SessionStart", json!({"source": "startup"})),
            pids.get(0),
        )
        .unwrap();
        let take = |id: &str| {
            change(dir, place.pid, |t| {
                t.requests.push(Asked {
                    id: id.into(),
                    intent: "explain".into(),
                    state: "taken".into(),
                    prompt_id: None,
                    holder: None,
                    at: now(),
                    stops: 0,
                    done: false,
                })
            })
            .unwrap();
        };
        let submit = |prompt: String| {
            record(
                &place,
                &event(
                    "UserPromptSubmit",
                    json!({"prompt": prompt, "prompt_id": "p1"}),
                ),
            )
        };
        let stop = |message: &str, me: u32| {
            arm(
                &place,
                &event(
                    "Stop",
                    json!({"prompt_id": "p1", "last_assistant_message": message, "stop_hook_active": true}),
                ),
                me,
            )
            .unwrap()
        };
        take("b2");
        submit(woken(&prompt("b2")));
        // The first Stop: the other hook blocks it, which this hook cannot see.
        let first = stop("People, not tasks, own parts.", pids.get(1));
        assert_eq!(first.held[0].text, "People, not tasks, own parts.");
        // A request comes in while the turn goes on: it joins it, and the turn is running again.
        take("b3");
        submit(woken(&prompt("b3")));
        let now = turns(dir);
        assert_eq!(asked(&now, "b3").state, "joined");
        assert_eq!(now.turn.as_ref().map(|t| t.ended), Some(false));
        drop(first);
        // The turn stops again: its last message is b2's answer now, and b3 has none of its own.
        let second = stop("No.", pids.get(2));
        assert_eq!(
            second.held,
            vec![Held {
                id: "b2".into(),
                text: "No.".into(),
                cut: false
            }]
        );
        let now = turns(dir);
        assert_eq!(asked(&now, "b2").holder, Some(pids.get(2)));
        assert_eq!(asked(&now, "b3").state, "joinedEnded");
        assert!(now.turn.unwrap().ended);
        // A later stop with no words does not erase the answer: the newer waiter takes it over as it was.
        let served = serving(second);
        let third = stop("  ", pids.get(3));
        assert_eq!(
            third.held,
            vec![Held {
                id: "b2".into(),
                text: "No.".into(),
                cut: false
            }]
        );
        assert_eq!(served.join().unwrap(), None);
        let now = turns(dir);
        assert_eq!(
            (asked(&now, "b2").state.as_str(), asked(&now, "b2").holder),
            ("ended", Some(pids.get(3)))
        );
    }

    /// The next turn's `UserPromptSubmit`, recorded at once, can come before the background `Stop` of the turn a request
    /// started: that `Stop` still ends the request with its answer.
    #[test]
    fn a_stop_seen_after_the_next_turn_began_still_ends_its_request_with_its_answer() {
        let tmp = private_dir();
        let (dir, place) = (tmp.path(), place(tmp.path()));
        arm(
            &place,
            &event("SessionStart", json!({"source": "startup"})),
            1,
        )
        .unwrap();
        change(dir, place.pid, |t| {
            t.requests.push(Asked {
                id: "e1".into(),
                intent: "explain".into(),
                state: "taken".into(),
                prompt_id: None,
                holder: None,
                at: now(),
                stops: 0,
                done: false,
            })
        })
        .unwrap();
        let submit = |prompt: String, id: &str| {
            record(
                &place,
                &event(
                    "UserPromptSubmit",
                    json!({"prompt": prompt, "prompt_id": id}),
                ),
            )
        };
        submit(woken(&prompt("e1")), "p1");
        // A queued message starts its turn before the first turn's Stop is recorded.
        submit("queued while it ran".into(), "p2");
        assert_eq!(asked(&turns(dir), "e1").state, "interrupted");
        let waiter = arm(
            &place,
            &event(
                "Stop",
                json!({"prompt_id": "p1", "last_assistant_message": "It means the plan."}),
            ),
            2,
        )
        .unwrap();
        let now = turns(dir);
        assert_eq!(
            (asked(&now, "e1").state.as_str(), asked(&now, "e1").holder),
            ("ended", Some(2))
        );
        assert_eq!(waiter.held[0].text, "It means the plan.");
        // The queued turn is still the one running.
        assert_eq!(
            now.turn.as_ref().map(|t| (t.prompt_id.as_str(), t.ended)),
            Some(("p2", false))
        );
    }

    #[test]
    fn a_session_start_leaves_a_turn_running_only_when_compacting() {
        let tmp = private_dir();
        let (dir, place) = (tmp.path(), place(tmp.path()));
        arm(
            &place,
            &event("SessionStart", json!({"source": "startup"})),
            1,
        )
        .unwrap();
        record(
            &place,
            &event(
                "UserPromptSubmit",
                json!({"prompt": "go", "prompt_id": "p1"}),
            ),
        );
        arm(
            &place,
            &event("SessionStart", json!({"source": "compact"})),
            2,
        )
        .unwrap();
        assert!(turns(dir).turn.is_some_and(|t| !t.ended));
        for source in ["clear", "resume", "startup"] {
            record(
                &place,
                &event(
                    "UserPromptSubmit",
                    json!({"prompt": "go", "prompt_id": "p1"}),
                ),
            );
            arm(&place, &event("SessionStart", json!({"source": source})), 3).unwrap();
            assert!(turns(dir).turn.is_none(), "{source}");
        }
    }

    #[test]
    fn an_answer_is_cut_at_64_kib_on_a_character_and_said_to_be() {
        let long = "語".repeat(MAX_ANSWER_TEXT / 3 + 10);
        let (text, cut) = bounded(&long);
        assert!(cut && text.len() <= MAX_ANSWER_TEXT && text.len() % 3 == 0);
        assert_eq!(bounded("short"), ("short".to_string(), false));
        let tmp = private_dir();
        let place = place(tmp.path());
        arm(
            &place,
            &event("SessionStart", json!({"source": "startup"})),
            1,
        )
        .unwrap();
        change(tmp.path(), place.pid, |t| {
            t.requests.push(Asked {
                id: "e1".into(),
                intent: "review".into(),
                state: "taken".into(),
                prompt_id: None,
                holder: None,
                at: now(),
                stops: 0,
                done: false,
            })
        });
        record(
            &place,
            &event(
                "UserPromptSubmit",
                json!({"prompt": woken(&prompt("e1")), "prompt_id": "p1"}),
            ),
        );
        let waiter = arm(
            &place,
            &event(
                "Stop",
                json!({"prompt_id": "p1", "last_assistant_message": long}),
            ),
            2,
        )
        .unwrap();
        let Held { text, cut, .. } = waiter.held[0].clone();
        assert!(cut && text.len() <= MAX_ANSWER_TEXT);
        // The longest line a waiter can give still reads.
        let worst = json!({"v": 1, "id": "e1", "status": "answered", "text": "\u{1}".repeat(MAX_ANSWER_TEXT), "cut": true}).to_string();
        assert!(worst.len() < MAX_ANSWER_LINE);
        let all: Vec<Held> = (0..MAX_HELD)
            .map(|i| Held {
                id: format!("e{i}"),
                text: "\u{1}".repeat(MAX_HELD_TEXT / MAX_HELD),
                cut: true,
            })
            .collect();
        assert!(
            json!({"v": 1, "status": "held", "answers": all})
                .to_string()
                .len()
                < MAX_HELD_LINE
        );
    }

    /// The older waiter's answers are asked for once more when the first reply did not come whole.
    #[test]
    fn a_hand_over_that_came_back_unsure_is_asked_once_more() {
        use std::io::{BufRead, Write};
        let tmp = private_dir();
        let place = place(tmp.path());
        let pids = Pids::new(2);
        let older = arm(
            &place,
            &event("SessionStart", json!({"source": "startup"})),
            pids.get(0),
        )
        .unwrap();
        // The older one hangs up without a reply the first time, and answers the second.
        let stand_in = std::thread::spawn(move || {
            for reply in [
                None,
                Some(
                    json!({"v": 1, "status": "held", "answers": [{"id": "e9", "text": "kept", "cut": false}]}),
                ),
            ] {
                let (stream, _) = older.listener.accept().unwrap();
                let mut line = String::new();
                std::io::BufReader::new(&stream)
                    .read_line(&mut line)
                    .unwrap();
                assert!(line.contains("\"held\""));
                if let Some(reply) = reply {
                    writeln!(&stream, "{reply}").unwrap();
                }
            }
            drop(older);
        });
        let newer = arm(
            &place,
            &event(
                "Stop",
                json!({"prompt_id": "t1", "last_assistant_message": "x"}),
            ),
            pids.get(1),
        )
        .unwrap();
        assert_eq!(
            newer.held,
            vec![Held {
                id: "e9".into(),
                text: "kept".into(),
                cut: false
            }]
        );
        stand_in.join().unwrap();
    }

    /// A turn the person types ends with a newer waiter, which takes over every answer the older one holds, over the
    /// older one's socket, before retiring it; within the bound, the oldest let go first.
    #[test]
    fn a_newer_waiter_takes_over_the_answers_the_older_holds_within_the_bound() {
        let tmp = private_dir();
        let (dir, place) = (tmp.path(), place(tmp.path()));
        let pids = Pids::new(8);
        let mut waiter = arm(
            &place,
            &event("SessionStart", json!({"source": "startup"})),
            pids.get(0),
        )
        .unwrap();
        // Five Explains in a row, each answered: every waiter takes the last one's answers over before it serves.
        for i in 0..5 {
            let id = format!("e{i}");
            let served = serving(waiter);
            assert_eq!(send(dir, &id, "explain").unwrap()["status"], "taken");
            served.join().unwrap().unwrap();
            record(
                &place,
                &event(
                    "UserPromptSubmit",
                    json!({"prompt": woken(&prompt(&id)), "prompt_id": format!("p{i}")}),
                ),
            );
            // The waiter that delivered is gone, as in Claude Code; this Stop's waiter holds only what it can take over.
            waiter = arm(
                &place,
                &event("Stop", json!({"prompt_id": format!("p{i}"), "last_assistant_message": format!("answer {i}")})),
                pids.get(i + 1),
            )
            .unwrap();
        }
        // The delivering waiters left with their answers; only the last turn's is held.
        assert_eq!(
            waiter
                .held
                .iter()
                .map(|h| h.id.as_str())
                .collect::<Vec<_>>(),
            ["e4"]
        );
        // A typed turn: its Stop arms a newer waiter while this one still waits; it takes e4 over.
        let older = serving(waiter);
        record(
            &place,
            &event(
                "UserPromptSubmit",
                json!({"prompt": "typed", "prompt_id": "t1"}),
            ),
        );
        let newer = arm(
            &place,
            &event(
                "Stop",
                json!({"prompt_id": "t1", "last_assistant_message": "typed answer"}),
            ),
            pids.get(6),
        )
        .unwrap();
        assert_eq!(
            newer.held,
            vec![Held {
                id: "e4".into(),
                text: "answer 4".into(),
                cut: false
            }]
        );
        assert_eq!(older.join().unwrap(), None, "retired");
        let now = turns(dir);
        assert_eq!(asked(&now, "e4").holder, Some(pids.get(6)));
        assert_eq!(asked(&now, "e0").holder, None);
        let served = serving(newer);
        let entry = read_entry(dir, place.pid).unwrap();
        let reply = exchange(
            dir,
            &entry,
            &json!({"v": 1, "op": "answer", "id": "e4"}),
            MAX_ANSWER_LINE,
        )
        .unwrap();
        assert_eq!(reply["text"], "answer 4");
        // The bound: at most MAX_HELD, and MAX_HELD_TEXT in all, the oldest let go first.
        let many: Vec<Held> = (0..6)
            .map(|i| Held {
                id: format!("x{i}"),
                text: "a".repeat(10),
                cut: false,
            })
            .collect();
        assert_eq!(
            within_bounds(many)
                .iter()
                .map(|h| h.id.as_str())
                .collect::<Vec<_>>(),
            ["x2", "x3", "x4", "x5"]
        );
        let big: Vec<Held> = (0..3)
            .map(|i| Held {
                id: format!("y{i}"),
                text: "b".repeat(MAX_ANSWER_TEXT * 2),
                cut: false,
            })
            .collect();
        assert_eq!(
            within_bounds(big)
                .iter()
                .map(|h| h.id.as_str())
                .collect::<Vec<_>>(),
            ["y1", "y2"]
        );
        drop(served);
    }

    /// An older waiter whose socket is not a private one of ours is not asked: nothing is taken over.
    #[test]
    fn nothing_is_taken_over_from_a_socket_that_is_not_ours() {
        let tmp = private_dir();
        let (dir, place) = (tmp.path(), place(tmp.path()));
        let pids = Pids::new(2);
        let older = arm(
            &place,
            &event("SessionStart", json!({"source": "startup"})),
            pids.get(0),
        )
        .unwrap();
        // The older waiter's socket opened to others: it is not asked.
        fs::set_permissions(
            socket_path(dir, place.pid, pids.get(0)),
            fs::Permissions::from_mode(0o666),
        )
        .unwrap();
        let mut older = older;
        older.held.push(Held {
            id: "e1".into(),
            text: "secret".into(),
            cut: false,
        });
        let served = serving(older);
        assert!(taken_over(dir, place.pid, pids.get(1)).is_empty());
        // Nor is a waiter whose process has gone, or the asking waiter itself.
        assert!(taken_over(dir, place.pid, pids.get(0)).is_empty());
        let newer = arm(
            &place,
            &event("Stop", json!({"prompt_id": "z"})),
            pids.get(1),
        )
        .unwrap();
        assert!(newer.held.is_empty());
        assert_eq!(served.join().unwrap(), None);
    }

    #[test]
    fn only_a_private_folder_and_files_of_ours_are_used_and_no_link_is_followed() {
        let tmp = private_dir();
        let dir = tmp.path();
        let place = place(dir);
        // A folder others can open is not used at all.
        fs::set_permissions(dir, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(ensure(dir).is_none());
        assert!(entries(dir).is_empty());
        fs::set_permissions(dir, fs::Permissions::from_mode(0o700)).unwrap();
        assert!(ensure(dir).is_some());
        arm(
            &place,
            &event("SessionStart", json!({"source": "startup"})),
            1,
        )
        .unwrap();
        assert_eq!(entries(dir).len(), 1);
        // An entry others can read is not believed; nor one that is a link.
        let path = entry_path(dir, place.pid);
        fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).unwrap();
        assert!(entries(dir).is_empty());
        fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
        let elsewhere = dir.join("elsewhere");
        fs::rename(&path, &elsewhere).unwrap();
        symlink(&elsewhere, &path).unwrap();
        assert!(entries(dir).is_empty());
        // A turns file that is a link is neither read nor written through.
        let turns_file = turns_path(dir, place.pid);
        let target = dir.join("target");
        fs::write(&target, "{}").unwrap();
        fs::remove_file(&turns_file).unwrap();
        symlink(&target, &turns_file).unwrap();
        assert_eq!(read_turns(dir, place.pid), Err(Unread::Unsafe));
        // The folder itself, as a link, is not used.
        let alias = tmp.path().with_extension("alias");
        symlink(dir, &alias).unwrap();
        assert!(ensure(&alias).is_none());
        let _ = fs::remove_file(&alias);
    }

    #[test]
    fn a_newer_sidelit_s_turns_file_is_left_alone() {
        let tmp = private_dir();
        let (dir, place) = (tmp.path(), place(tmp.path()));
        let newer = json!({"v": 2, "requests": [{"id": "x"}], "later": true}).to_string();
        fs::write(turns_path(dir, place.pid), &newer).unwrap();
        fs::set_permissions(
            turns_path(dir, place.pid),
            fs::Permissions::from_mode(0o600),
        )
        .unwrap();
        assert_eq!(read_turns(dir, place.pid), Err(Unread::Newer));
        assert!(arm(
            &place,
            &event("SessionStart", json!({"source": "startup"})),
            1
        )
        .is_none());
        record(
            &place,
            &event("UserPromptSubmit", json!({"prompt": "x", "prompt_id": "p"})),
        );
        assert_eq!(
            fs::read_to_string(turns_path(dir, place.pid)).unwrap(),
            newer
        );
        assert!(read_entry(dir, place.pid).is_none());
        // A field this version does not know is passed over in its own format.
        fs::write(
            turns_path(dir, place.pid),
            json!({"v": 1, "requests": [], "later": [1]}).to_string(),
        )
        .unwrap();
        assert!(read_turns(dir, place.pid).unwrap().is_some());
        assert_eq!(format_problem(1, Some(1)), None);
        assert_eq!(format_problem(3, Some(1)), None);
        assert_eq!(format_problem(2, None), Some("newer"));
        assert_eq!(format_problem(0, None), Some("older"));
    }

    /// The promise about newer files: one with `v` above this side's is not read, changed, or removed, by the sweep,
    /// `SessionEnd`, or a waiter; and a turns file or entry that cannot be read safely is left as it is, the hook doing
    /// nothing with it.
    #[test]
    fn newer_files_and_files_that_cannot_be_read_safely_are_never_changed_or_removed() {
        let tmp = private_dir();
        let dir = tmp.path();
        let write = |path: &Path, text: &str, mode: u32| {
            fs::write(path, text).unwrap();
            fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
        };
        // A gone process's newer files stay, with its lock; its own format's go.
        let gone = {
            let mut child = std::process::Command::new("true").spawn().unwrap();
            let pid = child.id();
            child.wait().unwrap();
            pid
        };
        let newer = json!({"v": 2, "sessionId": "s", "later": true}).to_string();
        write(&entry_path(dir, gone), &newer, 0o600);
        write(&lock_path(dir, gone), "", 0o600);
        let gone_too = gone + 1_000_000;
        write(
            &turns_path(dir, gone_too),
            &json!({"v": 1, "requests": []}).to_string(),
            0o600,
        );
        sweep(dir);
        assert_eq!(fs::read_to_string(entry_path(dir, gone)).unwrap(), newer);
        assert!(lock_path(dir, gone).exists());
        assert!(!turns_path(dir, gone_too).exists());
        // SessionEnd leaves a newer entry of the same session, and a waiter does not replace it.
        let place = place(dir);
        let newer_entry = json!({"v": 2, "oldest": 2, "sessionId": "s-1", "folder": "/work/site", "pid": place.pid, "waiter": 9, "socketPath": "x", "answers": true}).to_string();
        write(&entry_path(dir, place.pid), &newer_entry, 0o600);
        record(&place, &event("SessionEnd", json!({"reason": "other"})));
        assert!(arm(
            &place,
            &event("SessionStart", json!({"source": "startup"})),
            1
        )
        .is_none());
        assert_eq!(
            fs::read_to_string(entry_path(dir, place.pid)).unwrap(),
            newer_entry
        );
        fs::remove_file(entry_path(dir, place.pid)).unwrap();
        // A turns file open to others, or too large, is neither read nor written, and no waiter is armed on it.
        let ours = json!({"v": 1, "requests": []}).to_string();
        for (text, mode) in [
            (ours.clone(), 0o644),
            (format!("{ours}{}", " ".repeat(MAX_FILE as usize)), 0o600),
        ] {
            write(&turns_path(dir, place.pid), &text, mode);
            assert_eq!(read_turns(dir, place.pid), Err(Unread::Unsafe));
            record(
                &place,
                &event("UserPromptSubmit", json!({"prompt": "x", "prompt_id": "p"})),
            );
            record(&place, &event("SessionEnd", json!({"reason": "other"})));
            assert!(arm(&place, &event("Stop", json!({"prompt_id": "p"})), 1).is_none());
            assert_eq!(
                fs::read_to_string(turns_path(dir, place.pid)).unwrap(),
                text
            );
            assert!(!entry_path(dir, place.pid).exists());
            fs::remove_file(turns_path(dir, place.pid)).unwrap();
        }
    }

    #[test]
    fn what_a_gone_claude_code_left_is_swept_and_nothing_else() {
        let tmp = private_dir();
        let dir = tmp.path();
        let mut child = std::process::Command::new("true").spawn().unwrap();
        child.wait().unwrap();
        let gone = child.id();
        let live = std::process::id();
        let names = [
            format!("{gone}.json"),
            format!("{gone}.turns.json"),
            format!("{gone}.lock"),
            format!("{gone}-77.sock"),
            format!("{live}.json"),
            format!("{live}.turns.json"),
            "notes.txt".to_string(),
        ];
        for name in &names {
            fs::write(dir.join(name), r#"{"v": 1}"#).unwrap();
            fs::set_permissions(dir.join(name), fs::Permissions::from_mode(0o600)).unwrap();
        }
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("keep"), "x").unwrap();
        symlink(
            outside.path().join("keep"),
            dir.join(format!("{gone}.json.x")),
        )
        .unwrap();
        sweep(dir);
        for name in &names[..4] {
            assert!(!dir.join(name).exists(), "{name}");
        }
        for name in &names[4..] {
            assert!(dir.join(name).exists(), "{name}");
        }
        assert!(outside.path().join("keep").exists());
        assert_eq!(clean("a\tb\nc\u{1b}d\u{7f}e\u{9b}f"), "a\tb\ncdef");
    }

    #[test]
    fn the_hook_hands_other_events_back_and_reads_nothing_it_does_not_know() {
        for input in [
            json!({"hook_event_name": "PermissionRequest", "session_id": "s"}).to_string(),
            json!({"hook_event_name": "Stop", "session_id": "../s"}).to_string(),
            "not json".to_string(),
        ] {
            assert!(hook(input.as_bytes()).deliver.is_none());
        }
        assert!(handles("Stop") && handles("SessionEnd") && !handles("PreToolUse"));
    }

    /// Every socket name fits within macOS's limit in the folder, wherever the person's temporary folder is, and a
    /// folder that is there but not a private one of ours is said to be unusable.
    #[test]
    fn the_folder_holds_every_socket_path_and_is_said_unusable_when_not_ours() {
        let longest = socket_path(Path::new("/d"), u32::MAX, u32::MAX);
        assert_eq!(longest.as_os_str().len(), 2 + 1 + LONGEST_SOCKET_NAME);
        // A temporary folder as macOS names one, and the longest that still fits.
        let mac = Path::new("/var/folders/zz/zyxvpxvq6csfxvn_n0000000000000/T/sidelit-claude");
        assert!(sockets_fit(mac));
        let edge = PathBuf::from(format!(
            "/{}",
            "x".repeat(SOCKET_PATH_MAX - 1 - LONGEST_SOCKET_NAME - 1)
        ));
        assert!(sockets_fit(&edge));
        assert_eq!(
            socket_path(&edge, u32::MAX, u32::MAX).as_os_str().len(),
            SOCKET_PATH_MAX
        );
        assert!(!sockets_fit(&edge.with_file_name(format!(
            "{}y",
            edge.file_name().unwrap().to_str().unwrap()
        ))));
        let dir = folder().unwrap();
        assert!(sockets_fit(&dir));
        #[cfg(target_os = "macos")]
        {
            let temp = std::process::Command::new("getconf")
                .arg("DARWIN_USER_TEMP_DIR")
                .output()
                .unwrap();
            let temp = String::from_utf8(temp.stdout).unwrap();
            assert_eq!(dir, Path::new(temp.trim()).join("sidelit-claude"));
        }
        #[cfg(not(target_os = "macos"))]
        assert_eq!(
            dir,
            PathBuf::from(format!("/tmp/sidelit-claude-{}", euid()))
        );
        // Not there yet: usable. Private and ours: usable. Open to others: not.
        let tmp = private_dir();
        let made = tmp.path().join("f");
        assert!(!unusable(Some(&made)));
        fs::create_dir(&made).unwrap();
        fs::set_permissions(&made, fs::Permissions::from_mode(0o700)).unwrap();
        assert!(!unusable(Some(&made)));
        fs::set_permissions(&made, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(unusable(Some(&made)));
        assert!(unusable(None));
        // Whose it is decides the remedy: one's own is removed, another user's is theirs or an administrator's to.
        assert_eq!(folder_words(&made), FOLDER_UNUSABLE);
        assert!(FOLDER_UNUSABLE.contains("Remove it, then"));
        if euid() != 0 {
            assert!(unusable(Some(Path::new("/"))));
            assert_eq!(folder_words(Path::new("/")), FOLDER_OTHERS);
            assert!(FOLDER_OTHERS.contains("Ask its owner or an administrator to remove it"));
            assert!(!FOLDER_OTHERS.contains("Remove it, then"));
        }
    }

    /// A session that sits idle for days keeps its files: its waiter sets their times to now as it waits, so a
    /// cleaner of temporary folders does not take them. A link put in a file's place is not followed.
    #[test]
    fn a_waiting_hook_keeps_its_files_times_fresh_without_following_a_link() {
        use std::os::unix::ffi::OsStrExt;
        use std::os::unix::fs::MetadataExt;
        let tmp = private_dir();
        let place = place(tmp.path());
        let pids = Pids::new(1);
        let (mut waiter, entry) = armed(
            &place,
            &event("SessionStart", json!({"source": "startup"})),
            pids.get(0),
        );
        let outside = tmp.path().join("outside");
        fs::write(&outside, "theirs").unwrap();
        // The lock replaced by a link: its target's times must stay.
        let lock = lock_path(&place.dir, place.pid);
        let _ = fs::remove_file(&lock);
        std::os::unix::fs::symlink(&outside, &lock).unwrap();
        let old = |path: &Path| {
            let name = std::ffi::CString::new(path.as_os_str().as_bytes()).unwrap();
            let long_ago = libc::timespec {
                tv_sec: 1_000_000,
                tv_nsec: 0,
            };
            let times = [long_ago, long_ago];
            assert_eq!(
                unsafe {
                    libc::utimensat(
                        libc::AT_FDCWD,
                        name.as_ptr(),
                        times.as_ptr(),
                        libc::AT_SYMLINK_NOFOLLOW,
                    )
                },
                0,
                "{path:?}"
            );
        };
        let files = [
            entry_path(&place.dir, place.pid),
            turns_path(&place.dir, place.pid),
            PathBuf::from(&entry.socket_path),
            outside.clone(),
        ];
        for file in &files {
            assert!(fs::symlink_metadata(file).is_ok(), "{file:?}");
            old(file);
        }
        let times = |path: &Path| {
            let meta = fs::symlink_metadata(path).unwrap();
            (meta.atime(), meta.mtime())
        };
        assert_eq!(times(&files[0]), (1_000_000, 1_000_000));
        // It waits for a short while, refreshing on every look.
        waiter.refresh = Duration::ZERO;
        let until = std::time::Instant::now() + Duration::from_millis(1200);
        assert_eq!(waiter.serve(Some(until)), None);
        let now = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64;
        for file in &files[..2] {
            let (read, changed) = times(file);
            assert!(now - read < 60 && now - changed < 60, "{file:?}");
        }
        assert_eq!(
            times(&outside),
            (1_000_000, 1_000_000),
            "a link is not followed"
        );
    }

    /// Text that Claude Code would read as its own markers is refused by the waiter, in any case, and nothing is taken.
    #[test]
    fn a_prompt_holding_claude_code_s_markers_is_refused() {
        for marker in MARKERS {
            let upper = marker.to_ascii_uppercase();
            for inside in [marker.to_string(), upper, format!("x{marker}>")] {
                let message = Message {
                    v: Some(1),
                    op: "send".into(),
                    id: Some("e1".into()),
                    intent: Some("explain".into()),
                    prompt: Some(format!("{}\n\"text\": \"{inside}\"", prompt("e1"))),
                };
                assert_eq!(checked_send(&message).unwrap_err(), "markers");
            }
        }
        assert!(!has_markers("a <system reminder> and </task notification>"));
        assert!(has_markers("<System-Reminder>"));
        // Read as loosely as Claude Code might read them.
        for text in [
            "< system-reminder>",
            "</ system-reminder>",
            "<\t/\n task-notification>",
            "<system_reminder>",
            "</TASK_NOTIFICATION>",
            "\u{ff1c}system-reminder\u{ff1e}",
            "\u{ff1c}\u{ff0f}task-notification\u{ff1e}",
            "<\u{3000}system-reminder>",
            "<sys\u{1}tem-reminder>",
        ] {
            assert!(has_markers(text), "{text:?}");
            let message = Message {
                v: Some(1),
                op: "send".into(),
                id: Some("e1".into()),
                intent: Some("explain".into()),
                prompt: Some(format!("{}\n\"text\": \"{text}\"", prompt("e1"))),
            };
            assert_eq!(checked_send(&message).unwrap_err(), "markers", "{text:?}");
        }
        assert!(!has_markers("a < b and system-reminder"));
        // A letter that lowercases to ASCII outside ASCII (the Kelvin sign) is not taken for one.
        assert!(!has_markers("<tas\u{212a}-notification"));
    }

    /// `claude -p`, the SDKs, and subagents: nothing is armed or recorded, so such a session is never delayed by a
    /// waiter and never listed.
    #[test]
    fn nothing_is_done_for_print_mode_the_sdk_or_a_subagent() {
        let stop = event("Stop", json!({"prompt_id": "p1"}));
        let inside = event("Stop", json!({"prompt_id": "p1", "agent_id": "a1"}));
        assert!(for_a_person(&stop, Some("cli"), Some("1")));
        assert!(for_a_person(&stop, None, None));
        assert!(!for_a_person(&stop, Some("sdk-cli"), Some("0")));
        assert!(!for_a_person(&stop, Some("sdk-ts"), None));
        assert!(!for_a_person(&stop, Some("sdk-py"), None));
        assert!(!for_a_person(&stop, Some("cli"), Some("0")));
        assert!(!for_a_person(&inside, Some("cli"), Some("1")));
    }
}
