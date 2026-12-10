//! Requests from the app to a Claude Code session on this machine, through Claude Code's own hooks (SID-107;
//! docs/host-protocol.md, "Requests to Claude Code"). The host does here what the app does for a session on its own
//! Mac, with the app's own module (`claude_sessions.rs`, shared by `#[path]`): it lists the sessions of this user whose
//! folder holds a document it serves, hands one request to the waiter of the one the person chose, follows it in the
//! turns file the hooks keep, and asks the waiter for the answer to an Explain or Review. Nothing is typed.
//!
//! What it sent, and an answer it took from a waiter, it keeps in memory only, for its last hundred requests, until it
//! stops. It writes nothing to disk, and nothing about a request, a prompt, an answer, or a document to standard error.
use crate::{
    claude_link as link,
    claude_sessions::{self as sessions, Claude},
    paths::{Code, Root},
};
use serde_json::{json, Map, Value};
use std::{
    path::{Path, PathBuf},
    sync::Mutex,
};

/// What `hello` lists in `capabilities` when the host can pass requests to Claude Code and bring back its answers.
pub const CAPABILITY: &str = "claudeRequests";

/// What the host says in place of each of the shared module's sentences (docs/host-protocol.md, "Requests to
/// Claude Code"): a code, which the app on the Mac says in its own words. Whole sentences are compared, never read.
const CODES: [(&str, &str); 27] = [
    ("claude_working", sessions::WORKING),
    ("claude_not_waiting", sessions::NOT_WAITING),
    ("claude_last_failed", sessions::LAST_FAILED),
    ("claude_not_listed", sessions::NOT_LISTED),
    ("claude_changed", sessions::CHANGED),
    ("claude_not_held", sessions::NOT_HELD),
    ("claude_too_long", sessions::TOO_LONG),
    ("claude_already", sessions::ALREADY),
    ("claude_refused", sessions::REFUSED),
    ("claude_unsafe", sessions::UNSAFE),
    ("claude_unsure", sessions::UNSURE),
    ("claude_session_ended", sessions::SESSION_ENDED),
    ("claude_not_taken", sessions::NOT_TAKEN),
    ("claude_cannot_tell", sessions::CANNOT_TELL),
    ("claude_not_from_here", sessions::NOT_FROM_HERE),
    ("claude_cannot_read", sessions::CANNOT_READ),
    ("claude_no_longer_kept", sessions::NO_LONGER_KEPT),
    ("claude_unstarted", sessions::UNSTARTED),
    ("claude_unsafe_files", sessions::UNSAFE_FILES),
    ("claude_markers", sessions::MARKERS),
    ("claude_folder", sessions::FOLDER_WHY),
    ("claude_folder_others", sessions::FOLDER_OTHERS_WHY),
    ("claude_no_folder", sessions::FOLDER_MISSING_WHY),
    ("claude_busy", sessions::BUSY),
    ("claude_not_from_here", sessions::NO_SUCH_ANSWER),
    ("claude_unknown", sessions::UNKNOWN_STATE),
    ("bad_request", sessions::INVALID_ID),
];

/// The code for one of those sentences, or none for one that has no code.
fn code(why: &str) -> Option<&'static str> {
    if why == sessions::format_words("older") {
        return Some("claude_hook_older");
    }
    if why == sessions::format_words("newer") {
        return Some("claude_hook_newer");
    }
    CODES
        .iter()
        .find(|(_, words)| *words == why)
        .map(|(code, _)| *code)
}

pub struct Sessions {
    claude: Claude,
    /// One listing or send at a time: a send lists again for its document, and sends by an id of that listing.
    turn: Mutex<()>,
    /// The folder the hooks keep their files in (`claude_link::folder`), or none when it cannot be named.
    dir: Option<PathBuf>,
    /// Whether this machine's request entries are on in Claude Code's settings.
    on: fn() -> bool,
}

impl Default for Sessions {
    fn default() -> Self {
        Sessions {
            claude: Claude::default(),
            turn: Mutex::default(),
            dir: link::folder(),
            on: crate::setup::requests_on,
        }
    }
}

/// A document the host serves, named by the canonical path `open` returned, as `read` asks, and the same file `read`
/// would open: Claude Code is given its path, and opens it by name. Markdown only.
fn served(root: &Root, path: Option<&str>) -> Result<PathBuf, &'static str> {
    root.opened_here(Path::new(path.ok_or("bad_request")?))
        .map_err(Code::as_str)
}

fn object(value: Value) -> Map<String, Value> {
    match value {
        Value::Object(map) => map,
        _ => Map::new(),
    }
}

fn id<'a>(message: &'a Map<String, Value>, key: &str) -> Result<&'a str, &'static str> {
    message
        .get(key)
        .and_then(Value::as_str)
        .filter(|id| link::safe_id(id))
        .ok_or("bad_request")
}

