use super::support::{place, Direct, Host, Place, Window};
use super::*;
use std::{fs, sync::atomic::Ordering, time::Instant};

fn remote(reach: Arc<dyn Reach>, listed: &[&str]) -> (Remote, Arc<Window>) {
    let listed: Vec<String> = listed.iter().map(|m| m.to_string()).collect();
    let remote = Remote::new(reach, Box::new(move || Ok(listed.clone())));
    let window = Arc::new(Window::default());
    remote.attach(Arc::clone(&window) as Arc<dyn Sink>);
    (remote, window)
}

fn connected(place: &Place) -> (Host, Arc<Direct>, Remote, Arc<Window>) {
    let host = Host::start(place);
    let direct = Arc::new(Direct::to(&host));
    let (remote, window) = remote(Arc::clone(&direct) as Arc<dyn Reach>, &["arthur"]);
    remote.0.connect("arthur").unwrap();
    window.connected("arthur");
    (host, direct, remote, window)
}

fn id(path: &Path) -> String {
    identity("arthur", path)
}

/// What remote_choose does once the person says yes.
fn choose(remote: &Remote, id: &str, folder: bool) -> String {
    let resolved = remote.0.resolve(id, folder).unwrap();
    remote.0.grant(&resolved).unwrap()
}

#[test]
fn identities_name_a_machine_and_a_clean_absolute_path() {
    assert_eq!(
        parse("remote://arthur/home/me/a.md").unwrap(),
        ("arthur".into(), PathBuf::from("/home/me/a.md"))
    );
    assert_eq!(
        parse(&identity("arthur", Path::new("/"))).unwrap().1,
        PathBuf::from("/")
    );
    for bad in [
        "/home/me/a.md",
        "remote://",
        "remote://arthur",
        "remote://-S/home",
        "remote://a b/home",
        "remote://arthur/home/../etc/passwd",
        "remote://arthur/home/./a.md",
        "remote://arthur//etc",
        "remote://arthur/home/",
        "Remote://arthur/home",
        "file:///home/me/a.md",
    ] {
        assert!(parse(bad).is_err(), "{bad}");
    }
}

#[test]
fn documents_open_read_list_and_watch_through_a_real_host() {
    let place = place();
    let root = &place.root;
    fs::create_dir(root.join("docs")).unwrap();
    fs::write(root.join("docs/b.md"), "# B\n").unwrap();
    fs::write(root.join("docs/.hidden.md"), "hidden").unwrap();
    fs::write(place.outside.join("secret.md"), "secret").unwrap();
    std::os::unix::fs::symlink(root.join("docs/b.md"), root.join("inner.md")).unwrap();
    let (_host, _, remote, window) = connected(&place);
    let r = &remote.0;
    assert_eq!(r.root("arthur").unwrap(), id(root));

    let a = id(&root.join("a.md"));
    assert_eq!(r.open(&a).unwrap_err(), NOT_GRANTED);
    assert_eq!(choose(&remote, &a, false), a);
    let opened = r.open(&a).unwrap();
    assert_eq!(opened.path, a);
    assert_eq!(opened.parent, id(root));
    assert_eq!(opened.snapshot, crate::files::text_snapshot("# A\n"));
    assert_eq!(r.read(&a, None).unwrap(), Some(opened.snapshot.clone()));
    assert_eq!(r.read(&a, Some(&opened.snapshot.hash)).unwrap(), None);

    // Folders need their own grant, which covers what is inside them.
    let docs = id(&root.join("docs"));
    assert_eq!(r.list(&docs).unwrap_err(), NOT_GRANTED);
    choose(&remote, &docs, true);
    let listing = r.list(&docs).unwrap();
    assert_eq!(
        listing.entries,
        vec![Entry {
            path: id(&root.join("docs/b.md")),
            name: "b.md".into(),
            directory: false
        }]
    );
    assert!(
        r.list(&id(root)).is_err(),
        "a folder grant is not its parent's"
    );
    assert!(r.open(&id(&root.join("docs/b.md"))).is_ok());

    // A granted name that leads somewhere else is judged where it leads.
    r.grant_path("arthur", &root.join("inner.md"), false)
        .unwrap();
    assert_eq!(
        r.open(&id(&root.join("inner.md"))).unwrap().path,
        id(&root.join("docs/b.md"))
    );
    if let Some(docs) = r.grants.lock().unwrap().folders.get_mut("arthur") {
        docs.clear();
    }
    assert_eq!(
        r.open(&id(&root.join("inner.md"))).unwrap_err(),
        NOT_GRANTED
    );

    // Outside the host's root the host itself refuses, without naming the path.
    let secret = id(&place.outside.join("secret.md"));
    let refused = r.resolve(&secret, false).unwrap_err();
    assert!(!refused.contains('/'), "{refused}");

    r.watch(&a, Some(opened.snapshot.hash.clone())).unwrap();
    fs::write(root.join("a.md"), "# A, again\n").unwrap();
    assert!(window.saw_change(&a, Duration::from_secs(5)));
    assert_eq!(r.read(&a, None).unwrap().unwrap().text, "# A, again\n");
    r.unwatch(&a).unwrap();
    window.changed.lock().unwrap().clear();
    fs::write(root.join("a.md"), "# A, thrice\n").unwrap();
    assert!(!window.saw_change(&a, Duration::from_millis(1500)));

    r.close(&a).unwrap();
    assert!(r.read(&a, None).is_err(), "closed documents are not read");
    assert!(r.watch(&a, None).is_err());
}

