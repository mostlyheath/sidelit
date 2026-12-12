//! Requests about a document on another machine, passed by the Sidelit host there to a Claude Code session of the
//! same user on that machine through Claude Code's own hooks (SID-107; docs/host-protocol.md, "Requests to Claude
//! Code"). Nothing is typed, there or here.
//!
//! The window names a session by an id Rust listed for the open document, and a request about that document. Rust
//! checks the prompt says exactly that request, as it does for a session on this Mac (`claude.rs`), with the document
//! named by its path there, and the host checks it again before its hook is handed anything. A request about a remote
//! document never reaches a session on this Mac, and one about a local document never leaves it. What the host says
//! comes back as codes, which are said here in fixed sentences, and every reply is bounded again. What was sent is
//! kept in memory only.
use super::{
    clean, identity,
    link::{self, Delivery, Pinned},
    object, parse, Inner, Result,
};
use crate::agents::{self, AgentTarget, Answer, DeliveryAck, FeedbackMessage};
use crate::claude_link::{self, NOTHING_SENT};
use crate::claude_sessions::{self as words, Receipt};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::VecDeque;

/// The capability a host lists in its hello when it can pass a request to Claude Code and bring back its answer.
pub const CLAUDE_REQUESTS: &str = "claudeRequests";
const MAX_SESSIONS: usize = 64;
const MAX_LABEL: usize = 200;
const MAX_REVISION: usize = 64;
/// As many listings as documents the window may have asked about lately, and as many requests as it keeps.
const MAX_LISTINGS: usize = 64;
const MAX_SENT: usize = 100;

pub const ONLY_MARKDOWN: &str =
    "Only Markdown on another machine can be sent to Claude Code there, so nothing was sent.";
const ONE_REQUEST: &str = "A request to Claude Code on another machine is one request about one open Markdown document, with no unsaved changes, so nothing was sent.";
const OTHER_MACHINE: &str =
    "That request is about a document on another machine, so nothing was sent.";
const HOOK_OLDER: &str = "The Sidelit hook in this Claude Code session is older than the Sidelit host on that machine can use, so nothing was sent. Run sidelit-host setup --claude-requests there, then start a new Claude Code session there.";
const HOOK_NEWER: &str = "The Sidelit hook in this Claude Code session is newer than the Sidelit host on that machine can use, so nothing was sent. Run the install line there again, then sidelit-host stop there; Sidelit starts the new host when it reconnects.";
const FOLDER: &str = "Sidelit's folder for requests to Claude Code on that machine is not a private folder of yours, so nothing was sent: no Claude Code session there can take a request until you remove it there and start Claude Code again.";
const FOLDER_OTHERS: &str = "Sidelit's folder for requests to Claude Code on that machine belongs to another user there, so nothing was sent: no Claude Code session there can take a request until its owner or an administrator removes it and you start Claude Code again there.";
const NO_FOLDER: &str = "The Sidelit host on that machine could not find a private temporary folder for Claude Code requests, so nothing was sent.";
const NOT_AS_WRITTEN: &str =
    "The Sidelit host on that machine refused the request as it was written, so nothing was sent.";
const UNKNOWN_WHY: &str = "That Claude Code session cannot take a request now, for a reason this Sidelit does not know, so nothing was sent.";
const HOST_TOO_OLD: &str = "The Sidelit host on that machine is older than this needs, so nothing was sent. Run the install line there again, then sidelit-host stop there; Sidelit starts the new host when it reconnects.";
/// A host keeps what it sent only while it runs, and only its last hundred requests.
const HOST_FORGOT: &str = "The Sidelit host on that machine no longer has its record of this request, so it can no longer be followed from here. Look in Claude Code there.";
const HOST_REPLACED: &str = "Another Sidelit host answers for that machine now, so this request can no longer be followed from here. Look in Claude Code there.";
const MAY_HAVE: &str = "Sidelit could not confirm that Claude Code's hook on that machine took the request. It may have, so it is not sent again: check the receipt, or look in Claude Code there.";
const NO_ANSWER: &str =
    "The Sidelit host on that machine could not get Claude Code's answer from its hook.";

