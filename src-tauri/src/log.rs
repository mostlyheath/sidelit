// A bounded, private error log. It holds failures only: an error's name, a short sanitized message, and stack
// frames. Never document, draft, selection, request, or note text, and nothing leaves the machine.
use crate::files::{self, Result};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::VecDeque,
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, TryLockError},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::State;

/// Each file's limit. One rotated previous file is kept beside it, so the log never holds more than twice this.
pub const MAX_BYTES: u64 = 256 * 1024;
const PER_MINUTE: usize = 20;
const MAX_PART: usize = 40;
const MAX_NAME: usize = 80;
const MAX_MESSAGE: usize = 300;
const MAX_FRAME: usize = 200;
const MAX_FRAMES: usize = 20;
/// Each line's format, in its `v`. A line with no `v` is read as 1, which is what 0.12 wrote. Lines are only appended,
/// and the oldest file is dropped whole past the bound, so no line is ever rewritten.
pub const FORMAT: u64 = 1;
const NAME: &str = "sidelit.log";
const PREVIOUS: &str = "sidelit.log.1";

pub struct Writer {
    dir: PathBuf,
    home: Option<String>,
    max: u64,
    per_minute: usize,
    recent: VecDeque<Instant>,
    dropped: u64,
}

#[derive(Clone, Default)]
pub struct Log(pub Arc<Mutex<Option<Writer>>>);

/// What the frontend may send: no time, level, or source, which Rust sets.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Report {
    part: String,
    name: String,
    message: String,
    frames: Vec<String>,
}

fn cut(text: &str, cap: usize) -> String {
    if text.chars().count() <= cap {
        return text.to_string();
    }
    let mut out: String = text.chars().take(cap.saturating_sub(1)).collect();
    out.push('…');
    out
}

/// A home directory becomes `~`, only where the path ends or a separator follows.
fn tilde(text: &str, home: Option<&str>) -> String {
    let Some(home) = home
        .map(|h| h.trim_end_matches('/'))
        .filter(|h| h.len() > 1)
    else {
        return text.to_string();
    };
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find(home) {
        let after = &rest[at + home.len()..];
        out.push_str(&rest[..at]);
        if after.is_empty() || after.starts_with('/') || after.starts_with('\\') {
            out.push('~');
        } else {
            out.push_str(home);
        }
        rest = after;
    }
    out.push_str(rest);
    out
}

/// Error messages quote their input, which can be document text. Whatever sits between a pair of quotes is
/// dropped. An apostrophe inside a word does not open a quote.
fn unquote(text: &str) -> String {
    const PAIRS: [(char, char); 5] = [('"', '"'), ('\'', '\''), ('`', '`'), ('“', '”'), ('‘', '’')];
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        let opens = i == 0 || !chars[i - 1].is_alphanumeric();
        let close = PAIRS.iter().find(|(open, _)| *open == c).map(|p| p.1);
        if let (true, Some(close)) = (opens, close) {
            let end = (i + 1..chars.len()).find(|&j| {
                chars[j] == close && (j + 1 == chars.len() || !chars[j + 1].is_alphanumeric())
            });
            out.push(c);
            out.push('…');
            // A quote that never closes was cut off, or runs to the end: nothing after it is kept.
            let Some(end) = end else { break };
            out.push(close);
            i = end + 1;
            continue;
        }
        out.push(c);
        i += 1;
    }
    out
}

/// Error messages name files, and a path can hold spaces. From a word with a path separator to the next ": "
/// (where an OS error follows its path) or the end, the text is dropped.
fn unpath(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find(['/', '\\']) {
        let start = rest[..at]
            .char_indices()
            .rev()
            .find(|(_, c)| c.is_whitespace())
            .map_or(0, |(i, c)| i + c.len_utf8());
        out.push_str(&rest[..start]);
        out.push('…');
        let Some(end) = rest[at..].find(": ") else {
            return out;
        };
        rest = &rest[at + end..];
    }
    out.push_str(rest);
    out
}

/// What a message, name, or part gets: as `clean`, and no paths. Frames keep theirs, which are code locations.
pub fn prose(text: &str, cap: usize, home: Option<&str>) -> String {
    let text: String = text.chars().take(cap * 8).collect();
    clean(&unpath(&text), cap, home)
}

