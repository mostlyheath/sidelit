//! The Sidelit host: a headless process that serves the documents on its machine to a Sidelit
//! client, read only, and passes the client's requests about them to a Pi session of the same
//! user on this machine, or to a Claude Code session of theirs through its hooks. One binary under two names. Run as `sidelit-host serve`, it
//! serves Markdown under a root; run as `sidelit` (a link to the same file), it is the machine's
//! command for agents and hands a document to the connected app, as the app's own command does.
//! The protocol is in docs/host-protocol.md. Nothing here writes a document, and nothing writes
//! document or request text, names, or paths to standard error.
#[allow(dead_code)]
#[path = "../../src-tauri/src/agent_types.rs"]
mod agent_types;
mod claude;
#[allow(dead_code)]
#[path = "../../src-tauri/src/claude_link.rs"]
mod claude_link;
#[allow(dead_code)]
#[path = "../../src-tauri/src/claude_sessions.rs"]
mod claude_sessions;
#[allow(dead_code)]
#[path = "../../src-tauri/src/cli.rs"]
mod cli;
#[cfg(test)]
mod compat;
mod detach;
#[allow(dead_code)]
#[path = "../../src-tauri/src/files.rs"]
mod files;
#[allow(dead_code)]
#[path = "../../src-tauri/src/hooks.rs"]
mod hooks;
mod inbox;
mod local;
mod paths;
mod pi;
#[allow(dead_code)]
#[path = "../../src-tauri/src/pi_link.rs"]
mod pi_link;
mod protocol;
mod reviews;
mod setup;
mod snapshot;
mod tailnet;
mod tailscaled;
mod waiting;
mod watch;

use protocol::{Host, Hub};
use serde_json::{json, Value};
use std::{
    env,
    io::{self, Write},
    net::{SocketAddr, TcpListener, TcpStream},
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc,
    },
    thread,
    time::Duration,
};

// The app's command uses 2 for an invalid request and 1 when the app did not take it.
const USAGE: i32 = 2;
const NOT_OPENED: i32 = 1;
const MAX_CONNECTIONS: usize = 8;
const HELLO_WAIT: Duration = Duration::from_secs(10);
const WRITE_WAIT: Duration = Duration::from_secs(30);
// How long a start in the background waits for another that holds the start lock.
const START_WAIT: Duration = Duration::from_secs(2);

const COMMAND_HELP: &str =
    "Sidelit: opens a Markdown, PDF, code, or text file on this machine in a connected Sidelit app, read only.

Usage: sidelit --clients
       sidelit send --to LABEL [--title TEXT] [--find TEXT] [--note TEXT] [--key KEY] [--json] -- PATH
       sidelit send --status DELIVERY [--json]
       sidelit [--to ID] [--source] [--then] [--find TEXT [--note TEXT]]... -- PATH
       sidelit review [--from NAME] [--timeout SECONDS] [--json] -- PATH
       sidelit --help
       sidelit --version

PATH is a file inside the Sidelit host's root, relative to your current directory: Markdown (.md,
.markdown), a PDF up to 64 MiB (without flags), or another UTF-8 file up to 16 MiB, such as code,
which opens as plain text. HTML and MDX do not open from this machine, and neither do keys,
credentials, and .env files.
The command returns once the app has queued the request, not after anyone reads it.
--clients prints JSON with connection IDs and optional self-reported labels. Use --to ID first
to select one live connection. IDs expire on disconnect. Targeted requests are never kept or rerouted.
send queues a private Markdown snapshot (up to 4,194,304 UTF-16 units) for one paired inbox.
To open a file named send, use sidelit -- send.
Use sidelit-host devices for labels. Repeat with the same --key and payload for safe retries.
--status reports the last acknowledgment. Even opened does not imply someone read it.
For untargeted requests with no app connected, or none that answers, the running Sidelit host keeps the request and says
so: the app lists it when it next connects, and nothing opens by itself. Each file is listed once.
Exit codes: 0 queued or kept, 1 not opened or kept (no Sidelit host running, the app refused
it or is too old for a code file, or no answer), 2 invalid request.

review hands PATH, a Markdown file, to the connected app and waits until the person gives one verdict: exit 0 with
the review on standard output (Markdown whose first line is # Review: approved or # Review:
changes requested; one JSON line with --json), 1 with no verdict (dismissed, closed, timed out,
no app connected, or an app or host too old), 2 for an invalid request. A review is never kept
for later. --from names who waits (up to 40 characters); --timeout is 5 to 86400 seconds, 3600
by default. Run it once and wait; no verdict is not approval.

