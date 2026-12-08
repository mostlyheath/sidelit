//! Drives the real binary over real sockets in temporary folders.
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::VecDeque,
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::TcpStream,
    os::unix::fs::{symlink, PermissionsExt},
    path::{Path, PathBuf},
    process::{Child, ChildStdout, Command, Output, Stdio},
    time::{Duration, Instant},
};

const BIN: &str = env!("CARGO_BIN_EXE_sidelit-host");

struct Running {
    child: Child,
    stdout: Option<BufReader<ChildStdout>>,
    port: u16,
    token: String,
}

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn start(root: &Path, runtime: &Path) -> Running {
    let mut child = Command::new(BIN)
        .args(["serve", "--root"])
        .arg(root)
        .args(["--listen", "127.0.0.1:0"])
        .env("XDG_RUNTIME_DIR", runtime)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut stdout = BufReader::new(child.stdout.take().unwrap());
    let mut first = String::new();
    stdout.read_line(&mut first).unwrap();
    let started: Value = serde_json::from_str(&first).unwrap();
    assert_eq!(started["v"], 1);
    Running {
        child,
        stdout: Some(stdout),
        port: started["port"].as_u64().unwrap() as u16,
        token: started["token"].as_str().unwrap().to_string(),
    }
}

struct Conn {
    reader: BufReader<TcpStream>,
    writer: TcpStream,
    events: VecDeque<Value>,
    next: u64,
}

impl Conn {
    fn new(host: &Running) -> Conn {
        let stream = TcpStream::connect(("127.0.0.1", host.port)).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(10)))
            .unwrap();
        Conn {
            reader: BufReader::new(stream.try_clone().unwrap()),
            writer: stream,
            events: VecDeque::new(),
            next: 0,
        }
    }

    fn hello(host: &Running) -> (Conn, Value) {
        let mut conn = Conn::new(host);
        let reply = conn.call(json!({"op": "hello", "token": host.token, "client": "test"}));
        assert!(reply.get("error").is_none(), "{reply}");
        (conn, reply)
    }

    fn raw(&mut self, text: &str) {
        self.writer.write_all(text.as_bytes()).unwrap();
    }

    fn send(&mut self, message: &Value) {
        self.raw(&format!("{message}\n"));
    }

    /// The next message, or None when the host closed the connection.
    fn receive(&mut self) -> Option<Value> {
        let mut line = String::new();
        match self.reader.read_line(&mut line) {
            Ok(0) | Err(_) => None,
            Ok(_) => Some(serde_json::from_str(&line).unwrap()),
        }
    }

    fn call(&mut self, mut message: Value) -> Value {
        self.next += 1;
        let id = format!("t{}", self.next);
        message["v"] = json!(1);
        message["id"] = json!(id);
        self.send(&message);
        loop {
            let reply = self.receive().expect("a reply");
            assert_eq!(reply["v"], 1);
            if reply["id"] == json!(id) {
                return reply;
            }
            self.events.push_back(reply);
        }
    }

    fn code(&mut self, message: Value) -> String {
        let reply = self.call(message);
        reply["error"]["code"]
            .as_str()
            .unwrap_or_else(|| panic!("expected an error: {reply}"))
            .to_string()
    }

    fn closed(&mut self) -> bool {
        self.receive().is_none()
    }

    /// The next host-sent message within `wait`.
    fn event(&mut self, wait: Duration) -> Option<Value> {
        if let Some(event) = self.events.pop_front() {
            return Some(event);
        }
        self.writer.set_read_timeout(Some(wait)).unwrap();
        let event = self.receive();
        self.writer
            .set_read_timeout(Some(Duration::from_secs(10)))
            .unwrap();
        event
    }
}

fn canonical(path: &Path) -> String {
    fs::canonicalize(path)
        .unwrap()
        .to_string_lossy()
        .into_owned()
}

