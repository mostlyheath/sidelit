//! One same-user snapshot for embedded clients. Reuse the private command
//! socket so a one-shot reader never becomes the default handoff destination.
use crate::{
    files, local, paths,
    protocol::{self, Host, Line, VERSION},
};
use serde_json::{json, Map, Value};
use std::{
    io::{self, BufReader, BufWriter, IsTerminal, Write},
    os::unix::net::UnixStream,
    path::Path,
    time::{Duration, Instant},
};

const TEXT_MAX: usize = 4 * 1024 * 1024;

fn allowed(path: &str) -> bool {
    let file = Path::new(path);
    sidelit_client::clean_path(path)
        && !paths::secret(file)
        && (files::markdown(file) || files::pdf(file))
}

// An error closes the stream. The command withholds all bytes from the caller
// until it has validated the complete response on this one connection.
pub fn serve(host: &Host, stream: &UnixStream, path: &str) -> Option<()> {
    if !allowed(path) {
        return None;
    }
    let mut stream = BufWriter::new(stream);
    let path = Path::new(path);
    if files::pdf(path) {
        let deadline = Instant::now() + Duration::from_secs(20);
        let mut offset = 0;
        loop {
            if Instant::now() >= deadline {
                return None;
            }
            let (size, revision, bytes) = host.root.pdf_chunk(path, offset, false).ok()?;
            let frame = json!({"v": VERSION, "path":path, "offset":offset, "revision":revision,
                "size":size,"data":protocol::base64(&bytes)});
            stream.write_all(protocol::line(frame).as_bytes()).ok()?;
            offset += bytes.len() as u64;
            if offset == size {
                break;
            }
        }
    } else {
        let canonical = host.root.opened(path, false).ok()?;
        let snapshot = host.root.snapshot(&canonical).ok()?;
        if snapshot.text.len() > TEXT_MAX || snapshot.text.contains('\0') {
            return None;
        }
        serde_json::to_writer(
            &mut stream,
            &json!({"v":VERSION,"path":canonical, "snapshot":snapshot}),
        )
        .ok()?;
        stream.write_all(b"\n").ok()?;
    }
    stream.flush().ok()
}

fn receive(path: &str) -> Option<Vec<u8>> {
    if !allowed(path) {
        return None;
    }
    let socket = local::connect(&json!({"v":VERSION,"op":"snapshot","path":path})).ok()?;
    socket.set_read_timeout(Some(local::COMMAND_WAIT)).ok()?;
    let mut input = BufReader::new(socket);
    let pdf = files::pdf(Path::new(path));
    let limit = if pdf {
        2 * files::PDF_CHUNK
    } else {
        6 * TEXT_MAX + 65536
    };
    let mut read = || -> Option<Map<String, Value>> {
        let Line::Text(bytes) = protocol::read_line(&mut input, limit).ok()? else {
            return None;
        };
        let reply: Map<String, Value> = serde_json::from_slice(&bytes).ok()?;
        if reply.get("v")?.as_u64()? != VERSION || reply.get("path")?.as_str()? != path {
            return None;
        }
        Some(reply)
    };
    if pdf {
        sidelit_client::pdf::assemble(path, |_| read().ok_or(())).ok()
    } else {
        let snapshot = sidelit_client::text_snapshot(read()?)?;
        (snapshot.text.len() <= TEXT_MAX).then(|| snapshot.text.into_bytes())
    }
}

pub fn command(args: &[String]) -> i32 {
    if let [separator, path] = args {
        if separator == "--" && !io::stdout().is_terminal() {
            if let Some(bytes) = receive(path) {
                return if io::stdout().lock().write_all(&bytes).is_ok() {
                    0
                } else {
                    1
                };
            }
        }
    }
    eprintln!("sidelit-host: no snapshot available. Check the running host, direct file path and output pipe.");
    1
}