hook claude-code is Claude Code's plan hook, which sidelit-host setup --claude-hook adds: it reads
Claude Code's PermissionRequest for ExitPlanMode on standard input, asks for your verdict on the
plan, and prints a decision only for Approve or Send back with notes. Anything else prints nothing,
so Claude Code asks you itself. It is also the hook sidelit-host setup --claude-requests adds, which
waits in a Claude Code session for a request you send from Sidelit: exit 2 with only that request
on standard error to hand it to Claude Code, and 0 with nothing otherwise.";

const HOST_HELP: &str =
    "Sidelit host: serves the Markdown on this machine to a Sidelit app, read only, and passes the
app's requests about it to a Pi or Claude Code session of yours on this machine. It never writes a
document.

Usage: sidelit-host serve [--root DIR] (--listen 127.0.0.1:0 | --stdio)
       sidelit-host serve --detach [--root DIR] --listen 127.0.0.1:0
       sidelit-host listening
       sidelit-host snapshot -- ABSOLUTE_PATH
       sidelit-host snapshot --session -- ABSOLUTE_MARKDOWN_PATH
       sidelit-host stop
       sidelit-host setup [--dry-run] [--json]
       sidelit-host setup --tailnet [--owner-id=NUMBER | --remove] [--dry-run] [--json]
       sidelit-host pair
       sidelit-host devices
       sidelit-host unpair LABEL
       sidelit-host setup --claude-hook [--remove] [--dry-run] [--json]
       sidelit-host setup --claude-requests [--remove] [--dry-run] [--json]
       sidelit-host doctor [--json]
       sidelit-host --help
       sidelit-host --version

serve      serves documents. The Sidelit app starts it; you do not need to.
           With --detach it runs in the background, apart from the terminal, and the command
           returns once it has; it refuses, with exit 1, while a listening host runs. Stop it with
           sidelit-host stop; doctor gives its process id.
listening  prints the port and token of the host this machine's sidelit command reaches.
           The Sidelit app asks this when it connects.
stop       stops that host, the one process listening on this machine's private socket, and
           a host started with --detach that the socket no longer reaches, and nothing else.
           The Sidelit app starts a host again when it next connects.
setup      installs the Sidelit agent skill in ~/.agents/skills/sidelit (Codex, Pi) and, when
           ~/.claude exists, ~/.claude/skills/sidelit (Claude Code), and the Pi extension in
           Pi's agent folder (PI_CODING_AGENT_DIR, or ~/.pi/agent) when there is one, keeping a
           custom one of each. It changes nothing else. Exit 1 when a custom one was kept.
           With --claude-hook it only adds one entry to Claude Code's settings.json
           (CLAUDE_CONFIG_DIR, or ~/.claude) so an agent's plan opens in Sidelit for your
           verdict, and --remove takes it out. Off unless you choose it. Exit 1 when
           settings.json was left alone.
           With --claude-requests it only adds five entries there (SessionStart, Stop,
           UserPromptSubmit, StopFailure, SessionEnd) so a Claude Code session running on
           this machine can take a request you send from Sidelit about a document here, and
           --remove takes them out. Off unless you choose it, and separate from the plan
           hook. Nothing is typed into a terminal.
           With --tailnet it turns the opt-in tailnet listener on, or with --remove off, forgetting
           every paired device. Off unless you choose it; Linux only for now. On a tagged
           server, pin your numeric Tailscale user ID with --owner-id=NUMBER. Only your own
           untagged devices can pair. Remove access before changing the owner.
pair       prints a one-time code, valid for 10 minutes, with this machine's tailnet name and the
           port, to pair a device or an inbox-only reader. Needs the tailnet listener on and a host running.
devices    lists the paired devices. unpair LABEL removes one and ends its connections.
doctor     says whether a host is running, whether an app is connected, how many documents
           are waiting for one, where the sidelit links point, whether the skill and the Pi
           extension are installed, how many Pi sessions run here, and whether Claude Code's
           plan hook and requests to Claude Code are on. Read only. Exit 0 when an app is
           connected.

The same file, run under the name sidelit, is the command that opens a document.
The protocol is described in docs/host-protocol.md in Sidelit's repository.";