fn sha(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn hostname() -> String {
    let mut buf = [0u8; 256];
    assert_eq!(
        unsafe { libc::gethostname(buf.as_mut_ptr().cast(), buf.len()) },
        0
    );
    let end = buf.iter().position(|&b| b == 0).unwrap();
    String::from_utf8_lossy(&buf[..end]).into_owned()
}

struct Place {
    _dir: tempfile::TempDir,
    /// The same binary under the name agents run, as an installer would link it.
    opener: PathBuf,
    root: PathBuf,
    outside: PathBuf,
    runtime: PathBuf,
}

fn place() -> Place {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("root");
    let outside = dir.path().join("outside");
    let runtime = dir.path().join("run");
    for d in [&root, &outside, &runtime] {
        fs::create_dir(d).unwrap();
    }
    fs::set_permissions(&runtime, fs::Permissions::from_mode(0o700)).unwrap();
    let bin = dir.path().join("bin");
    fs::create_dir(&bin).unwrap();
    symlink(BIN, bin.join("sidelit")).unwrap();
    fs::write(root.join("a.md"), "# A\n").unwrap();
    fs::write(outside.join("secret.md"), "secret").unwrap();
    Place {
        root: fs::canonicalize(&root).unwrap(),
        outside: fs::canonicalize(&outside).unwrap(),
        runtime: fs::canonicalize(&runtime).unwrap(),
        opener: bin.join("sidelit"),
        _dir: dir,
    }
}

fn run(place: &Place, args: &[&str]) -> Output {
    Command::new(&place.opener)
        .args(args)
        .current_dir(&place.root)
        .env("XDG_RUNTIME_DIR", &place.runtime)
        .output()
        .unwrap()
}

fn spawn(place: &Place, args: &[&str]) -> Child {
    Command::new(&place.opener)
        .args(args)
        .current_dir(&place.root)
        .env("XDG_RUNTIME_DIR", &place.runtime)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap()
}

fn stderr(output: &Output) -> String {
    String::from_utf8(output.stderr.clone()).unwrap()
}

#[test]
fn listen_prints_one_line_and_answers_nothing_before_a_good_hello() {
    let place = place();
    let mut host = start(&place.root, &place.runtime);
    assert_eq!(host.token.len(), 64);
    assert!(host.token.bytes().all(|b| b.is_ascii_hexdigit()));

    let mut early = Conn::new(&host);
    early.send(&json!({"v": 1, "id": 1, "op": "ping"}));
    assert!(early.closed(), "nothing is answered before hello");

    let mut wrong = Conn::new(&host);
    let mut token = host.token.clone().into_bytes();
    token[63] = if token[63] == b'0' { b'1' } else { b'0' };
    wrong
        .send(&json!({"v": 1, "id": 1, "op": "hello", "token": String::from_utf8(token).unwrap()}));
    assert_eq!(wrong.receive().unwrap()["error"]["code"], "denied");
    assert!(wrong.closed());

    let mut missing = Conn::new(&host);
    missing.send(&json!({"v": 1, "id": 1, "op": "hello"}));
    assert_eq!(missing.receive().unwrap()["error"]["code"], "denied");
    assert!(missing.closed());

    let mut garbage = Conn::new(&host);
    garbage.raw("not json\n");
    assert!(garbage.closed());

    let mut future = Conn::new(&host);
    future.send(&json!({"v": 2, "id": 1, "op": "hello", "token": host.token}));
    assert_eq!(
        future.receive().unwrap()["error"]["code"],
        "unsupported_version"
    );
    assert!(future.closed());

    let (_conn, hello) = Conn::hello(&host);
    assert_eq!(hello["version"], env!("CARGO_PKG_VERSION"));
    assert_eq!(hello["protocols"], json!([1]));
    assert_eq!(hello["root"], json!(place.root));
    assert_eq!(hello["maxBytes"], json!(16 * 1024 * 1024));
    assert_eq!(hello["machine"], json!(hostname()));

    let folder = place.runtime.join("sidelit");
    let mode = |p: &Path| fs::symlink_metadata(p).unwrap().permissions().mode() & 0o777;
    assert_eq!(mode(&folder), 0o700);
    assert_eq!(mode(&folder.join("host.sock")), 0o600);

    let mut stdout = host.stdout.take().unwrap();
    let _ = host.child.kill();
    let _ = host.child.wait();
    let mut rest = String::new();
    stdout.read_to_string(&mut rest).unwrap();
    assert_eq!(rest, "", "standard output carries only the first line");
}

#[test]
fn messages_answer_and_refuse() {
    let place = place();
    let root = &place.root;
    fs::create_dir(root.join("sub")).unwrap();
    fs::write(root.join(".hidden.md"), "h").unwrap();
    fs::write(root.join("notes.txt"), "t").unwrap();
    fs::write(root.join("bad.md"), [b'#', b' ', 0xff, 0xfe]).unwrap();
    fs::File::create(root.join("big.md"))
        .unwrap()
        .set_len(16 * 1024 * 1024 + 1)
        .unwrap();
    fs::create_dir(root.join("folder.md")).unwrap();
    symlink(place.outside.join("secret.md"), root.join("escape.md")).unwrap();
    symlink(&place.outside, root.join("away")).unwrap();
    symlink(root.join("a.md"), root.join("alias.md")).unwrap();
    let host = start(root, &place.runtime);
    let (mut app, _) = Conn::hello(&host);
    let a = root.join("a.md");

    let opened = app.call(json!({"op": "open", "path": a, "unknownField": {"x": 1}}));
    assert_eq!(opened["path"], json!(canonical(&a)));
    assert_eq!(opened["snapshot"]["text"], "# A\n");
    assert_eq!(opened["snapshot"]["hash"], json!(sha(b"# A\n")));
    let alias = app.call(json!({"op": "open", "path": root.join("alias.md")}));
    assert_eq!(alias["path"], json!(canonical(&a)));

    let same = app.call(json!({"op": "read", "path": a, "ifHash": sha(b"# A\n")}));
    assert_eq!(same["unchanged"], true);
    assert!(same.get("snapshot").is_none());
    let fresh = app.call(json!({"op": "read", "path": a, "ifHash": "old"}));
    assert_eq!(fresh["snapshot"]["text"], "# A\n");
    let plain = app.call(json!({"op": "read", "path": a}));
    assert_eq!(plain["snapshot"]["hash"], json!(sha(b"# A\n")));

    for (path, code) in [
        (root.join("escape.md"), "denied"),
        (root.join("away/secret.md"), "denied"),
        (root.join("sub/../../outside/secret.md"), "denied"),
        (place.outside.join("secret.md"), "denied"),
        (place.outside.join("absent.md"), "denied"),
        (root.join("absent.md"), "not_found"),
        (root.join("sub"), "not_supported"),
        (root.join("folder.md"), "not_supported"),
        (root.join("notes.txt"), "not_supported"),
        (root.join("bad.md"), "not_text"),
        (root.join("big.md"), "too_large"),
        (PathBuf::from("a.md"), "bad_request"),
    ] {
        assert_eq!(
            app.code(json!({"op": "open", "path": path})),
            code,
            "{path:?}"
        );
    }
    assert_eq!(app.code(json!({"op": "open"})), "bad_request");
    assert_eq!(app.code(json!({"op": "open", "path": 7})), "bad_request");
    assert_eq!(
        app.code(json!({"op": "read", "path": root.join("alias.md")})),
        "denied"
    );

    // A file replaced by a link after it was opened is refused, wherever the link points.
    let c = root.join("c.md");
    fs::write(&c, "c").unwrap();
    app.call(json!({"op": "open", "path": c}));
    fs::remove_file(&c).unwrap();
    symlink(root.join("a.md"), &c).unwrap();
    assert_eq!(app.code(json!({"op": "read", "path": c})), "denied");
    fs::remove_file(&c).unwrap();
    symlink(place.outside.join("secret.md"), &c).unwrap();
    assert_eq!(app.code(json!({"op": "read", "path": c})), "denied");
    assert_eq!(app.code(json!({"op": "open", "path": c})), "denied");
    fs::remove_file(&c).unwrap();
    assert_eq!(app.code(json!({"op": "read", "path": c})), "not_found");

    let listed = app.call(json!({"op": "list", "dir": root}));
    assert_eq!(listed["dir"], json!(root));
    assert_eq!(listed["truncated"], false);
    assert_eq!(
        listed["entries"],
        json!([
            {"name": "a.md", "kind": "document"},
            {"name": "alias.md", "kind": "document"},
            {"name": "bad.md", "kind": "document"},
            {"name": "big.md", "kind": "document"},
            {"name": "folder.md", "kind": "folder"},
            {"name": "sub", "kind": "folder"},
        ])
    );
    assert_eq!(
        app.code(json!({"op": "list", "dir": root.join("away")})),
        "denied"
    );
    assert_eq!(app.code(json!({"op": "list", "dir": a})), "not_supported");
    assert_eq!(app.code(json!({"op": "list"})), "bad_request");

    assert_eq!(app.call(json!({"op": "ping"}))["pong"], true);
    assert_eq!(app.code(json!({"op": "launch"})), "unknown_op");
    assert_eq!(app.code(json!({"op": "hello"})), "bad_request");
    app.send(&json!({"v": 2, "id": "future", "op": "ping"}));
    let future = app.receive().unwrap();
    assert_eq!(future["id"], "future");
    assert_eq!(future["error"]["code"], "unsupported_version");
    app.send(&json!({"v": 1, "op": "ping"}));
    assert_eq!(app.receive().unwrap()["error"]["code"], "bad_request");
    app.raw("{not json\n");
    assert_eq!(app.receive().unwrap()["error"]["code"], "bad_request");
    app.raw("[1, 2]\n");
    assert_eq!(app.receive().unwrap()["error"]["code"], "bad_request");
    // A reply to nothing the host asked is ignored.
    app.send(&json!({"v": 1, "id": "h999", "queued": true}));
    assert_eq!(app.call(json!({"op": "ping"}))["pong"], true);

    // A line past the bound is refused and the connection closed, without reading it all.
    app.raw(&format!(
        "{{\"v\":1,\"id\":1,\"op\":\"ping\",\"pad\":\"{}\"}}\n",
        "x".repeat(70 * 1024)
    ));
    let refused = app.receive().unwrap();
    assert_eq!(refused["error"]["code"], "too_long");
    assert!(app.closed());
}

#[test]
fn listings_are_bounded_and_say_so() {
    let place = place();
    let many = place.root.join("many");
    fs::create_dir(&many).unwrap();
    for i in 0..1001 {
        fs::write(many.join(format!("{i:04}.md")), "").unwrap();
    }
    let host = start(&place.root, &place.runtime);
    let (mut app, _) = Conn::hello(&host);
    let listed = app.call(json!({"op": "list", "dir": many}));
    assert_eq!(listed["truncated"], true);
    assert_eq!(listed["entries"].as_array().unwrap().len(), 1000);
}

#[test]
fn watches_report_edit_rename_delete_and_return() {
    let place = place();
    let host = start(&place.root, &place.runtime);
    let (mut app, _) = Conn::hello(&host);
    let a = place.root.join("a.md");
    let wait = Duration::from_secs(5);
    let quiet = Duration::from_millis(1200);
    assert_eq!(
        app.call(json!({"op": "watch", "path": a}))["watching"],
        true
    );
    let changed = json!({"v": 1, "op": "changed", "path": a});

    fs::write(&a, "# Edited\n").unwrap();
    assert_eq!(app.event(wait), Some(changed.clone()), "edit");
    assert_eq!(app.event(quiet), None, "one event per change");

    let tmp = place.root.join(".a.md.tmp");
    fs::write(&tmp, "# Replaced\n").unwrap();
    fs::rename(&tmp, &a).unwrap();
    assert_eq!(app.event(wait), Some(changed.clone()), "rename over");

    fs::write(&a, "# Replaced\n").unwrap();
    assert_eq!(app.event(quiet), None, "same bytes are not a change");

    fs::remove_file(&a).unwrap();
    assert_eq!(app.event(wait), Some(changed.clone()), "delete");

    fs::write(&a, "# Back\n").unwrap();
    assert_eq!(app.event(wait), Some(changed.clone()), "reappear");

    // Another file in the folder is not this document.
    fs::write(place.root.join("other.md"), "o").unwrap();
    assert_eq!(app.event(quiet), None);

    assert_eq!(
        app.call(json!({"op": "unwatch", "path": a}))["watching"],
        false
    );
    fs::write(&a, "# After\n").unwrap();
    assert_eq!(app.event(quiet), None, "unwatched");

    // A deleted document can still be watched, to see it return.
    let gone = place.root.join("gone.md");
    app.call(json!({"op": "watch", "path": gone}));
    fs::write(&gone, "here").unwrap();
    assert_eq!(
        app.event(wait),
        Some(json!({"v": 1, "op": "changed", "path": gone}))
    );

    symlink(place.root.join("a.md"), place.root.join("alias.md")).unwrap();
    for (path, code) in [
        (place.root.join("alias.md"), "denied"),
        (place.outside.join("secret.md"), "denied"),
        (place.root.join("notes.txt"), "not_supported"),
        (PathBuf::from("a.md"), "bad_request"),
    ] {
        assert_eq!(
            app.code(json!({"op": "watch", "path": path})),
            code,
            "{path:?}"
        );
    }
}

#[test]
fn stdio_needs_no_token_and_ends_with_its_input() {
    let place = place();
    let mut child = Command::new(BIN)
        .args(["serve", "--root"])
        .arg(&place.root)
        .arg("--stdio")
        .env("XDG_RUNTIME_DIR", &place.runtime)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut input = child.stdin.take().unwrap();
    let mut output = BufReader::new(child.stdout.take().unwrap());
    let mut ask = |message: Value| {
        writeln!(input, "{message}").unwrap();
        let mut line = String::new();
        output.read_line(&mut line).unwrap();
        serde_json::from_str::<Value>(&line).unwrap()
    };
    let hello = ask(json!({"v": 1, "id": 1, "op": "hello", "client": "test"}));
    assert_eq!(hello["protocols"], json!([1]));
    let opened = ask(json!({"v": 1, "id": 2, "op": "open", "path": place.root.join("a.md")}));
    assert_eq!(opened["snapshot"]["text"], "# A\n");
    drop(ask);
    drop(input);
    let start = Instant::now();
    while child.try_wait().unwrap().is_none() {
        assert!(
            start.elapsed() < Duration::from_secs(5),
            "exits at end of input"
        );
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(child.wait().unwrap().success());
    assert!(
        !place.runtime.join("sidelit/host.sock").exists(),
        "removes its socket"
    );
}

#[test]
fn command_without_a_connected_mac_says_so_quickly() {
    let place = place();
    let expected = format!(
        "sidelit: no Sidelit app is connected to {}; nothing was opened\n",
        hostname()
    );
    let start = Instant::now();
    let none = run(&place, &["--", "a.md"]);
    assert_eq!(none.status.code(), Some(1));
    assert_eq!(stderr(&none), expected);
    assert!(none.stdout.is_empty());

    let _host = start_and(&place);
    let unconnected = run(&place, &["--find", "A", "--", "a.md"]);
    assert_eq!(unconnected.status.code(), Some(1));
    assert_eq!(stderr(&unconnected), expected);
    assert!(start.elapsed() < Duration::from_secs(5));
}

fn start_and(place: &Place) -> Running {
    start(&place.root, &place.runtime)
}

#[test]
fn command_hands_the_request_to_the_app() {
    let place = place();
    let host = start_and(&place);
    let (mut app, _) = Conn::hello(&host);
    let command = spawn(
        &place,
        &[
            "--source", "--then", "--find", "A", "--note", "why", "--find", "B", "--", "a.md",
        ],
    );
    let request = app.event(Duration::from_secs(5)).expect("openRequest");
    assert_eq!(request["op"], "openRequest");
    assert_eq!(request["v"], 1);
    assert_eq!(request["path"], json!(canonical(&place.root.join("a.md"))));
    assert_eq!(request["source"], true);
    assert_eq!(request["append"], true);
    assert_eq!(
        request["stops"],
        json!([{"find": "A", "note": "why"}, {"find": "B", "note": null}])
    );
    app.send(&json!({"v": 1, "id": request["id"], "queued": true}));
    let done = command.wait_with_output().unwrap();
    assert_eq!(done.status.code(), Some(0), "{}", stderr(&done));
    assert!(done.stderr.is_empty() && done.stdout.is_empty());

    let refused = spawn(&place, &["a.md"]);
    let request = app.event(Duration::from_secs(5)).unwrap();
    assert_eq!(request["source"], false);
    assert_eq!(request["stops"], json!([]));
    app.send(&json!({"v": 1, "id": request["id"], "queued": false}));
    let refused = refused.wait_with_output().unwrap();
    assert_eq!(refused.status.code(), Some(1));
    assert!(stderr(&refused).contains("did not accept"));

    let start = Instant::now();
    let silent = spawn(&place, &["a.md"]);
    assert_eq!(
        app.event(Duration::from_secs(5)).unwrap()["op"],
        "openRequest"
    );
    let silent = silent.wait_with_output().unwrap();
    assert_eq!(silent.status.code(), Some(1));
    assert!(stderr(&silent).contains("did not answer"));
    assert!(start.elapsed() < Duration::from_secs(6));

    // The newest app to say hello receives the request.
    let (mut newer, _) = Conn::hello(&host);
    let command = spawn(&place, &["a.md"]);
    let request = newer.event(Duration::from_secs(5)).unwrap();
    newer.send(&json!({"v": 1, "id": request["id"], "queued": true}));
    assert_eq!(command.wait_with_output().unwrap().status.code(), Some(0));
    assert_eq!(app.event(Duration::from_millis(300)), None);
}

#[test]
fn command_refuses_what_it_cannot_open_without_naming_it() {
    let place = place();
    let root = &place.root;
    fs::create_dir(root.join("docs")).unwrap();
    fs::write(root.join("page.html"), "<p>").unwrap();
    symlink(place.outside.join("secret.md"), root.join("escape.md")).unwrap();
    let _host = start_and(&place);
    for (args, needle) in [
        (vec!["docs"], "folder"),
        (vec!["page.html"], ".md and .markdown"),
        (vec!["--", "missing-report.md"], "does not exist"),
        (vec!["escape.md"], "outside the folder"),
        (vec![], "give the Markdown file"),
        (vec!["--wat", "a.md"], "unknown option"),
        (vec!["--then", "a.md"], "--then"),
        (vec!["setup", "--pi"], "not available"),
    ] {
        let out = run(&place, &args);
        assert_eq!(out.status.code(), Some(2), "{args:?}");
        let text = stderr(&out);
        assert!(text.contains(needle), "{args:?}: {text}");
        assert_eq!(text.lines().count(), 1);
        for private in ["missing-report", "secret", "root/"] {
            assert!(!text.contains(private), "{args:?} names a path: {text}");
        }
    }
    let version = run(&place, &["--version"]);
    assert_eq!(version.status.code(), Some(0));
    let version = String::from_utf8(version.stdout).unwrap();
    assert!(version.contains(env!("CARGO_PKG_VERSION")) && version.contains("host"));
    assert_eq!(run(&place, &["--help"]).status.code(), Some(0));
}

#[test]
fn command_refuses_a_socket_folder_others_can_open() {
    let place = place();
    let folder = place.runtime.join("sidelit");
    fs::create_dir(&folder).unwrap();
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o755)).unwrap();
    let out = run(&place, &["a.md"]);
    assert_eq!(out.status.code(), Some(1));
    assert!(stderr(&out).contains("not private"));
}

