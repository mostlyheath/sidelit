//! The Pi link's registry and socket, as the Pi extension (`extensions/pi-sidelit/`) makes them: one registration
//! and one socket per session in a private folder of the user's. The app (`agents.rs`) and the Sidelit host
//! (`host/src/pi.rs`, which compiles this file by `#[path]`) read them under the same rules, so a change here must
//! build in both crates. Nothing here writes anything about a request or a document anywhere but the socket.
use serde::Deserialize;
use serde_json::Value;
use std::{
    fs,
    io::{self, BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    time::Duration,
};

pub const MAX_REGISTRY_BYTES: u64 = 64 * 1024;
/// The registrations read at most, and the entries looked at in the folder before reading stops.
pub const MAX_SESSIONS: usize = 64;
const MAX_SCAN: usize = 1000;
/// The longest answer the extension gives, with its newline.
pub const MAX_ANSWER: usize = 8192;
/// The most of Pi's own answer to an Explain or Review the extension gives, in bytes of UTF-8.
pub const MAX_ANSWER_TEXT: usize = 64 * 1024;
/// The longest reply to `answer`, with its newline: the text escaped as JSON (at most six bytes for one) and the rest.
pub const MAX_ANSWER_LINE: usize = 6 * MAX_ANSWER_TEXT + 4096;
/// The Pi link's protocol, newest and oldest this side speaks. A registration or reply with no `protocol` is from the
/// 0.12 extension, which speaks 1. The number changes only when an older side could misread a message.
pub const PROTOCOL: u64 = 1;
pub const OLDEST_PROTOCOL: u64 = 1;

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Registration {
    pub id: String,
    pub socket_path: String,
    pub project_root: String,
    pub session_id: Option<String>,
    pub block_id: Option<String>,
    pub label: Option<String>,
    pub process: Option<String>,
    pub busy: Option<bool>,
    pub pid: u32,
    /// The newest and oldest protocol the extension speaks; both absent from the 0.12 extension.
    pub protocol: Option<u64>,
    pub oldest_protocol: Option<u64>,
    /// The extension gives Pi's answer to an Explain or Review (`op: "answer"`). Absent from 0.12.11 and earlier.
    pub answers: Option<bool>,
}

impl Registration {
    pub fn protocol_problem(&self) -> Option<&'static str> {
        protocol_problem(self.protocol, self.oldest_protocol)
    }
}

/// Whether an extension that speaks `newest` back to `oldest` can be used: `older` when all it speaks is older than
/// this side's oldest, `newer` when all it speaks is newer than this side's newest.
pub fn protocol_problem(newest: Option<u64>, oldest: Option<u64>) -> Option<&'static str> {
    let newest = newest.unwrap_or(1);
    let oldest = oldest.unwrap_or(newest).min(newest);
    if newest < OLDEST_PROTOCOL {
        Some("older")
    } else if oldest > PROTOCOL {
        Some("newer")
    } else {
        None
    }
}

fn euid() -> u32 {
    #[cfg(unix)]
    return unsafe { libc::geteuid() };
    #[cfg(not(unix))]
    return u32::MAX;
}

/// `/tmp/sidelit-pi-UID`, where the extension registers each session.
pub fn registry_dir() -> PathBuf {
    #[cfg(unix)]
    return PathBuf::from(format!("/tmp/sidelit-pi-{}", euid()));
    #[cfg(not(unix))]
    std::env::temp_dir().join("sidelit-pi-unsupported")
}

/// Not a link, ours, closed to everyone else, and a folder when `directory`.
pub fn private_owned(path: &Path, directory: bool) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        fs::symlink_metadata(path).is_ok_and(|m| {
            !m.file_type().is_symlink()
                && (!directory || m.is_dir())
                && m.uid() == euid()
                && m.mode() & 0o077 == 0
        })
    }
    #[cfg(not(unix))]
    {
        let _ = (path, directory);
        false
    }
}

pub fn safe_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-_:.".contains(&byte))
}

/// A registration file, opened without following a link and judged by what was opened: a plain file of ours that no
/// one else can read or write.
fn registration_bytes(path: &Path) -> Option<Vec<u8>> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
        let file = fs::OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NONBLOCK | libc::O_NOFOLLOW)
            .open(path)
            .ok()?;
        let meta = file.metadata().ok()?;
        if !meta.is_file() || meta.uid() != euid() || meta.mode() & 0o077 != 0 {
            return None;
        }
        crate::files::read_file(&file, MAX_REGISTRY_BYTES).ok()
    }
    #[cfg(not(unix))]
    {
        let _ = path;
        None
    }
}

