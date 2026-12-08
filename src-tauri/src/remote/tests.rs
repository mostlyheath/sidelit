use super::support::{place, Direct, Host, Place, Window};
use super::*;
use std::{fs, process::Command, sync::atomic::Ordering, time::Instant};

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
    let run = |args: &[&str]| {
        Command::new(&place.opener)
            .args(args)
            .current_dir(&place.root)
            .env("XDG_RUNTIME_DIR", &place.runtime)
            .output()
            .unwrap()
    };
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

    window.accept.store(false, Ordering::SeqCst);
    fs::write(place.root.join("b.md"), "# B\n").unwrap();
    let refused = run(&["b.md"]);
    assert_eq!(refused.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&refused.stderr).contains("did not accept"));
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
    assert!(calls.contains("arthur|new Sidelit"), "{calls}");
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
/// It refuses to run if the machine already has a Sidelit session, and kills the one it made.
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
        "{machine} already has a Sidelit session; not touching it"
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