#[test]
fn host_refuses_bad_arguments() {
    let place = place();
    for args in [
        vec![],
        vec!["serve"],
        vec!["--", "a.md"],
        vec!["serve", "--listen", "0.0.0.0:0"],
        vec!["serve", "--listen", "nowhere"],
        vec!["serve", "--stdio", "--listen", "127.0.0.1:0"],
        vec!["serve", "--root", "/definitely/not/here", "--stdio"],
        vec!["serve", "--stdio", "--extra"],
    ] {
        let out = Command::new(BIN)
            .args(&args)
            .env("XDG_RUNTIME_DIR", &place.runtime)
            .output()
            .unwrap();
        assert_eq!(out.status.code(), Some(2), "{args:?}");
        assert!(out.stdout.is_empty());
    }
    let version = Command::new(BIN).arg("--version").output().unwrap();
    assert_eq!(
        String::from_utf8(version.stdout).unwrap(),
        format!("Sidelit {} host\n", env!("CARGO_PKG_VERSION"))
    );
}

#[test]
fn a_trickle_before_hello_is_closed_on_time() {
    let place = place();
    let host = start_and(&place);
    let mut blank = Conn::new(&host);
    let start = Instant::now();
    // A blank line before hello ends the connection at once.
    blank.raw("\n");
    assert!(blank.closed());
    assert!(start.elapsed() < Duration::from_secs(2));

    let mut trickle = Conn::new(&host);
    trickle
        .writer
        .set_read_timeout(Some(Duration::from_secs(20)))
        .unwrap();
    let start = Instant::now();
    for _ in 0..12 {
        if trickle.writer.write_all(b" ").is_err() {
            break;
        }
        std::thread::sleep(Duration::from_secs(1));
    }
    assert!(trickle.closed());
    assert!(start.elapsed() < Duration::from_secs(14));
}

