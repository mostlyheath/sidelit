mod agent_types;
mod agents;
mod annotations;
mod arrivals;
mod baselines;
mod claude;
mod claude_link;
mod claude_sessions;
mod cli;
mod clipboard;
#[cfg(test)]
mod compat;
#[cfg(test)]
mod documented;
mod files;
mod fonts;
mod frame;
mod git;
mod history;
mod hooks;
mod icons;
mod integrations;
mod log;
mod mac_reader;
mod menu;
mod panes;
mod pi_link;
mod preview;
mod reading;
mod recovery;
mod remote;
mod requests;
mod review;
#[cfg(any(test, target_os = "macos"))]
mod running_mac;
mod search;
mod service;
mod setup;
mod svg;
#[cfg(feature = "desktop-test")]
mod test_window;
mod updates;
mod verdicts;

use std::{
    env, fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager};

const ACK_FLAG: &str = "--sidelit-handoff";
/// The socket a waiting `sidelit review` listens on, passed to the app beside the handoff receipt.
const REVIEW_FLAG: &str = "--sidelit-review";
fn split_flag(mut args: Vec<String>, flag: &str) -> (Vec<String>, Option<PathBuf>) {
    let value = if args.len() >= 2 && args[args.len() - 2] == flag {
        let path = PathBuf::from(args.pop().unwrap());
        args.pop();
        Some(path)
    } else {
        None
    };
    (args, value)
}
fn split_ack(args: Vec<String>) -> (Vec<String>, Option<PathBuf>) {
    split_flag(args, ACK_FLAG)
}

/// What a run of the command asks the app for.
enum Asked {
    Open(Option<cli::Request>),
    /// A review, and the socket its command waits on.
    Review(cli::Review, PathBuf),
}

fn asked(args: Vec<String>, cwd: &Path) -> Result<Asked, String> {
    let (args, socket) = split_flag(args, REVIEW_FLAG);
    match socket {
        Some(socket) if cli::is_review(&args) => {
            Ok(Asked::Review(cli::parse_review(&args[1..], cwd)?, socket))
        }
        Some(_) => Err(verdicts::NOT_TAKEN.into()),
        None => Ok(Asked::Open(cli::parse(&args, cwd)?)),
    }
}

/// Takes a review in the running app as a document arrives: no focus taken while a notification can say so.
fn take_review(app: &tauri::AppHandle, review: cli::Review, socket: &Path) -> Result<(), String> {
    let was_focused = arrivals::focused(app);
    let held = arrivals::holds(app, was_focused);
    verdicts::arrive_local(app, review, socket, !held)?;
    arrivals::arrived(app, arrivals::Arrival::Review(None), was_focused, held);
    Ok(())
}

/// Why the app's handoff receipt refused a review. Its own refusals are fixed words; anything else is an app from
/// before reviews, which refuses `--sidelit-review` as an unknown option.
fn refusal(receipt: &str) -> &'static str {
    match receipt {
        "too_many" => "too_many",
        verdicts::NOT_TAKEN => "refused",
        _ => "reviews_unsupported",
    }
}

