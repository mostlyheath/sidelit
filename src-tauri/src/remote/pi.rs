//! Requests about a document on another machine, passed by the Sidelit host there to a Pi session
//! of the same user on that machine (docs/host-protocol.md, "Requests to Pi").
//!
//! The window names a machine Rex lists, a session id the host gave, and a request whose document
//! is an open remote identity. Rust checks all three, and sends the request with the document
//! named by its path on that machine. A request about a remote document never reaches a session
//! on this Mac (`agents::validate_note` refuses one), and one about a local document never leaves
//! this Mac (its path is not a remote identity, which is refused here).
use super::{clean, identity, link::Delivery, object, parse, verified, Inner, Result};
use crate::agents::{self, AgentTarget, DeliveryAck, FeedbackMessage};
use crate::files::{self, Snapshot};
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::{
    collections::{HashMap, VecDeque},
    path::PathBuf,
    time::{Duration, Instant},
};

/// The capability a host lists in its hello when it can pass a request to Pi.
pub const PI_REQUESTS: &str = "piRequests";
const MAX_SESSIONS: usize = 64;
const MAX_LABEL: usize = 200;
// What is kept of the open documents on that machine when a request goes, as `requests.rs` keeps a
// project's on this Mac: in memory only, a few requests, bounded in count, size, and time.
const MAX_DOCUMENTS: usize = 32;
const MAX_TEXT_BYTES: usize = 2 * 1024 * 1024;
const MAX_KEPT_BYTES: usize = 32 * 1024 * 1024;
const MAX_REQUESTS: usize = 8;
const BUDGET: Duration = Duration::from_secs(3);

pub fn too_old(machine: &str) -> String {
    format!(
        "The Sidelit host on {machine} is older than this needs. Run the install line there again."
    )
}

/// The host's refusals of a request, said as the window says them for a session on this Mac, and
/// naming the machine. The two protocol refusals keep the words the window knows as "nothing was sent".
fn refused(machine: &str, code: Option<&str>) -> String {
    match code {
        Some("no_session") => format!("That Pi session is no longer running on {machine}, or its project no longer holds this document."),
        Some("extension_older") => format!("The Pi extension in this session is older than this Sidelit can use, so nothing was sent. Update it with sidelit-host setup on {machine}, then run /reload in Pi."),
        Some("extension_newer") => agents::protocol_words("newer").into(),
        Some("pi_unreachable") => format!("Could not reach that Pi session on {machine}."),
        Some("pi_no_answer") => format!("Pi on {machine} did not acknowledge the request, so it may have reached Pi."),
        Some("unknown_op") => too_old(machine),
        code => super::link::refusal(code),
    }
}

fn delivered(
    machine: &str,
    answer: std::result::Result<Map<String, Value>, Delivery>,
    id: &str,
) -> Result<DeliveryAck> {
    match answer {
        Ok(reply) => {
            let Some(reply @ Value::Object(_)) = reply.get("reply") else {
                return Err(super::link::UNREADABLE.into());
            };
            agents::parse_ack(&format!("{reply}\n"), id)
        }
        Err(Delivery::Refused(code)) => Err(refused(machine, code.as_deref())),
        Err(Delivery::Unsent(words)) => Err(words.into()),
        Err(Delivery::Uncertain(_)) => Err(format!(
            "The connection to the Sidelit host on {machine} ended before Pi's receipt came back, so the request may have reached Pi."
        )),
    }
}

struct Captured {
    hash: String,
    text: Option<String>,
}

