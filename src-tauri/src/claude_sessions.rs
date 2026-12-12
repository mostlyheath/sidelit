//! Requests to Claude Code through its hooks, from the side that sends them (SID-40; the hook's side is
//! `claude_link.rs`). Compiled into both crates by `#[path]`: the app uses it for sessions on its own Mac (`claude.rs`),
//! and the Sidelit host for sessions on its machine, on the app's word (SID-107, `host/src/claude.rs`).
//!
//! The sessions whose waiter named them in the private registry and whose folder holds the document are listed, each
//! named by an id made here. One request goes to a session by that id, the prompt cleaned of control characters and
//! refused past `MAX_PROMPT` or with Claude Code's markers, one at a time to a session that is not in a turn. Receipts
//! come from the turns file the hooks keep (ids and states only), and the answer to an Explain or Review from the
//! waiter that holds it. Nothing here is logged, and nothing is written to disk.
use crate::agent_types::{AgentTarget, Answer, DeliveryAck};
use crate::claude_link::{self as link, Entry};
use serde_json::{json, Value};
use std::{
    collections::{HashSet, VecDeque},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

pub const WORKING: &str = "It started a turn and has not said it ended. It may be working, or asking you something in its terminal, or the turn was stopped with Esc, which Claude Code does not tell its hooks. Send when a turn in it ends, so nothing was sent.";
pub const NOT_WAITING: &str = "Its Sidelit hook is not waiting now. It waits again when a turn in that session ends, so nothing was sent.";
/// No waiter is armed after a turn that ended on an error (`StopFailure`): only the session's next turn arms one. Said
/// only when no waiter from before that turn is still waiting, as one is after a failed turn the person typed.
pub const LAST_FAILED: &str = "Its last turn ended on an error, so its Sidelit hook is not waiting. It waits again after the next turn there ends, so nothing was sent.";
pub const NOT_LISTED: &str = "That Claude Code session is not in Sidelit's last list for this document, so nothing was sent. Refresh the list and choose again.";
pub const CHANGED: &str = "That Claude Code session has changed or ended since the list was made, so nothing was sent. Refresh the list and choose again.";
pub const NOT_HELD: &str =
    "That session's folder does not hold this document, so nothing was sent.";
pub const TOO_LONG: &str =
    "The request is longer than Sidelit sends to Claude Code (48 KiB), so nothing was sent.";
pub const ALREADY: &str = "This request already went to Claude Code, so it was not sent again.";
pub const REFUSED: &str = "Claude Code's Sidelit hook refused the request, so nothing was sent.";
pub const UNSAFE: &str =
    "That session's socket is not a private one of yours, so nothing was sent.";
pub const UNSURE: &str = "Sidelit could not confirm that Claude Code's hook took the request. It may have, so it is not sent again: check the receipt, or look in Claude Code.";
pub const SESSION_ENDED: &str =
    "That Claude Code session has ended, so this request can no longer be followed.";
/// Said only when it is proven (`Claude::took_nothing`).
pub const NOT_TAKEN: &str =
    "Claude Code's Sidelit hook did not take this request, so nothing was sent.";
/// Said of a request that may have been taken when nothing proves it was not: never that it did not reach the session.
pub const CANNOT_TELL: &str = "Sidelit cannot tell whether Claude Code's hook took this request. It is not sent again: look in Claude Code.";
/// Rust keeps no record of a request it sent before the app last started, nor of more than its last 100.
pub const NOT_FROM_HERE: &str =
    "No request with that ID went to that Claude Code session from here.";
/// Said when the session's files cannot be read while following a request: nothing about whether it was sent.
pub const CANNOT_READ: &str = "Sidelit cannot read that Claude Code session's Sidelit files now, so this request can no longer be followed.";
/// Said when a send finds no delivery record of this run's that no send has used: it sends nothing, and takes
/// nothing back.
pub const NOT_CLAIMED: &str =
    "These notes may already have gone to Claude Code, so they are not sent again.";
/// Added when nothing was sent and the saved delivery record could not be removed.
pub const STILL_RECORDED: &str = "Sidelit could not remove the delivery record it had saved, so these notes stay marked as attempted.";
/// A request the hook took, whose record it has since let go: it is never said not to have reached the session.
pub const NO_LONGER_KEPT: &str = "Claude Code's Sidelit hook took this request but no longer keeps its record (it keeps the last 20, for 48 hours), so it can no longer be followed. Look in Claude Code.";
/// A request the hook took, with which no turn started: true too when a signal ended the hook between taking it and
/// handing it over.
pub const UNSTARTED: &str = "Claude Code's hook took this request, and no turn started with it. Look in its terminal; it is not sent again.";
pub const UNSAFE_FILES: &str = "That session's Sidelit files are not private ones of yours that Sidelit can read, so they are left alone and nothing was sent.";
pub const MARKERS: &str = "The request holds text Claude Code reads as its own markers (<system-reminder> or <task-notification>), so nothing was sent. Select another passage, leave out unsaved changes that hold it, or send it to Pi.";
pub const FOLDER_WHY: &str = "Sidelit's folder for requests to Claude Code is not a private folder of yours, so nothing was sent: no Claude Code session can take a request until you remove it and start Claude Code again.";
pub const FOLDER_OTHERS_WHY: &str = "Sidelit's folder for requests to Claude Code belongs to another user, so nothing was sent: no Claude Code session can take a request until its owner or an administrator removes it and you start Claude Code again.";
pub const FOLDER_MISSING_WHY: &str = "Sidelit could not find a private temporary folder for Claude Code requests, so nothing was sent.";
pub const ON_ANOTHER_MACHINE: &str = "A request about a document on another machine goes only to an agent on that machine, so nothing was sent.";
/// Notes go to a session only when its folder holds every document they are about.
pub const NOT_ALL_HELD: &str = "Its folder does not hold every document these notes are about, so nothing was sent. Select notes about documents in that folder, or send them to Pi.";
/// A waiter from before notes could be sent (its entry has no `batches`) is sent none: it would refuse the intent.
pub const NO_NOTES_YET: &str = "Its Sidelit hook is from before Sidelit could send notes to Claude Code, so nothing was sent. A newer one takes its place when a turn in that session ends.";
pub const NOTES_TOO_LONG: &str = "These notes together are longer than Sidelit sends to Claude Code (48 KiB), so nothing was sent. Send fewer notes at once.";
pub const NOTES_MARKERS: &str = "A note holds text Claude Code reads as its own markers (<system-reminder> or <task-notification>), so nothing was sent. Leave that note out, or send the notes to Pi.";
/// Said where a session would be when a note's document is not one Sidelit was given, so no folder can be compared.
pub const NOTES_NOT_OPEN: &str = "Open the documents these notes are about, or their folder, to send them to Claude Code, so nothing was sent.";
pub const INVALID_ID: &str = "Invalid message ID, so nothing was sent.";
pub const BUSY: &str = "Another request is being sent to that session now, so nothing was sent. Try again when it is done.";
pub const NO_SUCH_ANSWER: &str =
    "No Explain or Review with that ID went to that Claude Code session from here.";
pub const UNKNOWN_STATE: &str = "Claude Code's hook said something this Sidelit does not know.";
pub const NO_ANSWER: &str = "Could not get Claude Code's answer from its hook";
pub const OTHER_ANSWER: &str = "Claude Code's hook answered about a different request";
pub const UNREAD_ANSWER: &str = "Claude Code's answer could not be read";

/// Why a request or batch was not sent, or cannot be followed, with what Rust knows of whether it could have reached
/// the session, as a value of its own: decided where the socket is written (before the write nothing was handed over;
/// after it, nothing only when the waiter said it refused, or is proven to have taken nothing). The window and
/// `review::withdraw` go by `nothing_sent`, never by the words, which are the person's.
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Refusal {
    pub why: String,
    pub nothing_sent: bool,
    /// Rust keeps no record of it: sent before Sidelit last started.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub forgotten: bool,
}

impl Refusal {
    pub fn unsent(why: impl Into<String>) -> Refusal {
        Refusal {
            why: why.into(),
            nothing_sent: true,
            forgotten: false,
        }
    }
    pub fn maybe(why: impl Into<String>) -> Refusal {
        Refusal {
            why: why.into(),
            nothing_sent: false,
            forgotten: false,
        }
    }
}

/// Only for refusals made before anything is written to a waiter's socket.
impl From<&str> for Refusal {
    fn from(why: &str) -> Refusal {
        Refusal::unsent(why)
    }
}
impl From<String> for Refusal {
    fn from(why: String) -> Refusal {
        Refusal::unsent(why)
    }
}
impl PartialEq<&str> for Refusal {
    fn eq(&self, other: &&str) -> bool {
        self.why == *other
    }
}

/// What the window and doctor say when a session's hook writes a format this app cannot read.
pub fn format_words(problem: &str) -> &'static str {
    if problem == "older" {
        "The Sidelit hook in this Claude Code session is older than this Sidelit can use, so nothing was sent. Update it with Tools → Set Up Agents…, then start a new Claude Code session."
    } else {
        "The Sidelit hook in this Claude Code session is newer than this Sidelit can use, so nothing was sent. Update Sidelit with Sidelit → Check for Updates…."
    }
}