fn main() {
    // Claude Code's hook first, by either name, before the words are read as UTF-8. It exits 2 only as a waiter
    // delivering one request the person sent; the plan hook never does.
    let words: Vec<std::ffi::OsString> = env::args_os().skip(1).collect();
    if hooks::is_hook(&words) {
        hooks::quiet_panics();
        std::process::exit(hook(&words[1..]));
    }
    // env::args would panic on an argument that is not UTF-8, and print it.
    let Some(args) = env::args_os()
        .skip(1)
        .map(|a| a.into_string().ok())
        .collect::<Option<Vec<String>>>()
    else {
        eprintln!("sidelit: arguments must be UTF-8");
        std::process::exit(USAGE);
    };
    // The name it was started with decides what it is.
    let opener = env::args_os()
        .next()
        .map(PathBuf::from)
        .and_then(|p| p.file_name().map(|n| n == "sidelit"))
        .unwrap_or(false);
    let first = args.first().map(String::as_str);
    let code = match first {
        Some("--version") if args.len() == 1 => {
            println!("Sidelit {} host", env!("CARGO_PKG_VERSION"));
            0
        }
        Some("--help" | "-h") if args.len() == 1 => {
            println!("{}", if opener { COMMAND_HELP } else { HOST_HELP });
            0
        }
        _ if opener => match first {
            Some(name @ ("setup" | "doctor" | "sessions")) => {
                eprintln!("sidelit: {name} is not available on this machine; see sidelit-host --help. Use -- before a path named {name}.");
                USAGE
            }
            Some("review") => review(&args),
            Some("send") => inbox::command(&args[1..]),
            _ => command(&args),
        },
        Some("serve") => serve(&args[1..]),
        Some("snapshot") => snapshot::command(&args[1..]),
        Some("listening") if args.len() == 1 => listening(),
        Some("setup") => setup::setup(&args[1..]),
        Some("doctor") => setup::doctor(&args[1..]),
        Some("stop") => stop(&args[1..]),
        Some("pair") if args.len() == 1 => tailnet::pair(),
        Some("devices") if args.len() == 1 => tailnet::devices(),
        Some("unpair") if args.len() == 2 => tailnet::unpair(&args[1]),
        _ => usage("use sidelit-host serve, listening, stop, pair, devices, unpair, setup, or doctor (see --help), or run it as sidelit to open a document"),
    };
    std::process::exit(code);
}

fn hostname() -> String {
    let mut buf = [0u8; 256];
    if unsafe { libc::gethostname(buf.as_mut_ptr().cast(), buf.len()) } != 0 {
        return "this machine".into();
    }
    let end = buf.iter().position(|&b| b == 0).unwrap_or(buf.len());
    String::from_utf8_lossy(&buf[..end]).into_owned()
}

const PAGES: &str =
    "sidelit: HTML and MDX files do not open from this machine; Markdown, code, and text files do";
const WITHHELD: &str =
    "sidelit: the Sidelit host does not serve keys, credentials, or .env files; nothing was opened";

