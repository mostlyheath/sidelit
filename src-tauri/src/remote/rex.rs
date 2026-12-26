//! The `rex` command, for reaching a Sidelit host on another machine: the machines Rex lists, the
//! app's own session there (`sidelit-link`), the panes that ask for and start the host, and the
//! port forward. Every argument is fixed text, an ID Rex returned, or a machine label Rex listed
//! and `label_ok` accepted; the frontend supplies none of them, and no shell ever sees one.
pub mod preference;
use super::lines::{read_line, Line};
use serde_json::Value;
use std::{
    collections::HashSet,
    env,
    io::{BufReader, Read},
    net::SocketAddr,
    os::unix::process::CommandExt,
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

/// The app's own session on each machine, for its short-lived panes and its forwards. Named so that
/// it does not read as a project's: a session named Sidelit, from before, was taken for one. That
/// one is never used or changed; a host still running in it is found by `listening`, as any is.
pub const SESSION: &str = "sidelit-link";
pub const HOST_PANE: &str = "sidelit-host";
pub const QUERY_PANE: &str = "sidelit-host-query";
pub const MAX_MACHINES: usize = 32;
const MAX_OUTPUT: usize = 1024 * 1024;
const MAX_PANES: usize = 16;
// Most Rex calls are one request; Rex's own --timeout is 10 s.
const CALL: Duration = Duration::from_secs(15);
const FORWARD_WAIT: Duration = Duration::from_secs(15);

// The host is found where the login shell's PATH has it, or where its installer links it.
const QUERY: &str = r#"PATH="$PATH:$HOME/.local/bin"; exec sidelit-host listening"#;
// The host runs in the background, so its pane's program ends at once and the pane is closed. Only a
// host from before `--detach`, which refuses the flag with exit 2, runs in the pane, as it always did.
const START: &str = r#"PATH="$PATH:$HOME/.local/bin"; sidelit-host serve --detach --listen 127.0.0.1:0; s=$?; [ "$s" -eq 2 ] || exit "$s"; exec sidelit-host serve --listen 127.0.0.1:0"#;
// Run through Rex's own Lua API so the same checks work after the app has exited.
// A session view omits detached blocks (including tunnels), so check both lists.
// Only a session created by this connection is eligible for removal.
const CLEANUP: &str = r#"
local s = {session_id = rex.args.sid}
local view = rex.call("session.view", s)
if view.session_id ~= s.session_id or view.label ~= "sidelit-link"
    or type(view.revision) ~= "number" or next(view.windows or {}) then return end
local blocks = rex.call("session.list_blocks", s).blocks
if next(blocks) == nil then
    if rex.args.created == true then
        local last = rex.call("session.view", s)
        if last.session_id == s.session_id and last.label == view.label
            and last.revision == view.revision and not next(last.windows or {}) then
            rex.call("session.destroy", s)
        end
    end
elseif rex.args.target and #blocks == 1 then
    local b = blocks[1]
    if b.placement == "detached" and b.flavor == "com.superlogical.tunnel.dial"
        and b.label == "fwd -L 127.0.0.1:" .. rex.args.target and not b.owner then
        return b.block_id
    end
end
"#;

// The pipe closes on disconnect, quit or crash. Wait for Rex to remove its own
// forward before checking the session. Only Rex can distinguish away from orphaned.
const FORWARD: &str = r#"
session=$1 target=$2 created=$3 cleanup=$4
shift 4
exec 3<&0 0</dev/null
"$@" -v forward new -s "$session" -L "$target" &
p=$!
{ read -r _ <&3; kill -TERM "$p" 2>/dev/null; } &
r=$!
wait "$p"
status=$?
kill "$r" 2>/dev/null
exec 3<&- >/dev/null 2>&1
check_session() {
    "$@" do -s "$session" -e "$cleanup" "sid=$session" "created=$created" "target=$target" --json
}
block=$(check_session "$@") || exit "$status"
case "$block" in
    '"block:'*)
        "$@" forward close -s "$session" --orphaned
        if [ "$(check_session "$@")" = "$block" ]; then
            # A killed forward can stay away during Rex's reconnect grace period.
            # Recheck once, and only ask Rex about the same unowned tunnel.
            (
                sleep 75
                [ "$(check_session "$@")" = "$block" ] || exit
                "$@" forward close -s "$session" --orphaned && check_session "$@"
            ) &
        fi ;;