#[test]
fn a_watch_given_an_old_hash_reports_the_change_it_missed() {
    let place = place();
    let host = start_and(&place);
    let (mut app, _) = Conn::hello(&host);
    let a = place.root.join("a.md");
    let opened = app.call(json!({"op": "open", "path": a}));
    fs::write(&a, "# Changed before the watch\n").unwrap();
    app.call(json!({"op": "watch", "path": a, "ifHash": opened["snapshot"]["hash"]}));
    assert_eq!(
        app.event(Duration::from_secs(2)),
        Some(json!({"v": 1, "op": "changed", "path": a}))
    );
}

#[test]
// macOS file systems refuse names that are not UTF-8.
#[cfg_attr(not(target_os = "linux"), ignore)]
fn paths_that_are_not_utf8_are_refused_without_harm() {
    use std::{ffi::OsStr, os::unix::ffi::OsStrExt};
    let place = place();
    let odd = place.root.join(OsStr::from_bytes(b"caf\xe9.md"));
    fs::write(&odd, "odd").unwrap();
    symlink(&odd, place.root.join("plain.md")).unwrap();
    let host = start_and(&place);
    let (mut app, _) = Conn::hello(&host);
    assert_eq!(
        app.code(json!({"op": "open", "path": place.root.join("plain.md")})),
        "not_supported"
    );
    let listed = app.call(json!({"op": "list", "dir": place.root}));
    assert_eq!(
        listed["entries"],
        json!([{"name": "a.md", "kind": "document"}, {"name": "plain.md", "kind": "document"}])
    );
    assert_eq!(app.call(json!({"op": "ping"}))["pong"], true);
    let out = run(&place, &["plain.md"]);
    assert_eq!(out.status.code(), Some(2));
    let bad = Command::new(&place.opener)
        .arg(OsStr::from_bytes(b"caf\xe9.md"))
        .current_dir(&place.root)
        .env("XDG_RUNTIME_DIR", &place.runtime)
        .output()
        .unwrap();
    assert_eq!(bad.status.code(), Some(2));
    assert_eq!(stderr(&bad), "sidelit: arguments must be UTF-8\n");
}

