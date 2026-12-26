//! Test support: a real Sidelit host built from host/, a way to reach it without Rex, and a
//! window that records what it is told.
use super::{
    link::{Endpoint, Failure, Reach, State, Status},
    MachineWaiting, Sink,
};
use crate::cli;
use serde_json::Value;
use std::{
    fs,
    io::{BufRead, BufReader},
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex, OnceLock,
    },
    thread,
    time::{Duration, Instant},
};

/// Builds the host once per test run, into its own target folder. `SIDELIT_COMPAT_HOST_BIN` names another host to
/// run these tests against instead, such as the previous release's (`scripts/compat.py`).
pub fn host_bin() -> PathBuf {
    static BIN: OnceLock<PathBuf> = OnceLock::new();
    BIN.get_or_init(|| {
        if let Some(other) = std::env::var_os("SIDELIT_COMPAT_HOST_BIN") {
            // Says the other host was asked for, so a run that never reached a real host is not taken for a pass.
            if let Some(mark) = std::env::var_os("SIDELIT_COMPAT_HOST_USED") {
                fs::write(mark, b"used").unwrap();
            }
            return PathBuf::from(other);
        }
        let host = Path::new(env!("CARGO_MANIFEST_DIR")).join("../host");
        let cargo = std::env::var_os("CARGO").unwrap_or_else(|| "cargo".into());
        let status = Command::new(cargo)
            .args(["build", "--locked", "--manifest-path"])
            .arg(host.join("Cargo.toml"))
            .arg("--target-dir")
            .arg(host.join("target"))
            .env_remove("CARGO_TARGET_DIR")
            .stdout(Stdio::null())
            .status()
            .expect("run cargo");
        assert!(status.success(), "the Sidelit host must build");
        host.join("target/debug/sidelit-host")
    })
    .clone()
}

pub struct Place {
    _dir: tempfile::TempDir,
    pub root: PathBuf,
    pub outside: PathBuf,
    pub runtime: PathBuf,
    /// The host binary under the name agents run.
    pub opener: PathBuf,
}

impl Place {
    /// The host's state folder for this place, so no test writes to the real one.
    pub fn state(&self) -> PathBuf {
        self.runtime.with_file_name("state")
    }

    /// The private registry this place's host reads in place of `/tmp/sidelit-pi-UID` (a debug build of the host
    /// only), so stand-in sessions never join the person's own.
    pub fn registry(&self) -> PathBuf {
        self.runtime.join("pi")
    }

    /// The private folder this place's host reads in place of `/tmp/sidelit-claude-UID` (a debug build of the host
    /// only), so no test joins the person's own Claude Code sessions. In `/tmp` under a short name of the place's
    /// own, and removed with the place: a socket's whole path must fit in 103 bytes, and a Mac's own temporary
    /// folder leaves little of that.
    pub fn claude(&self) -> PathBuf {
        let own = self
            .runtime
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

    /// Runs the machine's `sidelit` command, as an agent there would.
    pub fn hand_over(&self, args: &[&str]) -> std::process::Output {
        Command::new(&self.opener)
            .args(args)
            .current_dir(&self.root)
            .env("XDG_RUNTIME_DIR", &self.runtime)
            .env("XDG_STATE_HOME", self.state())
            .output()
            .unwrap()
    }
}

impl Drop for Place {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(self.claude());
    }
}

pub fn place() -> Place {
    let dir = tempfile::tempdir().unwrap();
    let base = fs::canonicalize(dir.path()).unwrap();
    let (root, outside, runtime, bin) = (
        base.join("root"),
        base.join("outside"),
        base.join("run"),
        base.join("bin"),
    );
    for d in [&root, &outside, &runtime, &bin] {
        fs::create_dir(d).unwrap();
    }
    fs::set_permissions(&runtime, fs::Permissions::from_mode(0o700)).unwrap();
    std::os::unix::fs::symlink(host_bin(), bin.join("sidelit")).unwrap();
    fs::write(root.join("a.md"), "# A\n").unwrap();
    Place {
        _dir: dir,
        root,
        outside,
        runtime,
        opener: bin.join("sidelit"),
    }
}

pub struct Host {
    child: Child,
    pub port: u16,
    pub token: String,
}

