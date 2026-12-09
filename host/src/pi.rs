//! Requests from the app to a Pi session on this machine (docs/host-protocol.md, "Requests to Pi"). The host finds
//! the sessions the Pi extension registered, under the app's own rules (`pi_link.rs`, shared by `#[path]`), and passes
//! one request at a time to the one the person chose. It writes nothing but that line to the session's socket, and
//! nothing about a request, a selection, or a document to standard error.
use crate::{
    paths::{Code, Root},
    pi_link::{self, Failed, Registration},
};
use serde_json::{json, Map, Value};
use std::{
    path::{Path, PathBuf},
    time::Duration,
};

/// What `hello` lists in `capabilities` when the host can pass requests to Pi.
pub const CAPABILITY: &str = "piRequests";
/// What `hello` lists when the host can pass on Pi's answer to an Explain or Review (`piAnswer`).
pub const ANSWERS: &str = "piAnswers";
// The same wait the app gives a session on its own Mac.
const WAIT: Duration = Duration::from_secs(2);
const MAX_INSTRUCTION: usize = 8000;
const MAX_DOCUMENT: usize = 20000;
const MAX_SELECTION: usize = 8000;
#[cfg(debug_assertions)]
const TEST_REGISTRY: &str = "SIDELIT_TEST_PI_REGISTRY";

/// The folder the Pi extension registers sessions in: `/tmp/sidelit-pi-UID`, as in the app.
pub struct Sessions(PathBuf);

impl Default for Sessions {
    fn default() -> Self {
        // Tests give a debug build a private registry of their own, so their stand-in sessions never join the
        // person's. A release build reads only the real one.
        #[cfg(debug_assertions)]
        if let Some(dir) = std::env::var_os(TEST_REGISTRY) {
            return Sessions(PathBuf::from(dir));
        }
        Sessions(pi_link::registry_dir())
    }
}

/// A session could have been sent a request through this host only when its project and the served folder overlap: one
/// holds the other. Receipts are asked of no other session.
fn overlaps(project: &str, root: &Path) -> bool {
    let project = Path::new(project);
    project.is_absolute() && (root.starts_with(project) || project.starts_with(root))
}

/// A canonical document lies in a session's project when the project is one of its folders.
fn contains(project: &str, document: &Path) -> bool {
    let project = Path::new(project);
    project.is_absolute() && document.starts_with(project)
}

impl Sessions {
    #[cfg(test)]
    pub fn at(dir: PathBuf) -> Sessions {
        Sessions(dir)
    }

    /// How many sessions of this user are registered and running, whatever their project. For doctor.
    pub fn count(&self) -> usize {
        pi_link::registrations_in(&self.0).len()
    }

    fn matching(&self, document: &Path) -> Vec<Registration> {
        pi_link::registrations_in(&self.0)
            .into_iter()
            .filter(|r| contains(&r.project_root, document))
            .collect()
    }

