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

use super::link::{Endpoint, Failure};
struct Servers(Direct, Direct);
impl Reach for Servers {
    fn reach(
        &self,
        machine: &str,
        previous: Option<Endpoint>,
    ) -> std::result::Result<Endpoint, Failure> {
        match machine {
            "arthur" => self.0.reach(machine, previous),
            "marvin" => self.1.reach(machine, previous),
            _ => panic!("unexpected host"),
        }
    }
}

#[test]
fn two_clients_target_independent_hosts_and_grants() {
    if std::env::var_os("SIDELIT_COMPAT_HOST_BIN").is_some() {
        return;
    }
    let (a, b) = (place(), place());
    let (ha, hb) = (Host::start(&a), Host::start(&b));
    let servers = Arc::new(Servers(Direct::to(&ha), Direct::to(&hb)));
    let connect = || {
        let (remote, window) = remote(servers.clone(), &["arthur", "marvin"]);
        for machine in ["arthur", "marvin"] {
            remote.0.connect(machine).unwrap();
            window.connected(machine);
        }
        (remote, window)
    };
    let (first, w1) = connect();
    let (second, w2) = connect();
    let ids = |place: &Place| {
        let listing = place.hand_over(&["--clients"]);
        assert!(listing.status.success());
        let data: serde_json::Value = serde_json::from_slice(&listing.stdout).unwrap();
        data["clients"]
            .as_array()
            .unwrap()
            .iter()
            .map(|app| app["id"].as_str().unwrap().to_owned())
            .collect::<Vec<_>>()
    };
    let (left, right) = (ids(&a), ids(&b));
    assert_eq!((left.len(), right.len()), (2, 2));
    assert!(!b
        .hand_over(&["--to", &left[0], "--", "a.md"])
        .status
        .success());
    assert!(a
        .hand_over(&["--to", &left[0], "--", "a.md"])
        .status
        .success());
    assert!(b
        .hand_over(&["--to", &right[1], "--", "a.md"])
        .status
        .success());
    let one = id(&a.root.join("a.md"));
    let two = identity("marvin", &b.root.join("a.md"));
    assert_eq!(w1.queued.lock().unwrap().len(), 1);
    assert_eq!(w2.queued.lock().unwrap().len(), 1);
    assert_eq!(first.0.open(&two).unwrap_err(), NOT_GRANTED);
    assert_eq!(second.0.open(&one).unwrap_err(), NOT_GRANTED);
    let snapshot = first.0.open(&one).unwrap().snapshot;
    assert!(first.0.read(&one, Some(&snapshot.hash)).unwrap().is_none());
    second.0.open(&two).unwrap();
    let link = first.0.link("arthur").unwrap();
    let old = link.pinned().unwrap();
    let resolved = first.0.resolve(&one, false).unwrap();
    first.0.disconnect("arthur");
    assert!(first.0.grant(&resolved).is_err());
    assert!(!link.active(&old));
    assert!(!link.seen(&old, &a.root.join("a.md"), "late"));
    assert!(!a
        .hand_over(&["--to", &left[0], "--", "a.md"])
        .status
        .success());
    assert_eq!(w2.queued.lock().unwrap().len(), 1);
    first.shutdown();
    second.shutdown();
}

#[test]
fn two_hosts_send_binary_pdfs_to_one_client() {
    let (a, b) = (place(), place());
    let mut first = b"%PDF-1.6\n".to_vec();
    first.resize(crate::files::PDF_CHUNK * 2 + 1, 0xff);
    let second = b"%PDF-1.7\n\x80\x00";
    let pa = a.root.join("paper.PDF");
    let pb = b.root.join("paper.PDF");
    fs::write(&pa, &first).unwrap();
    fs::write(&pb, second).unwrap();
    let (ha, hb) = (Host::start(&a), Host::start(&b));
    let servers = Servers(Direct::to(&ha), Direct::to(&hb));
    let (remote, window) = remote(Arc::new(servers), &["arthur", "marvin"]);
    let r = &remote.0;
    for machine in ["arthur", "marvin"] {
        r.connect(machine).unwrap();
        window.connected(machine);
    }
    // The compatibility suite also runs us against the last release.
    if !r.link("arthur").unwrap().pinned().unwrap().pdf_files {
        assert!(std::env::var_os("SIDELIT_COMPAT_HOST_BIN").is_some());
        assert!(!a.hand_over(&["--", "paper.PDF"]).status.success());
        assert!(window.queued.lock().unwrap().is_empty());
        return;
    }
    let (one, two) = (id(&pa), identity("marvin", &pb));
    choose(&remote, &id(&a.root), true);
    assert_eq!(r.pdf(&one).unwrap_err(), NOT_GRANTED);
    assert!(a.hand_over(&["--", "paper.PDF"]).status.success());
    assert_eq!(r.pdf(&two).unwrap_err(), NOT_GRANTED);
    assert!(b.hand_over(&["--", "paper.PDF"]).status.success());
    assert_eq!(r.pdf(&two).unwrap(), second);
    assert_eq!(r.pdf(&one).unwrap(), first);
    let chunk = crate::files::PDF_CHUNK;
    let start = || {
        let transfer = r.transfers.lock().unwrap().reserve().unwrap();
        let frame = r.pdf_part(transfer, Some(one.clone()), 0).unwrap();
        assert_eq!(frame[0], 1);
        assert_eq!(&frame[1..5], &(first.len() as u32).to_le_bytes());
        assert_eq!(&frame[69..], &first[..chunk]);
        transfer
    };
    let transfer = start();
    assert_eq!(r.pdf_part(transfer, None, 2 * chunk).unwrap(), [0xff]);
    assert_eq!(
        r.pdf_part(transfer, None, chunk).unwrap(),
        first[chunk..2 * chunk]
    );
    assert!(r.pdf_part(transfer, None, chunk).is_err());
    let transfer = start();
    assert_eq!(r.pdf_part(transfer, None, 2 * chunk).unwrap(), [0xff]);
    assert!(r.pdf_part(transfer, None, 2 * chunk).is_err());
    assert!(r.pdf_part(transfer, None, chunk).is_err());
    let transfer = start();
    let replacement = a.root.join("replacement.pdf");
    fs::write(&replacement, &first).unwrap();
    fs::rename(replacement, &pa).unwrap();
    assert!(r
        .pdf_part(transfer, None, chunk)
        .unwrap_err()
        .contains("changed"));
    assert!(r.pdf_part(transfer, None, 2 * chunk).is_err());
    let transfer = start();
    r.disconnect("arthur");
    assert!(r.pdf_part(transfer, None, chunk).is_err());
    assert_eq!(r.pdf(&two).unwrap(), second);
    assert_eq!(r.open(&one).unwrap_err(), NOT_GRANTED);
    assert_eq!(r.pdf(&identity("marvin", &pa)).unwrap_err(), NOT_GRANTED);
    let queued = window.queued.lock().unwrap();
    assert_eq!(queued.len(), 2);
    assert_eq!(queued[0].path, PathBuf::from(one));
    assert_eq!(queued[1].path, PathBuf::from(two));
}

