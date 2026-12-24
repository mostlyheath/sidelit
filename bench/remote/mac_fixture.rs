// Only copied into disposable desktop-test builds by mac_prepare.py.
// Substitute transport discovery alone. Host grants and reads use normal IPC.
use super::{Endpoint, Failure, Local, Reach, Remote};
use serde_json::Value;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

struct Loopback {
    port: u16,
    token: String,
}

impl Reach for Loopback {
    fn reach(&self, machine: &str, _: Option<Endpoint>) -> Result<Endpoint, Failure> {
        if machine != "fixture" {
            return Err(Failure::Retry("Unknown benchmark machine".into()));
        }
        Ok(Endpoint {
            local: Local::Port(self.port),
            remote: self.port,
            token: self.token.clone(),
            forward: None,
        })
    }
}

pub(super) fn remote() -> Remote {
    let raw = std::env::var("SIDELIT_PDF_BENCH").expect("Missing benchmark endpoint");
    let host: Value = serde_json::from_str(&raw).expect("Invalid benchmark endpoint");
    let port = u16::try_from(host["port"].as_u64().unwrap()).unwrap();
    let token = host["token"].as_str().unwrap().to_owned();
    assert!(port > 0 && token.len() == 64 && token.bytes().all(|b| b.is_ascii_hexdigit()));
    Remote::with_store(
        Arc::new(Loopback { port, token }),
        Box::new(|| Ok(vec!["fixture".into()])),
        None,
    )
}

// Only numeric observations. No paths, tokens, revisions or PDF contents.
static REPLIES: Mutex<Vec<[u64; 3]>> = Mutex::new(Vec::new());

pub(super) fn received(reply: &serde_json::Map<String, Value>) {
    let mut rows = REPLIES.lock().unwrap();
    if rows.len() < 4096 {
        rows.push([
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_millis() as u64,
            reply["offset"].as_u64().unwrap(),
            reply["size"].as_u64().unwrap(),
        ]);
    }
}

#[tauri::command]
pub fn benchmark_replies() -> Vec<[u64; 3]> {
    std::mem::take(&mut *REPLIES.lock().unwrap())
}

// Run in an isolated test process with the same temporary host as the Mac driver.
#[test]
#[ignore = "requires the private benchmark host"]
fn measure_fixture_link() {
    use super::support::Window;
    let remote = Remote::default();
    let window = Arc::new(Window::default());
    remote.attach(window.clone());
    remote.0.connect("fixture").unwrap();
    window.connected("fixture");
    println!("fixture-ready");
    for _ in 0..200 {
        let path = window
            .queued
            .lock()
            .unwrap()
            .first()
            .map(|request| request.path.clone());
        if let Some(path) = path {
            let data = remote.0.pdf(path.to_str().unwrap()).unwrap();
            let replies = benchmark_replies();
            assert_eq!(replies.len(), data.len().div_ceil(1024 * 1024));
            assert!(benchmark_replies().is_empty());
            println!(
                "fixture-replies {}",
                serde_json::to_string(&replies).unwrap()
            );
            remote.shutdown();
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    panic!("Handoff missing");
}