esac
exit "$status"
"#;

/// A label Rex listed that is also safe as one argument: no option, address, path, or space.
pub fn label_ok(label: &str) -> bool {
    (1..=64).contains(&label.len())
        && label.as_bytes()[0].is_ascii_alphanumeric()
        && label
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
}

/// IDs Rex returned are passed back to it, so they are held to Rex's own shape.
pub(crate) fn id_ok(id: &str, kind: &str) -> bool {
    id.strip_prefix(kind)
        .and_then(|rest| rest.strip_prefix(':'))
        .is_some_and(|rest| {
            (1..=64).contains(&rest.len())
                && rest.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
}

/// Where `rex` may be. Rex puts its command's folder in `REX_BIN_DIR` and at the front of `PATH`
/// in every terminal it opens, and nowhere else, so an app started from Finder has neither. It
/// has the folder a `sidelit` run in a Rex terminal remembered (`remember_folder`), then `PATH`,
/// then the usual install locations.
pub fn candidates() -> Vec<PathBuf> {
    // A home that is not a full path would make the current folder a source of programs.
    let home = env::var_os("HOME")
        .map(PathBuf::from)
        .filter(|home| home.is_absolute());
    candidates_from(
        env::var_os("REX_BIN_DIR").map(PathBuf::from),
        home.as_deref().and_then(crate::integrations::rex_folder),
        env::var_os("PATH"),
        home.as_deref(),
    )
}

fn candidates_from(
    bin_dir: Option<PathBuf>,
    remembered: Option<PathBuf>,
    path: Option<std::ffi::OsString>,
    home: Option<&Path>,
) -> Vec<PathBuf> {
    let mut list: Vec<PathBuf> = bin_dir.into_iter().chain(remembered).collect();
    if let Some(path) = path {
        list.extend(env::split_paths(&path));
    }
    let mut list: Vec<PathBuf> = list.into_iter().map(|dir| dir.join("rex")).collect();
    list.extend(usual(home));
    list.retain(|p| p.is_absolute());
    list
}

fn usual(home: Option<&Path>) -> Vec<PathBuf> {
    let mut list: Vec<PathBuf> = [
        "/opt/homebrew/bin/rex",
        "/usr/local/bin/rex",
        "/usr/bin/rex",
    ]
    .iter()
    .map(PathBuf::from)
    .collect();
    if let Some(home) = home {
        list.push(home.join(".local/bin/rex"));
        list.push(home.join("bin/rex"));
    }
    list
}

/// Called when `sidelit` opens something or prints its version, never by `doctor`, `sessions`,
/// or `setup`, which have their own promises about what they write. Remembers the folder in
/// `REX_BIN_DIR` when it holds `rex` and an app started from Finder would not reach that same
/// `rex` by the usual locations, and forgets a remembered folder when it would. Nothing is
/// written otherwise, and a failure to write changes nothing else.
pub fn remember_folder() {
    // A test build leaves the person's own Sidelit folder alone.
    if cfg!(feature = "desktop-test") || !preference::active() {
        return;
    }
    let (Some(folder), Ok(home)) = (env::var_os("REX_BIN_DIR"), crate::integrations::home()) else {
        return;
    };
    if home.is_absolute() {
        remember_folder_in(&home, Path::new(&folder), &usual(Some(&home)));
    }
}

fn remember_folder_in(home: &Path, folder: &Path, usual: &[PathBuf]) {
    let rex = folder.join("rex");
    if !folder.is_absolute() || !executable(&rex) {
        return;
    }
    let remembered = crate::integrations::rex_folder(home);
    // Compared as files, since a package manager's link in a usual location names the same one.
    let found = usual.iter().find(|p| executable(p));
    let wanted = if found.and_then(|p| p.canonicalize().ok()) == rex.canonicalize().ok() {
        None
    } else {
        Some(folder)
    };
    if remembered.as_deref() != wanted {
        let _ = crate::integrations::remember_rex(home, wanted);
    }
}

fn executable(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    path.metadata()
        .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
}

pub fn program() -> Option<PathBuf> {
    if !preference::active() {
        return None;
    }
    candidates().into_iter().find(|p| executable(p))
}

pub fn unavailable() -> &'static str {
    if preference::active() {
        NOT_FOUND
    } else {
        "Rex is off. Add this machine over SSH or enable Rex in Settings → General."
    }
}

pub const NOT_FOUND: &str = "Rex was not found on this Mac. If Rex is installed, run sidelit --version in a Rex terminal, and Sidelit remembers where Rex keeps its rex command. Sidelit also looks on PATH and in /opt/homebrew/bin, /usr/local/bin, and ~/.local/bin.";

/// What a remote host told the app through `sidelit-host listening`.
#[derive(Debug, Clone, PartialEq)]
pub struct Listening {
    pub port: u16,
    pub token: String,
    pub version: Option<String>,
}

#[derive(Debug, PartialEq)]
pub enum Asked {
    Listening(Listening),
    NotRunning,
    NotInstalled,
    TooOld,
}

pub struct Rex {
    program: PathBuf,
}

pub(crate) struct Output {
    pub code: Option<i32>,
    pub stdout: Vec<u8>,
}

impl Rex {
    pub fn find() -> Option<Rex> {
        program().map(Rex::at)
    }

    pub fn at(program: PathBuf) -> Rex {
        Rex { program }
    }

    fn command(&self, machine: Option<&str>) -> Command {
        let mut command = Command::new(&self.program);
        command.args(["--autostart=false", "--color=never", "--timeout=10s"]);
        if let Some(machine) = machine {
            command.arg(format!("--server={machine}"));
        }
        // REX_SERVER would choose a server other than the one named; the others name a place on
        // whatever server Rex reaches.
        for name in ["REX_SERVER", "REX_SESSION", "REX_BLOCK", "REX_CLIENT"] {
            command.env_remove(name);
        }
        command
    }

    /// Runs Rex to the end, or kills it at `wait`, keeping at most MAX_OUTPUT of its output.
    pub(crate) fn run(
        &self,
        machine: Option<&str>,
        args: &[&str],
        wait: Duration,
    ) -> Result<Output, String> {
        self.run_with(machine, args, None, wait)
    }

    /// As `run`, with `input` on Rex's standard input, so text that is not Rex's business never stands in its
    /// arguments, where any process on the machine could read it.
    pub(crate) fn run_with(
        &self,
        machine: Option<&str>,
        args: &[&str],
        input: Option<Vec<u8>>,
        wait: Duration,
    ) -> Result<Output, String> {
        let mut child = self
            .command(machine)
            .args(args)
            .stdin(if input.is_some() {
                Stdio::piped()
            } else {
                Stdio::null()
            })
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "Rex could not be started.".to_string())?;
        if let (Some(input), Some(mut stdin)) = (input, child.stdin.take()) {
            thread::spawn(move || {
                use std::io::Write;
                let _ = stdin.write_all(&input);
            });
        }
        let stdout = child.stdout.take().ok_or("Rex could not be started.")?;
        let (send, receive) = mpsc::channel();
        thread::spawn(move || {
            let mut bytes = Vec::new();
            let mut stdout = stdout;
            let read = (&mut stdout)
                .take(MAX_OUTPUT as u64 + 1)
                .read_to_end(&mut bytes);
            // Keep reading what is past the bound, so Rex never blocks on a full pipe.
            let _ = std::io::copy(&mut stdout, &mut std::io::sink());
            let _ = send.send(read.map(|_| bytes));
        });
        let deadline = Instant::now() + wait;
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(10)),
                _ => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("Rex did not answer in time.".into());
                }
            }
        };
        let bytes = receive
            .recv_timeout(Duration::from_secs(2))
            .ok()
            .and_then(Result::ok)
            .ok_or("Rex's answer could not be read.")?;
        if bytes.len() > MAX_OUTPUT {
            return Err("Rex's answer was too long.".into());
        }
        Ok(Output {
            code: status.code(),
            stdout: bytes,
        })
    }

    pub(crate) fn json(&self, machine: Option<&str>, args: &[&str]) -> Result<Value, String> {
        let output = self.run(machine, args, CALL)?;
        if output.code != Some(0) {
            return Err("Rex could not do that.".into());
        }
        first_json(&output.stdout).ok_or_else(|| "Rex's answer could not be read.".into())
    }

    /// The labels of the machines Rex lists, read again on every call.
    pub fn machines(&self) -> Result<Vec<String>, String> {
        let value = self.json(None, &["hosts", "--json"])?;
        machines(&value).ok_or_else(|| "Rex's list of machines could not be read.".into())
    }

    /// The Rex server instance a machine label reaches, or this machine's own with `None`.
    pub fn instance(&self, machine: Option<&str>) -> Result<String, String> {
        let value = self.json(machine, &["whoami", "--json"])?;
        value
            .get("instance_id")
            .and_then(Value::as_str)
            .filter(|id| (1..=128).contains(&id.len()))
            .map(str::to_string)
            .ok_or_else(|| "Rex's answer could not be read.".into())
    }

    /// The exact SESSION label, returning the ID and whether this call created it.
    pub fn session(&self, machine: &str) -> Result<(String, bool), String> {
        let listed = self.json(Some(machine), &["ls", "--json"])?;
        let mut found: Vec<&str> = listed
            .get("sessions")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .take(1024)
            .filter(|s| s.get("label").and_then(Value::as_str) == Some(SESSION))
            .filter_map(|s| s.get("session_id").and_then(Value::as_str))
            .filter(|id| id_ok(id, "session"))
            .collect();
        found.sort_unstable();
        if let Some(id) = found.first() {
            return Ok((id.to_string(), false));
        }
        // A pane that exits at once: the session stays, empty, for the host's pane.
        let made = self.json(
            Some(machine),
            &["new", SESSION, "--window", SESSION, "--json", "--", "true"],
        )?;
        made.get("session_id")
            .and_then(Value::as_str)
            .filter(|id| id_ok(id, "session"))
            .map(|id| (id.to_string(), true))
            .ok_or_else(|| "Rex could not make Sidelit's session.".into())
    }

    /// A failed setup has no forward supervisor to clean up the new session.
    pub fn remove_empty_session(&self, machine: &str, session: &str) {
        let _ = self.run(
            Some(machine),
            &[
                "do",
                "-s",
                session,
                "-e",
                CLEANUP,
                &format!("sid={session}"),
                "created=true",
                "--json",
            ],
            CALL,
        );
    }

    /// Asks the machine, in a pane of its own that is then closed, which host its `sidelit`
    /// command reaches, with that host's port and token.
    pub fn ask(&self, machine: &str, session: &str) -> Result<Asked, String> {
        let output = self.run(
            Some(machine),
            &[
                "run",
                "-s",
                session,
                "--label",
                QUERY_PANE,
                "--keep-open",
                "--focus=false",
                "--json",
                "--wait",
                "--",
                "sh",
                "-c",
                QUERY,
            ],
            Duration::from_secs(30),
        )?;
        // Rex prints the new pane's IDs, then exits with the program's status. Without the IDs,
        // the status is Rex's own.
        let block = first_json(&output.stdout)
            .and_then(|v| v.get("block_ids")?.get(0)?.as_str().map(str::to_string))
            .filter(|id| id_ok(id, "block"))
            .ok_or("Rex could not open a pane on that machine.")?;
        let asked = match output.code {
            Some(0) => {
                let captured = self.run(
                    Some(machine),
                    &["capture", "-s", session, "-b", &block, "--unwrap"],
                    CALL,
                );
                captured
                    .ok()
                    .filter(|o| o.code == Some(0))
                    .and_then(|o| listening(&o.stdout))
                    .map(Asked::Listening)
                    .ok_or_else(|| "The Sidelit host's answer could not be read.".to_string())
            }
            Some(1) => Ok(Asked::NotRunning),
            // Usage: a host from before `listening`.
            Some(2) => Ok(Asked::TooOld),
            Some(126 | 127) => Ok(Asked::NotInstalled),
            _ => Err("The Sidelit host could not be asked.".to_string()),
        };
        let _ = self.run(
            Some(machine),
            &["block", "close", "-s", session, &block],
            CALL,
        );
        asked
    }

    /// Starts the host in a pane of its own, and returns that pane's ID when Rex gave one.
    pub fn start_host(&self, machine: &str, session: &str) -> Result<Option<String>, String> {
        let started = self.json(
            Some(machine),
            &[
                "run",
                "-s",
                session,
                "--label",
                HOST_PANE,
                "--focus=false",
                "--json",
                "--",
                "sh",
                "-c",
                START,
            ],
        )?;
        Ok(started
            .get("block_ids")
            .and_then(|ids| ids.get(0))
            .and_then(Value::as_str)
            .filter(|id| id_ok(id, "block"))
            .map(str::to_string))
    }

    /// Closes one of the app's own panes once its program has ended: a host started in the
    /// background leaves its pane at once, and a host that runs in its pane keeps it.
    pub fn close_if_ended(&self, machine: &str, session: &str, block: &str) {
        let ended = self
            .json(
                Some(machine),
                &["block", "call", "-s", session, "-b", block, "process"],
            )
            .is_ok_and(|p| p.get("child").is_none_or(Value::is_null));
        if ended {
            let _ = self.run(
                Some(machine),
                &["block", "close", "-s", session, block],
                CALL,
            );
        }
    }

    /// Closes what the app left behind in its own session: question panes and host panes whose
    /// program has ended, and forwards nothing carries any more. Nothing else is touched.
    pub fn tidy(&self, machine: &str, session: &str) {
        let Ok(listed) = self.json(Some(machine), &["block", "ls", "-s", session, "--json"]) else {
            return;
        };
        let ours: Vec<String> = listed
            .get("blocks")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter(|b| {
                matches!(
                    b.get("label").and_then(Value::as_str),
                    Some(QUERY_PANE | HOST_PANE)
                ) && b.get("creator_name").and_then(Value::as_str)
                    == Some("com.superlogical.terminal")
            })
            .filter_map(|b| b.get("block_id").and_then(Value::as_str))
            .filter(|id| id_ok(id, "block"))
            .take(MAX_PANES)
            .map(str::to_string)
            .collect();
        for block in ours {
            self.close_if_ended(machine, session, &block);
        }
        let _ = self.run(
            Some(machine),
            &["forward", "close", "-s", session, "--orphaned"],
            CALL,
        );
    }

    fn forward_blocks(&self, machine: &str, session: &str) -> Option<Vec<Value>> {
        let listed = self
            .json(Some(machine), &["forward", "ls", "-s", session, "--json"])
            .ok()?;
        Some(
            listed
                .get("forwards")?
                .as_array()?
                .iter()
                .take(1024)
                .cloned()
                .collect(),
        )
    }

    /// Forwards a free loopback port on this Mac to the host's port on the machine.
    pub fn forward(
        &self,
        machine: &str,
        session: &str,
        created: bool,
        port: u16,
    ) -> Result<Forward, String> {
        let before: HashSet<String> = self
            .forward_blocks(machine, session)
            .unwrap_or_default()
            .iter()
            .filter_map(|f| f.get("block_id")?.as_str().map(str::to_string))
            .collect();
        let target = format!("0:localhost:{port}");
        let mut command = Command::new("/bin/sh");
        command
            .process_group(0)
            .args([
                "-c",
                FORWARD,
                "sh",
                session,
                &target,
                if created { "true" } else { "false" },
                CLEANUP,
            ])
            .arg(&self.program)
            .args(self.command(Some(machine)).get_args());
        for name in ["REX_SERVER", "REX_SESSION", "REX_BLOCK", "REX_CLIENT"] {
            command.env_remove(name);
        }
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|_| "Rex could not be started.".to_string())?;
        let stdin = child.stdin.take();
        let (found, ports) = mpsc::channel();
        if let Some(stderr) = child.stderr.take() {
            thread::spawn(move || drain(stderr, |line| found.send(line).is_ok()));
        }
        let mut forward = Forward {
            child: Some(child),
            stdin,
            owned_session: created.then(|| session.to_owned()),
            port: 0,
            errors: None,
            direct: false,
        };
        let connect = format!("localhost:{port}");
        let deadline = Instant::now() + FORWARD_WAIT;
        let mut listed = Instant::now();
        while Instant::now() < deadline {
            match ports.recv_timeout(Duration::from_millis(100)) {
                Ok(line) => {
                    if let Some(local) = logged_port(&line) {
                        forward.port = local;
                        return Ok(forward);
                    }
                }
                // A closed log stream still allows discovery via forward ls.
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    thread::sleep(Duration::from_millis(100))
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
            if !forward.alive() {
                return Err("Rex could not forward the Sidelit host's port.".into());
            }
            // Rex's log is not a promise; the list of forwards is the second way to learn the port.
            if listed.elapsed() > Duration::from_secs(2) {
                listed = Instant::now();
                let new = self.forward_blocks(machine, session).and_then(|all| {
                    let mine: Vec<u16> = all
                        .iter()
                        .filter(|f| {
                            f.get("block_id")
                                .and_then(Value::as_str)
                                .is_some_and(|id| !before.contains(id))
                                && f.get("direction").and_then(Value::as_str) == Some("local")
                                && f.get("connect").and_then(Value::as_str) == Some(&connect)
                        })
                        .filter_map(|f| loopback_port(f.get("listen")?.as_str()?))
                        .collect();
                    // Two new ones could be another Mac's; then wait for the log instead.
                    (mine.len() == 1).then(|| mine[0])
                });
                if let Some(local) = new {
                    forward.port = local;
                    return Ok(forward);
                }
            }
        }
        Err("Rex did not say which port it forwarded.".into())
    }
}