/// The host's code for why nothing can be sent, or was not, in the words the window shows: every one of them says
/// nothing was sent. None for a code that is not such a refusal, or that this Sidelit does not know.
fn unsent(code: &str) -> Option<&'static str> {
    Some(match code {
        "claude_working" => words::WORKING,
        "claude_not_waiting" => words::NOT_WAITING,
        "claude_last_failed" => words::LAST_FAILED,
        "claude_not_listed" => words::NOT_LISTED,
        "claude_changed" => words::CHANGED,
        "claude_not_held" => words::NOT_HELD,
        "claude_too_long" => words::TOO_LONG,
        "claude_markers" => words::MARKERS,
        "claude_refused" => words::REFUSED,
        "claude_unsafe" => words::UNSAFE,
        "claude_unsafe_files" => words::UNSAFE_FILES,
        "claude_busy" => words::BUSY,
        "claude_hook_older" => HOOK_OLDER,
        "claude_hook_newer" => HOOK_NEWER,
        "claude_folder" => FOLDER,
        "claude_folder_others" => FOLDER_OTHERS,
        "claude_no_folder" => NO_FOLDER,
        "claude_prompt" => NOT_AS_WRITTEN,
        "unknown_op" => HOST_TOO_OLD,
        _ => return None,
    })
}

/// Why a request can no longer be followed, or has no answer, as the host's code says it.
fn unfollowed(code: Option<&str>) -> String {
    match code {
        Some("claude_not_from_here") => HOST_FORGOT,
        Some("claude_session_ended") => words::SESSION_ENDED,
        Some("claude_no_longer_kept") => words::NO_LONGER_KEPT,
        Some("claude_not_taken") => words::NOT_TAKEN,
        Some("claude_cannot_tell") => words::CANNOT_TELL,
        Some("claude_unstarted") => words::UNSTARTED,
        Some("claude_cannot_read") => words::CANNOT_READ,
        Some("claude_unknown") => words::UNKNOWN_STATE,
        Some("claude_no_answer") => NO_ANSWER,
        Some("unknown_op") => HOST_TOO_OLD,
        code => return link::refusal(code),
    }
    .into()
}

/// A refusal made before anything could reach the session, ending as every such refusal does.
fn nothing_sent(why: String) -> String {
    if why.contains(NOTHING_SENT) {
        why
    } else {
        format!("{}, {NOTHING_SENT}.", why.trim_end_matches('.'))
    }
}

/// Why a request's receipt did not come, for the window: `later` when the host could not be asked just now, which
/// says nothing of the request, so the window keeps what it shows and asks again.
#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Unfollowed {
    pub why: String,
    pub later: bool,
}

impl Unfollowed {
    fn now(why: impl Into<String>) -> Unfollowed {
        Unfollowed {
            why: why.into(),
            later: false,
        }
    }
    fn later(why: impl Into<String>) -> Unfollowed {
        Unfollowed {
            why: why.into(),
            later: true,
        }
    }
}

struct Listing {
    document: String,
    sessions: Vec<String>,
}

struct Sent {
    machine: String,
    /// The host it went through: only that one has its record.
    host: String,
    session: String,
    id: String,
    asks: bool,
}

/// What was listed and sent, in memory only.
#[derive(Default)]
pub(super) struct Kept {
    listings: VecDeque<Listing>,
    sent: VecDeque<Sent>,
}

impl Inner {
    /// The connection to the machine's host, if it is one that passes requests to Claude Code. None for an older
    /// host, which is asked nothing about them.
    fn claude_link(&self, machine: &str) -> Result<Option<Pinned>> {
        let link = self.link(machine)?.pinned().ok_or(link::NOT_CONNECTED)?;
        Ok(link.claude_requests.then_some(link))
    }

