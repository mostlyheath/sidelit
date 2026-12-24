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
    time::Duration,
};

pub const TRANSFER_WAIT: Duration = Duration::from_secs(20);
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
        let mut offset = 0;
        loop {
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

// Process-scoped identity for the private command socket. An instance id
// conveys no access and is unrelated to any network authentication token.
fn instance() -> Option<&'static str> {
    static ID: std::sync::OnceLock<Option<String>> = std::sync::OnceLock::new();
    ID.get_or_init(|| {
        let mut bytes = [0; 24];
        getrandom::fill(&mut bytes).ok()?;
        Some(protocol::base64(&bytes))
    })
    .as_deref()
}

pub fn refresh(host: &Host, request: &Map<String, Value>) -> Option<Value> {
    let path = request.get("path")?.as_str()?;
    let id = instance()?;
    if !allowed(path)
        || !files::markdown(Path::new(path))
        || request
            .get("instance")
            .is_some_and(|value| value.as_str() != Some(id))
    {
        return None;
    }
    let canonical = host.root.opened(Path::new(path), false).ok()?;
    if canonical.to_str()? != path {
        return None;
    }
    let snapshot = host.root.snapshot(&canonical).ok()?;
    if snapshot.text.len() > TEXT_MAX || snapshot.text.contains('\0') {
        return None;
    }
    let same = request.get("ifHash").and_then(Value::as_str) == Some(snapshot.hash.as_str());
    if request.get("checkOnly") == Some(&Value::Bool(true)) {
        return Some(json!({"v":VERSION,"instance":id,"path":path,"changed":!same}));
    }
    if same {
        Some(json!({"v":VERSION,"instance":id,"path":path,"unchanged":true}))
    } else {
        Some(json!({"v":VERSION,"instance":id,"path":path,"snapshot":snapshot}))
    }
}

// Only the adapter holds the previous state. Never include it in argv or
// hand the host's instance id or document hash to the rendering frame.
fn session(path: &str) -> Option<Vec<u8>> {
    if io::stdin().is_terminal() || !allowed(path) || !files::markdown(Path::new(path)) {
        return None;
    }
    let Line::Text(input) = protocol::read_line(&mut io::stdin().lock(), 32768).ok()? else {
        return None;
    };
    let state: Map<String, Value> = serde_json::from_slice(&input).ok()?;
    if state.get("v")?.as_u64()? != VERSION {
        return None;
    }
    let (previous, hash) = match (state.get("instance"), state.get("hash")) {
        (None, None) => (None, None),
        (Some(id), None) if state.get("path")?.as_str()? == path => (Some(id.as_str()?), None),
        (Some(id), Some(hash)) if state.get("path")?.as_str()? == path => {
            let hash = hash.as_str()?;
            if hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
                return None;
            }
            (Some(id.as_str()?), Some(hash))
        }
        _ => return None,
    };
    // A metadata check never advances the reader's accepted revision.
    let check = state.get("checkOnly") == Some(&Value::Bool(true));
    if check && hash.is_none() {
        return None;
    }
    let exchange = |mut fields: Map<String, Value>| {
        fields.insert("v".into(), json!(VERSION));
        fields.insert("op".into(), json!("refreshSnapshot"));
        if let Some(id) = previous {
            fields.insert("instance".into(), json!(id));
        }
        if check {
            fields.insert("checkOnly".into(), Value::Bool(true));
        }
        let socket = local::connect(&Value::Object(fields)).map_err(|_| ())?;
        socket
            .set_read_timeout(Some(local::COMMAND_WAIT))
            .map_err(|_| ())?;
        let Line::Text(bytes) =
            protocol::read_line(&mut BufReader::new(socket), 6 * TEXT_MAX + 65536)
                .map_err(|_| ())?
        else {
            return Err(());
        };
        let reply: Map<String, Value> = serde_json::from_slice(&bytes).map_err(|_| ())?;
        let id = reply.get("instance").and_then(Value::as_str).ok_or(())?;
        if reply.get("v") != Some(&json!(VERSION))
            || reply.get("path").and_then(Value::as_str) != Some(path)
            || reply.contains_key("error")
            || id.len() != 32
            || previous.is_some_and(|old| old != id)
        {
            return Err(());
        }
        Ok((id.to_owned(), reply))
    };
    if check {
        let (id, reply) = exchange(Map::from_iter([
            ("path".into(), json!(path)),
            ("ifHash".into(), json!(hash?)),
        ]))
        .ok()?;
        let changed = reply.get("changed")?.as_bool()?;
        return serde_json::to_vec(&json!({"v":VERSION,"instance":id,"changed":changed})).ok();
    }
    let mut instance = None;
    let result = sidelit_client::read_text(path, hash, |_, fields| {
        let (id, reply) = exchange(fields)?;
        instance = Some(id);
        Ok::<_, ()>(reply)
    })
    .ok()?;
    let id = instance?;
    let response = match result {
        Some(snapshot) if snapshot.text.len() <= TEXT_MAX && !snapshot.text.contains('\0') => {
            json!({"v":VERSION,"instance":id,"hash":snapshot.hash,"text":snapshot.text})
        }
        None => json!({"v":VERSION,"instance":id,"hash":hash?,"unchanged":true}),
        _ => return None,
    };
    serde_json::to_vec(&response).ok()
}