#[derive(Clone, Debug)]
struct Listed {
    id: String,
    pid: u32,
    session: String,
    folder: PathBuf,
}

#[derive(Clone, Debug)]
pub(crate) struct Sent {
    pub(crate) target: String,
    pub(crate) id: String,
    pub(crate) pid: u32,
    pub(crate) intent: String,
    /// The answer, once taken from the waiter that held it: a waiter holds it only until the session takes its next
    /// request, so it is taken before that one is sent. Memory only.
    pub(crate) answer: Option<Answer>,
    /// The request's revision when `answer` was taken: a later revision asks again, even at final.
    pub(crate) kept_at: Option<String>,
    /// The waiter said it took the request, so a missing record later means only that it was let go.
    pub(crate) taken: bool,
    /// The waiter it was written to, and its socket: only that waiter can prove it took nothing.
    pub(crate) waiter: u32,
    pub(crate) socket: String,
    /// When it was written (seconds, as the turns file counts them), and whether this app is done with that write.
    pub(crate) at: u64,
    pub(crate) finished: bool,
}

pub(crate) fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}
/// A proof that a waiter took nothing is made only this soon after the write: far inside the 48 hours a waiter keeps
/// a request's record.
pub(crate) const PROOF_WITHIN: u64 = 3600;

#[derive(Default)]
pub(crate) struct State {
    /// The last listing for a request; only its ids can be named for one.
    listed: Vec<Listed>,
    /// The last listing for a batch of notes, kept apart so Notes and the composer do not replace each other's.
    notes_listed: Vec<Listed>,
    /// Requests sent, or that may have been, newest last.
    pub(crate) sent: VecDeque<Sent>,
    /// Sessions and request ids a send is working on now.
    busy: HashSet<String>,
}

