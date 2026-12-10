//! The `ssh` command, for reaching a Sidelit host on a machine the person added over SSH, with no Rex: asking the
//! machine which host its `sidelit-host` command reaches, starting one when none answers, and one `ssh -W` child
//! whose standard input and output are one end of a socket pair, the other end being the link's connection to the
//! host's loopback port there. Nothing is on disk, and the child ends when the app does, since its input then reads
//! end of file. The destination is a label `destination_ok` accepted and Rust remembered after the person confirmed
//! it (`Store`); the frontend supplies none. Every other argument is fixed text, or the host's port as a number. The
//! remote commands are fixed strings. The person's own `~/.ssh/config` applies, as it does in their terminal: it is
//! theirs, not a document's. `-W` is a forward of its own and `ClearAllForwardings` a `-W` run implies, so the
//! forwards that file names for the machine are not used.
use super::{
    link::{Failure, State},
    rex::{self, Asked, Forward},
};
use serde_json::{json, Value};
use std::{
    fs,
    io::Read,
    os::unix::net::UnixStream,
    path::PathBuf,
    process::{Command, Stdio},
    sync::{mpsc, Arc, Mutex},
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

fn forwarding_words(dest: &str) -> String {
    format!("The SSH server on {dest} does not allow forwarding, which Sidelit needs to reach its host there. That is the server's setting (AllowTcpForwarding), which it allows by default; Sidelit cannot change it.")
}

enum Cause {
    HostKey,
    Login,
    Forwarding,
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
    } else if has(&["administratively prohibited"]) {
        Cause::Forwarding
    } else {
        Cause::Unreachable
    }
}

/// A login, host-key, or forwarding problem stays until the person or the server's owner fixes it, so the link stops; an unreachable machine is retried.
fn refused(stderr: &[u8], dest: &str) -> Failure {
    let stop = |reason: String| Failure::Stop(State::NotConnected { reason });
    match cause(stderr) {
        Cause::HostKey => stop(host_key_words(dest)),
        Cause::Login => stop(login_words(dest)),
        Cause::Forwarding => stop(forwarding_words(dest)),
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
    pub(crate) fn read(&self) -> Result<Vec<String>, &'static str> {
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
        machines.retain(|m| !m.eq_ignore_ascii_case(label));
        if machines.len() == before {
            return Ok(false);
        }
        self.write(&machines)?;
        Ok(true)
    }
}

const UNUSABLE: &str = "Sidelit's list of machines added over SSH is not a private file of yours, so it is not used. Remove it, then add the machine again.";
pub(crate) const NEWER: &str =
    "A newer Sidelit saved the machines added over SSH. This one leaves them as they are.";

pub struct Ssh {
    program: PathBuf,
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
        Ssh::at(PROGRAM.into())
    }

    pub fn at(program: PathBuf) -> Ssh {
        Ssh { program }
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

    /// `-W` is the connection itself: its standard input and output go to the host's port there, and it implies
    /// `-N`, `-T`, a failure when it cannot forward, and no other forwarding.
    fn forward_args(dest: &str, port: u16) -> Vec<String> {
        let mut args = Ssh::common();
        // `-W` implies it, but a `ClearAllForwardings no` in the person's file would undo that.
        args.extend(["-o", "ClearAllForwardings=yes"].map(String::from));
        args.extend(["-W".to_string(), format!("127.0.0.1:{port}")]);
        args.extend(["--".to_string(), dest.to_string()]);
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

    /// One `ssh -W` child, its standard input and output being the other end of the returned stream, which the link
    /// takes as its connection. Dropping the forward ends the child; the app going ends it too, as its end of the pair
    /// closes and `ssh` reads end of file. Our end is close-on-exec, so the child has only its own.
    pub fn forward(&self, dest: &str, port: u16) -> Result<(Forward, UnixStream), Failure> {
        Ssh::checked(dest)?;
        let retry = |words: &str| Failure::Retry(words.to_string());
        let (ours, theirs) = UnixStream::pair()
            .map_err(|_| retry("Sidelit could not make a connection for SSH."))?;
        let other = theirs
            .try_clone()
            .map_err(|_| retry("Sidelit could not make a connection for SSH."))?;
        let mut child = Command::new(&self.program)
            .args(Ssh::forward_args(dest, port))
            .stdin(Stdio::from(std::os::fd::OwnedFd::from(theirs)))
            .stdout(Stdio::from(std::os::fd::OwnedFd::from(other)))
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|_| retry("SSH could not be started on this Mac."))?;
        let errors = child
            .stderr
            .take()
            .map(|stderr| bounded(stderr, MAX_ERRORS));
        Ok((Forward::through_pipe(child, errors), ours))
    }

    /// A connection that failed before the host said hello, when its `ssh` child has ended: what it said chooses the
    /// sentence. None while it still runs, so the failure stays as the link saw it.
    pub fn explain(&self, dest: &str, forward: &mut Forward) -> Option<Failure> {
        let said = forward.said()?;
        Some(refused(&said, dest))
    }
}

#[cfg(test)]
mod tests;