/// Reads lines, each bounded, and hands each to `seen` until it declines; then reads on and drops
/// the rest, so the child never blocks on a full pipe.
fn drain(stream: impl Read, mut seen: impl FnMut(String) -> bool) {
    let mut reader = BufReader::new(stream);
    let mut wanted = true;
    let mut count = 0;
    loop {
        match read_line(&mut reader, 4096) {
            Ok(Line::Text(bytes)) => {
                count += 1;
                if wanted && count <= 256 {
                    wanted = seen(String::from_utf8_lossy(&bytes).into_owned());
                }
            }
            // The reader keeps the long line's bytes, so drop the rest without reading lines.
            Ok(Line::TooLong) => {
                let _ = std::io::copy(&mut reader, &mut std::io::sink());
                return;
            }
            Ok(Line::End) | Err(_) => return,
        }
    }
}

/// `... forwarding listen=127.0.0.1:43681 to=localhost:40213 ...` from `rex -v forward new`.
fn logged_port(line: &str) -> Option<u16> {
    if !line.contains("forwarding") {
        return None;
    }
    let listen = line
        .split_whitespace()
        .find_map(|word| word.strip_prefix("listen="))?;
    loopback_port(listen)
}

fn loopback_port(address: &str) -> Option<u16> {
    let address: SocketAddr = address.parse().ok()?;
    (address.ip().is_loopback() && address.port() != 0).then(|| address.port())
}

