//! The app's side of requests to Claude Code through its hooks (SID-40; the hook's side is `claude_link.rs`). A
//! document on this Mac only: a request about a document on another machine never goes to a session here.
//!
//! Rust lists the sessions whose waiter named them in the private registry and whose folder holds the document, and
//! names each by an id of its own. The window passes only that id, the request, and the prompt it built from it
//! (`src/prompt.ts`); Rust checks the prompt says exactly that request, with Explain's and Review's no-edit words,
//! cleans it of control characters, refuses it past `MAX_PROMPT`, and sends it to the session's waiter, one request at
//! a time to a session that is not in a turn. Receipts come from the turns file the hooks keep (ids and states only),
//! and the answer to an Explain or Review from the waiter that holds it. Nothing here is logged.
use crate::agents::{self, AgentTarget, Answer, DeliveryAck, FeedbackMessage};
use crate::claude_link::{self as link, Entry, NOTHING_SENT};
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
pub const NO_RECORD: &str =
    "Claude Code's Sidelit hook has no record of this request, so it did not reach the session.";
/// A request the hook took, whose record it has since let go: it is never said not to have reached the session.
pub const NO_LONGER_KEPT: &str = "Claude Code's Sidelit hook took this request but no longer keeps its record (it keeps the last 20, for 48 hours), so it can no longer be followed. Look in Claude Code.";
/// A request the hook handed to Claude Code, which started no turn with it before another began or the session ended.
pub const UNSTARTED: &str = "Claude Code's Sidelit hook handed this request over, but Claude Code did not start a turn with it before another turn began or the session ended. Look in its terminal; it is not sent again.";
pub const UNSAFE_FILES: &str = "That session's Sidelit files are not private ones of yours that Sidelit can read, so they are left alone and nothing was sent.";
pub const MARKERS: &str = "The request holds text Claude Code reads as its own markers (<system-reminder> or <task-notification>), so nothing was sent. Select another passage, leave out unsaved changes that hold it, or send it to Pi.";
pub const FOLDER_WHY: &str = "Sidelit's folder for requests to Claude Code is not a private folder of yours, so nothing was sent: no Claude Code session can take a request until you remove it and start Claude Code again.";
pub const FOLDER_MISSING_WHY: &str = "Sidelit could not find a private temporary folder for Claude Code requests, so nothing was sent.";
pub const ON_ANOTHER_MACHINE: &str = "A request about a document on another machine goes only to an agent on that machine, so nothing was sent.";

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
struct Sent {
    target: String,
    id: String,
    pid: u32,
    intent: String,
    /// The answer, once taken from the waiter that held it: a waiter holds it only until the session takes its next
    /// request, so it is taken before that one is sent. Memory only.
    answer: Option<Answer>,
    /// The request's revision when `answer` was taken: until the request is final, a later one asks again.
    kept_at: Option<String>,
    /// The waiter said it took the request, so a missing record later means only that it was let go.
    taken: bool,
}

#[derive(Default)]
struct State {
    /// The last listing; only its ids can be named.
    listed: Vec<Listed>,
    /// Requests sent, or that may have been, newest last.
    sent: VecDeque<Sent>,
    /// Sessions and request ids a send is working on now.
    busy: HashSet<String>,
}

const MAX_SENT: usize = 100;