    /// The Claude Code sessions on the document's machine whose folder holds it, as the host there lists them, each
    /// with why nothing can be sent to it now. Nothing for a host from before this, for a machine where requests
    /// are off and no session runs with its hook, and for a code or text file. The listing replaces the last one for
    /// this document.
    pub fn claude_targets(&self, id: &str) -> Result<Vec<AgentTarget>> {
        let (machine, _) = parse(id)?;
        let link = self.claude_link(&machine)?;
        let (machine, path) = self.opened(id)?;
        let keep = |sessions: Vec<String>| {
            let mut kept = self.claude.lock().unwrap();
            kept.listings.retain(|l| l.document != id);
            kept.listings.push_back(Listing {
                document: id.to_string(),
                sessions,
            });
            while kept.listings.len() > MAX_LISTINGS {
                kept.listings.pop_front();
            }
        };
        let (Some(link), true) = (link, crate::files::markdown(&path)) else {
            keep(Vec::new());
            return Ok(Vec::new());
        };
        let reply = match link.call(
            "claudeSessions",
            object(json!({"path": path.to_string_lossy()})),
        ) {
            Ok(reply) => reply,
            Err(e) => {
                keep(Vec::new());
                return Err(e);
            }
        };
        let target = |id: String, label: &str, project: String, connected: bool| AgentTarget {
            id,
            label: label.to_string(),
            project_root: project,
            session_id: None,
            block_id: None,
            process: Some("claude".into()),
            local_pid: None,
            turn_started_at: None,
            busy: false,
            connected,
            protocol_problem: None,
            machine: Some(machine.clone()),
            route: Some("claude"),
            agent: Some("claude"),
            why: None,
            answers: false,
        };
        let mut targets: Vec<AgentTarget> = reply
            .get("sessions")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .take(MAX_SESSIONS)
            .filter_map(|session| {
                let id = session
                    .get("id")?
                    .as_str()
                    .filter(|id| agents::safe_id(id))?;
                let project = clean(session.get("projectRoot")?.as_str()?)?;
                let label = session
                    .get("label")
                    .and_then(Value::as_str)
                    .filter(|label| !label.is_empty() && label.len() <= MAX_LABEL)
                    .unwrap_or("Claude Code");
                // A reason this Sidelit does not know is still a reason: nothing is sent to that session.
                let why = match session.get("why") {
                    None | Some(Value::Null) => None,
                    Some(code) => Some(code.as_str().and_then(unsent).unwrap_or(UNKNOWN_WHY)),
                };
                Some(AgentTarget {
                    busy: why == Some(words::WORKING),
                    why,
                    answers: session.get("answers") == Some(&json!(true)),
                    ..target(id.to_string(), label, identity(&machine, &project), true)
                })
            })
            .collect();
        targets.sort_by(|a, b| a.label.cmp(&b.label).then(a.id.cmp(&b.id)));
        keep(targets.iter().map(|t| t.id.clone()).collect());
        // Why no session is there, said by a host only to someone who turned requests on there: no destination.
        if let Some(why) = reply
            .get("notice")
            .and_then(Value::as_str)
            .filter(|code| {
                matches!(
                    *code,
                    "claude_folder" | "claude_folder_others" | "claude_no_folder"
                )
            })
            .and_then(unsent)
        {
            targets.push(AgentTarget {
                why: Some(why),
                ..target(
                    "claude-folder".into(),
                    "Claude Code requests",
                    String::new(),
                    false,
                )
            });
        }
        Ok(targets)
    }

    /// Checks a request the window built about an open remote document and the prompt it built from it, and returns
    /// the document's path there and the prompt as it goes.
    fn claude_request(
        &self,
        machine: &str,
        message: &FeedbackMessage,
        prompt: &str,
    ) -> Result<String> {
        let id = message
            .document
            .get("path")
            .and_then(Value::as_str)
            .ok_or("Feedback needs a document path or URL")?;
        let (on, path) = parse(id)?;
        if on != machine {
            return Err(OTHER_MACHINE.into());
        }
        self.opened(id)?;
        if message.project_root.is_some()
            || ["notes", "op", "v"]
                .iter()
                .any(|key| message.extra.contains_key(*key))
            || message.document.get("unsavedChanges").is_some()
            || message.document.get("url").is_some()
        {
            return Err(ONE_REQUEST.into());
        }
        if message.document.get("format").and_then(Value::as_str) != Some("markdown")
            || !crate::files::markdown(&path)
        {
            return Err(ONLY_MARKDOWN.into());
        }
        let mut there = message.clone();
        there.document["path"] = json!(path.to_string_lossy());
        let scope = crate::panes::Scope {
            machine: Some(machine.to_string()),
            holds: path.clone(),
            message: there,
        };
        crate::panes::checked(&scope, prompt)
            .map_err(|e| e.replace(&format!(", {}", crate::panes::NOTHING_TYPED), ""))?;
        // Refused, never cut or cleaned: the host and its hook would each refuse it too.
        if prompt.len() > claude_link::MAX_PROMPT {
            return Err(words::TOO_LONG.into());
        }
        if claude_link::clean(prompt) != prompt {
            return Err(NOT_AS_WRITTEN.into());
        }
        if claude_link::has_markers(prompt) {
            return Err(words::MARKERS.into());
        }
        Ok(path.to_string_lossy().into_owned())
    }

