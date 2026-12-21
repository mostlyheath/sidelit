//! `ssh` itself is replaced by a stand-in script in the test's own folder, given to `Ssh::at` as the app is given
//! `/usr/bin/ssh`. It logs every call, one line of arguments separated by `\x1f`, and answers from files; with a
//! `remote.sh` beside it, it runs the remote command there as a login shell would, for the test that uses a real host.
use super::*;
use crate::remote::{
    support::{host_bin, place, Direct, Place, StandIn, Window},
    Remote, Routed, Sink, ThroughRex, ThroughSsh,
};
use std::{io::Read, os::unix::fs::PermissionsExt, path::Path, thread};

const STAND_IN: &str = r#"#!/bin/sh
dir=$(dirname "$0")
printf '%s\037' "$@" >> "$dir/calls"; printf '\n' >> "$dir/calls"
spec=; prev=; last=
for a in "$@"; do
  [ "$prev" = "-W" ] && spec=$a
  prev=$a; last=$a
done
if [ -n "$spec" ]; then
  if [ -f "$dir/forward.fail" ]; then cat "$dir/forward.fail" >&2; exit 255; fi
  exec python3 -I "$dir/relay.py" "${spec%%:*}" "${spec##*:}"
fi
case "$last" in
  *listening*) kind=ask ;;
  *--detach*) kind=start ;;
  *) exit 9 ;;
esac
if [ -x "$dir/remote.sh" ]; then exec "$dir/remote.sh" "$last"; fi
[ -f "$dir/$kind.out" ] && cat "$dir/$kind.out"
[ -f "$dir/$kind.err" ] && cat "$dir/$kind.err" >&2
exit "$(cat "$dir/$kind.code" 2>/dev/null || echo 0)"
"#;

const RELAY: &str = r#"import os, socket, sys, threading
host, port = sys.argv[1], int(sys.argv[2])
upstream = socket.create_connection((host, port))
def up():
    try:
        while True:
            data = os.read(0, 65536)
            if not data:
                break
            upstream.sendall(data)
    except OSError:
        pass
    os._exit(0)
threading.Thread(target=up, daemon=True).start()
try:
    while True:
        data = upstream.recv(65536)
        if not data:
            break
        os.write(1, data)
except OSError:
    pass
"#;

struct StandInSsh {
    dir: tempfile::TempDir,
}

impl StandInSsh {
    fn new() -> StandInSsh {
        let dir = tempfile::tempdir().unwrap();
        for (name, text) in [("ssh", STAND_IN), ("relay.py", RELAY)] {
            fs::write(dir.path().join(name), text).unwrap();
        }
        fs::set_permissions(dir.path().join("ssh"), fs::Permissions::from_mode(0o755)).unwrap();
        StandInSsh { dir }
    }
    fn ssh(&self) -> Ssh {
        Ssh::at(self.dir.path().join("ssh"))
    }
    fn set(&self, name: &str, text: &str) {
        fs::write(self.dir.path().join(name), text).unwrap();
    }
    fn calls(&self) -> Vec<Vec<String>> {
        fs::read_to_string(self.dir.path().join("calls"))
            .unwrap_or_default()
            .lines()
            .map(|line| line.split('\x1f').map(String::from).collect::<Vec<_>>())
            .map(|mut args| {
                args.pop();
                args
            })
            .collect()
    }
    fn waits_for(&self, name: &str) -> bool {
        let file = self.dir.path().join(name);
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(10) {
            if file.exists() {
                return true;
            }
            thread::sleep(Duration::from_millis(20));
        }
        false
    }
}

fn words(failure: Failure) -> (bool, String) {
    match failure {
        Failure::Stop(State::NotConnected { reason }) => (true, reason),
        Failure::Stop(other) => (true, format!("{other:?}")),
        Failure::Retry(reason) => (false, reason),
    }
}

const COMMON: [&str; 16] = [
    "-o",
    "BatchMode=yes",
    "-o",
    "ConnectTimeout=10",
    "-o",
    "ServerAliveInterval=15",
    "-o",
    "ServerAliveCountMax=3",
    "-o",
    "ControlMaster=no",
    "-o",
    "ControlPath=none",
    "-o",
    "RemoteCommand=none",
    "-o",
    "ForkAfterAuthentication=no",
];

