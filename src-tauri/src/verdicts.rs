//! Reviews an agent waits for: `sidelit review` hands a Markdown document over and blocks until the person gives one
//! verdict, which returns to it as the command's output (invariant 22). On this Mac the command listens on a private
//! socket of its own and the app connects to it; on another machine the Sidelit host carries it (`reviewRequest`,
//! `reviewVerdict`, `reviewDone`, `reviewWithdrawn`).
//!
//! Rust holds every review in memory only, issues its id, assembles the text the agent receives from the notes the
//! window passes, and enforces every bound. The window names a review only by that id, and never supplies a path, an
//! address, or a command. Nothing here is logged or written to disk.
use serde::{Deserialize, Serialize};
use std::{
    io::{BufRead, BufReader, Read, Write},
    os::unix::net::UnixStream,
    path::Path,
    sync::{mpsc, Arc, Mutex, OnceLock},
    thread,
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, State};

/// Reviews waiting in this window at once, on every machine.
pub const MAX_WAITING: usize = 20;
pub const MAX_NOTES: usize = 100;
pub const MAX_NOTE_CHARS: usize = 2000;
pub const MAX_QUOTE_CHARS: usize = 600;
const WRITE_WAIT: Duration = Duration::from_secs(5);
pub const TOO_LONG: &str =
    "This review is too long to send. Shorten or remove some notes, then send it again.";
pub const NOT_WAITING: &str = "The agent is no longer waiting for this review.";
const CHANGED: &str = "The document changed after it was handed over, so it cannot be approved. Send it back with notes, or ask the agent to hand it over again.";
const NOT_SENT: &str = "The verdict could not be sent. Try again.";
/// The app could not take a review; the command says so with its own fixed words.
pub const NOT_TAKEN: &str = "The review could not be taken.";

/// A note as the window passes it: the passage it was made on, when there is one, and the person's words.
#[derive(Debug, Clone, Deserialize)]
pub struct Note {
    pub quote: Option<String>,
    pub note: String,
}

/// Why a verdict did not arrive.
#[derive(Debug, PartialEq)]
pub enum Undelivered {
    /// The command is gone: killed, timed out, or its connection lost. Nothing can reach it any more.
    Gone,
    /// It may still be waiting; the person can try again.
    Failed,
}

/// Where a review's one answer goes.
pub trait Reply: Send + Sync {
    /// Checks the document on the machine the review came from.
    fn unchanged(&self, document: &str, hash: &str) -> bool {
        crate::files::read_canonical(Path::new(document), crate::files::MAX_BYTES)
            .is_ok_and(|bytes| crate::files::hash(&bytes) == hash)
    }
    /// Sends the verdict and waits until the command has it.
    fn verdict(&self, verdict: &str, text: &str) -> Result<(), Undelivered>;
    /// Tells the command no verdict is coming, and why. Best effort: it may be gone already.
    fn none(&self, why: &'static str);
}

/// Text without control characters, but line feed and tab, so a line carrying it stays within its bound.
fn plain(text: &str) -> String {
    text.chars()
        .filter(|&c| c == '\n' || c == '\t' || !c.is_control())
        .collect::<String>()
        .replace("\r\n", "\n")
}

/// At most `max` characters, the last of them an ellipsis when it was longer.
fn cut(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_string();
    }
    let mut short: String = text.chars().take(max - 1).collect();
    short.truncate(short.trim_end().len());
    short.push('…');
    short
}

