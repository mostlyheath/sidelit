//! Requests about a document on another machine, passed by the Sidelit host there to a Pi session
//! of the same user on that machine (docs/host-protocol.md, "Requests to Pi").
//!
//! The window names a machine Rex lists, a session id the host gave, and a request whose document
//! is an open remote identity. Rust checks all three, and sends the request with the document
//! named by its path on that machine. A request about a remote document never reaches a session
//! on this Mac (`agents::validate_note` refuses one), and one about a local document never leaves
//! this Mac (its path is not a remote identity, which is refused here).
use super::{
    clean, identity,
    link::{Delivery, Pinned, NOT_CONNECTED},
    object, parse, verified, Inner, Result,
};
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
/// The capability a host lists when it can pass on Pi's answer to an Explain or Review (`piAnswer`).
pub const PI_ANSWERS: &str = "piAnswers";
const MAX_SESSIONS: usize = 64;
const MAX_LABEL: usize = 200;
// What is kept of the open documents on that machine when a request goes, as `requests.rs` keeps a
// project's on this Mac: in memory only, a few requests, bounded in count, size, and time.
const MAX_DOCUMENTS: usize = 32;
const MAX_TEXT_BYTES: usize = 2 * 1024 * 1024;
const MAX_KEPT_BYTES: usize = 32 * 1024 * 1024;
const MAX_REQUESTS: usize = 8;
// As many requests as the window keeps in its history.
const MAX_SENT: usize = 100;
const BUDGET: Duration = Duration::from_secs(3);

pub const ONLY_MARKDOWN: &str = "Only Markdown on another machine can be sent to Pi there.";

pub fn too_old(machine: &str) -> String {
    format!(
        "The Sidelit host on {machine} is older than this needs. Run the install line there again, {}",
        super::THEN_STOP
    )
}

