//! The `ssh` command, for reaching a Sidelit host on a machine the person added over SSH, with no Rex: asking the
//! machine which host its `sidelit-host` command reaches, starting one when none answers, and one `ssh -N` child
//! that forwards a Unix socket in a private folder of the app's own to the host's loopback port there. The
//! destination is a label `destination_ok` accepted and Rust remembered after the person confirmed it
//! (`Store`); the frontend supplies none. Every other argument is fixed text, apart from the forward's one
//! `-L`, whose socket path the app made and whose port the host named as a number. The remote commands are fixed
//! strings. The person's own `~/.ssh/config` applies, as it does in their terminal: it is theirs, not a document's.
use super::{
    lines::{read_line, Line},
    link::{Failure, State},
    rex::{self, Asked, Forward, FORWARD},
};
use serde_json::{json, Value};
use std::{
    fs,
    io::Read,
    os::unix::fs::FileTypeExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc, Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

/// Run by this path, never one found through `PATH`.
pub const PROGRAM: &str = "/usr/bin/ssh";
pub const MAX_MACHINES: usize = 16;
const MAX_OUTPUT: usize = 64 * 1024;
// Read only to choose among fixed sentences, never shown.
const MAX_ERRORS: usize = 8 * 1024;
const CALL: Duration = Duration::from_secs(30);
const FORWARD_WAIT: Duration = Duration::from_secs(20);
/// The version of the file of remembered machines.
const VERSION: u64 = 1;
const MAX_FILE: u64 = 8 * 1024;

// The login shell there may be any shell, so the commands are given to `sh` in quotes the common shells agree on.
const QUERY: &str = r#"exec sh -c 'PATH="$PATH:$HOME/.local/bin"; exec sidelit-host listening'"#;
// No fallback to a host in the foreground: a host too old for `--detach` exits 2 and is said to be too old.
const START: &str = r#"exec sh -c 'PATH="$PATH:$HOME/.local/bin"; exec sidelit-host serve --detach --listen 127.0.0.1:0'"#;

pub const REFUSED: &str = "Give the machine as the name you give ssh, such as myserver or me@myserver: letters, digits, dots, dashes, and underscores, up to 64 characters. A port, a key file, or a jump host belongs in your ~/.ssh/config, under a name of your own.";

/// A destination as `ssh` takes it and Sidelit labels a machine by it: an optional `USER@`, then a name. No option, address, port,
/// path, or space, and nothing a shell or `ssh` would read as anything but one name.
pub fn destination_ok(label: &str) -> bool {
    if !(1..=64).contains(&label.len()) {
        return false;
    }
    let (user, host) = match label.split_once('@') {
        Some((user, host)) => (Some(user), host),
        None => (None, label),
    };
    let name = |part: &str, first: fn(u8) -> bool| {
        part.as_bytes().first().is_some_and(|&b| first(b))
            && part
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
    };
    user.is_none_or(|user| name(user, |b| b.is_ascii_alphanumeric() || b == b'_'))
        && name(host, |b| b.is_ascii_alphanumeric())
}

fn unreachable_words(dest: &str) -> String {
    format!("Sidelit could not reach {dest} over SSH. Check that ssh {dest} works in a terminal, then try again.")
}
fn host_key_words(dest: &str) -> String {
    format!("Sidelit never answers SSH's question about {dest}'s host key. Run ssh {dest} in a terminal once and answer it, then try again.")
}
fn login_words(dest: &str) -> String {
    format!("Sidelit never types a password or passphrase for SSH. Add your key for {dest} to the SSH agent (ssh-add), or run ssh {dest} in a terminal once, then try again.")
}

enum Cause {
    HostKey,
    Login,
    Unreachable,
}

/// What `ssh` said, read only to choose among the sentences above.
fn cause(stderr: &[u8]) -> Cause {
    let text = String::from_utf8_lossy(stderr).to_ascii_lowercase();
    let has = |words: &[&str]| words.iter().any(|w| text.contains(w));
    if has(&[
        "host key verification failed",
        "remote host identification has changed",
        "no matching host key",
    ]) {
        Cause::HostKey
    } else if has(&[
        "permission denied",
        "no more authentication methods",
        "too many authentication failures",
        "authentication failed",
    ]) {
        Cause::Login
    } else {
        Cause::Unreachable
    }
}

/// A login or host-key problem stays until the person fixes it, so the link stops; an unreachable machine is retried.
fn refused(stderr: &[u8], dest: &str) -> Failure {
    let stop = |reason: String| Failure::Stop(State::NotConnected { reason });
    match cause(stderr) {
        Cause::HostKey => stop(host_key_words(dest)),
        Cause::Login => stop(login_words(dest)),
        Cause::Unreachable => Failure::Retry(unreachable_words(dest)),
    }
}

/// The machines the person added: one private file, `integrations/ssh-machines`, `{"version":1,"machines":[...]}`.
pub struct Store {
    file: PathBuf,
    held: Mutex<()>,
}

impl Store {
    pub fn at(file: PathBuf) -> Store {
        Store {
            file,
            held: Mutex::new(()),
        }
    }

    /// The app's own, none in a `desktop-test` build, which leaves the person's own Sidelit folder alone.
    pub fn for_app() -> Option<Arc<Store>> {
        if cfg!(feature = "desktop-test") {
            return None;
        }
        let home = crate::integrations::home()
            .ok()
            .filter(|home| home.is_absolute())?;
        Some(Arc::new(Store::at(crate::integrations::ssh_file(&home))))
    }

    /// What the file holds: the machines, or why it cannot be used. A newer Sidelit's file is left alone.
    fn read(&self) -> Result<Vec<String>, &'static str> {
        use crate::pi_link::private_owned;
        let folder = self.file.parent().ok_or(UNUSABLE)?;
        if fs::symlink_metadata(&self.file).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
        {
            return Ok(Vec::new());
        }
        if !private_owned(folder, true) || !private_owned(&self.file, false) {
            return Err(UNUSABLE);
        }
        let bytes = crate::files::read_bytes(&self.file, MAX_FILE).map_err(|_| UNUSABLE)?;
        let value: Value = serde_json::from_slice(&bytes).map_err(|_| UNUSABLE)?;
        match value.get("version").and_then(Value::as_u64) {
            Some(VERSION) => {}
            Some(_) => return Err(NEWER),
            None => return Err(UNUSABLE),
        }
        let mut machines: Vec<String> = Vec::new();
        for entry in value
            .get("machines")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .take(MAX_MACHINES)
        {
            if let Some(label) = entry.as_str().filter(|l| destination_ok(l)) {
                if !machines.iter().any(|m| m.eq_ignore_ascii_case(label)) {
                    machines.push(label.to_string());
                }
            }
        }
        Ok(machines)
    }

    /// The remembered machines, none when the file is missing or cannot be used.
    pub fn list(&self) -> Vec<String> {
        let _held = self.held.lock().unwrap();
        self.read().unwrap_or_default()
    }

    fn write(&self, machines: &[String]) -> Result<(), String> {
        use std::io::Write;
        let folder = self.file.parent().ok_or(UNUSABLE)?;
        crate::integrations::private_folder(folder)?;
        let text = json!({"version": VERSION, "machines": machines}).to_string();
        let mut temp = tempfile::NamedTempFile::new_in(folder).map_err(|e| e.to_string())?;
        temp.write_all(text.as_bytes())
            .and_then(|()| temp.as_file().sync_all())
            .map_err(|e| e.to_string())?;
        temp.persist(&self.file).map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Remembers a destination. The caller has checked it with `destination_ok` and the person has said yes.
    pub fn add(&self, label: &str) -> Result<(), String> {
        let _held = self.held.lock().unwrap();
        let mut machines = self.read().map_err(str::to_string)?;
        if machines.iter().any(|m| m.eq_ignore_ascii_case(label)) {
            return Ok(());
        }
        if machines.len() >= MAX_MACHINES {
            return Err(format!(
                "Sidelit keeps at most {MAX_MACHINES} machines added over SSH. Forget one first."
            ));
        }
        machines.push(label.to_string());
        self.write(&machines)
    }

    /// Forgets a destination. False when it was not there.
    pub fn forget(&self, label: &str) -> Result<bool, String> {
        let _held = self.held.lock().unwrap();
        let mut machines = self.read().map_err(str::to_string)?;
        let before = machines.len();
        machines.retain(|m| m != label);
        if machines.len() == before {
            return Ok(false);
        }
        self.write(&machines)?;
        Ok(true)
    }
}

const UNUSABLE: &str = "Sidelit's list of machines added over SSH is not a private file of yours, so it is not used. Remove it, then add the machine again.";
const NEWER: &str =
    "A newer Sidelit saved the machines added over SSH. This one leaves them as they are.";

/// Where the forward's sockets are: `sidelit-ssh` in the person's own temporary folder on macOS (as
/// `confstr(_CS_DARWIN_USER_TEMP_DIR)` names it, which no other user can write), `/tmp/sidelit-ssh-UID` elsewhere.
/// None when a socket's path in it would be too long, which macOS limits to 103 bytes.
pub fn folder() -> Option<PathBuf> {
    #[cfg(target_os = "macos")]
    let dir = crate::claude_link::darwin_temp()?.join("sidelit-ssh");
    #[cfg(not(target_os = "macos"))]
    let dir = PathBuf::from(format!("/tmp/sidelit-ssh-{}", unsafe { libc::geteuid() }));
    fits(&dir).then_some(dir)
}

// `PID-N.sock`: a process id of up to ten digits, a dash, a counter of up to ten, and the suffix.
fn fits(dir: &Path) -> bool {
    let text = dir.to_string_lossy();
    // The path goes into `-L`, where a colon would end it, and it is passed as one word.
    text.bytes()
        .all(|b| b.is_ascii_alphanumeric() || b"/._-".contains(&b))
        && text.len() + 1 + 10 + 1 + 10 + ".sock".len() <= 103
}

pub struct Ssh {
    program: PathBuf,
    folder: Option<PathBuf>,
}

struct Output {
    code: Option<i32>,
    stdout: Vec<u8>,
    stderr: Vec<u8>,
}

/// Reads at most `limit` bytes, then reads on and drops the rest so the child never blocks on a full pipe.
fn bounded(mut stream: impl Read + Send + 'static, limit: usize) -> mpsc::Receiver<Vec<u8>> {
    let (send, receive) = mpsc::channel();
    thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = (&mut stream).take(limit as u64).read_to_end(&mut bytes);
        let _ = send.send(bytes);
        let _ = std::io::copy(&mut stream, &mut std::io::sink());
    });
    receive
}