const MAX_SENT: usize = 100;

#[derive(Clone, Default)]
pub struct Claude(pub(crate) Arc<Mutex<State>>);

/// Holds a session and a request id for one send, and lets both go however the send ends.
struct Held<'a> {
    claude: &'a Claude,
    keys: [String; 2],
}

impl Drop for Held<'_> {
    fn drop(&mut self) {
        let mut state = self.claude.0.lock().unwrap();
        for key in &self.keys {
            state.busy.remove(key);
        }
    }
}

fn target_id(pid: u32, session: &str) -> String {
    format!(
        "claude-{}",
        &crate::files::hash(format!("{pid}\n{session}").as_bytes())[..24]
    )
}

/// What the hooks have seen of a request, for the window: `final` once nothing more can change it, and a revision
/// that moves whenever its record does.
#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Receipt {
    pub id: String,
    pub status: String,
    pub delivery: String,
    pub revision: String,
    #[serde(rename = "final")]
    pub done: bool,
}

/// Moves whenever the request's record changes: its state, another `Stop` of its turn, or the waiter holding its
/// answer.
fn revision(asked: &link::Asked) -> String {
    format!(
        "{}.{}.{}",
        asked.state,
        asked.stops,
        asked.holder.unwrap_or(0)
    )
}

/// Why nothing can be sent to the session now, as its files say: a format this app cannot read, a turn it has not
/// said ended, or no waiter.
fn why(
    dir: &Path,
    entry: &Entry,
    turns: &Result<Option<link::Turns>, link::Unread>,
) -> Result<(), &'static str> {
    if let Some(problem) = entry.problem() {
        return Err(format_words(problem));
    }
    let turns = match turns {
        Err(link::Unread::Newer) => return Err(format_words("newer")),
        Err(link::Unread::Unsafe) => return Err(UNSAFE_FILES),
        Ok(Some(turns)) if turns.turn.as_ref().is_some_and(|t| !t.ended) => return Err(WORKING),
        Ok(turns) => turns,
    };
    if !link::waiting(dir, entry) {
        let failed = turns
            .as_ref()
            .and_then(|t| t.turn.as_ref())
            .is_some_and(|t| t.failed);
        return Err(if failed { LAST_FAILED } else { NOT_WAITING });
    }
    Ok(())
}

