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

/// Each place's state folder, beside its runtime folder, so no test writes to the real one.
fn state_of(runtime: &Path) -> PathBuf {
    runtime.with_file_name("state")
}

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

/// Each place's folder for Claude Code's request hooks, so no test's host or hook joins the person's own sessions.
/// Made by the first hook, and removed with the place. (`SIDELIT_TEST_CLAUDE_FOLDER` is read only in a debug build.)
/// It is in `/tmp` under a short name of the place's own, not in the place: a socket's whole path must fit in 103
/// bytes, and a Mac's own temporary folder leaves little of that.
fn claude_folder_of(runtime: &Path) -> PathBuf {
    let own = runtime
        .parent()
        .and_then(Path::file_name)
        .map(|name| {
            name.to_string_lossy()
                .trim_start_matches(".tmp")
                .to_string()
        })
        .unwrap_or_default();
    fs::canonicalize("/tmp")
        .unwrap_or_else(|_| "/tmp".into())
        .join(format!("sl-{own}"))
}

fn start(root: &Path, runtime: &Path) -> Running {
    start_saying(root, runtime, Stdio::null())
}

/// A host whose standard error goes where the test says.
fn start_saying(root: &Path, runtime: &Path, stderr: Stdio) -> Running {
    start_with(root, runtime, stderr, &[])
}

/// `start_saying`, with more of the host's environment.
fn start_with(root: &Path, runtime: &Path, stderr: Stdio, more: &[(&str, &Path)]) -> Running {
    let mut child = Command::new(BIN)
        .args(["serve", "--root"])
        .arg(root)
        .args(["--listen", "127.0.0.1:0"])
        .envs(more.iter().copied())
        .env("XDG_RUNTIME_DIR", runtime)
        .env("XDG_STATE_HOME", state_of(runtime))
        .env("SIDELIT_TEST_CLAUDE_FOLDER", claude_folder_of(runtime))
        // Requests to Claude Code are off here: no settings file is in this home.
        .env("HOME", runtime)
        .env_remove("CLAUDE_CONFIG_DIR")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(stderr)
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

    /// A client that takes code and other text files, as an app from 0.12.21 says in its hello.
    fn hello_text(host: &Running) -> Conn {
        let mut conn = Conn::new(host);
        let reply = conn.call(json!({"op": "hello", "token": host.token, "client": "test",
            "capabilities": ["textFiles"]}));
        assert!(reply.get("error").is_none(), "{reply}");
        conn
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

impl Drop for Place {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(claude_folder_of(&self.runtime));
    }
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
        .env("XDG_STATE_HOME", state_of(&place.runtime))
        .output()
        .unwrap()
}

fn spawn(place: &Place, args: &[&str]) -> Child {
    Command::new(&place.opener)
        .args(args)
        .current_dir(&place.root)
        .env("XDG_RUNTIME_DIR", &place.runtime)
        .env("XDG_STATE_HOME", state_of(&place.runtime))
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
        "x".repeat(300 * 1024)
    ));
    let refused = app.receive().unwrap();
    assert_eq!(refused["error"]["code"], "too_long");
    assert!(app.closed());
}

#[test]
fn images_are_served_as_base64_only_inside_the_root() {
    let place = place();
    let root = &place.root;
    fs::create_dir(root.join("charts")).unwrap();
    fs::write(root.join("charts/run.png"), b"\x89PNG\r\n\x1a\n").unwrap();
    fs::write(root.join("charts/Diagram.SVG"), "<svg/>").unwrap();
    fs::write(root.join("charts/data.csv"), "a,b").unwrap();
    fs::write(root.join("charts/odd.png"), "not a png").unwrap();
    fs::create_dir(root.join("charts/folder.png")).unwrap();
    fs::File::create(root.join("charts/big.png"))
        .unwrap()
        .set_len(16 * 1024 * 1024 + 1)
        .unwrap();
    fs::write(place.outside.join("secret.png"), b"\x89PNG").unwrap();
    symlink(place.outside.join("secret.png"), root.join("escape.png")).unwrap();
    symlink(&place.outside, root.join("away")).unwrap();
    symlink(root.join("charts/run.png"), root.join("alias.png")).unwrap();
    let host = start(root, &place.runtime);
    let (mut app, _) = Conn::hello(&host);

    let run = root.join("charts/run.png");
    let served = app.call(json!({"op": "image", "path": run}));
    assert_eq!(served["path"], json!(canonical(&run)));
    assert_eq!(served["type"], "image/png");
    assert_eq!(served["data"], "iVBORw0KGgo=");
    // A link inside the root is answered with where it leads; the app checks that path again.
    let alias = app.call(json!({"op": "image", "path": root.join("alias.png")}));
    assert_eq!(alias["path"], json!(canonical(&run)));
    let svg = app.call(json!({"op": "image", "path": root.join("charts/Diagram.SVG")}));
    assert_eq!(svg["type"], "image/svg+xml");
    assert_eq!(svg["data"], "PHN2Zy8+");
    // The host does not judge the bytes; the app does.
    assert_eq!(
        app.call(json!({"op": "image", "path": root.join("charts/odd.png")}))["data"],
        "bm90IGEgcG5n"
    );

    for (path, code) in [
        (root.join("escape.png"), "denied"),
        (root.join("away/secret.png"), "denied"),
        (root.join("charts/../../outside/secret.png"), "denied"),
        (place.outside.join("secret.png"), "denied"),
        (root.join("charts/absent.png"), "not_found"),
        (root.join("charts/data.csv"), "not_supported"),
        (root.join("a.md"), "not_supported"),
        (root.join("charts/folder.png"), "not_supported"),
        (root.join("charts/big.png"), "too_large"),
        (PathBuf::from("charts/run.png"), "bad_request"),
    ] {
        let reply = app.call(json!({"op": "image", "path": path}));
        assert_eq!(reply["error"]["code"], code, "{path:?}");
        assert_eq!(
            reply["error"].as_object().unwrap().len(),
            1,
            "no path in an error"
        );
    }
    assert_eq!(app.code(json!({"op": "image"})), "bad_request");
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
        .env("XDG_STATE_HOME", state_of(&place.runtime))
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
fn command_without_a_host_says_nothing_was_opened_and_with_one_says_kept() {
    let place = place();
    let start = Instant::now();
    let none = run(&place, &["--", "a.md"]);
    assert_eq!(none.status.code(), Some(1));
    assert_eq!(
        stderr(&none),
        format!(
            "sidelit: no Sidelit app is connected to {}; nothing was opened\n",
            hostname()
        )
    );
    assert!(none.stdout.is_empty());

    let host = start_and(&place);
    let unconnected = run(&place, &["--find", "A", "--", "a.md"]);
    assert_eq!(
        unconnected.status.code(),
        Some(0),
        "{}",
        stderr(&unconnected)
    );
    assert_eq!(
        stderr(&unconnected),
        format!(
            "sidelit: no Sidelit app is connected to {}; kept for when one connects\n",
            hostname()
        )
    );
    assert!(unconnected.stdout.is_empty());
    assert!(start.elapsed() < Duration::from_secs(5));

    let (mut app, _) = Conn::hello(&host);
    let listed = app.call(json!({"op": "waiting"}));
    let entries = listed["entries"].as_array().unwrap();
    assert_eq!(entries.len(), 1);
    assert_eq!(
        entries[0]["path"],
        json!(canonical(&place.root.join("a.md")))
    );
    assert_eq!(entries[0]["stopCount"], 1);
    assert_eq!(entries[0]["source"], false);
    assert!(
        entries[0].get("stops").is_none(),
        "the list carries no stops"
    );
    assert!(
        app.event(Duration::from_millis(300)).is_none(),
        "nothing opens by itself"
    );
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

    assert!(
        app.call(json!({"op": "waiting"}))["entries"]
            .as_array()
            .unwrap()
            .is_empty(),
        "a refused request is not kept"
    );

    // An app that does not answer may still open it: the request is kept, and a late `queued`
    // takes it off the list.
    let start = Instant::now();
    let silent = spawn(&place, &["a.md"]);
    let late = app.event(Duration::from_secs(5)).unwrap();
    assert_eq!(late["op"], "openRequest");
    let silent = silent.wait_with_output().unwrap();
    assert_eq!(silent.status.code(), Some(0));
    assert_eq!(
        stderr(&silent),
        "sidelit: the Sidelit app did not answer in time; kept in case it was not opened\n"
    );
    assert!(start.elapsed() < Duration::from_secs(6));
    assert_eq!(
        app.event(Duration::from_secs(2)).unwrap()["op"],
        "waitingChanged"
    );
    assert_eq!(
        app.call(json!({"op": "waiting"}))["entries"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    app.send(&json!({"v": 1, "id": late["id"], "queued": true}));
    assert_eq!(
        app.event(Duration::from_secs(2)).unwrap()["op"],
        "waitingChanged"
    );
    assert!(app.call(json!({"op": "waiting"}))["entries"]
        .as_array()
        .unwrap()
        .is_empty());

    // The newest app to say hello receives the request.
    let (mut newer, _) = Conn::hello(&host);
    let command = spawn(&place, &["a.md"]);
    let request = newer.event(Duration::from_secs(5)).unwrap();
    newer.send(&json!({"v": 1, "id": request["id"], "queued": true}));
    assert_eq!(command.wait_with_output().unwrap().status.code(), Some(0));
    assert_eq!(app.event(Duration::from_millis(300)), None);

    // A code file goes the same way, with the same flags, to an app that takes them.
    fs::create_dir(place.root.join("src")).unwrap();
    fs::write(place.root.join("src/server.rs"), "fn serve() {}\n").unwrap();
    let mut taker = Conn::hello_text(&host);
    let command = spawn(
        &place,
        &[
            "--source",
            "--then",
            "--find",
            "fn serve",
            "--note",
            "starts here",
            "--",
            "src/server.rs",
        ],
    );
    let request = taker.event(Duration::from_secs(5)).expect("openRequest");
    assert_eq!(request["op"], "openRequest");
    assert_eq!(
        request["path"],
        json!(canonical(&place.root.join("src/server.rs")))
    );
    assert_eq!(request["source"], true);
    assert_eq!(request["append"], true);
    assert_eq!(
        request["stops"],
        json!([{"find": "fn serve", "note": "starts here"}])
    );
    taker.send(&json!({"v": 1, "id": request["id"], "queued": true}));
    let done = command.wait_with_output().unwrap();
    assert_eq!(done.status.code(), Some(0), "{}", stderr(&done));
    assert!(done.stderr.is_empty() && done.stdout.is_empty());
}

#[test]
fn a_code_file_is_served_watched_and_refreshed_for_a_client_that_takes_them() {
    let place = place();
    let root = &place.root;
    fs::create_dir(root.join("src")).unwrap();
    fs::create_dir(root.join(".ssh")).unwrap();
    let code = root.join("src/server.rs");
    fs::write(&code, "fn serve() {}\n").unwrap();
    fs::write(root.join("Makefile"), "all:\n").unwrap();
    fs::write(root.join(".ssh/config"), "Host *\n").unwrap();
    fs::write(root.join(".env"), "TOKEN=1\n").unwrap();
    fs::write(root.join(".env.local"), "TOKEN=1\n").unwrap();
    fs::write(root.join("deploy.key"), "k").unwrap();
    fs::write(root.join("id_rsa"), "k").unwrap();
    fs::write(root.join("id_rsa.pub"), "ssh-rsa AAAA\n").unwrap();
    fs::write(root.join("page.html"), "<p>").unwrap();
    fs::write(root.join("app.mdx"), "# App").unwrap();
    fs::write(root.join("blob.bin"), [0xff, 0xfe, 0x00]).unwrap();
    fs::File::create(root.join("huge.log"))
        .unwrap()
        .set_len(16 * 1024 * 1024 + 1)
        .unwrap();
    fs::write(place.outside.join("secret.rs"), "fn secret() {}").unwrap();
    symlink(place.outside.join("secret.rs"), root.join("escape.rs")).unwrap();
    symlink(&code, root.join("alias.rs")).unwrap();
    let host = start_and(&place);
    let path = canonical(&code);

    // The host says what it can do to every client; only one that says so too is served code.
    let (mut old, reply) = Conn::hello(&host);
    assert!(reply["capabilities"]
        .as_array()
        .unwrap()
        .contains(&json!("textFiles")));
    assert_eq!(reply["maxBytes"], 16 * 1024 * 1024);
    for op in ["open", "read", "watch"] {
        assert_eq!(
            old.code(json!({"op": op, "path": path})),
            "not_supported",
            "{op}"
        );
        // And a store of keys says nothing new to it.
        assert_eq!(
            old.code(json!({"op": op, "path": canonical(&root.join(".env"))})),
            "not_supported",
            "{op}"
        );
    }
    assert_eq!(old.event(Duration::from_millis(300)), None);
    // What a client said in its first hello stands: a second one is refused and changes nothing.
    assert_eq!(
        old.code(json!({"op": "hello", "token": host.token, "client": "test",
            "capabilities": ["textFiles"]})),
        "bad_request"
    );
    for op in ["open", "read", "watch"] {
        assert_eq!(
            old.code(json!({"op": op, "path": path})),
            "not_supported",
            "{op} after a second hello"
        );
    }

    let mut app = Conn::hello_text(&host);
    let opened = app.call(json!({"op": "open", "path": path}));
    assert_eq!(opened["path"], json!(path));
    assert_eq!(opened["snapshot"]["text"], "fn serve() {}\n");
    assert_eq!(opened["snapshot"]["hash"], json!(sha(b"fn serve() {}\n")));
    // By another name it opens as the file it is, and is read only by that file's own path.
    let alias = root.join("alias.rs").to_string_lossy().into_owned();
    assert_eq!(
        app.call(json!({"op": "open", "path": alias}))["path"],
        json!(path)
    );
    assert_eq!(app.code(json!({"op": "read", "path": alias})), "denied");
    assert_eq!(
        app.call(json!({"op": "open", "path": canonical(&root.join("Makefile"))}))["snapshot"]
            ["text"],
        "all:\n"
    );
    assert_eq!(
        app.call(json!({"op": "read", "path": path, "ifHash": sha(b"fn serve() {}\n")}))
            ["unchanged"],
        true
    );
    assert_eq!(
        app.call(json!({"op": "watch", "path": path}))["watching"],
        true
    );
    fs::write(&code, "fn serve() { listen() }\n").unwrap();
    let event = app.event(Duration::from_secs(5)).expect("changed");
    assert_eq!(event["op"], "changed");
    assert_eq!(event["path"], json!(path));
    assert_eq!(
        app.call(json!({"op": "read", "path": path}))["snapshot"]["text"],
        "fn serve() { listen() }\n"
    );
    // Deleted and back: watched until it returns, as a Markdown document is.
    fs::remove_file(&code).unwrap();
    assert_eq!(app.event(Duration::from_secs(5)).unwrap()["op"], "changed");
    assert_eq!(app.code(json!({"op": "read", "path": path})), "not_found");
    fs::write(&code, "fn back() {}\n").unwrap();
    assert_eq!(app.event(Duration::from_secs(5)).unwrap()["op"], "changed");
    assert_eq!(
        app.call(json!({"op": "read", "path": path}))["snapshot"]["text"],
        "fn back() {}\n"
    );

    // Known stores of keys are withheld, by a folder on the way and by name, to open, read, and watch.
    for name in [".ssh/config", ".env", ".env.local", "deploy.key", "id_rsa"] {
        let secret = canonical(&root.join(name));
        for op in ["open", "read", "watch"] {
            assert_eq!(
                app.code(json!({"op": op, "path": secret})),
                "withheld",
                "{op} {name}"
            );
        }
    }
    assert_eq!(
        app.call(json!({"op": "open", "path": canonical(&root.join("id_rsa.pub"))}))["snapshot"]
            ["text"],
        "ssh-rsa AAAA\n"
    );
    // What is not UTF-8 text, too large, a page, or outside the root has its own code.
    for (name, code) in [
        ("blob.bin", "not_text"),
        ("huge.log", "too_large"),
        ("page.html", "not_supported"),
        ("app.mdx", "not_supported"),
    ] {
        let named = canonical(&root.join(name));
        assert_eq!(
            app.code(json!({"op": "open", "path": named})),
            code,
            "{name}"
        );
    }
    assert_eq!(
        app.code(json!({"op": "open", "path": root.join("escape.rs").to_string_lossy()})),
        "denied"
    );
    assert_eq!(
        app.code(json!({"op": "open", "path": place.outside.join("secret.rs").to_string_lossy()})),
        "denied"
    );
    assert_eq!(
        app.code(json!({"op": "open", "path": root.join("absent.rs").to_string_lossy()})),
        "not_found"
    );

    // Listing is as it was for both: folders and Markdown, nothing hidden, no code.
    for client in [&mut old, &mut app] {
        let listed = client.call(json!({"op": "list", "dir": root.to_string_lossy()}));
        assert_eq!(
            listed["entries"],
            json!([{"name": "a.md", "kind": "document"}, {"name": "src", "kind": "folder"}])
        );
        let inside = client.call(json!({"op": "list", "dir": root.join("src").to_string_lossy()}));
        assert_eq!(inside["entries"], json!([]));
    }
}

#[test]
fn pdfs_are_bounded_and_go_only_to_a_capable_app() {
    let place = place();
    let path = place.root.join("paper.pdf");
    fs::write(&path, b"%PDF-1.7\n\xff").unwrap();
    let path = canonical(&path);
    let host = start_and(&place);
    let kept = run(&place, &["--", "paper.pdf"]);
    assert!(kept.status.success() && stderr(&kept).contains("kept"));
    let mut text = Conn::hello_text(&host);
    assert!(waiting(&mut text).is_empty());
    assert_eq!(
        text.code(json!({"op":"pdfChunk","path":path,"offset":0})),
        "unknown_op"
    );
    let refused = run(&place, &["--", "paper.pdf"]);
    assert!(!refused.status.success() && stderr(&refused).contains("update"));
    let mut app = Conn::new(&host);
    let hello = app
        .call(json!({"op":"hello","token":host.token,"client":"test","capabilities":["pdfFiles"]}));
    assert!(hello["capabilities"]
        .as_array()
        .unwrap()
        .contains(&json!("pdfFiles")));
    let entries = waiting(&mut app);
    assert_eq!(paths(&entries), ["paper.pdf"]);
    assert_eq!(
        text.code(json!({"op":"take","entry":entries[0]["id"]})),
        "not_found"
    );
    let _newer = Conn::hello_text(&host);
    let command = spawn(&place, &["--", "paper.pdf"]);
    let request = app.event(Duration::from_secs(5)).expect("openRequest");
    assert_eq!(request["path"], json!(path));
    app.send(&json!({"v":1, "id":request["id"], "queued":true}));
    assert!(command.wait_with_output().unwrap().status.success());
    assert_eq!(
        app.code(json!({"op":"pdfChunk","path":path,"offset":1})),
        "bad_request"
    );
    assert_eq!(
        app.code(json!({"op":"pdfChunk","path":path,"offset":1048576})),
        "bad_request"
    );
    assert!(!run(&place, &["--source", "--", "paper.pdf"])
        .status
        .success());
    fs::write(&path, b"plain text").unwrap();
    assert!(!run(&place, &["--", "paper.pdf"]).status.success());
    assert_eq!(
        app.code(json!({"op":"pdfChunk","path":path,"offset":0})),
        "not_supported"
    );
    fs::File::create(&path)
        .unwrap()
        .set_len(64 * 1024 * 1024 + 1)
        .unwrap();
    assert_eq!(
        app.code(json!({"op":"pdfChunk","path":path,"offset":0})),
        "too_large"
    );
    fs::create_dir(place.root.join(".ssh")).unwrap();
    let hidden = place.root.join(".ssh/key.pdf");
    fs::write(&hidden, b"%PDF-1.7").unwrap();
    assert_eq!(
        app.code(json!({"op":"pdfChunk","path":canonical(&hidden),"offset":0})),
        "withheld"
    );
}

#[test]
fn a_code_file_goes_only_to_an_app_that_takes_them_and_waits_only_for_one() {
    let place = place();
    fs::create_dir(place.root.join("src")).unwrap();
    fs::write(place.root.join("src/server.rs"), "fn serve() {}\n").unwrap();
    fs::write(place.root.join("notes.txt"), "notes\n").unwrap();
    let host = start_and(&place);
    let code = canonical(&place.root.join("src/server.rs"));

    // With no app connected the host cannot know which will come: kept, as Markdown is.
    let kept = run(&place, &["--find", "fn serve", "--", "src/server.rs"]);
    assert_eq!(kept.status.code(), Some(0), "{}", stderr(&kept));
    assert_eq!(
        stderr(&kept),
        format!(
            "sidelit: no Sidelit app is connected to {}; kept for when one connects\n",
            hostname()
        )
    );
    assert_eq!(run(&place, &["a.md"]).status.code(), Some(0));

    // An app from before code files is told only of the Markdown, and cannot take the other by its id.
    let (mut old, _) = Conn::hello(&host);
    assert_eq!(paths(&waiting(&mut old)), ["a.md"]);
    // With only such an app connected, nothing is sent and nothing is kept, and the agent is told why.
    let out = run(&place, &["notes.txt"]);
    assert_eq!(out.status.code(), Some(1));
    assert_eq!(
        stderr(&out),
        "sidelit: the connected Sidelit app is too old to open code and text files from this machine; nothing was opened or kept\n"
    );
    assert_eq!(old.event(Duration::from_millis(300)), None);
    assert!(!fs::read_to_string(waiting_file(&place))
        .unwrap()
        .contains("notes.txt"));
    let mut new = Conn::hello_text(&host);
    let listed = waiting(&mut new);
    assert_eq!(paths(&listed), ["a.md", "server.rs"]);
    let entry = listed[1]["id"].clone();
    assert_eq!(listed[1]["path"], json!(code));
    assert_eq!(listed[1]["stopCount"], 1);
    assert_eq!(old.code(json!({"op": "take", "entry": entry})), "not_found");
    assert_eq!(paths(&waiting(&mut new)), ["a.md", "server.rs"]);
    let taken = new.call(json!({"op": "take", "entry": entry}));
    assert_eq!(taken["entry"]["path"], json!(code));
    assert_eq!(
        taken["entry"]["stops"],
        json!([{"find": "fn serve", "note": null}])
    );
    assert_eq!(paths(&waiting(&mut new)), ["a.md"]);
    while old.event(Duration::from_millis(300)).is_some() {}
    while new.event(Duration::from_millis(300)).is_some() {}

    // The app that takes code files is sent one even when an older app said hello after it; Markdown still goes to
    // the app whose hello came last.
    let (mut older, _) = Conn::hello(&host);
    let command = spawn(&place, &["notes.txt"]);
    let request = new.event(Duration::from_secs(5)).expect("openRequest");
    assert_eq!(request["op"], "openRequest");
    assert_eq!(
        request["path"],
        json!(canonical(&place.root.join("notes.txt")))
    );
    new.send(&json!({"v": 1, "id": request["id"], "queued": true}));
    let done = command.wait_with_output().unwrap();
    assert_eq!(done.status.code(), Some(0), "{}", stderr(&done));
    assert!(done.stderr.is_empty());
    assert_eq!(older.event(Duration::from_millis(300)), None);
    assert_eq!(old.event(Duration::from_millis(300)), None);
    let command = spawn(&place, &["a.md"]);
    let request = older.event(Duration::from_secs(5)).expect("openRequest");
    older.send(&json!({"v": 1, "id": request["id"], "queued": true}));
    assert_eq!(command.wait_with_output().unwrap().status.code(), Some(0));

    // An app that refuses it decided: not kept.
    let refused = spawn(&place, &["src/server.rs"]);
    let request = new.event(Duration::from_secs(5)).unwrap();
    new.send(&json!({"v": 1, "id": request["id"], "error": {"code": "refused"}}));
    let refused = refused.wait_with_output().unwrap();
    assert_eq!(refused.status.code(), Some(1));
    assert!(stderr(&refused).contains("did not accept"));
}

#[test]
fn command_refuses_what_it_cannot_open_without_naming_it() {
    let place = place();
    let root = &place.root;
    fs::create_dir(root.join("docs")).unwrap();
    fs::write(root.join("page.html"), "<p>").unwrap();
    fs::write(root.join("page.HTM"), "<p>").unwrap();
    fs::write(root.join("app.mdx"), "# App").unwrap();
    // A page is not opened as text, and a store of keys is not served: said before the host is asked.
    fs::create_dir(root.join(".ssh")).unwrap();
    fs::write(root.join(".ssh/config"), "Host *\n").unwrap();
    fs::write(root.join(".env"), "TOKEN=1\n").unwrap();
    fs::write(root.join("id_ed25519"), "key\n").unwrap();
    fs::write(root.join("server.pem"), "key\n").unwrap();
    // Read by the host before anything is handed over.
    fs::write(root.join("blob.bin"), [0xff, 0xfe, 0x00]).unwrap();
    fs::File::create(root.join("huge.log"))
        .unwrap()
        .set_len(16 * 1024 * 1024 + 1)
        .unwrap();
    fs::write(place.outside.join("secret.rs"), "fn secret() {}").unwrap();
    symlink(place.outside.join("secret.md"), root.join("escape.md")).unwrap();
    symlink(place.outside.join("secret.rs"), root.join("escape.rs")).unwrap();
    symlink(root.join(".env"), root.join("settings.txt")).unwrap();
    let _host = start_and(&place);
    for (args, needle) in [
        (vec!["docs"], "folder"),
        (vec!["page.html"], "HTML and MDX files do not open"),
        (vec!["page.HTM"], "HTML and MDX files do not open"),
        (
            vec!["--find", "App", "--", "app.mdx"],
            "HTML and MDX files do not open",
        ),
        (vec![".ssh/config"], "keys, credentials, or .env files"),
        (vec![".env"], "keys, credentials, or .env files"),
        (vec!["id_ed25519"], "keys, credentials, or .env files"),
        (vec!["server.pem"], "keys, credentials, or .env files"),
        (vec!["settings.txt"], "keys, credentials, or .env files"),
        (vec!["blob.bin"], "is not UTF-8 text"),
        (vec!["huge.log"], "larger than 16 MiB"),
        (vec!["escape.rs"], "outside the folder"),
        (vec!["--", "missing-report.md"], "does not exist"),
        (vec!["--", "missing-code.rs"], "does not exist"),
        (vec!["escape.md"], "outside the folder"),
        (vec![], "give the file to open"),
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
            .env("XDG_STATE_HOME", state_of(&place.runtime))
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
        .env("XDG_STATE_HOME", state_of(&place.runtime))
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
        .env("XDG_STATE_HOME", state_of(&place.runtime))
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
        .env("XDG_STATE_HOME", state_of(&place.runtime))
        .output()
        .unwrap()
}

fn host_command(place: &Place, home: &Path, args: &[&str]) -> Output {
    Command::new(BIN)
        .args(args)
        .env("HOME", home)
        .env_remove("PI_CODING_AGENT_DIR")
        .env_remove("CLAUDE_CONFIG_DIR")
        .env("XDG_RUNTIME_DIR", &place.runtime)
        .env("XDG_STATE_HOME", state_of(&place.runtime))
        .env(
            "SIDELIT_TEST_CLAUDE_FOLDER",
            claude_folder_of(&place.runtime),
        )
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

/// `serve --detach` run as the given program would, with its output read to the end on another thread, so a host
/// that kept the command's output open fails the test instead of hanging it.
fn detach(place: &Place, extra: &[&str]) -> (Option<i32>, Vec<u8>, Duration) {
    let started = Instant::now();
    let mut child = Command::new(BIN)
        .args(["serve", "--detach", "--root"])
        .arg(&place.root)
        .args(extra)
        .env("XDG_RUNTIME_DIR", &place.runtime)
        .env("XDG_STATE_HOME", state_of(&place.runtime))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let (mut out, mut err) = (child.stdout.take().unwrap(), child.stderr.take().unwrap());
    let (send, receive) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = out.read_to_end(&mut bytes);
        let _ = err.read_to_end(&mut bytes);
        let _ = send.send(bytes);
    });
    let output = receive
        .recv_timeout(Duration::from_secs(10))
        .expect("the command's output ends when it returns");
    let code = child.wait().unwrap().code();
    (code, output, started.elapsed())
}

/// Its session and process group are its own, so no group of the terminal's that started it holds it. That it
/// survives the terminal's hang-up is `a_detached_host_outlives_the_terminal_that_started_it`.
#[test]
fn a_detached_host_leads_its_own_session_and_a_second_start_starts_nothing() {
    let place = place();
    let _stop = Stopper::of(&place);
    assert!(status_at(&place.runtime).is_none());
    let (code, output, _) = detach(&place, &["--listen", "127.0.0.1:0"]);
    assert_eq!(code, Some(0), "{}", String::from_utf8_lossy(&output));
    let status = status_at(&place.runtime).expect("the host answers on its socket");
    let pid = status["pid"].as_i64().expect("its process id") as libc::pid_t;
    assert!(pid > 1);
    assert_eq!(status["detached"], true);
    unsafe {
        assert_eq!(libc::getsid(pid), pid, "it leads its own session");
        assert_eq!(libc::getpgid(pid), pid);
        assert_ne!(libc::getpgid(pid), libc::getpgid(0));
        assert_ne!(libc::getsid(pid), libc::getsid(0));
    }

    // A second start finds it and starts nothing; the first still holds the socket.
    let (code, output, took) = detach(&place, &["--listen", "127.0.0.1:0"]);
    assert_eq!(code, Some(1), "{}", String::from_utf8_lossy(&output));
    assert!(took < Duration::from_secs(8));
    assert_eq!(status_at(&place.runtime).unwrap()["pid"], status["pid"]);

    // Never on standard input and output.
    let (code, _, _) = detach(&place, &["--stdio"]);
    assert_eq!(code, Some(2));
}

#[test]
fn a_detached_start_returns_at_once_with_nothing_printed() {
    let place = place();
    let _stop = Stopper::of(&place);
    let (code, output, took) = detach(&place, &["--listen", "127.0.0.1:0"]);
    assert_eq!(code, Some(0), "{}", String::from_utf8_lossy(&output));
    assert!(output.is_empty(), "{}", String::from_utf8_lossy(&output));
    assert!(took < Duration::from_secs(5), "{took:?}");
    assert!(status_at(&place.runtime).is_some_and(|s| s["pid"].is_i64()));
    // It serves documents as `serve` does.
    let out = listening(&place);
    let line: Value = serde_json::from_slice(&out.stdout).unwrap();
    let port = line["port"].as_u64().unwrap() as u16;
    let token = line["token"].as_str().unwrap().to_string();
    let mut conn = {
        let stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(10)))
            .unwrap();
        Conn {
            reader: BufReader::new(stream.try_clone().unwrap()),
            writer: stream,
            events: VecDeque::new(),
            next: 0,
        }
    };
    let hello = conn.call(json!({"op": "hello", "token": token, "client": "test"}));
    assert!(hello.get("error").is_none(), "{hello}");
    let opened = conn.call(json!({"op": "open", "path": place.root.join("a.md")}));
    assert_eq!(opened["snapshot"]["text"], "# A\n", "{opened}");
}

/// Stops, when the test ends, passed or not, every host of one place, each by its own process id: the one its
/// private socket names, and any whose command line names the place's root, which no other process's does. Never
/// by name, which would reach a host of the person's own. Made before the first assertion of a test that starts one.
struct Stopper {
    runtime: PathBuf,
    root: PathBuf,
}

impl Stopper {
    fn of(place: &Place) -> Stopper {
        Stopper {
            runtime: place.runtime.clone(),
            root: place.root.clone(),
        }
    }

    /// The process ids of this place's hosts now.
    fn pids(&self) -> Vec<libc::pid_t> {
        let mut pids: Vec<libc::pid_t> = Command::new("pgrep")
            .args(["-f", "--"])
            .arg(&self.root)
            .output()
            .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
            .unwrap_or_default()
            .lines()
            .filter_map(|l| l.trim().parse().ok())
            .collect();
        if let Some(pid) = status_at(&self.runtime).and_then(|s| s["pid"].as_i64()) {
            pids.push(pid as libc::pid_t);
        }
        let me = std::process::id() as libc::pid_t;
        pids.retain(|&pid| pid > 1 && pid != me);
        pids.sort_unstable();
        pids.dedup();
        pids
    }
}

impl Drop for Stopper {
    fn drop(&mut self) {
        let alive = |pid| unsafe { libc::kill(pid, 0) == 0 };
        for pid in self.pids() {
            unsafe { libc::kill(pid, libc::SIGTERM) };
            let start = Instant::now();
            while alive(pid) && start.elapsed() < Duration::from_secs(3) {
                // A plain host the test started is its child until it is reaped.
                unsafe { libc::waitpid(pid, std::ptr::null_mut(), libc::WNOHANG) };
                std::thread::sleep(Duration::from_millis(20));
            }
            if alive(pid) {
                unsafe { libc::kill(pid, libc::SIGKILL) };
            }
        }
    }
}

/// The answer to `status` on the private socket in `runtime`, or None when nothing answers there.
fn status_at(runtime: &Path) -> Option<Value> {
    let mut stream =
        std::os::unix::net::UnixStream::connect(runtime.join("sidelit/host.sock")).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
    stream.write_all(b"{\"v\":1,\"op\":\"status\"}\n").ok()?;
    let mut line = String::new();
    BufReader::new(stream).read_line(&mut line).ok()?;
    serde_json::from_str(&line).ok()
}

/// The app's start script, as `rex.rs` holds it, so the test runs exactly what the app runs.
fn start_script() -> String {
    let source = include_str!("../../src-tauri/src/remote/rex.rs");
    let begin = source.find("const START: &str = r#\"").unwrap() + "const START: &str = r#\"".len();
    let end = begin + source[begin..].find("\"#;").unwrap();
    source[begin..end].to_string()
}

#[cfg(target_os = "macos")]
const TIOCSCTTY: libc::c_ulong = 0x2000_7461;
#[cfg(not(target_os = "macos"))]
const TIOCSCTTY: libc::c_ulong = libc::TIOCSCTTY as libc::c_ulong;

/// The start script in a terminal of its own, as in a Rex pane: the shell leads a new session whose controlling
/// terminal is a fresh pseudo-terminal. When the shell exits, the system hangs up that terminal's foreground
/// process group; then the test closes the terminal too. The host, held in that group for a moment before it leaves
/// it (a debug build's pause), must not die of either.
#[test]
fn a_detached_host_outlives_the_terminal_that_started_it() {
    use std::os::unix::process::CommandExt;
    let place = place();
    let _stop = Stopper::of(&place);
    let bin = place.root.parent().unwrap().join("pathbin");
    fs::create_dir(&bin).unwrap();
    symlink(BIN, bin.join("sidelit-host")).unwrap();

    let master = unsafe { libc::posix_openpt(libc::O_RDWR | libc::O_NOCTTY) };
    assert!(master >= 0);
    let name = unsafe {
        assert_eq!(libc::grantpt(master), 0);
        assert_eq!(libc::unlockpt(master), 0);
        std::ffi::CStr::from_ptr(libc::ptsname(master)).to_owned()
    };
    let pause = Duration::from_millis(800);
    let started = Instant::now();
    let mut shell = unsafe {
        Command::new("/bin/sh")
            .args(["-c", &start_script()])
            .env_clear()
            .env("PATH", format!("{}:/usr/bin:/bin", bin.display()))
            .env("HOME", &place.root)
            .env("XDG_RUNTIME_DIR", &place.runtime)
            .env("XDG_STATE_HOME", state_of(&place.runtime))
            .env(
                "SIDELIT_TEST_DETACH_PAUSE_MS",
                pause.as_millis().to_string(),
            )
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .pre_exec(move || {
                if libc::setsid() < 0 {
                    return Err(std::io::Error::last_os_error());
                }
                let tty = libc::open(name.as_ptr(), libc::O_RDWR);
                if tty < 0 || libc::ioctl(tty, TIOCSCTTY as _, 0) != 0 {
                    return Err(std::io::Error::last_os_error());
                }
                for target in 0..=2 {
                    libc::dup2(tty, target);
                }
                libc::close(tty);
                libc::close(master);
                Ok(())
            })
            .spawn()
            .unwrap()
    };
    let ended = shell.wait().unwrap();
    let took = started.elapsed();
    unsafe { libc::close(master) };
    assert_eq!(ended.code(), Some(0), "the start script");
    // Past the pause, so a host that is still alive has bound its socket whatever the command did.
    std::thread::sleep(pause);
    let status = status_at(&place.runtime).expect("the host outlived its terminal");
    assert_eq!(status["detached"], true);
    let pid = status["pid"].as_i64().unwrap() as libc::pid_t;
    unsafe {
        assert_eq!(libc::getsid(pid), pid, "it leads its own session");
        assert_ne!(libc::getsid(pid), shell.id() as libc::pid_t);
    }
    assert_eq!(listening(&place).status.code(), Some(0));
    // The command returned only once the host had left the terminal.
    assert!(took >= pause, "{took:?}");
}

/// Something of this user's on a place's private socket that answers every line with `reply`, or, with None, reads
/// and never answers.
fn stand_in_socket(place: &Place, reply: Option<Value>) {
    use std::os::unix::net::UnixListener;
    let folder = place.runtime.join("sidelit");
    let _ = fs::create_dir(&folder);
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o700)).unwrap();
    let listener = UnixListener::bind(folder.join("host.sock")).unwrap();
    std::thread::spawn(move || {
        let mut held = Vec::new();
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { return };
            let mut line = String::new();
            let _ = BufReader::new(&stream).read_line(&mut line);
            match &reply {
                Some(reply) => {
                    let _ = stream.write_all(format!("{reply}\n").as_bytes());
                }
                None => held.push(stream),
            }
        }
    });
}

