// The macOS transport in tauri-plugin-single-instance 2.5.3. Recheck its
// socket name and wire format before updating the pinned dependency.
use std::path::Path;

#[cfg(target_os = "macos")]
use std::{
    env, fs,
    io::{self, Write},
    os::{fd::AsRawFd, unix::net::UnixStream},
    time::Duration,
};

#[cfg(target_os = "macos")]
fn same_app(stream: &UnixStream, executable: &Path) -> bool {
    if crate::pi_link::peer_uid(stream).ok() != Some(unsafe { libc::geteuid() }) {
        return false;
    }
    let mut pid: libc::pid_t = 0;
    let mut len = size_of_val(&pid) as libc::socklen_t;
    // SAFETY: pid and len are writable for this call. proc_pidpath writes
    // at most the supplied buffer size and returns the path byte count.
    let mut path = [0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
    let bytes = unsafe {
        if libc::getsockopt(
            stream.as_raw_fd(),
            libc::SOL_LOCAL,
            libc::LOCAL_PEERPID,
            (&raw mut pid).cast(),
            &mut len,
        ) != 0
            || pid <= 0
        {
            return false;
        }
        libc::proc_pidpath(pid, path.as_mut_ptr().cast(), path.len() as u32)
    };
    bytes > 0 && path.get(..bytes as usize) == Some(executable.as_os_str().as_encoded_bytes())
}

/// Skip launching a second GUI process only for a running copy of this
/// bundle. The first instance still parses, grants, queues and acknowledges.
#[cfg(target_os = "macos")]
pub fn send(args: &[String], cwd: &Path, receipt: &Path) -> io::Result<bool> {
    let Some(id) = objc2_foundation::NSBundle::mainBundle().bundleIdentifier() else {
        return Ok(false);
    };
    let id = id.to_string().replace(['.', '-'], "_");
    let Ok(executable) = env::current_exe().and_then(fs::canonicalize) else {
        return Ok(false);
    };
    let Ok(mut stream) = UnixStream::connect(format!("/tmp/{id}_si.sock")) else {
        return Ok(false);
    };
    if !same_app(&stream, &executable) {
        return Ok(false);
    }
    stream.set_write_timeout(Some(Duration::from_secs(5)))?;
    let message = notification(args, cwd, &executable, receipt);
    // Once any bytes could have arrived, never retry via another process.
    stream.write_all(message.as_bytes())?;
    Ok(true)
}

fn notification(args: &[String], cwd: &Path, executable: &Path, receipt: &Path) -> String {
    format!(
        "{}\0\0{}\0{}\0{}\0{}",
        cwd.display(),
        executable.display(),
        args.join("\0"),
        super::ACK_FLAG,
        receipt.display()
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn notification_round_trips_through_the_plugin_and_receipt_parser() {
        let cwd = Path::new("/some folder");
        let executable = Path::new("/Sidelit.app/Contents/MacOS/sidelit");
        let receipt = Path::new("/tmp/sidelit-handoff-example");
        let args = ["--find", "μs 🕰", "--", "-notes here.md"].map(String::from);
        let wire = notification(&args, cwd, executable, receipt);
        let (folder, argv) = wire.split_once("\0\0").unwrap();
        assert_eq!(Path::new(folder), cwd);
        let mut words = argv.split('\0');
        assert_eq!(Path::new(words.next().unwrap()), executable);
        let (received, ack) = crate::split_ack(words.map(String::from).collect());
        assert_eq!(received, args);
        assert_eq!(ack.as_deref(), Some(receipt));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn only_the_expected_executable_is_a_peer() {
        let directory = tempfile::tempdir_in("/tmp").unwrap();
        let name = directory.path().join("listener");
        let listener = std::os::unix::net::UnixListener::bind(&name).unwrap();
        let client = UnixStream::connect(&name).unwrap();
        let (_connection, _) = listener.accept().unwrap();
        let executable = fs::canonicalize(env::current_exe().unwrap()).unwrap();
        assert!(same_app(&client, &executable));
        assert!(!same_app(&client, Path::new("/other/app")));
    }
}