/// Waits for the app's handoff receipt: up to 15 seconds, and never past the review's own deadline.
fn await_receipt(ack: &mut fs::File, deadline: Instant) -> Result<(), &'static str> {
    let start = Instant::now();
    loop {
        let mut receipt = String::new();
        let _ = ack.read_to_string(&mut receipt);
        if receipt == "OK" {
            return Ok(());
        }
        if !receipt.is_empty() {
            return Err(refusal(&receipt));
        }
        if Instant::now() >= deadline {
            return Err("timeout");
        }
        if start.elapsed() > Duration::from_secs(15) {
            return Err("no_answer");
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// `sidelit review`: hands the document to the app and waits, on a private socket of its own, for the one verdict.
/// Exit 0 with the review on standard output, 1 with no verdict, 2 for an invalid request.
fn review_command(args: &[String], cwd: &Path) -> i32 {
    match cli::parse_review(&args[1..], cwd) {
        Ok(review) => cli::report(&run_review(args, &review), review.json),
        Err(error) => cli::report(&cli::Outcome::Invalid(error), false),
    }
}

/// The longest socket path macOS takes is 104 bytes with its closing zero; Linux takes 108.
const MAX_SOCKET_PATH: usize = 103;

/// Where the command makes its review folder: the temporary folder, unless a socket in a folder there would be too
/// long a path for the system to bind (macOS's temporary folder is long, and a TMPDIR may be longer), then `/tmp`.
fn review_parent(temporary: &Path) -> PathBuf {
    // The folder's name is the prefix and six random characters.
    let longest = temporary
        .join(format!("{}XXXXXX", verdicts::FOLDER_PREFIX))
        .join(verdicts::SOCKET_NAME);
    if longest.as_os_str().len() <= MAX_SOCKET_PATH {
        temporary.to_path_buf()
    } else {
        PathBuf::from("/tmp")
    }
}

/// The review itself, for `sidelit review` and for an agent's hook: `args` are the command's own words, which the
/// app parses again.
fn run_review(args: &[String], review: &cli::Review) -> cli::Outcome {
    use std::io::BufRead;
    use std::os::unix::{fs::PermissionsExt, net::UnixListener};
    if files::snapshot(&review.path).is_err() {
        return cli::Outcome::Invalid(
            "the file is not UTF-8 text, or is too large to review".into(),
        );
    }
    let deadline = Instant::now() + Duration::from_secs(review.timeout);
    let no_verdict = |why: &str| cli::Outcome::NoVerdict(why.to_string());
    // A folder only this user can open, made 0700 from the start, holding a socket made 0600.
    let Ok(folder) = tempfile::Builder::new()
        .prefix(verdicts::FOLDER_PREFIX)
        .permissions(fs::Permissions::from_mode(0o700))
        .tempdir_in(review_parent(&env::temp_dir()))
    else {
        return no_verdict("refused");
    };
    let socket = folder.path().join(verdicts::SOCKET_NAME);
    let Ok(listener) = UnixListener::bind(&socket) else {
        return no_verdict("refused");
    };
    if fs::set_permissions(&socket, fs::Permissions::from_mode(0o600)).is_err() {
        return no_verdict("refused");
    }
    let Ok(mut ack) = tempfile::Builder::new()
        .prefix("sidelit-handoff-")
        .tempfile()
    else {
        return no_verdict("refused");
    };
    let child = env::current_exe()
        .and_then(fs::canonicalize)
        .and_then(|executable| {
            Command::new(executable)
                .args(args)
                .arg(REVIEW_FLAG)
                .arg(&socket)
                .arg(ACK_FLAG)
                .arg(ack.path())
                .env("SIDELIT_GUI", "1")
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
        });
    if child.is_err() {
        return no_verdict("not_connected");
    }
    if let Err(why) = await_receipt(ack.as_file_mut(), deadline) {
        return no_verdict(why);
    }
    // The app connects before it acknowledges, so the connection is already waiting.
    let _ = listener.set_nonblocking(true);
    let accepting = Instant::now();
    let stream = loop {
        match listener.accept() {
            Ok((stream, _)) => break stream,
            Err(_) if Instant::now() >= deadline => return no_verdict("timeout"),
            Err(_) if accepting.elapsed() < Duration::from_secs(5) => {
                std::thread::sleep(Duration::from_millis(20))
            }
            Err(_) => return no_verdict("reviews_unsupported"),
        }
    };
    let ours = pi_link::peer_uid(&stream).is_ok_and(|uid| uid == unsafe { libc::geteuid() });
    if !ours || stream.set_nonblocking(false).is_err() {
        return no_verdict("refused");
    }
    let left = deadline.saturating_duration_since(Instant::now());
    if left.is_zero() {
        return no_verdict("timeout");
    }
    // macOS refuses a timeout on a socket whose other end has closed. What it sent is still there to read, so read
    // without waiting: that is a verdict or the review withdrawn, never a timeout.
    if stream.set_read_timeout(Some(left)).is_err() && stream.set_nonblocking(true).is_err() {
        return no_verdict("timeout");
    }
    let mut line = Vec::new();
    let read = std::io::BufReader::new(&stream)
        .take(cli::MAX_REVIEW_LINE as u64)
        .read_until(b'\n', &mut line);
    match read {
        Err(error)
            if matches!(
                error.kind(),
                std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
            ) =>
        {
            return no_verdict("timeout")
        }
        Err(_) | Ok(0) => return no_verdict("quit"),
        Ok(_) => {}
    }
    let message: serde_json::Value = serde_json::from_slice(&line).unwrap_or_default();
    let verdict = message["verdict"].as_str().unwrap_or("");
    let text = message["text"].as_str().unwrap_or("");
    if cli::verdict_ok(verdict, text) {
        let _ = (&stream).write_all(b"{\"v\":1,\"received\":true}\n");
        return cli::Outcome::Verdict {
            verdict: verdict.to_string(),
            text: text.to_string(),
        };
    }
    no_verdict(message["none"].as_str().unwrap_or("quit"))
}

/// `sidelit hook …`, with the words after `hook`: Claude Code's PermissionRequest hook for ExitPlanMode, which prints a
/// decision only for the person's verdict, and the hook for requests from Sidelit (`claude_link.rs`). It exits 0 or 1,
/// and 2 only to deliver one request the person sent; see `hooks.rs`.
fn hook_command(args: &[std::ffi::OsString]) -> i32 {
    let home = integrations::home().ok();
    hooks::command(args, home.as_deref(), |path| {
        let args = hooks::review_args(path);
        match cli::parse_review(&args[1..], Path::new("/")) {
            Ok(review) => run_review(&args, &review),
            Err(error) => cli::Outcome::Invalid(error),
        }
    })
}
/// The receipt file a command made for this handoff, opened for writing: named as the command names it, a regular
/// file of this user's that no one else can open, and never a link. Its folder is the command's temporary folder,
/// which is not always the app's (a shell with another TMPDIR), so the folder is not compared.
fn receipt_file(path: &Path) -> Option<fs::File> {
    use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
    let named = path
        .file_name()
        .is_some_and(|name| name.to_string_lossy().starts_with("sidelit-handoff-"));
    if !named || !path.is_absolute() || path.as_os_str().len() > 1024 {
        return None;
    }
    let ours = |meta: &fs::Metadata| {
        meta.file_type().is_file()
            && meta.uid() == unsafe { libc::geteuid() }
            && meta.mode() & 0o077 == 0
    };
    if !fs::symlink_metadata(path).is_ok_and(|meta| ours(&meta)) {
        return None;
    }
    // The launcher owns this pre-created file; never create an arbitrary callback path, and never follow a link.
    let file = fs::OpenOptions::new()
        .write(true)
        .custom_flags(libc::O_NOFOLLOW)
        .open(path)
        .ok()?;
    if !file.metadata().is_ok_and(|meta| ours(&meta)) {
        return None;
    }
    file.set_len(0).ok()?;
    Some(file)
}
fn acknowledge(path: Option<&Path>, result: Result<(), String>) {
    if let Some(mut file) = path.and_then(receipt_file) {
        let _ = file.write_all(match &result {
            Ok(()) => b"OK",
            Err(e) => e.as_bytes(),
        });
    }
}
fn main() {
    // Claude Code's hook first, before anything that could open the app or exit 2, whatever the environment says,
    // and before reading the words as UTF-8.
    let words: Vec<std::ffi::OsString> = env::args_os().skip(1).collect();
    if hooks::is_hook(&words) {
        hooks::quiet_panics();
        std::process::exit(hook_command(&words[1..]));
    }
    let args: Vec<String> = env::args().skip(1).collect();
    if args == ["--help"] || args == ["-h"] {
        println!("Sidelit — a visual companion for terminal development.\n\nUsage: sidelit [--source] [--then] [--find TEXT [--note TEXT]]... [PATH]\n       sidelit setup [--pi] [--skill] [--agent-dir DIR] [--dry-run] [--json]\n       sidelit setup --claude-hook [--remove] [--dry-run] [--json]\n       sidelit setup --claude-requests [--remove] [--dry-run] [--json]\n       sidelit doctor [--project DIR] [--agent-dir DIR] [--json]\n       sidelit sessions [--project DIR] [--json]\n       sidelit review [--from NAME] [--timeout SECONDS] [--json] -- PATH\n       sidelit --help\n       sidelit --version\n\nPATH is a Markdown, MDX, or HTML file, or a folder, relative to your current directory.\nAny other UTF-8 text file, such as code or configuration, opens read only.\nRequests reuse the running app. The command returns after handoff.\nSetup installs bundled integrations without a checkout. Existing custom installations are preserved.\n--agent-dir names the agent folder of a Pi that does not use ~/.pi/agent. Setup remembers it for later runs,\nand --agent-dir default forgets it. PI_CODING_AGENT_DIR comes before a remembered folder.\nThe app's Tools → Set Up Agents… does the same as setup.\nDoctor is read-only; it never sends an agent instruction. JSON schema version: 1.\nExit codes: 0 success, 1 setup conflict or no healthy matching Pi (doctor), 2 invalid request/error.\nReview hands a Markdown file over and waits for the person's one verdict: exit 0 with the review on standard output\n(first line # Review: approved or # Review: changes requested; one JSON line with --json), 1 with no verdict\n(dismissed, closed, timed out, or the app too old), 2 invalid request. --from names who waits (up to 40 characters);\n--timeout is 5 to 86400 seconds, 3600 by default. Run it once; no verdict is not approval.\nsetup --claude-hook adds Claude Code's plan hook to its settings.json (CLAUDE_CONFIG_DIR, or ~/.claude), so a plan\nClaude Code asks you to approve opens here for your verdict; --remove takes it out. It is off until you add it.\nClaude Code runs it as sidelit hook claude-code; only your Approve allows the plan.\nsetup --claude-requests adds Sidelit's entries under SessionStart, Stop, UserPromptSubmit, StopFailure, and\nSessionEnd, so an Explain, Review, Change, or Notes batch you send from Sidelit reaches a Claude Code session already\nrunning in any terminal, whose folder holds the document (every document, for a batch); nothing is typed. --remove takes them out. Off until you add them.\nUse -- before a path named setup, doctor, sessions, review, or hook.");
        return;
    }
    if args == ["--version"] {
        remote::rex::remember_folder();
        println!(
            "Sidelit {} ({})",
            env!("CARGO_PKG_VERSION"),
            env!("SIDELIT_BUILD_ID")
        );
        return;
    }
    let cwd = env::current_dir().unwrap_or_else(|_| PathBuf::from("/"));
    if let Some(code) = integrations::dispatch(&args, &cwd) {
        std::process::exit(code);
    }
    // Rex names its command's folder only in its own terminals, so a run there notes it for an
    // app started from Finder. Not before `dispatch`: doctor, sessions, and a dry run write nothing.
    remote::rex::remember_folder();
    if env::var_os("SIDELIT_GUI").is_none() && cli::is_review(&args) {
        std::process::exit(review_command(&args, &cwd));
    }
    // Launch Services sends file-open events to its child, so only detach terminal launches.
    #[cfg(target_os = "macos")]
    let native_launch = unsafe { libc::getppid() == 1 };
    #[cfg(not(target_os = "macos"))]
    let native_launch = false;
    if env::var_os("SIDELIT_GUI").is_none() && !native_launch {
        match cli::parse(&args, &cwd) {
            Err(error) => {
                eprintln!("sidelit: {error}");
                std::process::exit(2);
            }
            // A file Sidelit cannot open (not UTF-8, too large) is refused here, where the caller sees it.
            Ok(Some(request)) if !request.directory => {
                if let Err(error) = files::snapshot(&request.path) {
                    eprintln!("sidelit: {error}");
                    std::process::exit(2);
                }
            }
            Ok(_) => {}
        }
        let mut ack = tempfile::Builder::new()
            .prefix("sidelit-handoff-")
            .tempfile()
            .expect("create handoff receipt");
        #[cfg(target_os = "macos")]
        let sent = !args.is_empty()
            && match running_mac::send(&args, &cwd, ack.path()) {
                Ok(sent) => sent,
                Err(_) => {
                    eprintln!("sidelit: application handoff failed");
                    std::process::exit(1);
                }
            };
        #[cfg(not(target_os = "macos"))]
        let sent = false;
        if !sent {
            // Start the real bundle even when the CLI was reached through a PATH symlink.
            let child = env::current_exe()
                .and_then(fs::canonicalize)
                .and_then(|executable| {
                    Command::new(executable)
                        .args(&args)
                        .arg(ACK_FLAG)
                        .arg(ack.path())
                        .env("SIDELIT_GUI", "1")
                        .stdin(Stdio::null())
                        .stdout(Stdio::null())
                        .stderr(Stdio::null())
                        .spawn()
                });
            if let Err(error) = child {
                eprintln!("sidelit: {error}");
                std::process::exit(1);
            }
        }
        let start = Instant::now();
        loop {
            let mut receipt = String::new();
            let _ = ack.read_to_string(&mut receipt);
            if receipt == "OK" {
                return;
            }
            if !receipt.is_empty() {
                eprintln!("sidelit: {receipt}");
                std::process::exit(1);
            }
            if start.elapsed() > Duration::from_secs(15) {
                eprintln!("sidelit: application did not acknowledge the request within 15 seconds");
                std::process::exit(1);
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    }
    let (args, ack) = split_ack(args);
    let request = match asked(args, &cwd) {
        Ok(r) => r,
        Err(e) => {
            acknowledge(ack.as_deref(), Err(e));
            return;
        }
    };
    // Relaunch without the original file path or its now-expired CLI handoff receipt.
    let mut restart_env = tauri::Env::default();
    restart_env.args_os.truncate(1);
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.on_page_load(|webview, event| {
        if webview.label() == "main" && event.event() == tauri::webview::PageLoadEvent::Started {
            let _ = webview.with_webview(|view| {
                mac_reader::apply(view, &[]);
            });
        }
    });
    let builder = builder
        .manage(restart_env)
        .manage(updates::Updates::default())
        .manage(service::Service::default())
        .manage(recovery::Recovery::default())
        .manage(review::Review::default())
        .manage(reading::Reading::default())
        .manage(history::History::default())
        .manage(baselines::Baselines::default())
        .manage(requests::Requests::default())
        .manage(panes::Panes::default())
        .manage(claude::Claude::default())
        .manage(preview::Previews::default())
        .manage(log::Log::default())
        .manage(remote::Remote::default())
        .manage(arrivals::Arrivals::default())
        .manage(verdicts::Verdicts::default())
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            let (args, ack) = split_ack(args.into_iter().skip(1).collect());
            let parsed = match asked(args, Path::new(&cwd)) {
                Ok(Asked::Review(review, socket)) => {
                    acknowledge(ack.as_deref(), take_review(app, review, &socket));
                    return;
                }
                Ok(Asked::Open(request)) => Ok(request),
                Err(error) => Err(error),
            };
            let result = parsed.map(|r| {
                let mut forward = true;
                if let Some(r) = r {
                    // Whether the window was focused when the request came. A document that arrives while it
                    // is not stays behind and is announced; a folder, or `sidelit` alone, brings it forward.
                    let was_focused = arrivals::focused(app);
                    let document = !r.directory;
                    let held = document && arrivals::holds(app, was_focused);
                    forward = !held;
                    service::enqueue_then(app, r, forward);
                    if document {
                        arrivals::arrived(app, arrivals::Arrival::Local, was_focused, held);
                    }
                }
                if forward {
                    service::bring_forward(app);
                }
            });
            acknowledge(ack.as_deref(), result);
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .register_uri_scheme_protocol("sidelit-preview", |context, request| {
            preview::response(context.app_handle(), request)
        })
        .invoke_handler(tauri::generate_handler![
            mac_reader::mac_reader,
            git::git_status,
            git::git_committed,
            git::git_references,
            annotations::load_annotations,
            annotations::store_annotations,
            baselines::load_baseline,
            baselines::store_baseline,
            requests::request_changes,
            requests::request_baseline,
            service::ready,
            service::choose,
            service::open_document,
            service::open_pdf,
            service::open_reading_pdf,
            service::read_document,
            service::save_document,
            service::close_document,
            service::set_workspace,
            service::list_directory,
            service::collapse_directory,
            service::save_copy,
            service::export_html,
            service::print_page,
            service::image_data,
            service::open_link,
            service::open_web_link,
            service::reveal_in_finder,
            service::preview_asset,
            preview::publish_preview,
            preview::release_preview,
            service::search_documents,
            service::search_contents,
            service::link_targets,
            agents::agent_targets,
            arrivals::set_notify,
            verdicts::verdict_send,
            verdicts::verdict_dismiss,
            agents::send_feedback,
            agents::send_review,
            review::load_review,
            review::store_review,
            reading::load_reading,
            reading::store_reading,
            reading::reading_changes,
            reading::reading_questions,
            reading::link_reading_answer,
            service::open_reading,
            history::load_history,
            history::store_history,
            history::clear_history,
            agents::feedback_status,
            agents::agent_answer,
            agents::focus_agent,
            panes::pane_targets,
            panes::pane_send,
            panes::pane_status,
            panes::pane_focus,
            claude::claude_targets,
            claude::claude_send,
            claude::claude_note_targets,
            claude::claude_send_notes,
            claude::claude_notes_status,
            claude::claude_notes_unsent,
            claude::claude_status,
            claude::claude_answer,
            service::recovery_status,
            service::recovery_stored,
            service::set_recovery,
            service::save_session,
            service::restore_session,
            service::quit,
            menu::set_menu_state,
            fonts::system_fonts,
            frame::set_frame_color,
            frame::remember_frame,
            updates::check_update,
            updates::install_update,
            updates::restart_after_update,
            updates::get_update_channel,
            updates::set_update_channel,
            log::log_error,
            log::diagnostics,
            clipboard::copy_text,
            clipboard::read_clipboard,
            remote::remote_machines,
            remote::rex::preference::rex_preference,
            remote::remote_ssh_add,
            remote::remote_ssh_forget,
            remote::remote_status,
            remote::remote_connect,
            remote::remote_disconnect,
            remote::remote_root,
            remote::remote_choose,
            remote::remote_open,
            remote::remote_pdf_start,
            remote::remote_pdf_cancel,
            remote::remote_pdf,
            remote::remote_pdf_chunk,
            remote::remote_read,
            remote::remote_image,
            remote::remote_linked,
            remote::remote_list,
            remote::remote_watch,
            remote::remote_unwatch,
            remote::remote_close,
            remote::remote_waiting,
            remote::remote_take,
            remote::remote_dismiss,
            remote::remote_agent_targets,
            remote::remote_send,
            remote::remote_feedback_status,
            remote::remote_answer,
            remote::remote_claude_targets,
            remote::remote_claude_send,
            remote::remote_claude_status,
            remote::remote_claude_answer,
            remote::remote_request_changes,
            remote::remote_request_baseline,
            setup::command_line_status,
            setup::install_command_line,
            setup::agent_setup_status,
            setup::install_agent_setup,
            setup::choose_agent_folder,
            setup::use_default_agent_folder,
            setup::set_claude_hook,
            setup::set_claude_requests
        ])
        .setup(move |app| {
            if let Ok(dir) = app.path().app_local_data_dir() {
                let log = app.state::<log::Log>();
                log.start(dir.join("logs"));
                log.catch_panics();
            }
            if let Ok(instance) = integrations::register_instance() {
                app.manage(instance);
            }
            let window =
                tauri::WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?;
            #[cfg(feature = "desktop-test")]
            let window = if test_window::background() {
                // Shown by run_unseen, once it can no longer be seen.
                window.focused(false).visible(false)
            } else {
                window
            };
            let window = match frame::at_launch(app.handle()) {
                Some(color) => window.background_color(color),
                None => window,
            };
            let window = window
                .on_navigation(|url| {
                    let local = (url.scheme() == "tauri" && url.host_str() == Some("localhost"))
                        || (url.scheme() == "http" && url.host_str() == Some("tauri.localhost"));
                    let dev = cfg!(debug_assertions)
                        && url.host_str() == Some("127.0.0.1")
                        && url.port() == Some(1420);
                    ((local || dev) && matches!(url.path(), "" | "/" | "/index.html"))
                        || (url.scheme() == "sidelit-preview"
                            && url.host_str() == Some("localhost"))
                        || preview::local_server(url)
                })
                .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
                .build()?;
            #[cfg(feature = "desktop-test")]
            if test_window::background() {
                test_window::run_unseen(&window);
            }
            #[cfg(not(feature = "desktop-test"))]
            let _ = window;
            remote::attach(app.handle(), &app.state::<remote::Remote>());
            menu::install(app.handle())?;
            let mut taken = Ok(());
            match request {
                Asked::Open(Some(request)) => {
                    let was_focused = arrivals::focused(app.handle());
                    let document = !request.directory;
                    service::enqueue_then(app.handle(), request, true);
                    if document {
                        arrivals::arrived(
                            app.handle(),
                            arrivals::Arrival::Local,
                            was_focused,
                            false,
                        );
                    }
                }
                Asked::Open(None) => {}
                Asked::Review(review, socket) => {
                    taken = verdicts::arrive_local(app.handle(), review, &socket, true);
                }
            }
            acknowledge(ack.as_deref(), taken);
            Ok(())
        });
    #[cfg(feature = "desktop-test")]
    let builder = builder.plugin(tauri_plugin_wdio_webdriver::init());
    #[cfg(feature = "desktop-test")]
    let builder = builder.activate_ignoring_other_apps(!test_window::background());
    #[allow(unused_mut)]
    let mut app = builder
        .build(tauri::generate_context!())
        .expect("build Sidelit");
    #[cfg(all(feature = "desktop-test", target_os = "macos"))]
    if test_window::background() {
        app.set_activation_policy(tauri::ActivationPolicy::Accessory);
    }
    app.run(|app, event| match event {
        // Ready runs after Tauri installs its development icon.
        tauri::RunEvent::Ready
        | tauri::RunEvent::WindowEvent {
            event: tauri::WindowEvent::ThemeChanged(_),
            ..
        } => {
            if let Some(window) = app.get_webview_window("main") {
                if let Err(error) = icons::sync(&window) {
                    eprintln!("sidelit: could not update app icon: {error}");
                }
            }
        }
        tauri::RunEvent::WindowEvent {
            event: tauri::WindowEvent::CloseRequested { api, .. },
            ..
        } => {
            api.prevent_close();
            let _ = app.emit("request-quit", ());
        }
        tauri::RunEvent::ExitRequested {
            code: None, api, ..
        } => {
            api.prevent_exit();
            let _ = app.emit("request-quit", ());
        }
        // Stops every forward without waiting; each also stops when this process ends.
        tauri::RunEvent::Exit => app.state::<remote::Remote>().shutdown(),
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Opened { urls } => {
            for url in urls {
                if let Ok(path) = url.to_file_path() {
                    match cli::parse(&[path.to_string_lossy().into()], Path::new("/")) {
                        Ok(Some(r)) => service::enqueue(app, cli::Request { chosen: true, ..r }),
                        Err(e) => {
                            let _ = app.emit("service-error", e);
                        }
                        _ => {}
                    }
                }
            }
        }
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    /// A receipt is written to the command's own file wherever its temporary folder is, and to nothing else.
    #[test]
    fn a_receipt_goes_only_to_the_commands_own_file() {
        use std::os::unix::fs::PermissionsExt;
        // Not the app's temporary folder: a shell with another TMPDIR makes its receipt elsewhere.
        let elsewhere = tempfile::tempdir_in(env!("CARGO_MANIFEST_DIR")).unwrap();
        let receipt = tempfile::Builder::new()
            .prefix("sidelit-handoff-")
            .tempfile_in(elsewhere.path())
            .unwrap();
        super::acknowledge(Some(receipt.path()), Ok(()));
        assert_eq!(std::fs::read_to_string(receipt.path()).unwrap(), "OK");
        super::acknowledge(Some(receipt.path()), Err("no".into()));
        assert_eq!(std::fs::read_to_string(receipt.path()).unwrap(), "no");

        let other = elsewhere.path().join("notes.txt");
        std::fs::write(&other, "kept").unwrap();
        std::fs::set_permissions(&other, std::fs::Permissions::from_mode(0o600)).unwrap();
        super::acknowledge(Some(&other), Ok(()));
        assert_eq!(
            std::fs::read_to_string(&other).unwrap(),
            "kept",
            "a file not named as a receipt"
        );

        let link = elsewhere.path().join("sidelit-handoff-link");
        std::os::unix::fs::symlink(&other, &link).unwrap();
        super::acknowledge(Some(&link), Ok(()));
        assert_eq!(
            std::fs::read_to_string(&other).unwrap(),
            "kept",
            "a link named as a receipt"
        );

        let open = elsewhere.path().join("sidelit-handoff-open");
        std::fs::write(&open, "kept").unwrap();
        std::fs::set_permissions(&open, std::fs::Permissions::from_mode(0o644)).unwrap();
        super::acknowledge(Some(&open), Ok(()));
        assert_eq!(
            std::fs::read_to_string(&open).unwrap(),
            "kept",
            "a file others can read"
        );

        let missing = elsewhere.path().join("sidelit-handoff-missing");
        super::acknowledge(Some(&missing), Ok(()));
        assert!(!missing.exists(), "a receipt is never created");
        super::acknowledge(
            Some(std::path::Path::new("sidelit-handoff-relative")),
            Ok(()),
        );
    }

    /// The command's own exit codes, before setup, doctor, and sessions: 0 after a handoff the app acknowledged,
    /// and every code `main` gives `exit`. They must be the ones COMPATIBILITY.md lists.
    #[test]
    fn the_command_exits_with_the_codes_compatibility_md_lists() {
        let source = include_str!("main.rs");
        let start = source.find("\nfn main() {").unwrap();
        let end = start + source[start..].find("\n}\n").unwrap();
        let mut codes: std::collections::BTreeSet<i32> = source[start..end]
            .match_indices("std::process::exit(")
            .filter_map(|(at, call)| {
                source[start + at + call.len()..]
                    .split(')')
                    .next()?
                    .parse()
                    .ok()
            })
            .collect();
        codes.insert(0);
        assert_eq!(codes, crate::documented::exit_codes("sidelit"));
    }

    /// Exit 2 blocks or denies in Claude Code's hooks: words the hook does not take never exit 2 (only a request's
    /// waiter does, in `claude_link.rs`, to deliver it), and the hook is dispatched before anything else in `main`,
    /// whatever SIDELIT_GUI says and before the words are read as UTF-8.
    #[test]
    fn the_hook_never_exits_2_and_is_dispatched_first() {
        use std::{ffi::OsString, os::unix::ffi::OsStringExt};
        let mut codes = std::collections::BTreeSet::new();
        for words in [
            vec![],
            vec![OsString::from("codex")],
            vec![OsString::from("claude-code"), OsString::from("extra")],
            vec![OsString::from("--help")],
            vec![OsString::from_vec(vec![0xff, 0xfe])],
        ] {
            let code = super::hook_command(&words);
            assert_eq!(code, crate::hooks::WRONG_WORDS_CODE, "{words:?}");
            codes.insert(code);
        }
        // 0 for everything else, and 2 for a delivered request (tested in `claude_link.rs`).
        codes.insert(0);
        codes.insert(2);
        assert_eq!(
            codes,
            crate::documented::exit_codes("sidelit hook claude-code")
        );
        let source = include_str!("main.rs");
        let body = &source[source.find("\nfn main() {").unwrap()..];
        let hook = body.find("hooks::is_hook(&words)").unwrap();
        for later in [
            "env::args()",
            "SIDELIT_GUI",
            "integrations::dispatch",
            "--help",
        ] {
            assert!(body.find(later).unwrap() > hook, "{later}");
        }
    }

    #[test]
    fn a_review_folder_goes_under_tmp_when_the_temporary_folders_path_is_too_long_for_a_socket() {
        // macOS's own temporary folder, as `confstr` gives it: short enough.
        let mac = std::path::Path::new("/var/folders/zz/zyxvpxvq6csfxvn_n0000000000000/T/");
        assert_eq!(super::review_parent(mac), mac);
        let long = std::path::PathBuf::from(format!("/Users/someone/{}/tmp", "deep/".repeat(12)));
        assert_eq!(
            super::review_parent(&long),
            std::path::PathBuf::from("/tmp")
        );
        // Bound and fall-back both make a socket the system can bind, here as on macOS.
        let parent = super::review_parent(&long);
        let folder = tempfile::Builder::new()
            .prefix(crate::verdicts::FOLDER_PREFIX)
            .tempdir_in(&parent)
            .unwrap();
        let socket = folder.path().join(crate::verdicts::SOCKET_NAME);
        assert!(socket.as_os_str().len() <= super::MAX_SOCKET_PATH);
        std::os::unix::net::UnixListener::bind(&socket).unwrap();
        let edge = std::path::PathBuf::from(format!(
            "/{}",
            "x".repeat(super::MAX_SOCKET_PATH - "/sidelit-review-XXXXXX/review.sock".len() - 1)
        ));
        assert_eq!(super::review_parent(&edge), edge);
        let over = std::path::PathBuf::from(format!("{}y", edge.display()));
        assert_eq!(
            super::review_parent(&over),
            std::path::PathBuf::from("/tmp")
        );
    }

    #[test]
    fn the_wait_for_a_reviews_receipt_ends_at_the_reviews_own_deadline() {
        use std::time::{Duration, Instant};
        let mut ack = tempfile::tempfile().unwrap();
        let start = Instant::now();
        let deadline = start + Duration::from_secs(1);
        assert_eq!(super::await_receipt(&mut ack, deadline), Err("timeout"));
        assert!(
            start.elapsed() < Duration::from_secs(3),
            "{:?}",
            start.elapsed()
        );
        use std::io::{Seek, Write};
        ack.write_all(b"OK").unwrap();
        ack.rewind().unwrap();
        assert_eq!(super::await_receipt(&mut ack, Instant::now()), Ok(()));
    }

    #[test]
    fn the_receipt_of_a_review_names_why_the_app_refused_it() {
        use crate::verdicts::receipt;
        assert_eq!(super::refusal(&receipt("too_many")), "too_many");
        assert_eq!(super::refusal(&receipt("refused")), "refused");
        // An app from before reviews refuses the flag it does not know, as its parser words it.
        let older = crate::cli::parse(
            &[
                "--sidelit-review".to_string(),
                "/tmp/x/review.sock".to_string(),
            ],
            std::path::Path::new("/"),
        )
        .unwrap_err();
        assert!(older.starts_with("Unknown option"), "{older}");
        assert_eq!(super::refusal(&older), "reviews_unsupported");
        assert_eq!(
            crate::cli::no_verdict(super::refusal(&older)),
            "sidelit: no verdict: the Sidelit app is too old for reviews; nothing was opened"
        );
    }

    #[test]
    fn a_review_prints_the_documented_json_line() {
        let text = crate::verdicts::assemble("approved", &[]).unwrap();
        let out = crate::cli::verdict_output("approved", &text, true);
        assert_eq!(out.lines().count(), 1);
        let line: serde_json::Value = serde_json::from_str(out.trim_end()).unwrap();
        assert_eq!(
            crate::documented::json("sidelit review"),
            vec![line.clone()]
        );
        crate::documented::assert_shape("sidelit review", &[line]);
    }
}