impl Host {
    pub fn start(place: &Place) -> Host {
        let mut child = Command::new(host_bin())
            .args(["serve", "--root"])
            .arg(&place.root)
            .args(["--listen", "127.0.0.1:0"])
            .env("SIDELIT_TEST_PI_REGISTRY", place.registry())
            .env("SIDELIT_TEST_CLAUDE_FOLDER", place.claude())
            // Requests to Claude Code are off there: this home has no settings file.
            .env("HOME", &place.runtime)
            .env_remove("CLAUDE_CONFIG_DIR")
            .env("XDG_RUNTIME_DIR", &place.runtime)
            .env("XDG_STATE_HOME", place.state())
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let mut line = String::new();
        BufReader::new(child.stdout.take().unwrap())
            .read_line(&mut line)
            .unwrap();
        let started: Value = serde_json::from_str(&line).unwrap();
        Host {
            child,
            port: started["port"].as_u64().unwrap() as u16,
            token: started["token"].as_str().unwrap().to_string(),
        }
    }

    pub fn stop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Drop for Host {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Reaches a host at a known port, as the forward would.
#[derive(Default)]
pub struct Direct(pub Mutex<Option<(u16, String)>>);

impl Direct {
    pub fn to(host: &Host) -> Direct {
        Direct(Mutex::new(Some((host.port, host.token.clone()))))
    }
    pub fn set(&self, port: u16, token: &str) {
        *self.0.lock().unwrap() = Some((port, token.to_string()));
    }
}

impl Reach for Direct {
    fn reach(&self, _: &str, _: Option<Endpoint>) -> Result<Endpoint, Failure> {
        let (port, token) = self
            .0
            .lock()
            .unwrap()
            .clone()
            .ok_or_else(|| Failure::Retry("No host.".into()))?;
        Ok(Endpoint {
            local: super::link::Local::Port(port),
            remote: port,
            token,
            forward: None,
        })
    }
}

/// The window, as far as these tests need one.
pub struct Window {
    pub reviews: crate::verdicts::Verdicts,
    pub statuses: Mutex<Vec<Status>>,
    pub changed: Mutex<Vec<String>>,
    pub queued: Mutex<Vec<cli::Request>>,
    pub waiting: Mutex<Vec<MachineWaiting>>,
    /// Each machine an arrival was announced for, and whether the window was focused before it was queued.
    pub arrived: Mutex<Vec<(String, bool)>>,
    /// Whether a notification could announce an arrival, so the window may stay behind.
    pub notifies: AtomicBool,
    /// Each queued request's `forward`.
    pub forward: Mutex<Vec<bool>>,
    pub focused: AtomicBool,
    pub accept: AtomicBool,
}

impl Default for Window {
    fn default() -> Self {
        Window {
            reviews: Default::default(),
            statuses: Mutex::default(),
            changed: Mutex::default(),
            queued: Mutex::default(),
            waiting: Mutex::default(),
            arrived: Mutex::default(),
            notifies: AtomicBool::new(false),
            forward: Mutex::default(),
            focused: AtomicBool::new(false),
            accept: AtomicBool::new(true),
        }
    }
}

impl Sink for Window {
    fn verdicts(&self) -> Option<&crate::verdicts::Verdicts> {
        Some(&self.reviews)
    }
    fn status(&self, status: &Status) {
        self.statuses.lock().unwrap().push(status.clone());
    }
    fn changed(&self, id: &str) {
        self.changed.lock().unwrap().push(id.to_string());
    }
    fn queue(&self, request: cli::Request, forward: bool) -> bool {
        if !self.accept.load(Ordering::SeqCst) {
            return false;
        }
        self.queued.lock().unwrap().push(request);
        self.forward.lock().unwrap().push(forward);
        true
    }
    fn waiting(&self, list: &MachineWaiting) {
        self.waiting.lock().unwrap().push(list.clone());
    }
    fn focused(&self) -> bool {
        self.focused.load(Ordering::SeqCst)
    }
    fn holds(&self, was_focused: bool) -> bool {
        crate::arrivals::held(crate::arrivals::Standing {
            enabled: Some(self.notifies.load(Ordering::SeqCst)),
            can_post: true,
            refused: false,
            shown: true,
            was_focused,
        })
    }
    fn arrived(&self, machine: &str, was_focused: bool, _held: bool) {
        self.arrived
            .lock()
            .unwrap()
            .push((machine.to_string(), was_focused));
    }
}

impl Window {
    pub fn last(&self, machine: &str) -> Option<State> {
        self.statuses
            .lock()
            .unwrap()
            .iter()
            .rev()
            .find(|s| s.machine == machine)
            .map(|s| s.state.clone())
    }

    /// Waits until the machine's latest state passes `test`.
    pub fn reaches(&self, machine: &str, wait: Duration, test: impl Fn(&State) -> bool) -> State {
        let start = Instant::now();
        loop {
            if let Some(state) = self.last(machine).filter(|s| test(s)) {
                return state;
            }
            assert!(
                start.elapsed() < wait,
                "{machine} stayed at {:?}",
                self.last(machine)
            );
            thread::sleep(Duration::from_millis(20));
        }
    }

    pub fn connected(&self, machine: &str) {
        self.reaches(machine, Duration::from_secs(20), |s| {
            matches!(s, State::Connected { .. })
        });
    }

    pub fn saw_change(&self, id: &str, wait: Duration) -> bool {
        let start = Instant::now();
        while start.elapsed() < wait {
            if self.changed.lock().unwrap().iter().any(|c| c == id) {
                return true;
            }
            thread::sleep(Duration::from_millis(20));
        }
        false
    }
}

/// A stand-in for the rex command, at a path the test gives `Rex::at`, the way the app is given
/// the path it found. It answers from files in its own folder and logs every call.
pub const STAND_IN: &str = r#"#!/bin/sh
dir=$(dirname "$0")
server=
while :; do
  case "$1" in
    --server=*) server=${1#--server=}; shift ;;
    --autostart=*|--color=*|--timeout=*|-v) shift ;;
    *) break ;;
  esac
