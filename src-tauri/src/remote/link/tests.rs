use super::*;

fn hello(fields: Value) -> Value {
    let mut reply = json!({"v": 1, "id": 1, "version": "0.11.1", "protocols": [1], "root": "/home/me", "machine": "arthur", "maxBytes": 16777216});
    for (key, value) in fields.as_object().unwrap() {
        reply[key] = value.clone();
    }
    reply
}

fn stopped(result: Result<PathBuf, Failure>) -> Option<State> {
    match result {
        Err(Failure::Stop(state)) => Some(state),
        _ => None,
    }
}

#[test]
fn hello_is_checked_for_protocol_version_and_root() {
    assert_eq!(
        hello_reply(&hello(json!({}))).ok(),
        Some(PathBuf::from("/home/me"))
    );
    assert_eq!(
        stopped(hello_reply(&hello(json!({"protocols": [2, 3]})))),
        Some(State::TooNew {
            version: Some("0.11.1".into())
        })
    );
    assert_eq!(
        stopped(hello_reply(&hello(json!({"protocols": [0]})))),
        Some(State::TooOld {
            version: Some("0.11.1".into())
        })
    );
    assert_eq!(
        stopped(hello_reply(&hello(json!({"version": "0.10.9"})))),
        Some(State::TooOld {
            version: Some("0.10.9".into())
        })
    );
    assert_eq!(
        stopped(hello_reply(&hello(json!({"version": "nonsense"})))),
        Some(State::TooOld {
            version: Some("nonsense".into())
        })
    );
    assert!(hello_reply(&hello(json!({"version": "0.13.0-beta.1"}))).is_ok());
    assert_eq!(
        stopped(hello_reply(
            &json!({"v": 1, "id": 1, "error": {"code": "unsupported_version"}})
        )),
        Some(State::TooNew { version: None })
    );
    for retry in [
        json!({"v": 1, "id": 1, "error": {"code": "denied"}}),
        hello(json!({"root": "relative"})),
        hello(json!({"root": "/home/../etc"})),
        hello(json!({"root": null})),
    ] {
        assert!(
            matches!(hello_reply(&retry), Err(Failure::Retry(_))),
            "{retry}"
        );
    }
}

#[test]
fn versions_compare_by_number() {
    assert_eq!(version("0.11.1"), Some((0, 11, 1)));
    assert_eq!(version("1.2.3-rc.1"), Some((1, 2, 3)));
    assert_eq!(version("1.2"), None);
    assert_eq!(version("1.2.3.4"), None);
    assert!(version("0.9.10").unwrap() < version("0.10.0").unwrap());
}

#[test]
fn open_requests_are_held_to_the_command_limits() {
    let request = |fields: Value| {
        let mut message = json!({"v": 1, "id": "h1", "op": "openRequest", "path": "/home/me/a.md"});
        for (key, value) in fields.as_object().unwrap() {
            message[key] = value.clone();
        }
        open_request(message.as_object().unwrap(), false, false)
    };
    let plain = request(json!({})).unwrap();
    assert_eq!(plain.path, PathBuf::from("/home/me/a.md"));
    assert!(!plain.source && !plain.append && plain.stops.is_empty());
    let walk = request(json!({"source": true, "append": true,
        "stops": [{"find": "A", "note": "why"}, {"find": "B", "note": null}]}))
    .unwrap();
    assert!(walk.source && walk.append);
    assert_eq!(walk.stops[0].note.as_deref(), Some("why"));
    for bad in [
        json!({"path": "relative.md"}),
        json!({"path": "/home/me/../etc/a.md"}),
        json!({"path": "/home/me/page.html"}),
        json!({"path": 3}),
        json!({"source": "yes"}),
        json!({"append": true}),
        json!({"stops": [{"find": " "}]}),
        json!({"stops": [{"find": "x".repeat(301)}]}),
        json!({"stops": [{"find": "a", "note": "x".repeat(501)}]}),
        json!({"stops": vec![json!({"find": "a"}); 21]}),
        json!({"stops": "a"}),
    ] {
        assert!(request(bad.clone()).is_none(), "{bad}");
    }
}

