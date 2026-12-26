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
    assert_eq!(SESSION, "sidelit-link");
    assert_eq!(
        rex.rex().session("arthur").unwrap(),
        ("session:made-1".into(), true)
    );
    assert!(rex
        .calls()
        .contains("arthur|new sidelit-link --window sidelit-link --json -- true"));
    rex.set(
        "ls.json",
        r#"{"sessions":[{"session_id":"session:b-2","label":"sidelit-link"},{"session_id":"session:a-1","label":"sidelit-link"},{"session_id":"session:z","label":"other"}]}"#,
    );
    assert_eq!(
        rex.rex().session("arthur").unwrap(),
        ("session:a-1".into(), false)
    );
    rex.set(
        "ls.json",
        r#"{"sessions":[{"session_id":"--all","label":"sidelit-link"}]}"#,
    );
    assert_eq!(
        rex.rex().session("arthur").unwrap(),
        ("session:made-1".into(), true)
    );
}

#[test]
fn a_session_named_sidelit_from_before_is_neither_used_nor_changed() {
    let rex = StandIn::new();
    // The person's project session, or the app's from before, which they may have renamed back.
    rex.set(
        "ls.json",
        r#"{"sessions":[{"session_id":"session:old-1","label":"Sidelit"},{"session_id":"session:case-2","label":"Sidelit-Link"},{"session_id":"session:near-3","label":"sidelit-link "}]}"#,
    );
    let (session, created) = rex.rex().session("arthur").unwrap();
    assert!(created);
    assert_eq!(session, "session:made-1");
    rex.rex().tidy("arthur", &session);
    let calls = rex.calls();
    for other in ["session:old-1", "session:case-2", "session:near-3"] {
        assert!(!calls.contains(other), "{other} touched: {calls}");
    }
    assert!(calls.contains("arthur|new sidelit-link"), "{calls}");
}

#[test]
fn the_start_script_tries_the_background_first_and_a_tab_only_for_an_older_host() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    let bin = home.join(".local/bin");
    fs::create_dir_all(&bin).unwrap();
    let run = |home: &Path| {
        let out = std::process::Command::new("/bin/sh")
            .args(["-c", START])
            .env_clear()
            .env("PATH", "/usr/bin:/bin")
            .env("HOME", home)
            .output()
            .unwrap();
        let log = fs::read_to_string(home.join("log")).unwrap_or_default();
        let _ = fs::remove_file(home.join("log"));
        (out.status.code(), log)
    };
    // Not installed: nothing else is tried.
    assert_eq!(run(home), (Some(127), String::new()));

    // A stand-in host that says, for --detach, what `code` holds; served in the pane, it says 0.
    let host = bin.join("sidelit-host");
    fs::write(
        &host,
        "#!/bin/sh\necho \"$*\" >> \"$HOME/log\"\ncase \"$*\" in *--detach*) exit \"$(cat \"$HOME/code\")\" ;; esac\nexit 0\n",
    )
    .unwrap();
    fs::set_permissions(&host, fs::Permissions::from_mode(0o755)).unwrap();
    let detach = "serve --detach --listen 127.0.0.1:0\n";
    for (code, expected) in [
        // Started in the background: the pane's program ends at once.
        ("0", (Some(0), detach.to_string())),
        // A host already runs, or it could not start: said, and not tried in the pane.
        ("1", (Some(1), detach.to_string())),
        // An older host that does not know the flag: it runs in the pane, as before.
        (
            "2",
            (Some(0), format!("{detach}serve --listen 127.0.0.1:0\n")),
        ),
    ] {
        fs::write(home.join("code"), code).unwrap();
        assert_eq!(run(home), expected, "exit {code}");
    }
}