    /// Sends one request to the session the person chose from the last listing for its document, at most once: one
    /// that may have reached the host is never sent again. What was open there is captured first, for what changed.
    pub fn claude_send(
        &self,
        machine: &str,
        target: &str,
        message: &FeedbackMessage,
        prompt: &str,
    ) -> Result<DeliveryAck> {
        if !agents::safe_id(target) || !agents::safe_id(&message.id) {
            return Err(words::INVALID_ID.into());
        }
        self.listed(machine).map_err(nothing_sent)?;
        let link = self
            .claude_link(machine)
            .map_err(nothing_sent)?
            .ok_or(HOST_TOO_OLD)?;
        let path = self
            .claude_request(machine, message, prompt)
            .map_err(nothing_sent)?;
        let document = message.document.get("path").and_then(Value::as_str);
        let intent = message.intent.as_deref().unwrap_or("edit");
        {
            let mut kept = self.claude.lock().unwrap();
            let listed = kept.listings.iter().any(|l| {
                Some(l.document.as_str()) == document && l.sessions.iter().any(|s| s == target)
            });
            if !listed {
                return Err(words::NOT_LISTED.into());
            }
            if kept.sent.iter().any(|s| s.id == message.id) {
                // An earlier send of it may have reached the session.
                return Err(words::ALREADY.into());
            }
            // From here the request may reach the host, so it is kept as an attempt.
            kept.sent.push_back(Sent {
                machine: machine.to_string(),
                host: link.host.clone(),
                session: target.to_string(),
                id: message.id.clone(),
                asks: matches!(intent, "explain" | "review"),
            });
            while kept.sent.len() > MAX_SENT {
                kept.sent.pop_front();
            }
        }
        self.begin(&link, machine, &message.id);
        let answer = link.deliver(
            "claudeSend",
            object(json!({"session": target, "path": path, "request": message.id, "intent": intent, "prompt": prompt})),
        );
        // Only a refusal this Sidelit knows to be one, or a line never written, says nothing was sent.
        let forget = |why: String| {
            self.claude
                .lock()
                .unwrap()
                .sent
                .retain(|s| s.id != message.id);
            Err(nothing_sent(why))
        };
        match answer {
            Ok(reply) => {
                let ack = reply.get("reply");
                let field = |key: &str| ack.and_then(|a| a.get(key)).and_then(Value::as_str);
                if field("id") != Some(message.id.as_str())
                    || field("status") != Some("taken")
                    || field("delivery") != Some("hook")
                {
                    return Err(MAY_HAVE.into());
                }
                Ok(DeliveryAck {
                    id: message.id.clone(),
                    status: "taken".into(),
                    delivery: "hook".into(),
                })
            }
            Err(Delivery::Unsent(why)) => forget(why.to_string()),
            Err(Delivery::Refused(Some(code))) => match code.as_str() {
                "claude_already" => Err(words::ALREADY.into()),
                // The host's refusals of the document, as of a read of it.
                "bad_request" | "denied" | "not_found" | "not_supported" | "not_text"
                | "too_large" | "withheld" => forget(link::refusal(Some(&code))),
                code => match unsent(code) {
                    Some(why) => forget(why.to_string()),
                    None => Err(MAY_HAVE.into()),
                },
            },
            Err(Delivery::Refused(None) | Delivery::Uncertain(_)) => Err(MAY_HAVE.into()),
        }
    }