#[test]
fn remote_commands_refuse_local_paths_and_unlisted_machines() {
    let place = place();
    let (_host, direct, remote, _) = connected(&place);
    let local = place.root.join("a.md").to_string_lossy().into_owned();
    let r = &remote.0;
    assert!(r.open(&local).is_err());
    assert!(r.read(&local, None).is_err());
    assert!(r.list(&local).is_err());
    assert!(r.watch(&local, None).is_err());
    assert!(r.resolve(&local, false).is_err());

    // Granted and open, then the machine leaves Rex's list: nothing more is read from it.
    let a = id(&place.root.join("a.md"));
    choose(&remote, &a, false);
    r.open(&a).unwrap();
    let (other, _) = super::tests::remote(direct as Arc<dyn Reach>, &["zaphod"]);
    assert_eq!(
        other.0.connect("arthur").unwrap_err(),
        "Rex does not list that machine."
    );
    other
        .0
        .grant_path("arthur", &place.root.join("a.md"), false)
        .unwrap();
    assert_eq!(
        other.0.open(&a).unwrap_err(),
        "Rex does not list that machine."
    );
    assert!(other.0.root("arthur").is_err());
    assert!(other.0.resolve(&a, false).is_err());
}

#[test]
fn an_open_request_is_queued_then_acknowledged() {
    let place = place();
    let (_host, _, remote, window) = connected(&place);
    let run = |args: &[&str]| place.hand_over(args);
    let done = run(&["--find", "A", "--note", "why", "--", "a.md"]);
    assert_eq!(done.status.code(), Some(0));
    let a = id(&place.root.join("a.md"));
    {
        let queued = window.queued.lock().unwrap();
        assert_eq!(queued.len(), 1);
        assert_eq!(queued[0].path, PathBuf::from(&a));
        assert_eq!(queued[0].machine.as_deref(), Some("arthur"));
        assert_eq!(queued[0].stops[0].note.as_deref(), Some("why"));
        assert!(!queued[0].directory);
    }
    // The request is the grant: the window opens it without asking again.
    assert_eq!(remote.0.open(&a).unwrap().path, a);
    // An agent there handed it over, so it may be announced, by machine only, with whether the window was focused
    // before the request brought it forward.
    assert_eq!(
        *window.arrived.lock().unwrap(),
        [("arthur".to_string(), false)]
    );
    window.focused.store(true, Ordering::SeqCst);
    fs::write(place.root.join("c.md"), "# C\n").unwrap();
    assert_eq!(run(&["c.md"]).status.code(), Some(0));
    assert_eq!(
        window.arrived.lock().unwrap()[1],
        ("arthur".to_string(), true)
    );
    window.focused.store(false, Ordering::SeqCst);
    // With no notification to say so, each brought the window forward. With one, a document that arrives while
    // the window is behind another app leaves it there; one that arrives while it is focused changes nothing.
    assert_eq!(*window.forward.lock().unwrap(), [true, true]);
    window.notifies.store(true, Ordering::SeqCst);
    fs::write(place.root.join("d.md"), "# D\n").unwrap();
    assert_eq!(run(&["d.md"]).status.code(), Some(0));
    assert!(!window.forward.lock().unwrap()[2]);
    window.focused.store(true, Ordering::SeqCst);
    fs::write(place.root.join("e.md"), "# E\n").unwrap();
    assert_eq!(run(&["e.md"]).status.code(), Some(0));
    assert!(window.forward.lock().unwrap()[3]);
    window.focused.store(false, Ordering::SeqCst);
    window.notifies.store(false, Ordering::SeqCst);

    window.accept.store(false, Ordering::SeqCst);
    fs::write(place.root.join("b.md"), "# B\n").unwrap();
    let refused = run(&["b.md"]);
    assert_eq!(refused.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&refused.stderr).contains("did not accept"));
    assert_eq!(
        window.arrived.lock().unwrap().len(),
        4,
        "a refused request is not announced"
    );
    assert_eq!(
        remote.0.open(&id(&place.root.join("b.md"))).unwrap_err(),
        NOT_GRANTED,
        "a request the window never saw grants nothing"
    );
}