/// The one cleaning every field gets before it is written: home as `~`, quotes emptied, no control characters, capped.
pub fn clean(text: &str, cap: usize, home: Option<&str>) -> String {
    // Bounded work for any input; a quote cut open here drops the rest.
    let text: String = text.chars().take(cap * 8).collect();
    let text = unquote(&tilde(&text, home));
    let text: String = text
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    cut(text.trim(), cap)
}

/// A UTC time like 2026-12-07T09:30:00Z, without a date library.
fn timestamp(at: SystemTime) -> String {
    let secs = at.duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
    let (days, rest) = ((secs / 86_400) as i64, secs % 86_400);
    // Howard Hinnant's civil_from_days.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        rest / 3600,
        rest % 3600 / 60,
        rest % 60
    )
}

fn private_directory(dir: &Path) -> Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
        fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(dir)
            .map_err(|e| e.to_string())?;
        // A symlink here would send the log, and the permission change, somewhere else.
        if !fs::symlink_metadata(dir)
            .map_err(|e| e.to_string())?
            .file_type()
            .is_dir()
        {
            return Err("The log folder is not a folder; nothing was written".into());
        }
        fs::set_permissions(dir, fs::Permissions::from_mode(0o700)).map_err(|e| e.to_string())
    }
    #[cfg(not(unix))]
    fs::create_dir_all(dir).map_err(|e| e.to_string())
}

impl Writer {
    pub fn new(dir: PathBuf, home: Option<String>) -> Self {
        Self {
            dir,
            home,
            max: MAX_BYTES,
            per_minute: PER_MINUTE,
            recent: VecDeque::new(),
            dropped: 0,
        }
    }

    pub fn path(&self) -> PathBuf {
        self.dir.join(NAME)
    }

    /// Where the log is, as the person would type it.
    pub fn shown_path(&self) -> String {
        tilde(&self.path().display().to_string(), self.home.as_deref())
    }

    // A render loop must not fill the disk or stall the app: past the limit an entry is counted, not written.
    fn admit(&mut self, now: Instant) -> bool {
        while self
            .recent
            .front()
            .is_some_and(|at| now.duration_since(*at) >= Duration::from_secs(60))
        {
            self.recent.pop_front();
        }
        if self.recent.len() >= self.per_minute {
            self.dropped += 1;
            return false;
        }
        self.recent.push_back(now);
        true
    }

    pub fn append(
        &mut self,
        source: &str,
        part: &str,
        name: &str,
        message: &str,
        frames: &[String],
    ) -> Result<()> {
        if !self.admit(Instant::now()) {
            return Ok(());
        }
        let home = self.home.clone();
        let home = home.as_deref();
        let time = timestamp(SystemTime::now());
        if self.dropped > 0 {
            let note = json!({"v":FORMAT,"time":time,"level":"error","source":"log","part":"log","name":"Dropped",
                "message":format!("{} entries were not written: more than {} a minute.", self.dropped, self.per_minute),"frames":[]});
            self.dropped = 0;
            self.write_line(&note.to_string())?;
        }
        let entry = json!({
            "v": FORMAT,
            "time": time,
            "level": "error",
            "source": source,
            "part": prose(&part.chars().filter(|c| c.is_alphabetic() || *c == ' ').collect::<String>(), MAX_PART, home),
            "name": prose(name, MAX_NAME, home),
            "message": prose(message, MAX_MESSAGE, home),
            "frames": frames.iter().take(MAX_FRAMES).map(|f| clean(f, MAX_FRAME, home)).filter(|f| !f.is_empty()).collect::<Vec<_>>(),
        });
        self.write_line(&entry.to_string())
    }

    fn write_line(&mut self, line: &str) -> Result<()> {
        private_directory(&self.dir)?;
        let path = self.path();
        // Only a regular file, or none: never through a symlink, into a pipe, or onto a device.
        let size = match fs::symlink_metadata(&path) {
            Ok(meta) if meta.file_type().is_file() => meta.len(),
            Ok(_) => return Err("The log is not a regular file; nothing was written".into()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => 0,
            Err(e) => return Err(e.to_string()),
        };
        let bytes = line.len() as u64 + 1;
        if bytes > self.max {
            return Err("Log entry is larger than the log".into());
        }
        if size + bytes > self.max {
            // A file already past the bound (from elsewhere) is not kept as the previous one.
            if size > self.max {
                fs::remove_file(&path).map_err(|e| e.to_string())?;
            } else {
                fs::rename(&path, self.dir.join(PREVIOUS)).map_err(|e| e.to_string())?;
            }
        }
        let mut options = fs::OpenOptions::new();
        options.create(true).append(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600).custom_flags(libc::O_NOFOLLOW);
        }
        let mut file = options.open(&path).map_err(|e| e.to_string())?;
        file.write_all(format!("{line}\n").as_bytes())
            .map_err(|e| e.to_string())
    }