impl Sessions {
    #[cfg(test)]
    pub fn at(dir: Option<PathBuf>, on: fn() -> bool) -> Sessions {
        Sessions {
            claude: Claude::default(),
            turn: Mutex::default(),
            dir,
            on,
        }
    }

    /// The sessions whose folder holds the document, which must be one the host serves. With requests off on this
    /// machine nothing is listed and nothing is said, except a session that is running with its hook.
    pub fn list(
        &self,
        root: &Root,
        path: Option<&str>,
    ) -> Result<Map<String, Value>, &'static str> {
        let document = served(root, path)?;
        let _turn = self.turn.lock().unwrap();
        let mut sessions = Vec::new();
        let mut notice = None;
        for target in self.claude.list(self.dir.as_deref(), self.on, &document) {
            // A folder that cannot be used is said once, and is no session.
            if !target.connected {
                notice = target.why.and_then(code);
                continue;
            }
            let why = match target.protocol_problem {
                Some(problem) => code(sessions::format_words(problem)),
                None => target.why.map(|why| code(why).unwrap_or("claude_refused")),
            };
            let mut session = object(json!({
                "id": target.id,
                "label": target.label,
                "projectRoot": target.project_root,
                "busy": target.busy,
                "answers": target.answers,
            }));
            if let Some(why) = why {
                session.insert("why".into(), json!(why));
            }
            sessions.push(Value::Object(session));
        }
        let mut reply = object(json!({ "sessions": sessions }));
        if let Some(notice) = notice {
            reply.insert("notice".into(), json!(notice));
        }
        Ok(reply)
    }

    /// Hands one request to the session the person chose, at most once: its document one the host serves, the session
    /// one whose folder holds it now, by the id a listing made, and the prompt the request's own, within the bound,
    /// with no control character and none of Claude Code's markers. A prompt that is not is refused, never cleaned or
    /// cut.
    pub fn send(
        &self,
        root: &Root,
        message: &Map<String, Value>,
    ) -> Result<Map<String, Value>, &'static str> {
        let session = id(message, "session")?;
        let request = id(message, "request")?;
        let intent = message
            .get("intent")
            .and_then(Value::as_str)
            .filter(|intent| matches!(*intent, "explain" | "review" | "edit"))
            .ok_or("bad_request")?;
        let prompt = message
            .get("prompt")
            .and_then(Value::as_str)
            .ok_or("bad_request")?;
        let document = served(root, message.get("path").and_then(Value::as_str))?;
        if prompt.len() > link::MAX_PROMPT {
            return Err("claude_too_long");
        }
        if link::clean(prompt) != prompt
            || prompt.trim().is_empty()
            || !prompt.starts_with(&format!("Sidelit feedback [{request}]\n"))
        {
            return Err("claude_prompt");
        }
        if link::has_markers(prompt) {
            return Err("claude_markers");
        }
        let dir = self.dir.as_deref().ok_or("claude_no_folder")?;
        if link::unusable(Some(dir)) {
            return Err(if link::others(dir) {
                "claude_folder_others"
            } else {
                "claude_folder"
            });
        }
        let _turn = self.turn.lock().unwrap();
        // Listed again for this document, so the id names a session whose folder holds it now.
        self.claude.list(Some(dir), || false, &document);
        match self
            .claude
            .deliver(dir, &[document], session, request, intent, prompt)
        {
            Ok(ack) => Ok(object(json!({ "reply": ack }))),
            Err(refusal) => Err(code(&refusal.why).unwrap_or(if refusal.nothing_sent {
                "claude_refused"
            } else {
                "claude_unsure"
            })),
        }
    }

    /// What the hooks have seen of a request this host sent to that session.
    pub fn status(&self, message: &Map<String, Value>) -> Result<Map<String, Value>, &'static str> {
        let session = id(message, "session")?;
        let request = id(message, "request")?;
        let dir = self.dir.as_deref().ok_or("claude_cannot_read")?;
        match self.claude.receipt(dir, session, request) {
            Ok(receipt) => Ok(object(json!({ "reply": receipt }))),
            Err(refusal) => Err(code(&refusal.why).unwrap_or("claude_cannot_tell")),
        }
    }

    /// Claude Code's answer to an Explain or Review this host sent to that session, bounded, or what became of its
    /// turn instead.
    pub fn answer(&self, message: &Map<String, Value>) -> Result<Map<String, Value>, &'static str> {
        let session = id(message, "session")?;
        let request = id(message, "request")?;
        let dir = self.dir.as_deref().ok_or("claude_cannot_read")?;
        match self.claude.answer(dir, session, request) {
            Ok(answer) => Ok(object(json!({ "reply": answer }))),
            Err(why) => Err(code(&why).unwrap_or("claude_no_answer")),
        }
    }
}

#[cfg(test)]
mod tests;
