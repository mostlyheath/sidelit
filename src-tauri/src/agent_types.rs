//! What the window is told about a session a request can go to, a receipt, and an answer. Compiled into both crates by
//! `#[path]`: the app's `agents.rs` uses them for Pi, and `claude_sessions.rs` for Claude Code in the app and in the
//! Sidelit host.
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentTarget {
    pub id: String,
    pub label: String,
    pub project_root: String,
    pub session_id: Option<String>,
    pub block_id: Option<String>,
    pub process: Option<String>,
    /// Claude Code's process on this Mac, for matching a hook to a pane in the same listing.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub local_pid: Option<u32>,
    /// When the hook saw the latest turn start, in Unix seconds. No end time is recorded.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub turn_started_at: Option<u64>,
    pub busy: bool,
    pub connected: bool,
    /// The session's extension speaks no protocol this app can use: `older` or `newer` than this app.
    pub protocol_problem: Option<&'static str>,
    /// The machine a session on another machine runs on, reached through its Sidelit host. None on this Mac.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
    /// `pane` for an agent reached by pasting into its Rex pane (`panes.rs`); none for Pi's own bridge.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub route: Option<&'static str>,
    /// For a pane: `claude`, `codex`, or `other`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent: Option<&'static str>,
    /// For a pane: why nothing can be typed into it now, as the last look found it. Checked again before typing.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub why: Option<&'static str>,
    /// The session's extension gives Pi's answer to an Explain or Review, and (on another machine) its host passes it on.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub answers: bool,
}

/// A receipt as the extension gives it. Fields this version does not know are passed over.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeliveryAck {
    pub id: String,
    pub status: String,
    pub delivery: String,
}

/// Pi's answer to an Explain or Review, as the window shows it: `answered` with the text, `waiting` while the request's
/// run goes on, `none` when Pi kept no answer for it, or `older` when the session's extension (or the Sidelit host on
/// that machine, `hostOlder`) does not give answers. Held in memory only, by the window; never logged.
#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Answer {
    pub state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub cut: bool,
    /// Pi's turn was stopped or failed before it finished, so the text may be part of what it meant to say.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub stopped: bool,
}

impl Answer {
    pub(crate) fn state(state: &'static str) -> Answer {
        Answer {
            state,
            text: None,
            cut: false,
            stopped: false,
        }
    }
}