#[test]
fn destinations_are_single_safe_arguments() {
    for good in [
        "myserver",
        "me@myserver",
        "my-box_2.example.com",
        "A",
        "_svc@host",
        "a.b@c-d",
    ] {
        assert!(destination_ok(good), "{good}");
        assert!(crate::remote::machine_ok(good), "{good}");
    }
    let long = "x".repeat(65);
    for bad in [
        "",
        "-oProxyCommand=touch x",
        "-S",
        "-oProxyCommand=x@host",
        "me@-host",
        "-me@host",
        "a b",
        "x;y",
        "$(id)",
        "`id`",
        "a\nb",
        "a\n",
        "ssh://host",
        "ssh://me@host:22",
        "host:22",
        "[::1]",
        "me@host:22",
        "a@b@c",
        "@host",
        "me@",
        "a/b",
        ".hidden",
        "me@.host",
        "host\0",
        "h\u{f6}st",
        "a'b",
        "a\"b",
        "a|b",
        "a&b",
        "a=b",
        long.as_str(),
    ] {
        assert!(!destination_ok(bad), "{bad:?}");
        assert!(!crate::remote::machine_ok(bad), "{bad:?}");
    }
    assert!(destination_ok(&"x".repeat(64)));
    // The shape Rex's labels have is still one.
    assert!(rex::label_ok("zaphod.local") && crate::remote::machine_ok("zaphod.local"));
}

#[test]
fn identities_keep_parsing_and_take_a_user() {
    use crate::remote::{identity, parse};
    assert_eq!(
        parse("remote://arthur/home/me/a.md").unwrap(),
        ("arthur".into(), PathBuf::from("/home/me/a.md"))
    );
    let id = identity("me@box", Path::new("/srv/report.md"));
    assert_eq!(id, "remote://me@box/srv/report.md");
    assert_eq!(
        parse(&id).unwrap(),
        ("me@box".into(), PathBuf::from("/srv/report.md"))
    );
    for bad in [
        "remote://-S@box/x.md",
        "remote://me@/x.md",
        "remote://@box/x.md",
        "remote://a@b@c/x.md",
        "remote://me@box:22/x.md",
        "remote://ssh:/x.md",
    ] {
        assert!(parse(bad).is_err(), "{bad}");
    }
}

#[test]
fn hostile_destinations_run_nothing() {
    let stand = StandInSsh::new();
    let ssh = stand.ssh();
    for bad in [
        "-oProxyCommand=touch /tmp/x",
        "a b",
        "x;y",
        "$(id)",
        "a\nb",
        "ssh://host",
        &"x".repeat(65),
    ] {
        let (stop, _) = words(ssh.ask(bad).expect_err(bad));
        assert!(stop, "{bad:?}");
        assert!(ssh.start(bad).is_err());
        assert!(ssh.forward(bad, 4000).is_err());
    }
    assert!(stand.calls().is_empty(), "no ssh process ran");
}