#[test]
fn grants_do_not_follow_a_label_to_another_host() {
    let first = place();
    let (mut host, direct, remote, window) = connected(&first);
    let a = id(&first.root.join("a.md"));
    let asked = remote.0.resolve(&a, false).unwrap();
    remote.0.grant(&asked).unwrap();
    remote.0.open(&a).unwrap();

    // The label now leads to another host, here one serving another folder.
    host.stop();
    let second = place();
    let other = Host::start(&second);
    direct.set(other.port, &other.token);
    window.reaches("arthur", Duration::from_secs(20), |s| {
        !matches!(s, State::Connected { .. })
    });
    window.connected("arthur");
    assert_eq!(remote.0.open(&a).unwrap_err(), NOT_GRANTED);
    assert!(remote.0.read(&a, None).is_err());
    // A confirmation asked of the first host does not grant on the second.
    assert!(remote.0.grant(&asked).is_err());
}

#[test]
fn connections_are_capped_however_they_are_started() {
    let labels: Vec<String> = (0..=MAX_LINKS).map(|i| format!("m{i}")).collect();
    let listed: Vec<&str> = labels.iter().map(String::as_str).collect();
    // Nothing answers, so each link keeps trying.
    let (remote, _) = remote(Arc::new(Direct::default()), &listed);
    for label in &labels[..MAX_LINKS] {
        remote.0.connect(label).unwrap();
    }
    assert!(remote.0.connect(&labels[MAX_LINKS]).is_err());
    remote.0.connect(&labels[0]).unwrap();
    remote.0.disconnect(&labels[0]);
    remote.0.connect(&labels[MAX_LINKS]).unwrap();
    assert!(
        remote.0.connect(&labels[0]).is_err(),
        "a stopped link is not restarted past the cap"
    );
    remote.shutdown();
}

#[test]
fn a_wrong_token_is_refused_and_tried_again() {
    let place = place();
    let host = Host::start(&place);
    let direct = Arc::new(Direct::default());
    direct.set(host.port, &"0".repeat(64));
    let (remote, window) = remote(Arc::clone(&direct) as Arc<dyn Reach>, &["arthur"]);
    remote.0.connect("arthur").unwrap();
    let state = window.reaches("arthur", Duration::from_secs(10), |s| {
        matches!(s, State::NotConnected { .. })
    });
    assert_eq!(
        state,
        State::NotConnected {
            reason: "The Sidelit host did not accept this Mac's token.".into()
        }
    );
    direct.set(host.port, &host.token);
    window.connected("arthur");
}

#[test]
fn a_dropped_connection_reconnects_and_rearms_its_watches() {
    let place = place();
    let (mut host, direct, remote, window) = connected(&place);
    let r = &remote.0;
    let a = id(&place.root.join("a.md"));
    choose(&remote, &a, false);
    let opened = r.open(&a).unwrap();
    r.watch(&a, Some(opened.snapshot.hash)).unwrap();

    host.stop();
    window.reaches("arthur", Duration::from_secs(20), |s| {
        !matches!(s, State::Connected { .. })
    });
    assert!(r.read(&a, None).is_err());
    // Changed while no one was watching.
    fs::write(place.root.join("a.md"), "# Changed while away\n").unwrap();
    window.changed.lock().unwrap().clear();

    let host = Host::start(&place);
    direct.set(host.port, &host.token);
    window.connected("arthur");
    assert!(
        window.saw_change(&a, Duration::from_secs(5)),
        "the watch was armed again with the last hash read"
    );
    assert_eq!(
        r.read(&a, None).unwrap().unwrap().text,
        "# Changed while away\n"
    );
    window.changed.lock().unwrap().clear();
    fs::write(place.root.join("a.md"), "# And again\n").unwrap();
    assert!(window.saw_change(&a, Duration::from_secs(5)));

    let start = Instant::now();
    remote.0.disconnect("arthur");
    assert!(start.elapsed() < Duration::from_millis(200));
    assert_eq!(
        window.last("arthur"),
        Some(State::NotConnected {
            reason: "Disconnected.".into()
        })
    );
    assert!(r.read(&a, None).is_err());
}