/// The first JSON value in Rex's output, which may be followed by more.
pub(crate) fn first_json(bytes: &[u8]) -> Option<Value> {
    serde_json::Deserializer::from_slice(bytes)
        .into_iter::<Value>()
        .next()?
        .ok()
}

pub fn machines(value: &Value) -> Option<Vec<String>> {
    let mut labels: Vec<String> = Vec::new();
    for entry in value.get("hosts")?.as_array()?.iter().take(1024) {
        let label = entry
            .get("host")
            .and_then(|h| h.get("label"))
            .or_else(|| entry.get("label"))
            .and_then(Value::as_str);
        if let Some(label) = label.filter(|l| label_ok(l)) {
            if !labels.iter().any(|l| l.eq_ignore_ascii_case(label)) {
                labels.push(label.to_string());
            }
        }
    }
    labels.truncate(MAX_MACHINES);
    Some(labels)
}

/// The line `sidelit-host listening` printed, among whatever the login shell printed around it.
pub fn listening(captured: &[u8]) -> Option<Listening> {
    let text = String::from_utf8_lossy(captured);
    text.lines().rev().find_map(|line| {
        let line = line.trim();
        if !line.starts_with('{') || line.len() > 4096 {
            return None;
        }
        let value: Value = serde_json::from_str(line).ok()?;
        if value.get("v")? != 1 {
            return None;
        }
        let port = u16::try_from(value.get("port")?.as_u64()?)
            .ok()
            .filter(|&p| p != 0)?;
        let token = value.get("token")?.as_str()?;
        if token.len() != 64 || !token.bytes().all(|b| b.is_ascii_hexdigit()) {
            return None;
        }
        let version = value
            .get("version")
            .and_then(Value::as_str)
            .filter(|v| v.len() <= 64)
            .map(str::to_string);
        Some(Listening {
            port,
            token: token.to_string(),
            version,
        })
    })
}