    /// The last entries, oldest first, from the previous file and the current one.
    pub fn tail(&self, count: usize) -> Vec<Value> {
        let mut lines: Vec<Value> = [PREVIOUS, NAME]
            .iter()
            .filter_map(|name| files::read_bytes(&self.dir.join(name), self.max * 2).ok())
            .flat_map(|bytes| {
                String::from_utf8_lossy(&bytes)
                    .lines()
                    .filter_map(|line| serde_json::from_str(line).ok())
                    .collect::<Vec<Value>>()
            })
            .collect();
        let skip = lines.len().saturating_sub(count);
        lines.drain(..skip);
        lines
    }
}

fn home() -> Option<String> {
    std::env::var("HOME").ok().filter(|h| h.len() > 1)
}

impl Log {
    pub fn start(&self, dir: PathBuf) {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = Some(Writer::new(dir, home()));
    }

    /// Writes a panic's message and location, then runs the hook that was there before, so the default output stays.
    pub fn catch_panics(&self) {
        let log = self.0.clone();
        let previous = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
            let payload = info.payload();
            let message = payload
                .downcast_ref::<&str>()
                .map(|s| s.to_string())
                .or_else(|| payload.downcast_ref::<String>().cloned())
                .unwrap_or_else(|| "A panic with no message".into());
            let location: Vec<String> = info
                .location()
                .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
                .into_iter()
                .collect();
            // A panic while the log is held on this thread must not wait for it.
            let guard = match log.try_lock() {
                Ok(guard) => Some(guard),
                Err(TryLockError::Poisoned(poisoned)) => Some(poisoned.into_inner()),
                Err(TryLockError::WouldBlock) => None,
            };
            if let Some(mut guard) = guard {
                if let Some(writer) = guard.as_mut() {
                    let _ = writer.append("rust", "panic", "panic", &message, &location);
                }
            }
            previous(info);
        }));
    }
}

// Async, so the write happens off the main thread.
#[tauri::command]
pub async fn log_error(log: State<'_, Log>, report: Report) -> Result<()> {
    let mut guard = log.0.lock().unwrap_or_else(|e| e.into_inner());
    let Some(writer) = guard.as_mut() else {
        return Ok(());
    };
    writer.append(
        "frontend",
        &report.part,
        &report.name,
        &report.message,
        &report.frames,
    )
}

/// One entry as a line of plain text, with at most five frames under it.
pub(crate) fn entry_text(entry: &Value) -> String {
    let field = |name: &str| entry[name].as_str().unwrap_or("");
    // Its fields may not mean here what they say, so only its time is given.
    if let Some(version) = files::newer_format(entry, "v", FORMAT) {
        return format!(
            "{} an entry from a newer Sidelit (log format {version})",
            field("time")
        );
    }
    let mut text = format!(
        "{} {} ({}) {}: {}",
        field("time"),
        field("source"),
        field("part"),
        field("name"),
        field("message")
    );
    for frame in entry["frames"].as_array().into_iter().flatten().take(5) {
        text.push_str("\n    ");
        text.push_str(frame.as_str().unwrap_or(""));
    }
    text
}