impl Claude {
    /// The Claude Code sessions whose folder holds `holds`. The listing replaces the last one. `requests_on` says
    /// whether this app's request entries are on in Claude Code's settings; it is asked at most once.
    pub fn list(
        &self,
        dir: Option<&Path>,
        requests_on: impl FnOnce() -> bool,
        holds: &Path,
    ) -> Vec<AgentTarget> {
        self.listing(dir, requests_on, &[holds.to_path_buf()], false)
    }

    /// The Claude Code sessions whose folder holds any of the documents a batch of notes is about. One that does not
    /// hold every one of them is listed with why, and takes nothing; so is one whose waiter does not take notes.
    pub fn list_for_notes(
        &self,
        dir: Option<&Path>,
        requests_on: impl FnOnce() -> bool,
        holds: &[PathBuf],
    ) -> Vec<AgentTarget> {
        self.listing(dir, requests_on, holds, true)
    }

    /// Said where a session would be, as a notice that is no destination, but only to someone who turned requests on.
    fn notice(&self, requests_on: impl FnOnce() -> bool, why: &'static str) -> Vec<AgentTarget> {
        if !requests_on() {
            return Vec::new();
        }
        vec![AgentTarget {
            id: "claude-folder".into(),
            label: "Claude Code requests".into(),
            project_root: String::new(),
            session_id: None,
            block_id: None,
            process: Some("claude".into()),
            local_pid: None,
            turn_started_at: None,
            busy: false,
            connected: false,
            protocol_problem: None,
            machine: None,
            route: Some("claude"),
            agent: Some("claude"),
            why: Some(why),
            answers: false,
        }]
    }

    /// Notes whose documents cannot be named, so no session's folder can be compared: nothing is listed, and the
    /// person who turned requests on is told why.
    pub fn notes_unnamed(&self, requests_on: impl FnOnce() -> bool) -> Vec<AgentTarget> {
        self.0.lock().unwrap().notes_listed = Vec::new();
        self.notice(requests_on, NOTES_NOT_OPEN)
    }