    /// The request this Mac sent to that session on that machine, and the host to ask about it.
    fn claude_asked(
        &self,
        machine: &str,
        target: &str,
        id: &str,
        answer: bool,
    ) -> std::result::Result<Pinned, Unfollowed> {
        if !agents::safe_id(target) || !agents::safe_id(id) {
            return Err(Unfollowed::now("Invalid message ID"));
        }
        let host = self
            .claude
            .lock()
            .unwrap()
            .sent
            .iter()
            .find(|s| s.machine == machine && s.session == target && s.id == id)
            .filter(|s| s.asks || !answer)
            .map(|s| s.host.clone())
            .ok_or_else(|| {
                Unfollowed::now(if answer {
                    words::NO_SUCH_ANSWER
                } else {
                    words::NOT_FROM_HERE
                })
            })?;
        self.reachable(machine).map_err(Unfollowed::later)?;
        let link = self
            .claude_link(machine)
            .map_err(Unfollowed::later)?
            .ok_or_else(|| Unfollowed::now(HOST_TOO_OLD))?;
        if link.host != host {
            return Err(Unfollowed::now(HOST_REPLACED));
        }
        Ok(link)
    }

    /// What the hooks on that machine have seen of a request sent from here, as its host reads it.
    pub fn claude_status(
        &self,
        machine: &str,
        target: &str,
        id: &str,
    ) -> std::result::Result<Receipt, Unfollowed> {
        let link = self.claude_asked(machine, target, id, false)?;
        let reply = match link.deliver(
            "claudeStatus",
            object(json!({"session": target, "request": id})),
        ) {
            Ok(reply) => reply,
            Err(Delivery::Refused(code)) => {
                return Err(Unfollowed::now(unfollowed(code.as_deref())))
            }
            // The host was not asked, or did not answer: nothing is known of the request.
            Err(Delivery::Unsent(why) | Delivery::Uncertain(why)) => {
                return Err(Unfollowed::later(why))
            }
        };
        let receipt = reply.get("reply");
        let field = |key: &str| receipt.and_then(|r| r.get(key));
        let status = field("status")
            .and_then(Value::as_str)
            .filter(|s| matches!(*s, "taken" | "started" | "settled"));
        let revision = field("revision").and_then(Value::as_str).filter(|r| {
            r.len() <= MAX_REVISION && r.chars().all(|c| c.is_ascii_alphanumeric() || c == '.')
        });
        let done = field("final").and_then(Value::as_bool);
        match (status, revision, done) {
            (Some(status), Some(revision), Some(done))
                if field("id").and_then(Value::as_str) == Some(id) =>
            {
                Ok(Receipt {
                    id: id.to_string(),
                    status: status.to_string(),
                    delivery: "hook".into(),
                    revision: revision.to_string(),
                    done: done && status == "settled",
                })
            }
            _ => Err(Unfollowed::later(link::UNREADABLE)),
        }
    }

    /// Claude Code's answer to an Explain or Review sent from here to that session, as the host there passes it on,
    /// bounded again; or what became of its turn instead.
    pub fn claude_answer(&self, machine: &str, target: &str, id: &str) -> Result<Answer> {
        let link = self
            .claude_asked(machine, target, id, true)
            .map_err(|e| e.why)?;
        let reply = match link.deliver(
            "claudeAnswer",
            object(json!({"session": target, "request": id})),
        ) {
            Ok(reply) => reply,
            Err(Delivery::Refused(code)) => return Err(unfollowed(code.as_deref())),
            Err(Delivery::Unsent(why) | Delivery::Uncertain(why)) => return Err(why.into()),
        };
        let answer = reply.get("reply");
        let state = answer.and_then(|a| a.get("state")).and_then(Value::as_str);
        Ok(match state {
            Some("answered") => {
                let text = answer
                    .and_then(|a| a.get("text"))
                    .and_then(Value::as_str)
                    .ok_or(words::UNREAD_ANSWER)?;
                let (text, cut) = claude_link::bounded(text);
                Answer {
                    state: "answered",
                    text: Some(text),
                    cut: cut || answer.and_then(|a| a.get("cut")) == Some(&json!(true)),
                    stopped: false,
                }
            }
            Some("waiting") => Answer::state("waiting"),
            Some("joined") => Answer::state("joined"),
            Some("none") => Answer::state("none"),
            Some("failed") => Answer::state("failed"),
            Some("interrupted") => Answer::state("interrupted"),
            Some("gone") => Answer::state("gone"),
            _ => return Err(words::UNREAD_ANSWER.into()),
        })
    }
}

#[cfg(test)]
mod tests;