fn command(args: &[String]) -> i32 {
    if args.first().is_some_and(|arg| arg == "--clients") && args.len() == 1 {
        if let local::Outcome::Answer(answer) =
            local::send(&json!({"v":protocol::VERSION,"op":"clients"}))
        {
            if answer["v"] == protocol::VERSION && answer["clients"].is_array() {
                println!("{answer}");
                return 0;
            }
        }
        eprintln!("sidelit: listing clients requires a running host with targeting support");
        return NOT_OPENED;
    }
    let (target, args) = match args {
        [flag, id, rest @ ..] if flag == "--to" && protocol::valid_target(id) => (Some(id), rest),
        [flag, ..] if flag == "--to" => {
            eprintln!("sidelit: use --to with a live ID from sidelit --clients");
            return USAGE;
        }
        _ => (None, args),
    };
    let cwd = env::current_dir().unwrap_or_else(|_| PathBuf::from("/"));
    let request = match cli::parse(args, &cwd) {
        Ok(Some(request)) => request,
        Ok(None) => {
            eprintln!("sidelit: give the file to open, after --. Use --help.");
            return USAGE;
        }
        // The parser's own messages are fixed text, except when the path cannot be resolved,
        // where it names the path. Paths always start with `/` here, since cwd is absolute.
        Err(error) if error.starts_with('/') => {
            eprintln!("sidelit: the file does not exist or cannot be read");
            return USAGE;
        }
        // It also repeats an unknown option, which may be a file name that starts with a dash.
        Err(error) if error.starts_with("Unknown option") => {
            eprintln!("sidelit: unknown option; put -- before a file name that starts with a dash. Use --help.");
            return USAGE;
        }
        Err(error) => {
            eprintln!("sidelit: {error}");
            return USAGE;
        }
    };
    if request.directory {
        eprintln!("sidelit: opening a folder from this machine is not supported yet; give a file");
        return USAGE;
    }
    if request.path.to_str().is_none() {
        eprintln!("sidelit: the Sidelit host cannot open this file; nothing was opened");
        return USAGE;
    }
    let pdf = files::pdf(&request.path);
    if pdf && (request.source || request.append || !request.stops.is_empty()) {
        eprintln!("sidelit: open a PDF without --source, --find or --then");
        return USAGE;
    }
    // Remote HTML and MDX must never reach the page renderer.
    if !files::markdown(&request.path) && !files::plain_text(&request.path) {
        eprintln!("{PAGES}");
        return USAGE;
    }
    if !files::markdown(&request.path) && paths::secret(&request.path) {
        eprintln!("{WITHHELD}");
        return USAGE;
    }
    let mut message = json!({
        "v": protocol::VERSION,
        "op": "open",
        "path": request.path.to_string_lossy(),
        "source": request.source,
        "stops": request.stops,
        "append": request.append,
    });
    if let Some(id) = target {
        message["op"] = json!("openTarget");
        message["target"] = json!(id);
    }
    let not_connected = || {
        eprintln!(
            "sidelit: no Sidelit app is connected to {}; nothing was opened",
            hostname()
        );
        NOT_OPENED
    };
    let answer = match local::send(&message) {
        local::Outcome::Answer(answer) => answer,
        local::Outcome::NoHost => return not_connected(),
        local::Outcome::NotPrivate => {
            eprintln!(
                "sidelit: the Sidelit host's socket folder is not private to you; nothing was opened"
            );
            return NOT_OPENED;
        }
        local::Outcome::NoAnswer => {
            eprintln!(
                "sidelit: the Sidelit host did not answer in time; the request may not have been opened"
            );
            return NOT_OPENED;
        }
    };
    if answer.get("queued") == Some(&Value::Bool(true)) {
        return 0;
    }
    // Kept by the host for the app's list. Said on standard error, as every other line of the
    // command's own, and never with the file's name.
    if answer.get("kept") == Some(&Value::Bool(true)) {
        if answer["because"] == "no_answer" {
            eprintln!(
                "sidelit: the Sidelit app did not answer in time; kept in case it was not opened"
            );
        } else {
            eprintln!(
                "sidelit: no Sidelit app is connected to {}; kept for when one connects",
                hostname()
            );
        }
        return 0;
    }
    match answer["error"]["code"].as_str().unwrap_or("") {
        "not_connected" => not_connected(),
        "target_unavailable" => {
            eprintln!(
                "sidelit: that client is unavailable. Check sidelit --clients. Nothing was kept."
            );
            NOT_OPENED
        }
        "target_uncertain" => {
            eprintln!("sidelit: that client may have received the request. Nothing was kept. Check before retrying.");
            NOT_OPENED
        }
        "bad_request" if target.is_some() => {
            eprintln!("sidelit: targeted open was rejected. Check sidelit --clients and the host version.");
            NOT_OPENED
        }
        "denied" => {
            eprintln!(
                "sidelit: the file is outside the folder the Sidelit host serves; nothing was opened"
            );
            USAGE
        }
        "not_found" => {
            eprintln!("sidelit: the file does not exist or cannot be read");
            USAGE
        }
        "not_supported" | "bad_request" => {
            eprintln!("sidelit: the Sidelit host cannot open this file; nothing was opened");
            USAGE
        }
        "withheld" => {
            eprintln!("{WITHHELD}");
            USAGE
        }
        "app_too_old" if pdf => {
            eprintln!("sidelit: update the connected Sidelit app to open remote PDFs. Nothing was opened or kept.");
            NOT_OPENED
        }
        "not_text" if pdf => {
            eprintln!("sidelit: update sidelit-host and restart it to open remote PDFs.");
            NOT_OPENED
        }
        "too_large" if pdf => {
            eprintln!(
                "sidelit: PDFs must be at most 64 MiB. Older hosts may need an update and restart."
            );
            USAGE
        }
        "not_text" => {
            eprintln!("sidelit: the file is not UTF-8 text; nothing was opened");
            USAGE
        }
        "too_large" => {
            eprintln!("sidelit: the file is larger than 16 MiB; nothing was opened");
            USAGE
        }
        "app_too_old" => {
            eprintln!(
                "sidelit: the connected Sidelit app is too old to open code and text files from this machine; nothing was opened or kept"
            );
            NOT_OPENED
        }
        "refused" => {
            eprintln!("sidelit: the Sidelit app did not accept the request; nothing was opened");
            NOT_OPENED
        }
        _ => {
            eprintln!("sidelit: the Sidelit app did not answer in time; the request may not have been opened");
            NOT_OPENED
        }
    }
}

