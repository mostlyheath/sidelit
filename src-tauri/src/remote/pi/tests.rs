use super::super::support::{place, Direct, FakePi, Host, PiAnswers, Window};
use super::super::*;
use crate::agents::FeedbackMessage;
use std::{
    fs,
    io::{BufRead, BufReader, Write},
    net::TcpListener,
};

thread_local! {
    /// How often this thread asked Rex for its machines (`connected`'s stand-in for `rex hosts`).
    static ASKED: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

fn connected(place: &super::super::support::Place) -> (Host, Remote, Arc<Window>) {
    let host = Host::start(place);
    let direct = Arc::new(Direct::to(&host));
    let remote = Remote::new(
        direct,
        Box::new(|| {
            ASKED.with(|asked| asked.set(asked.get() + 1));
            Ok(vec!["arthur".to_string()])
        }),
    );
    let window = Arc::new(Window::default());
    remote.attach(Arc::clone(&window) as Arc<dyn Sink>);
    remote.0.connect("arthur").unwrap();
    window.connected("arthur");
    (host, remote, window)
}

/// Opens a document as the person would, by confirming it.
fn open(remote: &Remote, path: &Path) -> String {
    let id = identity("arthur", path);
    let resolved = remote.0.resolve(&id, false).unwrap();
    remote.0.grant(&resolved).unwrap();
    remote.0.open(&id).unwrap().path
}

/// A request as the window builds one about a remote document: no project, no unsaved changes.
fn request(id: &str, path: &str) -> FeedbackMessage {
    serde_json::from_value(json!({"id": id, "source": "sidelit",
        "document": {"path": path, "format": "markdown", "revision": 1, "diskHash": "h", "unsaved": false, "capturedAt": "2026-12-08T00:00:00.000Z"},
        "selection": {"type": "text", "text": "Results"}, "instruction": "Explain the selected material.", "intent": "explain"}))
    .unwrap()
}

#[test]
fn a_request_about_a_remote_document_reaches_only_a_pi_session_on_its_machine() {
    let place = place();
    let project = place.root.join("project");
    fs::create_dir(&project).unwrap();
    fs::write(project.join("report.md"), "# Report\n").unwrap();
    fs::write(project.join("other.md"), "# Other\n").unwrap();
    let pi = FakePi::start(&place, &project, PiAnswers::Receipts);
    let (_host, remote, _) = connected(&place);
    let r = &remote.0;
    let report = identity("arthur", &project.join("report.md"));
    // Not open yet: nothing is listed or sent.
    assert!(r.pi_targets(&report).is_err());
    assert!(r
        .pi_send("arthur", &pi.id, &request("req-1", &report))
        .is_err());
    let report = open(&remote, &project.join("report.md"));
    let other = open(&remote, &project.join("other.md"));

    let targets = r.pi_targets(&report).unwrap();
    let target = targets
        .iter()
        .find(|t| t.id == pi.id)
        .expect("the session is listed");
    assert_eq!(target.machine.as_deref(), Some("arthur"));
    assert_eq!(target.project_root, identity("arthur", &project));
    assert_eq!(
        (target.session_id.as_deref(), target.block_id.as_deref()),
        (None, None)
    );

    // A local path, another machine's identity, a project root, unsaved changes, or a batch: nothing is sent.
    let local = project.join("report.md").to_string_lossy().into_owned();
    assert!(r
        .pi_send("arthur", &pi.id, &request("req-1", &local))
        .is_err());
    assert!(r
        .pi_send("zaphod", &pi.id, &request("req-1", &report))
        .is_err());
    let mut rooted = request("req-1", &report);
    rooted.project_root = Some(identity("arthur", &project));
    assert!(r.pi_send("arthur", &pi.id, &rooted).is_err());
    let mut unsaved = request("req-1", &report);
    unsaved.document["unsavedChanges"] = json!("edits");
    assert!(r.pi_send("arthur", &pi.id, &unsaved).is_err());
    let mut batch = request("req-1", &report);
    batch.extra.insert("notes".into(), json!([]));
    assert!(r.pi_send("arthur", &pi.id, &batch).is_err());
    assert!(pi.lines.lock().unwrap().is_empty());
    // And a session on this Mac refuses a request about a remote document.
    assert_eq!(
        crate::agents::validate_note(&request("req-1", &report), false).unwrap_err(),
        crate::agents::ON_ANOTHER_MACHINE
    );

    // A receipt is asked only for a request sent from here to that session.
    assert!(r.pi_status("arthur", &pi.id, "req-1").is_err());
    assert!(pi.lines.lock().unwrap().is_empty());

    let ack = r
        .pi_send("arthur", &pi.id, &request("req-1", &report))
        .unwrap();
    assert_eq!(
        (ack.status.as_str(), ack.delivery.as_str()),
        ("received", "submitted")
    );
    let sent = pi.lines.lock().unwrap()[0].clone();
    assert_eq!(
        sent["document"]["path"],
        json!(project.join("report.md").to_string_lossy()),
        "named by its path there"
    );
    assert_eq!(sent.get("projectRoot"), None);
    assert_eq!(sent["selection"]["text"], "Results");
    // A look at a request is one message on the live link: Rex is asked nothing for it.
    let asked = ASKED.with(std::cell::Cell::get);
    assert_eq!(
        r.pi_status("arthur", &pi.id, "req-1").unwrap().status,
        "accepted"
    );
    assert_eq!(ASKED.with(std::cell::Cell::get), asked);
    assert!(r.pi_status("arthur", &pi.id, "req-elsewhere").is_err());
    assert!(r.pi_status("arthur", "another", "req-1").is_err());
    assert_eq!(pi.lines.lock().unwrap().len(), 2);

    // What changed during it: open documents on that machine, by identity, with the text from before kept.
    fs::write(project.join("report.md"), "# Report, changed\n").unwrap();
    let changes = serde_json::to_value(r.pi_changes("req-1", None).unwrap().unwrap()).unwrap();
    assert_eq!(
        changes,
        json!({"files": [{"path": report, "status": "modified"}], "incomplete": false})
    );
    assert_eq!(
        r.pi_baseline("req-1", &report).unwrap().unwrap().text,
        "# Report\n"
    );
    assert_eq!(
        r.pi_baseline("req-1", &other).unwrap().unwrap().text,
        "# Other\n"
    );
    // A retry is the same request: what was captured stays.
    r.pi_send("arthur", &pi.id, &request("req-1", &report))
        .unwrap();
    assert_eq!(
        r.pi_baseline("req-1", &report).unwrap().unwrap().text,
        "# Report\n"
    );
    assert!(r.pi_changes("unknown", None).unwrap().is_none());
}

#[test]
fn a_request_without_an_answer_may_have_reached_pi() {
    let place = place();
    fs::write(place.root.join("b.md"), "# B\n").unwrap();
    let pi = FakePi::start(&place, &place.root, PiAnswers::Never);
    let (mut host, remote, _) = connected(&place);
    let b = open(&remote, &place.root.join("b.md"));
    // The host waits for Pi, then says it did not answer.
    let silent = remote
        .0
        .pi_send("arthur", &pi.id, &request("req-2", &b))
        .unwrap_err();
    assert!(
        silent.starts_with("Pi on arthur did not acknowledge")
            && silent.contains("may have reached Pi"),
        "{silent}"
    );
    // The connection ends while the app waits: the same.
    let sending = {
        let inner = Arc::clone(&remote.0);
        let id = pi.id.clone();
        thread::spawn(move || inner.pi_send("arthur", &id, &request("req-3", &b)))
    };
    let started = std::time::Instant::now();
    while pi.lines.lock().unwrap().len() < 2 && started.elapsed() < Duration::from_secs(10) {
        thread::sleep(Duration::from_millis(20));
    }
    host.stop();
    let dropped = sending.join().unwrap().unwrap_err();
    assert!(
        dropped.starts_with("The connection to the Sidelit host on arthur ended")
            && dropped.contains("may have reached Pi"),
        "{dropped}"
    );
}

/// A host as 0.12.6 answers: no capabilities, and `unknown_op` for any request it does not know.
fn older_host() -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(stream) = stream else { return };
            thread::spawn(move || {
                let mut writer = stream.try_clone().unwrap();
                for line in BufReader::new(stream).lines() {
                    let Ok(message) = serde_json::from_str::<Value>(&line.unwrap_or_default())
                    else {
                        return;
                    };
                    let reply = if message["op"] == "hello" {
                        json!({"v": 1, "id": message["id"], "version": "0.12.6", "protocols": [1], "root": "/home/me", "machine": "arthur", "maxBytes": 16777216})
                    } else if message["op"] == "ping" {
                        json!({"v": 1, "id": message["id"]})
                    } else {
                        json!({"v": 1, "id": message["id"], "error": {"code": "unknown_op"}})
                    };
                    if writer.write_all(format!("{reply}\n").as_bytes()).is_err() {
                        return;
                    }
                }
            });
        }
    });
    port
}