#[derive(Clone, Default)]
pub struct Claude(Arc<Mutex<State>>);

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
fn why(dir: &Path, entry: &Entry) -> Result<(), &'static str> {
    if let Some(problem) = entry.problem() {
        return Err(format_words(problem));
    }
    let turns = match link::read_turns(dir, entry.pid) {
        Err(link::Unread::Newer) => return Err(format_words("newer")),
        Err(link::Unread::Unsafe) => return Err(UNSAFE_FILES),
        Ok(Some(turns)) if turns.turn.as_ref().is_some_and(|t| !t.ended) => return Err(WORKING),
        Ok(turns) => turns,
    };
    if !link::waiting(dir, entry) {
        let failed = turns.and_then(|t| t.turn).is_some_and(|t| t.failed);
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
        // A folder that cannot be used, or named, is said where a session would be, so the person learns why none
        // is there, but only to someone who turned requests on: anyone else hears nothing of them. It is no
        // destination: not connected, so it neither stands for one nor hides why Pi could not be asked.
        let Some(dir) = dir.filter(|d| !link::unusable(Some(d))) else {
            let why = if dir.is_some() {
                FOLDER_WHY
            } else {
                FOLDER_MISSING_WHY
            };
            self.0.lock().unwrap().listed = Vec::new();
            if !requests_on() {
                return Vec::new();
            }
            return vec![AgentTarget {
                id: "claude-folder".into(),
                label: "Claude Code requests".into(),
                project_root: String::new(),
                session_id: None,
                block_id: None,
                process: Some("claude".into()),
                busy: false,
                connected: false,
                protocol_problem: None,
                machine: None,
                route: Some("claude"),
                agent: Some("claude"),
                why: Some(why),
                answers: false,
            }];
        };
        let mut listed = Vec::new();
        let mut targets = Vec::new();
        let entries = link::entries(dir);
        for entry in &entries {
            let Ok(folder) = std::fs::canonicalize(&entry.folder) else {
                continue;
            };
            if !holds.starts_with(&folder) {
                continue;
            }
            let id = target_id(entry.pid, &entry.session_id);
            let why = why(dir, entry).err();
            let problem = entry.problem().or_else(|| {
                (link::read_turns(dir, entry.pid) == Err(link::Unread::Newer)).then_some("newer")
            });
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
                busy: why == Some(WORKING),
                connected: true,
                protocol_problem: problem,
                machine: None,
                route: Some("claude"),
                agent: Some("claude"),
                why: if problem.is_some() { None } else { why },
                answers: true,
            });
            listed.push(Listed {
                id,
                pid: entry.pid,
                session: entry.session_id.clone(),
                folder,
            });
        }
        targets.sort_by(|a, b| a.label.cmp(&b.label).then(a.id.cmp(&b.id)));
        self.0.lock().unwrap().listed = listed;
        targets
    }

    fn hold(&self, target: &str, id: &str) -> Result<Held<'_>, String> {
        let keys = [format!("session {target}"), format!("request {id}")];
        let mut state = self.0.lock().unwrap();
        if keys.iter().any(|k| state.busy.contains(k)) {
            return Err(format!(
                "Another request is being sent to that session now, {NOTHING_SENT}. Try again when it is done."
            ));
        }
        for key in &keys {
            state.busy.insert(key.clone());
        }
        Ok(Held { claude: self, keys })
    }

    fn forget(&self, id: &str) {
        self.0.lock().unwrap().sent.retain(|s| s.id != id);
    }

    /// Sends one request to the session the window chose from the last listing, checked again now: the same
    /// session in the same folder, holding the document, in a format this app reads, not in a turn, and waiting.
    /// `prompt` must already be checked against the request (`panes::checked`).
    pub fn send(
        &self,
        dir: &Path,
        holds: &Path,
        target: &str,
        message: &FeedbackMessage,
        prompt: &str,
    ) -> Result<DeliveryAck, String> {
        let id = message.id.as_str();
        if !agents::safe_id(id) {
            return Err(format!("Invalid message ID, {NOTHING_SENT}."));
        }
        let intent = message.intent.clone().unwrap_or_else(|| "edit".into());
        let listed = {
            let state = self.0.lock().unwrap();
            state.listed.iter().find(|l| l.id == target).cloned()
        }
        .ok_or(NOT_LISTED)?;
        let _held = self.hold(target, id)?;
        if self.0.lock().unwrap().sent.iter().any(|s| s.id == id) {
            return Err(ALREADY.into());
        }
        let entry = link::read_entry(dir, listed.pid)
            .filter(|e| e.session_id == listed.session && link::alive(e.pid))
            .ok_or(CHANGED)?;
        if std::fs::canonicalize(&entry.folder).ok().as_deref() != Some(listed.folder.as_path()) {
            return Err(CHANGED.into());
        }
        if !holds.starts_with(&listed.folder) {
            return Err(NOT_HELD.into());
        }
        why(dir, &entry)?;
        // The waiter that takes this request goes with it, and with any answer it holds: take that first.
        self.keep_held(dir, &entry);
        let text = link::clean(prompt);
        if text.len() > link::MAX_PROMPT || text.trim().is_empty() {
            return Err(TOO_LONG.into());
        }
        if link::has_markers(&text) {
            return Err(MARKERS.into());
        }
        // From here the request may reach the session, so it is kept as an attempt.
        {
            let mut state = self.0.lock().unwrap();
            state.sent.push_back(Sent {
                target: target.to_string(),
                id: id.to_string(),
                pid: listed.pid,
                intent: intent.clone(),
                answer: None,
                kept_at: None,
                taken: false,
            });
            while state.sent.len() > MAX_SENT {
                state.sent.pop_front();
            }
        }
        let message =
            json!({"v": link::FORMAT, "op": "send", "id": id, "intent": intent, "prompt": text});
        let reply = match link::exchange(dir, &entry, &message, link::MAX_REPLY) {
            Ok(reply) => reply,
            Err(link::Failed::Unsure) => return Err(UNSURE.into()),
            Err(link::Failed::Unsafe) => {
                self.forget(id);
                return Err(UNSAFE.into());
            }
            Err(link::Failed::Unreachable) => {
                self.forget(id);
                return Err(NOT_WAITING.into());
            }
        };
        if reply.get("id").and_then(Value::as_str) != Some(id) {
            return Err(UNSURE.into());
        }
        let refused = match reply.get("status").and_then(Value::as_str) {
            Some("taken") => {
                if let Some(sent) = self.0.lock().unwrap().sent.iter_mut().find(|s| s.id == id) {
                    sent.taken = true;
                }
                return Ok(DeliveryAck {
                    id: id.to_string(),
                    status: "taken".into(),
                    delivery: "hook".into(),
                });
            }
            Some("working") => WORKING,
            Some("duplicate") => ALREADY,
            Some("tooLong") => TOO_LONG,
            Some("markers") => MARKERS,
            Some("format") => format_words("older"),
            _ => REFUSED,
        };
        if refused != ALREADY {
            self.forget(id);
        }
        Err(refused.into())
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

    fn asked(dir: &Path, sent: &Sent) -> Result<link::Asked, String> {
        let turns = link::read_turns(dir, sent.pid).map_err(|why| match why {
            link::Unread::Newer => format_words("newer").to_string(),
            link::Unread::Unsafe => UNSAFE_FILES.to_string(),
        })?;
        let asked = turns.and_then(|t| t.requests.into_iter().find(|a| a.id == sent.id));
        match asked {
            Some(asked) => Ok(asked),
            None if !link::alive(sent.pid) => Err(SESSION_ENDED.into()),
            None if sent.taken => Err(NO_LONGER_KEPT.into()),
            None => Err(NO_RECORD.into()),
        }
    }

    /// What the hooks have seen since the request was sent: `taken` (handed to Claude Code), `started` (a turn
    /// started with it), or `settled` (that turn ended, or another started, or the session ended). None of these says
    /// the request succeeded. A settled request can still change (another `Stop` hook blocked its turn's end, or its
    /// `Stop` is recorded late) until it is `final`: a later turn of the session ended, or the session did.
    pub fn status(&self, dir: &Path, target: &str, id: &str) -> Result<Receipt, String> {
        let sent = self
            .sent(target, id)
            .ok_or("No request with that ID went to that Claude Code session from here.")?;
        let asked = Self::asked(dir, &sent)?;
        let alive = link::alive(sent.pid);
        let done = asked.done || !alive;
        let status = match asked.state.as_str() {
            "taken" => "taken",
            "started" | "joined" => "started",
            // Handed over for certain, so it is never said not to have been sent; a turn may still take it in until
            // a later one ends.
            "unstarted" if done => return Err(UNSTARTED.into()),
            "unstarted" => "taken",
            _ => "settled",
        };
        if status != "settled" && !alive {
            return Err(SESSION_ENDED.into());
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
            .ok_or(
                "No Explain or Review with that ID went to that Claude Code session from here.",
            )?;
        // An answer taken is the answer only while the request's record has not moved since, or once it is final.
        let asked = match Self::asked(dir, &sent) {
            Ok(asked) => asked,
            Err(why) => return sent.answer.clone().ok_or(why),
        };
        let at = revision(&asked);
        if let Some(answer) = sent.answer.clone() {
            if asked.done || sent.kept_at.as_deref() == Some(at.as_str()) {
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
            _ => {
                return Err("Claude Code's hook said something this Sidelit does not know.".into())
            }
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
            Err(_) => return Err("Could not get Claude Code's answer from its hook".into()),
        };
        if reply.get("id").and_then(Value::as_str) != Some(id) {
            return Err("Claude Code's hook answered about a different request".into());
        }
        match reply.get("status").and_then(Value::as_str) {
            Some("answered") => {
                let text = reply
                    .get("text")
                    .and_then(Value::as_str)
                    .ok_or("Claude Code's answer could not be read")?;
                let (text, cut) = link::bounded(text);
                Ok(Answer {
                    state: "answered",
                    text: Some(text),
                    cut: cut || reply.get("cut") == Some(&Value::Bool(true)),
                    stopped: false,
                })
            }
            Some("notHeld") => Ok(Answer::state("gone")),
            _ => Err("Claude Code's answer could not be read".into()),
        }
    }
}

/// The path a session's folder must hold: the open document on this Mac, or for a live page its project folder.
fn holds(
    service: &crate::service::Service,
    path: Option<&str>,
    project_root: Option<&str>,
) -> Result<PathBuf, String> {
    let remote = |p: Option<&str>| p.is_some_and(|p| p.starts_with(crate::remote::PREFIX));
    if remote(path) || remote(project_root) {
        return Err(ON_ANOTHER_MACHINE.into());
    }
    match path {
        Some(path) => service.document(Path::new(path)),
        None => service.allowed(Path::new(
            project_root.ok_or("A request about a page needs its project folder open.")?,
        )),
    }
}

/// A refusal made before anything could reach the session, ending as every such refusal does.
fn unsent(why: String) -> String {
    if why.contains(NOTHING_SENT) {
        why
    } else {
        format!("{}, {NOTHING_SENT}.", why.trim_end_matches('.'))
    }
}

/// The Claude Code sessions on this Mac whose folder holds the document.
#[tauri::command]
pub async fn claude_targets(
    claude: tauri::State<'_, Claude>,
    service: tauri::State<'_, crate::service::Service>,
    path: Option<String>,
    project_root: Option<String>,
) -> Result<Vec<AgentTarget>, String> {
    let holds = holds(&service, path.as_deref(), project_root.as_deref())?;
    let claude = claude.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        claude.list(
            link::folder().as_deref(),
            crate::integrations::requests_on,
            &holds,
        )
    })
    .await
    .map_err(|e| e.to_string())
}