// Run explicitly, away from renderer benchmarks. The isolated host and
// desktop protocol client use loopback, with no live machines or Tauri IPC.
#[test]
#[ignore = "local PDF transfer benchmark"]
fn measure_pdf_transfer() {
    let place = place();
    let path = place.root.join("fixture.pdf");
    let (_host, _, remote, _) = connected(&place);
    let key = id(&path);
    for size in [512 * 1024, 1_479_346, 8 * 1024 * 1024] {
        let mut bytes = b"%PDF-1.7\n".to_vec();
        bytes.resize(size, 0xff);
        fs::write(&path, &bytes).unwrap();
        let result = place.hand_over(&["--", "fixture.pdf"]);
        assert!(result.status.success() && result.stderr.is_empty());
        let mut samples = Vec::new();
        for _ in 0..7 {
            let start = Instant::now();
            let received = remote.0.pdf(&key).unwrap();
            samples.push(start.elapsed());
            assert_eq!(received, bytes);
        }
        samples.sort_unstable();
        eprintln!(
            "PDF loopback: {size} bytes, {} requests, median {:?}, range {:?} to {:?}",
            size.div_ceil(crate::files::PDF_CHUNK),
            samples[3],
            samples[0],
            samples[6]
        );
    }
}

#[test]
fn a_waiting_pdf_is_granted_only_when_taken() {
    let place = place();
    let path = place.root.join("paper.pdf");
    fs::write(&path, b"%PDF-1.7").unwrap();
    let host = Host::start(&place);
    let kept = place.hand_over(&["--", "paper.pdf"]);
    assert!(kept.status.success() && !kept.stderr.is_empty());
    let (remote, window) = remote(Arc::new(Direct::to(&host)), &["arthur"]);
    let r = &remote.0;
    r.connect("arthur").unwrap();
    window.connected("arthur");
    if !r.link("arthur").unwrap().pinned().unwrap().pdf_files {
        assert!(std::env::var_os("SIDELIT_COMPAT_HOST_BIN").is_some());
        assert!(r.waiting_lists().iter().all(|list| list.entries.is_empty()));
        assert_eq!(r.pdf(&id(&path)).unwrap_err(), NOT_GRANTED);
        return;
    }
    let entry = &r.waiting_lists()[0].entries[0];
    assert_eq!(r.pdf(&id(&path)).unwrap_err(), NOT_GRANTED);
    assert_eq!(r.take("arthur", &entry.id).unwrap(), id(&path));
    assert!(window.queued.lock().unwrap()[0].chosen);
    assert_eq!(r.pdf(&id(&path)).unwrap(), b"%PDF-1.7");
    fs::remove_file(&path).unwrap();
    std::os::unix::fs::symlink(place.root.join("a.md"), &path).unwrap();
    assert!(r.pdf(&id(&path)).is_err());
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
fn an_edit_before_the_first_watch_acknowledgment_is_delivered() {
    let place = place();
    let (_host, _direct, remote, window) = connected(&place);
    let path = place.root.join("a.md");
    let a = id(&path);
    choose(&remote, &a, false);
    let old = remote.0.open(&a).unwrap().snapshot.hash;
    fs::write(&path, "# Saved before watch\n").unwrap();
    remote.0.watch(&a, Some(old.clone())).unwrap();
    assert!(window.saw_change(&a, Duration::from_secs(3)));
    let fresh = remote.0.read(&a, Some(&old)).unwrap().unwrap();
    assert_eq!(fresh.text, "# Saved before watch\n");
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

    assert!(rex
        .calls()
        .contains("sid=session:made-1 created=true --json"));

    rex.set(
        "ls.json",
        r#"{"sessions":[{"session_id":"session:borrowed","label":"sidelit-link"}]}"#,
    );
    rex.set("ask.code", "2");
    remote.0.connect("arthur").unwrap();
    window.reaches("arthur", Duration::from_secs(10), |s| {
        *s == State::TooOld { version: None }
    });

    assert!(!rex.calls().contains("do -s session:borrowed"));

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
/// Refuse a pre-existing sidelit-link and verify the app cleans up its own session.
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
    let deadline = Instant::now() + Duration::from_secs(20);
    while !sessions(&rex).is_empty() && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(250));
    }
    if let Err(panic) = result {
        std::panic::resume_unwind(panic);
    }
    assert!(
        sessions(&rex).is_empty(),
        "Rex session left after disconnect"
    );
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

/// A link the person is asked nothing about: the test fails if they would be.
trait Unasked {
    fn unasked(&self, document: &str, reference: &str) -> Result<String>;
}

impl Unasked for Inner {
    fn unasked(&self, document: &str, reference: &str) -> Result<String> {
        self.linked(document, reference, &|_, path| {
            panic!("the person was asked about {}", path.display())
        })
        .map(|id| id.expect("granted"))
    }
}

/// What `remote_linked` does and then `remote_open`: the window follows a link from an open document.
fn follow(remote: &Remote, document: &str, reference: &str) -> Result<Opened> {
    let id = remote.0.unasked(document, reference)?;
    remote.0.open(&id)
}