#[test]
fn an_older_host_is_named_and_sent_nothing() {
    let direct = Arc::new(Direct::default());
    direct.set(older_host(), "token");
    let remote = Remote::new(direct, Box::new(|| Ok(vec!["arthur".to_string()])));
    let window = Arc::new(Window::default());
    remote.attach(Arc::clone(&window) as Arc<dyn Sink>);
    remote.0.connect("arthur").unwrap();
    window.connected("arthur");
    let doc = Path::new("/home/me/a.md");
    insert(&mut remote.0.grants.lock().unwrap().open, "arthur", doc).unwrap();
    let id = identity("arthur", doc);
    let words = "The Sidelit host on arthur is older than this needs. Run the install line there again, then sidelit-host stop there; Sidelit starts the new host when it reconnects.";
    assert_eq!(remote.0.pi_targets(&id).unwrap_err(), words);
    assert_eq!(
        remote
            .0
            .pi_send("arthur", "s1", &request("req-4", &id))
            .unwrap_err(),
        words
    );
    assert_eq!(
        remote.0.pi_status("arthur", "s1", "req-4").unwrap_err(),
        words
    );
    assert!(
        remote.0.pi_changes("req-4", None).unwrap().is_none(),
        "nothing was captured"
    );
}

#[test]
fn a_host_that_takes_the_label_is_sent_nothing_granted_on_the_one_before() {
    let first = place();
    let pi = FakePi::start(&first, &first.root, PiAnswers::Receipts);
    let host = Host::start(&first);
    let direct = Arc::new(Direct::to(&host));
    let remote = Remote::new(
        Arc::clone(&direct) as Arc<dyn Reach>,
        Box::new(|| Ok(vec!["arthur".to_string()])),
    );
    let window = Arc::new(Window::default());
    remote.attach(Arc::clone(&window) as Arc<dyn Sink>);
    remote.0.connect("arthur").unwrap();
    window.connected("arthur");
    let a = open(&remote, &first.root.join("a.md"));
    remote
        .0
        .pi_send("arthur", &pi.id, &request("req-5", &a))
        .unwrap();
    assert_eq!(pi.lines.lock().unwrap().len(), 1);

    // The label now leads to another host, with a Pi session of its own whose project holds everything.
    let mut host = host;
    host.stop();
    let second = place();
    let there = FakePi::start(&second, Path::new("/"), PiAnswers::Receipts);
    let other = Host::start(&second);
    direct.set(other.port, &other.token);
    window.reaches("arthur", Duration::from_secs(20), |s| {
        !matches!(s, State::Connected { .. })
    });
    window.connected("arthur");
    let r = &remote.0;
    assert!(r.pi_targets(&a).is_err());
    assert!(r
        .pi_send("arthur", &there.id, &request("req-6", &a))
        .is_err());
    // What changed is not asked of the new host: it is not told which paths were open on the one before.
    let report = serde_json::to_value(r.pi_changes("req-5", None).unwrap().unwrap()).unwrap();
    assert_eq!(report, json!({"files": [], "incomplete": true}));
    assert!(there.lines.lock().unwrap().is_empty());
    assert_eq!(pi.lines.lock().unwrap().len(), 1);
}