/// The host's refusals of a request, said as the window says them for a session on this Mac, and
/// naming the machine. The two protocol refusals keep the words the window knows as "nothing was sent".
fn refused(machine: &str, code: Option<&str>) -> String {
    match code {
        Some("no_session") => format!("That Pi session is no longer running on {machine}, or its project no longer holds this document."),
        Some("extension_older") => format!("The Pi extension in this session is older than this Sidelit can use, so nothing was sent. Update it with sidelit-host setup on {machine}, then run /reload in Pi."),
        Some("extension_newer") => format!("The Pi extension in this session is newer than the Sidelit host on {machine} can use, so nothing was sent. Run the install line on {machine} again, {}", super::THEN_STOP),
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
    /// The host the request went through: only it is asked what changed.
    host: String,
    files: HashMap<PathBuf, Captured>,
    complete: bool,
    kept: usize,
    report: Option<(Option<String>, Report)>,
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
/// Machine, session, and request id of each request sent to Pi on another machine, newest last.
pub(super) type Sent = std::sync::Mutex<VecDeque<(String, String, String)>>;

impl Inner {
    /// The Pi sessions on the document's machine whose project holds it, as the host lists them.
    pub fn pi_targets(&self, id: &str) -> Result<Vec<AgentTarget>> {
        let (machine, _) = parse(id)?;
        let link = self.pinned(&machine)?;
        let (machine, path) = self.opened(id)?;
        // No session is listed for a code or text file: no request goes about one.
        if !crate::files::markdown(&path) {
            return Err(ONLY_MARKDOWN.into());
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
        let answers = link.pi_answers;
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
                    local_pid: None,
                    turn_started_at: None,
                    busy: session.get("busy") == Some(&json!(true)),
                    connected: true,
                    protocol_problem: match session.get("protocolProblem").and_then(Value::as_str) {
                        Some("older") => Some("older"),
                        Some("newer") => Some("newer"),
                        _ => None,
                    },
                    machine: Some(machine.clone()),
                    route: None,
                    agent: None,
                    why: None,
                    answers: answers && session.get("answers") == Some(&json!(true)),
                })
            })
            .collect();
        targets.sort_by(|a, b| a.label.cmp(&b.label).then(a.id.cmp(&b.id)));
        Ok(targets)
    }

    /// Checks a request the window built about an open remote document, and returns it as the
    /// session on that machine is to read it: the document named by its path there.
    /// The connection to the machine's host, held from the checks to the send. It is taken before the grants are
    /// checked, so a host that has since taken the label, whose connection comes only after they are revoked, is never
    /// sent what was granted on the one before (`Link::pinned`).
    fn pinned(&self, machine: &str) -> Result<Pinned> {
        let link = self.link(machine)?.pinned().ok_or(NOT_CONNECTED)?;
        if !link.pi_requests {
            return Err(too_old(machine));
        }
        Ok(link)
    }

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
        if message.document.get("format").and_then(Value::as_str) != Some("markdown")
            || !crate::files::markdown(&path)
        {
            return refuse(ONLY_MARKDOWN);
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
        let link = self.pinned(machine)?;
        let (_, request) = self.pi_request(machine, message)?;
        self.begin(&link, machine, &message.id);
        self.sent(machine, session, &message.id);
        if matches!(message.intent.as_deref(), Some("explain" | "review")) {
            remember(&self.pi_asked, machine, session, &message.id);
        }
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
        self.reachable(machine)?;
        let link = self.pinned(machine)?;
        // Only a request sent from here, to that session on that machine, is asked about.
        if !self.pi_sent.lock().unwrap().contains(&(
            machine.to_string(),
            session.to_string(),
            id.to_string(),
        )) {
            return Err("No request with that ID went to that Pi session from here.".into());
        }
        let answer = link.deliver(
            "piStatus",
            object(json!({"session": session, "request": id})),
        );
        delivered(machine, answer, id)
    }

    /// Pi's answer to an Explain or Review sent from here to that session on that machine, as its host passes it on.
    /// A host that cannot pass answers on is not asked: the window says so.
    pub fn pi_answer(&self, machine: &str, session: &str, id: &str) -> Result<agents::Answer> {
        if !agents::safe_id(session) || !agents::safe_id(id) {
            return Err("Invalid message ID".into());
        }
        self.reachable(machine)?;
        let link = self.pinned(machine)?;
        if !self.pi_asked.lock().unwrap().contains(&(
            machine.to_string(),
            session.to_string(),
            id.to_string(),
        )) {
            return Err(
                "No Explain or Review with that ID went to that Pi session from here.".into(),
            );
        }
        if !link.pi_answers {
            return Ok(agents::Answer::state("hostOlder"));
        }
        let answer = link.deliver(
            "piAnswer",
            object(json!({"session": session, "request": id})),
        );
        match answer {
            Ok(reply) => {
                let Some(reply @ Value::Object(_)) = reply.get("reply") else {
                    return Err(super::link::UNREADABLE.into());
                };
                agents::parse_answer(&format!("{reply}\n"), id)
            }
            Err(Delivery::Refused(code)) if code.as_deref() == Some("answers_unsupported") => {
                Ok(agents::Answer::state("older"))
            }
            Err(Delivery::Refused(code)) if code.as_deref() == Some("unknown_op") => {
                Ok(agents::Answer::state("hostOlder"))
            }
            // The request itself was delivered long before; only the answer did not come.
            Err(Delivery::Refused(code)) if code.as_deref() == Some("pi_no_answer") => Err(format!(
                "The Sidelit host on {machine} got no answer it could read from Pi"
            )),
            Err(Delivery::Refused(code)) => Err(refused(machine, code.as_deref())),
            Err(Delivery::Unsent(words)) => Err(words.into()),
            Err(Delivery::Uncertain(_)) => Err(format!(
                "The connection to the Sidelit host on {machine} ended before Pi's answer came back."
            )),
        }
    }

    /// The documents open on that machine, each read by the host now. A document that cannot be read leaves the
    /// capture incomplete.
    fn read_open(
        link: &Pinned,
        paths: &[PathBuf],
        started: Instant,
    ) -> (Vec<(PathBuf, Read)>, bool) {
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

    /// Remembers, bounded, which request went to which session on which machine, so a receipt is asked only of it.
    fn sent(&self, machine: &str, session: &str, id: &str) {
        remember(&self.pi_sent, machine, session, id);
    }

    pub(super) fn begin(&self, link: &Pinned, machine: &str, id: &str) {
        if self.requests.lock().unwrap().iter().any(|c| c.id == id) {
            return;
        }
        let (read, mut complete) = Self::read_open(link, &self.open_on(machine), Instant::now());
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
            host: link.host.clone(),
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

    /// Captures what is open on that machine for a request that goes there another way (an agent's Rex pane), so
    /// `pi_changes` can say what differs when its turn ends. Once per request id; nothing when not connected.
    pub(super) fn capture_for(&self, machine: &str, id: &str) {
        if let Some(link) = self.link(machine).ok().and_then(|l| l.pinned()) {
            self.begin(&link, machine, id);
        }
    }

    /// Which of the documents open on that machine when the request went differ now. The report stands until a new Stop.
    pub fn pi_changes(&self, id: &str, revision: Option<String>) -> Result<Option<Report>> {
        if revision.as_ref().is_some_and(|r| r.len() > 128) {
            return Err("Invalid request revision".into());
        }
        let (machine, host, before, complete) = {
            let held = self.requests.lock().unwrap();
            let Some(found) = held.iter().find(|c| c.id == id) else {
                return Ok(None);
            };
            if let Some((cached, report)) = &found.report {
                if revision.is_none() || *cached == revision {
                    return Ok(Some(report.clone()));
                }
            }
            let before: Vec<(PathBuf, String)> = found
                .files
                .iter()
                .map(|(p, c)| (p.clone(), c.hash.clone()))
                .collect();
            (
                found.machine.clone(),
                found.host.clone(),
                before,
                found.complete,
            )
        };
        self.listed(&machine)?;
        let mut paths: Vec<PathBuf> = before.iter().map(|(p, _)| p.clone()).collect();
        paths.sort();
        // A host that has taken the label since is not told which paths were open on the one before.
        let (now, all) = match self.link(&machine).ok().and_then(|l| l.pinned()) {
            Some(link) if link.host == host => Self::read_open(&link, &paths, Instant::now()),
            _ => (Vec::new(), false),
        };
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
            if found
                .report
                .as_ref()
                .is_none_or(|(cached, _)| revision.is_some() && *cached != revision)
            {
                found.report = Some((revision, report.clone()));
            }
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

fn remember(list: &Sent, machine: &str, session: &str, id: &str) {
    let key = (machine.to_string(), session.to_string(), id.to_string());
    let mut sent = list.lock().unwrap();
    if !sent.contains(&key) {
        sent.push_back(key);
    }
    while sent.len() > MAX_SENT {
        sent.pop_front();
    }
}

#[cfg(test)]
mod tests;