/// `sidelit review`: hands the document to the connected app through the host and waits for the one verdict.
fn review(args: &[String]) -> i32 {
    let cwd = env::current_dir().unwrap_or_else(|_| PathBuf::from("/"));
    match cli::parse_review(&args[1..], &cwd) {
        Ok(review) => cli::report(&run_review(&review), review.json),
        Err(error) => cli::report(&cli::Outcome::Invalid(error), false),
    }
}

/// The review itself, for `sidelit review` and for an agent's hook.
fn run_review(review: &cli::Review) -> cli::Outcome {
    use cli::Outcome;
    if files::snapshot(&review.path).is_err() {
        return Outcome::Invalid("the file is not UTF-8 text, or is too large to review".into());
    }
    let deadline = std::time::Instant::now() + Duration::from_secs(review.timeout);
    let no_verdict = |why: &str| Outcome::NoVerdict(why.to_string());
    let message = json!({
        "v": protocol::VERSION,
        "op": "review",
        "path": review.path.to_string_lossy(),
        "from": review.from,
        "timeout": review.timeout,
    });
    let stream = match local::connect(&message) {
        Ok(stream) => stream,
        Err(local::Outcome::NotPrivate) => return no_verdict("not_private"),
        Err(_) => return no_verdict("not_connected"),
    };
    let mut reader = io::BufReader::new(&stream);
    let mut read = |wait: Duration| -> Result<Value, &'static str> {
        if wait.is_zero() {
            return Err("timeout");
        }
        // macOS refuses a timeout on a socket whose other end has closed. What it sent is still there to read, so
        // read without waiting: that is an answer or an end, never a timeout.
        if stream.set_read_timeout(Some(wait)).is_err() && stream.set_nonblocking(true).is_err() {
            return Err("timeout");
        }
        match protocol::read_line(&mut reader, cli::MAX_REVIEW_LINE) {
            Ok(protocol::Line::Text(text)) => Ok(serde_json::from_slice(&text).unwrap_or_default()),
            Ok(_) => Err("quit"),
            Err(error)
                if matches!(
                    error.kind(),
                    io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut
                ) =>
            {
                Err("timeout")
            }
            Err(_) => Err("quit"),
        }
    };
    // The host answers once the app has queued the review, or refused it, within its own wait, and never past the
    // review's own deadline.
    let left = deadline.saturating_duration_since(std::time::Instant::now());
    let first = match read((local::COMMAND_WAIT + protocol::ACK_WAIT).min(left)) {
        Ok(first) => first,
        Err("timeout") if std::time::Instant::now() >= deadline => return no_verdict("timeout"),
        Err("timeout") => return no_verdict("no_answer"),
        Err(_) => return no_verdict("not_connected"),
    };
    if first.get("queued") != Some(&Value::Bool(true)) {
        return match first["error"]["code"].as_str().unwrap_or("") {
            // A host from before reviews refuses an op it does not know.
            "bad_request" => no_verdict("host_too_old"),
            "denied" => Outcome::Invalid(
                "the file is outside the folder the Sidelit host serves; nothing was opened".into(),
            ),
            "not_found" => Outcome::Invalid("the file does not exist or cannot be read".into()),
            "not_supported" | "invalid" => Outcome::Invalid(
                "the Sidelit host cannot open this file; nothing was opened".into(),
            ),
            code @ ("not_connected" | "reviews_unsupported" | "too_many" | "no_answer") => {
                no_verdict(code)
            }
            _ => no_verdict("refused"),
        };
    }
    let message = match read(deadline.saturating_duration_since(std::time::Instant::now())) {
        Ok(message) => message,
        Err(why) => return no_verdict(why),
    };
    let verdict = message["verdict"].as_str().unwrap_or("");
    let text = message["text"].as_str().unwrap_or("");
    if cli::verdict_ok(verdict, text) {
        let received = protocol::line(json!({"v": protocol::VERSION, "received": true}));
        let _ = (&stream).write_all(received.as_bytes());
        return Outcome::Verdict {
            verdict: verdict.to_string(),
            text: text.to_string(),
        };
    }
    no_verdict(message["none"].as_str().unwrap_or("quit"))
}

/// `sidelit hook …` or `sidelit-host hook …`, with the words after `hook`: Claude Code's PermissionRequest hook for
/// ExitPlanMode, through this machine's host. It prints a decision only for the person's verdict, and exits 0 or 1;
/// see `hooks.rs` in the app's sources. When setup found no `sidelit` link, the entry runs `sidelit-host`. Given one
/// of the events of requests from Sidelit, it is the request hook, as on the app's Mac (`claude_link.rs`): a waiter
/// on `SessionStart` and `Stop` that exits 2 only to hand over one request the person sent, with only its prompt on
/// standard error, and 0 with nothing in every other case.
fn hook(args: &[std::ffi::OsString]) -> i32 {
    let home = env::var_os("HOME")
        .map(PathBuf::from)
        .filter(|home| home.is_absolute());
    hooks::command(args, home.as_deref(), |path| {
        let args = hooks::review_args(path);
        match cli::parse_review(&args[1..], std::path::Path::new("/")) {
            Ok(review) => run_review(&review),
            Err(error) => cli::Outcome::Invalid(error),
        }
    })
}