/// The review the agent receives. Its first line is exactly `# Review: approved` or `# Review: changes requested`.
/// Refused, never cut, past `MAX_REVIEW_TEXT`.
pub fn assemble(verdict: &str, notes: &[Note]) -> Result<String, String> {
    let first = match verdict {
        "approved" => crate::cli::APPROVED,
        "changes" => crate::cli::CHANGES,
        _ => return Err("That is not a verdict.".into()),
    };
    if notes.len() > MAX_NOTES {
        return Err(format!("A review holds at most {MAX_NOTES} notes."));
    }
    let mut text = format!("{first}\n\n");
    let mut written = 0;
    for note in notes {
        let words = plain(note.note.trim());
        if words.is_empty() {
            continue;
        }
        if words.chars().count() > MAX_NOTE_CHARS {
            return Err(format!("A note holds at most {MAX_NOTE_CHARS} characters."));
        }
        written += 1;
        let quote = note
            .quote
            .as_deref()
            .map(|q| cut(plain(q).trim(), MAX_QUOTE_CHARS))
            .filter(|q| !q.is_empty());
        match quote {
            Some(quote) => {
                text.push_str(&format!("## Note {written}\n\n"));
                for line in quote.lines() {
                    text.push_str(if line.trim().is_empty() { ">" } else { "> " });
                    text.push_str(line.trim_end());
                    text.push('\n');
                }
            }
            None => text.push_str(&format!("## Note {written}, on the whole document\n")),
        }
        text.push('\n');
        text.push_str(&words);
        text.push_str("\n\n");
    }
    if verdict == "changes" && written == 0 {
        return Err("Send back with notes needs at least one note.".into());
    }
    if written == 0 {
        text.push_str("No notes.\n\n");
    }
    text.push_str("Each quoted passage above is from the document you handed over for review; the words under it are the person's.\n");
    if text.len() > crate::cli::MAX_REVIEW_TEXT {
        return Err(TOO_LONG.into());
    }
    debug_assert!(crate::cli::verdict_ok(verdict, &text));
    Ok(text)
}

#[derive(Clone)]
struct Entry {
    id: String,
    /// The document's path, or its remote identity.
    document: String,
    arrival: Arc<OnceLock<String>>,
    machine: Option<String>,
    /// The host's id for it, for a review from another machine.
    key: Option<String>,
    reply: Arc<dyn Reply>,
    sending: bool,
}

#[derive(Default)]
struct Inner {
    next: u64,
    entries: Vec<Entry>,
}

/// Every review waiting in this window, in memory only.
#[derive(Default)]
pub struct Verdicts(Mutex<Inner>);