    fn listing(
        &self,
        dir: Option<&Path>,
        requests_on: impl FnOnce() -> bool,
        holds: &[PathBuf],
        notes: bool,
    ) -> Vec<AgentTarget> {
        let keep = |listed: Vec<Listed>| {
            let mut state = self.0.lock().unwrap();
            if notes {
                state.notes_listed = listed;
            } else {
                state.listed = listed;
            }
        };
        // A folder that cannot be used, or named, is said where a session would be, so the person learns why none
        // is there, but only to someone who turned requests on: anyone else hears nothing of them. It is no
        // destination: not connected, so it neither stands for one nor hides why Pi could not be asked.
        let Some(dir) = dir.filter(|d| !link::unusable(Some(d))) else {
            let why = match dir {
                Some(dir) if link::others(dir) => FOLDER_OTHERS_WHY,
                Some(_) => FOLDER_WHY,
                None => FOLDER_MISSING_WHY,
            };
            keep(Vec::new());
            return self.notice(requests_on, why);
        };
        let mut listed = Vec::new();
        let mut targets = Vec::new();
        let entries = link::entries(dir);
        for entry in &entries {
            let Ok(folder) = std::fs::canonicalize(&entry.folder) else {
                continue;
            };
            let held = holds.iter().filter(|h| h.starts_with(&folder)).count();
            if held == 0 {
                continue;
            }
            let id = target_id(entry.pid, &entry.session_id);
            let turns = link::read_turns(dir, entry.pid);
            let why = if held < holds.len() {
                Some(NOT_ALL_HELD)
            } else if notes && !entry.batches && entry.problem().is_none() {
                Some(NO_NOTES_YET)
            } else {
                why(dir, entry, &turns).err()
            };
            let problem = entry
                .problem()
                .or_else(|| matches!(turns, Err(link::Unread::Newer)).then_some("newer"));
            let turn_started_at = turns
                .ok()
                .flatten()
                .filter(|t| problem.is_none() && t.session_id.as_ref() == Some(&entry.session_id))
                .and_then(|t| t.turn)
                .map(|turn| turn.at)
                .filter(|&at| at > 0 && at <= now());
            // Two sessions in one folder read the same otherwise.
            let twins = entries
                .iter()
                .filter(|other| other.folder == entry.folder)
                .count();
            let label = if twins > 1 {
                format!(
                    "Claude Code · {}",
                    &entry.session_id[..entry.session_id.len().min(8)]
                )
            } else {
                "Claude Code".to_string()
            };
            targets.push(AgentTarget {
                id: id.clone(),
                label,
                project_root: folder.to_string_lossy().into_owned(),
                session_id: None,
                block_id: None,
                process: Some("claude".into()),
                local_pid: Some(entry.pid),
                turn_started_at,
                busy: why == Some(WORKING),
                connected: true,
                protocol_problem: problem,
                machine: None,
                route: Some("claude"),
                agent: Some("claude"),
                why: if problem.is_some() { None } else { why },
                // A batch of notes has no answer of its own.
                answers: !notes,
            });
            listed.push(Listed {
                id,
                pid: entry.pid,
                session: entry.session_id.clone(),
                folder,
            });
        }
        targets.sort_by(|a, b| a.label.cmp(&b.label).then(a.id.cmp(&b.id)));
        keep(listed);
        targets
    }

    fn hold(&self, target: &str, id: &str) -> Result<Held<'_>, &'static str> {
        let keys = [format!("session {target}"), format!("request {id}")];
        let mut state = self.0.lock().unwrap();
        if keys.iter().any(|k| state.busy.contains(k)) {
            return Err(BUSY);
        }
        for key in &keys {
            state.busy.insert(key.clone());
        }
        Ok(Held { claude: self, keys })
    }

    fn mark(&self, id: &str, change: impl FnOnce(&mut Sent)) {
        if let Some(sent) = self.0.lock().unwrap().sent.iter_mut().find(|s| s.id == id) {
            change(sent);
        }
    }

    pub(crate) fn forget(&self, id: &str) {
        self.0.lock().unwrap().sent.retain(|s| s.id != id);
    }