enum Transport {
    Listen(SocketAddr),
    Stdio,
}

const SERVE_USAGE: &str =
    "use sidelit-host serve [--detach] [--root DIR] (--listen 127.0.0.1:0 | --stdio)";

fn serve(args: &[String]) -> i32 {
    let mut root = None;
    let mut transport = None;
    let mut detach = false;
    let mut args = args.iter();
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--root" if root.is_none() => match args.next() {
                Some(dir) => root = Some(PathBuf::from(dir)),
                None => return usage("--root needs a folder"),
            },
            "--listen" if transport.is_none() => {
                let Some(address) = args.next().and_then(|a| a.parse::<SocketAddr>().ok()) else {
                    return usage("--listen needs an address such as 127.0.0.1:0");
                };
                if !address.ip().is_loopback() {
                    return usage("the Sidelit host listens only on a loopback address");
                }
                transport = Some(Transport::Listen(address));
            }
            "--stdio" if transport.is_none() => transport = Some(Transport::Stdio),
            "--detach" if !detach => detach = true,
            _ => return usage(SERVE_USAGE),
        }
    }
    let Some(transport) = transport else {
        return usage("choose --listen 127.0.0.1:0 or --stdio");
    };
    if detach && matches!(transport, Transport::Stdio) {
        return usage("--detach serves only with --listen, never on standard input and output");
    }
    let Some(root) = root.or_else(|| env::var_os("HOME").map(PathBuf::from)) else {
        return usage("give --root, since HOME is not set");
    };
    let root = match paths::Root::new(&root) {
        Ok(root) => root,
        Err(error) => return usage(&error),
    };
    // A host in the background that took the socket over from one the app can reach would leave that one running
    // unseen. Any other holder (a host on standard input and output, one that does not answer) the app cannot use,
    // so the socket is taken over as plain `serve` takes it.
    // Held until this process ends: in the background, by the host for its life.
    let _start_lock = if detach {
        match local::start_lock(START_WAIT) {
            local::Started::Locked(file) => Some(file),
            local::Started::Busy => {
                eprintln!("sidelit-host: a Sidelit host is already starting or running on this machine; nothing was started");
                return NOT_OPENED;
            }
            local::Started::Failed(reason) => {
                eprintln!("sidelit-host: {reason}; nothing was started");
                return NOT_OPENED;
            }
        }
    } else {
        None
    };
    if detach && listening_host() {
        eprintln!(
            "sidelit-host: a Sidelit host is already running on this machine; nothing was started"
        );
        return NOT_OPENED;
    }
    let token = match transport {
        Transport::Listen(_) => {
            let mut bytes = [0u8; 32];
            if getrandom::fill(&mut bytes).is_err() {
                eprintln!("sidelit-host: the system's random generator is not available");
                return NOT_OPENED;
            }
            Some(bytes.iter().map(|b| format!("{b:02x}")).collect::<String>())
        }
        Transport::Stdio => None,
    };
    // Listen before taking the socket over, so a host that cannot start leaves the last one be.
    let listener = match transport {
        Transport::Listen(address) => match TcpListener::bind(address) {
            Ok(listener) => Some(listener),
            Err(_) => {
                eprintln!("sidelit-host: cannot listen on that address");
                return NOT_OPENED;
            }
        },
        Transport::Stdio => None,
    };
    let port = listener
        .as_ref()
        .and_then(|l| l.local_addr().ok())
        .map(|a| a.port());
    // In the background the host binds its socket itself, before the command returns, so a question asked the
    // moment it has returned waits for the host's answer. No thread has started yet.
    let bound = if detach {
        use std::os::unix::io::AsRawFd;
        // Every descriptor the host goes on with; the child closes every other it inherited.
        let keep: Vec<i32> = [
            listener.as_ref().map(|l| l.as_raw_fd()),
            _start_lock.as_ref().map(|f| f.as_raw_fd()),
            Some(root.fd()),
        ]
        .into_iter()
        .flatten()
        .collect();
        let lock = _start_lock.as_ref().map_or(-1, |f| f.as_raw_fd());
        match detach::detach(&keep, lock) {
            Ok(bound) => Some(Arc::new(bound)),
            Err(reason) => {
                eprintln!("sidelit-host: {reason}; nothing was started");
                return NOT_OPENED;
            }
        }
    } else {
        // Without its socket the host still serves the app; only the command cannot reach it.
        match local::bind() {
            Ok(bound) => Some(Arc::new(bound)),
            Err(reason) => {
                eprintln!(
                    "sidelit-host: {reason}; the sidelit command on this machine cannot reach this host"
                );
                None
            }
        }
    };
    let host = Arc::new(Host {
        root: Arc::new(root),
        token,
        port,
        machine: hostname(),
        hub: Hub::default(),
        waiting: waiting::Store::new(waiting::folder()),
        pi: pi::Sessions::default(),
        claude: claude::Sessions::default(),
        detached: detach,
        tailnet: Default::default(),
    });
    // With the listener on, it binds before the app is told the host listens, so a command asked at once finds it.
    if listener.is_some() {
        tailnet::launch(&host);
    }
    if let Some(bound) = &bound {
        let serving = Arc::clone(bound);
        let shared = Arc::clone(&host);
        thread::spawn(move || local::serve(&serving, shared));
    }
    match listener {
        None => {
            protocol::serve(&host, io::stdin(), io::stdout(), || {});
            if let Some(bound) = bound {
                bound.remove();
            }
            0
        }
        Some(listener) => listen(&host, listener),
    }
}