impl Verdicts {
    /// Takes a new review. One for the same document takes the older one's place, whose command is told so; past
    /// `MAX_WAITING` it is refused.
    pub fn add(
        &self,
        document: &str,
        hash: Option<String>,
        machine: Option<&str>,
        key: Option<&str>,
        reply: Arc<dyn Reply>,
    ) -> Result<(String, Option<String>), &'static str> {
        let replaced = {
            let mut inner = self.0.lock().unwrap();
            let before = inner.entries.iter().position(|e| e.document == document);
            if before.is_none() && inner.entries.len() >= MAX_WAITING {
                return Err("too_many");
            }
            // A verdict on the same document is on its way: it is neither replaced nor shut while it goes, so its
            // command never prints a verdict the window says was not sent. The newer one is not taken.
            if before.is_some_and(|at| inner.entries[at].sending) {
                return Err("refused");
            }
            inner.next += 1;
            let id = format!("r{}", inner.next);
            let replaced = before.map(|at| inner.entries.remove(at));
            inner.entries.push(Entry {
                id: id.clone(),
                document: document.to_string(),
                arrival: Arc::new(hash.map(OnceLock::from).unwrap_or_default()),
                machine: machine.map(str::to_string),
                key: key.map(str::to_string),
                reply,
                sending: false,
            });
            (id, replaced)
        };
        let (id, replaced) = replaced;
        let replaced = replaced.map(|old| {
            old.reply.none("replaced");
            old.id
        });
        Ok((id, replaced))
    }

    pub fn waiting(&self, id: &str) -> bool {
        self.0.lock().unwrap().entries.iter().any(|e| e.id == id)
    }

    /// Take the slot before asking the host. A slow open cannot set a replacement review's hash.
    pub fn remote_arrival(&self, document: &str) -> Option<Arc<OnceLock<String>>> {
        let inner = self.0.lock().unwrap();
        let entry = inner
            .entries
            .iter()
            .find(|e| e.machine.is_some() && e.document == document)?;
        Some(Arc::clone(&entry.arrival))
    }

    /// Removes a review, returning where its answer would have gone.
    pub fn forget(&self, id: &str) -> Option<Arc<dyn Reply>> {
        let mut inner = self.0.lock().unwrap();
        let at = inner.entries.iter().position(|e| e.id == id)?;
        Some(inner.entries.remove(at).reply)
    }

    /// The review a host withdrew, by its own id for it.
    pub fn withdrawn(&self, machine: &str, key: &str) -> Option<String> {
        let mut inner = self.0.lock().unwrap();
        let at = inner
            .entries
            .iter()
            .position(|e| e.machine.as_deref() == Some(machine) && e.key.as_deref() == Some(key))?;
        Some(inner.entries.remove(at).id)
    }

    /// Every review from a machine whose connection was lost.
    pub fn lost(&self, machine: &str) -> Vec<String> {
        let mut inner = self.0.lock().unwrap();
        let (gone, kept): (Vec<Entry>, Vec<Entry>) = std::mem::take(&mut inner.entries)
            .into_iter()
            .partition(|e| e.machine.as_deref() == Some(machine));
        inner.entries = kept;
        gone.into_iter().map(|e| e.id).collect()
    }

    #[cfg(test)]
    pub fn count(&self) -> usize {
        self.0.lock().unwrap().entries.len()
    }

    /// One send at a time per review.
    fn begin(&self, id: &str) -> Result<Entry, String> {
        let mut inner = self.0.lock().unwrap();
        let entry = inner
            .entries
            .iter_mut()
            .find(|e| e.id == id)
            .ok_or(NOT_WAITING)?;
        if entry.sending {
            return Err("This verdict is being sent.".into());
        }
        entry.sending = true;
        Ok(entry.clone())
    }

    fn end(&self, id: &str, keep: bool) {
        let mut inner = self.0.lock().unwrap();
        if keep {
            if let Some(entry) = inner.entries.iter_mut().find(|e| e.id == id) {
                entry.sending = false;
            }
        } else {
            inner.entries.retain(|e| e.id != id);
        }
    }

    /// Sends the person's one verdict. Once it has reached the command the review is over; a failure that may be
    /// retried keeps it, and the person retries by their own click.
    pub fn send(
        &self,
        id: &str,
        verdict: &str,
        notes: &[Note],
        shown_hash: Option<&str>,
    ) -> Result<(), String> {
        let text = assemble(verdict, notes)?;
        let entry = self.begin(id)?;
        if verdict == "approved"
            && !entry.arrival.get().is_some_and(|hash| {
                shown_hash == Some(hash.as_str()) && entry.reply.unchanged(&entry.document, hash)
            })
        {
            self.end(id, true);
            return Err(CHANGED.into());
        }
        match entry.reply.verdict(verdict, &text) {
            Ok(()) => {
                self.end(id, false);
                Ok(())
            }
            Err(Undelivered::Gone) => {
                self.end(id, false);
                Err(NOT_WAITING.into())
            }
            Err(Undelivered::Failed) => {
                self.end(id, true);
                Err(NOT_SENT.into())
            }
        }
    }

    /// Ends a review with no verdict. `why` is the window's: the person dismissed it, closed its document, or quit.
    pub fn dismiss(&self, id: &str, why: &str) -> Result<(), String> {
        let why = match why {
            "dismissed" => "dismissed",
            "closed" => "closed",
            "quit" => "quit",
            _ => return Err("That is not a reason.".into()),
        };
        // One step: a send cannot begin between the check and the removal.
        let reply = {
            let mut inner = self.0.lock().unwrap();
            match inner.entries.iter().position(|e| e.id == id) {
                Some(at) if inner.entries[at].sending => {
                    return Err("This verdict is being sent.".into())
                }
                Some(at) => Some(inner.entries.remove(at).reply),
                None => None,
            }
        };
        if let Some(reply) = reply {
            reply.none(why);
        }
        Ok(())
    }
}