#[test]
fn a_detached_start_refuses_only_a_host_the_app_can_reach() {
    for (holder, takes_over) in [
        // A host on standard input and output: it answers, but has no port for the app.
        (
            Some(json!({"v": 1, "error": {"code": "not_listening"}})),
            true,
        ),
        // One that never answers.
        (None, true),
        // A host the app reaches: left alone.
        (
            Some(json!({"v": 1, "port": 40213, "token": "ab".repeat(32), "version": "0.12.18"})),
            false,
        ),
    ] {
        let place = place();
        let _stop = Stopper::of(&place);
        stand_in_socket(&place, holder.clone());
        let (code, output, _) = detach(&place, &["--listen", "127.0.0.1:0"]);
        let said = String::from_utf8_lossy(&output).into_owned();
        let now = listening(&place);
        let line: Value = serde_json::from_slice(&now.stdout).unwrap_or_default();
        if takes_over {
            assert_eq!(code, Some(0), "{holder:?}: {said}");
            assert_ne!(line["port"], 40213, "{holder:?}");
            assert_eq!(status_at(&place.runtime).unwrap()["detached"], true);
        } else {
            assert_eq!(code, Some(1), "{said}");
            assert!(said.contains("already running"), "{said}");
            assert_eq!(line["port"], 40213);
        }
    }
}

#[test]
fn two_detached_starts_at_once_leave_one_host() {
    for round in 0..8 {
        let place = place();
        let stop = Stopper::of(&place);
        let gate = std::sync::Arc::new(std::sync::Barrier::new(2));
        let starts: Vec<_> = (0..2)
            .map(|_| {
                let gate = std::sync::Arc::clone(&gate);
                let (root, runtime) = (place.root.clone(), place.runtime.clone());
                std::thread::spawn(move || {
                    let mut command = Command::new(BIN);
                    command
                        .args(["serve", "--detach", "--root"])
                        .arg(&root)
                        .args(["--listen", "127.0.0.1:0"])
                        .env("XDG_RUNTIME_DIR", &runtime)
                        .env("XDG_STATE_HOME", state_of(&runtime))
                        .stdin(Stdio::null())
                        .stdout(Stdio::null())
                        .stderr(Stdio::null());
                    gate.wait();
                    command.status().unwrap().code()
                })
            })
            .collect();
        let mut codes: Vec<Option<i32>> = starts.into_iter().map(|t| t.join().unwrap()).collect();
        codes.sort();
        let hosts = stop.pids();
        assert_eq!(hosts.len(), 1, "round {round}: {hosts:?}, codes {codes:?}");
        assert_eq!(codes, [Some(0), Some(1)], "round {round}");
        let status = status_at(&place.runtime).expect("the one host answers");
        assert_eq!(status["pid"].as_i64(), Some(hosts[0] as i64));
        assert_eq!(listening(&place).status.code(), Some(0));
    }
}

fn stop_at(place: &Place) -> Output {
    Command::new(BIN)
        .arg("stop")
        .env("XDG_RUNTIME_DIR", &place.runtime)
        .env("XDG_STATE_HOME", state_of(&place.runtime))
        .output()
        .unwrap()
}

#[test]
fn stop_ends_only_the_host_on_its_own_socket() {
    let (place, other) = (place(), place());
    let _stop = (Stopper::of(&place), Stopper::of(&other));
    // Nothing to stop.
    let none = stop_at(&place);
    assert_eq!(none.status.code(), Some(1));
    assert!(none.stdout.is_empty());
    assert!(
        stderr(&none).contains("no Sidelit host is running"),
        "{}",
        stderr(&none)
    );

    // Another process of the same name, a plan hook waiting for its input, and a host on another socket.
    let mut hook = Command::new(BIN)
        .args(["hook", "claude-code"])
        .env("HOME", place.root.parent().unwrap())
        .env("XDG_RUNTIME_DIR", &place.runtime)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut elsewhere = start_and(&other);

    // A host in the background.
    let (code, _, _) = detach(&place, &["--listen", "127.0.0.1:0"]);
    assert_eq!(code, Some(0));
    let pid = status_at(&place.runtime).unwrap()["pid"].as_i64().unwrap();
    let out = stop_at(&place);
    assert_eq!(out.status.code(), Some(0), "{}", stderr(&out));
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        format!("Stopped the Sidelit host, process {pid}.\n")
    );
    assert!(status_at(&place.runtime).is_none());
    assert_eq!(listening(&place).status.code(), Some(1));

    // A plain one, in a terminal.
    let mut plain = start_and(&place);
    let out = stop_at(&place);
    assert_eq!(out.status.code(), Some(0), "{}", stderr(&out));
    assert!(
        plain.child.wait().unwrap().code().is_none(),
        "ended by a signal"
    );
    assert_eq!(stop_at(&place).status.code(), Some(1));

    // Left alone.
    assert!(
        hook.try_wait().unwrap().is_none(),
        "the plan hook still runs"
    );
    assert!(elsewhere.child.try_wait().unwrap().is_none());
    assert_eq!(listening(&other).status.code(), Some(0));
    let _ = hook.kill();
    let _ = hook.wait();
    let _ = elsewhere.child.kill();

    // Under the command's name it is a file name, never a stop.
    let mut again = start_and(&place);
    let out = run(&place, &["stop"]);
    assert_eq!(out.status.code(), Some(2));
    assert!(again.child.try_wait().unwrap().is_none());
    assert_eq!(stop_at(&place).status.code(), Some(0));
    let _ = again.child.wait();
    // Usage.
    let out = Command::new(BIN).args(["stop", "--all"]).output().unwrap();
    assert_eq!(out.status.code(), Some(2));
}

/// A descriptor the starter left open (here the write end of a pipe whose read end the test holds, at 47) is closed
/// in the host, so whoever waits on it sees its end once the host is up.
#[test]
fn a_detached_host_closes_what_it_inherited() {
    use std::os::unix::process::CommandExt;
    let place = place();
    let _stop = Stopper::of(&place);
    let mut ends = [0; 2];
    assert_eq!(unsafe { libc::pipe(ends.as_mut_ptr()) }, 0);
    for fd in ends {
        unsafe { libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC) };
    }
    let [read, write] = ends;
    let status = unsafe {
        Command::new(BIN)
            .args(["serve", "--detach", "--root"])
            .arg(&place.root)
            .args(["--listen", "127.0.0.1:0"])
            .env("XDG_RUNTIME_DIR", &place.runtime)
            .env("XDG_STATE_HOME", state_of(&place.runtime))
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            // Only in this child: open across exec at a number of its own.
            .pre_exec(move || {
                if libc::dup2(write, 47) < 0 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            })
            .status()
            .unwrap()
    };
    unsafe { libc::close(write) };
    assert_eq!(status.code(), Some(0));
    assert!(status_at(&place.runtime).is_some(), "the host is up");
    let mut poll = libc::pollfd {
        fd: read,
        events: libc::POLLIN,
        revents: 0,
    };
    let ready = unsafe { libc::poll(&mut poll, 1, 5000) };
    let mut byte = 0u8;
    let got = if ready == 1 {
        unsafe { libc::read(read, (&mut byte as *mut u8).cast(), 1) }
    } else {
        -1
    };
    unsafe { libc::close(read) };
    assert_eq!(got, 0, "end of file: no process holds the pipe's write end");
}