#[test]
fn a_started_host_pane_is_closed_once_its_program_ends_and_kept_while_a_host_runs_in_it() {
    let rex = StandIn::new();
    let pane = rex.rex().start_host("arthur", "session:s-1").unwrap();
    assert_eq!(pane.as_deref(), Some("block:host-1"));
    let calls = rex.calls();
    assert!(
        calls.contains("arthur|run -s session:s-1 --label sidelit-host --focus=false --json -- sh -c PATH=\"$PATH:$HOME/.local/bin\"; sidelit-host serve --detach --listen 127.0.0.1:0;"),
        "{calls}"
    );
    // A host from before `--detach` still runs in it.
    rex.set("process.block:host-1.json", r#"{"child":{"pid":4321}}"#);
    rex.rex()
        .close_if_ended("arthur", "session:s-1", "block:host-1");
    assert!(!rex.calls().contains("block close"), "{}", rex.calls());
    // A host in the background left it.
    rex.set("process.block:host-1.json", r#"{"child":null}"#);
    rex.rex()
        .close_if_ended("arthur", "session:s-1", "block:host-1");
    assert!(rex
        .calls()
        .contains("arthur|block close -s session:s-1 block:host-1\n"));
}

#[test]
fn tidying_closes_only_ended_panes_of_its_own_and_orphaned_forwards() {
    let rex = StandIn::new();
    rex.set(
        "blocks.json",
        r#"{"blocks":[
            {"block_id":"block:q","label":"sidelit-host-query","creator_name":"com.superlogical.terminal"},
            {"block_id":"block:other","label":"notes","creator_name":"com.superlogical.terminal"},
            {"block_id":"block:host","label":"sidelit-host","creator_name":"com.superlogical.terminal"},
            {"block_id":"block:live","label":"sidelit-host","creator_name":"com.superlogical.terminal"}]}"#,
    );
    rex.set("process.block:live.json", r#"{"child":{"pid":4321}}"#);
    rex.rex().tidy("arthur", "session:s-1");
    let calls = rex.calls();
    assert!(calls.contains("block close -s session:s-1 block:q\n"));
    assert!(calls.contains("block close -s session:s-1 block:host\n"));
    assert!(!calls.contains("block:other"));
    assert!(!calls.contains("block close -s session:s-1 block:live"));
    assert!(calls.contains("forward close -s session:s-1 --orphaned"));
}

#[test]
fn a_forward_learns_its_port_and_is_stopped_cleanly() {
    let rex = StandIn::new();
    rex.set("forward.port", "45678");
    let mut forward = rex
        .rex()
        .forward("arthur", "session:s-1", true, 40213)
        .unwrap();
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
    // The stand-in's shell creates the file before echo writes the line.
    while started.elapsed() < Duration::from_secs(5)
        && !fs::read_to_string(&stopped).is_ok_and(|s| s.ends_with('\n'))
    {
        thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(fs::read_to_string(&stopped).unwrap(), "stopped\n");
}

#[test]
fn shutdown_rechecks_the_session_after_closing_only_orphaned_forwards() {
    for created in [true, false] {
        let rex = StandIn::new();
        rex.set("forward.port", "45678");
        rex.set("orphan", "");
        let mut forward = rex
            .rex()
            .forward("arthur", "session:s-1", created, 40213)
            .unwrap();
        // Closing just the pipe also exercises quit without a Rust destructor.
        drop(forward.stdin.take());
        let deadline = Instant::now() + Duration::from_secs(5);
        while forward.alive() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(20));
        }
        assert!(!forward.alive());
        let calls = rex.calls();
        let (before, after) = calls
            .split_once("arthur|forward close -s session:s-1 --orphaned\n")
            .unwrap();
        let args = format!("sid=session:s-1 created={created} target=0:localhost:40213 --json");
        assert!(before.contains(&args) && after.contains(&args));
        assert!(rex.dir.path().join("stopped").exists());
        assert!(rex.dir.path().join("closed").exists());
    }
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
    assert!(rex
        .rex()
        .forward("arthur", "session:s-1", true, 40213)
        .is_err());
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

fn command_in(folder: &Path) -> PathBuf {
    use std::os::unix::fs::PermissionsExt;
    fs::create_dir_all(folder).unwrap();
    let rex = folder.join("rex");
    fs::write(&rex, "#!/bin/sh\n").unwrap();
    fs::set_permissions(&rex, fs::Permissions::from_mode(0o755)).unwrap();
    rex
}

#[test]
fn the_search_is_the_terminals_folder_then_the_remembered_one_then_path_then_the_usual_places() {
    let list = candidates_from(
        Some("/from/rex".into()),
        Some("/remembered".into()),
        Some("/on/path:relative".into()),
        Some(Path::new("/home/me")),
    );
    let places: Vec<&str> = list.iter().map(|p| p.to_str().unwrap()).collect();
    assert_eq!(
        places,
        [
            "/from/rex/rex",
            "/remembered/rex",
            "/on/path/rex",
            "/opt/homebrew/bin/rex",
            "/usr/local/bin/rex",
            "/usr/bin/rex",
            "/home/me/.local/bin/rex",
            "/home/me/bin/rex"
        ]
    );
    // An app started from Finder has no Rex folder and a bare PATH, and still has the remembered one.
    let bare = candidates_from(
        None,
        Some("/remembered".into()),
        Some("/usr/bin:/bin".into()),
        None,
    );
    assert_eq!(bare[0], PathBuf::from("/remembered/rex"));
}

#[test]
fn a_run_in_a_rex_terminal_remembers_a_folder_finder_would_miss() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().join("home");
    let inside = dir.path().join("Rex.app/Contents/server");
    command_in(&inside);
    let nowhere = [dir.path().join("usual/rex")];
    assert_eq!(crate::integrations::rex_folder(&home), None);

    remember_folder_in(&home, &inside, &nowhere);
    assert_eq!(crate::integrations::rex_folder(&home), Some(inside.clone()));
    // The app, with nothing from the terminal, now looks there first.
    let list = candidates_from(
        None,
        crate::integrations::rex_folder(&home),
        None,
        Some(&home),
    );
    assert_eq!(
        list.iter().find(|p| executable(p)),
        Some(&inside.join("rex"))
    );

    // A server update moves the folder, and the next run follows it.
    let moved = dir.path().join("servers/2/bin");
    command_in(&moved);
    remember_folder_in(&home, &moved, &nowhere);
    assert_eq!(crate::integrations::rex_folder(&home), Some(moved));
}