/// Tells the window a review ended without it: `withdrawn` (the agent stopped waiting), `lost` (the connection to its
/// machine), `replaced` (a newer review of the same document), or `answered` (another client of the same host gave
/// the verdict).
pub fn ended(app: &AppHandle, id: &str, why: &str) {
    let _ = app.emit("review-ended", serde_json::json!({"id": id, "why": why}));
}

#[derive(Debug, Serialize)]
pub struct Sent {
    pub verdict: String,
}

#[tauri::command]
pub async fn verdict_send(
    app: AppHandle,
    id: String,
    verdict: String,
    notes: Vec<Note>,
    shown_hash: Option<String>,
) -> Result<Sent, String> {
    if id.len() > 32 {
        return Err(NOT_WAITING.into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Verdicts>()
            .send(&id, &verdict, &notes, shown_hash.as_deref())?;
        Ok(Sent { verdict })
    })
    .await
    .map_err(|_| NOT_SENT.to_string())?
}

#[tauri::command]
pub fn verdict_dismiss(state: State<Verdicts>, id: String, why: String) -> Result<(), String> {
    state.dismiss(&id, &why)
}

// The command's side and the app's side of a review on this Mac.

/// The socket the command listens on, in a folder of its own that only this user can open.
pub const SOCKET_NAME: &str = "review.sock";
pub const FOLDER_PREFIX: &str = "sidelit-review-";

/// The handoff receipt's words for the command when the registry did not take a review: `too_many`, or not taken.
pub fn receipt(code: &str) -> String {
    match code {
        "too_many" => code.to_string(),
        _ => NOT_TAKEN.to_string(),
    }
}

/// Connects to the socket a command on this Mac named. It must be a socket of this user's, directly in a private
/// folder of this user's that the command made in its temporary folder, whatever that is, and the process at the
/// other end must be this user's.
pub fn connect_local(socket: &Path) -> Result<UnixStream, &'static str> {
    let refused = NOT_TAKEN;
    let folder = socket.parent().ok_or(refused)?;
    // Not held to this app's own temporary folder: a command started from a shell may have another TMPDIR than an
    // app started from Finder. The folder's name, its owner and mode, the socket's, and the peer's user are checked.
    let named = socket.is_absolute()
        && socket.as_os_str().len() <= 1024
        && folder
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.starts_with(FOLDER_PREFIX))
        && socket.file_name().and_then(|n| n.to_str()) == Some(SOCKET_NAME);
    if !named
        || !crate::pi_link::private_owned(folder, true)
        || !crate::pi_link::private_owned(socket, false)
    {
        return Err(refused);
    }
    let stream = UnixStream::connect(socket).map_err(|_| refused)?;
    if !crate::pi_link::peer_uid(&stream).is_ok_and(|uid| uid == unsafe { libc::geteuid() }) {
        return Err(refused);
    }
    let _ = stream.set_write_timeout(Some(WRITE_WAIT));
    Ok(stream)
}

/// A review from this Mac's command: the connection the app opened to it.
pub struct Local {
    writer: Mutex<UnixStream>,
    received: Mutex<mpsc::Receiver<()>>,
}

/// Reads the command's side until it goes: `received` after a verdict, or the end, when it was killed or gave up.
pub struct Watch {
    reader: UnixStream,
    received: mpsc::Sender<()>,
}

impl Local {
    pub fn new(stream: UnixStream) -> std::io::Result<(Arc<Local>, Watch)> {
        let reader = stream.try_clone()?;
        let (send, receive) = mpsc::channel();
        Ok((
            Arc::new(Local {
                writer: Mutex::new(stream),
                received: Mutex::new(receive),
            }),
            Watch {
                reader,
                received: send,
            },
        ))
    }

    fn write(&self, value: serde_json::Value) -> bool {
        let mut line = value.to_string();
        line.push('\n');
        let mut writer = self.writer.lock().unwrap();
        writer
            .write_all(line.as_bytes())
            .and_then(|()| writer.flush())
            .is_ok()
    }
}