#[test]
fn a_code_file_an_agent_hands_over_opens_reads_and_is_watched() {
    let place = place();
    let root = &place.root;
    fs::create_dir(root.join("src")).unwrap();
    let code = root.join("src/server.rs");
    fs::write(&code, "fn serve() {}\n").unwrap();
    fs::write(root.join("notes.txt"), "kept\n").unwrap();
    fs::write(root.join("page.html"), "<p>").unwrap();
    // Handed over before any app is there: kept by the host, with its stop.
    let host = Host::start(&place);
    let kept = place.hand_over(&["--find", "kept", "--", "notes.txt"]);
    assert_eq!(kept.status.code(), Some(0));
    let direct = Arc::new(Direct::to(&host));
    let (remote, window) = remote(Arc::clone(&direct) as Arc<dyn Reach>, &["arthur"]);
    remote.0.connect("arthur").unwrap();
    window.connected("arthur");
    let r = &remote.0;

    // Listed like any other document waiting; listing grants nothing.
    let notes = id(&root.join("notes.txt"));
    let lists = r.waiting_lists();
    assert_eq!(lists.len(), 1);
    assert_eq!(lists[0].entries.len(), 1);
    assert_eq!(lists[0].entries[0].path, notes);
    assert!(lists[0].entries[0].walk);
    assert_eq!(r.open(&notes).unwrap_err(), NOT_GRANTED);
    let entry = lists[0].entries[0].id.clone();
    assert_eq!(r.take("arthur", &entry).unwrap(), notes);
    {
        let queued = window.queued.lock().unwrap();
        assert_eq!(queued.len(), 1);
        assert_eq!(queued[0].path, PathBuf::from(&notes));
        assert_eq!(queued[0].stops[0].find, "kept");
    }
    assert_eq!(r.open(&notes).unwrap().snapshot.text, "kept\n");

    // Handed over while connected: the request is the grant, with its flags.
    let done = place.hand_over(&["--source", "--find", "fn serve", "--", "src/server.rs"]);
    assert_eq!(
        done.status.code(),
        Some(0),
        "{}",
        String::from_utf8_lossy(&done.stderr)
    );
    assert!(done.stderr.is_empty());
    let server = id(&code);
    {
        let queued = window.queued.lock().unwrap();
        assert_eq!(queued.len(), 2);
        assert_eq!(queued[1].path, PathBuf::from(&server));
        assert_eq!(queued[1].machine.as_deref(), Some("arthur"));
        assert!(queued[1].source && !queued[1].directory);
        assert_eq!(queued[1].stops[0].find, "fn serve");
    }
    let opened = r.open(&server).unwrap();
    assert_eq!(opened.path, server);
    assert_eq!(opened.parent, id(&root.join("src")));
    assert_eq!(opened.snapshot.text, "fn serve() {}\n");
    assert_eq!(r.read(&server, Some(&opened.snapshot.hash)).unwrap(), None);
    r.watch(&server, Some(opened.snapshot.hash.clone()))
        .unwrap();
    fs::write(&code, "fn serve() { listen() }\n").unwrap();
    assert!(window.saw_change(&server, Duration::from_secs(10)));
    assert_eq!(
        r.read(&server, None).unwrap().unwrap().text,
        "fn serve() { listen() }\n"
    );

    // No request goes about it, to Pi there or to an agent's pane there.
    assert_eq!(r.pi_targets(&server).unwrap_err(), pi::ONLY_MARKDOWN);
    assert_eq!(
        remote.opened_document(&server).unwrap_err(),
        pi::ONLY_MARKDOWN
    );
    // Its own grant is not a folder's: the file beside it stays closed, and so does every other kind.
    fs::write(root.join("src/other.rs"), "fn other() {}\n").unwrap();
    assert_eq!(
        r.open(&id(&root.join("src/other.rs"))).unwrap_err(),
        NOT_GRANTED
    );
    // A page is refused by the command there, and by the app whatever a host says.
    let page = place.hand_over(&["page.html"]);
    assert_eq!(page.status.code(), Some(2));
    assert_eq!(window.queued.lock().unwrap().len(), 2);
    assert_eq!(
        r.open(&id(&root.join("page.html"))).unwrap_err(),
        link::refusal(Some("not_supported"))
    );
    // The person is asked only about Markdown: a code file is never opened by naming it.
    assert_eq!(
        r.resolve(&id(&root.join("src/other.rs")), false)
            .unwrap_err(),
        link::refusal(Some("not_supported"))
    );
    // A folder the person allowed is for the Markdown in it.
    choose(&remote, &id(&root.join("src")), true);
    assert_eq!(
        r.open(&id(&root.join("src/other.rs"))).unwrap_err(),
        NOT_GRANTED
    );
    remote.shutdown();
}