#[test]
fn a_host_on_standard_input_is_not_listening() {
    let place = place();
    let mut child = Command::new(BIN)
        .args(["serve", "--root"])
        .arg(&place.root)
        .arg("--stdio")
        .env("XDG_RUNTIME_DIR", &place.runtime)
        .env("XDG_STATE_HOME", state_of(&place.runtime))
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
    assert!(text.contains("Pi: no agent folder"), "{text}");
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

/// SID-101: the plan hook is off unless the person asks for it by name, and setup adds and removes only its entry.
#[test]
fn setup_adds_the_claude_code_plan_hook_only_when_asked_and_takes_it_out() {
    let place = place();
    let home = tempfile::tempdir().unwrap();
    let settings = home.path().join(".claude/settings.json");
    fs::create_dir_all(settings.parent().unwrap()).unwrap();
    let original = "{\n  \"model\": \"opus\"\n}\n";
    fs::write(&settings, original).unwrap();
    // Plain setup never touches it.
    host_command(&place, home.path(), &["setup"]);
    assert_eq!(fs::read_to_string(&settings).unwrap(), original);
    let doctor = host_command(&place, home.path(), &["doctor", "--json"]);
    let doctor: Value = serde_json::from_slice(&doctor.stdout).unwrap();
    assert_eq!(doctor["claudeHook"]["state"], "missing");
    let added = host_command(&place, home.path(), &["setup", "--claude-hook", "--json"]);
    assert_eq!(added.status.code(), Some(0), "{}", stderr(&added));
    let added: Value = serde_json::from_slice(&added.stdout).unwrap();
    assert_eq!(added["results"][0]["status"], "installed");
    let value: Value = serde_json::from_str(&fs::read_to_string(&settings).unwrap()).unwrap();
    assert_eq!(value["model"], "opus");
    let entry = &value["hooks"]["PermissionRequest"][0];
    assert_eq!(entry["matcher"], "ExitPlanMode");
    assert_eq!(entry["hooks"][0]["timeout"], 86400);
    let command = entry["hooks"][0]["command"].as_str().unwrap();
    assert!(
        command.starts_with('\'') && command.ends_with("/sidelit-host' hook claude-code"),
        "{command}"
    );
    let doctor = host_command(&place, home.path(), &["doctor", "--json"]);
    let doctor: Value = serde_json::from_slice(&doctor.stdout).unwrap();
    assert_eq!(doctor["claudeHook"]["state"], "current");
    let removed = host_command(&place, home.path(), &["setup", "--claude-hook", "--remove"]);
    assert_eq!(removed.status.code(), Some(0));
    assert_eq!(fs::read_to_string(&settings).unwrap(), original);
    // A file it cannot read is left alone, with exit 1.
    fs::write(&settings, "{ // mine\n}").unwrap();
    let kept = host_command(&place, home.path(), &["setup", "--claude-hook"]);
    assert_eq!(kept.status.code(), Some(1));
    assert_eq!(fs::read_to_string(&settings).unwrap(), "{ // mine\n}");
    let bad = host_command(&place, home.path(), &["setup", "--remove"]);
    assert_eq!(bad.status.code(), Some(2));
}

/// Plain `sidelit-host setup` never touches Claude Code's settings, so for a plan hook whose Sidelit is gone doctor
/// names the command that points the entry at this one.
#[test]
fn doctor_names_the_command_that_mends_a_plan_hook_whose_sidelit_is_gone() {
    let place = place();
    let home = tempfile::tempdir().unwrap();
    let settings = home.path().join(".claude/settings.json");
    fs::create_dir_all(settings.parent().unwrap()).unwrap();
    fs::write(&settings, "{}\n").unwrap();
    let added = host_command(&place, home.path(), &["setup", "--claude-hook"]);
    assert_eq!(added.status.code(), Some(0), "{}", stderr(&added));
    let doctor =
        || String::from_utf8(host_command(&place, home.path(), &["doctor"]).stdout).unwrap();
    let text = doctor();
    assert!(text.contains("Claude Code plan hook: on\n"), "{text}");
    // The same entry, running a Sidelit that is no longer there.
    let mut value: Value = serde_json::from_str(&fs::read_to_string(&settings).unwrap()).unwrap();
    let gone = fs::canonicalize(home.path()).unwrap().join("gone/sidelit");
    value["hooks"]["PermissionRequest"][0]["hooks"][0]["command"] =
        json!(format!("'{}' hook claude-code", gone.display()));
    let broken = format!("{}\n", serde_json::to_string_pretty(&value).unwrap());
    fs::write(&settings, &broken).unwrap();
    let state = host_command(&place, home.path(), &["doctor", "--json"]);
    let state: Value = serde_json::from_slice(&state.stdout).unwrap();
    assert_eq!(state["claudeHook"]["state"], "broken");
    let text = doctor();
    assert!(
        text.contains("Claude Code plan hook: on, but the Sidelit it runs is gone; sidelit-host setup --claude-hook points it at this one\n"),
        "{text}"
    );
    // Plain setup leaves it, and the command doctor named mends it.
    host_command(&place, home.path(), &["setup"]);
    assert_eq!(fs::read_to_string(&settings).unwrap(), broken);
    let mended = host_command(&place, home.path(), &["setup", "--claude-hook", "--json"]);
    assert_eq!(mended.status.code(), Some(0), "{}", stderr(&mended));
    let mended: Value = serde_json::from_slice(&mended.stdout).unwrap();
    assert_eq!(mended["results"][0]["status"], "updated");
    let text = doctor();
    assert!(text.contains("Claude Code plan hook: on\n"), "{text}");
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

    assert_eq!(value["waiting"]["count"], 0);

    fs::write(place.root.join("report.md"), "r").unwrap();
    assert_eq!(run(&place, &["a.md"]).status.code(), Some(0));
    assert_eq!(run(&place, &["report.md"]).status.code(), Some(0));
    let (_app, _) = Conn::hello(&host);
    let connected = host_command(&place, home.path(), &["doctor"]);
    assert_eq!(connected.status.code(), Some(0));
    let text = String::from_utf8(connected.stdout).unwrap();
    assert!(text.contains("1 Sidelit app is connected"), "{text}");
    assert!(
        text.contains("Documents waiting: 2, kept until a Sidelit app connects and lists them."),
        "{text}"
    );
    assert!(!text.contains(place.root.to_str().unwrap()), "{text}");
    assert!(!text.contains("report.md"), "{text}");
    let value: Value =
        serde_json::from_slice(&host_command(&place, home.path(), &["doctor", "--json"]).stdout)
            .unwrap();
    assert_eq!(value["waiting"], json!({"count": 2}));
}

fn waiting_file(place: &Place) -> PathBuf {
    state_of(&place.runtime).join("sidelit/waiting.json")
}

fn waiting(app: &mut Conn) -> Vec<Value> {
    let reply = app.call(json!({"op": "waiting"}));
    reply["entries"]
        .as_array()
        .unwrap_or_else(|| panic!("{reply}"))
        .clone()
}

fn paths(entries: &[Value]) -> Vec<String> {
    entries
        .iter()
        .map(|e| {
            Path::new(e["path"].as_str().unwrap())
                .file_name()
                .unwrap()
                .to_string_lossy()
                .into_owned()
        })
        .collect()
}

#[test]
fn kept_requests_are_bounded_listed_once_private_and_survive_a_restart() {
    let place = place();
    for i in 0..200 {
        fs::write(place.root.join(format!("r{i:03}.md")), "x").unwrap();
    }
    let host = start_and(&place);
    assert!(
        !state_of(&place.runtime).exists(),
        "nothing is written until something is kept"
    );
    assert_eq!(run(&place, &["a.md"]).status.code(), Some(0));
    for i in 0..200 {
        let out = run(&place, &[&format!("r{i:03}.md")]);
        assert_eq!(out.status.code(), Some(0), "{}", stderr(&out));
    }
    // The same document again: once, as the newest, with the newest request's fields.
    assert_eq!(
        run(&place, &["--source", "--find", "x", "--", "r000.md"])
            .status
            .code(),
        Some(0)
    );
    let (mut app, _) = Conn::hello(&host);
    let before = waiting(&mut app);
    assert_eq!(before.len(), 200, "the oldest fell off");
    assert_eq!(paths(&before)[0], "r000.md");
    assert_eq!(before[0]["source"], true);
    assert_eq!(before[0]["stopCount"], 1);
    assert_eq!(paths(&before)[1], "r199.md");
    assert_eq!(paths(&before)[199], "r001.md");
    assert!(!paths(&before).contains(&"a.md".to_string()));
    assert_eq!(paths(&before).iter().filter(|p| *p == "r000.md").count(), 1);
    let at = before[0]["at"].as_u64().unwrap();
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs();
    assert!(at <= now && now - at < 120, "{at} {now}");
    for entry in &before {
        let id = entry["id"].as_str().unwrap();
        assert!(!id.is_empty() && id.len() <= 64);
    }

    let mode = |p: &Path| fs::symlink_metadata(p).unwrap().permissions().mode() & 0o777;
    let file = waiting_file(&place);
    assert_eq!(mode(file.parent().unwrap()), 0o700);
    assert_eq!(mode(&file), 0o600);
    let stored: Value = serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
    assert_eq!(stored["version"], 1);
    assert_eq!(stored["entries"].as_array().unwrap().len(), 200);

    drop(app);
    drop(host);
    let again = start_and(&place);
    let (mut app, _) = Conn::hello(&again);
    assert_eq!(waiting(&mut app), before, "the list outlives the host");
}

#[test]
fn a_list_from_a_newer_host_is_left_alone_and_a_broken_one_set_aside() {
    let place = place();
    let file = waiting_file(&place);
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    let newer = r#"{"version":9,"entries":[{"shape":"unknown"}]}"#;
    fs::write(&file, newer).unwrap();
    let host = start_and(&place);
    let out = run(&place, &["a.md"]);
    assert_eq!(out.status.code(), Some(1));
    assert!(
        stderr(&out).ends_with("nothing was opened\n"),
        "{}",
        stderr(&out)
    );
    assert_eq!(fs::read_to_string(&file).unwrap(), newer);
    let (mut app, _) = Conn::hello(&host);
    assert_eq!(app.code(json!({"op": "waiting"})), "unavailable");
    let home = tempfile::tempdir().unwrap();
    let doctor = host_command(&place, home.path(), &["doctor"]);
    let text = String::from_utf8(doctor.stdout).unwrap();
    assert!(
        text.contains("Documents waiting: unknown; the list was written by a newer Sidelit host."),
        "{text}"
    );
    drop(app);
    drop(host);

    fs::write(&file, "{\"version\":1,\"entries\":[{").unwrap();
    let host = start_and(&place);
    assert_eq!(run(&place, &["a.md"]).status.code(), Some(0));
    let aside: Vec<PathBuf> = fs::read_dir(file.parent().unwrap())
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.to_string_lossy().contains("waiting.json.unreadable-"))
        .collect();
    assert_eq!(aside.len(), 1, "set aside, not deleted");
    assert_eq!(
        fs::read_to_string(&aside[0]).unwrap(),
        "{\"version\":1,\"entries\":[{"
    );
    let (mut app, _) = Conn::hello(&host);
    assert_eq!(paths(&waiting(&mut app)), ["a.md"]);
}

#[test]
fn concurrent_takes_have_one_winner() {
    let place = place();
    let host = start_and(&place);
    assert!(run(&place, &["--", "a.md"]).status.success());
    let (mut one, _) = Conn::hello(&host);
    let (mut two, _) = Conn::hello(&host);
    let id = waiting(&mut one)[0]["id"].clone();
    let gate = std::sync::Barrier::new(2);
    let take = |client: &mut Conn| {
        gate.wait();
        client.call(json!({"op": "take", "entry": id}))
    };
    let replies = std::thread::scope(|scope| {
        let first = scope.spawn(|| take(&mut one));
        let second = take(&mut two);
        [first.join().unwrap(), second]
    });
    assert_eq!(replies.iter().filter(|r| r["entry"].is_object()).count(), 1);
    assert_eq!(
        replies
            .iter()
            .filter(|r| r["error"]["code"] == "not_found")
            .count(),
        1
    );
    assert!(waiting(&mut one).is_empty());
}

#[test]
fn take_and_dismiss_are_seen_by_every_client_and_happen_once() {
    let place = place();
    for name in ["b.md", "c.md"] {
        fs::write(place.root.join(name), "x").unwrap();
    }
    let host = start_and(&place);
    let out = run(&place, &["--find", "A", "--note", "look", "--", "a.md"]);
    assert_eq!(out.status.code(), Some(0));
    assert_eq!(run(&place, &["b.md"]).status.code(), Some(0));
    assert_eq!(run(&place, &["c.md"]).status.code(), Some(0));
    let (mut one, _) = Conn::hello(&host);
    let (mut two, _) = Conn::hello(&host);
    let listed = waiting(&mut one);
    assert_eq!(listed, waiting(&mut two));
    let id = |name: &str| {
        listed
            .iter()
            .find(|e| e["path"].as_str().unwrap().ends_with(name))
            .unwrap()["id"]
            .clone()
    };

    let taken = one.call(json!({"op": "take", "entry": id("a.md")}));
    assert_eq!(
        taken["entry"]["path"],
        json!(canonical(&place.root.join("a.md")))
    );
    assert_eq!(
        taken["entry"]["stops"],
        json!([{"find": "A", "note": "look"}])
    );
    assert_eq!(taken["entry"]["append"], false);
    let changed = json!({"v": 1, "op": "waitingChanged"});
    assert_eq!(two.event(Duration::from_secs(2)), Some(changed.clone()));
    assert_eq!(one.event(Duration::from_secs(2)), Some(changed.clone()));
    assert_eq!(
        two.code(json!({"op": "take", "entry": id("a.md")})),
        "not_found"
    );
    assert_eq!(paths(&waiting(&mut two)), ["c.md", "b.md"]);

    let dismissed = two.call(json!({"op": "dismiss", "entries": [id("b.md"), id("a.md")]}));
    assert_eq!(dismissed["dismissed"], 1);
    assert_eq!(one.event(Duration::from_secs(2)), Some(changed.clone()));
    assert_eq!(paths(&waiting(&mut one)), ["c.md"]);
    assert_eq!(
        one.call(json!({"op": "dismiss", "entries": [id("b.md")]}))["dismissed"],
        0
    );
    assert_eq!(
        one.event(Duration::from_millis(300)),
        None,
        "nothing changed"
    );

    for bad in [
        json!({"op": "take"}),
        json!({"op": "take", "entry": 7}),
        json!({"op": "take", "entry": "../x"}),
        json!({"op": "take", "entry": "a".repeat(65)}),
        json!({"op": "dismiss"}),
        json!({"op": "dismiss", "entries": []}),
        json!({"op": "dismiss", "entries": "c"}),
        json!({"op": "dismiss", "entries": [1]}),
        json!({"op": "dismiss", "entries": vec!["a"; 201]}),
    ] {
        assert_eq!(one.code(bad.clone()), "bad_request", "{bad}");
    }
    assert_eq!(paths(&waiting(&mut two)), ["c.md"]);
}

#[test]
fn a_client_that_never_asks_works_as_before() {
    let place = place();
    let host = start_and(&place);
    assert_eq!(run(&place, &["a.md"]).status.code(), Some(0));
    let (mut old, _) = Conn::hello(&host);
    let command = spawn(&place, &["--", "a.md"]);
    let request = old.event(Duration::from_secs(5)).expect("openRequest");
    assert_eq!(request["op"], "openRequest");
    old.send(&json!({"v": 1, "id": request["id"], "queued": true}));
    let done = command.wait_with_output().unwrap();
    assert_eq!(done.status.code(), Some(0));
    assert!(done.stderr.is_empty(), "queued says nothing");
    assert_eq!(old.call(json!({"op": "ping"}))["pong"], true);
    // What was kept before stays kept until a client takes or dismisses it.
    let (mut new, _) = Conn::hello(&host);
    assert_eq!(paths(&waiting(&mut new)), ["a.md"]);
}

#[test]
fn no_document_text_or_name_reaches_standard_error() {
    let place = place();
    let secret = place.root.join("private-report.md");
    fs::write(&secret, "# TOPSECRET\n").unwrap();
    let log = place.runtime.with_file_name("host.err");
    let mut child = Command::new(BIN)
        .args(["serve", "--root"])
        .arg(&place.root)
        .args(["--listen", "127.0.0.1:0"])
        .env("XDG_RUNTIME_DIR", &place.runtime)
        .env("XDG_STATE_HOME", state_of(&place.runtime))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(fs::File::create(&log).unwrap())
        .spawn()
        .unwrap();
    let mut first = String::new();
    BufReader::new(child.stdout.take().unwrap())
        .read_line(&mut first)
        .unwrap();
    let started: Value = serde_json::from_str(&first).unwrap();
    let host = Running {
        child,
        stdout: None,
        port: started["port"].as_u64().unwrap() as u16,
        token: started["token"].as_str().unwrap().to_string(),
    };
    let mut said = String::new();
    let out = run(&place, &["--find", "TOP", "--", "private-report.md"]);
    said += &stderr(&out);
    let (mut app, _) = Conn::hello(&host);
    let entry = waiting(&mut app)[0]["id"].clone();
    app.call(json!({"op": "take", "entry": entry}));
    said += &stderr(&run(&place, &["private-report.md"]));
    let entry = waiting(&mut app)[0]["id"].clone();
    app.call(json!({"op": "dismiss", "entries": [entry]}));
    // A broken list is reported by the state file's name only.
    fs::write(waiting_file(&place), "broken").unwrap();
    assert_eq!(waiting(&mut app), Vec::<Value>::new());
    drop(app);
    drop(host);
    said += &fs::read_to_string(&log).unwrap();
    assert!(said.contains("set aside"), "{said}");
    for private in ["private-report", "TOPSECRET", place.root.to_str().unwrap()] {
        assert!(!said.contains(private), "{private} in: {said}");
    }
    let kept = fs::read_to_string(waiting_file(&place)).unwrap_or_default();
    assert!(!kept.contains("TOPSECRET"));
}

#[test]
fn the_skill_quotes_the_commands_own_messages() {
    let skill = include_str!("../../skills/sidelit/SKILL.md");
    let start = skill
        .find("## On a machine with only the Sidelit host")
        .unwrap();
    let end = skill[start..].find("\n## ").unwrap() + start;
    let section = &skill[start..end];
    let source = [
        include_str!("../src/main.rs"),
        include_str!("../../src-tauri/src/cli.rs"),
    ]
    .concat();
    let mut quoted = 0;
    for text in section.split('`').skip(1).step_by(2) {
        let Some(message) = text.strip_prefix("sidelit: ") else {
            continue;
        };
        quoted += 1;
        let pattern = message.replace("MACHINE", "{}");
        assert!(
            source.contains(&pattern),
            "the skill quotes a message the command does not print: {message}"
        );
    }
    assert!(quoted >= 15, "{quoted}");
    // What the skill says a kept request ends with is what the command prints.
    for ending in [
        "kept for when one connects",
        "kept in case it was not opened",
    ] {
        assert!(section.contains(&format!("`{ending}`")));
        assert!(source.contains(&format!("{ending}\"")), "{ending}");
    }
}

#[path = "../../src-tauri/src/documented.rs"]
mod documented;

/// Runs each of the host's commands in each case COMPATIBILITY.md names, and holds every JSON shape and exit code
/// there to what they print and return.
#[test]
fn the_commands_print_and_return_what_compatibility_md_says() {
    use std::collections::{BTreeMap, BTreeSet};
    let place = place();
    let home = place.root.parent().unwrap().join("home");
    fs::create_dir_all(home.join(".claude")).unwrap();
    // Pi is set up there, so setup installs its extension and doctor reads it.
    fs::create_dir_all(home.join(".pi/agent")).unwrap();
    let host_cmd = |args: &[&str], home: Option<&Path>| -> Output {
        let mut command = Command::new(BIN);
        command
            .args(args)
            .current_dir(&place.root)
            .env("XDG_RUNTIME_DIR", &place.runtime)
            .env("XDG_STATE_HOME", state_of(&place.runtime))
            .env("PATH", "/usr/bin:/bin")
            .env_remove("HOME")
            .env_remove("PI_CODING_AGENT_DIR")
            .env_remove("CLAUDE_CONFIG_DIR");
        if let Some(home) = home {
            command.env("HOME", home);
        }
        command.output().unwrap()
    };
    let mut codes: BTreeMap<&str, BTreeSet<i32>> = Default::default();
    let mut outputs: BTreeMap<&str, Vec<Value>> = Default::default();
    let mut keep = |name: &'static str, output: Output, expected: i32, json: bool| {
        let code = output.status.code().unwrap();
        assert_eq!(code, expected, "{name}: {}", stderr(&output));
        codes.entry(name).or_default().insert(code);
        if json {
            let value: Value = serde_json::from_slice(&output.stdout).unwrap();
            let shape = if value.get("error").is_some() {
                "error"
            } else {
                name
            };
            outputs.entry(shape).or_default().push(value);
        }
    };
    let h = Some(home.as_path());
    keep(
        "setup",
        host_cmd(&["setup", "--dry-run", "--json"], h),
        0,
        true,
    );
    keep("setup", host_cmd(&["setup", "--json"], h), 0, true);
    let skill = home.join(".agents/skills/sidelit");
    fs::remove_file(&skill).unwrap();
    fs::create_dir(&skill).unwrap();
    fs::write(skill.join("SKILL.md"), "mine").unwrap();
    keep("setup", host_cmd(&["setup", "--json"], h), 1, true);
    keep("setup", host_cmd(&["setup", "--json"], None), 2, true);
    keep("setup", host_cmd(&["setup", "--bogus"], h), 2, false);
    // Claude Code's plan hook: added, then a settings file it leaves alone.
    keep(
        "setup",
        host_cmd(&["setup", "--claude-hook", "--json"], h),
        0,
        true,
    );
    fs::write(home.join(".claude/settings.json"), "{ // mine\n}").unwrap();
    keep(
        "setup",
        host_cmd(&["setup", "--claude-hook", "--json"], h),
        1,
        true,
    );
    fs::write(home.join(".claude/settings.json"), "{}\n").unwrap();
    keep("doctor", host_cmd(&["doctor", "--json"], h), 1, true);
    keep("doctor", host_cmd(&["doctor", "--json"], None), 2, true);
    keep("listening", host_cmd(&["listening"], h), 1, false);
    keep("opener", run(&place, &["--", "a.md"]), 1, false);
    keep("opener", run(&place, &["--bogus", "--", "a.md"]), 2, false);
    keep("serve", host_cmd(&["serve"], h), 2, false);
    keep("stop", host_cmd(&["stop"], h), 1, false);
    keep("stop", host_cmd(&["stop", "--all"], h), 2, false);
    {
        // The tailnet listener on, against a stand-in tailscaled, so doctor's `tailnet` is held to its example.
        let ts = stand_in(&place);
        assert_eq!(
            tailnet_cmd(&place, &ts, &home, &["setup", "--tailnet"])
                .status
                .code(),
            Some(0)
        );
        let _host = start_tailnet(&place, &ts);
        keep(
            "doctor",
            tailnet_cmd(&place, &ts, &home, &["doctor", "--json"]),
            1,
            true,
        );
        assert_eq!(
            tailnet_cmd(&place, &ts, &home, &["setup", "--tailnet", "--remove"])
                .status
                .code(),
            Some(0)
        );
    }
    {
        let host = start_and(&place);
        keep("listening", host_cmd(&["listening"], h), 0, true);
        keep("opener", run(&place, &["--", "a.md"]), 0, false);
        keep("doctor", host_cmd(&["doctor", "--json"], h), 1, true);
        let (_app, _) = Conn::hello(&host);
        keep("doctor", host_cmd(&["doctor", "--json"], h), 0, true);
        keep("stop", host_cmd(&["stop"], h), 0, false);
    }
    // Links as an install makes them, and as a person may have them; a socket folder others can open.
    let version = home.join(".local/share/sidelit/host/0.12.2");
    fs::create_dir_all(&version).unwrap();
    fs::create_dir_all(home.join(".local/bin")).unwrap();
    symlink(BIN, version.join("sidelit-host")).unwrap();
    symlink(
        version.join("sidelit-host"),
        home.join(".local/bin/sidelit-host"),
    )
    .unwrap();
    symlink("/bin/true", home.join(".local/bin/sidelit")).unwrap();
    let open = place.runtime.join("sidelit");
    let before = fs::metadata(&open).unwrap().permissions();
    fs::set_permissions(&open, fs::Permissions::from_mode(0o755)).unwrap();
    keep("doctor", host_cmd(&["doctor", "--json"], h), 1, true);
    fs::set_permissions(&open, before).unwrap();
    fs::remove_file(home.join(".local/bin/sidelit")).unwrap();
    fs::write(home.join(".local/bin/sidelit"), "").unwrap();
    // A list of documents waiting that cannot be read.
    let list = state_of(&place.runtime).join("sidelit/waiting.json");
    fs::remove_file(&list).unwrap();
    fs::create_dir(&list).unwrap();
    keep("doctor", host_cmd(&["doctor", "--json"], h), 1, true);
    // A host that cannot listen where it is told to.
    let taken = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let address = taken.local_addr().unwrap().to_string();
    keep(
        "serve",
        host_cmd(&["serve", "--root", ".", "--listen", &address], h),
        1,
        false,
    );
    let mut stdio = Command::new(BIN)
        .args(["serve", "--stdio", "--root", "."])
        .current_dir(&place.root)
        .env("XDG_RUNTIME_DIR", &place.runtime)
        .env("XDG_STATE_HOME", state_of(&place.runtime))
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    drop(stdio.stdin.take());
    let ended = stdio.wait().unwrap();
    codes
        .entry("serve")
        .or_default()
        .insert(ended.code().unwrap());
    if std::env::var_os("SIDELIT_PRINT_DOCUMENTED").is_some() {
        for (name, values) in &outputs {
            for value in values {
                eprintln!("== {name}\n{value:#}");
            }
        }
    }
    for name in ["setup", "doctor", "listening", "error"] {
        documented::assert_shape(&format!("sidelit-host {name}"), &outputs[name]);
    }
    for (command, page) in [
        ("setup", "sidelit-host setup"),
        ("doctor", "sidelit-host doctor"),
        ("listening", "sidelit-host listening"),
        ("serve", "sidelit-host serve"),
        ("stop", "sidelit-host stop"),
        ("opener", "sidelit on another machine"),
    ] {
        assert_eq!(
            codes[command],
            documented::exit_codes(page),
            "the exit codes of {page}"
        );
    }
}

/// A stand-in Pi session in the test's private registry, as the extension makes one: a registration and a socket that
/// answers each line as the extension would, keeping what it was sent. Named uniquely, and removed when dropped.
struct FakePi {
    id: String,
    socket: PathBuf,
    record: PathBuf,
    lines: Option<std::thread::JoinHandle<Vec<String>>>,
}

impl FakePi {
    fn start(place: &Place, name: &str, project: &Path, answers: usize) -> FakePi {
        FakePi::start_with(place, name, project, answers, json!({"answers": true}))
    }

    /// One whose registration also holds `fields`: `{}` is an extension from before answers.
    fn start_with(
        place: &Place,
        name: &str,
        project: &Path,
        answers: usize,
        fields: Value,
    ) -> FakePi {
        use std::os::unix::net::UnixListener;
        let dir = registry_of(place);
        if fs::create_dir(&dir).is_ok() {
            fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).unwrap();
        }
        let id = format!(
            "{name}{}x{}",
            std::process::id(),
            &sha(project.to_string_lossy().as_bytes())[..8]
        );
        let socket = dir.join(format!("{id}.sock"));
        let _ = fs::remove_file(&socket);
        let listener = UnixListener::bind(&socket).unwrap();
        fs::set_permissions(&socket, fs::Permissions::from_mode(0o600)).unwrap();
        let record = dir.join(format!("{id}.sock.json"));
        let registration = json!({"id": id, "socketPath": socket, "projectRoot": project, "label": "Pi · test",
            "process": "pi", "pid": std::process::id(), "busy": false, "protocol": 1, "oldestProtocol": 1,
            "sessionId": "session:rex", "blockId": "block:rex"});
        let mut registration = registration;
        for (key, value) in fields.as_object().unwrap() {
            registration[key] = value.clone();
        }
        fs::write(&record, registration.to_string()).unwrap();
        fs::set_permissions(&record, fs::Permissions::from_mode(0o600)).unwrap();
        let lines = std::thread::spawn(move || {
            let mut lines = Vec::new();
            for stream in listener.incoming().take(answers) {
                let mut stream = stream.unwrap();
                let mut line = String::new();
                BufReader::new(&stream).read_line(&mut line).unwrap();
                let value: Value = serde_json::from_str(&line).unwrap();
                let reply = if value["op"] == "status" {
                    json!({"v": 1, "id": value["id"], "status": "accepted", "delivery": "consumed"})
                } else if value["op"] == "answer" {
                    // As long as the extension gives, in characters JSON escapes.
                    let text = format!("SECRET-ANSWER \"quoted\"\n{}", "\u{1}".repeat(60 * 1024));
                    json!({"v": 1, "id": value["id"], "status": "answered", "text": text, "cut": true})
                } else {
                    json!({"v": 1, "id": value["id"], "status": "received", "delivery": "submitted"})
                };
                stream.write_all(format!("{reply}\n").as_bytes()).unwrap();
                lines.push(line);
            }
            lines
        });
        FakePi {
            id,
            socket,
            record,
            lines: Some(lines),
        }
    }

    fn lines(mut self) -> Vec<String> {
        self.lines.take().unwrap().join().unwrap()
    }
}