#[test]
fn a_code_file_is_taken_only_from_a_host_that_serves_them() {
    let request = |path: &str, text_files: bool| {
        let message = json!({"v": 1, "id": "h1", "op": "openRequest", "path": path,
            "stops": [{"find": "fn serve", "note": null}]});
        open_request(message.as_object().unwrap(), text_files, false)
    };
    for path in [
        "/home/me/src/server.rs",
        "/home/me/Makefile",
        "/home/me/.gitignore",
    ] {
        assert!(request(path, false).is_none(), "{path}");
        let taken = request(path, true).unwrap();
        assert_eq!(taken.path, PathBuf::from(path));
        assert_eq!(taken.stops[0].find, "fn serve");
    }
    // A page is never taken, and the path is held to `clean` as Markdown's is.
    for path in [
        "/home/me/page.html",
        "/home/me/page.HTM",
        "/home/me/app.mdx",
        "/home/me/../etc/passwd",
        "relative.rs",
    ] {
        assert!(request(path, true).is_none(), "{path}");
    }
    assert!(request("/home/me/a.md", true).is_some());
    assert!(request("/home/me/a.md", false).is_some());

    // The list of documents waiting is held the same way.
    let list = |text_files: bool| {
        let reply = json!({"entries": [
            {"id": "a1", "path": "/home/me/a.md", "at": 3, "stopCount": 0},
            {"id": "b2", "path": "/home/me/src/server.rs", "at": 2, "stopCount": 1},
            {"id": "c3", "path": "/home/me/page.html", "at": 1, "stopCount": 0},
        ]});
        let entries =
            waiting_reply(Ok(reply.as_object().unwrap().clone()), text_files, false).unwrap();
        entries
            .into_iter()
            .map(|entry| entry.id)
            .collect::<Vec<_>>()
    };
    assert_eq!(list(false), ["a1"]);
    assert_eq!(list(true), ["a1", "b2"]);
}

#[test]
fn a_pdf_needs_its_own_capability_and_cannot_start_a_walk() {
    let mut request = json!({"path":"/home/me/paper.pdf","source":false,"append":false,"stops":[]});
    let accepted = |r: &Value, pdf| open_request(r.as_object().unwrap(), true, pdf).is_some();
    assert!(!accepted(&request, false));
    assert!(accepted(&request, true));
    request["source"] = json!(true);
    assert!(!accepted(&request, true));
    request["source"] = json!(false);
    request["stops"] = json!([{"find":"a","note":null}]);
    assert!(!accepted(&request, true));
}

#[test]
fn refusals_never_name_a_path() {
    for code in [
        "denied",
        "not_found",
        "not_supported",
        "not_text",
        "too_large",
        "too_many",
        "unwatchable",
        "withheld",
        "/home/me/secret.md",
    ] {
        assert!(!refusal(Some(code)).contains('/'));
    }
}

/// A host that answers hello with `reply`, for hosts too new or too old to build here.
fn fake(reply: Value) -> u16 {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    thread::spawn(move || {
        for stream in listener.incoming().take(4) {
            let Ok(stream) = stream else { continue };
            let mut line = String::new();
            let _ = std::io::BufRead::read_line(&mut BufReader::new(&stream), &mut line);
            let _ = (&stream).write_all(format!("{reply}\n").as_bytes());
        }
    });
    port
}

struct Quiet;
impl Events for Quiet {
    fn status(&self, _: &Status) {}
    fn changed(&self, _: &str, _: &Path) {}
    fn open_request(&self, _: &str, _: OpenRequest) -> bool {
        false
    }
    fn replaced(&self, _: &str) {}
    fn waiting(&self, _: &str, _: Option<Vec<Waiting>>) {}
}

struct To(u16);
impl Reach for To {
    fn reach(&self, _: &str, _: Option<Endpoint>) -> Result<Endpoint, Failure> {
        Ok(Endpoint {
            local: Local::Port(self.0),
            remote: self.0,
            token: "t".into(),
            forward: None,
        })
    }
}

fn settles(reply: Value) -> State {
    let link = Link::new("arthur", Arc::new(To(fake(reply))), Arc::new(Quiet));
    link.start();
    let start = Instant::now();
    while link.running() && start.elapsed() < Duration::from_secs(10) {
        thread::sleep(Duration::from_millis(20));
    }
    assert!(!link.running(), "a host too new or too old is not retried");
    link.status().state
}

#[test]
fn hosts_too_new_or_too_old_stop_the_link() {
    assert_eq!(
        settles(hello(json!({"protocols": [2], "version": "2.0.0"}))),
        State::TooNew {
            version: Some("2.0.0".into())
        }
    );
    assert_eq!(
        settles(json!({"v": 1, "id": 1, "error": {"code": "unsupported_version"}})),
        State::TooNew { version: None }
    );
    assert_eq!(
        settles(hello(json!({"version": "0.10.0"}))),
        State::TooOld {
            version: Some("0.10.0".into())
        }
    );
}