#[test]
fn nothing_is_remembered_that_is_not_rex_or_that_the_usual_places_already_reach() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().join("home");
    let file = |home: &Path| crate::integrations::rex_folder(home);

    // No rex there, a rex that cannot run, a folder that is not a full path.
    let empty = dir.path().join("empty");
    fs::create_dir_all(&empty).unwrap();
    remember_folder_in(&home, &empty, &[]);
    let plain = dir.path().join("plain");
    fs::set_permissions(command_in(&plain), fs::Permissions::from_mode(0o644)).unwrap();
    remember_folder_in(&home, &plain, &[]);
    remember_folder_in(&home, Path::new("relative"), &[]);
    assert_eq!(file(&home), None);
    assert!(!home.exists(), "nothing was written");

    // The usual place has this same rex, directly or through a package manager's link.
    let cellar = dir.path().join("cellar/rex/1/bin");
    let rex = command_in(&cellar);
    let linked = dir.path().join("usual/rex");
    fs::create_dir_all(linked.parent().unwrap()).unwrap();
    std::os::unix::fs::symlink(&rex, &linked).unwrap();
    let usual = [linked];
    remember_folder_in(&home, &cellar, &usual);
    remember_folder_in(&home, &cellar, &[rex]);
    assert_eq!(file(&home), None);

    // A different rex in a usual place is not the one this terminal's server uses.
    let other = dir.path().join("other");
    command_in(&other);
    remember_folder_in(&home, &other, &usual);
    assert_eq!(file(&home), Some(other));
    // Once the usual place is the terminal's own rex again, the old folder is forgotten.
    remember_folder_in(&home, &cellar, &usual);
    assert_eq!(file(&home), None);
}