done
printf '%s|%s\n' "$server" "$*" >> "$dir/calls"
reply() { if [ -f "$dir/$1" ]; then cat "$dir/$1"; else printf '%s\n' "$2"; fi; }
case "$1 $2" in
  "hosts --json") reply hosts.json '{"hosts":[]}' ;;
  "whoami --json") if [ -n "$server" ]; then reply remote.json '{"instance_id":"there"}'; else echo '{"instance_id":"here"}'; fi ;;
  "ls --json") reply ls.json '{"sessions":[]}' ;;
  "new sidelit-link") echo '{"session_id":"session:made-1","initial_windows":[]}' ;;
  "run -s")
    case "$*" in
      *"--label sidelit-host-query"*)
        echo '{"block_ids":["block:query-1"]}'
        code=$(cat "$dir/ask.code" 2>/dev/null || echo 0)
        exit "$code" ;;
      *"--label sidelit-host "*)
        echo 0 > "$dir/ask.code"
        echo '{"block_ids":["block:host-1"]}' ;;
    esac ;;
  "capture -s") reply capture.txt '' ;;
  "do -s")
    if [ -f "$dir/orphan" ]; then echo '"block:orphan"'; fi ;;
  "forward close") if [ -f "$dir/orphan" ]; then mv "$dir/orphan" "$dir/closed"; fi ;;
  "block close") ;;
  "block ls") reply blocks.json '{"blocks":[]}' ;;
  "block call") reply "process.$6.json" '{"child":null}' ;;
  "forward ls") reply forwards.json '{"forwards":[]}' ;;
  "forward new")
    trap 'echo stopped >> "$dir/stopped"; exit 0' TERM
    echo "time=x level=INFO msg=x forwarding listen=127.0.0.1:$(cat "$dir/forward.port") to=x" >&2
    while :; do sleep 0.05; done ;;
  "huge output") head -c 2000000 /dev/zero | tr '\0' 'x' ;;
  "slow output") sleep 30 ;;
  *) exit 9 ;;
esac
"#;

pub struct StandIn {
    pub dir: tempfile::TempDir,
}