    /// The sessions whose project holds the document, which must be one the host serves.
    pub fn list(
        &self,
        root: &Root,
        path: Option<&str>,
    ) -> Result<Map<String, Value>, &'static str> {
        let document = served(root, path)?;
        let mut sessions: Vec<Value> = self
            .matching(&document)
            .into_iter()
            .map(|r| {
                json!({
                    "id": r.id,
                    "label": r.label.as_deref().filter(|l| l.len() <= 200).unwrap_or("Pi"),
                    "projectRoot": r.project_root,
                    "busy": r.busy.unwrap_or(false),
                    "protocolProblem": r.protocol_problem(),
                    "answers": r.answers == Some(true),
                })
            })
            .collect();
        sessions.sort_by(|a, b| a["label"].as_str().cmp(&b["label"].as_str()));
        Ok(object(json!({ "sessions": sessions })))
    }

    /// Passes one request to a session whose project holds its document, and returns the session's answer whole, for
    /// the app to read as it reads one from a session on its own Mac.
    pub fn send(
        &self,
        root: &Root,
        session: Option<&str>,
        message: Option<&Value>,
    ) -> Result<Map<String, Value>, &'static str> {
        let session = session
            .filter(|s| pi_link::safe_id(s))
            .ok_or("bad_request")?;
        let mut message = message.cloned().ok_or("bad_request")?;
        let path = deliverable(&message)?;
        let document = served(root, Some(path.as_str()))?;
        let registration = self
            .matching(&document)
            .into_iter()
            .find(|r| r.id == session)
            .ok_or("no_session")?;
        refuse_protocol(&registration)?;
        pi_link::versioned(&mut message, registration.protocol);
        let id = message["id"].as_str().unwrap_or_default().to_string();
        relay(&registration, &message, &id, pi_link::MAX_ANSWER)
    }

    /// Asks a session for a request's receipt: only a session this host could have sent the request to.
    pub fn status(
        &self,
        root: &Root,
        session: Option<&str>,
        request: Option<&str>,
    ) -> Result<Map<String, Value>, &'static str> {
        let (registration, request) = self.asked(root, session, request)?;
        let mut message = json!({"op": "status", "id": request});
        pi_link::versioned(&mut message, registration.protocol);
        relay(&registration, &message, request, pi_link::MAX_ANSWER)
    }

    /// Asks a session for Pi's answer to a request: only a session this host could have sent the request to, and only
    /// one whose extension says it gives answers. The answer is passed on whole and kept nowhere here.
    pub fn answer(
        &self,
        root: &Root,
        session: Option<&str>,
        request: Option<&str>,
    ) -> Result<Map<String, Value>, &'static str> {
        let (registration, request) = self.asked(root, session, request)?;
        if registration.answers != Some(true) {
            return Err("answers_unsupported");
        }
        let mut message = json!({"op": "answer", "id": request});
        pi_link::versioned(&mut message, registration.protocol);
        relay(&registration, &message, request, pi_link::MAX_ANSWER_LINE)
    }

    fn asked<'a>(
        &self,
        root: &Root,
        session: Option<&str>,
        request: Option<&'a str>,
    ) -> Result<(Registration, &'a str), &'static str> {
        let session = session
            .filter(|s| pi_link::safe_id(s))
            .ok_or("bad_request")?;
        let request = request
            .filter(|s| pi_link::safe_id(s))
            .ok_or("bad_request")?;
        let registration = pi_link::registrations_in(&self.0)
            .into_iter()
            .find(|r| r.id == session && overlaps(&r.project_root, root.path()))
            .ok_or("no_session")?;
        refuse_protocol(&registration)?;
        Ok((registration, request))
    }
}

fn refuse_protocol(registration: &Registration) -> Result<(), &'static str> {
    match registration.protocol_problem() {
        Some("older") => Err("extension_older"),
        Some(_) => Err("extension_newer"),
        None => Ok(()),
    }
}

/// A document the host serves, named by the canonical path `open` returned, as `read` asks, and the same file `read`
/// would open: Pi is given its path, and opens it by name.
fn served(root: &Root, path: Option<&str>) -> Result<PathBuf, &'static str> {
    root.opened_here(Path::new(path.ok_or("bad_request")?))
        .map_err(Code::as_str)
}

/// The one line sent and the one answer read, at most `limit` bytes. An answer is passed on only when it is whole,
/// bounded, an object, and about the request sent.
fn relay(
    registration: &Registration,
    message: &Value,
    id: &str,
    limit: usize,
) -> Result<Map<String, Value>, &'static str> {
    let answer = pi_link::exchange_within(registration, message, WAIT, limit).map_err(
        |failed| match failed {
            Failed::Unsafe | Failed::Unreachable(_) => "pi_unreachable",
            Failed::Unsent(_) | Failed::NoAnswer(_) => "pi_no_answer",
        },
    )?;
    if answer.len() > limit || !answer.ends_with('\n') {
        return Err("pi_no_answer");
    }
    match serde_json::from_str::<Value>(&answer) {
        Ok(reply @ Value::Object(_)) if reply.get("id").and_then(Value::as_str) == Some(id) => {
            Ok(object(json!({ "reply": reply })))
        }
        _ => Err("pi_no_answer"),
    }
}

fn object(value: Value) -> Map<String, Value> {
    match value {
        Value::Object(map) => map,
        _ => Map::new(),
    }
}

fn text_within(value: &Value, limit: usize) -> bool {
    serde_json::to_vec(value).is_ok_and(|bytes| bytes.len() <= limit)
}