impl Drop for FakePi {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.socket);
        let _ = fs::remove_file(&self.record);
    }
}

/// The private registry a test's host reads in place of `/tmp/sidelit-pi-UID` (a debug build only), so stand-in
/// sessions never join the person's own.
fn registry_of(place: &Place) -> PathBuf {
    place.runtime.join("pi")
}

/// One host on standard input and output, whose standard error is kept to be read at the end.
struct OnStdio {
    child: Child,
    reader: BufReader<ChildStdout>,
    next: u64,
}

impl OnStdio {
    fn start(place: &Place) -> OnStdio {
        let mut child = Command::new(BIN)
            .args(["serve", "--stdio", "--root"])
            .arg(&place.root)
            .env("SIDELIT_TEST_PI_REGISTRY", registry_of(place))
            .env(
                "SIDELIT_TEST_CLAUDE_FOLDER",
                claude_folder_of(&place.runtime),
            )
            .env("HOME", &place.runtime)
            .env_remove("CLAUDE_CONFIG_DIR")
            .env("XDG_RUNTIME_DIR", &place.runtime)
            .env("XDG_STATE_HOME", state_of(&place.runtime))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let reader = BufReader::new(child.stdout.take().unwrap());
        let mut host = OnStdio {
            child,
            reader,
            next: 0,
        };
        let hello = host.call(json!({"op": "hello", "client": "test"}));
        assert_eq!(
            hello["capabilities"],
            json!([
                "piRequests",
                "piAnswers",
                "reviews",
                "textFiles",
                "claudeRequests",
                "pdfFiles"
            ]),
            "{hello}"
        );
        host
    }

    fn call(&mut self, mut message: Value) -> Value {
        self.next += 1;
        message["v"] = json!(1);
        message["id"] = json!(self.next);
        let stdin = self.child.stdin.as_mut().unwrap();
        stdin.write_all(format!("{message}\n").as_bytes()).unwrap();
        loop {
            let mut line = String::new();
            self.reader.read_line(&mut line).unwrap();
            let reply: Value = serde_json::from_str(&line).unwrap();
            if reply["id"] == json!(self.next) {
                return reply;
            }
        }
    }

    /// Ends the host and returns everything it wrote to standard error.
    fn finish(mut self) -> String {
        drop(self.child.stdin.take());
        let mut err = String::new();
        self.child
            .stderr
            .take()
            .unwrap()
            .read_to_string(&mut err)
            .unwrap();
        let _ = self.child.wait();
        err
    }
}

fn pi_request(path: &str, instruction: &str) -> Value {
    json!({"id": "remote-req-1", "source": "sidelit",
        "document": {"path": path, "format": "markdown", "revision": 3, "diskHash": "h", "unsaved": false, "capturedAt": "2026-12-08T00:00:00.000Z"},
        "selection": {"type": "text", "text": "SECRET-SELECTION"}, "instruction": instruction, "intent": "review"})
}

#[test]
fn a_request_reaches_only_a_pi_session_whose_project_holds_a_served_document() {
    let place = place();
    let project = place.root.join("project");
    fs::create_dir(&project).unwrap();
    fs::write(project.join("report.md"), "# Report\n").unwrap();
    let report = canonical(&project.join("report.md"));
    let pi = FakePi::start(&place, "near", &project, 2);
    // A session of a project outside the served folder, and one of a project beside the document's.
    let away = FakePi::start(&place, "away", &place.outside, 0);
    let beside = place.root.join("project-other");
    fs::create_dir(&beside).unwrap();
    let other = FakePi::start(&place, "beside", &beside, 0);
    let mut host = OnStdio::start(&place);

    let listed = host.call(json!({"op": "piSessions", "path": report}));
    let sessions = listed["sessions"]
        .as_array()
        .unwrap_or_else(|| panic!("{listed}"));
    let ids: Vec<&str> = sessions.iter().map(|s| s["id"].as_str().unwrap()).collect();
    assert!(ids.contains(&pi.id.as_str()), "{listed}");
    assert!(
        !ids.contains(&away.id.as_str()) && !ids.contains(&other.id.as_str()),
        "{listed}"
    );
    // The host's list names no Rex pane: the app would reach for one on its own Mac.
    let entry = sessions.iter().find(|s| s["id"] == json!(pi.id)).unwrap();
    assert_eq!(entry.get("blockId"), None);

    // Outside the root, through a link, or a session of another project: nothing is sent.
    let secret = canonical(&place.outside.join("secret.md"));
    assert_eq!(
        host.call(json!({"op": "piSessions", "path": secret}))["error"]["code"],
        "denied"
    );
    let send = |host: &mut OnStdio, session: &str, path: &str| {
        host.call(json!({"op": "piSend", "session": session, "message": pi_request(path, "SECRET-INSTRUCTION")}))
    };
    assert_eq!(
        send(&mut host, &away.id, &secret)["error"]["code"],
        "denied"
    );
    symlink(place.outside.join("secret.md"), project.join("link.md")).unwrap();
    let link = project.join("link.md").to_string_lossy().into_owned();
    assert_eq!(send(&mut host, &pi.id, &link)["error"]["code"], "denied");
    assert_eq!(
        send(&mut host, &other.id, &report)["error"]["code"],
        "no_session"
    );
    assert_eq!(
        send(&mut host, "not a session", &report)["error"]["code"],
        "bad_request"
    );

    let sent = send(&mut host, &pi.id, &report);
    assert_eq!(
        sent["reply"],
        json!({"v": 1, "id": "remote-req-1", "status": "received", "delivery": "submitted"}),
        "{sent}"
    );
    let status = host.call(json!({"op": "piStatus", "session": pi.id, "request": "remote-req-1"}));
    assert_eq!(status["reply"]["status"], "accepted", "{status}");
    let err = host.finish();
    // Nothing about the request, the selection, or the document reaches standard error.
    for secret in [
        "SECRET-INSTRUCTION",
        "SECRET-SELECTION",
        "report.md",
        "secret.md",
        place.root.to_str().unwrap(),
    ] {
        assert!(!err.contains(secret), "{err}");
    }
    let lines = pi.lines();
    let first: Value = serde_json::from_str(&lines[0]).unwrap();
    let mut expected = pi_request(&report, "SECRET-INSTRUCTION");
    expected["v"] = json!(1);
    assert_eq!(
        first, expected,
        "the request as the app built it, and the path on this machine"
    );
    assert_eq!(
        serde_json::from_str::<Value>(&lines[1]).unwrap(),
        json!({"v": 1, "op": "status", "id": "remote-req-1"})
    );
    drop((away, other));
}

#[test]
fn pi_answer_is_passed_on_whole_only_from_a_session_that_gives_one_and_kept_nowhere() {
    let place = place();
    let project = place.root.join("project");
    fs::create_dir(&project).unwrap();
    fs::write(project.join("report.md"), "# Report\n").unwrap();
    let report = canonical(&project.join("report.md"));
    let pi = FakePi::start(&place, "near", &project, 1);
    // An extension from before answers: it is never sent the operation.
    let old = FakePi::start_with(&place, "old", &project, 0, json!({}));
    let away = FakePi::start(&place, "away", &place.outside, 0);
    let mut host = OnStdio::start(&place);
    let listed = host.call(json!({"op": "piSessions", "path": report}));
    let sessions = listed["sessions"].as_array().unwrap();
    let flag =
        |id: &str| sessions.iter().find(|s| s["id"] == json!(id)).unwrap()["answers"].clone();
    assert_eq!(flag(&pi.id), json!(true));
    assert_eq!(flag(&old.id), json!(false));

    let ask = |host: &mut OnStdio, session: &str, request: &str| {
        host.call(json!({"op": "piAnswer", "session": session, "request": request}))
    };
    let answered = ask(&mut host, &pi.id, "remote-req-1");
    assert_eq!(
        answered["reply"]["status"],
        "answered",
        "{}",
        &answered.to_string()[..200]
    );
    assert_eq!(answered["reply"]["cut"], true);
    assert!(answered["reply"]["text"]
        .as_str()
        .unwrap()
        .starts_with("SECRET-ANSWER \"quoted\""));
    assert_eq!(
        ask(&mut host, &old.id, "remote-req-1")["error"]["code"],
        "answers_unsupported"
    );
    assert_eq!(
        ask(&mut host, &away.id, "remote-req-1")["error"]["code"],
        "no_session"
    );
    assert_eq!(
        ask(&mut host, &pi.id, "not an id")["error"]["code"],
        "bad_request"
    );
    let err = host.finish();
    assert!(!err.contains("SECRET-ANSWER"), "{err}");
    assert_eq!(
        serde_json::from_str::<Value>(&pi.lines()[0]).unwrap(),
        json!({"v": 1, "op": "answer", "id": "remote-req-1"})
    );
    assert!(old.lines().is_empty());
    // The host keeps one state, the list of documents waiting; nothing of the answer is in it or beside it.
    fn files(dir: &Path, found: &mut Vec<PathBuf>) {
        for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
            let path = entry.path();
            if path.is_dir() {
                files(&path, found);
            } else {
                found.push(path);
            }
        }
    }
    let mut written = Vec::new();
    files(&state_of(&place.runtime), &mut written);
    files(&place.root, &mut written);
    for path in written {
        let bytes = fs::read(&path).unwrap_or_default();
        assert!(
            !String::from_utf8_lossy(&bytes).contains("SECRET-ANSWER"),
            "{path:?}"
        );
    }
    drop(away);
}

/// A stand-in app that takes reviews: it says so in its hello, as the app does.
fn reviewer(host: &Running) -> Conn {
    let mut conn = Conn::new(host);
    let reply = conn.call(
        json!({"op": "hello", "token": host.token, "client": "test", "capabilities": ["reviews"]}),
    );
    assert!(reply.get("error").is_none(), "{reply}");
    assert!(reply["capabilities"]
        .as_array()
        .unwrap()
        .contains(&json!("reviews")));
    conn
}

fn review_request(app: &mut Conn) -> Value {
    let request = app.event(Duration::from_secs(5)).expect("a reviewRequest");
    assert_eq!(request["op"], "reviewRequest", "{request}");
    app.send(&json!({"v": 1, "id": request["id"], "queued": true}));
    // The host reads a connection's messages in order, so once this is answered the client holds the review:
    // what another client does next never races with it.
    assert_eq!(app.call(json!({"op": "ping"}))["pong"], true);
    request
}

fn output_of(child: Child) -> (Option<i32>, String, String) {
    let done = child.wait_with_output().unwrap();
    (
        done.status.code(),
        String::from_utf8(done.stdout).unwrap(),
        String::from_utf8(done.stderr).unwrap(),
    )
}

/// The review the app assembles from two notes, as `verdicts::assemble` writes it.
const TWO_NOTES: &str = "# Review: changes requested\n\n## Note 1\n\n> Step 2 runs twice\n\nRun it once.\n\n## Note 2, on the whole document\n\nAdd a test for the empty case.\n\nEach quoted passage above is from the document you handed over for review; the words under it are the person's.\n";
const APPROVED: &str = "# Review: approved\n\nNo notes.\n\nEach quoted passage above is from the document you handed over for review; the words under it are the person's.\n";

/// The whole round: a verdict with two notes, approve, dismiss, a timeout, a killed command, a lost app, no app, an
/// app that does not take reviews, and a host from before them. The real binary, real sockets, private folders.
#[test]
fn a_review_waits_for_one_verdict_and_returns_it_as_the_commands_output() {
    let place = place();
    let path = canonical(&place.root.join("a.md"));
    let not_connected = "sidelit: no verdict: no Sidelit app is connected; nothing was opened\n";

    // No host running, and then a host with no app: at once, exit 1, and nothing is kept for later.
    let start = Instant::now();
    let none = run(&place, &["review", "--", "a.md"]);
    assert_eq!(
        (none.status.code(), stderr(&none).as_str()),
        (Some(1), not_connected)
    );
    let host = start_and(&place);
    let unconnected = run(&place, &["review", "--from", "Codex", "--", "a.md"]);
    assert_eq!(unconnected.status.code(), Some(1));
    assert!(unconnected.stdout.is_empty());
    assert_eq!(stderr(&unconnected), not_connected);
    assert!(start.elapsed() < Duration::from_secs(3));

    // An app that does not say it takes reviews is sent nothing, and the command ends at once.
    let (mut old, _) = Conn::hello(&host);
    let refused = run(&place, &["review", "--", "a.md"]);
    assert_eq!(refused.status.code(), Some(1));
    assert_eq!(
        stderr(&refused),
        "sidelit: no verdict: the Sidelit app is too old for reviews; nothing was opened\n"
    );
    assert!(old.event(Duration::from_millis(300)).is_none());
    assert!(
        old.call(json!({"op": "waiting"}))["entries"]
            .as_array()
            .unwrap()
            .is_empty(),
        "a review is never on the list of documents waiting"
    );
    drop(old);

    // A verdict with two notes, as one JSON line.
    let mut app = reviewer(&host);
    let command = spawn(
        &place,
        &["review", "--from", "Claude Code", "--json", "--", "a.md"],
    );
    let request = review_request(&mut app);
    assert_eq!(request["path"], json!(path));
    assert_eq!(request["from"], "Claude Code");
    assert_eq!(request["timeout"], 3600);
    let sent = app.call(json!({"op": "reviewVerdict", "request": request["id"], "verdict": "changes", "text": TWO_NOTES}));
    assert_eq!(sent["delivered"], true, "{sent}");
    let (code, out, err) = output_of(command);
    assert_eq!(code, Some(0), "{err}");
    assert!(err.is_empty(), "{err}");
    assert_eq!(out.lines().count(), 1);
    let line: Value = serde_json::from_str(out.trim_end()).unwrap();
    assert_eq!(
        line,
        json!({"schemaVersion": 1, "verdict": "changes", "text": TWO_NOTES})
    );
    documented::assert_shape("sidelit review", std::slice::from_ref(&line));
    // One verdict: a second finds no review.
    let again = app.call(json!({"op": "reviewVerdict", "request": request["id"], "verdict": "approved", "text": APPROVED}));
    assert_eq!(again["error"]["code"], "no_review");

    // Approve, as Markdown. A verdict whose first line does not match it never reaches the command.
    let command = spawn(&place, &["review", "--", "a.md"]);
    let request = review_request(&mut app);
    assert_eq!(request["from"], Value::Null);
    let wrong = app.call(json!({"op": "reviewVerdict", "request": request["id"], "verdict": "approved", "text": TWO_NOTES}));
    assert_eq!(wrong["error"]["code"], "bad_request");
    let sent = app.call(json!({"op": "reviewVerdict", "request": request["id"], "verdict": "approved", "text": APPROVED}));
    assert_eq!(sent["delivered"], true);
    let (code, out, err) = output_of(command);
    assert_eq!((code, out.as_str(), err.as_str()), (Some(0), APPROVED, ""));

    // Dismiss: no verdict, nothing on standard output.
    let command = spawn(&place, &["review", "--", "a.md"]);
    let request = review_request(&mut app);
    let done = app.call(json!({"op": "reviewDone", "request": request["id"], "why": "dismissed"}));
    assert_eq!(done["done"], true);
    let (code, out, err) = output_of(command);
    assert_eq!((code, out.as_str()), (Some(1), ""));
    assert_eq!(
        err,
        "sidelit: no verdict: the person dismissed the review in Sidelit; ask them here instead\n"
    );

    // The wait times out: the command says so, and the app is told the review was withdrawn.
    let start = Instant::now();
    let command = spawn(&place, &["review", "--timeout", "5", "--", "a.md"]);
    let request = review_request(&mut app);
    let (code, out, err) = output_of(command);
    let took = start.elapsed();
    assert!(
        took >= Duration::from_secs(5) && took < Duration::from_secs(9),
        "{took:?}"
    );
    assert_eq!((code, out.as_str()), (Some(1), ""));
    assert_eq!(
        err,
        "sidelit: no verdict: the wait timed out, and the review was withdrawn\n"
    );
    let withdrawn = app.event(Duration::from_secs(3)).expect("reviewWithdrawn");
    assert_eq!(withdrawn["op"], "reviewWithdrawn");
    assert_eq!(withdrawn["request"], request["id"]);
    let late = app.call(json!({"op": "reviewVerdict", "request": request["id"], "verdict": "approved", "text": APPROVED}));
    assert_eq!(late["error"]["code"], "no_review");

    // The command is killed: the review is withdrawn.
    let mut command = spawn(&place, &["review", "--", "a.md"]);
    let request = review_request(&mut app);
    command.kill().unwrap();
    command.wait().unwrap();
    let withdrawn = app.event(Duration::from_secs(3)).expect("reviewWithdrawn");
    assert_eq!(withdrawn["op"], "reviewWithdrawn");
    assert_eq!(withdrawn["request"], request["id"]);

    // The app's connection is lost while the command waits.
    let command = spawn(&place, &["review", "--", "a.md"]);
    review_request(&mut app);
    // Once the host has its `queued`: an app that leaves as it answers has not taken it.
    app.call(json!({"op": "ping"}));
    std::thread::sleep(Duration::from_millis(200));
    drop(app);
    let (code, out, err) = output_of(command);
    assert_eq!((code, out.as_str()), (Some(1), ""));
    assert_eq!(
        err,
        "sidelit: no verdict: the Sidelit app quit or the connection to it was lost\n"
    );

    // The app refuses one past its bound.
    let mut app = reviewer(&host);
    let command = spawn(&place, &["review", "--", "a.md"]);
    let request = app.event(Duration::from_secs(5)).unwrap();
    app.send(&json!({"v": 1, "id": request["id"], "error": {"code": "too_many"}}));
    let (code, _, err) = output_of(command);
    assert_eq!(code, Some(1));
    assert_eq!(
        err,
        "sidelit: no verdict: too many reviews are waiting in Sidelit; nothing was opened\n"
    );

    // Invalid requests are refused before anything is sent, and the file is never named.
    let secret = place.outside.join("secret.md");
    for args in [
        vec!["review", "--", "absent.md"],
        vec!["review", "--timeout", "4", "--", "a.md"],
        vec!["review", "--from", "", "--", "a.md"],
        vec!["review"],
        vec!["review", "--", secret.to_str().unwrap()],
    ] {
        let invalid = run(&place, &args);
        assert_eq!(invalid.status.code(), Some(2), "{args:?}");
        let said = stderr(&invalid);
        assert!(
            !said.contains("a.md") && !said.contains("absent") && !said.contains("secret"),
            "{said}"
        );
    }
    assert!(app.event(Duration::from_millis(300)).is_none());
    drop(host);

    // A host from before reviews answers an op it does not know with bad_request: too old, at once.
    let socket_dir = place.runtime.join("sidelit");
    let _ = fs::remove_dir_all(&socket_dir);
    fs::create_dir(&socket_dir).unwrap();
    fs::set_permissions(&socket_dir, fs::Permissions::from_mode(0o700)).unwrap();
    let listener = std::os::unix::net::UnixListener::bind(socket_dir.join("host.sock")).unwrap();
    let older = std::thread::spawn(move || {
        let (stream, _) = listener.accept().unwrap();
        let mut line = String::new();
        BufReader::new(&stream).read_line(&mut line).unwrap();
        (&stream)
            .write_all(b"{\"v\":1,\"error\":{\"code\":\"bad_request\"}}\n")
            .unwrap();
        line
    });
    let too_old = run(&place, &["review", "--", "a.md"]);
    assert_eq!(too_old.status.code(), Some(1));
    assert_eq!(
        stderr(&too_old),
        "sidelit: no verdict: the Sidelit host on this machine is too old for reviews; nothing was opened\n"
    );
    let asked: Value = serde_json::from_str(&older.join().unwrap()).unwrap();
    assert_eq!(asked["op"], "review");
    // Each code this run saw, as the page lists them.
    assert_eq!(
        documented::exit_codes("sidelit review"),
        [0, 1, 2].into_iter().collect()
    );
}

/// Claude Code's input for ExitPlanMode, as its hooks documentation gives it.
fn plan_event(tool: &str, tool_input: Value) -> String {
    json!({"session_id": "abc123", "transcript_path": "/x/t.jsonl", "cwd": "/x", "permission_mode": "plan",
        "hook_event_name": "PermissionRequest", "tool_name": tool, "tool_input": tool_input})
    .to_string()
}

/// `sidelit hook claude-code` as Claude Code runs it: the input on standard input, the home folder the host serves.
fn hook(place: &Place, input: &str) -> Child {
    let mut child = Command::new(&place.opener)
        .args(["hook", "claude-code"])
        .current_dir(&place.root)
        .env("HOME", &place.root)
        .env_remove("XDG_CACHE_HOME")
        .env("XDG_RUNTIME_DIR", &place.runtime)
        .env("XDG_STATE_HOME", state_of(&place.runtime))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(input.as_bytes())
        .unwrap();
    child
}

/// SID-101: Claude Code's plan hook through the host. Only the person's Approve allows, with the input unchanged;
/// changes requested denies with the review; everything else prints nothing and exits 0.
#[test]
fn the_plan_hook_decides_only_for_the_persons_verdict() {
    let place = place();
    fs::create_dir(place.root.join("plans")).unwrap();
    let plan = "# Plan\n\n1. Step one\n";
    fs::write(place.root.join("plans/refactor.md"), plan).unwrap();
    let named = json!({"plan": plan, "planFilePath": place.root.join("plans/refactor.md")});
    let host = start_and(&place);

    // No app connected: at once, nothing printed.
    let start = Instant::now();
    let (code, out, err) = output_of(hook(&place, &plan_event("ExitPlanMode", named.clone())));
    assert_eq!((code, out.as_str()), (Some(0), ""));
    assert_eq!(
        err,
        "sidelit: no verdict: no Sidelit app is connected; nothing was opened\n"
    );
    assert!(start.elapsed() < Duration::from_secs(5));

    let mut app = reviewer(&host);

    // Approve: allow, with updatedInput the very input Claude Code gave.
    let command = hook(&place, &plan_event("ExitPlanMode", named.clone()));
    let request = review_request(&mut app);
    assert_eq!(
        request["path"],
        json!(canonical(&place.root.join("plans/refactor.md")))
    );
    assert_eq!(request["from"], "Claude Code");
    assert_eq!(request["timeout"], 86340);
    app.call(json!({"op": "reviewVerdict", "request": request["id"], "verdict": "approved", "text": APPROVED}));
    let (code, out, _) = output_of(command);
    assert_eq!(code, Some(0));
    let line: Value = serde_json::from_str(out.trim_end()).unwrap();
    assert_eq!(
        line,
        json!({"hookSpecificOutput": {"hookEventName": "PermissionRequest",
            "decision": {"behavior": "allow", "updatedInput": named}}})
    );

    // A plan with no file that holds it is written out privately, inside the folder the host serves, and goes after.
    let bare = json!({"plan": "# Other plan\n"});
    let command = hook(&place, &plan_event("ExitPlanMode", bare));
    let request = review_request(&mut app);
    let staged = PathBuf::from(request["path"].as_str().unwrap());
    assert!(staged.starts_with(&place.root), "{staged:?}");
    assert_eq!(staged.file_name().unwrap(), "plan.md");
    assert_eq!(fs::read_to_string(&staged).unwrap(), "# Other plan\n");
    app.call(json!({"op": "reviewVerdict", "request": request["id"], "verdict": "changes", "text": TWO_NOTES}));
    let (code, out, _) = output_of(command);
    assert_eq!(code, Some(0));
    let line: Value = serde_json::from_str(out.trim_end()).unwrap();
    assert_eq!(
        line,
        json!({"hookSpecificOutput": {"hookEventName": "PermissionRequest",
            "decision": {"behavior": "deny", "message": TWO_NOTES}}})
    );
    assert!(!staged.exists() && !staged.parent().unwrap().exists());

    // Dismiss: nothing, so Claude Code asks in its own terminal.
    let command = hook(&place, &plan_event("ExitPlanMode", named.clone()));
    let request = review_request(&mut app);
    app.call(json!({"op": "reviewDone", "request": request["id"], "why": "dismissed"}));
    let (code, out, err) = output_of(command);
    assert_eq!((code, out.as_str()), (Some(0), ""));
    assert_eq!(
        err,
        "sidelit: no verdict: the person dismissed the review in Sidelit; ask them here instead\n"
    );

    // Another tool, or input it does not read: nothing is sent to the app, and nothing is printed.
    for input in [
        plan_event("Bash", json!({"command": "ls"})),
        "not json".to_string(),
    ] {
        let (code, out, _) = output_of(hook(&place, &input));
        assert_eq!((code, out.as_str()), (Some(0), ""));
    }
    assert!(app.event(Duration::from_millis(300)).is_none());
    drop(app);
    drop(host);
}

