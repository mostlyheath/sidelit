//! Rex itself is replaced by a stand-in script at a path the test gives `Rex::at`, the way the
//! app is given the path it found.
use super::*;
use crate::remote::support::StandIn;
use std::fs;

#[test]
fn labels_are_single_safe_arguments() {
    for good in ["arthur", "zaphod.local", "my-box_2", "A"] {
        assert!(label_ok(good), "{good}");
    }
    for bad in [
        "",
        "-S",
        "--server=x",
        "a b",
        "a/b",
        "a:1",
        ".hidden",
        "arthur\n",
        &"x".repeat(65),
    ] {
        assert!(!label_ok(bad), "{bad:?}");
    }
}

#[test]
fn the_machines_rex_lists_are_read_and_bounded() {
    let rex = StandIn::new();
    rex.hosts(&["arthur", "-S", "a b", "Arthur", "zaphod"]);
    assert_eq!(rex.rex().machines().unwrap(), vec!["arthur", "zaphod"]);
    let many: Vec<String> = (0..40).map(|i| format!("m{i}")).collect();
    rex.hosts(&many.iter().map(String::as_str).collect::<Vec<_>>());
    assert_eq!(rex.rex().machines().unwrap().len(), MAX_MACHINES);

    for garbage in ["not json", "{\"hosts\": 3}", "[]", ""] {
        rex.set("hosts.json", garbage);
        assert!(rex.rex().machines().is_err(), "{garbage}");
    }
    assert!(Rex::at("/no/such/rex".into()).machines().is_err());
}

#[test]
fn oversized_slow_and_failing_answers_are_survived() {
    let rex = StandIn::new();
    let started = Instant::now();
    assert_eq!(
        rex.rex()
            .run(None, &["huge", "output"], Duration::from_secs(10))
            .err()
            .as_deref(),
        Some("Rex's answer was too long.")
    );
    assert!(rex
        .rex()
        .run(None, &["slow", "output"], Duration::from_millis(300))
        .is_err());
    assert!(started.elapsed() < Duration::from_secs(8));
    assert!(rex.rex().json(None, &["unknown"]).is_err());
}

#[test]
fn asking_reads_the_one_line_and_closes_its_pane() {
    let rex = StandIn::new();
    let token = "ab".repeat(32);
    rex.set(
        "capture.txt",
        &format!(
            "Welcome from a login profile\n{{\"v\":1,\"port\":40213,\"token\":\"{token}\",\"version\":\"0.11.1\"}}\n\n"
        ),
    );
    assert_eq!(
        rex.rex().ask("arthur", "session:s-1").unwrap(),
        Asked::Listening(Listening {
            port: 40213,
            token: token.clone(),
            version: Some("0.11.1".into())
        })
    );
    for (code, asked) in [
        ("1", Asked::NotRunning),
        ("2", Asked::TooOld),
        ("127", Asked::NotInstalled),
    ] {
        rex.set("ask.code", code);
        assert_eq!(rex.rex().ask("arthur", "session:s-1").unwrap(), asked);
    }
    rex.set("ask.code", "0");
    rex.set("capture.txt", "{\"v\":1,\"port\":0,\"token\":\"short\"}\n");
    assert!(rex.rex().ask("arthur", "session:s-1").is_err());
    let calls = rex.calls();
    assert_eq!(
        calls
            .matches("arthur|block close -s session:s-1 block:query-1")
            .count(),
        5,
        "{calls}"
    );
    assert!(calls
        .lines()
        .all(|line| line.starts_with("arthur|") && !line.contains("REX_")));
}

#[test]
fn the_listening_line_is_held_to_its_shape() {
    let token = "0f".repeat(32);
    let line = |port: &str, token: &str| {
        format!("{{\"v\":1,\"port\":{port},\"token\":\"{token}\"}}").into_bytes()
    };
    assert_eq!(listening(&line("5", &token)).unwrap().port, 5);
    assert!(listening(&line("0", &token)).is_none());
    assert!(listening(&line("70000", &token)).is_none());
    assert!(listening(&line("5", &"zz".repeat(32))).is_none());
    assert!(listening(&line("5", "ab")).is_none());
    assert!(listening(b"").is_none());
    assert!(listening(&vec![b'{'; 8192]).is_none());
}

