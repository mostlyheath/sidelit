//! Reviews an agent on this machine waits for (`sidelit review`). The command's request arrives on the private
//! socket; the host passes it to every connected client that takes reviews (`reviews` in its hello) as
//! `reviewRequest`, and to one that connects while it waits. The first verdict, `reviewVerdict`, goes back to the
//! waiting command and ends the review for every client; a no verdict, `reviewDone`, ends it for that client only,
//! and reaches the command when no client holds it any more. The host keeps nothing:
//! a review lives only as long as the command's connection and the app's, and is never put on the list of documents
//! waiting, since the agent would be blocked with no one to answer. Nothing about it reaches standard error.
use crate::{
    cli,
    protocol::{line, Host, Outbox, VERSION},
};
use serde_json::{json, Map, Value};
use std::{
    io::{BufRead, BufReader, Read, Write},
    os::unix::net::UnixStream,
    path::Path,
    sync::mpsc::{self, RecvTimeoutError},
    thread,
    time::{Duration, Instant},
};

/// Reviews waiting through this host at once.
pub const MAX_REVIEWS: usize = 20;
/// How long the host waits for the command to say it has the verdict.
const RECEIVED_WAIT: Duration = Duration::from_secs(5);
/// The command ends its own wait; the host gives it this long more before it withdraws the review itself.
const GRACE: Duration = Duration::from_secs(5);

/// Where the app's answer to its own message goes: its connection, and the id it gave.
pub struct Answer {
    pub out: Outbox,
    pub id: Value,
    /// The client's connection.
    pub conn: u64,
}

impl Answer {
    fn reply(&self, fields: Value) {
        let mut fields = fields;
        fields["v"] = json!(VERSION);
        fields["id"] = self.id.clone();
        self.out.send(line(fields));
    }

    pub fn reply_done(&self) {
        self.reply(json!({"done": true}));
    }

    pub fn error(&self, code: &str) {
        self.reply(json!({"error": {"code": code}}));
    }
}

/// What happens to a review while its command waits.
pub enum Event {
    Verdict {
        verdict: String,
        text: String,
        answer: Answer,
    },
    Done {
        why: &'static str,
        answer: Answer,
    },
    /// The app's connection ended.
    AppGone,
    /// The command's connection ended: it was killed, or gave up.
    CommandGone,
    /// The command has the verdict.
    Received,
}

/// The reasons an app may give for no verdict.
pub fn why(text: &str) -> Option<&'static str> {
    match text {
        "dismissed" => Some("dismissed"),
        "closed" => Some("closed"),
        "quit" => Some("quit"),
        "replaced" => Some("replaced"),
        _ => None,
    }
}

fn write(stream: &UnixStream, value: Value) -> bool {
    let mut writer = stream;
    writer.write_all(line(value).as_bytes()).is_ok()
}

/// Serves one review from the command's connection until it ends. `message` is the command's request.
pub fn serve(host: &Host, stream: UnixStream, message: &Map<String, Value>) {
    let failed = |code: &str| {
        write(&stream, json!({"v": VERSION, "error": {"code": code}}));
    };
    let Some(path) = message.get("path").and_then(Value::as_str) else {
        return failed("invalid");
    };
    let path = match host.root.document(Path::new(path), false) {
        Ok(path) => path,
        Err(code) => return failed(code.as_str()),
    };
    let from = match message.get("from") {
        None | Some(Value::Null) => None,
        Some(Value::String(from)) if cli::from_ok(from) => Some(from.trim().to_string()),
        Some(_) => return failed("invalid"),
    };
    let Some(timeout) = message
        .get("timeout")
        .and_then(Value::as_u64)
        .filter(|t| (cli::MIN_REVIEW_TIMEOUT..=cli::MAX_REVIEW_TIMEOUT).contains(t))
    else {
        return failed("invalid");
    };
    let (events, receive) = mpsc::channel();
    let key = match host.hub.review_request(
        json!({"path": path.to_string_lossy(), "from": from, "timeout": timeout}),
        events.clone(),
    ) {
        Ok(key) => key,
        Err(code) => return failed(code),
    };
    if !write(&stream, json!({"v": VERSION, "queued": true})) {
        host.hub.withdraw_review(&key, "withdrawn");
        return;
    }
    // The command says only that it has the verdict; anything else, or the end, is the command gone.
    if let Ok(reader) = stream.try_clone() {
        let events = events.clone();
        thread::spawn(move || {
            let mut lines = BufReader::new(reader.take(64 * 1024));
            let mut text = String::new();
            while matches!(lines.read_line(&mut text), Ok(n) if n > 0) {
                if serde_json::from_str::<Value>(text.trim())
                    .is_ok_and(|v| v.get("received") == Some(&json!(true)))
                {
                    let _ = events.send(Event::Received);
                }
                text.clear();
            }
            let _ = events.send(Event::CommandGone);
        });
    }
    drop(events);
    let deadline = Instant::now() + Duration::from_secs(timeout) + GRACE;
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        match receive.recv_timeout(left) {
            Ok(Event::Verdict {
                verdict,
                text,
                answer,
            }) => {
                let sent = write(
                    &stream,
                    json!({"v": VERSION, "verdict": verdict, "text": text}),
                );
                let received = sent && received(&receive);
                if received {
                    answer.reply(json!({"delivered": true}));
                    // Every other client that holds it is told it was answered, so its bar goes.
                    host.hub.close_review(&key, Some(answer.conn), "answered");
                } else {
                    answer.error("withdrawn");
                    host.hub.withdraw_review(&key, "withdrawn");
                }
                break;
            }
            Ok(Event::Done { why, answer }) => {
                write(&stream, json!({"v": VERSION, "none": why}));
                answer.reply_done();
                host.hub.close_review(&key, Some(answer.conn), "withdrawn");
                break;
            }
            Ok(Event::AppGone) => {
                write(&stream, json!({"v": VERSION, "none": "lost"}));
                break;
            }
            Ok(Event::CommandGone) | Err(RecvTimeoutError::Disconnected) => {
                host.hub.withdraw_review(&key, "withdrawn");
                break;
            }
            Ok(Event::Received) => {}
            Err(RecvTimeoutError::Timeout) => {
                write(&stream, json!({"v": VERSION, "none": "timeout"}));
                host.hub.withdraw_review(&key, "timeout");
                break;
            }
        }
    }
    let _ = stream.shutdown(std::net::Shutdown::Both);
}

/// Waits for the command to say it has the verdict.
fn received(receive: &mpsc::Receiver<Event>) -> bool {
    let until = Instant::now() + RECEIVED_WAIT;
    loop {
        match receive.recv_timeout(until.saturating_duration_since(Instant::now())) {
            Ok(Event::Received) => return true,
            Ok(Event::Verdict { answer, .. } | Event::Done { answer, .. }) => {
                answer.error("no_review")
            }
            Ok(Event::AppGone) => {}
            _ => return false,
        }
    }
}