// Only the local issuer can name a document. The bb worker accepts a
// single-use ticket on stdin and has no API to choose a path.
struct Grant {
    path: String,
    expires: std::time::Instant,
    redeem_by: std::time::Instant,
}
type Tickets = std::sync::Mutex<std::collections::HashMap<String, Grant>>;
fn tickets() -> &'static Tickets {
    static TABLE: std::sync::OnceLock<Tickets> = std::sync::OnceLock::new();
    TABLE.get_or_init(Default::default)
}

fn valid_ticket(value: &str) -> bool {
    value.len() == 48 && value.bytes().all(|b| b.is_ascii_hexdigit())
}

pub fn ticket(host: &Host, request: &Map<String, Value>) -> Option<Value> {
    use std::time::Instant;
    let issue = request.get("op")?.as_str()? == "issueSnapshot";
    let grant = if issue {
        let now = Instant::now();
        Grant {
            path: request.get("path")?.as_str()?.to_owned(),
            expires: now + Duration::from_secs(600),
            // bb's default preview may consume the descriptor instead of Scorro.
            redeem_by: now + Duration::from_secs(30),
        }
    } else {
        let key = request.get("ticket")?.as_str()?;
        if !valid_ticket(key) {
            return None;
        }
        let mut grant = tickets().lock().ok()?.remove(key)?;
        if grant.redeem_by <= Instant::now() {
            return None;
        }
        grant.redeem_by = grant.expires;
        grant
    };
    let mut reply = refresh(host, &Map::from_iter([("path".into(), json!(grant.path))]))?;
    let mut random = [0; 24];
    getrandom::fill(&mut random).ok()?;
    let key = random
        .iter()
        .fold(String::with_capacity(48), |mut s, byte| {
            use std::fmt::Write;
            let _ = write!(s, "{byte:02x}");
            s
        });
    let mut table = tickets().lock().ok()?;
    let now = Instant::now();
    table.retain(|_, grant| grant.redeem_by > now);
    if grant.redeem_by <= now || table.len() >= 64 || table.contains_key(&key) {
        return None;
    }
    table.insert(key.clone(), grant);
    let mut result = json!({"v":VERSION,"ticket":key});
    if !issue {
        result["snapshot"] = reply.get_mut("snapshot")?.take();
    }
    Some(result)
}

fn exchange_ticket(path: Option<&str>) -> Option<Vec<u8>> {
    let request = if let Some(path) = path {
        json!({"v":VERSION,"op":"issueSnapshot","path":path})
    } else {
        if io::stdin().is_terminal() {
            return None;
        }
        let Line::Text(input) = protocol::read_line(&mut io::stdin().lock(), 64).ok()? else {
            return None;
        };
        let key = std::str::from_utf8(&input).ok()?;
        if !valid_ticket(key) {
            return None;
        }
        json!({"v":VERSION,"op":"redeemSnapshot","ticket":key})
    };
    let socket = local::connect(&request).ok()?;
    socket.set_read_timeout(Some(local::COMMAND_WAIT)).ok()?;
    let Line::Text(bytes) =
        protocol::read_line(&mut BufReader::new(socket), 6 * TEXT_MAX + 65536).ok()?
    else {
        return None;
    };
    let reply: Map<String, Value> = serde_json::from_slice(&bytes).ok()?;
    let key = reply.get("ticket")?.as_str()?;
    if reply.get("v") != Some(&json!(VERSION)) || !valid_ticket(key) {
        return None;
    }
    let mut result = json!({"v":VERSION,"ticket":key});
    if path.is_none() {
        let snapshot = sidelit_client::text_snapshot(reply)?;
        if snapshot.text.len() > TEXT_MAX || snapshot.text.contains('\0') {
            return None;
        }
        result["text"] = Value::String(snapshot.text);
    }
    serde_json::to_vec(&result).ok()
}

pub fn command(args: &[String]) -> i32 {
    if !io::stdout().is_terminal() {
        let bytes = match args {
            [separator, path] if separator == "--" => receive(path),
            [mode, separator, path] if mode == "--session" && separator == "--" => session(path),
            [mode, separator, path] if mode == "--issue" && separator == "--" => {
                exchange_ticket(Some(path))
            }
            [mode] if mode == "--redeem" => exchange_ticket(None),
            _ => None,
        };
        if let Some(bytes) = bytes {
            return if io::stdout().lock().write_all(&bytes).is_ok() {
                0
            } else {
                1
            };
        }
    }
    eprintln!("sidelit-host: no snapshot available. Check the running host, direct file path and output pipe.");
    1
}
