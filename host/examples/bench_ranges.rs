//! Test-only driver for bench/remote. One generated PDF, one stdio host.
//! stdin carries aligned offsets, stdout carries the revision and raw bytes.
use serde_json::{json, Map, Value};
use sidelit_client::pdf::{Ranges, PDF_CHUNK};
use std::{
    io::{self, BufRead, BufReader, Read, Write},
    path::Path,
    process::{Child, Command, Stdio},
};

fn session(child: &mut Child, path: &str) -> Option<()> {
    let mut writer = child.stdin.take()?;
    let mut replies = BufReader::new(child.stdout.take()?);
    let mut id = 0u64;
    let mut call = |mut request: Value| -> Option<Map<String, Value>> {
        id += 1;
        request["v"] = json!(1);
        request["id"] = json!(id);
        writeln!(writer, "{request}").ok()?;
        let mut line = Vec::new();
        replies
            .by_ref()
            .take((2 * PDF_CHUNK) as u64)
            .read_until(b'\n', &mut line)
            .ok()?;
        if line.last() != Some(&b'\n') {
            return None;
        }
        let reply: Map<String, Value> = serde_json::from_slice(&line).ok()?;
        (reply.get("v")? == 1
            && reply.get("id")? == id
            && !reply.contains_key("op")
            && !reply.contains_key("error"))
        .then_some(reply)
    };
    let hello = call(json!({"op":"hello","client":"range-benchmark","capabilities":["pdfFiles"]}))?;
    if !hello
        .get("capabilities")?
        .as_array()?
        .contains(&json!("pdfFiles"))
    {
        return None;
    }
    let mut out = io::stdout().lock();
    out.write_all(b"ready").ok()?;
    out.flush().ok()?;
    let mut input = io::stdin().lock().lines();
    if input.next()?.ok()? != "0" {
        return None;
    }
    // The isolated host and fixed fixture are the entire test grant.
    let (mut reader, first) = Ranges::open(
        path,
        |offset| call(json!({"op":"pdfChunk","path":path,"offset":offset})).ok_or(()),
        || Ok(()),
    )
    .ok()?;
    out.write_all(reader.revision().as_bytes()).ok()?;
    out.write_all(&first).ok()?;
    out.flush().ok()?;
    drop(first);
    for line in input {
        let offset = line.ok()?.parse::<usize>().ok()?;
        let end = reader.size().min(offset.checked_add(PDF_CHUNK)?);
        let bytes = reader.read(offset..end).ok()?;
        out.write_all(&bytes).ok()?;
        out.flush().ok()?;
    }
    Some(())
}

fn run() -> Option<()> {
    let root = Path::new(&std::env::var_os("SCORRO_BENCH_ROOT")?)
        .canonicalize()
        .ok()?;
    let file = root.join("sample.pdf");
    let path = file.to_str()?;
    let binary = std::env::current_exe()
        .ok()?
        .parent()?
        .parent()?
        .join("sidelit-host");
    let private = tempfile::tempdir().ok()?;
    let mut child = Command::new(binary)
        .env("HOME", private.path())
        .env("XDG_RUNTIME_DIR", private.path())
        .env("XDG_STATE_HOME", private.path())
        .args(["serve", "--stdio", "--root"])
        .arg(root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .ok()?;
    let result = session(&mut child, path);
    let _ = child.kill();
    let _ = child.wait();
    result
}

fn main() -> std::process::ExitCode {
    if run().is_some() {
        std::process::ExitCode::SUCCESS
    } else {
        std::process::ExitCode::FAILURE
    }
}