#[test]
fn pi_answer_comes_through_the_host_only_for_an_explain_or_review_sent_from_here() {
    let place = place();
    let project = place.root.join("project");
    fs::create_dir(&project).unwrap();
    fs::write(project.join("report.md"), "# Report\n").unwrap();
    let pi = FakePi::start(&place, &project, PiAnswers::Receipts);
    let old = FakePi::start(&place, &project, PiAnswers::NoAnswers);
    let (_host, remote, _) = connected(&place);
    let r = &remote.0;
    let report = open(&remote, &project.join("report.md"));
    let targets = r.pi_targets(&report).unwrap();
    let answers = |id: &str| targets.iter().find(|t| t.id == id).unwrap().answers;
    assert!(answers(&pi.id));
    assert!(!answers(&old.id), "an extension from before answers");

    // Not sent from here yet: the host is not asked.
    assert!(r.pi_answer("arthur", &pi.id, "req-a").is_err());
    let mut change = request("req-c", &report);
    change.intent = Some("edit".into());
    r.pi_send("arthur", &pi.id, &change).unwrap();
    r.pi_send("arthur", &pi.id, &request("req-a", &report))
        .unwrap();
    // A Change has no answer to ask for.
    assert!(r.pi_answer("arthur", &pi.id, "req-c").is_err());
    // The answer is one message on the live link, as a look at the request is: Rex is asked nothing for it.
    let asked = ASKED.with(std::cell::Cell::get);
    let got = r.pi_answer("arthur", &pi.id, "req-a").unwrap();
    assert_eq!(
        (got.state, got.text.as_deref(), got.cut),
        ("answered", Some("Pi's answer there"), false)
    );
    assert_eq!(ASKED.with(std::cell::Cell::get), asked);
    // Asked of that session only.
    assert!(r.pi_answer("arthur", &old.id, "req-a").is_err());
    let asked: Vec<Value> = pi.lines.lock().unwrap().clone();
    assert_eq!(asked.len(), 3);
    assert_eq!(asked[2], json!({"v": 1, "op": "answer", "id": "req-a"}));

    // An extension there from before answers: the host says so, and the session is sent nothing more.
    r.pi_send("arthur", &old.id, &request("req-o", &report))
        .unwrap();
    assert_eq!(
        r.pi_answer("arthur", &old.id, "req-o").unwrap(),
        crate::agents::Answer::state("older")
    );
    assert_eq!(old.lines.lock().unwrap().len(), 1);

    // The link gone: only now is Rex asked whether it still lists the machine, and no session is asked.
    let asked = ASKED.with(std::cell::Cell::get);
    r.disconnect("arthur");
    assert!(r.pi_answer("arthur", &pi.id, "req-a").is_err());
    assert_eq!(ASKED.with(std::cell::Cell::get), asked + 1);
    assert_eq!(pi.lines.lock().unwrap().len(), 3);
}