    /// Sends one request, or a batch of notes as one request with the intent `batch`, to the session chosen from the
    /// last listing, checked again now: the same session in the same folder, holding every one of `holds`, in a format
    /// this side reads, not in a turn, and waiting; for notes, with a waiter that takes them. The caller has already
    /// checked `prompt` against the request.
    pub fn deliver(
        &self,
        dir: &Path,
        holds: &[PathBuf],
        target: &str,
        id: &str,
        intent: &str,
        prompt: &str,
    ) -> Result<DeliveryAck, Refusal> {
        // Every refusal up to the socket write is made before anything is handed over (`From` says nothing sent).
        if !link::safe_id(id) {
            return Err(INVALID_ID.into());
        }
        let notes = intent == "batch";
        let (too_long, markers) = if notes {
            (NOTES_TOO_LONG, NOTES_MARKERS)
        } else {
            (TOO_LONG, MARKERS)
        };
        let listed = {
            let state = self.0.lock().unwrap();
            let listed = if notes {
                &state.notes_listed
            } else {
                &state.listed
            };
            listed.iter().find(|l| l.id == target).cloned()
        }
        .ok_or(NOT_LISTED)?;
        let _held = self.hold(target, id)?;
        if self.0.lock().unwrap().sent.iter().any(|s| s.id == id) {
            // An earlier send of it may have reached the session.
            return Err(Refusal::maybe(ALREADY));
        }
        let entry = link::read_entry(dir, listed.pid)
            .filter(|e| e.session_id == listed.session && link::alive(e.pid))
            .ok_or(CHANGED)?;
        if std::fs::canonicalize(&entry.folder).ok().as_deref() != Some(listed.folder.as_path()) {
            return Err(CHANGED.into());
        }
        if holds.is_empty() || !holds.iter().all(|h| h.starts_with(&listed.folder)) {
            return Err(if notes { NOT_ALL_HELD } else { NOT_HELD }.into());
        }
        why(dir, &entry, &link::read_turns(dir, entry.pid))?;
        if notes && !entry.batches {
            return Err(NO_NOTES_YET.into());
        }
        // The waiter that takes this request goes with it, and with any answer it holds: take that first.
        self.keep_held(dir, &entry);
        let text = link::clean(prompt);
        if text.len() > link::MAX_PROMPT || text.trim().is_empty() {
            return Err(too_long.into());
        }
        if link::has_markers(&text) {
            return Err(markers.into());
        }
        // From here the request may reach the session, so it is kept as an attempt.
        {
            let mut state = self.0.lock().unwrap();
            state.sent.push_back(Sent {
                target: target.to_string(),
                id: id.to_string(),
                pid: listed.pid,
                intent: intent.to_string(),
                answer: None,
                kept_at: None,
                taken: false,
                waiter: entry.waiter,
                socket: entry.socket_path.clone(),
                at: now(),
                finished: false,
            });
            while state.sent.len() > MAX_SENT {
                state.sent.pop_front();
            }
        }
        let message =
            json!({"v": link::FORMAT, "op": "send", "id": id, "intent": intent, "prompt": text});
        let reply = link::exchange(dir, &entry, &message, link::MAX_REPLY);
        // This app is done writing it, whatever came back: only from here can a later question prove anything.
        self.mark(id, |sent| sent.finished = true);
        let reply = match reply {
            Ok(reply) => reply,
            // Written, or partly: the waiter may have taken it.
            Err(link::Failed::Unsure) => return Err(Refusal::maybe(UNSURE)),
            // Refused before the write: the socket could not be reached, or is not this user's.
            Err(link::Failed::Unsafe) => {
                self.forget(id);
                return Err(Refusal::unsent(UNSAFE));
            }
            Err(link::Failed::Unreachable) => {
                self.forget(id);
                return Err(Refusal::unsent(NOT_WAITING));
            }
        };
        if reply.get("id").and_then(Value::as_str) != Some(id) {
            return Err(Refusal::maybe(UNSURE));
        }
        let refused = match reply.get("status").and_then(Value::as_str) {
            Some("taken") => {
                self.mark(id, |sent| sent.taken = true);
                return Ok(DeliveryAck {
                    id: id.to_string(),
                    status: "taken".into(),
                    delivery: "hook".into(),
                });
            }
            Some("working") => WORKING,
            Some("duplicate") => ALREADY,
            Some("tooLong") => too_long,
            Some("markers") => markers,
            Some("format") => format_words("older"),
            Some("invalid" | "unrecorded") => REFUSED,
            // A reply this app does not know is no refusal: the waiter may have taken it.
            _ => return Err(Refusal::maybe(UNSURE)),
        };
        // The waiter answered that it refused: it took nothing, except a request it says it took before, whose
        // record it may let go later.
        if refused == ALREADY {
            self.mark(id, |sent| sent.taken = true);
            return Err(Refusal::maybe(ALREADY));
        }
        self.forget(id);
        Err(Refusal::unsent(refused))
    }

    /// Takes from the session's waiter the answer it holds to an Explain or Review sent from here, if any, and keeps it.
    fn keep_held(&self, dir: &Path, entry: &Entry) {
        let Ok(Some(turns)) = link::read_turns(dir, entry.pid) else {
            return;
        };
        // The latest the waiter holds, even for an answer taken before: a later `Stop` of the same turn replaces it.
        let held: Vec<(String, String)> = turns
            .requests
            .iter()
            .filter(|a| a.state == "ended" && a.holder == Some(entry.waiter))
            .map(|a| (a.id.clone(), revision(a)))
            .collect();
        for (id, at) in held {
            let wanted = {
                let state = self.0.lock().unwrap();
                state.sent.iter().any(|s| {
                    s.id == id
                        && s.pid == entry.pid
                        && matches!(s.intent.as_str(), "explain" | "review")
                })
            };
            if !wanted {
                continue;
            }
            if let Ok(answer) = Self::ask_waiter(dir, entry, &id) {
                if answer.state == "answered" {
                    self.keep(&id, entry.pid, answer, at);
                }
            }
        }
    }