/// What Copy Diagnostics takes from Rust: build, system, the integrations' state, saved data from a newer Sidelit that
/// was left alone (which and its version, never a path), and the end of the log.
#[tauri::command]
pub async fn diagnostics(
    app: tauri::AppHandle,
    log: State<'_, Log>,
    recovery: State<'_, crate::recovery::Recovery>,
    baselines: State<'_, crate::baselines::Baselines>,
) -> Result<Value> {
    let mut value = tauri::async_runtime::spawn_blocking(crate::integrations::diagnostics)
        .await
        .map_err(|e| e.to_string())?;
    let notes = {
        let app = app.clone();
        tauri::async_runtime::spawn_blocking(move || crate::review::newer(&app))
            .await
            .map_err(|e| e.to_string())?
    };
    let history = {
        let app = app.clone();
        tauri::async_runtime::spawn_blocking(move || crate::history::newer(&app))
            .await
            .map_err(|e| e.to_string())?
    };
    let mut newer = newer_data(
        notes,
        history,
        recovery.0.lock().unwrap_or_else(|e| e.into_inner()).newer(),
        baselines.newer(),
    );
    if let Some(version) = crate::frame::newer(&app) {
        newer["frame"] = json!(version);
    }
    if !newer.as_object().is_some_and(|o| o.is_empty()) {
        value["newer"] = newer;
    }
    let guard = log.0.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(writer) = guard.as_ref() {
        value["log"] = json!({
            "path": writer.shown_path(),
            "entries": writer.tail(20).iter().map(entry_text).collect::<Vec<_>>(),
        });
    }
    Ok(value)
}