/// A request about one document on this machine, as the app builds it for a document it read from this host: one
/// note, not a batch; no project of the app's, no unsaved draft, no web page; its document named by path. Returns that
/// path. The extension checks the request again.
fn deliverable(message: &Value) -> Result<String, &'static str> {
    let bad = "bad_request";
    let note = message.as_object().ok_or(bad)?;
    if ["notes", "op", "v", "projectRoot"]
        .iter()
        .any(|key| note.contains_key(*key))
    {
        return Err(bad);
    }
    if note.get("source").and_then(Value::as_str) != Some("sidelit")
        || !note
            .get("id")
            .and_then(Value::as_str)
            .is_some_and(pi_link::safe_id)
    {
        return Err(bad);
    }
    let instruction = note.get("instruction").and_then(Value::as_str).ok_or(bad)?;
    if instruction.trim().is_empty() || instruction.len() > MAX_INSTRUCTION {
        return Err(bad);
    }
    if note
        .get("intent")
        .is_some_and(|i| !matches!(i.as_str(), Some("explain" | "review" | "edit")))
    {
        return Err(bad);
    }
    let document = note.get("document").and_then(Value::as_object).ok_or(bad)?;
    if document.get("format").and_then(Value::as_str) != Some("markdown")
        || document.contains_key("url")
        || document.contains_key("unsavedChanges")
        || !text_within(&note["document"], MAX_DOCUMENT)
    {
        return Err(bad);
    }
    let selection = note
        .get("selection")
        .and_then(Value::as_object)
        .ok_or(bad)?;
    if !matches!(
        selection.get("type").and_then(Value::as_str),
        Some("text" | "element" | "document")
    ) || !selection.get("text").is_some_and(Value::is_string)
        || !text_within(&note["selection"], MAX_SELECTION)
    {
        return Err(bad);
    }
    document
        .get("path")
        .and_then(Value::as_str)
        .map(str::to_string)
        .ok_or(bad)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        fs,
        io::{BufRead, BufReader, Write},
        os::unix::{fs::PermissionsExt, net::UnixListener},
        thread,
    };

    /// A stand-in session: a registration and a socket in `dir`, answering each line as the extension would and
    /// keeping what it was sent.
    struct StandIn {
        lines: thread::JoinHandle<Vec<String>>,
    }

    fn stand_in(dir: &Path, id: &str, project: &Path, fields: Value, answers: usize) -> StandIn {
        let socket = dir.join(format!("{id}.sock"));
        let listener = UnixListener::bind(&socket).unwrap();
        fs::set_permissions(&socket, fs::Permissions::from_mode(0o600)).unwrap();
        let mut registration = json!({"id": id, "socketPath": socket, "projectRoot": project, "label": format!("Pi · {id}"), "pid": std::process::id(), "busy": false});
        for (key, value) in fields.as_object().unwrap() {
            registration[key] = value.clone();
        }
        let record = dir.join(format!("{id}.sock.json"));
        fs::write(&record, registration.to_string()).unwrap();
        fs::set_permissions(&record, fs::Permissions::from_mode(0o600)).unwrap();
        let lines = thread::spawn(move || {
            let mut lines = Vec::new();
            for stream in listener.incoming().take(answers) {
                let mut stream = stream.unwrap();
                let mut line = String::new();
                BufReader::new(&stream).read_line(&mut line).unwrap();
                let value: Value = serde_json::from_str(&line).unwrap();
                let reply =
                    json!({"v": 1, "id": value["id"], "status": "received", "delivery": "queued"});
                stream.write_all(format!("{reply}\n").as_bytes()).unwrap();
                lines.push(line);
            }
            lines
        });
        StandIn { lines }
    }

    struct Place {
        _tmp: tempfile::TempDir,
        registry: PathBuf,
        root: Root,
        project: PathBuf,
        document: PathBuf,
        outside: PathBuf,
    }

    fn place() -> Place {
        let tmp = tempfile::tempdir().unwrap();
        let base = fs::canonicalize(tmp.path()).unwrap();
        let registry = base.join("registry");
        fs::create_dir(&registry).unwrap();
        fs::set_permissions(&registry, fs::Permissions::from_mode(0o700)).unwrap();
        let project = base.join("served/project");
        fs::create_dir_all(project.join("docs")).unwrap();
        let document = project.join("docs/report.md");
        fs::write(&document, "# Report\n").unwrap();
        let outside = base.join("outside.md");
        fs::write(&outside, "# Secret\n").unwrap();
        Place {
            root: Root::new(&base.join("served")).unwrap(),
            _tmp: tmp,
            registry,
            project,
            document,
            outside,
        }
    }

    fn request(path: &Path) -> Value {
        json!({"id": "req-1", "source": "sidelit", "document": {"path": path, "format": "markdown", "revision": 1, "diskHash": "abc", "unsaved": false, "capturedAt": "2026-12-08T00:00:00.000Z"},
            "selection": {"type": "text", "text": "Report"}, "instruction": "Explain this. Do not edit files.", "intent": "explain"})
    }

    #[test]
    fn only_sessions_whose_project_holds_the_document_are_listed_and_sent_to() {
        let p = place();
        let sessions = Sessions::at(p.registry.clone());
        let near = stand_in(
            &p.registry,
            "near",
            &p.project,
            json!({"protocol": 1, "oldestProtocol": 1}),
            3,
        );
        let _sibling = stand_in(
            &p.registry,
            "sibling",
            &p.project.with_file_name("project-other"),
            json!({}),
            0,
        );
        let _deeper = stand_in(
            &p.registry,
            "deeper",
            &p.project.join("docs/sub"),
            json!({}),
            0,
        );
        let doc = p.document.to_str().unwrap();
        let listed = sessions.list(&p.root, Some(doc)).unwrap();
        let ids: Vec<&str> = listed["sessions"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s["id"].as_str().unwrap())
            .collect();
        assert_eq!(ids, ["near"]);
        assert_eq!(sessions.count(), 3);
        // Another session's id, even a registered one, is not sent to for this document.
        assert_eq!(
            sessions.send(&p.root, Some("sibling"), Some(&request(&p.document))),
            Err("no_session")
        );
        assert_eq!(
            sessions.send(&p.root, Some("../near"), Some(&request(&p.document))),
            Err("bad_request")
        );
        let sent = sessions
            .send(&p.root, Some("near"), Some(&request(&p.document)))
            .unwrap();
        assert_eq!(sent["reply"]["status"], "received");
        let asked = sessions
            .status(&p.root, Some("near"), Some("req-1"))
            .unwrap();
        assert_eq!(asked["reply"]["id"], "req-1");
        assert_eq!(
            sessions.status(&p.root, Some("gone"), Some("req-1")),
            Err("no_session")
        );
        sessions
            .send(&p.root, Some("near"), Some(&request(&p.document)))
            .unwrap();
        let lines = near.lines.join().unwrap();
        let first: Value = serde_json::from_str(&lines[0]).unwrap();
        // The request as the app built it, told its protocol, and nothing else.
        let mut expected = request(&p.document);
        expected["v"] = json!(1);
        assert_eq!(first, expected);
        assert_eq!(lines[0], lines[2], "a retry is the same bytes");
        assert_eq!(
            serde_json::from_str::<Value>(&lines[1]).unwrap(),
            json!({"v": 1, "op": "status", "id": "req-1"})
        );
    }

    #[test]
    fn nothing_is_sent_for_a_document_the_host_does_not_serve() {
        let p = place();
        let sessions = Sessions::at(p.registry.clone());
        let base = p.outside.parent().unwrap().to_path_buf();
        // A session whose project holds both the served folder and the file outside it.
        let wide = stand_in(&p.registry, "wide", &base, json!({}), 0);
        let outside = p.outside.to_str().unwrap();
        assert_eq!(sessions.list(&p.root, Some(outside)), Err("denied"));
        assert_eq!(
            sessions.send(&p.root, Some("wide"), Some(&request(&p.outside))),
            Err("denied")
        );
        // A link inside the root to the file outside is not followed, and is not the canonical path either.
        let link = p.project.join("docs/link.md");
        std::os::unix::fs::symlink(&p.outside, &link).unwrap();
        assert_eq!(
            sessions.send(&p.root, Some("wide"), Some(&request(&link))),
            Err("denied")
        );
        // A path that is not canonical is refused, as `read` refuses it.
        let alias = p.project.join("docs/../docs/report.md");
        assert!(sessions
            .send(&p.root, Some("wide"), Some(&request(&alias)))
            .is_err());
        // A session of a project beside the served folder is not asked for a receipt either: no request about a
        // document here could have gone to it.
        let away = base.join("away");
        fs::create_dir(&away).unwrap();
        let elsewhere = stand_in(&p.registry, "elsewhere", &away, json!({}), 0);
        assert_eq!(
            sessions.status(&p.root, Some("elsewhere"), Some("req-1")),
            Err("no_session")
        );
        drop((wide, elsewhere));
    }

    #[test]
    fn nothing_is_sent_about_a_folder_that_has_taken_the_roots_name() {
        let p = place();
        let sessions = Sessions::at(p.registry.clone());
        let served = p.root.path().to_path_buf();
        let near = stand_in(&p.registry, "near", &p.project, json!({}), 0);
        // The served folder is renamed, and another put in its place with a document at the same path.
        fs::rename(&served, served.with_file_name("served-before")).unwrap();
        fs::create_dir_all(p.document.parent().unwrap()).unwrap();
        fs::write(&p.document, "# Not the served one\n").unwrap();
        assert_eq!(
            sessions.send(&p.root, Some("near"), Some(&request(&p.document))),
            Err("denied")
        );
        assert_eq!(
            sessions.list(&p.root, Some(p.document.to_str().unwrap())),
            Err("denied")
        );
        drop(near);
    }

    #[test]
    fn only_a_single_request_about_a_served_document_goes() {
        let p = place();
        let good = request(&p.document);
        assert!(deliverable(&good).is_ok());
        let with = |key: &str, value: Value| {
            let mut message = good.clone();
            message[key] = value;
            deliverable(&message)
        };
        assert!(with("notes", json!([])).is_err(), "no batches");
        assert!(with("projectRoot", json!("/")).is_err());
        assert!(with("op", json!("status")).is_err());
        assert!(with("v", json!(1)).is_err());
        assert!(with("source", json!("other")).is_err());
        assert!(with("id", json!("a b")).is_err());
        assert!(with("instruction", json!("  ")).is_err());
        assert!(with("instruction", json!("x".repeat(8001))).is_err());
        assert!(with("intent", json!("delete")).is_err());
        assert!(with("selection", json!({"type": "text"})).is_err());
        assert!(with(
            "selection",
            json!({"type": "text", "text": "x".repeat(9000)})
        )
        .is_err());
        let mut draft = good.clone();
        draft["document"]["unsavedChanges"] = json!("+ draft");
        assert!(
            deliverable(&draft).is_err(),
            "a remote document has no draft"
        );
        let mut page = good.clone();
        page["document"]["url"] = json!("https://example.com");
        assert!(deliverable(&page).is_err());
        let mut html = good.clone();
        html["document"]["format"] = json!("html");
        assert!(deliverable(&html).is_err());
    }

    #[test]
    fn a_session_whose_extension_cannot_be_used_is_sent_nothing() {
        let p = place();
        let sessions = Sessions::at(p.registry.clone());
        let newer = stand_in(
            &p.registry,
            "newer",
            &p.project,
            json!({"protocol": 2, "oldestProtocol": 2}),
            0,
        );
        let listed = sessions.list(&p.root, p.document.to_str()).unwrap();
        assert_eq!(listed["sessions"][0]["protocolProblem"], "newer");
        assert_eq!(
            sessions.send(&p.root, Some("newer"), Some(&request(&p.document))),
            Err("extension_newer")
        );
        drop(newer);
    }

    #[test]
    fn a_session_that_does_not_answer_is_uncertain_and_one_that_is_gone_is_not() {
        let p = place();
        let sessions = Sessions::at(p.registry.clone());
        // Registered, listening, and silent.
        let socket = p.registry.join("silent.sock");
        let listener = UnixListener::bind(&socket).unwrap();
        fs::set_permissions(&socket, fs::Permissions::from_mode(0o600)).unwrap();
        let record = p.registry.join("silent.sock.json");
        fs::write(&record, json!({"id": "silent", "socketPath": socket, "projectRoot": p.project, "pid": std::process::id()}).to_string()).unwrap();
        fs::set_permissions(&record, fs::Permissions::from_mode(0o600)).unwrap();
        let held = thread::spawn(move || {
            listener.accept().map(|(s, _)| {
                thread::sleep(Duration::from_secs(3));
                s
            })
        });
        assert_eq!(
            sessions.send(&p.root, Some("silent"), Some(&request(&p.document))),
            Err("pi_no_answer")
        );
        let _ = held.join();
        // The socket is gone: nothing could be sent.
        fs::remove_file(&socket).unwrap();
        assert_eq!(
            sessions.send(&p.root, Some("silent"), Some(&request(&p.document))),
            Err("no_session")
        );
    }
}