/// One event given to the hook as Claude Code gives it, for the Claude Code process `claude`, in the place's own
/// folder for the hooks and with nothing of the session these tests may run in.
fn request_hook(
    place: &Place,
    program: &Path,
    claude: u32,
    input: &Value,
    env: (&str, &str),
) -> Child {
    let mut child = Command::new(program)
        .args(["hook", "claude-code"])
        .current_dir(&place.root)
        .env("HOME", &place.runtime)
        .env_remove("CLAUDE_CONFIG_DIR")
        .env_remove("CLAUDE_CODE_ENTRYPOINT")
        .env_remove("CLAUDE_CODE_SESSION_ATTENDED")
        .env("XDG_RUNTIME_DIR", &place.runtime)
        .env("XDG_STATE_HOME", state_of(&place.runtime))
        .env(
            "SIDELIT_TEST_CLAUDE_FOLDER",
            claude_folder_of(&place.runtime),
        )
        .env("CLAUDE_PID", claude.to_string())
        .env("CLAUDE_PROJECT_DIR", &place.root)
        .env(env.0, env.1)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(input.to_string().as_bytes())
        .unwrap();
    child
}

/// What a hook that ends exited with and printed. One that waits on, as a waiter does, fails the test.
fn ended(mut child: Child) -> (Option<i32>, String, String) {
    let started = Instant::now();
    while child.try_wait().unwrap().is_none() {
        if started.elapsed() > Duration::from_secs(15) {
            let _ = child.kill();
            panic!("the hook did not end");
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    output_of(child)
}

/// Waits until the entry of Claude Code `claude` names `waiter` as the process waiting for a request.
fn armed(place: &Place, claude: u32, waiter: u32) {
    let entry = claude_folder_of(&place.runtime).join(format!("{claude}.json"));
    let started = Instant::now();
    loop {
        let named = fs::read(&entry)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
            .is_some_and(|entry| entry["waiter"] == json!(waiter));
        if named {
            return;
        }
        assert!(
            started.elapsed() < Duration::from_secs(15),
            "no waiter was armed"
        );
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// SID-107: a request from the app reaches a Claude Code session on the host's machine through Claude Code's own
/// hooks. The real binary is the hook, by either name, for all five events, and the real host passes on one Explain
/// and one Change, follows them, and brings back the answer. The hook exits 2 only to hand a request over, with only
/// its prompt on standard error; the host keeps nothing on disk and says nothing of a request on standard error; and
/// an app that never asks hears nothing.
#[test]
fn a_request_reaches_claude_code_here_through_the_hosts_hook_and_is_followed_to_its_answer() {
    let place = place();
    let project = place.root.join("project");
    fs::create_dir(&project).unwrap();
    fs::write(project.join("report.md"), "# Report\n").unwrap();
    let report = canonical(&project.join("report.md"));
    let claude = Command::new("sleep").arg("60").spawn().unwrap();
    let pid = claude.id();
    let event = |name: &str, fields: Value| {
        let mut input = json!({"hook_event_name": name, "session_id": "s-1", "cwd": place.root});
        for (key, field) in fields.as_object().unwrap() {
            input[key] = field.clone();
        }
        input
    };
    let quiet = |program: &Path, name: &str, fields: Value| {
        let done = ended(request_hook(
            &place,
            program,
            pid,
            &event(name, fields),
            ("X", ""),
        ));
        assert_eq!(done, (Some(0), String::new(), String::new()), "{name}");
    };
    let woken = |prompt: &str| {
        format!("<system-reminder>\nStop hook blocking error from command \"Stop\": {prompt}\n\n</system-reminder>")
    };

    // SessionStart, by the `sidelit` link: a waiter, which goes on waiting.
    let first = request_hook(
        &place,
        &place.opener,
        pid,
        &event("SessionStart", json!({"source": "startup"})),
        ("X", ""),
    );
    armed(&place, pid, first.id());

    let said = place.runtime.with_file_name("said");
    let host = start_saying(
        &place.root,
        &place.runtime,
        Stdio::from(fs::File::create(&said).unwrap()),
    );
    let (mut app, hello) = Conn::hello(&host);
    assert!(hello["capabilities"]
        .as_array()
        .unwrap()
        .contains(&json!("claudeRequests")));
    // An app from before this, which asks nothing about Claude Code.
    let (mut older, _) = Conn::hello(&host);

    let listed = app.call(json!({"op": "claudeSessions", "path": report}));
    let sessions = listed["sessions"].as_array().unwrap();
    assert_eq!(sessions.len(), 1, "{listed}");
    assert_eq!(sessions[0]["projectRoot"], json!(place.root));
    let session = sessions[0]["id"].as_str().unwrap().to_string();
    // A document outside the folder the host serves lists nothing and is refused as a read of it is.
    let outside = canonical(&place.outside.join("secret.md"));
    assert_eq!(
        app.code(json!({"op": "claudeSessions", "path": outside})),
        "denied"
    );

    let prompt_for = |id: &str, words: &str| {
        format!(
            "Sidelit feedback [{id}]\nDocument: {}\n\nUser instruction:\n{words}",
            json!({"path": report, "format": "markdown"})
        )
    };
    // A link to the document, and a file that is not Markdown, are refused as a read of them is, for a listing and
    // for a send, and nothing reaches the waiter.
    symlink(&report, project.join("link.md")).unwrap();
    fs::write(project.join("main.rs"), "fn main() {}\n").unwrap();
    for (name, code) in [("link.md", "denied"), ("main.rs", "not_supported")] {
        let path = project.join(name);
        assert_eq!(
            app.code(json!({"op": "claudeSessions", "path": path})),
            code,
            "{name}"
        );
        assert_eq!(
            app.code(json!({"op": "claudeSend", "session": session, "path": path, "request": "x1", "intent": "explain", "prompt": prompt_for("x1", "Explain it.")})),
            code,
            "{name}"
        );
    }
    let explain = prompt_for("e1", "Explain SECRET-PROMPT.");
    let sent = app.call(json!({"op": "claudeSend", "session": session, "path": report, "request": "e1", "intent": "explain", "prompt": explain}));
    assert_eq!(
        sent["reply"],
        json!({"id": "e1", "status": "taken", "delivery": "hook"}),
        "{sent}"
    );
    // The one exit 2: the request's prompt, alone on standard error.
    assert_eq!(ended(first), (Some(2), String::new(), explain.clone()));
    let status = |app: &mut Conn, request: &str| {
        app.call(json!({"op": "claudeStatus", "session": session, "request": request}))["reply"]
            .clone()
    };
    assert_eq!(status(&mut app, "e1")["status"], "taken");

    // UserPromptSubmit, by `sidelit-host`: the turn the request started. While it is open nothing is sent.
    quiet(
        Path::new(BIN),
        "UserPromptSubmit",
        json!({"prompt": woken(&explain), "prompt_id": "p1"}),
    );
    assert_eq!(status(&mut app, "e1")["status"], "started");
    let review = prompt_for("e2", "Review it.");
    assert_eq!(
        app.code(json!({"op": "claudeSend", "session": session, "path": report, "request": "e2", "intent": "review", "prompt": review})),
        "claude_working"
    );

    // Stop: the turn ended, and the next waiter holds its last message.
    let second = request_hook(
        &place,
        Path::new(BIN),
        pid,
        &event(
            "Stop",
            json!({"prompt_id": "p1", "last_assistant_message": "SECRET-ANSWER: it is a report."}),
        ),
        ("X", ""),
    );
    armed(&place, pid, second.id());
    let settled = status(&mut app, "e1");
    assert_eq!(
        (&settled["status"], &settled["final"]),
        (&json!("settled"), &json!(false))
    );
    let answer = app.call(json!({"op": "claudeAnswer", "session": session, "request": "e1"}))
        ["reply"]
        .clone();
    assert_eq!(
        answer,
        json!({"state": "answered", "text": "SECRET-ANSWER: it is a report."})
    );

    // Another app on the same host sending the same request: the host sent it once and does not send it again,
    // whoever asks, and the waiter goes on waiting.
    let (mut other, _) = Conn::hello(&host);
    assert_eq!(
        other.code(json!({"op": "claudeSend", "session": session, "path": report, "request": "e1", "intent": "explain", "prompt": explain})),
        "claude_already"
    );
    // A Change goes the same way, and has no answer.
    let change = prompt_for("c1", "Make it shorter.");
    let sent = app.call(json!({"op": "claudeSend", "session": session, "path": report, "request": "c1", "intent": "edit", "prompt": change}));
    assert_eq!(sent["reply"]["status"], "taken", "{sent}");
    assert_eq!(ended(second), (Some(2), String::new(), change.clone()));
    assert_eq!(
        app.code(json!({"op": "claudeAnswer", "session": session, "request": "c1"})),
        "claude_not_from_here"
    );
    // The same request again may have been taken, and is not sent.
    assert_eq!(
        app.code(json!({"op": "claudeSend", "session": session, "path": report, "request": "c1", "intent": "edit", "prompt": change})),
        "claude_already"
    );

    // Its turn fails: StopFailure arms no waiter. A later turn having ended, the Explain is final, with its answer.
    quiet(
        &place.opener,
        "UserPromptSubmit",
        json!({"prompt": woken(&change), "prompt_id": "p2"}),
    );
    quiet(
        &place.opener,
        "StopFailure",
        json!({"prompt_id": "p2", "error": "rate_limit"}),
    );
    assert_eq!(status(&mut app, "c1")["status"], "settled");
    let done = status(&mut app, "e1");
    assert_eq!(
        (&done["status"], &done["final"]),
        (&json!("settled"), &json!(true))
    );
    let again = app.call(json!({"op": "claudeAnswer", "session": session, "request": "e1"}))
        ["reply"]
        .clone();
    assert_eq!(again, answer);

    // SessionEnd: the session is no longer listed.
    quiet(Path::new(BIN), "SessionEnd", json!({"reason": "other"}));
    assert_eq!(
        app.call(json!({"op": "claudeSessions", "path": report}))["sessions"],
        json!([])
    );

    // A session no person is at, or an event from inside a subagent: the hook does nothing, so it is never listed.
    let unattended = Command::new("sleep").arg("60").spawn().unwrap();
    let start = event("SessionStart", json!({"source": "startup"}));
    let mut inside = start.clone();
    inside["agent_id"] = json!("a1");
    for (input, env) in [
        (&start, ("CLAUDE_CODE_ENTRYPOINT", "sdk-cli")),
        (&start, ("CLAUDE_CODE_SESSION_ATTENDED", "0")),
        (&inside, ("X", "")),
    ] {
        let done = ended(request_hook(
            &place,
            Path::new(BIN),
            unattended.id(),
            input,
            env,
        ));
        assert_eq!(done, (Some(0), String::new(), String::new()), "{env:?}");
    }
    assert!(!claude_folder_of(&place.runtime)
        .join(format!("{}.json", unattended.id()))
        .exists());
    assert_eq!(
        app.call(json!({"op": "claudeSessions", "path": report}))["sessions"],
        json!([])
    );

    // The app that never asked heard nothing.
    assert!(older.event(Duration::from_millis(300)).is_none());
    // The host kept nothing: no state, and nothing in the folder it serves but what was there.
    let state = state_of(&place.runtime);
    assert!(
        !state.exists() || fs::read_dir(&state).unwrap().next().is_none(),
        "the host wrote to its state folder"
    );
    let mut served: Vec<_> = fs::read_dir(&place.root)
        .unwrap()
        .chain(fs::read_dir(&project).unwrap())
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    served.sort();
    // Only what the test itself put there.
    assert_eq!(
        served,
        ["a.md", "link.md", "main.rs", "project", "report.md"]
    );
    // And it said nothing of a request, a prompt, an answer, or a document.
    drop(app);
    drop(older);
    drop(host);
    assert_eq!(fs::read_to_string(&said).unwrap(), "");
    for mut process in [claude, unattended] {
        let _ = process.kill();
        let _ = process.wait();
    }
}

/// SID-107: requests to Claude Code on this machine are off unless the person asks for them by name. Setup adds and
/// removes only their five entries, apart from the plan hook, and doctor says whether they are on.
/// On a machine with the app too, its entries are the app's: the host's `--remove` leaves them, and doctor names the
/// command that mends entries whose Sidelit is gone, since plain `sidelit-host setup` never touches the settings.
#[test]
fn the_hosts_remove_leaves_another_copys_requests_and_doctor_names_the_command_that_mends() {
    let place = place();
    let home = tempfile::tempdir().unwrap();
    let settings = home.path().join(".claude/settings.json");
    fs::create_dir_all(settings.parent().unwrap()).unwrap();
    let app = fs::canonicalize(home.path()).unwrap().join("app/sidelit");
    fs::create_dir_all(app.parent().unwrap()).unwrap();
    fs::write(&app, "").unwrap();
    let entry = json!({"hooks": [{"type": "command", "command": format!("'{}' hook claude-code", app.display())}]});
    let theirs = format!(
        "{}\n",
        serde_json::to_string_pretty(&json!({"hooks": {
            "SessionStart": [entry], "Stop": [entry], "UserPromptSubmit": [entry], "StopFailure": [entry],
            "SessionEnd": [entry],
        }}))
        .unwrap()
    );
    fs::write(&settings, &theirs).unwrap();
    let doctor =
        || String::from_utf8(host_command(&place, home.path(), &["doctor"]).stdout).unwrap();
    let text = doctor();
    assert!(
        text.contains("Claude Code requests: on, for another copy of Sidelit; setup --claude-requests here points it at this one"),
        "{text}"
    );
    for args in [
        &["setup", "--claude-requests", "--remove"][..],
        &["setup", "--claude-requests", "--remove", "--dry-run"],
    ] {
        let kept = host_command(&place, home.path(), args);
        assert_eq!(kept.status.code(), Some(1), "{args:?}");
        let said = String::from_utf8(kept.stdout).unwrap();
        assert!(said.contains("Claude Code requests: left alone"), "{said}");
        assert!(
            said.contains(&format!(
                "run another copy of Sidelit, {}, so they are that copy's and nothing was changed",
                app.display()
            )),
            "{said}"
        );
        assert_eq!(fs::read_to_string(&settings).unwrap(), theirs);
    }
    // That Sidelit gone, the entries are nobody's: doctor names the command that mends them, and --remove takes
    // them out.
    fs::remove_file(&app).unwrap();
    let text = doctor();
    assert!(
        text.contains("Claude Code requests: on, but some of its entries are missing or run a Sidelit that is gone; sidelit-host setup --claude-requests mends them\n"),
        "{text}"
    );
    host_command(&place, home.path(), &["setup"]);
    assert_eq!(fs::read_to_string(&settings).unwrap(), theirs);
    let removed = host_command(
        &place,
        home.path(),
        &["setup", "--claude-requests", "--remove"],
    );
    assert_eq!(removed.status.code(), Some(0));
    let left: Value = serde_json::from_str(&fs::read_to_string(&settings).unwrap()).unwrap();
    assert_eq!(left, json!({}));
}

#[test]
fn setup_turns_requests_to_claude_code_on_only_when_asked_and_doctor_says_so() {
    let place = place();
    let home = tempfile::tempdir().unwrap();
    let settings = home.path().join(".claude/settings.json");
    fs::create_dir_all(settings.parent().unwrap()).unwrap();
    let original = "{\n  \"model\": \"opus\"\n}\n";
    fs::write(&settings, original).unwrap();
    let doctor = |json: bool| {
        let args: &[&str] = if json {
            &["doctor", "--json"]
        } else {
            &["doctor"]
        };
        String::from_utf8(host_command(&place, home.path(), args).stdout).unwrap()
    };
    let state = || serde_json::from_str::<Value>(&doctor(true)).unwrap()["claudeRequests"].clone();
    // Plain setup never touches the file, and neither does the plan hook's switch add them.
    host_command(&place, home.path(), &["setup"]);
    assert_eq!(fs::read_to_string(&settings).unwrap(), original);
    assert_eq!(state()["state"], "missing");
    assert!(doctor(false).contains("Claude Code requests: off\n"));
    host_command(&place, home.path(), &["setup", "--claude-hook"]);
    assert_eq!(state()["state"], "missing");
    host_command(&place, home.path(), &["setup", "--claude-hook", "--remove"]);
    assert_eq!(fs::read_to_string(&settings).unwrap(), original);

    let dry = host_command(
        &place,
        home.path(),
        &["setup", "--claude-requests", "--dry-run"],
    );
    assert_eq!(dry.status.code(), Some(0));
    assert_eq!(fs::read_to_string(&settings).unwrap(), original);
    let added = host_command(
        &place,
        home.path(),
        &["setup", "--claude-requests", "--json"],
    );
    assert_eq!(added.status.code(), Some(0), "{}", stderr(&added));
    let added: Value = serde_json::from_slice(&added.stdout).unwrap();
    assert_eq!(added["results"][0]["component"], "claudeRequests");
    assert_eq!(added["results"][0]["status"], "installed");
    let value: Value = serde_json::from_str(&fs::read_to_string(&settings).unwrap()).unwrap();
    assert_eq!(value["model"], "opus");
    assert_eq!(value["hooks"].as_object().unwrap().len(), 5);
    for event in [
        "SessionStart",
        "Stop",
        "UserPromptSubmit",
        "StopFailure",
        "SessionEnd",
    ] {
        let entry = &value["hooks"][event][0]["hooks"][0];
        let command = entry["command"].as_str().unwrap();
        assert!(
            command.starts_with('\'') && command.ends_with("/sidelit-host' hook claude-code"),
            "{event}: {command}"
        );
        // The two that wait run in the background and wake the session.
        let waits = matches!(event, "SessionStart" | "Stop");
        assert_eq!(entry["asyncRewake"] == json!(true), waits, "{event}");
    }
    assert_eq!(state()["state"], "current");
    let text = doctor(false);
    assert!(text.contains("Claude Code requests: on\n"), "{text}");
    assert!(text.contains("Claude Code plan hook: off\n"), "{text}");
    let again = host_command(
        &place,
        home.path(),
        &["setup", "--claude-requests", "--json"],
    );
    let again: Value = serde_json::from_slice(&again.stdout).unwrap();
    assert_eq!(again["results"][0]["status"], "current");

    // A folder for the hooks that is not private is said, in doctor's fixed sentence.
    let folder = claude_folder_of(&place.runtime);
    fs::create_dir(&folder).unwrap();
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o755)).unwrap();
    let note = state()["note"].as_str().unwrap().to_string();
    assert!(
        note.starts_with("Sidelit's folder for requests to Claude Code is not a private folder of yours, so no Claude Code session can take a request. Remove it, then start Claude Code again ("),
        "{note}"
    );
    assert!(doctor(false).contains(&format!("  {note}.\n")));
    fs::remove_dir(&folder).unwrap();
    assert!(state().get("note").is_none());

    // Each switch is a choice of its own.
    let before = fs::read_to_string(&settings).unwrap();
    let both = host_command(
        &place,
        home.path(),
        &["setup", "--claude-hook", "--claude-requests"],
    );
    assert_eq!(both.status.code(), Some(2));
    assert_eq!(fs::read_to_string(&settings).unwrap(), before);
    let removed = host_command(
        &place,
        home.path(),
        &["setup", "--claude-requests", "--remove"],
    );
    assert_eq!(removed.status.code(), Some(0));
    assert_eq!(fs::read_to_string(&settings).unwrap(), original);
    assert_eq!(state()["state"], "missing");
    // A file it cannot read is left alone, with exit 1.
    fs::write(&settings, "{ // mine\n}").unwrap();
    let kept = host_command(&place, home.path(), &["setup", "--claude-requests"]);
    assert_eq!(kept.status.code(), Some(1));
    assert_eq!(fs::read_to_string(&settings).unwrap(), "{ // mine\n}");
}

/// SID-101: exit 2 blocks or denies in Claude Code's hooks, so nothing reached through `hook` exits 2, by either
/// name, but a request the person sent (the test above): wrong or extra words, another agent, words that are not UTF-8.
#[test]
fn the_hook_never_exits_2_whatever_its_words() {
    use std::{ffi::OsString, os::unix::ffi::OsStringExt};
    let place = place();
    let mut codes = std::collections::BTreeSet::new();
    let said = "sidelit: hook takes one word, claude-code, and is run by Claude Code; nothing was decided\n";
    for program in [place.opener.as_path(), Path::new(BIN)] {
        for words in [
            vec![],
            vec![OsString::from("codex")],
            vec![OsString::from("claude-code"), OsString::from("extra")],
            vec![OsString::from("--help")],
            vec![OsString::from_vec(vec![0xff, 0xfe])],
            vec![
                OsString::from("claude-code"),
                OsString::from_vec(vec![0xff]),
            ],
        ] {
            let done = Command::new(program)
                .arg("hook")
                .args(&words)
                .env("HOME", &place.root)
                .env("XDG_RUNTIME_DIR", &place.runtime)
                .env("XDG_STATE_HOME", state_of(&place.runtime))
                .env("SIDELIT_GUI", "1")
                .stdin(Stdio::null())
                .output()
                .unwrap();
            assert_eq!(done.status.code(), Some(1), "{program:?} {words:?}");
            assert!(done.stdout.is_empty());
            assert_eq!(stderr(&done), said);
            codes.insert(1);
        }
        // The one word, with input it does not read: 0, nothing.
        let done = Command::new(program)
            .args(["hook", "claude-code"])
            .env("HOME", &place.root)
            .env("XDG_RUNTIME_DIR", &place.runtime)
            .env("XDG_STATE_HOME", state_of(&place.runtime))
            .stdin(Stdio::null())
            .output()
            .unwrap();
        assert_eq!((done.status.code(), done.stdout.len()), (Some(0), 0));
        codes.insert(0);
    }
    // The page lists 2 for a request delivered, and for nothing here.
    assert!(!codes.contains(&2));
    let mut documented = documented::exit_codes("sidelit hook claude-code");
    documented.remove(&2);
    assert_eq!(codes, documented);
}

/// A hook that panics prints nothing at all: Rust's own message on standard error would reach Claude Code. It ends as
/// the page says a failure inside it does. (`SIDELIT_TEST_HOOK_PANIC` is read only in a debug build.)
#[test]
fn a_hook_that_panics_prints_nothing() {
    let home = tempfile::tempdir().unwrap();
    let mut child = Command::new(BIN)
        .args(["hook", "claude-code"])
        .env("HOME", home.path())
        .env("SIDELIT_TEST_HOOK_PANIC", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(plan_event("ExitPlanMode", json!({"plan": "# Plan\n"})).as_bytes())
        .unwrap();
    let out = child.wait_with_output().unwrap();
    assert_eq!(out.status.code(), Some(1));
    assert_eq!((out.stdout.len(), out.stderr.len()), (0, 0));
}

/// SID-101: a hook stopped while its copy of the plan is under review removes the copy and its folder, prints no
/// decision, and ends with a code Claude Code reads as no decision (neither 0 nor 2).
#[test]
fn a_hook_stopped_by_a_signal_removes_its_copy_and_decides_nothing() {
    let place = place();
    let host = start_and(&place);
    let mut app = reviewer(&host);
    for signal in [libc::SIGTERM, libc::SIGINT, libc::SIGHUP] {
        let command = hook(
            &place,
            &plan_event("ExitPlanMode", json!({"plan": "# Plan to stop\n"})),
        );
        let request = loop {
            let event = app.event(Duration::from_secs(5)).expect("a reviewRequest");
            if event["op"] == "reviewRequest" {
                break event;
            }
        };
        app.send(&json!({"v": 1, "id": request["id"], "queued": true}));
        assert_eq!(app.call(json!({"op": "ping"}))["pong"], true);
        let copy = PathBuf::from(request["path"].as_str().unwrap());
        assert_eq!(fs::read_to_string(&copy).unwrap(), "# Plan to stop\n");
        // The plans folder is the copy's own folder's folder, wherever this system keeps caches.
        let plans = copy.parent().unwrap().parent().unwrap();
        let expected = if cfg!(target_os = "macos") {
            place.root.join("Library/Caches/Sidelit/plans")
        } else {
            place.root.join(".cache/sidelit/plans")
        };
        assert_eq!(plans, expected);
        assert_eq!(unsafe { libc::kill(command.id() as i32, signal) }, 0);
        let (code, out, _) = output_of(command);
        assert_eq!(code, Some(128 + signal), "signal {signal}");
        assert_eq!(out, "");
        assert!(!copy.exists(), "signal {signal}: the copy is gone");
        assert!(
            !copy.parent().unwrap().exists(),
            "signal {signal}: its folder is gone"
        );
    }
    let plans = if cfg!(target_os = "macos") {
        place.root.join("Library/Caches/Sidelit/plans")
    } else {
        place.root.join(".cache/sidelit/plans")
    };
    assert_eq!(fs::read_dir(&plans).unwrap().count(), 0);
    drop(app);
    drop(host);
}

/// Whether the command is still waiting, a moment after the last thing that might have ended it.
fn still_waiting(command: &mut Child) -> bool {
    std::thread::sleep(Duration::from_millis(400));
    command.try_wait().unwrap().is_none()
}

/// More than one client: a phone beside the Mac, say. Every client that takes reviews is sent each one, a client that
/// connects while it waits too; the first verdict ends it for all, and a dismiss ends it for that client only.
#[test]
fn every_client_that_takes_reviews_holds_the_review_until_one_answers() {
    let place = place();
    let host = start_and(&place);
    let (mut old, _) = Conn::hello(&host);
    let mut a = reviewer(&host);
    let mut b = reviewer(&host);

    // Sent to both that take reviews, under one id, and not to the older client. B's verdict ends it for A too.
    let command = spawn(&place, &["review", "--", "a.md"]);
    let to_a = review_request(&mut a);
    let to_b = review_request(&mut b);
    assert_eq!(to_a, to_b);
    let key = to_a["id"].clone();
    assert!(old.event(Duration::from_millis(300)).is_none());
    let sent = b.call(
        json!({"op": "reviewVerdict", "request": key, "verdict": "approved", "text": APPROVED}),
    );
    assert_eq!(sent["delivered"], true, "{sent}");
    let (code, out, _) = output_of(command);
    assert_eq!((code, out.as_str()), (Some(0), APPROVED));
    let over = a.event(Duration::from_secs(3)).expect("reviewWithdrawn");
    assert_eq!(
        (over["op"].as_str(), &over["request"], over["why"].as_str()),
        (Some("reviewWithdrawn"), &key, Some("answered"))
    );
    assert!(
        b.event(Duration::from_millis(300)).is_none(),
        "the one that answered is told nothing more"
    );
    let second = a.call(
        json!({"op": "reviewVerdict", "request": key, "verdict": "changes", "text": TWO_NOTES}),
    );
    assert_eq!(second["error"]["code"], "no_review");

    // A dismiss ends it for that client only; the command gets no verdict once both have dismissed it.
    let mut command = spawn(&place, &["review", "--", "a.md"]);
    let key = review_request(&mut a)["id"].clone();
    review_request(&mut b);
    let done = a.call(json!({"op": "reviewDone", "request": key, "why": "dismissed"}));
    assert_eq!(done["done"], true);
    assert!(still_waiting(&mut command), "B still holds it");
    let again = a.call(
        json!({"op": "reviewVerdict", "request": key, "verdict": "approved", "text": APPROVED}),
    );
    assert_eq!(again["error"]["code"], "no_review", "A dismissed it");
    let done = b.call(json!({"op": "reviewDone", "request": key, "why": "dismissed"}));
    assert_eq!(done["done"], true);
    let (code, out, err) = output_of(command);
    assert_eq!((code, out.as_str()), (Some(1), ""));
    assert_eq!(
        err,
        "sidelit: no verdict: the person dismissed the review in Sidelit; ask them here instead\n"
    );

    // One dismisses and the other disconnects: no verdict, as the connection was lost.
    let mut command = spawn(&place, &["review", "--", "a.md"]);
    let key = review_request(&mut a)["id"].clone();
    review_request(&mut b);
    a.call(json!({"op": "reviewDone", "request": key, "why": "dismissed"}));
    assert!(still_waiting(&mut command));
    b.call(json!({"op": "ping"}));
    drop(b);
    let (code, _, err) = output_of(command);
    assert_eq!(code, Some(1));
    assert_eq!(
        err,
        "sidelit: no verdict: the Sidelit app quit or the connection to it was lost\n"
    );

    // A client that connects while a review waits is sent it too, and can answer it after the first dismissed it.
    let mut command = spawn(&place, &["review", "--json", "--", "a.md"]);
    let key = review_request(&mut a)["id"].clone();
    let mut c = reviewer(&host);
    let late = review_request(&mut c);
    assert_eq!(late["id"], key);
    assert_eq!(late["path"], json!(canonical(&place.root.join("a.md"))));
    a.call(json!({"op": "reviewDone", "request": key, "why": "dismissed"}));
    assert!(still_waiting(&mut command), "C holds it");
    let sent = c.call(
        json!({"op": "reviewVerdict", "request": key, "verdict": "changes", "text": TWO_NOTES}),
    );
    assert_eq!(sent["delivered"], true, "{sent}");
    let (code, out, _) = output_of(command);
    assert_eq!(code, Some(0));
    assert_eq!(
        serde_json::from_str::<Value>(out.trim_end()).unwrap()["text"],
        json!(TWO_NOTES)
    );
    // The older client, connected throughout, was never sent anything.
    assert!(old.event(Duration::from_millis(300)).is_none());
}

/// A verdict with a control character is refused from a client, and the review waits on; one at the bound of the
/// worst kind for JSON passes whole; and at most 20 reviews wait through a host.
#[test]
fn a_verdict_is_refused_with_control_characters_passes_whole_at_its_bound_and_twenty_wait_at_most()
{
    let place = place();
    let host = start_and(&place);
    let mut app = reviewer(&host);

    let command = spawn(&place, &["review", "--", "a.md"]);
    let key = review_request(&mut app)["id"].clone();
    for bad in ["\u{1b}]52;c;eA==\u{7}", "\r", "\u{7f}", "\u{9b}2J"] {
        let refused = app.call(
            json!({"op": "reviewVerdict", "request": key, "verdict": "approved",
            "text": format!("# Review: approved\n{bad}\n")}),
        );
        assert_eq!(refused["error"]["code"], "bad_request", "{bad:?}");
    }
    // At the bound, every byte after the first line one that JSON escapes as two.
    let head = "# Review: changes requested\n";
    let worst = format!("{head}{}", "\\\"".repeat((64 * 1024 - head.len()) / 2));
    assert_eq!(worst.len(), 64 * 1024);
    let sent = app
        .call(json!({"op": "reviewVerdict", "request": key, "verdict": "changes", "text": worst}));
    assert_eq!(sent["delivered"], true, "{sent}");
    let (code, out, _) = output_of(command);
    assert_eq!(code, Some(0));
    assert_eq!(out, format!("{worst}\n"));

    // Twenty wait; the twenty-first is refused at once, and nothing is sent for it.
    let mut waiting = vec![];
    for _ in 0..20 {
        waiting.push(spawn(&place, &["review", "--", "a.md"]));
        review_request(&mut app);
    }
    let over = run(&place, &["review", "--", "a.md"]);
    assert_eq!(over.status.code(), Some(1));
    assert_eq!(
        stderr(&over),
        "sidelit: no verdict: too many reviews are waiting in Sidelit; nothing was opened\n"
    );
    assert!(app.event(Duration::from_millis(300)).is_none());
    for mut command in waiting {
        command.kill().unwrap();
        command.wait().unwrap();
    }
}

/// The command checks a verdict again before it prints it: a host that passes one with a control character gets no
/// verdict printed.
#[test]
fn the_command_prints_no_verdict_with_a_control_character_whatever_its_host_sends() {
    let place = place();
    let socket_dir = place.runtime.join("sidelit");
    fs::create_dir(&socket_dir).unwrap();
    fs::set_permissions(&socket_dir, fs::Permissions::from_mode(0o700)).unwrap();
    let listener = std::os::unix::net::UnixListener::bind(socket_dir.join("host.sock")).unwrap();
    let host = std::thread::spawn(move || {
        let (stream, _) = listener.accept().unwrap();
        let mut line = String::new();
        BufReader::new(&stream).read_line(&mut line).unwrap();
        (&stream)
            .write_all(
                b"{\"v\":1,\"queued\":true}\n{\"v\":1,\"verdict\":\"approved\",\"text\":\"# Review: approved\\n\\u001b[2J\\n\"}\n",
            )
            .unwrap();
        std::thread::sleep(Duration::from_millis(500));
    });
    let printed = run(&place, &["review", "--", "a.md"]);
    host.join().unwrap();
    assert_eq!(printed.status.code(), Some(1));
    assert!(printed.stdout.is_empty());
    assert!(stderr(&printed).starts_with("sidelit: no verdict:"));
}

/// A client sent the review late, that has not yet said it queued it, is told when it ends too.
#[test]
fn a_client_sent_a_review_late_is_told_when_it_ends_before_it_queued_it() {
    let place = place();
    let host = start_and(&place);
    let mut a = reviewer(&host);
    let command = spawn(&place, &["review", "--", "a.md"]);
    let key = review_request(&mut a)["id"].clone();
    let mut c = reviewer(&host);
    let late = c
        .event(Duration::from_secs(5))
        .expect("the review, sent late");
    assert_eq!(
        (late["op"].as_str(), &late["id"]),
        (Some("reviewRequest"), &key)
    );
    // C has not answered; A gives the verdict.
    let sent = a.call(
        json!({"op": "reviewVerdict", "request": key, "verdict": "approved", "text": APPROVED}),
    );
    assert_eq!(sent["delivered"], true, "{sent}");
    let (code, _, _) = output_of(command);
    assert_eq!(code, Some(0));
    let over = c.event(Duration::from_secs(3)).expect("reviewWithdrawn");
    assert_eq!(
        (over["op"].as_str(), &over["request"], over["why"].as_str()),
        (Some("reviewWithdrawn"), &key, Some("answered"))
    );
    // Its late `queued` then holds nothing, and A is told nothing more.
    c.send(&json!({"v": 1, "id": key, "queued": true}));
    assert!(c.event(Duration::from_millis(300)).is_none());
    assert!(a.event(Duration::from_millis(300)).is_none());
}

/// A client holds a review from the moment its `queued` is read, not when the host has finished waiting for the
/// others: its answer straight after finds the review, while a client asked before it has still said nothing.
#[test]
fn a_client_that_queues_a_review_and_answers_at_once_is_heard() {
    let place = place();
    let host = start_and(&place);
    // Asked first, and silent: the host waits for it a while.
    let mut silent = reviewer(&host);
    let mut quick = reviewer(&host);
    let command = spawn(&place, &["review", "--", "a.md"]);
    let key = review_request(&mut quick)["id"].clone();
    let done = quick.call(json!({"op": "reviewDone", "request": key, "why": "dismissed"}));
    assert_eq!(done["done"], true, "{done}");
    // It was the only client holding it, so the review ends with no verdict, and the silent one is told.
    let (code, out, err) = output_of(command);
    assert_eq!((code, out.as_str()), (Some(1), ""));
    assert!(err.contains("dismissed"), "{err}");
    let asked = silent.event(Duration::from_secs(5)).expect("the review");
    assert_eq!(
        (asked["op"].as_str(), &asked["id"]),
        (Some("reviewRequest"), &key)
    );
    let over = silent
        .event(Duration::from_secs(5))
        .expect("reviewWithdrawn");
    assert_eq!(
        (over["op"].as_str(), &over["request"]),
        (Some("reviewWithdrawn"), &key)
    );
}

/// `--timeout` bounds the whole wait, the wait for the app to take the review included.
#[test]
fn the_commands_timeout_bounds_the_wait_for_the_app_to_take_the_review() {
    let place = place();
    let socket_dir = place.runtime.join("sidelit");
    fs::create_dir(&socket_dir).unwrap();
    fs::set_permissions(&socket_dir, fs::Permissions::from_mode(0o700)).unwrap();
    let listener = std::os::unix::net::UnixListener::bind(socket_dir.join("host.sock")).unwrap();
    // A host that takes the request and never answers.
    let host = std::thread::spawn(move || {
        let (stream, _) = listener.accept().unwrap();
        let mut line = String::new();
        let mut reader = BufReader::new(&stream);
        reader.read_line(&mut line).unwrap();
        let _ = reader.read_line(&mut line);
    });
    let start = std::time::Instant::now();
    let ended = run(&place, &["review", "--timeout", "5", "--", "a.md"]);
    let took = start.elapsed();
    host.join().unwrap();
    assert_eq!(ended.status.code(), Some(1));
    assert_eq!(
        stderr(&ended),
        "sidelit: no verdict: the wait timed out, and the review was withdrawn\n"
    );
    assert!(took < Duration::from_millis(6500), "{took:?}");
}

/// `stop` waits for the process it signaled to be gone, not for the socket to change hands: this holder lets go of
/// the socket at once on SIGTERM and only ends a moment later.
#[test]
fn stop_returns_only_once_the_process_is_gone() {
    let place = place();
    let folder = place.runtime.join("sidelit");
    fs::create_dir(&folder).unwrap();
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o700)).unwrap();
    let socket = folder.join("host.sock");
    let script = r#"
import os, signal, socket, sys, time
s = socket.socket(socket.AF_UNIX)
s.bind(sys.argv[1]); s.listen(8)
def term(*_):
    s.close(); os.unlink(sys.argv[1]); time.sleep(1.5); os._exit(0)
signal.signal(signal.SIGTERM, term)
print("up", flush=True)
while True:
    c, _ = s.accept(); c.close()
"#;
    let mut holder = Command::new("python3")
        .args(["-c", script])
        .arg(&socket)
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut line = String::new();
    BufReader::new(holder.stdout.as_mut().unwrap())
        .read_line(&mut line)
        .unwrap();
    assert_eq!(line, "up\n");
    let out = stop_at(&place);
    let ended = holder.try_wait().unwrap();
    if ended.is_none() {
        let _ = holder.kill();
        let _ = holder.wait();
    }
    assert_eq!(out.status.code(), Some(0), "{}", stderr(&out));
    assert!(ended.is_some(), "stop returned while the process still ran");
}

/// The direct case: a hang-up sent to the starter's process group while the host is still in it (a debug build's
/// pause, before `setsid`) ends neither the start nor the host.
#[test]
fn a_hang_up_before_the_host_leaves_the_group_ends_nothing() {
    use std::os::unix::process::CommandExt;
    let place = place();
    let _stop = Stopper::of(&place);
    let pause = Duration::from_millis(800);
    let mut start = Command::new(BIN)
        .args(["serve", "--detach", "--root"])
        .arg(&place.root)
        .args(["--listen", "127.0.0.1:0"])
        .env("XDG_RUNTIME_DIR", &place.runtime)
        .env("XDG_STATE_HOME", state_of(&place.runtime))
        .env(
            "SIDELIT_TEST_DETACH_PAUSE_MS",
            pause.as_millis().to_string(),
        )
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0)
        .spawn()
        .unwrap();
    let group = start.id() as libc::pid_t;
    // Well inside the pause: the starter has forked and both wait in its group.
    std::thread::sleep(pause / 2);
    assert_eq!(unsafe { libc::killpg(group, libc::SIGHUP) }, 0);
    let ended = start.wait().unwrap();
    assert_eq!(ended.code(), Some(0), "the start: {ended:?}");
    let status = status_at(&place.runtime).expect("the host outlived the hang-up");
    assert_eq!(status["detached"], true);
    assert_eq!(listening(&place).status.code(), Some(0));
}