#[test]
fn through_a_stand_in_rex_the_host_is_found_forwarded_and_let_go() {
    let rex = super::support::StandIn::new();
    let place = place();
    let host = Host::start(&place);
    rex.hosts(&["arthur"]);
    rex.set("ask.code", "1");
    rex.set(
        "capture.txt",
        &format!(
            "{{\"v\":1,\"port\":{},\"token\":\"{}\",\"version\":\"{}\"}}\n",
            host.port,
            host.token,
            env!("CARGO_PKG_VERSION")
        ),
    );
    // The stand-in's forward is no forward at all: it names the host's own port.
    rex.set("forward.port", &host.port.to_string());
    let (remote, window) = remote(Arc::new(ThroughRex(Some(rex.program()))), &["arthur"]);
    remote.0.connect("arthur").unwrap();
    window.connected("arthur");
    let calls = rex.calls();
    assert!(calls.contains("arthur|new sidelit-link"), "{calls}");
    assert!(
        calls.contains("arthur|block close -s session:made-1 block:host-1\n"),
        "the started host's ended pane is closed: {calls}"
    );
    assert!(
        calls.contains("--label sidelit-host --focus=false --json -- sh -c"),
        "not running, so started: {calls}"
    );
    assert!(calls.contains("arthur|forward new -s session:made-1 -L 0:localhost:"));

    remote.0.disconnect("arthur");
    let stopped = rex.dir.path().join("stopped");
    let start = Instant::now();
    while !stopped.exists() && start.elapsed() < Duration::from_secs(5) {
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(stopped.exists(), "the forward was stopped with SIGTERM");
}

#[test]
fn through_a_stand_in_rex_missing_hosts_and_wrong_servers_stop_the_link() {
    let rex = super::support::StandIn::new();
    rex.hosts(&["arthur"]);
    let reach = Arc::new(ThroughRex(Some(rex.program())));
    let (remote, window) = remote(reach, &["arthur"]);

    rex.set("ask.code", "127");
    remote.0.connect("arthur").unwrap();
    window.reaches("arthur", Duration::from_secs(10), |s| {
        *s == State::NotInstalled
    });

    rex.set("ask.code", "2");
    remote.0.connect("arthur").unwrap();
    window.reaches("arthur", Duration::from_secs(10), |s| {
        *s == State::TooOld { version: None }
    });

    // Rex fell back to this Mac's own server: nothing is started there.
    rex.set("remote.json", "{\"instance_id\":\"here\"}");
    rex.set("ask.code", "1");
    remote.0.connect("arthur").unwrap();
    window.reaches(
        "arthur",
        Duration::from_secs(10),
        |s| matches!(s, State::NotConnected { reason } if reason.contains("this Mac")),
    );
    assert!(!rex.calls().contains("--label sidelit-host --focus"));

    // Rex stopped listing it.
    rex.set("remote.json", "{\"instance_id\":\"there\"}");
    rex.hosts(&["zaphod"]);
    remote.0.connect("arthur").unwrap();
    window.reaches(
        "arthur",
        Duration::from_secs(10),
        |s| matches!(s, State::NotConnected { reason } if reason.contains("no longer lists")),
    );
}

/// The whole path through the real `rex` against a real machine. Run by hand, with a Rex whose
/// `rex hosts` lists the machine, and with `sidelit-host` on that machine's login PATH or in
/// ~/.local/bin:
///
/// SIDELIT_REMOTE_MACHINE=label SIDELIT_REMOTE_DOCUMENT=/abs/path.md cargo test real_rex -- --ignored --nocapture
///
/// It refuses to run if the machine already has a session named sidelit-link, and kills the one it made.
#[test]
#[ignore]
fn real_rex_reaches_a_real_machine() {
    let machine = std::env::var("SIDELIT_REMOTE_MACHINE").expect("SIDELIT_REMOTE_MACHINE");
    let document = std::env::var("SIDELIT_REMOTE_DOCUMENT").expect("SIDELIT_REMOTE_DOCUMENT");
    let program = rex::program().expect("rex");
    let rex = Rex::at(program.clone());
    let sessions = |rex: &Rex| {
        rex.json(Some(&machine), &["ls", "--json"]).unwrap()["sessions"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|s| s["label"] == rex::SESSION)
            .map(|s| s["session_id"].as_str().unwrap().to_string())
            .collect::<Vec<_>>()
    };
    assert!(
        sessions(&rex).is_empty(),
        "{machine} already has a session named sidelit-link; not touching it"
    );
    println!("machines: {:?}", rex.machines().unwrap());
    let (remote, window) = {
        let remote = Remote::new(
            Arc::new(ThroughRex(Some(program))),
            Box::new(|| Rex::find().ok_or("no rex".to_string())?.machines()),
        );
        let window = Arc::new(Window::default());
        remote.attach(Arc::clone(&window) as Arc<dyn Sink>);
        (remote, window)
    };
    let started = Instant::now();
    remote.0.connect(&machine).unwrap();
    let state = window.reaches(&machine, Duration::from_secs(90), |s| {
        !matches!(s, State::Connecting)
            && !matches!(s, State::NotConnected { reason } if reason == "Not connected.")
    });
    println!("state after {:?}: {state:?}", started.elapsed());
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        assert!(matches!(state, State::Connected { .. }), "{state:?}");
        remote.0.root(&machine).unwrap();
        let id = identity(&machine, Path::new(&document));
        let resolved = remote.0.resolve(&id, false).unwrap();
        remote.0.grant(&resolved).unwrap();
        let opened = remote.0.open(&id).unwrap();
        println!("opened {} bytes", opened.snapshot.text.len());
        remote
            .0
            .watch(&id, Some(opened.snapshot.hash.clone()))
            .unwrap();
        fs::write(&document, format!("{}\nchanged\n", opened.snapshot.text)).unwrap();
        println!(
            "change seen through the forward: {}",
            window.saw_change(&id, Duration::from_secs(10))
        );
        fs::write(&document, &opened.snapshot.text).unwrap();
    }));
    remote.0.disconnect(&machine);
    std::thread::sleep(Duration::from_secs(2));
    let left = rex
        .json(Some(&machine), &["forward", "ls", "-A", "--json"])
        .unwrap();
    println!("forwards left after disconnecting: {left}");
    for session in sessions(&rex) {
        let killed = rex.run(Some(&machine), &["kill", &session], Duration::from_secs(15));
        println!("killed {session}: {:?}", killed.map(|o| o.code));
    }
    if let Err(panic) = result {
        std::panic::resume_unwind(panic);
    }
}