#[test]
fn an_unknown_option_is_not_repeated() {
    let place = place();
    fs::write(place.root.join("-secret.md"), "s").unwrap();
    let out = run(&place, &["-secret.md"]);
    assert_eq!(out.status.code(), Some(2));
    assert!(!stderr(&out).contains("secret"), "{}", stderr(&out));
}

#[test]
fn a_host_that_cannot_listen_leaves_the_running_one_be() {
    let place = place();
    let first = start_and(&place);
    let (mut app, _) = Conn::hello(&first);
    let second = Command::new(BIN)
        .args(["serve", "--root"])
        .arg(&place.root)
        .args(["--listen", &format!("127.0.0.1:{}", first.port)])
        .env("XDG_RUNTIME_DIR", &place.runtime)
        .output()
        .unwrap();
    assert_eq!(second.status.code(), Some(1));
    assert!(second.stdout.is_empty());
    let command = spawn(&place, &["a.md"]);
    let request = app
        .event(Duration::from_secs(5))
        .expect("still reaches the first host");
    app.send(&json!({"v": 1, "id": request["id"], "queued": true}));
    assert_eq!(command.wait_with_output().unwrap().status.code(), Some(0));
}

fn listening(place: &Place) -> Output {
    Command::new(BIN)
        .arg("listening")
        .env("XDG_RUNTIME_DIR", &place.runtime)
        .output()
        .unwrap()
}