#[test]
fn asking_and_starting_run_exactly_these_arguments() {
    let stand = StandInSsh::new();
    let ssh = stand.ssh();
    let token = "ab".repeat(32);
    stand.set(
        "ask.out",
        &format!("Last login: today\n{{\"v\":1,\"port\":40213,\"token\":\"{token}\",\"version\":\"0.12.24\"}}\n"),
    );
    assert_eq!(
        ssh.ask("me@box").ok(),
        Some(Asked::Listening(rex::Listening {
            port: 40213,
            token,
            version: Some("0.12.24".into())
        }))
    );
    ssh.start("me@box").ok();
    let mut ask: Vec<String> = COMMON.iter().map(|s| s.to_string()).collect();
    ask.extend(["-o", "ClearAllForwardings=yes", "-T", "--", "me@box"].map(String::from));
    let mut start = ask.clone();
    ask.push(r#"exec sh -c 'PATH="$PATH:$HOME/.local/bin"; exec sidelit-host listening'"#.into());
    start.push(r#"exec sh -c 'PATH="$PATH:$HOME/.local/bin"; exec sidelit-host serve --detach --listen 127.0.0.1:0'"#.into());
    assert_eq!(stand.calls(), vec![ask, start]);
}

#[test]
fn what_the_step_exited_with_is_what_is_said() {
    let stand = StandInSsh::new();
    let ssh = stand.ssh();
    for (code, asked) in [
        ("1", Asked::NotRunning),
        ("2", Asked::TooOld),
        ("126", Asked::NotInstalled),
        ("127", Asked::NotInstalled),
    ] {
        stand.set("ask.code", code);
        assert_eq!(ssh.ask("box").ok(), Some(asked), "{code}");
    }
    // Success with nothing it can read, and codes it does not know, are retried.
    for code in ["0", "3", "9"] {
        stand.set("ask.code", code);
        assert!(!words(ssh.ask("box").err().unwrap()).0, "{code}");
    }
    // A host too old for --detach, or no host at all, stops the link with the usual words.
    for (code, expected) in [("2", "TooOld"), ("127", "NotInstalled")] {
        stand.set("start.code", code);
        let (stop, text) = words(ssh.start("box").err().unwrap());
        assert!(stop && text.starts_with(expected), "{text}");
    }
    // Any other end of the start is fine: the caller asks again.
    stand.set("start.code", "1");
    assert!(ssh.start("box").is_ok());
}

#[test]
fn ssh_failures_choose_a_fixed_sentence_and_never_pass_its_words_on() {
    let stand = StandInSsh::new();
    let ssh = stand.ssh();
    stand.set("ask.code", "255");
    for (said, stops, has) in [
        (
            "@@@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @@@ 10.9.8.7\nHost key verification failed.\n",
            true,
            "host key",
        ),
        ("Host key verification failed.", true, "host key"),
        (
            "me@10.9.8.7: Permission denied (publickey,password).",
            true,
            "password or passphrase",
        ),
        (
            "Received disconnect: Too many authentication failures",
            true,
            "password or passphrase",
        ),
        (
            "ssh: Could not resolve hostname secret-name.internal: Name or service not known",
            false,
            "could not reach",
        ),
        (
            "ssh: connect to host 10.9.8.7 port 22: Connection refused",
            false,
            "could not reach",
        ),
        ("", false, "could not reach"),
    ] {
        stand.set("ask.err", said);
        let (stop, text) = words(ssh.ask("me@box").err().unwrap());
        assert_eq!(stop, stops, "{said}");
        assert!(text.to_lowercase().contains(has), "{text}");
        for secret in ["10.9.8.7", "secret-name", "WARNING", "publickey"] {
            assert!(!text.contains(secret), "{text}");
        }
        assert!(text.contains("me@box"));
        assert!(!text.contains('/'), "no path: {text}");
    }
    // Only a bounded part of its words is read.
    stand.set(
        "ask.err",
        &format!("{}Permission denied", "x".repeat(100_000)),
    );
    let (stop, _) = words(ssh.ask("me@box").err().unwrap());
    assert!(!stop, "words past the bound are not read");
    // The same for starting.
    stand.set("start.code", "255");
    stand.set("start.err", "Permission denied (publickey).");
    assert!(words(ssh.start("me@box").err().unwrap()).0);
}

#[test]
fn a_program_that_cannot_run_is_retried() {
    let ssh = Ssh::at("/no/such/ssh".into());
    let (stop, text) = words(ssh.ask("box").err().unwrap());
    assert!(!stop && text.contains("could not reach box"));
}

#[test]
fn the_forward_is_one_w_child_whose_input_and_output_are_the_connection() {
    let stand = StandInSsh::new();
    let ssh = stand.ssh();
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let (mut forward, stream) = ssh.forward("me@box", port).ok().expect("forwarded");
    assert!(forward.alive());
    let mut expected: Vec<String> = COMMON.iter().map(|s| s.to_string()).collect();
    expected.extend(
        [
            "-o",
            "ClearAllForwardings=yes",
            "-W",
            &format!("127.0.0.1:{port}"),
            "--",
            "me@box",
        ]
        .map(String::from),
    );
    assert!(stand.waits_for("calls"));
    assert_eq!(stand.calls(), vec![expected.clone()]);
    for gone in ["-L", "-N", "-T", "ExitOnForwardFailure=yes"] {
        assert!(!expected.iter().any(|a| a == gone), "{gone}");
    }
    assert!(
        !expected.iter().any(|a| a.contains('/')),
        "no socket path: {expected:?}"
    );
    // The child ends when its owner's end closes: it reads end of file and goes by itself.
    drop(stream);
    let start = Instant::now();
    while forward.alive() && start.elapsed() < Duration::from_secs(10) {
        thread::sleep(Duration::from_millis(20));
    }
    assert!(!forward.alive(), "ssh ended when the connection closed");
}

#[test]
fn dropping_the_forward_ends_the_child_at_once() {
    let stand = StandInSsh::new();
    let ssh = stand.ssh();
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let (forward, stream) = ssh.forward("me@box", port).ok().unwrap();
    assert!(stand.waits_for("calls"));
    drop(forward);
    // The child's end of the pair closes with it, so ours reads end of file.
    stream
        .set_read_timeout(Some(Duration::from_secs(10)))
        .unwrap();
    let mut byte = [0u8; 1];
    assert_eq!((&stream).read(&mut byte).unwrap(), 0);
}

#[test]
fn a_forward_that_fails_says_why_in_fixed_words() {
    let stand = StandInSsh::new();
    let ssh = stand.ssh();
    for (said, stops, has) in [
        ("Permission denied (publickey).", true, "password or passphrase"),
        ("Host key verification failed.", true, "host key"),
        (
            "channel 0: open failed: administratively prohibited: open failed\nStdio forwarding request failed: Session open refused by peer",
            true,
            "does not allow forwarding",
        ),
        (
            "ssh: connect to host 10.9.8.7 port 22: Connection refused",
            false,
            "could not reach",
        ),
        (
            "channel 0: open failed: connect failed: Connection refused",
            false,
            "could not reach",
        ),
    ] {
        stand.set("forward.fail", said);
        let (mut forward, _stream) = ssh.forward("me@box", 4242).ok().unwrap();
        let (stop, text) = words(ssh.explain("me@box", &mut forward).expect(said));
        assert_eq!(stop, stops, "{said}");
        assert!(text.contains(has), "{text}");
        assert!(text.contains("me@box"));
        for secret in ["10.9.8.7", "publickey", "Stdio", "channel"] {
            assert!(!text.contains(secret), "{text}");
        }
    }
    // While the child still runs there is nothing to say, so the failure stays as the link saw it.
    let _ = fs::remove_file(stand.dir.path().join("forward.fail"));
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let (mut forward, _stream) = ssh.forward("me@box", port).ok().unwrap();
    assert!(ssh.explain("me@box", &mut forward).is_none());
}

fn store() -> (tempfile::TempDir, Store) {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("integrations/ssh-machines");
    (dir, Store::at(file))
}

#[test]
fn machines_are_remembered_in_a_private_file() {
    let (dir, store) = store();
    assert!(store.list().is_empty());
    store.add("me@box").unwrap();
    store.add("arthur").unwrap();
    store.add("ME@BOX").unwrap();
    assert_eq!(store.list(), vec!["me@box", "arthur"]);
    let file = dir.path().join("integrations/ssh-machines");
    assert_eq!(
        fs::metadata(&file).unwrap().permissions().mode() & 0o777,
        0o600
    );
    assert_eq!(
        fs::metadata(file.parent().unwrap())
            .unwrap()
            .permissions()
            .mode()
            & 0o777,
        0o700
    );
    assert_eq!(
        serde_json::from_slice::<Value>(&fs::read(&file).unwrap()).unwrap(),
        json!({"version": 1, "machines": ["me@box", "arthur"]})
    );
    // What the window shows is forgotten whatever case it was added in.
    assert!(store.forget("ME@Box").unwrap());
    assert!(!store.forget("me@box").unwrap());
    assert_eq!(store.list(), vec!["arthur"]);
    // No temporary file is left beside it.
    assert_eq!(fs::read_dir(file.parent().unwrap()).unwrap().count(), 1);
}

#[test]
fn at_most_sixteen_machines_are_remembered() {
    let (_dir, store) = store();
    for n in 0..16 {
        store.add(&format!("m{n}")).unwrap();
    }
    assert!(store.add("one-more").is_err());
    assert_eq!(store.list().len(), 16);
    store.add("m3").unwrap();
}

#[test]
fn what_the_file_holds_is_read_with_care() {
    let (dir, store) = store();
    let file = dir.path().join("integrations/ssh-machines");
    let folder = file.parent().unwrap();
    fs::create_dir_all(folder).unwrap();
    fs::set_permissions(folder, fs::Permissions::from_mode(0o700)).unwrap();
    let put = |text: &str| {
        let _ = fs::remove_file(&file);
        fs::write(&file, text).unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o600)).unwrap();
    };
    // Entries that are not destinations, and doubles, are left out; the rest is read.
    put(r#"{"version":1,"machines":["ok","-oProxyCommand=x","a b",3,"OK","me@box"],"extra":1}"#);
    assert_eq!(store.list(), vec!["ok", "me@box"]);
    // A newer Sidelit's file is neither read, nor written over, nor deleted.
    let newer = r#"{"version":2,"machines":["ok"],"more":true}"#;
    put(newer);
    assert!(store.list().is_empty());
    assert!(store.add("other").unwrap_err().contains("newer Sidelit"));
    assert!(store.forget("ok").is_err());
    assert_eq!(fs::read_to_string(&file).unwrap(), newer);
    // Garbage and one too large are not used, and not replaced.
    let big = format!("{{\"version\":1,\"machines\":[\"{}\"]}}", "x".repeat(9000));
    for text in ["not json", r#"{"machines":["ok"]}"#, big.as_str()] {
        put(text);
        assert!(store.list().is_empty(), "{text}");
        assert!(store.add("other").is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), text);
    }
    // A file others can read, a link, and a folder others can enter are not used.
    put(r#"{"version":1,"machines":["ok"]}"#);
    fs::set_permissions(&file, fs::Permissions::from_mode(0o644)).unwrap();
    assert!(store.list().is_empty());
    assert!(store.add("other").is_err());
    fs::remove_file(&file).unwrap();
    let elsewhere = dir.path().join("elsewhere");
    fs::write(&elsewhere, r#"{"version":1,"machines":["ok"]}"#).unwrap();
    fs::set_permissions(&elsewhere, fs::Permissions::from_mode(0o600)).unwrap();
    std::os::unix::fs::symlink(&elsewhere, &file).unwrap();
    assert!(store.list().is_empty());
    assert!(store.add("other").is_err());
    fs::remove_file(&file).unwrap();
    put(r#"{"version":1,"machines":["ok"]}"#);
    fs::set_permissions(folder, fs::Permissions::from_mode(0o755)).unwrap();
    assert!(store.list().is_empty());
}

fn remote_over(
    stand: &StandInSsh,
    rex: &StandIn,
    store: Arc<Store>,
    listed: &[&str],
) -> (Remote, Arc<Window>) {
    let listed: Vec<String> = listed.iter().map(|m| m.to_string()).collect();
    let remote = Remote::with_store(
        Arc::new(Routed {
            rex: ThroughRex(Some(rex.program())),
            ssh: ThroughSsh(stand.ssh()),
            store: Some(Arc::clone(&store)),
        }),
        Box::new(move || Ok(listed.clone())),
        Some(store),
    );
    let window = Arc::new(Window::default());
    remote.attach(Arc::clone(&window) as Arc<dyn Sink>);
    (remote, window)
}

fn arc_store() -> (tempfile::TempDir, Arc<Store>) {
    let (dir, store) = store();
    (dir, Arc::new(store))
}

#[test]
fn only_a_well_formed_new_machine_that_rex_does_not_reach_is_offered() {
    let stand = StandInSsh::new();
    let rex = StandIn::new();
    let (_dir, store) = arc_store();
    let (remote, _) = remote_over(&stand, &rex, Arc::clone(&store), &["arthur"]);
    let r = &remote.0;
    for bad in ["-oProxyCommand=x", "a b", "ssh://h", "x;y", "$(id)"] {
        assert_eq!(r.ssh_check(bad).unwrap_err(), REFUSED, "{bad}");
        assert_eq!(r.ssh_add(bad).unwrap_err(), REFUSED);
    }
    assert_eq!(
        r.ssh_check("Arthur").unwrap_err(),
        "Rex already reaches that machine."
    );
    assert_eq!(
        r.ssh_add("arthur").unwrap_err(),
        "Rex already reaches that machine."
    );
    r.ssh_check("me@box").unwrap();
    assert!(store.list().is_empty(), "checking remembers nothing");
    assert_eq!(r.ssh_add("me@box").unwrap(), "me@box");
    assert_eq!(
        r.ssh_check("ME@box").unwrap_err(),
        "That machine is already added."
    );
    assert!(stand.calls().is_empty(), "no ssh ran for any of it");
}

#[test]
fn the_list_has_rex_machines_first_then_added_ones_and_rex_wins() {
    let stand = StandInSsh::new();
    let rex = StandIn::new();
    let (_dir, store) = arc_store();
    store.add("me@box").unwrap();
    store.add("zaphod").unwrap();
    let (remote, _) = remote_over(&stand, &rex, Arc::clone(&store), &["arthur", "zaphod"]);
    let r = &remote.0;
    let all = r.machines(true).unwrap();
    let labels: Vec<&str> = all.machines.iter().map(|m| m.machine.as_str()).collect();
    assert_eq!(labels, vec!["arthur", "zaphod", "me@box"]);
    assert_eq!(all.ssh, vec!["me@box"]);
    assert_eq!(all.shadowed, vec!["zaphod"]);
    r.listed("me@box").unwrap();
    r.listed("zaphod").unwrap();
    assert!(r.listed("elsewhere").unwrap_err().contains("does not list"));

    // With Rex missing the added machines are the list; with none added that is the old error.
    let none = Remote::with_store(
        Arc::new(Direct::default()),
        Box::new(|| Err(rex::NOT_FOUND.to_string())),
        Some(Arc::clone(&store)),
    );
    let only = none.0.machines(false).unwrap();
    assert_eq!(
        only.machines
            .iter()
            .map(|m| m.machine.as_str())
            .collect::<Vec<_>>(),
        vec!["me@box", "zaphod"]
    );
    let (_empty, nothing) = arc_store();
    let one_mac = Remote::with_store(
        Arc::new(Direct::default()),
        Box::new(|| Err(rex::NOT_FOUND.to_string())),
        Some(nothing),
    );
    assert_eq!(one_mac.0.machines(false).unwrap_err(), rex::NOT_FOUND);
    assert_eq!(one_mac.0.listed("me@box").unwrap_err(), rex::NOT_FOUND);
    let plain = Remote::new(
        Arc::new(Direct::default()),
        Box::new(|| Ok(vec!["arthur".into()])),
    );
    assert_eq!(
        plain.0.listed("x").unwrap_err(),
        "Rex does not list that machine."
    );
    assert!(
        plain.0.ssh_check("me@box").is_err(),
        "a build with no store adds nothing"
    );
}

#[test]
fn a_label_rex_lists_goes_through_rex_and_never_runs_ssh() {
    let stand = StandInSsh::new();
    let rex = StandIn::new();
    rex.hosts(&["arthur"]);
    rex.set("ask.code", "127");
    let (_dir, store) = arc_store();
    store.add("arthur").unwrap();
    let (remote, window) = remote_over(&stand, &rex, store, &["arthur"]);
    remote.0.connect("arthur").unwrap();
    let state = window.reaches("arthur", Duration::from_secs(20), |s| {
        matches!(s, State::NotInstalled)
    });
    assert_eq!(state, State::NotInstalled);
    assert!(stand.calls().is_empty());
    assert!(rex.calls().contains("whoami --json"));
}

#[test]
fn forgetting_ends_the_link_and_what_was_granted() {
    let stand = StandInSsh::new();
    let rex = StandIn::new();
    stand.set("ask.code", "127");
    let (_dir, store) = arc_store();
    store.add("me@box").unwrap();
    let (remote, window) = remote_over(&stand, &rex, Arc::clone(&store), &[]);
    remote.0.connect("me@box").unwrap();
    window.reaches("me@box", Duration::from_secs(20), |s| {
        *s == State::NotInstalled
    });
    assert_eq!(
        remote.0.ssh_forget("arthur").unwrap_err(),
        "That machine was not added over SSH."
    );
    remote.0.ssh_forget("ME@Box").unwrap();
    assert!(store.list().is_empty());
    assert!(remote.0.statuses().is_empty());
    assert!(remote.0.connect("me@box").is_err());
}

struct Detached(i32);
impl Drop for Detached {
    fn drop(&mut self) {
        unsafe { libc::kill(self.0, libc::SIGTERM) };
    }
}

fn host_pid(place: &Place) -> Option<i32> {
    use std::io::{BufRead, BufReader, Write};
    let mut stream =
        std::os::unix::net::UnixStream::connect(place.runtime.join("sidelit/host.sock")).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
    stream.write_all(b"{\"v\":1,\"op\":\"status\"}\n").ok()?;
    let mut line = String::new();
    BufReader::new(stream).read_line(&mut line).ok()?;
    let status: Value = serde_json::from_str(&line).ok()?;
    status["pid"].as_i64().map(|pid| pid as i32)
}

/// The three steps for real: the stand-in `ssh` runs each remote command as a login shell would, in a test HOME, where
/// `sidelit-host` is the real host built from host/; the host is started in the background by the second step, and
/// the forward is `ssh -W`, relayed by the stand-in to the host's port. The host is ended by its own pid.
#[test]
fn a_machine_added_over_ssh_opens_a_document_through_a_real_host() {
    let stand = StandInSsh::new();
    let rex = StandIn::new();
    let (_dir, store) = arc_store();
    store.add("me@box").unwrap();
    let (remote, window) = remote_over(&stand, &rex, store, &[]);
    exercise_host(&stand, remote, window);
}

#[test]
#[cfg(not(feature = "desktop-test"))]
fn disabled_rex_is_never_invoked_for_ssh_handoffs_or_agent_discovery() {
    // Isolate HOME, executable lookup and the process-wide startup choice.
    const CHILD: &str = "SIDELIT_TEST_REX_OFF";
    if std::env::var_os(CHILD).is_none() {
        let home = tempfile::tempdir().unwrap();
        let file = crate::integrations::rex_preference_file(home.path());
        crate::integrations::private_folder(file.parent().unwrap()).unwrap();
        fs::write(&file, br#"{"version":1,"enabled":false}"#).unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o600)).unwrap();
        let rex = StandIn::new();
        rex.hosts(&["arthur"]);
        let mut dirs = vec![rex.dir.path().to_owned()];
        dirs.extend(std::env::split_paths(&std::env::var_os("PATH").unwrap()));
        let output = Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                std::thread::current().name().unwrap(),
                "--nocapture",
            ])
            .env(CHILD, "1")
            .env("HOME", home.path())
            .env("SIDELIT_COMPAT_HOST_BIN", host_bin())
            .env("REX_BIN_DIR", rex.dir.path())
            .env("PATH", std::env::join_paths(dirs).unwrap())
            .output()
            .unwrap();
        assert!(
            output.status.success() && String::from_utf8_lossy(&output.stdout).contains("1 passed"),
            "{output:?}"
        );
        assert!(rex.calls().is_empty());
        assert!(crate::integrations::rex_folder(home.path()).is_none());
        return;
    }

    assert!(!rex::preference::active());
    rex::remember_folder();
    assert!(rex::Rex::find().is_none());
    assert!(!crate::agents::rex_available());
    let pi = crate::agents::tests::StandIn::start("independent", json!({}), 0);
    assert!(crate::agents::discover_targets(Some("/repo".into()))
        .iter()
        .any(|t| t.id == pi.id && t.connected));
    let stand = StandInSsh::new();
    let remote = Remote::with_ssh(stand.ssh());
    let window = Arc::new(Window::default());
    remote.attach(Arc::clone(&window) as Arc<dyn Sink>);
    assert!(remote
        .0
        .connect("arthur")
        .unwrap_err()
        .contains("Rex is off"));
    assert!(stand.calls().is_empty());
    remote.0.ssh_add("me@box").unwrap();
    assert_eq!(remote.0.machines(false).unwrap().ssh, ["me@box"]);
    exercise_host(&stand, remote, window);
}

fn exercise_host(stand: &StandInSsh, remote: Remote, window: Arc<Window>) {
    let place = place();
    let bin = stand.dir.path().join("bin");
    fs::create_dir(&bin).unwrap();
    std::os::unix::fs::symlink(host_bin(), bin.join("sidelit-host")).unwrap();
    let script = format!(
        "#!/bin/sh\nexport HOME='{root}' PATH='{bin}':/usr/bin:/bin XDG_RUNTIME_DIR='{run}' XDG_STATE_HOME='{state}' SIDELIT_TEST_PI_REGISTRY='{pi}' SIDELIT_TEST_CLAUDE_FOLDER='{claude}'\nunset CLAUDE_CONFIG_DIR\nexec sh -c \"$1\"\n",
        root = place.root.display(),
        bin = bin.display(),
        run = place.runtime.display(),
        state = place.state().display(),
        pi = place.registry().display(),
        claude = place.claude().display(),
    );
    stand.set("remote.sh", &script);
    fs::set_permissions(
        stand.dir.path().join("remote.sh"),
        fs::Permissions::from_mode(0o755),
    )
    .unwrap();
    remote.0.connect("me@box").unwrap();
    window.connected("me@box");
    let _end = Detached(host_pid(&place).expect("the second step started the host"));

    let a = crate::remote::identity("me@box", &place.root.join("a.md"));
    let resolved = remote.0.resolve(&a, false).unwrap();
    assert_eq!(remote.0.grant(&resolved).unwrap(), a);
    let opened = remote.0.open(&a).unwrap();
    assert_eq!(opened.snapshot.text, "# A\n");
    assert_eq!(remote.0.read(&a, None).unwrap().unwrap().text, "# A\n");

    if remote.0.link("me@box").unwrap().pinned().unwrap().pdf_files {
        let path = place.root.join("paper.pdf");
        let bytes = b"%PDF-1.7\n\xff";
        fs::write(&path, bytes).unwrap();
        let id = crate::remote::identity("me@box", &path);
        assert!(remote.0.pdf(&id).is_err());
        assert!(place.hand_over(&["--", "paper.pdf"]).status.success());
        assert_eq!(remote.0.pdf(&id).unwrap(), bytes);
    }

    // Ask, start, ask again, then the forward; each one's destination follows `--`.
    let calls = stand.calls();
    let kinds: Vec<&str> = calls
        .iter()
        .map(|c| match c.last().unwrap().as_str() {
            s if s.contains("listening") => "ask",
            s if s.contains("--detach") => "start",
            _ => "forward",
        })
        .collect();
    assert_eq!(kinds[0], "ask");
    assert!(
        kinds.contains(&"start") && kinds.last() == Some(&"forward"),
        "{kinds:?}"
    );
    for call in &calls {
        let at = call.iter().position(|a| a == "--").unwrap();
        assert_eq!(call[at + 1], "me@box");
    }
    let forward = calls.last().unwrap();
    let mut expected: Vec<String> = COMMON.iter().map(|s| s.to_string()).collect();
    expected.extend(["-o", "ClearAllForwardings=yes", "-W"].map(String::from));
    assert_eq!(&forward[..expected.len()], &expected[..]);
    assert!(forward[expected.len()].starts_with("127.0.0.1:"));
    assert_eq!(&forward[expected.len() + 1..], ["--", "me@box"]);
    remote.shutdown();
}

#[test]
fn forgetting_the_entry_rex_shadows_leaves_rexs_link_alone() {
    let stand = StandInSsh::new();
    let rex = StandIn::new();
    let (_dir, store) = arc_store();
    store.add("zaphod").unwrap();
    let (remote, _) = remote_over(&stand, &rex, Arc::clone(&store), &["zaphod"]);
    let r = &remote.0;
    r.connect("zaphod").unwrap();
    r.ssh_forget("zaphod").unwrap();
    assert!(store.list().is_empty());
    assert_eq!(r.statuses().len(), 1, "the link through Rex is still there");
    r.disconnect("zaphod");
    assert!(stand.calls().is_empty());
}

#[test]
fn the_pane_route_knows_which_machines_are_over_ssh() {
    let stand = StandInSsh::new();
    let rex = StandIn::new();
    let (_dir, store) = arc_store();
    store.add("me@box").unwrap();
    store.add("zaphod").unwrap();
    let (remote, _) = remote_over(&stand, &rex, store, &["arthur", "zaphod"]);
    assert!(remote.over_ssh("me@box"));
    assert!(!remote.over_ssh("arthur"));
    // Added over SSH at all means no pane, whoever lists it now.
    assert!(remote.over_ssh("zaphod") && remote.over_ssh("ME@BOX"));
    // With none added the question is never put to Rex.
    let asked = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let seen = Arc::clone(&asked);
    let plain = Remote::new(
        Arc::new(Direct::default()),
        Box::new(move || {
            seen.store(true, std::sync::atomic::Ordering::SeqCst);
            Ok(vec!["arthur".into()])
        }),
    );
    assert!(!plain.over_ssh("arthur"));
    assert!(!asked.load(std::sync::atomic::Ordering::SeqCst));
}

#[test]
fn a_server_that_refuses_forwarding_stops_the_link_with_its_own_sentence() {
    let stand = StandInSsh::new();
    let rex = StandIn::new();
    let token = "cd".repeat(32);
    stand.set(
        "ask.out",
        &format!("{{\"v\":1,\"port\":40213,\"token\":\"{token}\",\"version\":\"0.12.24\"}}\n"),
    );
    stand.set(
        "forward.fail",
        "channel 0: open failed: administratively prohibited: open failed\nStdio forwarding request failed",
    );
    let (_dir, store) = arc_store();
    store.add("me@box").unwrap();
    let (remote, window) = remote_over(&stand, &rex, store, &[]);
    remote.0.connect("me@box").unwrap();
    let state = window.reaches("me@box", Duration::from_secs(30), |s| {
        matches!(s, State::NotConnected { reason } if reason.contains("does not allow forwarding"))
    });
    let State::NotConnected { reason } = state else {
        panic!("{state:?}");
    };
    assert!(
        reason.contains("me@box") && !reason.contains("channel"),
        "{reason}"
    );
}