#[test]
fn the_remembered_folder_is_read_only_from_a_private_file_of_ones_own() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().join("home");
    let folder = dir.path().join("bin");
    command_in(&folder);
    remember_folder_in(&home, &folder, &[]);
    let read = || crate::integrations::rex_folder(&home);
    assert_eq!(read(), Some(folder.clone()));
    let base = if cfg!(target_os = "macos") {
        home.join("Library/Application Support/Sidelit")
    } else {
        home.join(".local/share/sidelit")
    };
    let private = base.join("integrations");
    let file = private.join("rex-folder");
    let mode =
        |path: &Path, mode| fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();

    // A folder others can enter, a file others can write, a link, and a path that is not full.
    mode(&private, 0o755);
    assert_eq!(read(), None);
    mode(&private, 0o700);
    mode(&file, 0o666);
    assert_eq!(read(), None);
    mode(&file, 0o600);
    assert_eq!(read(), Some(folder.clone()));
    let elsewhere = dir.path().join("elsewhere");
    fs::rename(&file, &elsewhere).unwrap();
    std::os::unix::fs::symlink(&elsewhere, &file).unwrap();
    assert_eq!(read(), None);
    fs::remove_file(&file).unwrap();
    fs::write(&file, "bin").unwrap();
    assert_eq!(read(), None);
    // A link where the private folder should be is not followed either.
    fs::remove_file(&file).unwrap();
    fs::rename(&private, dir.path().join("moved")).unwrap();
    std::os::unix::fs::symlink(dir.path().join("moved"), &private).unwrap();
    fs::write(
        dir.path().join("moved/rex-folder"),
        folder.to_str().unwrap(),
    )
    .unwrap();
    assert_eq!(read(), None);
}

/// Exercise Rex's Lua API, including blocks that do not appear in any window.
/// Uses a private server and no configured machine, host, or agent.
#[test]
#[ignore = "requires the rex command on PATH"]
fn real_rex_only_removes_an_empty_session_it_created() {
    struct Server(Child);
    impl Drop for Server {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    // Rex rejects a non-private XDG_RUNTIME_DIR and falls back to the user's.
    fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o700)).unwrap();
    let machine = format!("unix://{}", dir.path().join("rex.sock").display());
    let rex = Rex::at("rex".into());
    let _server = Server(
        rex.command(None)
            .args(["server", "run", "--listen", &machine])
            .env("HOME", dir.path())
            .env("XDG_RUNTIME_DIR", dir.path())
            .env("XDG_STATE_HOME", dir.path())
            .env("XDG_CONFIG_HOME", dir.path())
            .stderr(Stdio::null())
            .spawn()
            .unwrap(),
    );
    let deadline = Instant::now() + Duration::from_secs(5);
    while rex.instance(Some(&machine)).is_err() {
        assert!(Instant::now() < deadline);
        thread::sleep(Duration::from_millis(50));
    }
    let (id, created) = rex.session(&machine).unwrap();
    assert!(created);
    let sessions = || rex.json(Some(&machine), &["ls", "--json"]).unwrap()["sessions"].clone();
    let disconnect = |mut forward: Forward| {
        drop(forward.stdin.take());
        let deadline = Instant::now() + Duration::from_secs(5);
        while forward.alive() {
            assert!(Instant::now() < deadline);
            thread::sleep(Duration::from_millis(20));
        }
    };

    let owner = rex.forward(&machine, &id, true, 40213).unwrap();
    let other = rex.forward(&machine, &id, false, 40214).unwrap();
    disconnect(owner);
    assert_eq!(rex.forward_blocks(&machine, &id).unwrap().len(), 1);
    disconnect(other);
    assert_eq!(sessions()[0]["session_id"], id);

    let owner = rex.forward(&machine, &id, true, 40213).unwrap();
    assert_eq!(
        rex.run(Some(&machine), &["session", "rename", &id, "project"], CALL)
            .unwrap()
            .code,
        Some(0)
    );
    disconnect(owner);
    assert_eq!(sessions()[0]["label"], "project");

    let (fresh, created) = rex.session(&machine).unwrap();
    disconnect(rex.forward(&machine, &fresh, created, 40213).unwrap());
    assert_eq!(sessions().as_array().unwrap().len(), 1);
    assert_eq!(sessions()[0]["session_id"], id);
}