impl Ssh {
    pub fn system() -> Ssh {
        Ssh::at(PROGRAM.into(), folder())
    }

    pub fn at(program: PathBuf, folder: Option<PathBuf>) -> Ssh {
        Ssh { program, folder }
    }

    /// The options every run has. A shared connection the person's configuration asks for would be left running when
    /// ours ends, so none is used or made, and nothing is asked of the person.
    fn common() -> Vec<String> {
        [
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
        ]
        .map(String::from)
        .to_vec()
    }

    fn command_args(dest: &str, remote: &str) -> Vec<String> {
        let mut args = Ssh::common();
        args.extend(["-o", "ClearAllForwardings=yes", "-T", "--"].map(String::from));
        args.extend([dest.to_string(), remote.to_string()]);
        args
    }

    fn forward_args(dest: &str, spec: &str) -> Vec<String> {
        let mut args = Ssh::common();
        args.extend(["-o", "ExitOnForwardFailure=yes", "-N", "-T", "-L"].map(String::from));
        args.extend([spec.to_string(), "--".to_string(), dest.to_string()]);
        args
    }

    fn run(&self, args: &[String]) -> Option<Output> {
        let mut child = Command::new(&self.program)
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .ok()?;
        let out = bounded(child.stdout.take()?, MAX_OUTPUT);
        let err = bounded(child.stderr.take()?, MAX_ERRORS);
        let deadline = Instant::now() + CALL;
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(10)),
                _ => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
            }
        };
        let read = |channel: mpsc::Receiver<Vec<u8>>| {
            channel
                .recv_timeout(Duration::from_secs(2))
                .unwrap_or_default()
        };
        Some(Output {
            code: status.code(),
            stdout: read(out),
            stderr: read(err),
        })
    }

    /// Nothing is run for a destination `destination_ok` does not accept, whatever the caller checked.
    fn checked(dest: &str) -> Result<(), Failure> {
        if destination_ok(dest) {
            Ok(())
        } else {
            Err(Failure::Stop(State::NotConnected {
                reason: REFUSED.into(),
            }))
        }
    }

    /// Asks the machine which host its `sidelit-host` command reaches, with that host's port and token.
    pub fn ask(&self, dest: &str) -> Result<Asked, Failure> {
        Ssh::checked(dest)?;
        let output = self
            .run(&Ssh::command_args(dest, QUERY))
            .ok_or_else(|| Failure::Retry(unreachable_words(dest)))?;
        match output.code {
            Some(0) => rex::listening(&output.stdout)
                .map(Asked::Listening)
                .ok_or_else(|| {
                    Failure::Retry("The Sidelit host's answer could not be read.".into())
                }),
            Some(1) => Ok(Asked::NotRunning),
            // Usage: a host from before `listening`.
            Some(2) => Ok(Asked::TooOld),
            Some(126 | 127) => Ok(Asked::NotInstalled),
            Some(255) => Err(refused(&output.stderr, dest)),
            _ => Err(Failure::Retry(
                "The Sidelit host could not be asked.".into(),
            )),
        }
    }

    /// Starts the host in the background there. What it says is not read beyond whether it can run at all: the caller asks again.
    pub fn start(&self, dest: &str) -> Result<(), Failure> {
        Ssh::checked(dest)?;
        let output = self
            .run(&Ssh::command_args(dest, START))
            .ok_or_else(|| Failure::Retry(unreachable_words(dest)))?;
        match output.code {
            // A host from before `--detach` refuses the flag.
            Some(2) => Err(Failure::Stop(State::TooOld { version: None })),
            Some(126 | 127) => Err(Failure::Stop(State::NotInstalled)),
            Some(255) => Err(refused(&output.stderr, dest)),
            _ => Ok(()),
        }
    }

    /// The folder for sockets, made private if it is not there; None when it is there and not a private folder of ours.
    fn sockets(&self) -> Option<&Path> {
        use std::os::unix::fs::DirBuilderExt;
        let folder = self.folder.as_deref().filter(|f| fits(f))?;
        if fs::symlink_metadata(folder).is_err() {
            let _ = fs::DirBuilder::new().mode(0o700).create(folder);
        }
        crate::pi_link::private_owned(folder, true).then_some(folder)
    }

    /// Forwards a Unix socket in the app's private folder to the host's loopback port on the machine, with one `ssh -N`
    /// child that ends when the app does: it runs under the script Rex's forward does. Returns the forward and its socket.
    pub fn forward(&self, dest: &str, port: u16) -> Result<(Forward, PathBuf), Failure> {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        Ssh::checked(dest)?;
        let retry = |words: &str| Failure::Retry(words.to_string());
        let folder = self.sockets().ok_or_else(|| {
            retry("Sidelit could not make a private folder for the SSH connection.")
        })?;
        sweep(folder);
        let socket = folder.join(format!(
            "{}-{}.sock",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::remove_file(&socket);
        let spec = format!("{}:127.0.0.1:{port}", socket.display());
        let mut child = Command::new("/bin/sh")
            .args(["-c", FORWARD, "sh"])
            .arg(&self.program)
            .args(Ssh::forward_args(dest, &spec))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|_| retry("SSH could not be started on this Mac."))?;
        let stdin = child.stdin.take();
        let pid = child.stdout.take().map(|stdout| {
            let (send, receive) = mpsc::channel();
            thread::spawn(move || {
                let mut reader = std::io::BufReader::new(stdout);
                // The script's first line is its child's PID; ssh itself prints nothing there.
                if let Ok(Line::Text(line)) = read_line(&mut reader, 64) {
                    let _ = send.send(String::from_utf8_lossy(&line).trim().parse::<i32>().ok());
                }
                let _ = std::io::copy(&mut reader, &mut std::io::sink());
            });
            receive
        });
        let errors = child
            .stderr
            .take()
            .map(|stderr| bounded(stderr, MAX_ERRORS));
        // Dropping the forward, on any way out below, ends the child and removes the socket.
        let mut forward = Forward::ssh(child, stdin, None, socket.clone());
        let deadline = Instant::now() + FORWARD_WAIT;
        while Instant::now() < deadline {
            if let Some(Ok(Some(pid))) = pid.as_ref().map(|p| p.try_recv()) {
                forward.set_pid(pid);
            }
            if fs::symlink_metadata(&socket).is_ok_and(|m| m.file_type().is_socket()) {
                return Ok((forward, socket));
            }
            if !forward.alive() {
                let said = errors
                    .and_then(|e| e.recv_timeout(Duration::from_secs(2)).ok())
                    .unwrap_or_default();
                return Err(refused(&said, dest));
            }
            thread::sleep(Duration::from_millis(20));
        }
        Err(Failure::Retry(unreachable_words(dest)))
    }
}

/// Removes sockets of apps that are gone, so a crash leaves nothing behind for long.
fn sweep(folder: &Path) {
    let Ok(entries) = fs::read_dir(folder) else {
        return;
    };
    for entry in entries.flatten().take(256) {
        let name = entry.file_name();
        let owner = name
            .to_string_lossy()
            .strip_suffix(".sock")
            .and_then(|n| n.split_once('-'))
            .and_then(|(pid, _)| pid.parse::<i32>().ok());
        if let Some(pid) = owner.filter(|&pid| pid > 1 && pid != std::process::id() as i32) {
            let alive = unsafe { libc::kill(pid, 0) } == 0
                || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM);
            if !alive {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
}

#[cfg(test)]
mod tests;