/// The supervised Rex forward or direct SSH child. Dropping it starts shutdown.
pub struct Forward {
    child: Option<Child>,
    stdin: Option<ChildStdin>,
    pub(super) owned_session: Option<String>,
    pub port: u16,
    /// An `ssh -W` child's bounded standard error, read only to choose a sentence (`ssh.rs`).
    errors: Option<mpsc::Receiver<Vec<u8>>>,
    /// An `ssh -W` child, which ends itself when its pipe closes and is ended at once when dropped.
    direct: bool,
}

impl Forward {
    /// The child `ssh.rs` runs with its standard input and output on a pipe to the link.
    pub(super) fn through_pipe(child: Child, errors: Option<mpsc::Receiver<Vec<u8>>>) -> Forward {
        Forward {
            child: Some(child),
            stdin: None,
            owned_session: None,
            port: 0,
            errors,
            direct: true,
        }
    }

    /// What the child said once it has ended (waiting a moment for that), or None while it still runs.
    pub(super) fn said(&mut self) -> Option<Vec<u8>> {
        let deadline = Instant::now() + Duration::from_secs(3);
        while self.alive() {
            if Instant::now() >= deadline {
                return None;
            }
            thread::sleep(Duration::from_millis(20));
        }
        Some(
            self.errors
                .take()
                .and_then(|e| e.recv_timeout(Duration::from_secs(2)).ok())
                .unwrap_or_default(),
        )
    }

    pub fn alive(&mut self) -> bool {
        self.child
            .as_mut()
            .is_some_and(|c| matches!(c.try_wait(), Ok(None)))
    }
}

impl Drop for Forward {
    fn drop(&mut self) {
        // Closing the pipe asks the script to stop Rex with SIGTERM, never SIGKILL, which would
        // leave the forward behind. Waiting happens on another thread, so nothing here blocks.
        drop(self.stdin.take());
        let Some(mut child) = self.child.take() else {
            return;
        };
        if self.direct {
            thread::spawn(move || {
                let _ = child.kill();
                let _ = child.wait();
            });
            return;
        }
        thread::spawn(move || {
            let deadline = Instant::now() + CALL * 3;
            while Instant::now() < deadline {
                if !matches!(child.try_wait(), Ok(None)) {
                    return;
                }
                thread::sleep(Duration::from_millis(50));
            }
            // The original forward may already have exited during cleanup. Never
            // signal a saved PID that could have been reused by another program.
            unsafe { libc::killpg(child.id() as i32, libc::SIGKILL) };
            let _ = child.wait();
        });
    }
}

#[cfg(test)]
mod tests;