/// Which saved data from a newer Sidelit was left alone: the notes', request history's, and recovery's versions, and how many documents'
/// marks.
fn newer_data(
    notes: Option<u64>,
    history: Option<u64>,
    recovery: Option<u64>,
    marks: usize,
) -> Value {
    let mut out = serde_json::Map::new();
    if let Some(version) = notes {
        out.insert("notes".into(), json!(version));
    }
    if let Some(version) = history {
        out.insert("history".into(), json!(version));
    }
    if let Some(version) = recovery {
        out.insert("recovery".into(), json!(version));
    }
    if marks > 0 {
        out.insert("marks".into(), json!(marks));
    }
    Value::Object(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn writer(dir: &Path) -> Writer {
        Writer::new(dir.join("logs"), Some("/Users/someone".into()))
    }

    #[test]
    fn the_log_never_grows_past_its_bound() {
        let dir = tempfile::tempdir().unwrap();
        let mut log = writer(dir.path());
        log.per_minute = usize::MAX;
        let long = "x".repeat(5000);
        let frames: Vec<String> = (0..50).map(|i| format!("frame {i} {long}")).collect();
        for _ in 0..300 {
            log.append("frontend", "document view", &long, &long, &frames)
                .unwrap();
            let size = fs::metadata(log.path()).unwrap().len();
            assert!(size <= MAX_BYTES, "{size}");
        }
        let names: Vec<_> = fs::read_dir(dir.path().join("logs"))
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        assert_eq!(names.len(), 2, "{names:?}");
        for name in names {
            let size = fs::metadata(dir.path().join("logs").join(name))
                .unwrap()
                .len();
            assert!(size <= MAX_BYTES);
        }
        // Each field was capped before it was written.
        let last = log.tail(1).pop().unwrap();
        assert!(last["message"].as_str().unwrap().chars().count() <= MAX_MESSAGE);
        assert!(last["name"].as_str().unwrap().chars().count() <= MAX_NAME);
        assert_eq!(last["frames"].as_array().unwrap().len(), MAX_FRAMES);
    }

    #[test]
    fn a_burst_is_counted_not_written() {
        let dir = tempfile::tempdir().unwrap();
        let mut log = writer(dir.path());
        for i in 0..500 {
            log.append(
                "frontend",
                "sidebar",
                "TypeError",
                &format!("burst {i}"),
                &[],
            )
            .unwrap();
        }
        assert_eq!(log.tail(1000).len(), PER_MINUTE);
        assert_eq!(log.dropped, 500 - PER_MINUTE as u64);
        // A minute later the next entry is written, after one line saying how many were not.
        log.recent.clear();
        log.append("frontend", "sidebar", "TypeError", "later", &[])
            .unwrap();
        let tail = log.tail(2);
        assert_eq!(tail[0]["name"], "Dropped");
        assert!(tail[0]["message"].as_str().unwrap().starts_with("480 "));
        assert_eq!(tail[1]["message"], "later");
    }

    #[test]
    fn entries_lose_quoted_text_home_directories_and_control_characters() {
        let dir = tempfile::tempdir().unwrap();
        let mut log = writer(dir.path());
        log.append(
            "frontend",
            "document view",
            "SyntaxError",
            "Unexpected token in \"SENTINEL-41 secret\" at 'SENTINEL-41' and `SENTINEL-41`, see /Users/someone/notes/plan.md\nnext line; it's fine",
            &["at render (/Users/someone/app/index.js:1:2)".into()],
        )
        .unwrap();
        let raw = fs::read_to_string(log.path()).unwrap();
        assert!(!raw.contains("SENTINEL"), "{raw}");
        assert!(!raw.contains("/Users/someone"), "{raw}");
        let entry = log.tail(1).pop().unwrap();
        assert_eq!(
            entry["message"],
            "Unexpected token in \"…\" at '…' and `…`, see …"
        );
        assert_eq!(entry["frames"][0], "at render (~/app/index.js:1:2)");
        assert_eq!(entry["source"], "frontend");
        assert_eq!(entry["level"], "error");
        assert_eq!(entry_text(&entry).lines().count(), 2);
    }

    #[test]
    fn a_home_directory_is_replaced_only_where_a_path_continues() {
        let home = Some("/Users/someone");
        assert_eq!(tilde("/Users/someone/a.md", home), "~/a.md");
        assert_eq!(tilde("at /Users/someone", home), "at ~");
        assert_eq!(
            tilde("/Users/someoneelse/a.md", home),
            "/Users/someoneelse/a.md"
        );
        assert_eq!(clean("“quoted” and ‘this’", 100, None), "“…” and ‘…’");
        assert_eq!(
            clean("found \"SENTINEL-41 and more", 100, None),
            "found \"…"
        );
        assert_eq!(
            clean("it's 'x' and o'clock", 100, None),
            "it's '…' and o'clock"
        );
        assert_eq!(cut("abcdef", 4), "abc…");
    }

    #[test]
    fn a_message_loses_every_path() {
        let home = Some("/Users/someone");
        for (message, kept) in [
            (
                "/Users/someone/My Notes/secret plan.md: No such file or directory (os error 2)",
                "…: No such file or directory (os error 2)",
            ),
            (
                "Could not install /opt/tools/pi ext/index.ts: Permission denied",
                "Could not install …: Permission denied",
            ),
            (
                "Could not read notes/plan.md and C:\\work\\plan.md",
                "Could not read …",
            ),
            (
                "Nothing here names a file: it stays",
                "Nothing here names a file: it stays",
            ),
        ] {
            assert_eq!(prose(message, MAX_MESSAGE, home), kept);
        }
        let dir = tempfile::tempdir().unwrap();
        let mut log = writer(dir.path());
        log.append(
            "rust",
            "panic",
            "panic",
            "/Users/someone/work/secret.md: denied",
            &["src/main.rs:1:2".into()],
        )
        .unwrap();
        let text = fs::read_to_string(log.path()).unwrap();
        assert!(!text.contains("secret") && !text.contains("work"), "{text}");
        assert!(text.contains("src/main.rs:1:2"), "{text}");
    }

    #[cfg(unix)]
    #[test]
    fn the_log_writes_only_to_a_regular_file_in_a_real_folder() {
        let dir = tempfile::tempdir().unwrap();
        let logs = dir.path().join("logs");
        fs::create_dir(&logs).unwrap();
        let elsewhere = dir.path().join("elsewhere.txt");
        fs::write(&elsewhere, "kept").unwrap();
        std::os::unix::fs::symlink(&elsewhere, logs.join(NAME)).unwrap();
        let mut log = writer(dir.path());
        assert!(log.append("rust", "panic", "panic", "boom", &[]).is_err());
        assert_eq!(fs::read_to_string(&elsewhere).unwrap(), "kept");
        fs::remove_file(logs.join(NAME)).unwrap();
        let fifo = std::ffi::CString::new(logs.join(NAME).to_str().unwrap()).unwrap();
        assert_eq!(unsafe { libc::mkfifo(fifo.as_ptr(), 0o600) }, 0);
        assert!(log.append("rust", "panic", "panic", "boom", &[]).is_err());
        // A log folder that is a symlink is refused, and its target's permissions are left alone.
        let target = dir.path().join("target");
        fs::create_dir(&target).unwrap();
        std::os::unix::fs::symlink(&target, dir.path().join("linked")).unwrap();
        let mut linked = Writer::new(dir.path().join("linked"), None);
        assert!(linked
            .append("rust", "panic", "panic", "boom", &[])
            .is_err());
        assert_eq!(fs::read_dir(&target).unwrap().count(), 0);
    }

    #[test]
    fn an_oversized_old_log_is_deleted_not_kept() {
        let dir = tempfile::tempdir().unwrap();
        let logs = dir.path().join("logs");
        fs::create_dir(&logs).unwrap();
        fs::write(logs.join(NAME), "x".repeat(MAX_BYTES as usize * 3)).unwrap();
        let mut log = writer(dir.path());
        log.append("rust", "panic", "panic", "boom", &[]).unwrap();
        assert!(!logs.join(PREVIOUS).exists());
        assert!(fs::metadata(log.path()).unwrap().len() < 1024);
    }

    #[test]
    fn a_part_is_letters_and_spaces() {
        let dir = tempfile::tempdir().unwrap();
        let mut log = writer(dir.path());
        log.append("frontend", "the sidebar <script>/x 42", "E", "m", &[])
            .unwrap();
        assert_eq!(log.tail(1)[0]["part"], "the sidebar scriptx");
    }

    #[test]
    fn the_log_is_private() {
        let dir = tempfile::tempdir().unwrap();
        let mut log = writer(dir.path());
        log.append("rust", "panic", "panic", "boom", &[]).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = |p: &Path| fs::metadata(p).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode(&log.path()), 0o600);
            assert_eq!(mode(&dir.path().join("logs")), 0o700);
        }
    }

    #[test]
    fn times_are_utc_dates() {
        assert_eq!(timestamp(UNIX_EPOCH), "1970-01-01T00:00:00Z");
        assert_eq!(
            timestamp(UNIX_EPOCH + Duration::from_secs(1_796_639_400)),
            "2026-12-07T10:30:00Z"
        );
        assert_eq!(
            timestamp(UNIX_EPOCH + Duration::from_secs(951_782_400)),
            "2000-02-29T00:00:00Z"
        );
    }

    #[test]
    fn a_panic_is_written_with_its_location() {
        let dir = tempfile::tempdir().unwrap();
        let log = Log::default();
        log.start(dir.path().join("logs"));
        log.catch_panics();
        let _ = std::panic::catch_unwind(|| panic!("index out of range in `SENTINEL-41`"));
        let _ = std::panic::take_hook();
        let guard = log.0.lock().unwrap();
        // Another test's failure could be written here too, so find this one.
        let entries = guard.as_ref().unwrap().tail(20);
        let entry = entries
            .iter()
            .find(|e| e["message"] == "index out of range in `…`")
            .unwrap();
        assert_eq!(entry["source"], "rust");
        assert!(entry["frames"][0].as_str().unwrap().contains("log.rs:"));
    }

    // Written by 0.12's own `append`, in the commit that added tests/fixtures/compat.
    #[test]
    fn lines_0_12_wrote_are_read_and_new_ones_say_their_format() {
        let dir = tempfile::tempdir().unwrap();
        let log = writer(dir.path());
        fs::create_dir_all(log.dir.clone()).unwrap();
        fs::copy(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../tests/fixtures/compat/0.12/logs/sidelit.log"),
            log.path(),
        )
        .unwrap();
        let mut log = log;
        log.append("rust", "panic", "panic", "later", &[]).unwrap();
        let lines = log.tail(10);
        assert_eq!(lines.len(), 3);
        assert!(lines[0].get("v").is_none());
        assert_eq!(lines[2]["v"], FORMAT);
        assert!(entry_text(&lines[0]).contains("TypeError: x is undefined"));
        assert!(entry_text(&lines[2]).ends_with("panic: later"));
    }

    #[test]
    fn a_line_with_unknown_fields_is_read_and_one_from_a_newer_sidelit_gives_only_its_time() {
        let known = json!({"v":1,"time":"t","source":"rust","part":"p","name":"N","message":"m","frames":[],"later":1});
        assert_eq!(entry_text(&known), "t rust (p) N: m");
        let newer = json!({"v":2,"time":"t","source":"rust","message":"may mean something else"});
        assert_eq!(
            entry_text(&newer),
            "t an entry from a newer Sidelit (log format 2)"
        );
    }

    #[test]
    fn diagnostics_name_what_was_left_alone_and_nothing_else() {
        assert_eq!(newer_data(None, None, None, 0), json!({}));
        assert_eq!(
            newer_data(Some(2), Some(5), Some(3), 4),
            json!({"notes": 2, "history": 5, "recovery": 3, "marks": 4})
        );
    }
}