impl Window {
    /// The machine's latest list of documents waiting, once it passes `test`.
    fn waiting_reaches(
        &self,
        machine: &str,
        test: impl Fn(&[WaitingEntry]) -> bool,
    ) -> Vec<WaitingEntry> {
        let start = Instant::now();
        loop {
            let last = self
                .waiting
                .lock()
                .unwrap()
                .iter()
                .rev()
                .find(|l| l.machine == machine)
                .map(|l| l.entries.clone())
                .unwrap_or_default();
            if test(&last) {
                return last;
            }
            assert!(start.elapsed() < Duration::from_secs(10), "{last:?}");
            thread::sleep(Duration::from_millis(20));
        }
    }
}

/// Another client of the same host, as a second Mac would be.
fn other_client(host: &Host) -> std::net::TcpStream {
    use std::io::{BufRead, Write};
    let stream = std::net::TcpStream::connect(("127.0.0.1", host.port)).unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(10)))
        .unwrap();
    let mut writer = stream.try_clone().unwrap();
    writeln!(
        writer,
        "{}",
        json!({"v": 1, "id": 1, "op": "hello", "token": host.token})
    )
    .unwrap();
    let mut line = String::new();
    std::io::BufReader::new(stream)
        .read_line(&mut line)
        .unwrap();
    writer
}

#[test]
fn documents_waiting_are_listed_taken_with_their_stops_and_dismissed() {
    let place = place();
    for name in ["b.md", "c.md"] {
        fs::write(place.root.join(name), "x\n").unwrap();
    }
    let host = Host::start(&place);
    // Handed over while no app was connected: kept by the host.
    for args in [
        &["--then", "--find", "A", "--note", "why", "--", "a.md"][..],
        &["b.md"],
        &["--source", "--", "c.md"],
    ] {
        let out = place.hand_over(args);
        assert_eq!(out.status.code(), Some(0));
        assert!(String::from_utf8_lossy(&out.stderr).contains("kept for when one connects"));
    }
    let direct = Arc::new(Direct::to(&host));
    let (remote, window) = remote(Arc::clone(&direct) as Arc<dyn Reach>, &["arthur"]);
    remote.0.connect("arthur").unwrap();
    window.connected("arthur");
    let r = &remote.0;
    let (a, b, c) = (
        id(&place.root.join("a.md")),
        id(&place.root.join("b.md")),
        id(&place.root.join("c.md")),
    );
    // Rust has the list by the time the window hears the machine is connected.
    let listed = r.waiting_lists();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].machine, "arthur");
    let entries = listed[0].entries.clone();
    assert_eq!(
        entries.iter().map(|e| e.path.as_str()).collect::<Vec<_>>(),
        [&c, &b, &a]
    );
    assert_eq!(
        entries.iter().map(|e| e.walk).collect::<Vec<_>>(),
        [false, false, true]
    );
    assert!(entries.iter().all(|e| e.at > 0 && link::entry_ok(&e.id)));
    assert_eq!(window.waiting_reaches("arthur", |l| l.len() == 3), entries);
    assert!(
        window.queued.lock().unwrap().is_empty(),
        "nothing opens by itself"
    );
    assert_eq!(
        r.open(&a).unwrap_err(),
        NOT_GRANTED,
        "listing grants nothing"
    );

    // Taking one grants it as an openRequest does, and queues it with its stops, as its own
    // walkthrough.
    let entry = |path: &str| entries.iter().find(|e| e.path == path).unwrap().id.clone();
    assert_eq!(r.take("arthur", &entry(&a)).unwrap(), a);
    {
        let queued = window.queued.lock().unwrap();
        assert_eq!(queued.len(), 1);
        assert_eq!(queued[0].path, PathBuf::from(&a));
        assert_eq!(queued[0].machine.as_deref(), Some("arthur"));
        assert_eq!(queued[0].stops[0].find, "A");
        assert_eq!(queued[0].stops[0].note.as_deref(), Some("why"));
        assert!(
            !queued[0].append,
            "a kept request starts its own walkthrough"
        );
    }
    assert_eq!(r.open(&a).unwrap().path, a);
    assert!(
        window.arrived.lock().unwrap().is_empty(),
        "one the person took from the list is not announced"
    );
    window.waiting_reaches("arthur", |l| l.len() == 2);
    assert!(r
        .take("arthur", &entry(&a))
        .unwrap_err()
        .contains("no longer waiting"));
    assert!(r.take("arthur", "../a").is_err());
    assert!(r.take("zaphod", &entry(&b)).is_err());
    assert_eq!(window.queued.lock().unwrap().len(), 1);

    assert_eq!(r.dismiss("arthur", &[entry(&b)]).unwrap(), 1);
    window.waiting_reaches("arthur", |l| l.len() == 1 && l[0].path == c);
    assert_eq!(r.open(&b).unwrap_err(), NOT_GRANTED);
    assert!(r.dismiss("arthur", &[]).is_err());

    // Another Mac dismisses the last one: this one hears it.
    {
        use std::io::Write;
        let mut other = other_client(&host);
        writeln!(
            other,
            "{}",
            json!({"v": 1, "id": 2, "op": "dismiss", "entries": [entry(&c)]})
        )
        .unwrap();
        window.waiting_reaches("arthur", |l| l.is_empty());
    }
    assert!(r.waiting_lists().is_empty());

    // With the app connected a request is queued, not kept. A disconnect clears the list, and the
    // next hello brings it back.
    let out = place.hand_over(&["b.md"]);
    assert!(out.stderr.is_empty());
    assert_eq!(window.queued.lock().unwrap().len(), 2);
    remote.0.disconnect("arthur");
    window.reaches("arthur", Duration::from_secs(5), |s| {
        !matches!(s, State::Connected { .. })
    });
    let out = place.hand_over(&["c.md"]);
    assert!(String::from_utf8_lossy(&out.stderr).contains("kept"));
    remote.0.connect("arthur").unwrap();
    window.connected("arthur");
    window.waiting_reaches("arthur", |l| l.len() == 1 && l[0].path == c);
    remote.0.disconnect("arthur");
    window.waiting_reaches("arthur", |l| l.is_empty());
    assert!(r.waiting_lists().is_empty());
    // Emptied because the machine went away, which the window tells apart from a list another Mac emptied.
    let lists = window.waiting.lock().unwrap();
    let arthur: Vec<_> = lists.iter().filter(|l| l.machine == "arthur").collect();
    assert!(arthur.last().unwrap().away);
    assert!(
        arthur.iter().any(|l| l.entries.is_empty() && !l.away),
        "the dismissal from another Mac"
    );
    assert_eq!(
        serde_json::to_value(arthur.last().unwrap()).unwrap()["away"],
        true
    );
    assert!(serde_json::to_value(arthur[0])
        .unwrap()
        .get("away")
        .is_none());
}