impl Reply for Local {
    fn verdict(&self, verdict: &str, text: &str) -> Result<(), Undelivered> {
        let received = self.received.lock().unwrap();
        while received.try_recv().is_ok() {}
        if !self.write(serde_json::json!({"v": 1, "verdict": verdict, "text": text})) {
            return Err(Undelivered::Gone);
        }
        // The command reads just one line. Once buffered it cannot be retracted or retried.
        // Its own deadline closes the socket if it gives up before acknowledging that line.
        received.recv().map_err(|_| Undelivered::Gone)
    }

    fn none(&self, why: &'static str) {
        self.write(serde_json::json!({"v": 1, "none": why}));
        let _ = self
            .writer
            .lock()
            .unwrap()
            .shutdown(std::net::Shutdown::Both);
    }
}

impl Watch {
    /// Runs on a thread of its own; `gone` runs once, when the command's side ends.
    pub fn start(self, gone: impl FnOnce() + Send + 'static) {
        thread::spawn(move || {
            let mut lines = BufReader::new(self.reader.take(64 * 1024));
            let mut line = String::new();
            while matches!(lines.read_line(&mut line), Ok(n) if n > 0) {
                if serde_json::from_str::<serde_json::Value>(line.trim())
                    .is_ok_and(|v| v.get("received") == Some(&serde_json::json!(true)))
                {
                    let _ = self.received.send(());
                }
                line.clear();
            }
            drop(self.received);
            gone();
        });
    }
}