impl StandIn {
    pub fn new() -> StandIn {
        let dir = tempfile::tempdir().unwrap();
        let rex = dir.path().join("rex");
        fs::write(&rex, STAND_IN).unwrap();
        fs::set_permissions(&rex, fs::Permissions::from_mode(0o755)).unwrap();
        StandIn { dir }
    }
    pub fn program(&self) -> PathBuf {
        self.dir.path().join("rex")
    }
    pub fn rex(&self) -> super::rex::Rex {
        super::rex::Rex::at(self.program())
    }
    pub fn set(&self, name: &str, text: &str) {
        fs::write(self.dir.path().join(name), text).unwrap();
    }
    pub fn calls(&self) -> String {
        fs::read_to_string(self.dir.path().join("calls")).unwrap_or_default()
    }
    pub fn hosts(&self, labels: &[&str]) {
        let hosts: Vec<Value> = labels
            .iter()
            .map(|l| serde_json::json!({"host": {"label": l, "endpoints": ["https://x"]}, "from": "home"}))
            .collect();
        self.set(
            "hosts.json",
            &serde_json::json!({"home": {"label": "", "this_machine": true}, "hosts": hosts})
                .to_string(),
        );
    }
}

/// How a stand-in Pi session answers.
#[derive(Clone, Copy, PartialEq)]
pub enum PiAnswers {
    /// As the extension would: a request is received, a status asked is accepted, and an answer asked for is given.
    Receipts,
    /// As an extension from before answers: receipts only, and no `answers` in its registration.
    NoAnswers,
    /// It reads the request and never answers.
    Never,
}

/// A stand-in Pi session in the place's private registry, as the extension makes one: a registration
/// and a socket, named uniquely and removed when dropped. It keeps every line it was sent.
pub struct FakePi {
    pub id: String,
    socket: PathBuf,
    record: PathBuf,
    pub lines: std::sync::Arc<Mutex<Vec<Value>>>,
}

impl FakePi {
    pub fn start(place: &Place, project: &Path, answers: PiAnswers) -> FakePi {
        use std::io::Write;
        use std::os::unix::net::UnixListener;
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let dir = place.registry();
        if fs::create_dir(&dir).is_ok() {
            fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).unwrap();
        }
        let id = format!(
            "apptest{}x{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::SeqCst)
        );
        let socket = dir.join(format!("{id}.sock"));
        let _ = fs::remove_file(&socket);
        let listener = UnixListener::bind(&socket).unwrap();
        fs::set_permissions(&socket, fs::Permissions::from_mode(0o600)).unwrap();
        let record = dir.join(format!("{id}.sock.json"));
        let registration = serde_json::json!({"id": id, "socketPath": socket, "projectRoot": project,
            "label": format!("Pi · {id}"), "process": "pi", "pid": std::process::id(), "busy": false,
            "protocol": 1, "oldestProtocol": 1});
        let mut registration = registration;
        if answers != PiAnswers::NoAnswers {
            registration["answers"] = Value::Bool(true);
        }
        fs::write(&record, registration.to_string()).unwrap();
        fs::set_permissions(&record, fs::Permissions::from_mode(0o600)).unwrap();
        let lines = std::sync::Arc::new(Mutex::new(Vec::new()));
        let kept = std::sync::Arc::clone(&lines);
        thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { return };
                let mut line = String::new();
                if BufReader::new(&stream).read_line(&mut line).is_err() {
                    continue;
                }
                let Ok(value) = serde_json::from_str::<Value>(&line) else {
                    continue;
                };
                kept.lock().unwrap().push(value.clone());
                if answers == PiAnswers::Never {
                    thread::spawn(move || {
                        thread::sleep(Duration::from_secs(5));
                        drop(stream);
                    });
                    continue;
                }
                let reply = if value["op"] == "status" {
                    serde_json::json!({"v": 1, "id": value["id"], "status": "accepted", "delivery": "consumed"})
                } else if value["op"] == "answer" {
                    serde_json::json!({"v": 1, "id": value["id"], "status": "answered", "text": "Pi's answer there", "cut": false})
                } else {
                    serde_json::json!({"v": 1, "id": value["id"], "status": "received", "delivery": "submitted"})
                };
                let _ = stream.write_all(format!("{reply}\n").as_bytes());
            }
        });
        FakePi {
            id,
            socket,
            record,
            lines,
        }
    }
}

impl Drop for FakePi {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.socket);
        let _ = fs::remove_file(&self.record);
    }
}