fn host_command(place: &Place, home: &Path, args: &[&str]) -> Output {
    Command::new(BIN)
        .args(args)
        .env("HOME", home)
        .env("XDG_RUNTIME_DIR", &place.runtime)
        .env("PATH", "/usr/bin:/bin")
        .output()
        .unwrap()
}

#[test]
fn listening_names_the_host_the_command_reaches() {
    let place = place();
    let none = listening(&place);
    assert_eq!(none.status.code(), Some(1));
    assert!(none.stdout.is_empty());

    let first = start_and(&place);
    let out = listening(&place);
    assert_eq!(out.status.code(), Some(0), "{}", stderr(&out));
    let text = String::from_utf8(out.stdout).unwrap();
    assert_eq!(text.lines().count(), 1);
    let line: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(
        line,
        json!({"v": 1, "port": first.port, "token": first.token, "version": env!("CARGO_PKG_VERSION")})
    );

    // A newer host takes the socket, so it is the one named.
    let second = start_and(&place);
    let line: Value = serde_json::from_slice(&listening(&place).stdout).unwrap();
    assert_eq!(line["port"], second.port);
    assert_eq!(line["token"], json!(second.token));

    // Under the command's name it is a file name, not a subcommand.
    let out = run(&place, &["listening"]);
    assert_eq!(out.status.code(), Some(2));
    assert!(out.stdout.is_empty());
    drop(first);
}