/// Sends a request to the session the person chose. What was in the project is captured first, once per request id,
/// so the window can list what changed when the turn ends.
#[tauri::command]
pub async fn claude_send(
    claude: tauri::State<'_, Claude>,
    service: tauri::State<'_, crate::service::Service>,
    requests: tauri::State<'_, crate::requests::Requests>,
    target_id: String,
    message: FeedbackMessage,
    prompt: String,
) -> Result<DeliveryAck, String> {
    let path = message.document.get("path").and_then(Value::as_str);
    let holds = holds(&service, path, message.project_root.as_deref()).map_err(unsent)?;
    let scope = crate::panes::Scope {
        machine: None,
        holds: holds.clone(),
        message: message.clone(),
    };
    crate::panes::checked(&scope, &prompt)
        .map_err(|e| unsent(e.replace(&format!(", {}", crate::panes::NOTHING_TYPED), "")))?;
    crate::requests::begin(
        &service,
        &requests,
        &message.id,
        message.project_root.as_deref(),
    )
    .await;
    let claude = claude.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let dir = link::folder().ok_or(FOLDER_MISSING_WHY)?;
        claude.send(&dir, &holds, &target_id, &message, &prompt)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn claude_status(
    claude: tauri::State<'_, Claude>,
    target_id: String,
    id: String,
) -> Result<Receipt, String> {
    let claude = claude.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        claude.status(&link::folder().ok_or(FOLDER_MISSING_WHY)?, &target_id, &id)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Claude Code's answer to an Explain or Review sent from here. The window passes only the session id Rust listed
/// and the request's id.
#[tauri::command]
pub async fn claude_answer(
    claude: tauri::State<'_, Claude>,
    target_id: String,
    id: String,
) -> Result<Answer, String> {
    if !agents::safe_id(&target_id) || !agents::safe_id(&id) {
        return Err("Invalid message ID".into());
    }
    let claude = claude.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        claude.answer(&link::folder().ok_or(FOLDER_MISSING_WHY)?, &target_id, &id)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests;