#[test]
fn a_linked_code_file_opens_only_under_the_images_folder_rule() {
    let place = place();
    let root = &place.root;
    fs::create_dir_all(root.join("docs/src/deep")).unwrap();
    fs::create_dir(root.join("other")).unwrap();
    fs::create_dir(root.join("docs/.ssh")).unwrap();
    fs::write(root.join("docs/report.md"), "# Report\n").unwrap();
    fs::write(root.join("docs/build.sh"), "make\n").unwrap();
    fs::write(root.join("docs/src/server.rs"), "fn serve() {}\n").unwrap();
    fs::write(root.join("docs/src/deep/mod.rs"), "mod deep;\n").unwrap();
    fs::write(root.join("docs/page.html"), "<p>").unwrap();
    fs::write(root.join("docs/blob.bin"), [0xff, 0xfe, 0x00]).unwrap();
    fs::File::create(root.join("docs/huge.log"))
        .unwrap()
        .set_len(crate::files::MAX_BYTES + 1)
        .unwrap();
    fs::write(root.join("docs/.env"), "TOKEN=1\n").unwrap();
    fs::write(root.join("docs/.ssh/config"), "Host *\n").unwrap();
    fs::write(root.join("other/shared.rs"), "fn shared() {}\n").unwrap();
    fs::write(root.join("top.rs"), "fn top() {}\n").unwrap();
    fs::write(place.outside.join("secret.rs"), "fn secret() {}\n").unwrap();
    let link = std::os::unix::fs::symlink;
    link(root.join("other/shared.rs"), root.join("docs/link.rs")).unwrap();
    link(root.join("other"), root.join("docs/away")).unwrap();
    link(place.outside.join("secret.rs"), root.join("docs/escape.rs")).unwrap();
    link(root.join("docs/page.html"), root.join("docs/page.txt")).unwrap();
    let (_host, _, remote, _) = connected(&place);
    let r = &remote.0;
    let report = id(&root.join("docs/report.md"));

    // The linking document must be open.
    assert_eq!(
        r.unasked(&report, "src/server.rs").unwrap_err(),
        "That document is not open."
    );
    choose(&remote, &report, false);
    r.open(&report).unwrap();

    // In its folder and below it, with the line and query left to the window.
    let server = id(&root.join("docs/src/server.rs"));
    assert_eq!(
        r.open(&server).unwrap_err(),
        NOT_GRANTED,
        "not before a link"
    );
    let opened = follow(&remote, &report, "src/server.rs#L42").unwrap();
    assert_eq!(opened.path, server);
    assert_eq!(opened.snapshot.text, "fn serve() {}\n");
    for (reference, name) in [
        ("build.sh", "docs/build.sh"),
        ("./src/deep/mod.rs?v=2#L1-L3", "docs/src/deep/mod.rs"),
        ("src/../build.sh", "docs/build.sh"),
    ] {
        assert_eq!(
            follow(&remote, &report, reference).unwrap().path,
            id(&root.join(name)),
            "{reference}"
        );
    }
    // Opened this way it is read and watched as any open document.
    assert!(r.read(&server, None).unwrap().is_some());
    r.watch(&server, None).unwrap();

    // Out of the document's folder only into a folder the person allowed, whether the link points there or a link
    // on that machine leads there.
    for reference in [
        "../other/shared.rs",
        "../top.rs",
        "link.rs",
        "away/shared.rs",
        "/etc/hosts",
        "%2e%2e/top.rs",
        "src/%2e%2e/%2E%2E/top.rs",
        "..\\top.rs",
    ] {
        assert_eq!(
            r.unasked(&report, reference).unwrap_err(),
            LINK_OUTSIDE,
            "{reference}"
        );
    }
    // Out of the folder the host serves, the host refuses, and the refusal names no path.
    assert_eq!(
        r.unasked(&report, "escape.rs").unwrap_err(),
        link::refusal(Some("denied"))
    );
    assert_eq!(
        r.unasked(&report, "src%2f..%2f..%2ftop.rs").unwrap_err(),
        "Invalid file path"
    );
    assert_eq!(r.open(&id(&root.join("top.rs"))).unwrap_err(), NOT_GRANTED);
    assert_eq!(
        r.open(&id(&root.join("other/shared.rs"))).unwrap_err(),
        NOT_GRANTED
    );
    // Only a code or text file opens this way: Markdown is asked about, a page is not opened, and nothing off the
    // machine is a file there. A name that leads to a page is judged by where it leads.
    for reference in [
        "page.html",
        "other.md",
        "https://example.com/server.rs",
        "//example.com/server.rs",
        "file://example.com/home/server.rs",
        "data:text/plain,hello",
    ] {
        assert!(r.unasked(&report, reference).is_err(), "{reference}");
    }
    assert_eq!(r.unasked(&report, "page.html").unwrap_err(), LINK_KIND);
    assert_eq!(
        r.unasked(&report, "page.txt").unwrap_err(),
        link::refusal(Some("not_supported"))
    );
    // The host's own refusals, in the app's words, without the path.
    for (reference, code) in [
        ("blob.bin", "not_text"),
        ("huge.log", "too_large"),
        ("absent.rs", "not_found"),
        (".env", "withheld"),
        (".ssh/config", "withheld"),
    ] {
        assert_eq!(
            r.unasked(&report, reference).unwrap_err(),
            link::refusal(Some(code)),
            "{reference}"
        );
    }
    choose(&remote, &id(&root.join("other")), true);
    for reference in ["../other/shared.rs", "link.rs", "away/shared.rs"] {
        assert_eq!(
            follow(&remote, &report, reference).unwrap().path,
            id(&root.join("other/shared.rs")),
            "{reference}"
        );
    }
    assert_eq!(r.unasked(&report, "../top.rs").unwrap_err(), LINK_OUTSIDE);

    // A code file lends nothing: a link is followed only from Markdown. Nor does a local path, another machine's
    // document, or a closed one.
    assert!(r.unasked(&server, "deep/mod.rs").is_err());
    let local = root.join("docs/report.md").to_string_lossy().into_owned();
    assert!(r.unasked(&local, "src/server.rs").is_err());
    assert!(r
        .unasked(
            &identity("zaphod", &root.join("docs/report.md")),
            "build.sh"
        )
        .is_err());
    r.close(&report).unwrap();
    assert_eq!(
        r.unasked(&report, "build.sh").unwrap_err(),
        "That document is not open."
    );
    remote.shutdown();
}

/// A stand-in host with a script: what it lists in hello, what it sends by itself once greeted, and how it answers
/// `open`. It keeps every request it was sent, and every answer to its own.
struct Scripted {
    port: u16,
    watch_reply: Arc<Mutex<Value>>,
    asked: Arc<Mutex<Vec<Value>>>,
    answered: Arc<Mutex<Vec<Value>>>,
    stream: Arc<Mutex<Option<std::net::TcpStream>>>,
}

impl Scripted {
    fn start(
        capabilities: Value,
        sends: Vec<Value>,
        waiting: Value,
        open: impl Fn(&str) -> Value + Send + 'static,
    ) -> Scripted {
        Scripted::named("arthur", capabilities, sends, waiting, open)
    }

