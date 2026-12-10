//! `sidelit-host serve --detach`: the host leaves the terminal that started it. The command's own process waits
//! only until the host in its child has left the terminal's session and opened the private socket, then exits 0
//! printing nothing; the host goes on in the background.
use crate::local;
use std::{
    io::{self, Write},
    os::unix::io::{AsRawFd, RawFd},
};

/// The parent's word that the child has left the terminal and opened the socket.
const READY: u8 = b'+';

fn cstr(text: &str) -> std::ffi::CString {
    std::ffi::CString::new(text).unwrap()
}

/// Forks. Returns only in the child, as the host in the background, with the private socket it bound. The command's
/// own process exits there: 0 once the child says it is ready, or 1 with one sentence on standard error when the
/// child ended first. Called before any thread starts, since only the calling thread survives `fork`.
pub fn detach(keep: &[RawFd], lock: RawFd) -> Result<local::Bound, &'static str> {
    let null = unsafe { libc::open(cstr("/dev/null").as_ptr(), libc::O_RDWR | libc::O_CLOEXEC) };
    if null < 0 {
        return Err("cannot open /dev/null");
    }
    let mut pipe = [0 as RawFd; 2];
    if unsafe { libc::pipe(pipe.as_mut_ptr()) } != 0 {
        unsafe { libc::close(null) };
        return Err("cannot start a process in the background");
    }
    for fd in pipe {
        unsafe { libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC) };
    }
    let [read, write] = pipe;
    // The terminal may hang up the moment the start script ends, which can be before the child has left its
    // session: neither process may die of it. The child puts back what it inherited once it has left.
    let mut inherited: libc::sigaction = unsafe { std::mem::zeroed() };
    let mut ignore: libc::sigaction = unsafe { std::mem::zeroed() };
    ignore.sa_sigaction = libc::SIG_IGN;
    unsafe {
        libc::sigemptyset(&mut ignore.sa_mask);
        libc::sigaction(libc::SIGHUP, &ignore, &mut inherited);
    }
    let _ = io::stdout().flush();
    let _ = io::stderr().flush();
    match unsafe { libc::fork() } {
        -1 => {
            unsafe {
                libc::sigaction(libc::SIGHUP, &inherited, std::ptr::null_mut());
                libc::close(null);
                libc::close(read);
                libc::close(write);
            }
            Err("cannot start a process in the background")
        }
        0 => {
            unsafe { libc::close(read) };
            Ok(child(null, write, &inherited, keep, lock))
        }
        _ => {
            unsafe {
                libc::close(write);
                libc::close(null);
            }
            let mut byte = 0u8;
            let got = loop {
                let n = unsafe { libc::read(read, (&mut byte as *mut u8).cast(), 1) };
                if n < 0 && io::Error::last_os_error().kind() == io::ErrorKind::Interrupted {
                    continue;
                }
                break n == 1 && byte == READY;
            };
            if !got {
                eprintln!("sidelit-host: the host in the background did not start");
                let _ = io::stderr().flush();
            }
            // `_exit`, so nothing of the host's is flushed or removed by the command's own process.
            unsafe { libc::_exit(if got { 0 } else { 1 }) }
        }
    }
}

fn child(
    null: RawFd,
    ready: RawFd,
    inherited: &libc::sigaction,
    keep: &[RawFd],
    lock: RawFd,
) -> local::Bound {
    pause_for_tests();
    unsafe {
        // Cannot fail: a new child never leads a process group.
        libc::setsid();
        libc::sigaction(libc::SIGHUP, inherited, std::ptr::null_mut());
    }
    local::name_in_lock(lock);
    // Bound here, so the process listening on it, which `stop` reads from the socket, is the host itself. A
    // failure is still said on the terminal's standard error; the command's process then says the host did not
    // start.
    let bound = match local::bind() {
        Ok(bound) => bound,
        Err(reason) => {
            eprintln!("sidelit-host: {reason}");
            unsafe { libc::_exit(1) }
        }
    };
    unsafe {
        for target in 0..=2 {
            libc::dup2(null, target);
        }
        if null > 2 {
            libc::close(null);
        }
        libc::chdir(cstr("/").as_ptr());
    }
    // Nothing the terminal or the starter left open stays open for the host's life: a pipe a caller waits on
    // would never end.
    let mut kept = keep.to_vec();
    kept.extend([bound.listener.as_raw_fd(), ready]);
    close_others(&kept);
    unsafe {
        let _ = libc::write(ready, (&READY as *const u8).cast(), 1);
        libc::close(ready);
    }
    bound
}

/// Closes every descriptor from 3 up but those in `keep`: by `close_range` on Linux, where the system has it,
/// otherwise one by one up to the process's limit, at most 65536.
fn close_others(keep: &[RawFd]) {
    let mut keep: Vec<RawFd> = keep.iter().copied().filter(|&fd| fd > 2).collect();
    keep.sort_unstable();
    keep.dedup();
    let mut from: RawFd = 3;
    for &fd in &keep {
        if fd > from {
            close_between(from, fd - 1);
        }
        from = fd + 1;
    }
    close_between(from, RawFd::MAX);
}

fn close_between(low: RawFd, high: RawFd) {
    #[cfg(target_os = "linux")]
    {
        let done = unsafe {
            libc::syscall(
                libc::SYS_close_range,
                low as libc::c_uint,
                high as libc::c_uint,
                0,
            )
        };
        if done == 0 {
            return;
        }
    }
    let mut limit: libc::rlimit = unsafe { std::mem::zeroed() };
    let most: RawFd = if unsafe { libc::getrlimit(libc::RLIMIT_NOFILE, &mut limit) } == 0 {
        limit.rlim_cur.min(65536) as RawFd
    } else {
        65536
    };
    for fd in low..=high.min(most - 1) {
        unsafe { libc::close(fd) };
    }
}

/// Debug builds only, for tests: the child waits this many milliseconds before it leaves the terminal's session,
/// so a test can hang up the terminal in that moment.
fn pause_for_tests() {
    #[cfg(debug_assertions)]
    if let Some(ms) = std::env::var("SIDELIT_TEST_DETACH_PAUSE_MS")
        .ok()
        .and_then(|ms| ms.parse::<u64>().ok())
    {
        std::thread::sleep(std::time::Duration::from_millis(ms.min(10_000)));
    }
}