    fn keep(&self, id: &str, pid: u32, answer: Answer, at: String) {
        let mut state = self.0.lock().unwrap();
        if let Some(sent) = state.sent.iter_mut().find(|s| s.id == id && s.pid == pid) {
            sent.answer = Some(answer);
            sent.kept_at = Some(at);
        }
    }

    fn sent(&self, target: &str, id: &str) -> Option<Sent> {
        self.0
            .lock()
            .unwrap()
            .sent
            .iter()
            .find(|s| s.target == target && s.id == id)
            .cloned()
    }

    fn asked(dir: &Path, sent: &Sent) -> Result<link::Asked, Refusal> {
        // Why it cannot be read says nothing of whether the request was sent, so no send's sentence is used.
        let turns = link::read_turns(dir, sent.pid).map_err(|_| Refusal::maybe(CANNOT_READ))?;
        let asked = turns.and_then(|t| t.requests.into_iter().find(|a| a.id == sent.id));
        match asked {
            Some(asked) => Ok(asked),
            None if !link::alive(sent.pid) => Err(Refusal::maybe(SESSION_ENDED)),
            None if sent.taken => Err(Refusal::maybe(NO_LONGER_KEPT)),
            // Only Notes can withdraw a saved attempt on this proof. A single request stays recorded.
            None if sent.intent == "batch" && Self::took_nothing(dir, sent) => {
                Err(Refusal::unsent(NOT_TAKEN))
            }
            None => Err(Refusal::maybe(CANNOT_TELL)),
        }
    }

    /// Whether the waiter a request was written to is proven to have taken nothing. All of:
    /// - this app is done with the write (`finished`), so nothing of it can still be on its way to the socket;
    /// - the entry still names that waiter and socket, and it answers a question now. A waiter handles one connection
    ///   at a time, accepted in the order they connected (`claude_link::Waiter::serve`; a Unix socket's queue is first
    ///   in, first out on Linux and macOS), so the request cannot still be waiting behind the question, whoever
    ///   holds that process id and socket by now;
    /// - the turns file, read after that answer, has no record of the request, and cannot have let one go: a waiter
    ///   records a request before it replies or hands it over, keeps a record 48 hours, and drops the oldest only past
    ///   `MAX_REQUESTS`, so within the hour, with fewer than that many records, a taken request is still there.
    ///
    /// Anything else proves nothing.
    fn took_nothing(dir: &Path, sent: &Sent) -> bool {
        let recent = now()
            .checked_sub(sent.at)
            .is_some_and(|age| age < PROOF_WITHIN);
        if !sent.finished || !recent {
            return false;
        }
        let Some(entry) = link::read_entry(dir, sent.pid) else {
            return false;
        };
        if entry.waiter != sent.waiter || entry.socket_path != sent.socket {
            return false;
        }
        let ping = json!({"v": link::FORMAT, "op": "ping"});
        let ready = link::exchange(dir, &entry, &ping, link::MAX_REPLY)
            .is_ok_and(|reply| reply.get("status").and_then(Value::as_str) == Some("ready"));
        ready
            && link::read_entry(dir, sent.pid).is_some_and(|e| e.waiter == sent.waiter)
            && matches!(link::read_turns(dir, sent.pid), Ok(turns) if turns.as_ref().is_none_or(|t| {
                t.requests.len() < link::MAX_REQUESTS && !t.requests.iter().any(|a| a.id == sent.id)
            }))
    }

    /// What the hooks have seen since the request was sent: `taken` (handed to Claude Code), `started` (a turn
    /// started with it), or `settled` (that turn ended, or another started, or the session ended). None of these says
    /// the request succeeded. A settled request can still change (another `Stop` hook blocked its turn's end, or its
    /// `Stop` is recorded late) until it is `final`: a later turn of the session ended, or the session did.
    pub fn status(&self, dir: &Path, target: &str, id: &str) -> Result<Receipt, String> {
        self.receipt(dir, target, id).map_err(|r| r.why)
    }