    /// A host that says it is `machine`: another name is another host, whatever label reached it.
    fn named(
        machine: &'static str,
        capabilities: Value,
        sends: Vec<Value>,
        waiting: Value,
        open: impl Fn(&str) -> Value + Send + 'static,
    ) -> Scripted {
        use std::io::{BufRead, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let asked = Arc::new(Mutex::new(Vec::new()));
        let answered = Arc::new(Mutex::new(Vec::new()));
        let held = Arc::new(Mutex::new(None));
        let watch_reply = Arc::new(Mutex::new(json!({"watching": true})));
        let watch = watch_reply.clone();
        let (kept, heard, holds) = (Arc::clone(&asked), Arc::clone(&answered), Arc::clone(&held));
        thread::spawn(move || {
            let Ok((stream, _)) = listener.accept() else {
                return;
            };
            drop(listener);
            *holds.lock().unwrap() = Some(stream.try_clone().unwrap());
            let mut writer = stream.try_clone().unwrap();
            for line in std::io::BufReader::new(stream).lines() {
                let Ok(line) = line else { break };
                let message: Value = serde_json::from_str(&line).unwrap_or(Value::Null);
                let id = message["id"].clone();
                let Some(op) = message["op"].as_str() else {
                    heard.lock().unwrap().push(message);
                    continue;
                };
                if op != "hello" && op != "ping" {
                    kept.lock().unwrap().push(message.clone());
                }
                let mut answer = match op {
                    "hello" => json!({"version": "0.12.20", "protocols": [1], "root": "/home/me",
                        "machine": machine, "maxBytes": 16777216, "capabilities": capabilities}),
                    "ping" => json!({"pong": true}),
                    "waiting" => json!({"entries": waiting}),
                    "take" => json!({"entry": waiting[0]}),
                    "open" | "read" => open(message["path"].as_str().unwrap_or("")),
                    "watch" => watch.lock().unwrap().clone(),
                    "unwatch" => json!({"watching": false}),
                    _ => json!({"error": {"code": "unknown_op"}}),
                };
                answer["v"] = json!(1);
                answer["id"] = id;
                if writeln!(writer, "{answer}").is_err() {
                    break;
                }
                if op == "hello" {
                    for send in &sends {
                        let _ = writeln!(writer, "{send}");
                    }
                }
            }
        });
        Scripted {
            port,
            watch_reply,
            asked,
            answered,
            stream: held,
        }
    }

    /// Ends the host's one connection, as a host that was stopped does.
    fn stop(&self) {
        if let Some(stream) = self.stream.lock().unwrap().take() {
            let _ = stream.shutdown(std::net::Shutdown::Both);
        }
    }

    /// Waits until the host was sent `op` about a path ending in `name`.
    fn asked_for(&self, op: &str, name: &str) {
        let start = Instant::now();
        while !self
            .asked
            .lock()
            .unwrap()
            .iter()
            .any(|m| m["op"] == json!(op) && m["path"].as_str().is_some_and(|p| p.ends_with(name)))
        {
            assert!(
                start.elapsed() < Duration::from_secs(20),
                "no {op} of {name}"
            );
            thread::sleep(Duration::from_millis(20));
        }
    }

    /// Whether anything the host was sent names `text`.
    fn heard_of(&self, text: &str) -> bool {
        self.asked
            .lock()
            .unwrap()
            .iter()
            .any(|m| m.to_string().contains(text))
    }

    fn ops(&self) -> Vec<String> {
        self.asked
            .lock()
            .unwrap()
            .iter()
            .map(|m| m["op"].as_str().unwrap_or("").to_string())
            .collect()
    }

    /// Waits for the app's answer to the request the host sent with this id.
    fn answer_to(&self, id: &str) -> Value {
        let start = Instant::now();
        loop {
            if let Some(answer) = self
                .answered
                .lock()
                .unwrap()
                .iter()
                .find(|m| m["id"] == json!(id))
            {
                return answer.clone();
            }
            assert!(
                start.elapsed() < Duration::from_secs(10),
                "no answer to {id}"
            );
            thread::sleep(Duration::from_millis(20));
        }
    }
}

fn snapshot_of(text: &str) -> Value {
    serde_json::to_value(crate::files::text_snapshot(text)).unwrap()
}

fn scripted_remote(host: &Scripted) -> (Remote, Arc<Window>) {
    let (_, remote, window) = scripted_reach(host);
    (remote, window)
}

/// As `scripted_remote`, with the way there, so the label can be pointed at another host.
fn scripted_reach(host: &Scripted) -> (Arc<Direct>, Remote, Arc<Window>) {
    let direct = Arc::new(Direct::default());
    direct.set(host.port, "token");
    let (remote, window) = remote(Arc::clone(&direct) as Arc<dyn Reach>, &["arthur"]);
    remote.0.connect("arthur").unwrap();
    window.connected("arthur");
    (direct, remote, window)
}

/// Points the label at `next`, ends `now`, and waits for the link to be connected to `next`.
fn swap(direct: &Direct, window: &Window, now: &Scripted, next: &Scripted) {
    direct.set(next.port, "token");
    let before = window.statuses.lock().unwrap().len();
    now.stop();
    let start = Instant::now();
    loop {
        let again = window.statuses.lock().unwrap()[before..]
            .iter()
            .any(|s| s.machine == "arthur" && matches!(s.state, State::Connected { .. }));
        if again {
            return;
        }
        assert!(
            start.elapsed() < Duration::from_secs(30),
            "never connected again"
        );
        thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn a_host_without_the_capability_hands_over_and_serves_markdown_only() {
    let code = json!({"v": 1, "id": "h1", "op": "openRequest", "path": "/home/me/src/server.rs"});
    let markdown = json!({"v": 1, "id": "h2", "op": "openRequest", "path": "/home/me/a.md"});
    let waiting = json!([
        {"id": "c0de", "path": "/home/me/src/kept.rs", "at": 2, "stopCount": 0, "stops": []},
        {"id": "d0c5", "path": "/home/me/kept.md", "at": 1, "stopCount": 0},
    ]);
    // An older host lists other capabilities, or none, and by this app's rule its word for a code file is not taken.
    for capabilities in [json!(["piRequests", "piAnswers", "reviews"]), Value::Null] {
        let host = Scripted::start(
            capabilities,
            vec![code.clone(), markdown.clone()],
            waiting.clone(),
            |path| json!({"path": path, "snapshot": snapshot_of("# Report\n")}),
        );
        let (remote, window) = scripted_remote(&host);
        let r = &remote.0;
        assert_eq!(host.answer_to("h1")["error"]["code"], "refused");
        assert_eq!(host.answer_to("h2")["queued"], true);
        {
            let queued = window.queued.lock().unwrap();
            assert_eq!(queued.len(), 1);
            assert_eq!(
                queued[0].path,
                PathBuf::from("remote://arthur/home/me/a.md")
            );
        }
        let server = "remote://arthur/home/me/src/server.rs";
        assert_eq!(r.open(server).unwrap_err(), NOT_GRANTED);
        // Its list shows the Markdown only, and a code file is not taken off it by an id the window made up.
        let lists = r.waiting_lists();
        assert_eq!(lists.len(), 1);
        assert_eq!(
            lists[0]
                .entries
                .iter()
                .map(|e| e.path.as_str())
                .collect::<Vec<_>>(),
            ["remote://arthur/home/me/kept.md"]
        );
        assert_eq!(r.take("arthur", "c0de").unwrap_err(), link::UNREADABLE);
        assert_eq!(window.queued.lock().unwrap().len(), 1);
        assert_eq!(
            r.open("remote://arthur/home/me/src/kept.rs").unwrap_err(),
            NOT_GRANTED
        );
        // A link to a code file there is answered in a fixed sentence, and the host is not asked.
        let report = "remote://arthur/home/me/a.md";
        r.open(report).unwrap();
        let before = host.ops();
        assert_eq!(
            r.unasked(report, "src/server.rs").unwrap_err(),
            TEXT_TOO_OLD
        );
        assert_eq!(host.ops(), before, "nothing new is asked of an older host");
        assert_eq!(r.open(server).unwrap_err(), NOT_GRANTED);
        remote.shutdown();
    }
}

#[test]
fn a_linked_file_is_checked_before_the_host_is_asked_and_after_it_answers() {
    let waiting = json!([
        {"id": "c0de", "path": "/home/me/src/kept.rs", "at": 2, "stopCount": 1,
            "stops": [{"find": "fn kept", "note": null}]},
    ]);
    let code = json!({"v": 1, "id": "h1", "op": "openRequest", "path": "/home/me/src/server.rs"});
    let page = json!({"v": 1, "id": "h2", "op": "openRequest", "path": "/home/me/page.html"});
    let large = "x".repeat(crate::files::MAX_BYTES as usize + 1);
    let host = Scripted::start(
        json!(["textFiles"]),
        vec![code, page],
        waiting,
        move |path| match path {
            // A link on that machine leads out of the document's folder, or to a page.
            "/home/me/docs/leads-out.rs" => {
                json!({"path": "/home/me/elsewhere/secret.rs", "snapshot": snapshot_of("x")})
            }
            "/home/me/docs/leads-to-a-page.rs" => {
                json!({"path": "/home/me/docs/page.html", "snapshot": snapshot_of("x")})
            }
            // An answer past the app's own bound, one whose hash is not its text's, and one with no text.
            "/home/me/docs/large.rs" => json!({"path": path, "snapshot": snapshot_of(&large)}),
            "/home/me/docs/forged.rs" => {
                json!({"path": path, "snapshot": {"text": "x", "hash": "0".repeat(64)}})
            }
            "/home/me/docs/bytes.rs" => {
                json!({"path": path, "snapshot": {"text": [255, 254], "hash": ""}})
            }
            "/home/me/docs/binary.rs" => json!({"error": {"code": "not_text"}}),
            "/home/me/docs/big.rs" => json!({"error": {"code": "too_large"}}),
            "/home/me/docs/unclean.rs" => {
                json!({"path": "/home/me/docs/../docs/x.rs", "snapshot": snapshot_of("x")})
            }
            _ => json!({"path": path, "snapshot": snapshot_of("fn ok() {}\n")}),
        },
    );
    let (remote, window) = scripted_remote(&host);
    let r = &remote.0;
    // From a host that serves them, a code file is taken and a page still is not.
    assert_eq!(host.answer_to("h1")["queued"], true);
    assert_eq!(host.answer_to("h2")["error"]["code"], "refused");
    assert_eq!(
        window.queued.lock().unwrap()[0].path,
        PathBuf::from("remote://arthur/home/me/src/server.rs")
    );
    assert!(r.open("remote://arthur/home/me/src/server.rs").is_ok());
    // And its list shows one, which the person opens with its stops.
    assert_eq!(
        r.waiting_lists()[0].entries[0].path,
        "remote://arthur/home/me/src/kept.rs"
    );
    assert_eq!(
        r.take("arthur", "c0de").unwrap(),
        "remote://arthur/home/me/src/kept.rs"
    );
    assert_eq!(window.queued.lock().unwrap()[1].stops[0].find, "fn kept");

    let report = "remote://arthur/home/me/docs/report.md";
    r.grant_path("arthur", Path::new("/home/me/docs/report.md"), false)
        .unwrap();
    r.open(report).unwrap();
    let opens = |host: &Scripted| host.ops().iter().filter(|op| *op == "open").count();
    let before = opens(&host);
    // Outside the rule: refused before the host hears of it.
    for reference in [
        "../src/server.rs",
        "/etc/hosts",
        "../../etc/passwd",
        "page.html",
    ] {
        assert!(r.unasked(report, reference).is_err(), "{reference}");
    }
    // Written another way it is the same place: `..` percent-encoded, and `\`, which a file URL reads as `/`.
    for reference in [
        "%2e%2e/src/server.rs",
        "%2E%2e/src/server.rs",
        ".%2e/src/server.rs",
        "%2e%2e/%2e%2e/etc/passwd",
        "..\\src\\server.rs",
        "..\\..\\etc\\passwd",
        "src\\..\\..\\src\\server.rs",
    ] {
        assert_eq!(
            r.unasked(report, reference).unwrap_err(),
            LINK_OUTSIDE,
            "{reference}"
        );
    }
    // An encoded `/` is not a separator to the link, and the path it would spell is not a clean one.
    for reference in [
        "x%2f..%2f..%2fsrc%2fserver.rs",
        "%2f..%2fsrc%2fserver.rs",
        "..%2fsrc%2fserver.rs",
        "x%2F%2e%2e%2F%2e%2e%2Fsrc%2Fserver.rs",
    ] {
        assert_eq!(
            r.unasked(report, reference).unwrap_err(),
            "Invalid file path",
            "{reference}"
        );
    }
    // Nor does an image load beside a code file: it lends its folder to nothing.
    assert_eq!(
        r.image("remote://arthur/home/me/src/server.rs", "logo.png")
            .unwrap_err(),
        IMAGE_FROM
    );
    assert!(!host.ops().iter().any(|op| op == "image"));
    assert_eq!(
        r.unasked(report, "../src/server.rs").unwrap_err(),
        LINK_OUTSIDE
    );
    assert_eq!(
        opens(&host),
        before,
        "the host was asked about a file outside"
    );
    // Inside it where the link points, but not where the host says it leads: refused after, and nothing granted.
    for reference in ["leads-out.rs", "leads-to-a-page.rs"] {
        assert_eq!(
            r.unasked(report, reference).unwrap_err(),
            LINK_OUTSIDE,
            "{reference}"
        );
    }
    assert_eq!(opens(&host), before + 2);
    assert_eq!(
        r.open("remote://arthur/home/me/elsewhere/secret.rs")
            .unwrap_err(),
        NOT_GRANTED
    );
    // The text is bounded and checked here too, whatever the host sent.
    for reference in ["large.rs", "forged.rs", "bytes.rs", "unclean.rs"] {
        assert_eq!(
            r.unasked(report, reference).unwrap_err(),
            link::UNREADABLE,
            "{reference}"
        );
        let id = format!("remote://arthur/home/me/docs/{reference}");
        assert_eq!(r.open(&id).unwrap_err(), NOT_GRANTED, "{reference}");
    }
    assert_eq!(
        r.unasked(report, "binary.rs").unwrap_err(),
        link::refusal(Some("not_text"))
    );
    assert_eq!(
        r.unasked(report, "big.rs").unwrap_err(),
        link::refusal(Some("too_large"))
    );
    assert_eq!(
        r.unasked(report, "ok.rs#L3").unwrap(),
        "remote://arthur/home/me/docs/ok.rs"
    );
    assert!(r.open("remote://arthur/home/me/docs/ok.rs").is_ok());
    remote.shutdown();
}

/// What the person was asked, and what they answer.
struct Person {
    yes: bool,
    asked: Mutex<Vec<(String, PathBuf)>>,
}

impl Person {
    fn says(yes: bool) -> Person {
        Person {
            yes,
            asked: Mutex::default(),
        }
    }

    fn link(&self, r: &Inner, document: &str, reference: &str) -> Result<Option<String>> {
        r.linked(document, reference, &|machine, path| {
            self.asked
                .lock()
                .unwrap()
                .push((machine.to_string(), path.to_path_buf()));
            self.yes
        })
    }

    /// The paths asked about since the last call.
    fn heard(&self) -> Vec<String> {
        self.asked
            .lock()
            .unwrap()
            .drain(..)
            .map(|(machine, path)| format!("{machine} {}", path.display()))
            .collect()
    }
}

#[test]
fn a_link_to_a_hidden_file_is_the_persons_to_allow() {
    let host = Scripted::start(json!(["textFiles"]), vec![], json!([]), |path| match path {
        // A plain name that leads to a hidden place, and a hidden one that leads out of the folder.
        "/home/me/leads-hidden.rs" => {
            json!({"path": "/home/me/.cache/real.rs", "snapshot": snapshot_of("x")})
        }
        "/home/me/.late/out.rs" => {
            json!({"path": "/srv/out.rs", "snapshot": snapshot_of("x")})
        }
        _ => json!({"path": path, "snapshot": snapshot_of("fn ok() {}\n")}),
    });
    let (remote, _window) = scripted_remote(&host);
    let r = &remote.0;
    let opens = |host: &Scripted| host.ops().iter().filter(|op| *op == "open").count();
    // A report in the home folder, as an agent leaves one.
    let report = "remote://arthur/home/me/report.md";
    r.grant_path("arthur", Path::new("/home/me/report.md"), false)
        .unwrap();
    r.open(report).unwrap();

    // A hidden part below the document's folder: directly, nested, a hidden file's own name, written with a
    // percent-encoded dot, and where the host says a plain name leads. Each is asked about by machine and path.
    let yes = Person::says(true);
    for (reference, path) in [
        (".config/gh/hosts.yml", "/home/me/.config/gh/hosts.yml"),
        (
            ".claude/.credentials.json",
            "/home/me/.claude/.credentials.json",
        ),
        (
            "code/project/.git/config",
            "/home/me/code/project/.git/config",
        ),
        ("code/.eslintrc.json", "/home/me/code/.eslintrc.json"),
        (".bashrc", "/home/me/.bashrc"),
        ("%2econfig/tool.toml#L3", "/home/me/.config/tool.toml"),
        ("code/%2Egit/HEAD", "/home/me/code/.git/HEAD"),
        ("leads-hidden.rs", "/home/me/.cache/real.rs"),
    ] {
        let id = format!("remote://arthur{path}");
        assert_eq!(r.open(&id).unwrap_err(), NOT_GRANTED, "{reference}");
        assert_eq!(
            yes.link(r, report, reference).unwrap(),
            Some(id.clone()),
            "{reference}"
        );
        assert_eq!(yes.heard(), [format!("arthur {path}")], "{reference}");
        assert!(r.open(&id).is_ok(), "{reference}");
    }
    // Their no opens nothing and is no error, as Cancel in `remote_choose` is none.
    let no = Person::says(false);
    for (reference, path) in [
        (".ssh-notes/list.txt", "/home/me/.ssh-notes/list.txt"),
        ("code/.env.example", "/home/me/code/.env.example"),
    ] {
        assert_eq!(no.link(r, report, reference).unwrap(), None, "{reference}");
        assert_eq!(no.heard(), [format!("arthur {path}")], "{reference}");
        assert_eq!(
            r.open(&format!("remote://arthur{path}")).unwrap_err(),
            NOT_GRANTED,
            "{reference}"
        );
    }
    // Nothing hidden below the folder: no question, as before.
    for reference in [
        "code/project/main.rs",
        "notes.txt",
        "a.b/c.d/e.txt",
        "code/not.hidden./x.rs",
    ] {
        assert!(
            r.unasked(report, reference).is_ok(),
            "{reference} asked nothing"
        );
    }
    // A hidden link that leads out of the folder is refused before any question, and a yes could not grant it.
    let before = opens(&host);
    assert_eq!(
        yes.link(r, report, ".late/out.rs").unwrap_err(),
        LINK_OUTSIDE
    );
    assert_eq!(opens(&host), before + 1);
    assert!(yes.heard().is_empty());
    assert_eq!(
        r.open("remote://arthur/srv/out.rs").unwrap_err(),
        NOT_GRANTED
    );

    // The document's own folder may be hidden: its parts were the person's to open, and only what is hidden below
    // it is asked about.
    let plan = "remote://arthur/home/me/.claude/plans/plan.md";
    r.grant_path("arthur", Path::new("/home/me/.claude/plans/plan.md"), false)
        .unwrap();
    r.open(plan).unwrap();
    for reference in ["notes.txt", "sub/deep.txt", "./sub/../build.sh"] {
        assert!(r.unasked(plan, reference).is_ok(), "{reference}");
    }
    assert_eq!(
        yes.link(r, plan, ".private/keys.txt").unwrap(),
        Some("remote://arthur/home/me/.claude/plans/.private/keys.txt".into())
    );
    assert_eq!(
        yes.heard(),
        ["arthur /home/me/.claude/plans/.private/keys.txt"]
    );
    // Beside that folder is outside it, hidden or not.
    assert_eq!(
        yes.link(r, plan, "../settings.json").unwrap_err(),
        LINK_OUTSIDE
    );
    assert!(yes.heard().is_empty());

    // A folder the person allowed is theirs to have chosen too: its own parts ask nothing, from either document,
    // and what is hidden below it does.
    r.grant_path("arthur", Path::new("/home/me/.config"), true)
        .unwrap();
    assert!(r.unasked(report, ".config/app/settings.toml").is_ok());
    assert!(r.unasked(plan, "../../.config/app/other.toml").is_ok());
    assert_eq!(
        yes.link(r, plan, "../../.config/.secret/x.toml").unwrap(),
        Some("remote://arthur/home/me/.config/.secret/x.toml".into())
    );
    assert_eq!(yes.heard(), ["arthur /home/me/.config/.secret/x.toml"]);

    // A yes is not the last word: everything is checked again after it. The document closed while the question
    // was up, and nothing is granted.
    let asked = std::cell::Cell::new(0);
    let closed = r.linked(report, ".netrc-notes/a.txt", &|_, _| {
        asked.set(asked.get() + 1);
        r.close(report).unwrap();
        true
    });
    assert_eq!(asked.get(), 1);
    assert_eq!(closed.unwrap_err(), LINK_OUTSIDE);
    assert_eq!(
        r.open("remote://arthur/home/me/.netrc-notes/a.txt")
            .unwrap_err(),
        NOT_GRANTED
    );
    remote.shutdown();
}

#[test]
fn a_yes_to_a_hidden_file_grants_nothing_on_a_host_that_took_the_label_meanwhile() {
    let open = |path: &str| json!({"path": path, "snapshot": snapshot_of("x")});
    let first = Scripted::start(json!(["textFiles"]), vec![], json!([]), open);
    let other = Scripted::named("marvin", json!(["textFiles"]), vec![], json!([]), open);
    let (direct, remote, window) = scripted_reach(&first);
    let r = &remote.0;
    let report = "remote://arthur/home/me/report.md";
    r.grant_path("arthur", Path::new("/home/me/report.md"), false)
        .unwrap();
    r.open(report).unwrap();
    let answer = r.linked(report, ".config/tool.toml", &|_, _| {
        // While the question is up, the label reaches another machine, and the person opens the same report there.
        swap(&direct, &window, &first, &other);
        r.grant_path("arthur", Path::new("/home/me/report.md"), false)
            .unwrap();
        r.open(report).unwrap();
        true
    });
    assert_eq!(answer.unwrap_err(), CHANGED_WHILE_ASKING);
    assert_eq!(
        r.open("remote://arthur/home/me/.config/tool.toml")
            .unwrap_err(),
        NOT_GRANTED
    );
    assert!(!other.heard_of("tool.toml"));
    remote.shutdown();
}

#[test]
fn close_during_watch_orders_the_unwatch_after_the_acknowledgment() {
    let host = Scripted::start(
        json!([]),
        vec![],
        json!([]),
        |path| json!({"path":path, "snapshot":snapshot_of("text")}),
    );
    let (remote, _window) = scripted_remote(&host);
    let r = &remote.0;
    let id = "remote://arthur/home/me/report.md";
    r.grant_path("arthur", Path::new("/home/me/report.md"), false)
        .unwrap();
    r.open(id).unwrap();
    thread::scope(|scope| {
        let withheld = host.watch_reply.lock().unwrap();
        let watching = scope.spawn(|| r.watch(id, None));
        host.asked_for("watch", "report.md");
        let (done, closed) = std::sync::mpsc::channel();
        let closing = scope.spawn(move || done.send(r.unwatch(id)).unwrap());
        let early = closed.recv_timeout(Duration::from_millis(100));
        drop(withheld);
        watching.join().unwrap().unwrap();
        closing.join().unwrap();
        assert!(matches!(
            early,
            Err(std::sync::mpsc::RecvTimeoutError::Timeout)
        ));
        closed.recv().unwrap().unwrap();
    });
    host.asked_for("unwatch", "report.md");
    *host.watch_reply.lock().unwrap() = json!({"watching":false});
    assert!(r.watch(id, None).is_err());
    r.unwatch(id).unwrap();
    assert_eq!(host.ops().iter().filter(|op| *op == "unwatch").count(), 1);
}

#[test]
fn a_code_file_is_not_named_to_a_host_that_comes_back_older() {
    let open = |path: &str| json!({"path": path, "snapshot": snapshot_of("text\n")});
    let code = json!({"v": 1, "id": "h1", "op": "openRequest", "path": "/home/me/src/server.rs"});
    let newer = Scripted::start(json!(["textFiles"]), vec![code], json!([]), open);
    // The same machine and folder, so what was granted and opened stands; only what it serves differs.
    let older = Scripted::start(
        json!(["piRequests", "piAnswers", "reviews"]),
        vec![],
        json!([]),
        open,
    );
    let again = Scripted::start(json!(["textFiles"]), vec![], json!([]), open);
    let (direct, remote, window) = scripted_reach(&newer);
    let r = &remote.0;
    // The sentence ends as every remedy for a running host that is too old ends.
    assert!(TEXT_TOO_OLD.ends_with(THEN_STOP));
    assert!(pi::too_old("arthur").ends_with(THEN_STOP));
    assert_eq!(newer.answer_to("h1")["queued"], true);
    let server = "remote://arthur/home/me/src/server.rs";
    let report = "remote://arthur/home/me/report.md";
    r.grant_path("arthur", Path::new("/home/me/report.md"), false)
        .unwrap();
    for id in [server, report] {
        let opened = r.open(id).unwrap();
        r.watch(id, Some(opened.snapshot.hash)).unwrap();
    }
    newer.asked_for("watch", "server.rs");

    window.changed.lock().unwrap().clear();
    swap(&direct, &window, &newer, &older);
    // The Markdown's watch is armed again; the code file's is not asked for, and the window is told to read it
    // again, which is how it learns why.
    older.asked_for("watch", "report.md");
    assert!(window.saw_change(server, Duration::from_secs(5)));
    // Every way the window has of asking about it is answered here, in one fixed sentence.
    assert_eq!(r.read(server, None).unwrap_err(), TEXT_TOO_OLD);
    assert_eq!(r.watch(server, None).unwrap_err(), TEXT_TOO_OLD);
    assert_eq!(r.open(server).unwrap_err(), TEXT_TOO_OLD);
    assert_eq!(
        r.unasked(report, "src/server.rs").unwrap_err(),
        TEXT_TOO_OLD
    );
    // The Markdown beside it is read as before, and that is all the older host ever heard.
    assert!(r.read(report, None).unwrap().is_some());
    r.watch(report, None).unwrap();
    assert!(
        !older.heard_of("server.rs"),
        "an older host was sent a code file's path: {:?}",
        older.asked.lock().unwrap()
    );
    assert!(older
        .ops()
        .iter()
        .all(|op| matches!(op.as_str(), "waiting" | "watch" | "read")));

    // Updated and stopped there, the host that comes back is asked again: the watch was kept for it.
    swap(&direct, &window, &older, &again);
    again.asked_for("watch", "server.rs");
    assert_eq!(r.read(server, None).unwrap().unwrap().text, "text\n");
    r.watch(server, None).unwrap();
    remote.shutdown();
}

#[test]
fn approval_checks_the_first_open_and_reads_again_on_the_review_connection() {
    let place = place();
    let (_host, _, remote, window) = connected(&place);
    std::thread::scope(|scope| {
        let command = scope.spawn(|| place.hand_over(&["review", "--timeout", "10", "--", "a.md"]));
        let started = Instant::now();
        let review = loop {
            if let Some(request) = window.queued.lock().unwrap().pop() {
                break request.review.unwrap().id;
            }
            assert!(started.elapsed() < Duration::from_secs(5));
            std::thread::sleep(Duration::from_millis(10));
        };
        let path = place.root.join("a.md");
        let document = id(&path);
        let first = remote.0.open(&document).unwrap().snapshot;
        fs::write(&path, "# B\n").unwrap();
        assert!(window
            .reviews
            .send(&review, "approved", &[], Some(&first.hash))
            .is_err());
        let second = remote.0.open(&document).unwrap().snapshot;
        assert_ne!(first.hash, second.hash);
        assert!(window
            .reviews
            .send(&review, "approved", &[], Some(&second.hash))
            .is_err());
        fs::write(&path, &first.text).unwrap();
        window
            .reviews
            .send(&review, "approved", &[], Some(&first.hash))
            .unwrap();
        let result = command.join().unwrap();
        assert!(result.status.success());
        assert!(result.stdout.starts_with(b"# Review: approved"));
    });
}
