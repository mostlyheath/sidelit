use crate::files::{canonical, Result};
use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Serialize)]
pub struct Stop {
    pub find: String,
    pub note: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    pub path: PathBuf,
    pub directory: bool,
    /// Only for a document the person chose in the app or Finder.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub chosen: bool,
    pub source: bool,
    pub stops: Vec<Stop>,
    pub append: bool,
    pub anchor: Option<String>,
    /// The machine a request from a Sidelit host came from; `path` is then a remote identity.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
    /// An agent waits for the person's verdict on this document (`sidelit review`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub review: Option<Waiting>,
}

/// A review the window is asked for: Rust's id for it, and who waits, as the agent named itself.
#[derive(Clone, Debug, Serialize)]
pub struct Waiting {
    pub id: String,
    pub from: Option<String>,
}

/// `sidelit review [--from NAME] [--timeout SECONDS] [--json] -- FILE.md`: hand a Markdown document over and wait for
/// the person's one verdict on it. The same on a Mac and on a machine with only the Sidelit host.
#[derive(Clone, Debug, PartialEq)]
pub struct Review {
    pub path: PathBuf,
    pub from: Option<String>,
    pub timeout: u64,
    pub json: bool,
}

pub const REVIEW_TIMEOUT: u64 = 3600;
pub const MIN_REVIEW_TIMEOUT: u64 = 5;
pub const MAX_REVIEW_TIMEOUT: u64 = 86400;
pub const MAX_FROM_CHARS: usize = 40;
/// The review the person sends back, assembled by the app: at most this many bytes of UTF-8, never cut.
pub const MAX_REVIEW_TEXT: usize = 64 * 1024;
/// A line that carries the review, escaped as JSON: quotes, backslashes, and line breaks double at most, since the
/// app sends no other control character.
pub const MAX_REVIEW_LINE: usize = 2 * MAX_REVIEW_TEXT + 4096;
pub const APPROVED: &str = "# Review: approved";
pub const CHANGES: &str = "# Review: changes requested";

/// A name shown to the person: 1 to 40 characters, none of them a control or a direction override.
pub fn from_ok(name: &str) -> bool {
    let count = name.chars().count();
    !name.trim().is_empty()
        && count <= MAX_FROM_CHARS
        && !name.chars().any(|c| c.is_control() || direction_mark(c))
}

/// A character that reorders the text shown around it, so a name with one can read as another.
pub fn direction_mark(c: char) -> bool {
    matches!(c, '\u{200e}' | '\u{200f}' | '\u{061c}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
}

/// Whether the words are the review command. `sidelit -- review` still opens a file named review.
pub fn is_review(args: &[String]) -> bool {
    args.first().is_some_and(|a| a == "review")
}

/// The review command's arguments after `review`. Errors are fixed text and never name the file.
pub fn parse_review(args: &[String], cwd: &Path) -> Result<Review> {
    let mut from = None;
    let mut timeout = None;
    let mut json = false;
    let mut path = None;
    let mut literal = false;
    let mut args = args.iter();
    while let Some(arg) = args.next() {
        if !literal {
            match arg.as_str() {
                "--" => {
                    literal = true;
                    continue;
                }
                "--json" => {
                    json = true;
                    continue;
                }
                "--from" if from.is_none() => {
                    let name = args.next().ok_or("--from needs a name, such as Claude Code")?;
                    if !from_ok(name) {
                        return Err(format!(
                            "--from needs 1 to {MAX_FROM_CHARS} characters, with no control characters"
                        ));
                    }
                    from = Some(name.trim().to_string());
                    continue;
                }
                "--timeout" if timeout.is_none() => {
                    let seconds = args
                        .next()
                        .and_then(|s| s.parse::<u64>().ok())
                        .filter(|s| (MIN_REVIEW_TIMEOUT..=MAX_REVIEW_TIMEOUT).contains(s))
                        .ok_or(format!(
                            "--timeout needs a whole number of seconds from {MIN_REVIEW_TIMEOUT} to {MAX_REVIEW_TIMEOUT}"
                        ))?;
                    timeout = Some(seconds);
                    continue;
                }
                other if other.starts_with('-') => {
                    return Err("unknown option; put -- before a file name that starts with a dash. Use --help.".into())
                }
                _ => {}
            }
        }
        if path.is_some() {
            return Err("give one Markdown file to review".into());
        }
        path = Some(cwd.join(arg));
    }
    let path = path.ok_or("give the Markdown file to review, after --")?;
    let path =
        canonical(&path).map_err(|_| "the file does not exist or cannot be read".to_string())?;
    if path.is_dir() || !crate::files::markdown(&path) || path.to_str().is_none() {
        return Err("only a .md or .markdown file can be reviewed".into());
    }
    Ok(Review {
        path,
        from,
        timeout: timeout.unwrap_or(REVIEW_TIMEOUT),
        json,
    })
}

/// The person's verdict as it travels: `approved` or `changes`.
pub fn verdict_ok(verdict: &str, text: &str) -> bool {
    let first = match verdict {
        "approved" => APPROVED,
        "changes" => CHANGES,
        _ => return false,
    };
    text.len() <= MAX_REVIEW_TEXT
        && text
            .strip_prefix(first)
            .is_some_and(|rest| rest.starts_with('\n'))
        // No C0 but line feed and tab, no DEL, no C1: nothing that could act on the agent's terminal.
        && !text.chars().any(|c| c.is_control() && c != '\n' && c != '\t')
}

/// What the command prints on standard output for a verdict.
pub fn verdict_output(verdict: &str, text: &str, json: bool) -> String {
    if json {
        let line = serde_json::json!({"schemaVersion": 1, "verdict": verdict, "text": text});
        format!("{line}\n")
    } else if text.ends_with('\n') {
        text.to_string()
    } else {
        format!("{text}\n")
    }
}

/// The one sentence on standard error when the command ends with no verdict. `why` is the code the app or the host
/// sent, or the command's own. Fixed text: never the file's name.
pub fn no_verdict(why: &str) -> &'static str {
    match why {
        "dismissed" => "sidelit: no verdict: the person dismissed the review in Sidelit; ask them here instead",
        "closed" => "sidelit: no verdict: the document was closed in Sidelit before a verdict was given",
        "replaced" => "sidelit: no verdict: a newer review of the same document took this one's place",
        "timeout" => "sidelit: no verdict: the wait timed out, and the review was withdrawn",
        "not_connected" => "sidelit: no verdict: no Sidelit app is connected; nothing was opened",
        "reviews_unsupported" => "sidelit: no verdict: the Sidelit app is too old for reviews; nothing was opened",
        "host_too_old" => "sidelit: no verdict: the Sidelit host on this machine is too old for reviews; nothing was opened",
        "too_many" => "sidelit: no verdict: too many reviews are waiting in Sidelit; nothing was opened",
        "refused" => "sidelit: no verdict: the Sidelit app did not take the review; nothing was opened",
        "no_answer" => "sidelit: no verdict: the Sidelit app did not answer in time; the review was withdrawn",
        "not_private" => "sidelit: no verdict: the Sidelit host's socket folder is not private to you; nothing was opened",
        _ => "sidelit: no verdict: the Sidelit app quit or the connection to it was lost",
    }
}