#[test]
fn a_host_on_standard_input_is_not_listening() {
    let place = place();
    let mut child = Command::new(BIN)
        .args(["serve", "--root"])
        .arg(&place.root)
        .arg("--stdio")
        .env("XDG_RUNTIME_DIR", &place.runtime)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let socket = place.runtime.join("sidelit/host.sock");
    let start = Instant::now();
    while !socket.exists() && start.elapsed() < Duration::from_secs(5) {
        std::thread::sleep(Duration::from_millis(20));
    }
    let out = listening(&place);
    assert_eq!(out.status.code(), Some(1));
    assert!(out.stdout.is_empty());
    drop(child.stdin.take());
    let _ = child.wait();
}

#[test]
fn setup_installs_the_skill_and_keeps_a_custom_one() {
    let place = place();
    let home = tempfile::tempdir().unwrap();
    let skill = home.path().join(".agents/skills/sidelit/SKILL.md");
    let dry = host_command(&place, home.path(), &["setup", "--dry-run"]);
    assert_eq!(dry.status.code(), Some(0), "{}", stderr(&dry));
    assert!(!skill.exists());
    let done = host_command(&place, home.path(), &["setup"]);
    assert_eq!(done.status.code(), Some(0), "{}", stderr(&done));
    let text = String::from_utf8(done.stdout).unwrap();
    assert!(text.contains("skill for Codex and Pi: installed"), "{text}");
    assert!(text.contains("Pi extension was not installed"), "{text}");
    assert_eq!(
        fs::read_to_string(&skill).unwrap(),
        include_str!("../../skills/sidelit/SKILL.md")
    );
    let again = host_command(&place, home.path(), &["setup", "--json"]);
    let again: Value = serde_json::from_slice(&again.stdout).unwrap();
    assert_eq!(again["results"][0]["status"], "current");

    let custom = tempfile::tempdir().unwrap();
    let mine = custom.path().join(".agents/skills/sidelit");
    fs::create_dir_all(&mine).unwrap();
    fs::write(mine.join("SKILL.md"), "mine").unwrap();
    let kept = host_command(&place, custom.path(), &["setup"]);
    assert_eq!(kept.status.code(), Some(1));
    assert!(String::from_utf8(kept.stdout)
        .unwrap()
        .contains("skill for Codex and Pi: conflict"));
    assert_eq!(fs::read_to_string(mine.join("SKILL.md")).unwrap(), "mine");

    let bad = host_command(&place, home.path(), &["setup", "--pi"]);
    assert_eq!(bad.status.code(), Some(2));
}