fn usage(reason: &str) -> i32 {
    eprintln!("sidelit-host: {reason}");
    USAGE
}

struct Slot(Arc<AtomicUsize>);

impl Drop for Slot {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

/// Prints the port and token of the host that holds this machine's socket, the one the command
/// reaches, so a client can find it without reading the host's own output.
fn listening() -> i32 {
    let answer = match local::send(&json!({"v": protocol::VERSION, "op": "listening"})) {
        local::Outcome::Answer(answer) => answer,
        local::Outcome::NotPrivate => {
            eprintln!("sidelit-host: the Sidelit host's socket folder is not private to you");
            return NOT_OPENED;
        }
        local::Outcome::NoHost | local::Outcome::NoAnswer => {
            eprintln!("sidelit-host: no Sidelit host is listening on this machine");
            return NOT_OPENED;
        }
    };
    let port = answer.get("port").and_then(Value::as_u64);
    let token = answer.get("token").and_then(Value::as_str);
    let (Some(port), Some(token)) = (port, token) else {
        eprintln!("sidelit-host: no Sidelit host is listening on this machine");
        return NOT_OPENED;
    };
    let version = answer.get("version").cloned().unwrap_or(Value::Null);
    println!(
        "{}",
        json!({"v": protocol::VERSION, "port": port, "token": token, "version": version})
    );
    0
}

// How long `stop` waits for the host to go.
const STOP_WAIT: Duration = Duration::from_secs(10);

/// `sidelit-host stop`: ends the host that holds this machine's private socket, found by the socket's peer, with
/// SIGTERM to that one process, and waits for it to go. Never by name, so a plan hook or any other process called
/// sidelit-host is left alone.
fn stop(args: &[String]) -> i32 {
    if !args.is_empty() {
        return usage("stop takes no options");
    }
    let socket = match local::host_pid() {
        Ok(pid) if pid > 1 && pid as u32 != std::process::id() => Some(pid),
        Err(local::Outcome::NoHost) => None,
        Err(local::Outcome::NotPrivate) => {
            eprintln!("sidelit-host: the Sidelit host's socket folder is not private to you; nothing was stopped");
            return NOT_OPENED;
        }
        _ => {
            eprintln!("sidelit-host: the system did not say which process the Sidelit host is; nothing was stopped");
            return NOT_OPENED;
        }
    };
    // Read before the socket's host is stopped, so a host that starts in the background the moment it is gone is
    // not taken for one the socket did not reach.
    let behind = local::behind();
    if let Some(pid) = socket {
        match end(pid) {
            Ended::Gone => println!("Stopped the Sidelit host, process {pid}."),
            failed => return failed.say(pid),
        }
    }
    match behind {
        local::Behind::Host(pid) if Some(pid) != socket => match end(pid) {
            Ended::Gone => {
                println!("Stopped the Sidelit host in the background that the socket no longer reached, process {pid}.");
                0
            }
            failed => failed.say(pid),
        },
        local::Behind::Unknown if socket.is_none() => {
            eprintln!("sidelit-host: a Sidelit host in the background holds its start lock, but the lock does not name a process of yours; nothing was stopped");
            NOT_OPENED
        }
        _ if socket.is_some() => 0,
        _ => {
            eprintln!("sidelit-host: no Sidelit host is running on this machine");
            NOT_OPENED
        }
    }
}

enum Ended {
    Gone,
    /// It was gone before the signal.
    Absent,
    Refused,
    TooSlow,
}

impl Ended {
    fn say(&self, pid: i32) -> i32 {
        match self {
            Ended::Gone => return 0,
            Ended::Absent => eprintln!("sidelit-host: no Sidelit host is running on this machine"),
            Ended::Refused => {
                eprintln!("sidelit-host: could not stop process {pid}, the Sidelit host")
            }
            Ended::TooSlow => eprintln!(
                "sidelit-host: the Sidelit host, process {pid}, did not stop within 10 seconds"
            ),
        }
        NOT_OPENED
    }
}

/// Sends that one process SIGTERM and waits, bounded, until it has ended: not until the socket changes hands, so a
/// new host that starts at once is not taken for a failure, nor another holder for success.
fn end(pid: i32) -> Ended {
    if unsafe { libc::kill(pid, libc::SIGTERM) } != 0 {
        return if io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH) {
            Ended::Absent
        } else {
            Ended::Refused
        };
    }
    let deadline = std::time::Instant::now() + STOP_WAIT;
    while !local::gone(pid) {
        if std::time::Instant::now() >= deadline {
            return Ended::TooSlow;
        }
        thread::sleep(Duration::from_millis(50));
    }
    Ended::Gone
}