/// The open documents on one machine as they stood when a request went.
pub(super) struct Capture {
    id: String,
    machine: String,
    files: HashMap<PathBuf, Captured>,
    complete: bool,
    kept: usize,
    report: Option<Report>,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct RequestFile {
    /// The document's remote identity.
    path: String,
    status: &'static str,
}

/// Shaped as `requests::Report`, so the window shows both alike.
#[derive(Clone, Debug, Default, Serialize)]
pub struct Report {
    files: Vec<RequestFile>,
    incomplete: bool,
}

/// A document read again: its snapshot, or whether it is gone.
type Read = std::result::Result<Snapshot, bool>;

pub(super) type Captures = std::sync::Mutex<VecDeque<Capture>>;

impl Inner {
    /// The Pi sessions on the document's machine whose project holds it, as the host lists them.
    pub fn pi_targets(&self, id: &str) -> Result<Vec<AgentTarget>> {
        let (machine, path) = self.opened(id)?;
        let link = self.link(&machine)?;
        if !link.pi_requests() {
            return Err(too_old(&machine));
        }
        let reply = link
            .call(
                "piSessions",
                object(json!({"path": path.to_string_lossy()})),
            )
            .map_err(|e| {
                if e == super::link::refusal(Some("unknown_op")) {
                    too_old(&machine)
                } else {
                    e
                }
            })?;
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
                    .unwrap_or("Pi");
                Some(AgentTarget {
                    id: id.to_string(),
                    label: label.to_string(),
                    project_root: identity(&machine, &project),
                    session_id: None,
                    block_id: None,
                    process: None,
                    busy: session.get("busy") == Some(&json!(true)),
                    connected: true,
                    protocol_problem: match session.get("protocolProblem").and_then(Value::as_str) {
                        Some("older") => Some("older"),
                        Some("newer") => Some("newer"),
                        _ => None,
                    },
                    machine: Some(machine.clone()),
                })
            })
            .collect();
        targets.sort_by(|a, b| a.label.cmp(&b.label).then(a.id.cmp(&b.id)));
        Ok(targets)
    }

    /// Checks a request the window built about an open remote document, and returns it as the
    /// session on that machine is to read it: the document named by its path there.
    fn pi_request(&self, machine: &str, message: &FeedbackMessage) -> Result<(PathBuf, Value)> {
        let id = message
            .document
            .get("path")
            .and_then(Value::as_str)
            .ok_or("Feedback needs a document path or URL")?;
        let (on, path) = parse(id)?;
        if on != machine {
            return Err("That request is about a document on another machine.".into());
        }
        self.opened(id)?;
        let refuse = |why: &str| Err(why.to_string());
        if message.project_root.is_some()
            || ["notes", "op", "v"]
                .iter()
                .any(|key| message.extra.contains_key(*key))
        {
            return refuse("A request to Pi on another machine is one request about one document.");
        }
        if message.document.get("unsavedChanges").is_some() || message.document.get("url").is_some()
        {
            return refuse("A document on another machine has no unsaved changes to send.");
        }
        if message.document.get("format").and_then(Value::as_str) != Some("markdown") {
            return refuse("Only Markdown on another machine can be sent to Pi there.");
        }
        let mut there = message.clone();
        there.document["path"] = json!(path.to_string_lossy());
        agents::validate_note(&there, false)?;
        Ok((
            path,
            serde_json::to_value(&there).map_err(|e| e.to_string())?,
        ))
    }

    /// Sends one request to one session on that machine. What was open there is captured first,
    /// once per request id: a retry is the same request.
    pub fn pi_send(
        &self,
        machine: &str,
        session: &str,
        message: &FeedbackMessage,
    ) -> Result<DeliveryAck> {
        if !agents::safe_id(session) {
            return Err("That Pi session is no longer connected".into());
        }
        self.listed(machine)?;
        let (_, request) = self.pi_request(machine, message)?;
        let link = self.link(machine)?;
        if !link.pi_requests() {
            return Err(too_old(machine));
        }
        self.begin(machine, &message.id);
        let answer = link.deliver(
            "piSend",
            object(json!({"session": session, "message": request})),
        );
        delivered(machine, answer, &message.id)
    }

    pub fn pi_status(&self, machine: &str, session: &str, id: &str) -> Result<DeliveryAck> {
        if !agents::safe_id(session) || !agents::safe_id(id) {
            return Err("Invalid message ID".into());
        }
        self.listed(machine)?;
        let link = self.link(machine)?;
        if !link.pi_requests() {
            return Err(too_old(machine));
        }
        let answer = link.deliver(
            "piStatus",
            object(json!({"session": session, "request": id})),
        );
        delivered(machine, answer, id)
    }

    /// The documents open on that machine, each read by the host now. A document that cannot be read leaves the
    /// capture incomplete.
    fn read_open(
        &self,
        machine: &str,
        paths: &[PathBuf],
        started: Instant,
    ) -> (Vec<(PathBuf, Read)>, bool) {
        let Ok(link) = self.link(machine) else {
            return (Vec::new(), false);
        };
        let mut complete = paths.len() <= MAX_DOCUMENTS;
        let mut read = Vec::new();
        for path in paths.iter().take(MAX_DOCUMENTS) {
            if started.elapsed() > BUDGET {
                complete = false;
                break;
            }
            let answer = link.call("read", object(json!({"path": path.to_string_lossy()})));
            let snapshot = match answer {
                Ok(reply) => {
                    verified(reply.get("snapshot").unwrap_or(&Value::Null)).map_err(|_| false)
                }
                // Gone is an answer; anything else is not knowing.
                Err(e) => Err(e == super::link::refusal(Some("not_found"))),
            };
            read.push((path.clone(), snapshot));
        }
        (read, complete)
    }

    fn open_on(&self, machine: &str) -> Vec<PathBuf> {
        let mut open: Vec<PathBuf> = self
            .grants
            .lock()
            .unwrap()
            .open
            .get(machine)
            .map(|open| open.iter().cloned().collect())
            .unwrap_or_default();
        open.sort();
        open
    }

    fn begin(&self, machine: &str, id: &str) {
        if self.requests.lock().unwrap().iter().any(|c| c.id == id) {
            return;
        }
        let (read, mut complete) = self.read_open(machine, &self.open_on(machine), Instant::now());
        let (mut files, mut kept) = (HashMap::new(), 0);
        for (path, snapshot) in read {
            let Ok(snapshot) = snapshot else {
                complete = false;
                continue;
            };
            let room = snapshot.text.len() <= MAX_TEXT_BYTES
                && kept + snapshot.text.len() <= MAX_KEPT_BYTES;
            kept += if room { snapshot.text.len() } else { 0 };
            files.insert(
                path,
                Captured {
                    hash: snapshot.hash,
                    text: room.then_some(snapshot.text),
                },
            );
        }
        let mut held = self.requests.lock().unwrap();
        held.push_back(Capture {
            id: id.to_string(),
            machine: machine.to_string(),
            files,
            complete,
            kept,
            report: None,
        });
        while held.len() > MAX_REQUESTS
            || (held.len() > 1 && held.iter().map(|c| c.kept).sum::<usize>() > 2 * MAX_KEPT_BYTES)
        {
            held.pop_front();
        }
    }

    /// Which of the documents open on that machine when the request went differ now. The first answer stands.
    pub fn pi_changes(&self, id: &str) -> Result<Option<Report>> {
        let (machine, before, complete) = {
            let held = self.requests.lock().unwrap();
            let Some(found) = held.iter().find(|c| c.id == id) else {
                return Ok(None);
            };
            if let Some(report) = &found.report {
                return Ok(Some(report.clone()));
            }
            let before: Vec<(PathBuf, String)> = found
                .files
                .iter()
                .map(|(p, c)| (p.clone(), c.hash.clone()))
                .collect();
            (found.machine.clone(), before, found.complete)
        };
        self.listed(&machine)?;
        let mut paths: Vec<PathBuf> = before.iter().map(|(p, _)| p.clone()).collect();
        paths.sort();
        let (now, all) = self.read_open(&machine, &paths, Instant::now());
        let mut report = Report {
            incomplete: !complete || !all,
            ..Report::default()
        };
        let now: HashMap<PathBuf, Read> = now.into_iter().collect();
        for (path, hash) in &before {
            let status = match now.get(path) {
                Some(Ok(snapshot)) if snapshot.hash != *hash => "modified",
                Some(Ok(_)) => continue,
                Some(Err(true)) => "removed",
                _ => {
                    report.incomplete = true;
                    continue;
                }
            };
            report.files.push(RequestFile {
                path: identity(&machine, path),
                status,
            });
        }
        report.files.sort_by(|a, b| a.path.cmp(&b.path));
        let mut held = self.requests.lock().unwrap();
        if let Some(found) = held.iter_mut().find(|c| c.id == id) {
            found.report.get_or_insert(report.clone());
        }
        Ok(Some(report))
    }

    /// An open remote document's text as it stood when the request went, if it was kept.
    pub fn pi_baseline(&self, id: &str, document: &str) -> Result<Option<Snapshot>> {
        let (machine, path) = self.opened(document)?;
        let held = self.requests.lock().unwrap();
        Ok(held
            .iter()
            .find(|c| c.id == id && c.machine == machine)
            .and_then(|c| c.files.get(&path))
            .and_then(|c| c.text.as_deref())
            .map(files::text_snapshot))
    }
}

#[cfg(test)]
mod tests;