#[test]
fn stopping_a_link_ends_it_without_waiting() {
    // Nothing listens on this port, so the link keeps retrying until stopped.
    let port = {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        listener.local_addr().unwrap().port()
    };
    let link = Link::new("arthur", Arc::new(To(port)), Arc::new(Quiet));
    link.start();
    thread::sleep(Duration::from_millis(300));
    assert!(link.running());
    let start = Instant::now();
    link.stop("Disconnected.");
    assert!(start.elapsed() < Duration::from_millis(100));
    assert!(!link.running());
    assert_eq!(
        link.status().state,
        State::NotConnected {
            reason: "Disconnected.".into()
        }
    );
    assert!(link.call("ping", Map::new()).is_err());
}

#[test]
fn a_host_says_what_it_can_do_beyond_reading() {
    let names = |reply: Value| capabilities(&reply).map(str::to_string).collect::<Vec<_>>();
    assert_eq!(
        names(hello(json!({"capabilities": ["piRequests", 3, "later"]}))),
        ["piRequests", "later"]
    );
    assert!(names(hello(json!({}))).is_empty(), "0.12.6 lists none");
    assert!(names(hello(json!({"capabilities": "piRequests"}))).is_empty());
}

#[test]
fn a_host_reached_another_way_is_not_the_host_it_was() {
    let root = Path::new("/home/me");
    let rex = host_identity("arthur", root, &Local::Port(4000));
    // The same machine name and root by SSH is not the same host: what was granted through Rex is void.
    let (ours, _theirs) = UnixStream::pair().unwrap();
    let ssh = host_identity("arthur", root, &Local::pipe(ours));
    assert_ne!(rex, ssh);
    // The port of a forward is not part of it: a new forward to the same host keeps its grants.
    assert_eq!(rex, host_identity("arthur", root, &Local::Port(4001)));
    assert_ne!(
        rex,
        host_identity("arthur", Path::new("/home/you"), &Local::Port(4000))
    );
}

#[test]
fn a_pipe_is_one_connection_taken_once() {
    let (ours, _theirs) = UnixStream::pair().unwrap();
    let local = Local::pipe(ours);
    assert!(Stream::open(&local).is_ok());
    assert!(Stream::open(&local).is_err());
}

#[test]
fn cancelling_a_stalled_pdf_retires_only_its_request() {
    use std::io::BufRead;
    let (socket, peer) = UnixStream::pair().unwrap();
    peer.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
    let conn = Arc::new(Conn {
        writer: Mutex::new(Stream::Unix(socket.try_clone().unwrap())),
        stream: Stream::Unix(socket),
        pending: Mutex::new(Some(HashMap::new())),
        next: AtomicU64::new(1),
    });
    let mut reader = BufReader::new(peer);
    let mut next = || {
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        serde_json::from_str::<Value>(&line).unwrap()
    };
    let cancel = Arc::new(Cancellation::default());
    let (done, finished) = mpsc::channel();
    let transfer = {
        let conn = conn.clone();
        let cancel = cancel.clone();
        thread::spawn(move || {
            let result = conn.call_with_cancel("pdfChunk", Map::new(), CALL_WAIT, Some(&cancel));
            done.send(result).unwrap();
        })
    };
    let pdf = next();
    assert_eq!(pdf["op"], "pdfChunk");
    let ping = {
        let conn = conn.clone();
        thread::spawn(move || conn.call("ping", Map::new(), CALL_WAIT))
    };
    let other = next();
    assert_eq!(other["op"], "ping");
    let start = Instant::now();
    cancel.cancel();
    assert!(finished
        .recv_timeout(Duration::from_secs(1))
        .unwrap()
        .is_err());
    eprintln!("Cancelled stalled PDF in {:?}", start.elapsed());
    transfer.join().unwrap();
    // Simulate the receiver routing the two responses, late PDF first.
    let mut pending = conn.pending.lock().unwrap();
    let requests = pending.as_mut().unwrap();
    assert!(requests.remove(&pdf["id"].as_u64().unwrap()).is_none());
    requests
        .remove(&other["id"].as_u64().unwrap())
        .unwrap()
        .send(json!({"ok":true}))
        .unwrap();
    drop(pending);
    assert_eq!(ping.join().unwrap().unwrap()["ok"], true);
    assert!(conn
        .call_with_cancel("pdfChunk", Map::new(), CALL_WAIT, Some(&cancel))
        .is_err());
    assert!(conn.pending.lock().unwrap().as_ref().unwrap().is_empty());
}