#[test]
fn the_session_is_found_or_made_and_only_rex_ids_are_used() {
    let rex = StandIn::new();
    assert_eq!(rex.rex().session("arthur").unwrap(), "session:made-1");
    rex.set(
        "ls.json",
        r#"{"sessions":[{"session_id":"session:b-2","label":"Sidelit"},{"session_id":"session:a-1","label":"Sidelit"},{"session_id":"session:z","label":"other"}]}"#,
    );
    assert_eq!(rex.rex().session("arthur").unwrap(), "session:a-1");
    rex.set(
        "ls.json",
        r#"{"sessions":[{"session_id":"--all","label":"Sidelit"}]}"#,
    );
    assert_eq!(rex.rex().session("arthur").unwrap(), "session:made-1");
}

#[test]
fn tidying_closes_only_ended_panes_of_its_own_and_orphaned_forwards() {
    let rex = StandIn::new();
    rex.set(
        "blocks.json",
        r#"{"blocks":[
            {"block_id":"block:q","label":"sidelit-host-query","creator_name":"com.superlogical.terminal"},
            {"block_id":"block:other","label":"notes","creator_name":"com.superlogical.terminal"},
            {"block_id":"block:host","label":"sidelit-host","creator_name":"com.superlogical.terminal"}]}"#,
    );
    rex.rex().tidy("arthur", "session:s-1");
    let calls = rex.calls();
    assert!(calls.contains("block close -s session:s-1 block:q\n"));
    assert!(calls.contains("block close -s session:s-1 block:host\n"));
    assert!(!calls.contains("block:other"));
    assert!(calls.contains("forward close -s session:s-1 --orphaned"));
}

#[test]
fn a_forward_learns_its_port_and_is_stopped_cleanly() {
    let rex = StandIn::new();
    rex.set("forward.port", "45678");
    let mut forward = rex.rex().forward("arthur", "session:s-1", 40213).unwrap();
    assert_eq!(forward.port, 45678);
    assert!(forward.alive());
    assert!(rex
        .calls()
        .contains("arthur|forward new -s session:s-1 -L 0:localhost:40213"));
    let started = Instant::now();
    drop(forward);
    assert!(
        started.elapsed() < Duration::from_millis(200),
        "never blocks"
    );
    let stopped = rex.dir.path().join("stopped");
    while !stopped.exists() && started.elapsed() < Duration::from_secs(5) {
        thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(fs::read_to_string(&stopped).unwrap(), "stopped\n");
}

#[test]
fn a_forward_that_never_says_its_port_is_given_up() {
    let rex = StandIn::new();
    // An address that is not loopback is not believed.
    rex.set("forward.port", "x");
    rex.set(
        "forwards.json",
        r#"{"forwards":[{"block_id":"block:f","direction":"local","connect":"localhost:40213","listen":"0.0.0.0:5000"}]}"#,
    );
    let started = Instant::now();
    assert!(rex.rex().forward("arthur", "session:s-1", 40213).is_err());
    assert!(started.elapsed() < FORWARD_WAIT + Duration::from_secs(5));
}

#[test]
fn an_overlong_line_is_drained_not_spun_on() {
    let mut input = vec![b'x'; 10_000];
    input.extend_from_slice(b"\nlater\n");
    let mut seen = Vec::new();
    let started = Instant::now();
    drain(std::io::Cursor::new(input), |line| {
        seen.push(line);
        true
    });
    assert!(seen.is_empty());
    assert!(started.elapsed() < Duration::from_secs(1));
}

#[test]
fn logged_ports_must_be_loopback() {
    assert_eq!(
        logged_port(
            "2026/12/08 INFO  forwarding listen=127.0.0.1:43681 to=localhost:40999 via=unix:///x"
        ),
        Some(43681)
    );
    assert_eq!(logged_port("INFO forwarding listen=0.0.0.0:43681"), None);
    assert_eq!(logged_port("INFO forwarding listen=127.0.0.1:0"), None);
    assert_eq!(logged_port("INFO listen=127.0.0.1:43681"), None);
}

#[test]
fn rex_is_looked_for_where_finder_apps_miss_it() {
    let list = candidates();
    for place in ["/opt/homebrew/bin/rex", "/usr/local/bin/rex"] {
        assert!(list.contains(&PathBuf::from(place)), "{place}");
    }
    assert!(list.iter().all(|p| p.is_absolute()));
}