/// Whether a process that is no child of this test has ended. `stop` returns once it has, which is before whatever
/// adopted it has reaped it, and until then a signal can still be addressed to it: on Linux its state says so, and
/// elsewhere the reaping is waited for, bounded.
fn has_ended(pid: i32) -> bool {
    let start = Instant::now();
    loop {
        if unsafe { libc::kill(pid, 0) } != 0 {
            return true;
        }
        #[cfg(target_os = "linux")]
        if fs::read_to_string(format!("/proc/{pid}/stat"))
            .ok()
            .and_then(|stat| {
                let after = &stat[stat.rfind(')')? + 1..];
                after.split_whitespace().next().map(|state| state == "Z")
            })
            .unwrap_or(false)
        {
            return true;
        }
        if start.elapsed() > Duration::from_secs(5) {
            return false;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// A plain `serve` (a manual one, or an older app's fall-back) takes the socket from a host in the background and
/// later ends. The host in the background still runs and holds the start lock: `doctor` says so with its process
/// id, `stop` finds it by the id it wrote in the lock, and once it has ended a start in the background works again.
#[test]
fn stop_finds_a_host_in_the_background_the_socket_no_longer_reaches() {
    let place = place();
    let _stop = Stopper::of(&place);
    let home = tempfile::tempdir().unwrap();
    let (code, _, _) = detach(&place, &["--listen", "127.0.0.1:0"]);
    assert_eq!(code, Some(0));
    let hidden = status_at(&place.runtime).unwrap()["pid"].as_i64().unwrap() as i32;

    let mut plain = start_and(&place);
    let now = status_at(&place.runtime).unwrap();
    assert_eq!(
        now["pid"],
        json!(plain.child.id()),
        "the plain host took the socket"
    );
    // Its doctor names both.
    let both = host_command(&place, home.path(), &["doctor", "--json"]);
    let both: Value = serde_json::from_slice(&both.stdout).unwrap();
    assert_eq!(both["host"]["running"], true);
    assert_eq!(both["host"]["unreached"], json!(hidden));
    unsafe { libc::kill(plain.child.id() as i32, libc::SIGTERM) };
    let _ = plain.child.wait();
    assert_eq!(
        unsafe { libc::kill(hidden, 0) },
        0,
        "the hidden host still runs"
    );

    let (code, _, _) = detach(&place, &["--listen", "127.0.0.1:0"]);
    assert_eq!(code, Some(1), "a new start cannot take the lock");

    let text = host_command(&place, home.path(), &["doctor"]);
    let text = String::from_utf8_lossy(&text.stdout).into_owned();
    assert!(
        text.contains(&format!(
            "A Sidelit host is running in the background, as process {hidden}, that the socket no longer reaches"
        )),
        "{text}"
    );
    assert!(text.contains("To stop it: sidelit-host stop."), "{text}");
    let json = host_command(&place, home.path(), &["doctor", "--json"]);
    let json: Value = serde_json::from_slice(&json.stdout).unwrap();
    assert_eq!(json["host"]["running"], false);
    assert_eq!(json["host"]["unreached"], json!(hidden));

    let out = stop_at(&place);
    assert_eq!(out.status.code(), Some(0), "{}", stderr(&out));
    assert!(
        String::from_utf8_lossy(&out.stdout).contains(&format!("process {hidden}.")),
        "{}",
        String::from_utf8_lossy(&out.stdout)
    );
    assert!(has_ended(hidden), "the hidden host is gone");
    assert_eq!(stop_at(&place).status.code(), Some(1));

    let (code, _, _) = detach(&place, &["--listen", "127.0.0.1:0"]);
    assert_eq!(code, Some(0), "a start in the background works again");
    assert_eq!(status_at(&place.runtime).unwrap()["detached"], true);
}

// ---- the tailnet listener (SID-35), against a stand-in tailscaled ----

use std::{
    os::unix::net::{UnixListener, UnixStream},
    sync::{Arc, Mutex},
};

/// Who the stand-in tailscaled says the peer is.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Peer {
    /// A device of the machine's own user.
    Same,
    TaggedServer,
    TaggedServerOtherUser,
    OtherUser,
    Tagged,
    SharedIn,
    /// Another device of the same user.
    OtherNode,
    /// Its answer to a whois is an error.
    Unknown,
    /// Its status is an error: tailscaled is there but not logged in.
    Down,
}

/// A stand-in `tailscaled`: answers the two LocalAPI requests the host makes, over a Unix socket in `/tmp` under a
/// short name (a Mac allows 104 bytes), and records what it was asked. The names and addresses are invented.
struct StandIn {
    socket: PathBuf,
    peer: Arc<Mutex<Peer>>,
    asked: Arc<Mutex<Vec<String>>>,
}

impl Drop for StandIn {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.socket);
    }
}

fn stand_in(place: &Place) -> StandIn {
    let own = place
        .runtime
        .parent()
        .and_then(Path::file_name)
        .map(|n| n.to_string_lossy().trim_start_matches(".tmp").to_string())
        .unwrap_or_default();
    let socket = fs::canonicalize("/tmp")
        .unwrap_or_else(|_| "/tmp".into())
        .join(format!("sl-{own}-ts"));
    let _ = fs::remove_file(&socket);
    let listener = UnixListener::bind(&socket).unwrap();
    let peer = Arc::new(Mutex::new(Peer::Same));
    let asked = Arc::new(Mutex::new(Vec::new()));
    let (state, log) = (Arc::clone(&peer), Arc::clone(&asked));
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let (state, log) = (Arc::clone(&state), Arc::clone(&log));
            std::thread::spawn(move || {
                let peer = *state.lock().unwrap();
                answer_localapi(stream, peer, &log)
            });
        }
    });
    StandIn {
        socket,
        peer,
        asked,
    }
}

fn answer_localapi(mut stream: UnixStream, peer: Peer, log: &Mutex<Vec<String>>) {
    let mut request = String::new();
    let mut reader = BufReader::new(stream.try_clone().unwrap());
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).unwrap_or(0) == 0 {
            return;
        }
        if line == "\r\n" {
            break;
        }
        request.push_str(&line);
    }
    assert!(
        request.contains("Host: local-tailscaled.sock\r\n"),
        "{request}"
    );
    let target = request
        .lines()
        .next()
        .unwrap()
        .split(' ')
        .nth(1)
        .unwrap()
        .to_string();
    log.lock().unwrap().push(target.clone());
    let mut own = json!({"BackendState": "Running", "Self": {"UserID": 7, "DNSName": "box.example.ts.net.",
        "TailscaleIPs": ["100.64.0.9", "fd7a:115c:a1e0::9"], "Tags": null}});
    if matches!(peer, Peer::TaggedServer | Peer::TaggedServerOtherUser) {
        own["Self"]["Tags"] = json!(["tag:server"]);
        own["Self"]["UserID"] = json!(99);
    }
    let (code, body) = if target.starts_with("/localapi/v0/status") {
        if peer == Peer::Down {
            ("500 Internal Server Error", json!({"error": "no"}))
        } else {
            ("200 OK", own)
        }
    } else if target.starts_with("/localapi/v0/whois?addr=127.0.0.1%3A") {
        let mut node = json!({"ID": 5, "User": 7, "Name": "phone.example.ts.net."});
        let mut user = 7;
        match peer {
            Peer::OtherUser | Peer::TaggedServerOtherUser => {
                node["User"] = json!(8);
                user = 8;
            }
            Peer::Tagged => node["Tags"] = json!(["tag:ci"]),
            Peer::SharedIn => node["Sharer"] = json!(12),
            Peer::OtherNode => node["ID"] = json!(6),
            _ => {}
        }
        if peer == Peer::Unknown {
            ("404 Not Found", json!({"error": "no match"}))
        } else {
            (
                "200 OK",
                json!({"Node": node, "UserProfile": {"ID": user, "LoginName": "someone@example.com"}}),
            )
        }
    } else {
        ("404 Not Found", json!({}))
    };
    let body = body.to_string();
    // The whois answer is chunked, as tailscaled's longer answers are.
    let reply = if target.contains("whois") {
        let (a, b) = body.split_at(body.len() / 2);
        format!(
            "HTTP/1.1 {code}\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n{:x}\r\n{a}\r\n{:x}\r\n{b}\r\n0\r\n\r\n",
            a.len(),
            b.len()
        )
    } else {
        format!(
            "HTTP/1.1 {code}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        )
    };
    let _ = stream.write_all(reply.as_bytes());
}

fn tailnet_file(place: &Place) -> PathBuf {
    state_of(&place.runtime).join("sidelit/tailnet.json")
}