#[test]
fn doctor_says_whether_a_host_runs_and_an_app_is_connected() {
    let place = place();
    let home = tempfile::tempdir().unwrap();
    let alone = host_command(&place, home.path(), &["doctor"]);
    assert_eq!(alone.status.code(), Some(1));
    let text = String::from_utf8(alone.stdout).unwrap();
    assert!(text.contains("Host: not running"), "{text}");
    assert!(
        text.contains("Skill for Codex and Pi: not installed"),
        "{text}"
    );

    let host = start_and(&place);
    let unconnected = host_command(&place, home.path(), &["doctor", "--json"]);
    assert_eq!(unconnected.status.code(), Some(1));
    let value: Value = serde_json::from_slice(&unconnected.stdout).unwrap();
    assert_eq!(value["host"]["running"], true);
    assert_eq!(value["host"]["apps"], 0);
    assert_eq!(value["host"]["version"], env!("CARGO_PKG_VERSION"));

    let (_app, _) = Conn::hello(&host);
    let connected = host_command(&place, home.path(), &["doctor"]);
    assert_eq!(connected.status.code(), Some(0));
    let text = String::from_utf8(connected.stdout).unwrap();
    assert!(text.contains("1 Sidelit app is connected"), "{text}");
    assert!(!text.contains(place.root.to_str().unwrap()), "{text}");
}