    /// `status`, with whether the request is proven not to have been taken, or is one Rust keeps no record of.
    pub fn receipt(&self, dir: &Path, target: &str, id: &str) -> Result<Receipt, Refusal> {
        let sent = self.sent(target, id).ok_or(Refusal {
            why: NOT_FROM_HERE.into(),
            nothing_sent: false,
            forgotten: true,
        })?;
        let asked = Self::asked(dir, &sent)?;
        let alive = link::alive(sent.pid);
        let done = asked.done || !alive;
        let status = match asked.state.as_str() {
            "taken" => "taken",
            "started" | "joined" => "started",
            // Handed over for certain, so it is never said not to have been sent; a turn may still take it in until
            // a later one ends.
            "unstarted" if done => return Err(Refusal::maybe(UNSTARTED)),
            "unstarted" => "taken",
            _ => "settled",
        };
        if status != "settled" && !alive {
            return Err(Refusal::maybe(SESSION_ENDED));
        }
        Ok(Receipt {
            id: id.to_string(),
            status: status.into(),
            delivery: "hook".into(),
            revision: revision(&asked),
            done: status == "settled" && done,
        })
    }

    /// Claude Code's answer to an Explain or Review sent from here to that session: its last message when the turn
    /// the request started ended, from the waiter that holds it; or what became of the turn instead.
    pub fn answer(&self, dir: &Path, target: &str, id: &str) -> Result<Answer, String> {
        let sent = self
            .sent(target, id)
            .filter(|s| matches!(s.intent.as_str(), "explain" | "review"))
            .ok_or(NO_SUCH_ANSWER)?;
        // A second Stop and a later turn's end can both arrive between polls.
        let asked = match Self::asked(dir, &sent) {
            Ok(asked) => asked,
            Err(why) => return sent.answer.clone().ok_or(why.why),
        };
        let at = revision(&asked);
        if let Some(answer) = sent.answer.clone() {
            if sent.kept_at.as_deref() == Some(at.as_str()) {
                return Ok(answer);
            }
        }
        let holder = match asked.state.as_str() {
            "taken" | "started" => return Ok(Answer::state("waiting")),
            "joined" | "joinedEnded" | "joinedFailed" | "joinedInterrupted" => {
                return Ok(Answer::state("joined"))
            }
            "unstarted" => return Err(UNSTARTED.into()),
            "empty" => return Ok(Answer::state("none")),
            "failed" => return Ok(Answer::state("failed")),
            "interrupted" => return Ok(Answer::state("interrupted")),
            "ended" => asked.holder,
            _ => return Err(UNKNOWN_STATE.into()),
        };
        let Some(entry) = link::read_entry(dir, sent.pid).filter(|e| Some(e.waiter) == holder)
        else {
            return Ok(sent.answer.unwrap_or(Answer::state("gone")));
        };
        let answer = Self::ask_waiter(dir, &entry, id)?;
        if answer.state == "answered" {
            self.keep(id, sent.pid, answer.clone(), at);
            return Ok(answer);
        }
        Ok(sent.answer.unwrap_or(answer))
    }

    /// Asks the waiter for the answer it holds to `id`.
    fn ask_waiter(dir: &Path, entry: &Entry, id: &str) -> Result<Answer, String> {
        let message = json!({"v": link::FORMAT, "op": "answer", "id": id});
        let reply = match link::exchange(dir, entry, &message, link::MAX_ANSWER_LINE) {
            Ok(reply) => reply,
            Err(link::Failed::Unreachable) => return Ok(Answer::state("gone")),
            Err(_) => return Err(NO_ANSWER.into()),
        };
        if reply.get("id").and_then(Value::as_str) != Some(id) {
            return Err(OTHER_ANSWER.into());
        }
        match reply.get("status").and_then(Value::as_str) {
            Some("answered") => {
                let text = reply
                    .get("text")
                    .and_then(Value::as_str)
                    .ok_or(UNREAD_ANSWER)?;
                let (text, cut) = link::bounded(text);
                Ok(Answer {
                    state: "answered",
                    text: Some(text),
                    cut: cut || reply.get("cut") == Some(&Value::Bool(true)),
                    stopped: false,
                })
            }
            Some("notHeld") => Ok(Answer::state("gone")),
            _ => Err(UNREAD_ANSWER.into()),
        }
    }
}