/// A host as 0.12.11 answers: it passes requests to Pi (`piRequests`) and knows nothing of answers.
fn host_without_answers(ops: Arc<Mutex<Vec<String>>>) -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(stream) = stream else { return };
            let ops = Arc::clone(&ops);
            thread::spawn(move || {
                let mut writer = stream.try_clone().unwrap();
                for line in BufReader::new(stream).lines() {
                    let Ok(message) = serde_json::from_str::<Value>(&line.unwrap_or_default())
                    else {
                        return;
                    };
                    let op = message["op"].as_str().unwrap_or_default().to_string();
                    let reply = match op.as_str() {
                        "hello" => {
                            json!({"v": 1, "id": message["id"], "version": "0.12.11", "protocols": [1], "root": "/home/me", "machine": "arthur", "maxBytes": 16777216, "capabilities": ["piRequests"]})
                        }
                        "ping" => json!({"v": 1, "id": message["id"], "pong": true}),
                        "piSessions" => {
                            json!({"v": 1, "id": message["id"], "sessions": [{"id": "s1", "label": "Pi · me", "projectRoot": "/home/me", "busy": false, "protocolProblem": null}]})
                        }
                        "piSend" => {
                            json!({"v": 1, "id": message["id"], "reply": {"v": 1, "id": message["message"]["id"], "status": "received", "delivery": "submitted"}})
                        }
                        _ => json!({"v": 1, "id": message["id"], "error": {"code": "unknown_op"}}),
                    };
                    ops.lock().unwrap().push(op);
                    if writer.write_all(format!("{reply}\n").as_bytes()).is_err() {
                        return;
                    }
                }
            });
        }
    });
    port
}

#[test]
fn a_host_from_before_answers_is_not_asked_and_the_window_is_told_so() {
    let ops = Arc::new(Mutex::new(Vec::new()));
    let direct = Arc::new(Direct::default());
    direct.set(host_without_answers(Arc::clone(&ops)), "token");
    let remote = Remote::new(direct, Box::new(|| Ok(vec!["arthur".to_string()])));
    let window = Arc::new(Window::default());
    remote.attach(Arc::clone(&window) as Arc<dyn Sink>);
    remote.0.connect("arthur").unwrap();
    window.connected("arthur");
    let doc = Path::new("/home/me/a.md");
    insert(&mut remote.0.grants.lock().unwrap().open, "arthur", doc).unwrap();
    let id = identity("arthur", doc);
    let targets = remote.0.pi_targets(&id).unwrap();
    assert!(!targets[0].answers);
    remote
        .0
        .pi_send("arthur", "s1", &request("req-7", &id))
        .unwrap();
    assert_eq!(
        remote.0.pi_answer("arthur", "s1", "req-7").unwrap(),
        crate::agents::Answer::state("hostOlder")
    );
    assert!(!ops.lock().unwrap().iter().any(|op| op == "piAnswer"));
}