/// How a review ended for the command that waited: a verdict that passed `verdict_ok`, no verdict (the code
/// `no_verdict` words), or an invalid request (the sentence to print, never naming the file).
#[derive(Clone, Debug, PartialEq)]
pub enum Outcome {
    Verdict { verdict: String, text: String },
    NoVerdict(String),
    Invalid(String),
}

/// Prints what `sidelit review` prints for an outcome and gives its exit code: 0 with the verdict on standard output,
/// 1 with no verdict, 2 for an invalid request, each with one sentence on standard error.
pub fn report(outcome: &Outcome, json: bool) -> i32 {
    use std::io::Write;
    match outcome {
        Outcome::Verdict { verdict, text } => {
            print!("{}", verdict_output(verdict, text, json));
            let _ = std::io::stdout().flush();
            0
        }
        Outcome::NoVerdict(why) => {
            eprintln!("{}", no_verdict(why));
            1
        }
        Outcome::Invalid(why) => {
            eprintln!("sidelit: {why}");
            2
        }
    }
}

const MAX_FIND_CHARS: usize = 300;
const MAX_NOTE_CHARS: usize = 500;
const MAX_STOPS: usize = 20;

pub fn parse(args: &[String], cwd: &Path) -> Result<Option<Request>> {
    let mut source = false;
    let mut path = None;
    let mut literal = false;
    let mut stops: Vec<Stop> = Vec::new();
    let mut append = false;
    let mut args = args.iter();
    while let Some(arg) = args.next() {
        if !literal && arg == "--find" {
            let text = args.next().ok_or("--find needs the text to look for")?;
            if text.trim().is_empty() || text.chars().count() > MAX_FIND_CHARS {
                return Err(format!("--find needs 1 to {MAX_FIND_CHARS} characters"));
            }
            if stops.len() == MAX_STOPS {
                return Err(format!("Use at most {MAX_STOPS} --find stops per request"));
            }
            stops.push(Stop {
                find: text.clone(),
                note: None,
            });
            continue;
        }
        if !literal && arg == "--note" {
            let text = args.next().ok_or("--note needs the text to show")?;
            if text.trim().is_empty() || text.chars().count() > MAX_NOTE_CHARS {
                return Err(format!("--note needs 1 to {MAX_NOTE_CHARS} characters"));
            }
            match stops.last_mut() {
                Some(stop) if stop.note.is_none() => stop.note = Some(text.clone()),
                _ => return Err("Each --note must follow its own --find".into()),
            }
            continue;
        }
        if !literal && arg == "--then" {
            append = true;
            continue;
        }
        if !literal && arg == "--" {
            literal = true;
            continue;
        }
        if !literal && arg == "--source" {
            source = true;
            continue;
        }
        if !literal && arg.starts_with('-') {
            return Err(format!("Unknown option: {arg}. Use --help."));
        }
        if path.is_some() {
            return Err("Open one file or directory per CLI request".into());
        }
        path = Some(cwd.join(arg));
    }
    if append && stops.is_empty() {
        return Err("--then adds --find stops to a walkthrough".into());
    }
    if path.is_none() && !stops.is_empty() {
        return Err("--find requires a file".into());
    }
    // Any file: Markdown, HTML, and MDX as documents, and anything else as text, read only. Whether it
    // is UTF-8 is checked when it is read. The Sidelit host's command takes Markdown only, and says so.
    path.map(|p| {
        let path = canonical(&p)?;
        let directory = path.is_dir();
        if directory && source {
            return Err("--source requires a file".into());
        }
        if directory && !stops.is_empty() {
            return Err("--find requires a file".into());
        }
        Ok(Request {
            path,
            directory,
            chosen: false,
            source,
            stops: stops.clone(),
            append,
            anchor: None,
            machine: None,
            review: None,
        })
    })
    .transpose()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_review_takes_one_markdown_file_and_bounded_flags() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("plan.md"), "# Plan").unwrap();
        std::fs::write(dir.path().join("page.html"), "<p>").unwrap();
        let args = |list: &[&str]| list.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        let review = parse_review(&args(&["--", "plan.md"]), dir.path()).unwrap();
        assert_eq!(review.path, canonical(&dir.path().join("plan.md")).unwrap());
        assert_eq!(
            (review.from, review.timeout, review.json),
            (None, REVIEW_TIMEOUT, false)
        );
        let review = parse_review(
            &args(&[
                "--from",
                "Claude Code",
                "--timeout",
                "5",
                "--json",
                "--",
                "plan.md",
            ]),
            dir.path(),
        )
        .unwrap();
        assert_eq!(review.from.as_deref(), Some("Claude Code"));
        assert_eq!((review.timeout, review.json), (5, true));
        for bad in [
            vec![],
            vec!["--", "page.html"],
            vec!["--", "absent.md"],
            vec!["--", "."],
            vec!["--", "plan.md", "plan.md"],
            vec!["--timeout", "4", "--", "plan.md"],
            vec!["--timeout", "86401", "--", "plan.md"],
            vec!["--timeout", "soon", "--", "plan.md"],
            vec!["--from", "", "--", "plan.md"],
            vec!["--from", "a\u{7}b", "--", "plan.md"],
            vec!["--from", "a\u{202e}b", "--", "plan.md"],
            vec!["--wat", "plan.md"],
        ] {
            let error = parse_review(&args(&bad), dir.path()).unwrap_err();
            assert!(
                !error.contains("plan") && !error.contains("absent"),
                "{error}"
            );
        }
        assert!(from_ok(&"x".repeat(40)) && !from_ok(&"x".repeat(41)));
        assert!(is_review(&args(&["review"])) && !is_review(&args(&["--", "review"])));
    }

    #[test]
    fn a_verdict_starts_with_its_own_line_and_prints_as_markdown_or_one_json_line() {
        assert!(verdict_ok("approved", "# Review: approved\n\nNo notes.\n"));
        assert!(verdict_ok(
            "changes",
            "# Review: changes requested\n\n> a\n\nb\n"
        ));
        assert!(!verdict_ok("approved", "# Review: changes requested\n"));
        assert!(!verdict_ok(
            "changes",
            "# Review: changes requested, sort of\n"
        ));
        assert!(!verdict_ok("maybe", "# Review: approved\n"));
        assert!(!verdict_ok(
            "approved",
            &format!("# Review: approved\n{}", "x".repeat(MAX_REVIEW_TEXT))
        ));
        for bad in ["\u{1b}[2J", "\r", "\u{7}", "\u{7f}", "\u{9b}31m", "\u{0}"] {
            assert!(
                !verdict_ok("approved", &format!("# Review: approved\n{bad}\n")),
                "{bad:?}"
            );
        }
        assert!(verdict_ok("approved", "# Review: approved\n\ttab\n"));
        // At the bound, the worst text for JSON (every byte escaped as two) still fits the line the command reads,
        // and the host's line with the message around it.
        for worst in ['"', '\\', '\n'] {
            let head = "# Review: changes requested\n";
            let text = format!(
                "{head}{}",
                worst.to_string().repeat(MAX_REVIEW_TEXT - head.len())
            );
            assert!(verdict_ok("changes", &text));
            let line = serde_json::json!({"v": 1, "verdict": "changes", "text": text}).to_string();
            assert!(line.len() < MAX_REVIEW_LINE, "{}", line.len());
            let message = serde_json::json!({"v": 1, "id": 4294967295u64, "op": "reviewVerdict",
                "request": "h18446744073709551615", "verdict": "changes", "text": text})
            .to_string();
            assert!(message.len() < 256 * 1024, "{}", message.len());
        }
        let text = "# Review: approved\n\nNo notes.\n";
        assert_eq!(verdict_output("approved", text, false), text);
        let line: serde_json::Value =
            serde_json::from_str(verdict_output("approved", text, true).trim_end()).unwrap();
        assert_eq!(
            line,
            serde_json::json!({"schemaVersion": 1, "verdict": "approved", "text": text})
        );
        for why in [
            "dismissed",
            "closed",
            "timeout",
            "quit",
            "lost",
            "not_connected",
            "reviews_unsupported",
            "host_too_old",
        ] {
            assert!(no_verdict(why).starts_with("sidelit: no verdict: "));
        }
    }

    #[test]
    fn caller_cwd_unicode_spaces_and_validation() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("研究 notes.md");
        std::fs::write(&p, "# Hi").unwrap();
        let request = parse(&["--source".into(), "研究 notes.md".into()], dir.path())
            .unwrap()
            .unwrap();
        assert_eq!(request.path, canonical(&p).unwrap());
        assert!(request.source);
        assert!(parse(&["absent.md".into()], dir.path()).is_err());
        assert!(parse(&["--wat".into()], dir.path()).is_err());
        assert!(parse(&["--source".into(), ".".into()], dir.path()).is_err());

        let found = parse(
            &["--find".into(), "a passage".into(), "研究 notes.md".into()],
            dir.path(),
        )
        .unwrap()
        .unwrap();
        assert_eq!(found.stops[0].find, "a passage");
        assert!(found.stops[0].note.is_none() && !found.append);
        let name = "研究 notes.md".to_string();
        let walk = parse(
            &[
                "--then".into(),
                "--find".into(),
                "one".into(),
                "--note".into(),
                "why".into(),
                "--find".into(),
                "two".into(),
                name.clone(),
            ],
            dir.path(),
        )
        .unwrap()
        .unwrap();
        assert!(walk.append);
        assert_eq!(walk.stops.len(), 2);
        assert_eq!(walk.stops[0].note.as_deref(), Some("why"));
        assert!(walk.stops[1].note.is_none());
        for bad in [
            vec!["--note".to_string(), "x".into(), name.clone()],
            vec!["--then".to_string(), name.clone()],
            vec!["--find".to_string(), "a".into()],
            vec![
                "--find".to_string(),
                "a".into(),
                "--note".into(),
                "x".into(),
                "--note".into(),
                "y".into(),
                name.clone(),
            ],
            vec![
                "--find".to_string(),
                "a".into(),
                "--note".into(),
                "x".repeat(501),
                name.clone(),
            ],
        ] {
            assert!(parse(&bad, dir.path()).is_err(), "{bad:?}");
        }
        let too_many: Vec<String> = (0..21)
            .flat_map(|_| ["--find".to_string(), "a".to_string()])
            .chain([name.clone()])
            .collect();
        assert!(parse(&too_many, dir.path()).is_err());
        assert!(parse(&["--find".into()], dir.path()).is_err());
        assert!(parse(
            &["--find".into(), " ".into(), "研究 notes.md".into()],
            dir.path()
        )
        .is_err());
        assert!(parse(
            &["--find".into(), "x".repeat(301), "研究 notes.md".into()],
            dir.path()
        )
        .is_err());
        assert!(parse(&["--find".into(), "x".into(), ".".into()], dir.path()).is_err());

        // Any file is a request; the app opens what is not Markdown, HTML, or MDX read only.
        for name in [
            "page.html",
            "page.mdx",
            "main.rs",
            "config.yaml",
            "Makefile",
        ] {
            let path = dir.path().join(name);
            std::fs::write(&path, "<h1>Preview</h1>").unwrap();
            assert!(parse(
                &[path
                    .file_name()
                    .unwrap()
                    .to_os_string()
                    .into_string()
                    .unwrap()],
                dir.path()
            )
            .is_ok());
        }
        let found = parse(
            &[
                "--find".into(),
                "fn main".into(),
                "--".into(),
                "main.rs".into(),
            ],
            dir.path(),
        )
        .unwrap()
        .unwrap();
        assert_eq!(found.path, canonical(&dir.path().join("main.rs")).unwrap());
        assert_eq!(found.stops[0].find, "fn main");
        assert!(parse(&["absent.rs".into()], dir.path()).is_err());
    }
}
