//! Reading an agent's input box from the end of its screen, as `rex capture --format=vt` gives it. Seen on
//! 2026-12-09 (ROADMAP.md, "What Rex really does"): Claude Code draws its input as a line beginning `❯` between two
//! rules of `─`, and Codex as a line beginning `›` followed by a blank line; each shows a hint in dim text while the
//! input is empty. Anything else is not known to be empty.
use super::Agent;

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Composer {
    /// The input box holds nothing, or only the dim hint.
    Empty,
    /// The input box holds text that is not dim.
    Typed,
    /// No input box this reader knows was found.
    Unknown,
}

/// How many of the screen's last lines are looked at.
const LINES: usize = 40;

/// The cells of each line, as (character, dim), with styles read from SGR sequences and cursor moves to the right
/// as spaces. Other sequences are dropped.
fn cells(vt: &str) -> Vec<Vec<(char, bool)>> {
    let mut lines = vec![Vec::new()];
    let mut dim = false;
    let mut chars = vt.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\x1b' => match chars.next() {
                Some('[') => {
                    let mut params = String::new();
                    let mut last = None;
                    for c in chars.by_ref() {
                        if ('\x40'..='\x7e').contains(&c) {
                            last = Some(c);
                            break;
                        }
                        if params.len() < 256 {
                            params.push(c);
                        }
                    }
                    match last {
                        Some('m') => dim = sgr(&params, dim),
                        Some('C') => {
                            let n = params.parse::<usize>().unwrap_or(1).min(512);
                            lines
                                .last_mut()
                                .unwrap()
                                .extend(std::iter::repeat_n((' ', false), n));
                        }
                        _ => {}
                    }
                }
                Some(']') => {
                    // An OSC ends at BEL or at ESC \.
                    while let Some(c) = chars.next() {
                        if c == '\x07' || (c == '\x1b' && chars.next_if_eq(&'\\').is_some()) {
                            break;
                        }
                    }
                }
                _ => {}
            },
            '\n' => lines.push(Vec::new()),
            c if (c as u32) < 0x20 || c == '\x7f' => {}
            c => lines.last_mut().unwrap().push((c, dim)),
        }
    }
    lines
}

/// The dim state after an SGR sequence's parameters.
fn sgr(params: &str, mut dim: bool) -> bool {
    let mut parts = params.split([';', ':']).peekable();
    while let Some(part) = parts.next() {
        match part {
            "" | "0" => dim = false,
            "2" => dim = true,
            "22" => dim = false,
            // A color's own numbers follow it.
            "38" | "48" | "58" => match parts.next() {
                Some("5") => {
                    parts.next();
                }
                Some("2") => {
                    for _ in 0..3 {
                        parts.next();
                    }
                }
                _ => {}
            },
            _ => {}
        }
    }
    dim
}

fn blank(line: &[(char, bool)]) -> bool {
    line.iter().all(|(c, _)| c.is_whitespace())
}

fn rule(line: &[(char, bool)]) -> bool {
    let drawn: Vec<char> = line
        .iter()
        .map(|(c, _)| *c)
        .filter(|c| !c.is_whitespace())
        .collect();
    drawn.len() >= 3 && drawn.iter().all(|&c| c == '─')
}

/// What `agent`'s input box holds, read from the end of its screen.
pub fn composer(agent: Agent, vt: &str) -> Composer {
    let marker = match agent {
        Agent::Claude => '❯',
        Agent::Codex => '›',
        Agent::Other => return Composer::Unknown,
    };
    let mut lines = cells(vt);
    while lines.last().is_some_and(|l| blank(l)) {
        lines.pop();
    }
    let from = lines.len().saturating_sub(LINES);
    let lines = &lines[from..];
    let Some(at) = lines
        .iter()
        .rposition(|l| l.first().map(|(c, _)| *c) == Some(marker))
    else {
        return Composer::Unknown;
    };
    let framed = match agent {
        Agent::Claude => {
            at > 0 && rule(&lines[at - 1]) && lines.get(at + 1).is_some_and(|l| rule(l))
        }
        // A second line of input would stand where the blank line is.
        _ => lines.get(at + 1).is_none_or(|l| blank(l)),
    };
    let content = &lines[at][1..];
    let empty = content.iter().all(|(c, dim)| c.is_whitespace() || *dim);
    match (framed, empty) {
        (true, true) => Composer::Empty,
        (_, false) => Composer::Typed,
        (false, true) => Composer::Unknown,
    }
}