/// A host from before the list: it answers hello, ping, and nothing else.
fn older_host() -> u16 {
    use std::io::{BufRead, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    thread::spawn(move || {
        let Ok((stream, _)) = listener.accept() else {
            return;
        };
        let mut writer = stream.try_clone().unwrap();
        for line in std::io::BufReader::new(stream).lines() {
            let Ok(line) = line else { break };
            let message: Value = serde_json::from_str(&line).unwrap_or(Value::Null);
            let id = message["id"].clone();
            let answer = match message["op"].as_str() {
                Some("hello") => json!({"v": 1, "id": id, "version": "0.11.1", "protocols": [1],
                    "root": "/home/me", "machine": "arthur", "maxBytes": 16777216}),
                Some("ping") => json!({"v": 1, "id": id, "pong": true}),
                Some(_) => json!({"v": 1, "id": id, "error": {"code": "unknown_op"}}),
                None => continue,
            };
            if writeln!(writer, "{answer}").is_err() {
                break;
            }
        }
    });
    port
}

#[test]
fn a_host_without_the_list_means_no_list() {
    let direct = Arc::new(Direct::default());
    direct.set(older_host(), "token");
    let (remote, window) = remote(Arc::clone(&direct) as Arc<dyn Reach>, &["arthur"]);
    remote.0.connect("arthur").unwrap();
    window.connected("arthur");
    assert!(remote.0.waiting_lists().is_empty());
    assert!(
        window.waiting.lock().unwrap().is_empty(),
        "nothing is said of a list that never was"
    );
    assert!(remote.0.take("arthur", "3f9a0c1d2b4e5f60").is_err());
    assert!(window.queued.lock().unwrap().is_empty());
    remote.shutdown();
}

#[test]
fn a_failed_refresh_on_a_live_link_keeps_the_last_list_and_only_a_dropped_link_is_away() {
    use std::io::{BufRead, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let (closed, closing) = std::sync::mpsc::channel::<()>();
    thread::spawn(move || {
        let Ok((stream, _)) = listener.accept() else {
            return;
        };
        let mut writer = stream.try_clone().unwrap();
        let mut asked = 0;
        for line in std::io::BufReader::new(stream.try_clone().unwrap()).lines() {
            let Ok(line) = line else { break };
            let message: Value = serde_json::from_str(&line).unwrap_or(Value::Null);
            let id = message["id"].clone();
            let answer = match message["op"].as_str() {
                Some("hello") => json!({"v": 1, "id": id, "version": "0.12.16", "protocols": [1],
                    "root": "/home/me", "machine": "arthur", "maxBytes": 16777216}),
                Some("waiting") => {
                    asked += 1;
                    match asked {
                        1 => json!({"v": 1, "id": id, "entries": [{"id": "3f9a0c1d2b4e5f60",
                            "path": "/home/me/a.md", "at": 1, "stopCount": 0}]}),
                        // The host failed to read its list, then answered with nothing readable.
                        2 => json!({"v": 1, "id": id, "error": {"code": "internal"}}),
                        _ => json!({"v": 1, "id": id, "entries": "unreadable"}),
                    }
                }
                Some("ping") => json!({"v": 1, "id": id, "pong": true}),
                Some(_) => json!({"v": 1, "id": id, "error": {"code": "unknown_op"}}),
                None => continue,
            };
            if writeln!(writer, "{answer}").is_err() {
                break;
            }
            if message["op"] == "waiting" && asked < 3 {
                writeln!(writer, "{}", json!({"v": 1, "op": "waitingChanged"})).unwrap();
            }
            if asked == 3 {
                // Then the link drops, once the test has looked.
                let _ = closing.recv_timeout(Duration::from_secs(10));
                let _ = stream.shutdown(std::net::Shutdown::Both);
                break;
            }
        }
    });
    let direct = Arc::new(Direct::default());
    direct.set(port, "token");
    let (remote, window) = remote(Arc::clone(&direct) as Arc<dyn Reach>, &["arthur"]);
    remote.0.connect("arthur").unwrap();
    window.connected("arthur");
    window.waiting_reaches("arthur", |l| l.len() == 1);
    // Both later asks failed on a link still up: the window keeps the list it has, and is told nothing.
    thread::sleep(Duration::from_millis(600));
    {
        let lists = window.waiting.lock().unwrap();
        let arthur: Vec<_> = lists.iter().filter(|l| l.machine == "arthur").collect();
        assert_eq!(arthur.len(), 1, "{arthur:?}");
        assert!(!arthur[0].away);
    }
    assert_eq!(remote.0.waiting_lists().len(), 1);
    closed.send(()).unwrap();
    window.reaches("arthur", Duration::from_secs(10), |s| {
        !matches!(s, State::Connected { .. })
    });
    window.waiting_reaches("arthur", |l| l.is_empty());
    let lists = window.waiting.lock().unwrap();
    let last = lists.iter().rev().find(|l| l.machine == "arthur").unwrap();
    assert!(last.away, "a dropped link is away");
    drop(lists);
    remote.shutdown();
}

#[test]
fn a_flood_of_changes_asks_for_the_list_a_few_times_not_once_each() {
    use std::io::{BufRead, Write};
    use std::sync::atomic::AtomicUsize;
    let asked = Arc::new(AtomicUsize::new(0));
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let counting = Arc::clone(&asked);
    thread::spawn(move || {
        let Ok((stream, _)) = listener.accept() else {
            return;
        };
        let writer = Arc::new(Mutex::new(stream.try_clone().unwrap()));
        for line in std::io::BufReader::new(stream).lines() {
            let Ok(line) = line else { break };
            let message: Value = serde_json::from_str(&line).unwrap_or(Value::Null);
            let id = message["id"].clone();
            let answer = match message["op"].as_str() {
                Some("hello") => json!({"v": 1, "id": id, "version": "0.11.1", "protocols": [1],
                    "root": "/home/me", "machine": "arthur", "maxBytes": 16777216}),
                Some("waiting") => {
                    let n = counting.fetch_add(1, Ordering::SeqCst);
                    if n == 1 {
                        // The second ask: a burst of changes arrives while it is answered slowly.
                        let mut out = writer.lock().unwrap();
                        for _ in 0..500 {
                            writeln!(out, "{}", json!({"v": 1, "op": "waitingChanged"})).unwrap();
                        }
                        thread::sleep(Duration::from_millis(200));
                    }
                    json!({"v": 1, "id": id, "entries": [{"id": format!("e{n}"),
                        "path": "/home/me/a.md", "at": 1, "stopCount": 0}]})
                }
                Some("ping") => json!({"v": 1, "id": id, "pong": true}),
                Some(_) => json!({"v": 1, "id": id, "error": {"code": "unknown_op"}}),
                None => continue,
            };
            if writeln!(writer.lock().unwrap(), "{answer}").is_err() {
                break;
            }
            if message["op"] == "waiting" && message["id"] == json!(2) {
                // After the first list, one change starts the burst.
                writeln!(
                    writer.lock().unwrap(),
                    "{}",
                    json!({"v": 1, "op": "waitingChanged"})
                )
                .unwrap();
            }
        }
    });
    let direct = Arc::new(Direct::default());
    direct.set(port, "token");
    let (remote, window) = remote(Arc::clone(&direct) as Arc<dyn Reach>, &["arthur"]);
    remote.0.connect("arthur").unwrap();
    window.connected("arthur");
    window.waiting_reaches("arthur", |l| {
        l.first().is_some_and(|e| e.id != "e0" && e.id != "e1")
    });
    thread::sleep(Duration::from_millis(500));
    let asks = asked.load(Ordering::SeqCst);
    assert!(
        (3..=5).contains(&asks),
        "asked {asks} times for 501 changes"
    );
    remote.shutdown();
}

#[test]
fn images_load_from_the_documents_folder_or_an_allowed_one_and_are_judged_here() {
    let place = place();
    let root = &place.root;
    let png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";
    let svg = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 3"><script>alert(1)</script></svg>"#;
    fs::create_dir_all(root.join("docs/charts")).unwrap();
    fs::create_dir(root.join("other")).unwrap();
    fs::write(root.join("docs/report.md"), "# Report\n").unwrap();
    fs::write(root.join("docs/charts/run.png"), png).unwrap();
    fs::write(root.join("docs/charts/photo.png"), b"\xff\xd8\xff\xe0JFIF").unwrap();
    fs::write(root.join("docs/diagram.svg"), svg).unwrap();
    fs::write(root.join("docs/png.svg"), png).unwrap();
    fs::write(root.join("docs/page.svg"), "<html><body>x</body></html>").unwrap();
    fs::write(root.join("docs/markup.png"), svg).unwrap();
    fs::write(root.join("docs/notes.txt"), "text").unwrap();
    fs::write(root.join("other/shared.png"), png).unwrap();
    fs::write(place.outside.join("secret.png"), png).unwrap();
    let link = std::os::unix::fs::symlink;
    link(root.join("other/shared.png"), root.join("docs/link.png")).unwrap();
    link(root.join("other"), root.join("docs/away")).unwrap();
    link(
        place.outside.join("secret.png"),
        root.join("docs/escape.png"),
    )
    .unwrap();
    let (_host, _, remote, _) = connected(&place);
    let r = &remote.0;
    let report = id(&root.join("docs/report.md"));
    assert_eq!(
        r.image(&report, "charts/run.png").unwrap_err(),
        "That document is not open.",
        "an image needs its document open"
    );
    choose(&remote, &report, false);
    r.open(&report).unwrap();
    let data = |bytes: &[u8], mime: &str| {
        use base64::Engine as _;
        format!(
            "data:{mime};base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        )
    };

    let run = r.image(&report, "charts/run.png").unwrap();
    assert_eq!(run.url, data(png, "image/png"));
    assert_eq!(run.size, None);
    assert_eq!(
        r.image(&report, "./charts/run.png?v=2#top").unwrap().url,
        run.url
    );
    // The bytes name the type, not the name or the host.
    assert!(r
        .image(&report, "charts/photo.png")
        .unwrap()
        .url
        .starts_with("data:image/jpeg;base64,"));
    let diagram = r.image(&report, "diagram.svg").unwrap();
    assert_eq!(diagram.url, data(svg.as_bytes(), "image/svg+xml"));
    assert_eq!(diagram.size, Some((4.0, 3.0)));
    for refused in [
        "png.svg",
        "page.svg",
        "markup.png",
        "notes.txt",
        "absent.png",
    ] {
        assert!(r.image(&report, refused).is_err(), "{refused}");
    }

    // Out of the document's folder only into a folder the person allowed, whether asked for there
    // or led there by a link.
    for reference in [
        "../other/shared.png",
        "link.png",
        "away/shared.png",
        "/etc/x.png",
    ] {
        assert_eq!(
            r.image(&report, reference).unwrap_err(),
            OUTSIDE,
            "{reference}"
        );
    }
    let secret = r.image(&report, "escape.png").unwrap_err();
    assert!(!secret.contains('/'), "{secret}");
    for reference in [
        "https://example.com/chart.png",
        "//example.com/chart.png",
        "data:image/png;base64,iVBORw0KGgo=",
        "file://example.com/home/chart.png",
    ] {
        assert!(r.image(&report, reference).is_err(), "{reference}");
    }
    choose(&remote, &id(&root.join("other")), true);
    for reference in ["../other/shared.png", "link.png", "away/shared.png"] {
        assert_eq!(
            r.image(&report, reference).unwrap().url,
            run.url,
            "{reference}"
        );
    }

    // A local path is not a document there, and a closed document lends nothing.
    let local = root.join("docs/report.md").to_string_lossy().into_owned();
    assert!(r.image(&local, "charts/run.png").is_err());
    r.close(&report).unwrap();
    assert!(r.image(&report, "charts/run.png").is_err());
}