/// Whether the host that holds the socket answers `listening` with a port and token, as the app needs.
fn listening_host() -> bool {
    match local::send(&json!({"v": protocol::VERSION, "op": "listening"})) {
        local::Outcome::Answer(answer) => {
            answer.get("port").and_then(Value::as_u64).is_some()
                && answer.get("token").and_then(Value::as_str).is_some()
        }
        _ => false,
    }
}

fn listen(host: &Arc<Host>, listener: TcpListener) -> i32 {
    let port = host.port.unwrap_or(0);
    // The only line ever written to standard output in this mode.
    let mut out = io::stdout().lock();
    let started = json!({"v": protocol::VERSION, "port": port, "token": host.token});
    if writeln!(out, "{started}")
        .and_then(|()| out.flush())
        .is_err()
    {
        return NOT_OPENED;
    }
    drop(out);
    let active = Arc::new(AtomicUsize::new(0));
    for stream in listener.incoming() {
        let Ok(stream) = stream else {
            // Such as out of file descriptors: do not spin.
            thread::sleep(Duration::from_millis(100));
            continue;
        };
        let slot = Slot(Arc::clone(&active));
        if active.fetch_add(1, Ordering::SeqCst) >= MAX_CONNECTIONS {
            continue;
        }
        let host = Arc::clone(host);
        thread::spawn(move || {
            let _slot = slot;
            connection(&host, stream, HELLO_WAIT, None);
        });
    }
    0
}

/// One client on `stream`. From the tailnet it comes with a `gate` in place of the host's token, and a shorter wait.
fn connection(
    host: &Host,
    stream: TcpStream,
    hello_wait: Duration,
    gate: Option<&dyn protocol::Gate>,
) {
    let _ = stream.set_nodelay(true);
    // A connection that has not said hello within HELLO_WAIT is closed, however it trickles bytes.
    let greeted = Arc::new(AtomicBool::new(false));
    // Dropped when the connection ends, which lets the watchdog go at once instead of holding a thread and a
    // descriptor for the whole wait.
    let (ended, ending) = std::sync::mpsc::channel::<()>();
    if let Ok(watchdog) = stream.try_clone() {
        let greeted = Arc::clone(&greeted);
        thread::spawn(move || {
            if ending.recv_timeout(hello_wait) == Err(std::sync::mpsc::RecvTimeoutError::Timeout)
                && !greeted.load(Ordering::SeqCst)
            {
                let _ = watchdog.shutdown(std::net::Shutdown::Both);
            }
        });
    }
    let _ = stream.set_read_timeout(Some(hello_wait));
    // A peer that stops reading cannot hold the connection's writer forever.
    let _ = stream.set_write_timeout(Some(WRITE_WAIT));
    let (Ok(input), Ok(output)) = (stream.try_clone(), stream.try_clone()) else {
        return;
    };
    let waiting = &stream;
    protocol::serve_gated(
        host,
        input,
        output,
        || {
            greeted.store(true, Ordering::SeqCst);
            let _ = waiting.set_read_timeout(None);
        },
        gate,
    );
    drop(ended);
    let _ = stream.shutdown(std::net::Shutdown::Both);
}