/// A command of the host's under this place, with the stand-in as its tailscaled.
fn tailnet_cmd(place: &Place, ts: &StandIn, home: &Path, args: &[&str]) -> Output {
    Command::new(BIN)
        .args(args)
        .env("HOME", home)
        .env_remove("PI_CODING_AGENT_DIR")
        .env_remove("CLAUDE_CONFIG_DIR")
        .env("XDG_RUNTIME_DIR", &place.runtime)
        .env("XDG_STATE_HOME", state_of(&place.runtime))
        .env(
            "SIDELIT_TEST_CLAUDE_FOLDER",
            claude_folder_of(&place.runtime),
        )
        .env("SIDELIT_TEST_TAILSCALED", &ts.socket)
        .env("SIDELIT_TEST_TAILNET_BIND", "127.0.0.1")
        .env("PATH", "/usr/bin:/bin")
        .output()
        .unwrap()
}

fn start_tailnet(place: &Place, ts: &StandIn) -> Running {
    start_with(
        &place.root,
        &place.runtime,
        Stdio::null(),
        &[
            ("SIDELIT_TEST_TAILSCALED", ts.socket.as_path()),
            ("SIDELIT_TEST_TAILNET_BIND", Path::new("127.0.0.1")),
        ],
    )
}

fn tailnet_port(place: &Place) -> u16 {
    let file: Value = serde_json::from_slice(&fs::read(tailnet_file(place)).unwrap()).unwrap();
    file["port"].as_u64().unwrap() as u16
}

impl Conn {
    /// A client on the tailnet listener.
    fn tailnet(port: u16) -> Conn {
        let stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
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
}

fn out(output: &Output) -> String {
    String::from_utf8(output.stdout.clone()).unwrap()
}

fn doctor_json(place: &Place, ts: &StandIn, home: &Path) -> Value {
    serde_json::from_slice(&tailnet_cmd(place, ts, home, &["doctor", "--json"]).stdout).unwrap()
}

/// The code `sidelit-host pair` prints.
fn pairing_code(place: &Place, ts: &StandIn, home: &Path) -> (String, Output) {
    let paired = tailnet_cmd(place, ts, home, &["pair"]);
    assert_eq!(paired.status.code(), Some(0), "{}", stderr(&paired));
    let text = out(&paired);
    let code = text
        .lines()
        .next()
        .unwrap()
        .strip_prefix("code: ")
        .unwrap()
        .to_string();
    (code, paired)
}

/// Pairs a device and returns its token.
fn pair_device(place: &Place, ts: &StandIn, home: &Path, port: u16, label: &str) -> String {
    let (code, _) = pairing_code(place, ts, home);
    let mut conn = Conn::tailnet(port);
    let reply = conn.call(json!({"op": "pair", "code": code, "label": label}));
    assert_eq!(reply["label"], label, "{reply}");
    reply["token"].as_str().unwrap().to_string()
}

#[test]
fn the_tailnet_listener_pairs_a_device_and_lets_it_back_in_by_its_token() {
    let place = place();
    let ts = stand_in(&place);
    let home = tempfile::tempdir().unwrap();
    let cmd = |args: &[&str]| tailnet_cmd(&place, &ts, home.path(), args);

    // Off until the person turns it on, and nothing in plain setup does.
    let plain = cmd(&["setup"]);
    assert!(!tailnet_file(&place).exists(), "{}", out(&plain));
    let off = start_tailnet(&place, &ts);
    assert_eq!(cmd(&["pair"]).status.code(), Some(1));
    assert_eq!(
        doctor_json(&place, &ts, home.path())["tailnet"]["state"],
        "off"
    );
    assert!(
        ts.asked.lock().unwrap().is_empty(),
        "an off listener asks tailscaled nothing"
    );
    drop(off);

    let on = cmd(&["setup", "--tailnet"]);
    assert_eq!(on.status.code(), Some(0), "{}", stderr(&on));
    assert!(
        out(&on).contains("In Sidelit for iOS, open Hosts"),
        "{}",
        out(&on)
    );
    let file = tailnet_file(&place);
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
    let port = tailnet_port(&place);
    assert!((20_000..32_000).contains(&port), "{port}");
    // Again changes nothing, the port included.
    assert_eq!(cmd(&["setup", "--tailnet"]).status.code(), Some(0));
    assert_eq!(tailnet_port(&place), port);

    // No host yet: nothing to pair with, and doctor says so.
    let none = cmd(&["pair"]);
    assert_eq!(none.status.code(), Some(1));
    assert!(
        stderr(&none).contains("no Sidelit host is running"),
        "{}",
        stderr(&none)
    );
    let text = out(&cmd(&["doctor"]));
    assert!(text.contains("Tailnet listener: on, port"), "{text}");
    assert!(text.contains("No host is running"), "{text}");

    let host = start_tailnet(&place, &ts);
    assert_eq!(
        doctor_json(&place, &ts, home.path())["tailnet"],
        json!({"state": "on", "port": port, "devices": 0, "host": "listening", "reason": null})
    );
    assert!(!out(&cmd(&["doctor"])).contains("box.example"));

    // The code, the name, and the port, and nothing else.
    let (code, printed) = pairing_code(&place, &ts, home.path());
    let lines: Vec<String> = out(&printed).lines().map(String::from).collect();
    assert_eq!(
        lines,
        [
            format!("code: {code}"),
            "host: box.example.ts.net".into(),
            format!("port: {port}")
        ]
    );
    assert_eq!(code.len(), 10);
    assert!(stderr(&printed).is_empty());

    // A wrong code, a hello with no token, and the loopback token all end the connection.
    let mut conn = Conn::tailnet(port);
    assert_eq!(
        conn.code(json!({"op": "pair", "code": "WRONGWRONG", "label": "Phone"})),
        "bad_code"
    );
    assert!(conn.closed());
    let mut conn = Conn::tailnet(port);
    assert_eq!(
        conn.code(json!({"op": "hello", "client": "test"})),
        "denied"
    );
    assert!(conn.closed());
    let mut conn = Conn::tailnet(port);
    assert_eq!(
        conn.code(json!({"op": "hello", "token": host.token, "client": "test"})),
        "denied",
        "the loopback token opens nothing here"
    );
    assert!(conn.closed());

    // A bad label does not use the code up.
    let mut conn = Conn::tailnet(port);
    assert_eq!(
        conn.code(json!({"op": "pair", "code": code, "label": "bad\nlabel"})),
        "bad_request"
    );
    assert!(conn.closed());

    // The right code pairs once: a token, and the same connection then says hello with none.
    let mut conn = Conn::tailnet(port);
    let reply =
        conn.call(json!({"op": "pair", "code": code.to_lowercase(), "label": " Test Phone "}));
    assert_eq!(reply["label"], "Test Phone", "{reply}");
    let token = reply["token"].as_str().unwrap().to_string();
    assert_eq!(token.len(), 64);
    assert!(token.bytes().all(|b| b.is_ascii_hexdigit()));
    let hello = conn.call(json!({"op": "hello", "client": "test", "capabilities": ["textFiles"]}));
    assert!(hello.get("error").is_none(), "{hello}");
    // The same hello as on loopback.
    let (_loopback, loop_hello) = Conn::hello(&host);
    for field in ["capabilities", "root", "protocols", "maxBytes"] {
        assert_eq!(hello[field], loop_hello[field], "{field}");
    }
    let read = conn.call(json!({"op": "read", "path": place.root.join("a.md")}));
    assert_eq!(read["snapshot"]["text"], "# A\n", "{read}");
    // Not a message a loopback client has, once greeted.
    assert_eq!(
        conn.code(json!({"op": "pair", "code": code, "label": "again"})),
        "unknown_op"
    );
    drop(conn);

    let mut again = Conn::tailnet(port);
    assert_eq!(
        again.code(json!({"op": "pair", "code": code, "label": "Other"})),
        "bad_code",
        "a code is used once"
    );

    // What is kept is the token's hash, never the token, in a file only the person reads.
    let kept = fs::read_to_string(tailnet_file(&place)).unwrap();
    assert!(!kept.contains(&token) && !kept.contains(&code), "{kept}");
    assert!(kept.contains(&sha(token.as_bytes())), "{kept}");
    assert_eq!(
        fs::metadata(tailnet_file(&place))
            .unwrap()
            .permissions()
            .mode()
            & 0o777,
        0o600
    );
    let devices = out(&cmd(&["devices"]));
    assert!(devices.starts_with("Test Phone\t20"), "{devices}");

    // It comes back by its token, and by nothing else.
    let mut conn = Conn::tailnet(port);
    let hello = conn.call(json!({"op": "hello", "token": token, "client": "test"}));
    assert!(hello.get("error").is_none(), "{hello}");
    let mut wrong = Conn::tailnet(port);
    assert_eq!(
        wrong.code(json!({"op": "hello", "token": "0".repeat(64)})),
        "denied"
    );
    assert!(wrong.closed());
    // A device token is never accepted on loopback.
    let mut loopback = Conn::new(&host);
    assert_eq!(
        loopback.code(json!({"op": "hello", "token": token})),
        "denied"
    );
    assert!(loopback.closed());

    // Unpaired while connected: the connection ends, and the token opens nothing again.
    let gone = cmd(&["unpair", "Test Phone"]);
    assert_eq!(gone.status.code(), Some(0), "{}", stderr(&gone));
    assert!(conn.closed());
    let mut after = Conn::tailnet(port);
    assert_eq!(after.code(json!({"op": "hello", "token": token})), "denied");
    assert_eq!(cmd(&["unpair", "Test Phone"]).status.code(), Some(1));
    assert!(out(&cmd(&["devices"])).contains("No devices are paired."));
    drop(host);
}

#[test]
fn five_wrong_codes_void_the_code_and_eight_devices_are_the_most() {
    let place = place();
    let ts = stand_in(&place);
    let home = tempfile::tempdir().unwrap();
    let cmd = |args: &[&str]| tailnet_cmd(&place, &ts, home.path(), args);
    assert_eq!(cmd(&["setup", "--tailnet"]).status.code(), Some(0));
    let port = tailnet_port(&place);
    let _host = start_tailnet(&place, &ts);

    let (code, _) = pairing_code(&place, &ts, home.path());
    for _ in 0..5 {
        let mut conn = Conn::tailnet(port);
        assert_eq!(
            conn.code(json!({"op": "pair", "code": "AAAAAAAAAA", "label": "x"})),
            "bad_code"
        );
    }
    let mut conn = Conn::tailnet(port);
    assert_eq!(
        conn.code(json!({"op": "pair", "code": code, "label": "x"})),
        "bad_code",
        "the code is void"
    );
    // A new one replaces the one before it, which is dead.
    let (first, _) = pairing_code(&place, &ts, home.path());
    let (second, _) = pairing_code(&place, &ts, home.path());
    let mut conn = Conn::tailnet(port);
    assert_eq!(
        conn.code(json!({"op": "pair", "code": first, "label": "x"})),
        "bad_code"
    );

    let mut code = second;
    for n in 0..8 {
        let mut conn = Conn::tailnet(port);
        let reply = conn.call(json!({"op": "pair", "code": code, "label": format!("d{n}")}));
        assert!(reply["token"].is_string(), "{reply}");
        code = pairing_code(&place, &ts, home.path()).0;
    }
    let mut conn = Conn::tailnet(port);
    assert_eq!(
        conn.code(json!({"op": "pair", "code": code, "label": "ninth"})),
        "too_many_devices"
    );
    // A label paired before is replaced, so a lost token can be made again.
    let mut conn = Conn::tailnet(port);
    let reply = conn.call(json!({"op": "pair", "code": code, "label": "d3"}));
    assert!(reply["token"].is_string(), "{reply}");
    assert_eq!(out(&cmd(&["devices"])).lines().count(), 8);
}

#[test]
fn a_peer_tailscale_does_not_vouch_for_is_closed_with_no_reply() {
    let place = place();
    let ts = stand_in(&place);
    let home = tempfile::tempdir().unwrap();
    assert_eq!(
        tailnet_cmd(&place, &ts, home.path(), &["setup", "--tailnet"])
            .status
            .code(),
        Some(0)
    );
    let port = tailnet_port(&place);
    let _host = start_tailnet(&place, &ts);
    let token = pair_device(&place, &ts, home.path(), port, "Phone");
    let (code, _) = pairing_code(&place, &ts, home.path());

    for peer in [
        Peer::OtherUser,
        Peer::Tagged,
        Peer::SharedIn,
        Peer::Unknown,
        Peer::Down,
    ] {
        *ts.peer.lock().unwrap() = peer;
        // Even with a right token or a right code: not one byte comes back.
        for message in [
            json!({"v": 1, "id": "1", "op": "hello", "token": token}),
            json!({"v": 1, "id": "1", "op": "pair", "code": code, "label": "Other"}),
            json!({"v": 1, "id": "1", "op": "ping"}),
        ] {
            let mut conn = Conn::tailnet(port);
            conn.send(&message);
            assert!(conn.closed(), "{peer:?}: {message}");
        }
    }
    // The same person's other device, with the token copied there: it gets the one refusal and nothing else.
    *ts.peer.lock().unwrap() = Peer::OtherNode;
    let mut copied = Conn::tailnet(port);
    assert_eq!(
        copied.code(json!({"op": "hello", "token": token})),
        "denied"
    );
    assert!(copied.closed());
    // None of them used the code, and the person's own device is let in again.
    *ts.peer.lock().unwrap() = Peer::Same;
    let mut conn = Conn::tailnet(port);
    assert!(conn.call(json!({"op": "pair", "code": code, "label": "Other"}))["token"].is_string());
    let mut conn = Conn::tailnet(port);
    assert!(conn.call(json!({"op": "hello", "token": token}))["version"].is_string());
    // Tailscale was asked about the connection's own address, and nothing else.
    let asked = ts.asked.lock().unwrap().clone();
    assert!(
        asked
            .iter()
            .any(|a| a.starts_with("/localapi/v0/whois?addr=127.0.0.1%3A")),
        "{asked:?}"
    );
    assert!(
        asked
            .iter()
            .all(|a| a.starts_with("/localapi/v0/status?peers=false")
                || a.starts_with("/localapi/v0/whois?addr=")),
        "{asked:?}"
    );
}

#[test]
fn turning_the_switch_off_ends_every_device_and_forgets_them() {
    let place = place();
    let ts = stand_in(&place);
    let home = tempfile::tempdir().unwrap();
    let cmd = |args: &[&str]| tailnet_cmd(&place, &ts, home.path(), args);
    assert_eq!(cmd(&["setup", "--tailnet"]).status.code(), Some(0));
    let port = tailnet_port(&place);
    let host = start_tailnet(&place, &ts);
    let token = pair_device(&place, &ts, home.path(), port, "Phone");
    let mut conn = Conn::tailnet(port);
    assert!(conn.call(json!({"op": "hello", "token": token}))["version"].is_string());

    let dry = cmd(&["setup", "--tailnet", "--remove", "--dry-run"]);
    assert_eq!(dry.status.code(), Some(0));
    assert!(out(&dry).contains("1 paired device(s)"), "{}", out(&dry));
    assert!(out(&cmd(&["devices"])).contains("Phone"));

    let (stale, _) = pairing_code(&place, &ts, home.path());
    let off = cmd(&["setup", "--tailnet", "--remove"]);
    assert_eq!(off.status.code(), Some(0), "{}", stderr(&off));
    assert!(
        out(&off).contains("accepts no device from now on"),
        "{}",
        out(&off)
    );
    assert!(conn.closed(), "the device's connection ends at once");
    let mut after = Conn::tailnet(port);
    after.send(&json!({"v": 1, "id": "1", "op": "hello", "token": token}));
    assert!(after.closed(), "the listener, still bound, answers nothing");
    assert!(out(&cmd(&["devices"])).contains("No devices are paired."));
    let file: Value = serde_json::from_slice(&fs::read(tailnet_file(&place)).unwrap()).unwrap();
    assert_eq!(file["on"], false);
    assert_eq!(file["devices"], json!([]));
    assert!(!fs::read_to_string(tailnet_file(&place))
        .unwrap()
        .contains(&sha(token.as_bytes())));
    assert_eq!(cmd(&["pair"]).status.code(), Some(1));
    // The loopback listener is as it was.
    assert!(Conn::hello(&host).1.get("error").is_none());
    // A code outstanding when it was turned off is no use when it is turned on again.
    assert_eq!(cmd(&["setup", "--tailnet"]).status.code(), Some(0));
    let mut late = Conn::tailnet(port);
    assert_eq!(
        late.code(json!({"op": "pair", "code": stale, "label": "Late"})),
        "bad_code"
    );
    assert_eq!(
        cmd(&["setup", "--tailnet", "--remove"]).status.code(),
        Some(0)
    );
    drop(host);

    // The next host does not listen at all.
    let host = start_tailnet(&place, &ts);
    assert!(TcpStream::connect(("127.0.0.1", port)).is_err());
    drop(host);
    // Turned on again, it starts with no device.
    assert_eq!(cmd(&["setup", "--tailnet"]).status.code(), Some(0));
    assert!(out(&cmd(&["devices"])).contains("No devices are paired."));
}

#[test]
fn a_host_that_cannot_reach_tailscale_or_reads_a_newer_file_serves_as_before_and_says_why() {
    let place = place();
    let ts = stand_in(&place);
    let home = tempfile::tempdir().unwrap();
    let cmd = |args: &[&str]| tailnet_cmd(&place, &ts, home.path(), args);
    assert_eq!(cmd(&["setup", "--tailnet"]).status.code(), Some(0));

    // Tailscale answers with an error: no listener, loopback as always.
    *ts.peer.lock().unwrap() = Peer::Down;
    let host = start_tailnet(&place, &ts);
    assert!(Conn::hello(&host).1.get("error").is_none());
    let value = doctor_json(&place, &ts, home.path());
    assert_eq!(value["tailnet"]["host"], "not_listening");
    assert!(
        value["tailnet"]["reason"]
            .as_str()
            .unwrap()
            .contains("Tailscale"),
        "{value}"
    );
    let pair = cmd(&["pair"]);
    assert_eq!(pair.status.code(), Some(1));
    assert!(
        stderr(&pair).contains("not listening on the tailnet"),
        "{}",
        stderr(&pair)
    );
    drop(host);

    // No tailscaled at all.
    let gone = StandIn {
        socket: place.runtime.join("none.sock"),
        peer: Arc::clone(&ts.peer),
        asked: Arc::clone(&ts.asked),
    };
    let host = start_tailnet(&place, &gone);
    let value = doctor_json(&place, &gone, home.path());
    assert_eq!(value["tailnet"]["host"], "not_listening");
    drop(host);

    // A switch turned on after the host started.
    let _ = cmd(&["setup", "--tailnet", "--remove"]);
    *ts.peer.lock().unwrap() = Peer::Same;
    let host = start_tailnet(&place, &ts);
    assert_eq!(cmd(&["setup", "--tailnet"]).status.code(), Some(0));
    assert_eq!(
        doctor_json(&place, &ts, home.path())["tailnet"]["host"],
        "started_before"
    );
    assert!(out(&cmd(&["setup", "--tailnet"])).contains("keeps what it started with"));
    drop(host);

    // A file from a newer Sidelit is left as it is, and nothing listens.
    let newer = br#"{"version": 2, "on": true, "port": 23456, "devices": []}"#;
    fs::write(tailnet_file(&place), newer).unwrap();
    fs::set_permissions(tailnet_file(&place), fs::Permissions::from_mode(0o600)).unwrap();
    let host = start_tailnet(&place, &ts);
    assert!(Conn::hello(&host).1.get("error").is_none());
    assert!(TcpStream::connect(("127.0.0.1", 23456)).is_err());
    assert_eq!(
        doctor_json(&place, &ts, home.path())["tailnet"]["state"],
        "newer"
    );
    for args in [
        &["setup", "--tailnet"][..],
        &["setup", "--tailnet", "--remove"],
        &["unpair", "x"],
    ] {
        let output = cmd(args);
        assert_eq!(output.status.code(), Some(1), "{args:?}");
        assert!(
            stderr(&output).contains("newer Sidelit"),
            "{}",
            stderr(&output)
        );
    }
    assert_eq!(fs::read(tailnet_file(&place)).unwrap(), newer);
}

#[test]
fn tailnet_connections_are_few_and_a_silent_one_is_closed() {
    let place = place();
    let ts = stand_in(&place);
    let home = tempfile::tempdir().unwrap();
    assert_eq!(
        tailnet_cmd(&place, &ts, home.path(), &["setup", "--tailnet"])
            .status
            .code(),
        Some(0)
    );
    let port = tailnet_port(&place);
    let _host = start_tailnet(&place, &ts);
    let mut held: Vec<Conn> = (0..8).map(|_| Conn::tailnet(port)).collect();
    // The ninth gets nothing at all, not even a refusal.
    let mut ninth = Conn::tailnet(port);
    ninth.send(&json!({"v": 1, "id": "1", "op": "ping"}));
    assert!(ninth.closed());
    // One that says nothing is closed at the handshake wait, 5 seconds.
    let started = Instant::now();
    assert!(held[0].closed());
    assert!(
        started.elapsed() < Duration::from_secs(9),
        "{:?}",
        started.elapsed()
    );
}

#[test]
fn tailnet_commands_take_their_own_arguments() {
    let place = place();
    let ts = stand_in(&place);
    let home = tempfile::tempdir().unwrap();
    for args in [
        &["setup", "--tailnet", "--claude-hook"][..],
        &["setup", "--tailnet", "--claude-requests"],
        &["setup", "--tailnet", "extra"],
    ] {
        let output = tailnet_cmd(&place, &ts, home.path(), args);
        assert_eq!(output.status.code(), Some(2), "{args:?}");
    }
    assert!(!tailnet_file(&place).exists());
    for args in [&["pair", "x"][..], &["devices", "x"], &["unpair"]] {
        assert_eq!(
            tailnet_cmd(&place, &ts, home.path(), args).status.code(),
            Some(2),
            "{args:?}"
        );
    }
    // The host's own address stays loopback, whatever the switch says.
    let wild = Command::new(BIN)
        .args(["serve", "--listen", "0.0.0.0:0", "--root"])
        .arg(&place.root)
        .output()
        .unwrap();
    assert_eq!(wild.status.code(), Some(2));
}

#[test]
fn a_device_paired_again_or_removed_behind_the_hosts_back_is_ended() {
    let place = place();
    let ts = stand_in(&place);
    let home = tempfile::tempdir().unwrap();
    assert_eq!(
        tailnet_cmd(&place, &ts, home.path(), &["setup", "--tailnet"])
            .status
            .code(),
        Some(0)
    );
    let port = tailnet_port(&place);
    let _host = start_tailnet(&place, &ts);
    let old = pair_device(&place, &ts, home.path(), port, "Phone");
    let mut held = Conn::tailnet(port);
    assert!(held.call(json!({"op": "hello", "token": old}))["version"].is_string());

    // Paired again under the same label: the first one's connection ends, and its token opens nothing.
    let new = pair_device(&place, &ts, home.path(), port, "Phone");
    assert_ne!(new, old);
    assert!(held.closed());
    let mut stale = Conn::tailnet(port);
    assert_eq!(stale.code(json!({"op": "hello", "token": old})), "denied");
    let mut live = Conn::tailnet(port);
    assert!(live.call(json!({"op": "hello", "token": new}))["version"].is_string());

    // The file changed by something other than this host's own commands, as when a newer host took its socket and
    // `unpair` could no longer reach this one: the host notices for itself.
    let file = tailnet_file(&place);
    let mut state: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    state["devices"] = json!([]);
    fs::write(&file, state.to_string()).unwrap();
    assert!(live.closed(), "the host ends it without being told");
    let mut after = Conn::tailnet(port);
    assert_eq!(after.code(json!({"op": "hello", "token": new})), "denied");
}

#[test]
fn targeted_requests_are_scoped_to_one_live_connection() {
    let place = place();
    fs::write(place.root.join("a.pdf"), b"%PDF-1.7").unwrap();
    let host = start_and(&place);
    let mut first = Conn::new(&host);
    first.call(json!({"op":"hello","token":host.token,"clientLabel":"desk"}));
    let mut latest = Conn::new(&host);
    latest.call(json!({"op":"hello","token":host.token,"clientLabel":"bad\nlabel","capabilities":["pdfFiles"]}));
    let list = || {
        let response = run(&place, &["--clients"]);
        assert!(response.status.success());
        assert!(!String::from_utf8_lossy(&response.stdout).contains(&host.token));
        let clients: Value = serde_json::from_slice(&response.stdout).unwrap();
        clients["clients"].as_array().unwrap().clone()
    };
    let ids = list();
    assert_eq!(ids.len(), 2);
    assert_eq!(ids[0]["label"], "desk");
    assert_eq!(ids[1]["label"], "client");
    assert_eq!(ids[0]["pdfFiles"], false);
    let target = ids[0]["id"].as_str().unwrap();
    assert_ne!(ids[1]["id"], target);
    let args = ["--to", target, "--", "a.md"];
    for accepted in [true, false] {
        let child = spawn(&place, &args);
        let request = first.event(Duration::from_secs(3)).unwrap();
        assert_eq!(request["op"], "openRequest");
        first.send(&json!({"v":1,"id":request["id"],"queued":accepted}));
        assert_eq!(child.wait_with_output().unwrap().status.success(), accepted);
    }
    assert!(!run(&place, &["--to", target, "--", "a.pdf"])
        .status
        .success());
    assert!(!run(&place, &["--to", "desk", "--", "a.md"])
        .status
        .success());
    let child = spawn(&place, &args);
    let late = first.event(Duration::from_secs(3)).unwrap();
    let expired = child.wait_with_output().unwrap();
    assert_eq!(expired.status.code(), Some(1));
    assert!(stderr(&expired).contains("may have received"));
    first.send(&json!({"v":1,"id":late["id"],"queued":true}));
    drop(first);
    let mut replacement = Conn::new(&host);
    replacement.call(json!({"op":"hello","token":host.token,"clientLabel":"desk"}));
    assert!(!run(&place, &args).status.success());
    assert!(waiting(&mut latest).is_empty());
    assert!(waiting(&mut replacement).is_empty());
    assert!(latest.event(Duration::from_millis(100)).is_none());
    assert!(replacement.event(Duration::from_millis(100)).is_none());
    assert!(list().iter().all(|app| app["id"] != target));
}

#[test]
fn embedded_reader_fetches_a_private_snapshot_without_taking_handoffs() {
    let p = place();
    let host = start_and(&p);
    let (mut app, _) = Conn::hello(&host);
    let read = |path: &Path| {
        Command::new(BIN)
            .args(["snapshot", "--"])
            .arg(path)
            .env("XDG_RUNTIME_DIR", &p.runtime)
            .output()
            .unwrap()
    };
    let md = p.root.join("a.md");
    let pdf = p.root.join("paper.pdf");
    let mut data = b"%PDF-1.7\n".to_vec();
    data.resize(2 * 1024 * 1024 + 13, 0x80);
    fs::write(&pdf, &data).unwrap();
    assert_eq!(read(&md).stdout, b"# A\n");
    assert!(read(&pdf).stdout == data);
    let alias = p.root.join("alias.md");
    symlink(&md, &alias).unwrap();
    let large = p.root.join("large.md");
    fs::File::create(&large)
        .unwrap()
        .set_len(4 * 1024 * 1024 + 1)
        .unwrap();
    fs::write(p.root.join("bad.md"), b"a\0b").unwrap();
    fs::write(p.root.join("bad.pdf"), b"markdown").unwrap();
    for path in [
        alias,
        large,
        p.root.join("bad.md"),
        p.root.join("bad.pdf"),
        p.outside.join("secret.md"),
        p.root.join("./../root/a.md"),
    ] {
        let result = read(&path);
        assert!(!result.status.success() && result.stdout.is_empty());
        assert!(!stderr(&result).contains(path.to_str().unwrap()));
    }
    let command = spawn(&p, &["--", "a.md"]);
    let message = app.event(Duration::from_secs(3)).unwrap();
    assert_eq!(message["op"], "openRequest");
    app.send(&json!({"v":1,"id":message["id"],"queued":true}));
    assert!(command.wait_with_output().unwrap().status.success());
}

#[test]
#[cfg(target_os = "linux")]
fn completed_command_bursts_release_watchdogs_and_descriptors() {
    let p = place();
    let host = start_and(&p);
    let pid = host.child.id();
    let count = |kind| fs::read_dir(format!("/proc/{pid}/{kind}")).unwrap().count();
    let baseline = (count("task"), count("fd"));
    for _ in 0..100 {
        assert_eq!(status_at(&p.runtime).unwrap()["pid"], pid);
    }
    // Allow scheduling jitter, but don't wait for the five-second timeout.
    let deadline = Instant::now() + Duration::from_secs(2);
    loop {
        let current = (count("task"), count("fd"));
        if current.0 <= baseline.0 + 2 && current.1 <= baseline.1 + 2 {
            break;
        }
        assert!(Instant::now() < deadline, "{baseline:?} -> {current:?}");
        std::thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn interrupted_snapshot_never_publishes_a_prefix_or_reconnects() {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use std::os::unix::net::UnixListener;
    let p = place();
    let dir = p.runtime.join("sidelit");
    fs::create_dir_all(&dir).unwrap();
    fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).unwrap();
    let socket = UnixListener::bind(dir.join("host.sock")).unwrap();
    socket.set_nonblocking(true).unwrap();
    let path = p.root.join("sample.pdf");
    let mut bytes = vec![0; 1024 * 1024];
    bytes[..5].copy_from_slice(b"%PDF-");
    let size = bytes.len() + 1;
    let revision = "0".repeat(64);
    let first = json!({"v":1,"path":path,"revision":revision,"size":size,"offset":0,"data":STANDARD.encode(&bytes)});
    let end = json!({"v":1,"path":path,"revision":revision,"size":size,"offset":bytes.len(),"data":"AQ=="});
    for failure in [
        "disconnect",
        "truncated",
        "revision",
        "version",
        "path",
        "complete",
    ] {
        let child = Command::new(BIN)
            .args(["snapshot", "--"])
            .arg(&path)
            .env("XDG_RUNTIME_DIR", &p.runtime)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        let mut peer = loop {
            match socket.accept() {
                Ok((peer, _)) => break peer,
                Err(e)
                    if e.kind() == std::io::ErrorKind::WouldBlock && Instant::now() < deadline =>
                {
                    std::thread::sleep(Duration::from_millis(5))
                }
                Err(e) => panic!("snapshot connection failed: {e}"),
            }
        };
        peer.set_nonblocking(false).unwrap();
        peer.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        peer.set_write_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let mut request = String::new();
        BufReader::new(&peer).read_line(&mut request).unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&request).unwrap()["op"],
            "snapshot"
        );
        writeln!(peer, "{first}").unwrap();
        let mut last = end.clone();
        match failure {
            "truncated" => peer.write_all(b"{\"v\":").unwrap(),
            "disconnect" => (),
            _ => {
                match failure {
                    "revision" => last["revision"] = json!("1".repeat(64)),
                    "version" => last["v"] = json!(2),
                    "path" => last["path"] = json!("/other.pdf"),
                    _ => (),
                }
                writeln!(peer, "{last}").unwrap();
            }
        }
        drop(peer);
        let out = child.wait_with_output().unwrap();
        assert_eq!(
            socket.accept().unwrap_err().kind(),
            std::io::ErrorKind::WouldBlock
        );
        assert_eq!(out.status.success(), failure == "complete");
        if failure == "complete" {
            assert!(out.stdout.starts_with(&bytes));
            assert_eq!(&out.stdout[bytes.len()..], &[1]);
        } else {
            assert!(out.stdout.is_empty());
            assert!(!String::from_utf8_lossy(&out.stderr).contains("sample.pdf"));
        }
    }
}