pub fn read_registration(path: &Path) -> Option<Registration> {
    let bytes = registration_bytes(path)?;
    let registration: Registration = serde_json::from_slice(&bytes).ok()?;
    if !safe_id(&registration.id)
        || registration.project_root.is_empty()
        || registration.socket_path.is_empty()
    {
        return None;
    }
    Some(registration)
}

/// Whether a registration's socket is one this side may reach: a socket of ours directly inside the private folder,
/// of a process that is still running.
fn reachable(dir: &Path, registration: &Registration) -> bool {
    let socket = Path::new(&registration.socket_path);
    #[cfg(unix)]
    {
        use std::os::unix::fs::FileTypeExt;
        socket.parent() == Some(dir)
            && private_owned(socket, false)
            && fs::symlink_metadata(socket).is_ok_and(|m| m.file_type().is_socket())
            && registration.pid > 0
            && registration.pid <= i32::MAX as u32
            && unsafe { libc::kill(registration.pid as i32, 0) == 0 }
    }
    #[cfg(not(unix))]
    {
        let _ = (dir, socket);
        false
    }
}

/// The sessions registered in `dir`, when it is a private folder of ours. Bounded: at most `MAX_SESSIONS`, from the
/// first `MAX_SCAN` entries.
pub fn registrations_in(dir: &Path) -> Vec<Registration> {
    if !private_owned(dir, true) {
        return Vec::new();
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    entries
        .take(MAX_SCAN)
        .filter_map(|entry| entry.ok())
        .filter(|entry| entry.path().extension().is_some_and(|ext| ext == "json"))
        .filter_map(|entry| read_registration(&entry.path()))
        .filter(|registration| reachable(dir, registration))
        .take(MAX_SESSIONS)
        .collect()
}

pub fn registrations() -> Vec<Registration> {
    registrations_in(&registry_dir())
}

/// An extension that names its protocol is told which one each message is in. The 0.12 extension names none and is
/// sent exactly what 0.12 sent: it knows a resent request by its bytes, so a new field would make it a stranger.
pub fn versioned(message: &mut Value, extension: Option<u64>) {
    if let (Some(newest), Some(object)) = (extension, message.as_object_mut()) {
        object.insert("v".into(), Value::from(newest.min(PROTOCOL)));
    }
}

/// How one exchange with a session's socket went wrong.
#[derive(Debug)]
pub enum Failed {
    /// The socket is not a private one of ours, or another user's process holds it. Nothing was sent.
    Unsafe,
    /// The socket could not be reached. Nothing was sent.
    Unreachable(io::Error),
    /// The message could not be written whole. It may have reached Pi.
    Unsent(io::Error),
    /// The message was written and no whole answer came back. It may have reached Pi.
    NoAnswer(io::Error),
}

#[cfg(unix)]
pub fn peer_uid(stream: &std::os::unix::net::UnixStream) -> io::Result<u32> {
    use std::os::unix::io::AsRawFd;
    #[cfg(any(target_os = "linux", target_os = "android"))]
    {
        let mut cred: libc::ucred = unsafe { std::mem::zeroed() };
        let mut len = std::mem::size_of::<libc::ucred>() as libc::socklen_t;
        let result = unsafe {
            libc::getsockopt(
                stream.as_raw_fd(),
                libc::SOL_SOCKET,
                libc::SO_PEERCRED,
                (&mut cred as *mut libc::ucred).cast(),
                &mut len,
            )
        };
        if result != 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(cred.uid)
    }
    #[cfg(not(any(target_os = "linux", target_os = "android")))]
    {
        let mut uid: libc::uid_t = 0;
        let mut gid: libc::gid_t = 0;
        if unsafe { libc::getpeereid(stream.as_raw_fd(), &mut uid, &mut gid) } != 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(uid)
    }
}

/// Sends one line to a session's socket and reads its one answer line, at most `MAX_ANSWER` bytes with its newline.
/// The socket is checked again first, and the process at the other end must be this user's.
pub fn exchange(
    registration: &Registration,
    message: &Value,
    wait: Duration,
) -> Result<String, Failed> {
    exchange_within(registration, message, wait, MAX_ANSWER)
}

/// As `exchange`, reading at most `limit` bytes of the answer line with its newline.
pub fn exchange_within(
    registration: &Registration,
    message: &Value,
    wait: Duration,
    limit: usize,
) -> Result<String, Failed> {
    #[cfg(unix)]
    {
        let socket = Path::new(&registration.socket_path);
        if !private_owned(socket, false) {
            return Err(Failed::Unsafe);
        }
        let mut stream =
            std::os::unix::net::UnixStream::connect(socket).map_err(Failed::Unreachable)?;
        if !peer_uid(&stream).is_ok_and(|uid| uid == euid()) {
            return Err(Failed::Unsafe);
        }
        stream
            .set_read_timeout(Some(wait))
            .and_then(|()| stream.set_write_timeout(Some(wait)))
            .map_err(Failed::Unreachable)?;
        let mut line = message.to_string();
        line.push('\n');
        stream.write_all(line.as_bytes()).map_err(Failed::Unsent)?;
        let mut answer = String::new();
        BufReader::new(stream.take(limit as u64 + 1))
            .read_line(&mut answer)
            .map_err(Failed::NoAnswer)?;
        Ok(answer)
    }
    #[cfg(not(unix))]
    {
        let _ = (registration, message, wait, limit);
        Err(Failed::Unsafe)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_bounded_and_path_safe() {
        assert!(safe_id("pi-session_01:socket"));
        assert!(!safe_id(""));
        assert!(!safe_id("pi session"));
        assert!(!safe_id("../x/y"));
        assert!(!safe_id(&"x".repeat(129)));
    }

    #[test]
    fn an_extension_speaks_a_protocol_this_side_can_use() {
        assert_eq!(protocol_problem(None, None), None);
        assert_eq!(protocol_problem(Some(1), Some(1)), None);
        assert_eq!(protocol_problem(Some(4), Some(1)), None);
        assert_eq!(protocol_problem(Some(4), None), Some("newer"));
        assert_eq!(protocol_problem(Some(2), Some(2)), Some("newer"));
        assert_eq!(protocol_problem(Some(0), None), Some("older"));
    }

    #[cfg(unix)]
    #[test]
    fn only_a_private_folder_of_ours_is_read_and_only_its_own_sockets() {
        use std::os::unix::{
            fs::{symlink, PermissionsExt},
            net::UnixListener,
        };
        let tmp = tempfile::tempdir().unwrap();
        let dir = fs::canonicalize(tmp.path()).unwrap().join("registry");
        fs::create_dir(&dir).unwrap();
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).unwrap();
        let socket = dir.join("one.sock");
        let _listener = UnixListener::bind(&socket).unwrap();
        fs::set_permissions(&socket, fs::Permissions::from_mode(0o600)).unwrap();
        let record = |name: &str, socket: &Path| {
            let path = dir.join(name);
            fs::write(&path, serde_json::json!({"id":"one","socketPath":socket,"projectRoot":"/repo","pid":std::process::id()}).to_string()).unwrap();
            fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
            path
        };
        let good = record("one.sock.json", &socket);
        assert_eq!(registrations_in(&dir).len(), 1);
        // A registration others can read is not believed.
        fs::set_permissions(&good, fs::Permissions::from_mode(0o644)).unwrap();
        assert!(registrations_in(&dir).is_empty());
        fs::set_permissions(&good, fs::Permissions::from_mode(0o600)).unwrap();
        // A registration that is a link is not followed.
        let elsewhere = tmp.path().join("elsewhere.json");
        fs::rename(&good, &elsewhere).unwrap();
        symlink(&elsewhere, &good).unwrap();
        assert!(registrations_in(&dir).is_empty());
        fs::remove_file(&good).unwrap();
        // A socket outside the folder is not reached, even from a good registration.
        let outside = tmp.path().join("outside.sock");
        let _other = UnixListener::bind(&outside).unwrap();
        fs::set_permissions(&outside, fs::Permissions::from_mode(0o600)).unwrap();
        record("two.sock.json", &outside);
        assert!(registrations_in(&dir).is_empty());
        // A link to a socket in the folder is not a socket.
        let linked = dir.join("linked.sock");
        symlink(&socket, &linked).unwrap();
        record("three.sock.json", &linked);
        assert!(registrations_in(&dir).is_empty());
        record("four.sock.json", &socket);
        assert_eq!(registrations_in(&dir).len(), 1);
        // The folder itself must be closed to others, and not a link.
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(registrations_in(&dir).is_empty());
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).unwrap();
        let alias = tmp.path().join("alias");
        symlink(&dir, &alias).unwrap();
        assert!(registrations_in(&alias).is_empty());
    }
}