/// Takes a review this Mac's command handed over: connects to its socket, holds it, and queues the document for the
/// window as a handoff does, with the review's id. The caller acknowledges the handoff only after this succeeds.
pub fn arrive_local(
    app: &AppHandle,
    review: crate::cli::Review,
    socket: &Path,
    forward: bool,
) -> Result<(), String> {
    // The command's preflight precedes the handoff. Bind the review to what arrives here.
    let hash = crate::files::snapshot(&review.path)
        .map_err(|_| NOT_TAKEN)?
        .hash;
    let stream = connect_local(socket)?;
    let (reply, watch) = Local::new(stream).map_err(|_| NOT_TAKEN)?;
    let document = review.path.to_string_lossy().into_owned();
    let verdicts = app.state::<Verdicts>();
    let (id, replaced) = verdicts
        .add(&document, Some(hash), None, None, reply.clone())
        .map_err(|code| {
            reply.none(code);
            receipt(code)
        })?;
    if let Some(old) = replaced {
        ended(app, &old, "replaced");
    }
    let handle = app.clone();
    let watched = id.clone();
    watch.start(move || {
        if handle.state::<Verdicts>().forget(&watched).is_some() {
            ended(&handle, &watched, "withdrawn");
        }
    });
    crate::service::enqueue_then(
        app,
        crate::cli::Request {
            path: review.path,
            directory: false,
            chosen: false,
            source: false,
            stops: Vec::new(),
            append: false,
            anchor: None,
            machine: None,
            review: Some(crate::cli::Waiting {
                id,
                from: review.from,
            }),
        },
        forward,
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fake {
        sent: Mutex<Vec<String>>,
        none: Mutex<Vec<&'static str>>,
        answer: Mutex<Vec<Result<(), Undelivered>>>,
    }

    impl Fake {
        fn new(answers: Vec<Result<(), Undelivered>>) -> Arc<Fake> {
            Arc::new(Fake {
                sent: Mutex::default(),
                none: Mutex::default(),
                answer: Mutex::new(answers),
            })
        }
    }

    impl Reply for Fake {
        fn verdict(&self, _verdict: &str, text: &str) -> Result<(), Undelivered> {
            self.sent.lock().unwrap().push(text.to_string());
            self.answer.lock().unwrap().remove(0)
        }
        fn none(&self, why: &'static str) {
            self.none.lock().unwrap().push(why);
        }
    }

    fn note(quote: Option<&str>, note: &str) -> Note {
        Note {
            quote: quote.map(str::to_string),
            note: note.to_string(),
        }
    }

    #[test]
    fn the_review_is_assembled_with_its_quotes_and_bounded() {
        let text = assemble(
            "changes",
            &[
                note(Some("Step 2\n\nruns twice"), "Run it once."),
                note(None, "Add tests."),
            ],
        )
        .unwrap();
        assert_eq!(
            text,
            "# Review: changes requested\n\n## Note 1\n\n> Step 2\n>\n> runs twice\n\nRun it once.\n\n## Note 2, on the whole document\n\nAdd tests.\n\nEach quoted passage above is from the document you handed over for review; the words under it are the person's.\n"
        );
        assert!(assemble("approved", &[])
            .unwrap()
            .starts_with("# Review: approved\n\nNo notes.\n"));
        assert!(assemble("changes", &[]).is_err());
        assert!(assemble("changes", &[note(Some("x"), "  ")]).is_err());
        assert!(assemble("yes", &[]).is_err());
        // A long passage is cut at a character boundary, with an ellipsis.
        let long = assemble("changes", &[note(Some(&"é".repeat(700)), "n")]).unwrap();
        assert!(long.contains(&format!("> {}…\n", "é".repeat(599))));
        // Control characters never reach the line; a note past its bound and a review past its own are refused.
        let clean = assemble("changes", &[note(Some("a\u{1b}[2Jb"), "c\u{7}d\r\ne")]).unwrap();
        assert!(clean.contains("> a[2Jb\n") && clean.contains("cd\ne\n"));
        assert!(assemble("changes", &[note(None, &"x".repeat(2001))]).is_err());
        assert!(assemble("changes", &vec![note(None, "x"); 101]).is_err());
        let many: Vec<Note> = (0..40)
            .map(|_| note(Some(&"q".repeat(600)), &"n".repeat(2000)))
            .collect();
        assert_eq!(assemble("changes", &many).unwrap_err(), TOO_LONG);
    }

    #[test]
    fn approval_refuses_a_disk_change_and_keeps_waiting_for_notes() {
        let dir = tempfile::tempdir().unwrap();
        let path = crate::files::canonical(dir.path()).unwrap().join("plan.md");
        std::fs::write(&path, "# Plan\n").unwrap();
        let verdicts = Verdicts::default();
        let reply = Fake::new(vec![Ok(())]);
        let hash = crate::files::snapshot(&path).unwrap().hash;
        let (id, _) = verdicts
            .add(
                path.to_str().unwrap(),
                Some(hash.clone()),
                None,
                None,
                reply.clone(),
            )
            .unwrap();
        assert_eq!(
            verdicts.send(&id, "approved", &[], None).unwrap_err(),
            CHANGED
        );
        assert_eq!(
            verdicts
                .send(&id, "approved", &[], Some("old tab"))
                .unwrap_err(),
            CHANGED
        );
        std::fs::write(&path, "# Other plan\n").unwrap();
        assert_eq!(
            verdicts
                .send(&id, "approved", &[], Some(&hash))
                .unwrap_err(),
            CHANGED
        );
        assert!(reply.sent.lock().unwrap().is_empty());
        assert_eq!(verdicts.count(), 1);
        verdicts
            .send(&id, "changes", &[note(Some("Plan"), "Please check.")], None)
            .unwrap();
        assert_eq!(verdicts.count(), 0);
        assert_eq!(reply.sent.lock().unwrap().len(), 1);
    }

    #[test]
    fn one_verdict_per_review_a_second_review_replaces_the_first_and_twenty_wait_at_most() {
        let dir = tempfile::tempdir().unwrap();
        let path = crate::files::canonical(dir.path()).unwrap().join("a.md");
        std::fs::write(&path, "plan").unwrap();
        let hash = crate::files::snapshot(&path).unwrap().hash;
        let doc = path.to_str().unwrap();
        let verdicts = Verdicts::default();
        let first = Fake::new(vec![]);
        let (old, none) = verdicts
            .add(doc, Some(hash.clone()), None, None, first.clone())
            .unwrap();
        assert_eq!(none, None);
        let second = Fake::new(vec![Err(Undelivered::Failed), Ok(())]);
        let (id, replaced) = verdicts
            .add(doc, Some(hash.clone()), None, None, second.clone())
            .unwrap();
        assert_eq!(replaced.as_deref(), Some(old.as_str()));
        assert_eq!(*first.none.lock().unwrap(), vec!["replaced"]);
        // A failed send keeps the review for the person's retry; a delivered one ends it.
        assert!(verdicts.send(&id, "approved", &[], Some(&hash)).is_err());
        assert_eq!(verdicts.count(), 1);
        verdicts.send(&id, "approved", &[], Some(&hash)).unwrap();
        assert_eq!(verdicts.count(), 0);
        assert_eq!(
            verdicts
                .send(&id, "approved", &[], Some(&hash))
                .unwrap_err(),
            NOT_WAITING
        );
        assert_eq!(second.sent.lock().unwrap().len(), 2);
        // A command that is gone ends it too.
        let gone = Fake::new(vec![Err(Undelivered::Gone)]);
        let (id, _) = verdicts
            .add(doc, Some(hash.clone()), None, None, gone)
            .unwrap();
        assert_eq!(
            verdicts
                .send(&id, "approved", &[], Some(&hash))
                .unwrap_err(),
            NOT_WAITING
        );
        assert_eq!(verdicts.count(), 0);
        for n in 0..MAX_WAITING {
            verdicts
                .add(&format!("/{n}.md"), None, None, None, Fake::new(vec![]))
                .unwrap();
        }
        assert_eq!(
            verdicts
                .add("/more.md", None, None, None, Fake::new(vec![]))
                .unwrap_err(),
            "too_many"
        );
        // The same document still takes its older review's place when full.
        assert!(verdicts
            .add("/3.md", None, None, None, Fake::new(vec![]))
            .is_ok());
    }

    #[test]
    fn dismissing_a_withdrawn_or_lost_review_tells_only_what_is_still_waiting() {
        let verdicts = Verdicts::default();
        let local = Fake::new(vec![]);
        let (id, _) = verdicts
            .add("/a.md", None, None, None, local.clone())
            .unwrap();
        assert!(verdicts.dismiss(&id, "maybe").is_err());
        verdicts.dismiss(&id, "dismissed").unwrap();
        assert_eq!(*local.none.lock().unwrap(), vec!["dismissed"]);
        verdicts.dismiss(&id, "closed").unwrap();
        assert_eq!(local.none.lock().unwrap().len(), 1);
        let remote = Fake::new(vec![]);
        let (a, _) = verdicts
            .add(
                "remote://arthur/a.md",
                None,
                Some("arthur"),
                Some("h1"),
                remote.clone(),
            )
            .unwrap();
        let (b, _) = verdicts
            .add(
                "remote://arthur/b.md",
                None,
                Some("arthur"),
                Some("h2"),
                remote.clone(),
            )
            .unwrap();
        assert_eq!(verdicts.withdrawn("arthur", "h1"), Some(a));
        assert_eq!(verdicts.withdrawn("zaphod", "h2"), None);
        assert_eq!(verdicts.lost("arthur"), vec![b]);
        assert_eq!(verdicts.count(), 0);
        assert!(remote.none.lock().unwrap().is_empty());
    }

    #[test]
    fn a_review_whose_verdict_is_being_sent_is_neither_replaced_nor_dismissed() {
        let verdicts = Verdicts::default();
        let first = Fake::new(vec![]);
        let (id, _) = verdicts
            .add("/a.md", None, None, None, first.clone())
            .unwrap();
        verdicts.begin(&id).unwrap();
        let second = Fake::new(vec![]);
        assert_eq!(
            verdicts
                .add("/a.md", None, None, None, second.clone())
                .unwrap_err(),
            "refused"
        );
        assert!(verdicts.dismiss(&id, "dismissed").is_err());
        assert!(
            first.none.lock().unwrap().is_empty(),
            "its command still waits for the verdict"
        );
        assert_eq!(verdicts.count(), 1);
        verdicts.end(&id, true);
        assert!(verdicts.add("/a.md", None, None, None, second).is_ok());
        assert_eq!(*first.none.lock().unwrap(), vec!["replaced"]);
    }

    #[test]
    fn a_delayed_receipt_cannot_be_dismissed_or_used_for_another_verdict() {
        let dir = tempfile::tempdir().unwrap();
        let path = crate::files::canonical(dir.path()).unwrap().join("plan.md");
        std::fs::write(&path, "Plan").unwrap();
        let hash = crate::files::snapshot(&path).unwrap().hash;
        let (stream, mut command) = UnixStream::pair().unwrap();
        let (reply, watch) = Local::new(stream).unwrap();
        watch.start(|| {});
        let reviews = Verdicts::default();
        let (id, _) = reviews
            .add(
                path.to_str().unwrap(),
                Some(hash.clone()),
                None,
                None,
                reply,
            )
            .unwrap();
        thread::scope(|scope| {
            let sending = scope.spawn(|| reviews.send(&id, "approved", &[], Some(&hash)));
            let mut line = String::new();
            BufReader::new(&command).read_line(&mut line).unwrap();
            assert_eq!(
                serde_json::from_str::<serde_json::Value>(&line).unwrap()["verdict"],
                "approved"
            );
            // Pause past the old receipt timeout before acknowledging the buffered approval.
            thread::sleep(Duration::from_millis(5200));
            let dismissed = reviews.dismiss(&id, "dismissed");
            let opposite = reviews.send(&id, "changes", &[note(None, "Wait.")], None);
            let receipt = command.write_all(b"{\"v\":1,\"received\":true}\n");
            drop(command);
            assert!(dismissed.is_err());
            assert!(opposite.is_err());
            receipt.unwrap();
            sending.join().unwrap().unwrap();
        });
    }

    #[test]
    fn the_local_socket_is_used_only_in_a_private_folder_of_the_commands() {
        let outside = tempfile::tempdir().unwrap();
        let socket = outside.path().join(SOCKET_NAME);
        let _listener = std::os::unix::net::UnixListener::bind(&socket).unwrap();
        assert!(
            connect_local(&socket).is_err(),
            "not in the temporary folder"
        );
        // A command's TMPDIR need not be the app's: a private folder of the command's under another parent is used.
        // Under a short parent: a socket's path is at most 104 bytes on macOS, where the temporary folder's is long.
        let elsewhere = tempfile::Builder::new()
            .prefix("s")
            .tempdir_in("/tmp")
            .unwrap();
        let folder = tempfile::Builder::new()
            .prefix(FOLDER_PREFIX)
            .tempdir_in(elsewhere.path())
            .unwrap();
        assert_ne!(folder.path().parent(), Some(std::env::temp_dir().as_path()));
        let socket = folder.path().join(SOCKET_NAME);
        let listener = std::os::unix::net::UnixListener::bind(&socket).unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&socket, std::fs::Permissions::from_mode(0o600)).unwrap();
        // A folder others can open is refused, as main.rs never makes one.
        assert!(connect_local(&socket).is_err(), "not a private folder");
        std::fs::set_permissions(folder.path(), std::fs::Permissions::from_mode(0o700)).unwrap();
        let stream = connect_local(&socket).unwrap();
        let (accepted, _) = listener.accept().unwrap();
        let (reply, watch) = Local::new(stream).unwrap();
        let (gone_send, gone) = mpsc::channel();
        watch.start(move || gone_send.send(()).unwrap());
        // The command says it has the verdict.
        let command = thread::spawn(move || {
            let mut reader = BufReader::new(accepted.try_clone().unwrap());
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            (&accepted)
                .write_all(b"{\"v\":1,\"received\":true}\n")
                .unwrap();
            drop(accepted);
            line
        });
        reply.verdict("approved", "# Review: approved\n").unwrap();
        let line: serde_json::Value = serde_json::from_str(&command.join().unwrap()).unwrap();
        assert_eq!(line["verdict"], "approved");
        gone.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(
            reply.verdict("approved", "# Review: approved\n"),
            Err(Undelivered::Gone)
        );
        std::fs::set_permissions(folder.path(), std::fs::Permissions::from_mode(0o755)).unwrap();
        assert!(connect_local(&socket).is_err(), "a folder others can open");
    }
}