#[test]
fn sdk_reads_out_of_order_ranges_and_invalidates_identical_replacements() {
    use sidelit_client::pdf::{Ranges, TransferError, PDF_CHUNK};
    let p = place();
    let file = p.root.join("report.pdf");
    let mut bytes = vec![0; PDF_CHUNK * 3 + 13];
    bytes[..5].copy_from_slice(b"%PDF-");
    for (i, part) in bytes.chunks_mut(PDF_CHUNK).enumerate() {
        part[8] = i as u8;
    }
    fs::write(&file, &bytes).unwrap();
    let path = canonical(&file);
    let host = start_and(&p);
    let mut app = Conn::new(&host);
    let hello = app
        .call(json!({"op":"hello","token":host.token,"client":"test","capabilities":["pdfFiles"]}));
    assert!(hello["capabilities"]
        .as_array()
        .unwrap()
        .contains(&json!("pdfFiles")));
    let (mut ranges, first) = Ranges::open(
        &path,
        |offset| {
            let Value::Object(reply) =
                app.call(json!({"op":"pdfChunk","path":path,"offset":offset}))
            else {
                return Err(());
            };
            Ok(reply)
        },
        || Ok(()),
    )
    .unwrap();
    assert_eq!(ranges.size(), bytes.len());
    assert_eq!(ranges.revision().len(), 64);
    assert!(first == bytes[..PDF_CHUNK]);
    for range in [
        PDF_CHUNK * 3..bytes.len(),
        PDF_CHUNK..PDF_CHUNK * 3,
        0..PDF_CHUNK,
    ] {
        assert!(ranges.read(range.clone()).unwrap() == bytes[range]);
    }
    let replacement = p.root.join("new.pdf");
    fs::write(&replacement, &bytes).unwrap();
    fs::rename(replacement, file).unwrap();
    assert_eq!(
        ranges.read(PDF_CHUNK..bytes.len()),
        Err(TransferError::Changed)
    );
    assert_eq!(ranges.read(0..PDF_CHUNK), Err(TransferError::Invalid));
}

fn pair_inbox(place: &Place, ts: &StandIn, home: &Path, port: u16, label: &str) -> String {
    let (code, _) = pairing_code(place, ts, home);
    let mut conn = Conn::tailnet(port);
    let reply = conn.call(json!({"op":"inboxPair","code":code,"label":label}));
    assert_eq!(reply["label"], label);
    // Even a tokenless follow-on hello after pairing is restricted.
    assert_eq!(conn.code(json!({"op":"hello"})), "denied");
    reply["token"].as_str().unwrap().to_owned()
}

fn inbox_connection(port: u16, token: &str) -> Conn {
    let mut conn = Conn::tailnet(port);
    let hello = conn.call(json!({"op":"inboxHello", "token":token}));
    assert_eq!(hello["capabilities"], json!(["inbox"]));
    assert_eq!(hello["protocols"], json!([1]));
    assert_eq!(hello["machine"], hostname());
    assert!(hello.get("root").is_none());
    conn
}

#[test]
fn inbox_survives_restart_and_disconnect_without_ever_becoming_a_live_target() {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let place = place();
    let ts = stand_in(&place);
    let home = tempfile::tempdir().unwrap();
    let cmd = |args: &[&str]| tailnet_cmd(&place, &ts, home.path(), args);
    assert!(cmd(&["setup", "--tailnet"]).status.success());
    let port = tailnet_port(&place);
    let host = start_tailnet(&place, &ts);
    let pair = |name: &str| pair_inbox(&place, &ts, home.path(), port, name);
    let phone = pair("iphone");
    let tablet = pair("ipad");
    let send = |args: &[&str]| -> Value {
        let output = run(&place, args);
        assert!(output.status.success(), "{}", stderr(&output));
        assert!(output.stderr.is_empty());
        serde_json::from_slice(&output.stdout).unwrap()
    };
    let source = place.root.join("a.md");
    let contents = "# A\r\n\r\nCafé 🌱\n".repeat(100_000);
    fs::write(&source, &contents).unwrap();
    let args = [
        "send",
        "--to",
        "iphone",
        "--title",
        "Field notes",
        "--note",
        "Here",
        "--find",
        "Café",
        "--key",
        "report-1",
        "--json",
        "--",
        "a.md",
    ];
    let first = send(&args);
    let id = first["delivery"].as_str().unwrap();
    assert_eq!(id.len(), 64);
    let revision = sha(contents.as_bytes());
    assert_eq!(
        first,
        json!({"schemaVersion":1,"delivery":id,"revision":revision,"state":"queued"})
    );
    assert_eq!(send(&args), first);
    let status = || send(&["send", "--status", id, "--json"])["state"].clone();
    let dir = tailnet_file(&place)
        .parent()
        .unwrap()
        .join(".sidelit-inbox");
    let body = dir.join(id);
    assert_eq!(
        fs::metadata(&dir).unwrap().permissions().mode() & 0o777,
        0o700
    );
    for private in [&body, &dir.join("index")] {
        assert_eq!(
            fs::metadata(private).unwrap().permissions().mode() & 0o777,
            0o600
        );
        assert!(
            fs::read_to_string(private).is_err(),
            "not plaintext for older hosts"
        );
    }
    fs::write(&source, "# B").unwrap();
    let conflict = run(&place, &args);
    assert_eq!(conflict.status.code(), Some(1));
    assert!(stderr(&conflict).contains("another payload"));
    let update = ["send", "--to", "iphone", "--json", "--", "a.md"];
    let second = send(&update);
    assert_ne!(first["delivery"], second["delivery"]);
    assert_eq!(send(&update), second);
    fs::remove_file(source).unwrap();
    drop(host);
    let host = start_tailnet(&place, &ts);
    let mut other = inbox_connection(port, &tablet);
    let mut app = Conn::hello_text(&host);
    let mut client = inbox_connection(port, &phone);
    assert_eq!(app.code(json!({"op":"inbox"})), "unknown_op");
    assert_eq!(client.code(json!({"op":"waiting"})), "unknown_op");
    assert_eq!(
        client.code(json!({"op":"read","path":place.root.join("a.md")})),
        "unknown_op"
    );
    assert_eq!(send(&["--clients"])["clients"].as_array().unwrap().len(), 1);
    assert!(app.call(json!({"op":"waiting"}))["entries"]
        .as_array()
        .unwrap()
        .is_empty());
    let list = json!({"op":"inbox"});
    let read = json!({"op":"inboxRead","delivery":id});
    let ack =
        |state: &str| json!({"op":"inboxAck","delivery":id,"state":state,"revision":revision});
    assert_eq!(other.call(list.clone())["items"], json!([]));
    assert_eq!(other.code(read.clone()), "not_found");
    assert_eq!(other.code(ack("transferred")), "not_found");
    let items = client.call(list.clone())["items"].clone();
    assert_eq!(items.as_array().unwrap().len(), 2);
    let doc = &items[0]["document"];
    assert_eq!(doc.as_str().unwrap().len(), 64);
    assert_eq!(*doc, items[1]["document"]);
    assert_eq!(
        items[0],
        json!({"delivery":id,"revision":revision,"document":doc,"title":"Field notes",
        "note":"Here","find":"Café","at":items[0]["at"],"bytes":contents.len()})
    );
    assert_eq!(items[1]["revision"], sha(b"# B"));
    // Interrupt a large response, then retry on a new connection.
    client.send(&json!({"v":1,"id":42,"op":"inboxRead","delivery":id}));
    let mut start = [0; 1024];
    client.reader.read_exact(&mut start).unwrap();
    drop(client);
    assert_eq!(status(), "queued");
    let mut client = inbox_connection(port, &phone);
    let received = client.call(read.clone());
    assert_eq!(received["revision"], revision);
    assert_eq!(
        STANDARD.decode(received["data"].as_str().unwrap()).unwrap(),
        contents.as_bytes()
    );
    assert_eq!(client.code(ack("opened")), "bad_request");
    let mut wrong = ack("transferred");
    wrong["revision"] = second["revision"].clone();
    assert_eq!(client.code(wrong), "conflict");
    assert_eq!(client.call(ack("transferred"))["state"], "transferred");
    drop(client);
    assert_eq!(status(), "transferred");
    let mut client = inbox_connection(port, &phone);
    assert_eq!(client.call(list.clone())["items"], items);
    assert_eq!(client.call(ack("offline"))["state"], "offline");
    assert_eq!(status(), "offline");
    assert!(!body.exists());
    assert_eq!(client.code(read), "not_found");
    assert_eq!(client.call(ack("offline"))["state"], "offline");
    assert_eq!(client.call(list.clone())["items"], json!([items[1]]));
    assert_eq!(client.call(ack("opened"))["state"], "opened");
    assert_eq!(client.call(ack("transferred"))["state"], "opened");
    assert_eq!(status(), "opened");
    let replacement = pair("iphone");
    assert!(client.closed());
    let mut replacement = inbox_connection(port, &replacement);
    assert_eq!(replacement.call(list)["items"], json!([]));
    assert_eq!(replacement.code(ack("opened")), "not_found");
    let second_id = second["delivery"].as_str().unwrap();
    assert_eq!(
        send(&["send", "--status", second_id, "--json"])["state"],
        "revoked"
    );
    assert!(!dir.join(second_id).exists());
    assert!(cmd(&["unpair", "iphone"]).status.success());
    assert!(replacement.closed());
}

#[test]
fn inbox_refuses_invalid_sends_corruption_and_newer_state() {
    let place = place();
    let ts = stand_in(&place);
    let home = tempfile::tempdir().unwrap();
    assert!(
        tailnet_cmd(&place, &ts, home.path(), &["setup", "--tailnet"])
            .status
            .success()
    );
    let port = tailnet_port(&place);
    let host = start_tailnet(&place, &ts);
    let phone = pair_inbox(&place, &ts, home.path(), port, "iphone");
    let mut client = inbox_connection(port, &phone);
    let mut loopback = Conn::new(&host);
    loopback.send(&json!({"v":1,"id":1,"op":"inboxHello","token":host.token}));
    assert!(loopback.closed());
    let mut invalid = Conn::tailnet(port);
    assert_eq!(
        invalid.code(json!({"op":"inboxHello","token":host.token})),
        "denied"
    );
    symlink(
        place.outside.join("secret.md"),
        place.root.join("escape.md"),
    )
    .unwrap();
    fs::write(place.root.join("bad.md"), [0xff]).unwrap();
    fs::write(place.root.join("html.js"), "text").unwrap();
    fs::write(place.root.join("big.md"), "🌱".repeat(2_097_153)).unwrap();
    for args in [
        &["send", "--to", "phone", "--", "a.md"][..],
        &["send", "--to", "iphone", "--", "escape.md"],
        &["send", "--to", "iphone", "--", "bad.md"],
        &["send", "--to", "iphone", "--", "html.js"],
        &["send", "--to", "iphone", "--", "big.md"],
        &[
            "send",
            "--to",
            "iphone",
            "--note",
            &"note".repeat(1024),
            "--",
            "a.md",
        ],
        &["send", "--to", "iphone", "--to", "ipad", "--", "a.md"],
    ] {
        let output = run(&place, args);
        assert!(!output.status.success());
        assert!(!stderr(&output).contains("escape.md"));
        assert!(!stderr(&output).contains("secret.md"));
        assert!(output.stdout.is_empty());
    }
    assert_eq!(client.call(json!({"op":"inbox"}))["items"], json!([]));
    let args = ["send", "--to", "iphone", "--json", "--", "a.md"];
    let receipt: Value = serde_json::from_slice(&run(&place, &args).stdout).unwrap();
    let id = receipt["delivery"].as_str().unwrap();
    let dir = tailnet_file(&place)
        .parent()
        .unwrap()
        .join(".sidelit-inbox");
    let mut bytes = fs::read(dir.join(id)).unwrap();
    *bytes.last_mut().unwrap() ^= 1;
    fs::write(dir.join(id), bytes).unwrap();
    assert_eq!(
        client.code(json!({"op":"inboxRead","delivery":id})),
        "unavailable"
    );
    let index = dir.join("index");
    let mut newer = fs::read(&index).unwrap();
    let pos = newer
        .windows(11)
        .position(|s| s == br#""version":1"#)
        .unwrap();
    newer[pos + 10] = b'2';
    fs::write(&index, &newer).unwrap();
    assert_eq!(client.code(json!({"op":"inbox"})), "unsupported_version");
    assert_eq!(run(&place, &args).status.code(), Some(1));
    assert_eq!(fs::read(index).unwrap(), newer);
    assert!(dir.join(id).exists());
}

#[test]
fn tagged_server_pins_its_owner_and_isolates_inbox_tokens() {
    let place = place();
    let ts = stand_in(&place);
    let home = tempfile::tempdir().unwrap();
    let cmd = |args: &[&str]| tailnet_cmd(&place, &ts, home.path(), args);
    let state =
        || serde_json::from_slice::<Value>(&fs::read(tailnet_file(&place)).unwrap()).unwrap();
    *ts.peer.lock().unwrap() = Peer::TaggedServer;
    assert!(!cmd(&["setup", "--tailnet", "--owner-id=99"])
        .status
        .success());
    assert!(cmd(&["setup", "--tailnet", "--owner-id=7"])
        .status
        .success());
    assert_eq!(state()["ownerID"], 7);
    assert!(!cmd(&["setup", "--tailnet", "--owner-id=8"])
        .status
        .success());
    let port = tailnet_port(&place);
    let _host = start_tailnet(&place, &ts);
    *ts.peer.lock().unwrap() = Peer::TaggedServerOtherUser;
    let (code, _) = pairing_code(&place, &ts, home.path());
    let mut wrong = Conn::tailnet(port);
    wrong.send(&json!({"v":1,"id":1,"op":"inboxPair","code":code,"label":"iphone"}));
    assert!(wrong.closed());
    assert_eq!(state()["devices"], json!([]));
    *ts.peer.lock().unwrap() = Peer::TaggedServer;
    let token = pair_inbox(&place, &ts, home.path(), port, "iphone");
    let device = &state()["devices"][0];
    assert_eq!(device["inboxOnly"], true);
    assert_ne!(device["sha256"], sha(token.as_bytes()));
    let mut client = inbox_connection(port, &token);
    let mut desktop = Conn::tailnet(port);
    assert_eq!(desktop.code(json!({"op":"hello","token":token})), "denied");
    let full = pair_device(&place, &ts, home.path(), port, "desktop");
    assert_eq!(
        Conn::tailnet(port).code(json!({"op":"inboxHello","token":full})),
        "denied"
    );
    assert!(!run(&place, &["send", "--to", "desktop", "--", "a.md"])
        .status
        .success());
    assert!(cmd(&["setup", "--tailnet", "--remove"]).status.success());
    assert!(client.closed());
    assert!(state().get("ownerID").is_none());
    assert_eq!(state()["devices"], json!([]));
}

#[test]
fn inbox_send_never_falls_back_when_the_running_host_is_too_old() {
    let p = place();
    let dir = p.runtime.join("sidelit");
    fs::create_dir_all(&dir).unwrap();
    fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).unwrap();
    let socket = UnixListener::bind(dir.join("host.sock")).unwrap();
    fs::write(p.root.join("send"), "unrelated").unwrap();
    assert_eq!(run(&p, &["send"]).status.code(), Some(2));
    let mut child = spawn(&p, &["send", "--to", "iphone", "--", "a.md"]);
    socket.set_nonblocking(true).unwrap();
    let deadline = Instant::now() + Duration::from_secs(5);
    let (mut peer, _) = loop {
        match socket.accept() {
            Ok(pair) => break pair,
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock && Instant::now() < deadline => {
                assert!(child.try_wait().unwrap().is_none());
                std::thread::sleep(Duration::from_millis(5));
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                panic!("send connection failed: {e}");
            }
        }
    };
    peer.set_nonblocking(false).unwrap();
    peer.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
    let mut request = String::new();
    BufReader::new(&peer).read_line(&mut request).unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(&request).unwrap()["op"],
        "inboxSend"
    );
    writeln!(peer, "{}", json!({"v":1,"error":{"code":"bad_request"}})).unwrap();
    drop(peer);
    let output = child.wait_with_output().unwrap();
    assert_eq!(output.status.code(), Some(1));
    assert!(output.stdout.is_empty());
    assert_eq!(
        socket.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
}

#[test]
fn inbox_bounds_pending_copies_and_admits_duplicate_retries_when_full() {
    let p = place();
    let ts = stand_in(&p);
    let home = tempfile::tempdir().unwrap();
    assert!(tailnet_cmd(&p, &ts, home.path(), &["setup", "--tailnet"])
        .status
        .success());
    let port = tailnet_port(&p);
    let _host = start_tailnet(&p, &ts);
    let phone = pair_inbox(&p, &ts, home.path(), port, "iphone");
    let send = |n: usize| {
        run(
            &p,
            &[
                "send",
                "--to",
                "iphone",
                "--key",
                &n.to_string(),
                "--json",
                "--",
                "a.md",
            ],
        )
    };
    let first = send(0);
    assert!(first.status.success());
    for n in 1..128 {
        assert!(send(n).status.success());
    }
    assert_eq!(send(128).status.code(), Some(1));
    assert_eq!(send(0).stdout, first.stdout);
    let mut client = inbox_connection(port, &phone);
    let items = client.call(json!({"op":"inbox"}))["items"].clone();
    assert_eq!(items.as_array().unwrap().len(), 128);
    let id = &items[0]["delivery"];
    for state in ["transferred", "offline"] {
        assert_eq!(
            client.call(
                json!({"op":"inboxAck","delivery":id,"revision":items[0]["revision"],"state":state})
            )["state"],
            state
        );
    }
    assert_eq!(
        serde_json::from_slice::<Value>(&send(0).stdout).unwrap()["state"],
        "offline"
    );
    assert!(send(128).status.success());
    assert_eq!(send(129).status.code(), Some(1));
}
