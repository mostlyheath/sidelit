//! A system notification when an agent hands Sidelit a document while its window is not focused: from this
//! Mac's `sidelit` command, from a Sidelit host's `openRequest`, or a machine that connects with documents
//! waiting. Requests within a moment of each other make one notification.
//!
//! The rule: a notification says only that something arrived, how many, and the machine's Rex label, which
//! `label_ok` holds to letters, digits, `-`, `_`, and `.`. Never a document's name, path, or text, since a lock
//! screen shows it to anyone. Nothing here takes a path: `Arrival` carries none, and `Notice` is made only by
//! `words`.
//!
//! The decision is pure (`Burst`, `decide`, `words`, `Seen`); posting is one call, made only on macOS, never in a
//! `desktop-test` build, and only from inside an app bundle. Whether to notify is the window's switch, which it
//! reports with `set_notify`; until it has, a burst waits for it.

use std::{
    collections::{BTreeMap, HashMap, VecDeque},
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, State};

/// A burst ends this long after its last request...
const QUIET: Duration = Duration::from_millis(1500);
/// ...or this long after its first, whichever comes sooner.
const LONGEST: Duration = Duration::from_secs(4);
/// A burst the window has not said yes or no to by then is dropped.
const UNANSWERED: Duration = Duration::from_secs(15);
/// Entry ids remembered per machine, so a reconnect does not announce the same documents again. A host keeps at
/// most 200.
const SEEN_PER_MACHINE: usize = 256;
const MACHINES: usize = 64;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Arrival {
    /// From this Mac's `sidelit` command.
    Local,
    /// An `openRequest` from the Sidelit host on this machine.
    Remote(String),
    /// A review an agent waits for (`sidelit review`): from this Mac, or from the Sidelit host on that machine.
    Review(Option<String>),
}

/// What arrived while the window was not focused, since the burst began.
#[derive(Debug, Clone)]
pub struct Burst {
    opened: Instant,
    last: Instant,
    local: usize,
    remote: BTreeMap<String, usize>,
    /// Reviews waiting, by machine: `None` for this Mac's.
    reviews: BTreeMap<Option<String>, usize>,
    /// Each machine that connected with documents waiting, and how many its list holds.
    waiting: BTreeMap<String, usize>,
    /// A document in it stayed behind another app to be announced. If nothing is posted after all, the window
    /// comes forward, so that no document arrives unseen.
    held: bool,
}

impl Burst {
    pub fn new(now: Instant) -> Self {
        Burst {
            opened: now,
            last: now,
            local: 0,
            remote: BTreeMap::new(),
            reviews: BTreeMap::new(),
            waiting: BTreeMap::new(),
            held: false,
        }
    }

    pub fn arrive(&mut self, arrival: Arrival, now: Instant) {
        self.last = now;
        match arrival {
            Arrival::Local => self.local += 1,
            Arrival::Remote(machine) => *self.remote.entry(machine).or_default() += 1,
            Arrival::Review(machine) => *self.reviews.entry(machine).or_default() += 1,
        }
    }

    pub fn waiting(&mut self, machine: &str, count: usize, now: Instant) {
        self.last = now;
        self.waiting.insert(machine.to_string(), count);
    }

    /// A machine's list changed with nothing new on it, such as one taken or dismissed from another Mac: the
    /// count it is announced with follows.
    pub fn recount(&mut self, machine: &str, count: usize) {
        if count == 0 {
            self.waiting.remove(machine);
        } else if let Some(waiting) = self.waiting.get_mut(machine) {
            *waiting = count;
        }
    }

    /// When the burst is over.
    fn due(&self) -> Instant {
        (self.last + QUIET).min(self.opened + LONGEST)
    }
}

/// The text of one notification. Only `words` makes one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Notice {
    /// Notifications of one kind replace each other in Notification Center rather than pile up.
    pub kind: &'static str,
    pub body: String,
}

fn machine_words(machine: &str) -> &str {
    if crate::remote::rex::label_ok(machine) {
        machine
    } else {
        "another machine"
    }
}

fn documents(count: usize) -> String {
    if count == 1 {
        "A document".into()
    } else {
        format!("{count} documents")
    }
}

fn reviews(count: usize) -> String {
    if count == 1 {
        "A review".into()
    } else {
        format!("{count} reviews")
    }
}

/// The notification for a burst. Reviews come first, since an agent is waiting; then requests, each already open in
/// a tab. Documents waiting are announced only in a burst without either.
pub fn words(burst: &Burst) -> Option<Notice> {
    let asked: usize = burst.reviews.values().sum();
    if asked > 0 {
        let verb = if asked == 1 { "is" } else { "are" };
        let from = match burst.reviews.keys().collect::<Vec<_>>()[..] {
            [Some(machine)] => format!(" from {}", machine_words(machine)),
            _ => String::new(),
        };
        let documents = burst.local + burst.remote.values().sum::<usize>();
        let also = match documents {
            0 => String::new(),
            1 => ", and a document is ready".into(),
            n => format!(", and {n} documents are ready"),
        };
        return Some(Notice {
            kind: "review",
            body: format!("{}{from} {verb} waiting in Sidelit{also}.", reviews(asked)),
        });
    }
    let remote: usize = burst.remote.values().sum();
    let total = burst.local + remote;
    if total > 0 {
        let verb = if total == 1 { "is" } else { "are" };
        let from = match (burst.local, burst.remote.len()) {
            (0, 1) => format!(
                " from {}",
                machine_words(burst.remote.keys().next().unwrap())
            ),
            _ => String::new(),
        };
        return Some(Notice {
            kind: "arrived",
            body: format!("{}{from} {verb} ready in Sidelit.", documents(total)),
        });
    }
    let waiting: usize = burst.waiting.values().sum();
    if waiting == 0 {
        return None;
    }
    let verb = if waiting == 1 { "is" } else { "are" };
    let on = match burst.waiting.len() {
        1 => machine_words(burst.waiting.keys().next().unwrap()).to_string(),
        machines => format!("{machines} machines"),
    };
    Some(Notice {
        kind: "waiting",
        body: format!("{} {verb} waiting on {on}.", documents(waiting)),
    })
}

#[derive(Debug, PartialEq, Eq)]
pub enum Decision {
    /// Look again then.
    Wait(Instant),
    Post(Notice),
    /// Nothing to say, or not now.
    Drop,
}

/// What to do with a burst at `now`: wait until it is over, then post it, unless the switch is off. Focus is judged
/// when each request arrives, before it brings the window forward; macOS itself shows no banner for the app in front.
pub fn decide(burst: &Burst, enabled: Option<bool>, now: Instant) -> Decision {
    if now < burst.due() {
        return Decision::Wait(burst.due());
    }
    match enabled {
        Some(false) => Decision::Drop,
        None if now < burst.opened + UNANSWERED => Decision::Wait(now + QUIET),
        None => Decision::Drop,
        Some(true) => words(burst).map_or(Decision::Drop, Decision::Post),
    }
}

/// The documents waiting already announced, per machine.
#[derive(Default)]
pub struct Seen(HashMap<String, VecDeque<String>>);

impl Seen {
    /// Notes a machine's list and says whether it holds an entry not seen before.
    pub fn new_entries(&mut self, machine: &str, ids: &[&str]) -> bool {
        if !self.0.contains_key(machine) && self.0.len() >= MACHINES {
            self.0.clear();
        }
        let seen = self.0.entry(machine.to_string()).or_default();
        let mut new = false;
        for id in ids {
            if !seen.iter().any(|s| s == id) {
                new = true;
                if seen.len() >= SEEN_PER_MACHINE {
                    seen.pop_front();
                }
                seen.push_back(id.to_string());
            }
        }
        new
    }
}

#[derive(Default)]
struct Inner {
    enabled: Option<bool>,
    /// macOS did not allow the last notification asked for. Until it allows one, nothing stays behind.
    refused: bool,
    burst: Option<Burst>,
    seen: Seen,
}

#[derive(Default)]
pub struct Arrivals(Mutex<Inner>);

pub fn focused(app: &AppHandle) -> bool {
    app.get_webview_window("main")
        .is_some_and(|window| window.is_focused().unwrap_or(false))
}

/// Notes what arrived and starts the burst's timer when it is the first.
fn note(app: &AppHandle, add: impl FnOnce(&mut Burst, Instant)) {
    let state = app.state::<Arrivals>();
    let mut inner = state.0.lock().unwrap();
    let now = Instant::now();
    let first = inner.burst.is_none();
    add(inner.burst.get_or_insert_with(|| Burst::new(now)), now);
    drop(inner);
    if first {
        let app = app.clone();
        thread::spawn(move || flush(app));
    }
}

fn flush(app: AppHandle) {
    loop {
        let now = Instant::now();
        let state = app.state::<Arrivals>();
        let mut inner = state.0.lock().unwrap();
        let Some(burst) = inner.burst.as_ref() else {
            return;
        };
        match decide(burst, inner.enabled, now) {
            Decision::Wait(at) => {
                drop(inner);
                thread::sleep(at.saturating_duration_since(now));
            }
            Decision::Post(notice) => {
                let held = burst.held;
                inner.burst = None;
                drop(inner);
                let front = app.clone();
                let app = app.clone();
                // Asked again when macOS answers its first question, which can come long after.
                // It runs inside macOS's callback, where a panic could not unwind, so a poisoned lock reads as off.
                post(
                    &notice,
                    move || {
                        app.state::<Arrivals>()
                            .0
                            .lock()
                            .is_ok_and(|inner| inner.enabled == Some(true))
                    },
                    move |posted| {
                        // Inside macOS's callback too: no panic on a poisoned lock.
                        if let Ok(mut inner) = front.state::<Arrivals>().0.lock() {
                            inner.refused = posted == Posted::Refused;
                        }
                        if held && posted != Posted::Yes {
                            crate::service::bring_forward(&front);
                        }
                    },
                );
                return;
            }
            Decision::Drop => {
                let held = burst.held;
                inner.burst = None;
                drop(inner);
                if held {
                    crate::service::bring_forward(&app);
                }
                return;
            }
        }
    }
}

/// Whether this process can post a notification at all: a macOS app bundle that is not a `desktop-test` build.
#[cfg(all(target_os = "macos", not(feature = "desktop-test")))]
fn can_post() -> bool {
    mac::bundled()
}

#[cfg(not(all(target_os = "macos", not(feature = "desktop-test"))))]
fn can_post() -> bool {
    false
}

/// What became of a notification that was asked for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Posted {
    Yes,
    /// macOS does not allow Sidelit's notifications.
    Refused,
    /// The switch was turned off meanwhile, or this build cannot post.
    No,
}

/// What `held` judges by.
#[derive(Debug, Clone, Copy)]
pub struct Standing {
    /// The switch, once the window has said.
    pub enabled: Option<bool>,
    pub can_post: bool,
    pub refused: bool,
    /// The window is on screen: not hidden and not minimized.
    pub shown: bool,
    pub was_focused: bool,
}

/// Whether a document that arrives now stays behind the app in front, to be announced, instead of bringing the
/// window forward: only when the window is on screen but not focused and a notification can say so. With the
/// switch off or not yet known, notifications refused in macOS, or the window hidden or minimized, it comes
/// forward as it always did, so that no document arrives unseen.
pub fn held(standing: Standing) -> bool {
    standing.can_post
        && standing.shown
        && !standing.was_focused
        && !standing.refused
        && standing.enabled == Some(true)
}

pub fn holds(app: &AppHandle, was_focused: bool) -> bool {
    let shown = app.get_webview_window("main").is_some_and(|window| {
        window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(true)
    });
    let state = app.state::<Arrivals>();
    let inner = state.0.lock().unwrap();
    held(Standing {
        enabled: inner.enabled,
        can_post: can_post(),
        refused: inner.refused,
        shown,
        was_focused,
    })
}

/// A document handed over by this Mac's `sidelit` command, or by a Sidelit host's `openRequest`. `was_focused` is
/// `focused` from before the request was queued, and `held` is what `holds` said then: the window was left
/// where it was.
pub fn arrived(app: &AppHandle, arrival: Arrival, was_focused: bool, held: bool) {
    if !was_focused {
        note(app, |burst, now| {
            burst.arrive(arrival, now);
            burst.held |= held;
        });
    }
}

/// A machine's list of documents waiting, as its host gave it. Announced only when it holds one not seen before
/// in this run, so a reconnect is quiet.
pub fn waiting(app: &AppHandle, machine: &str, ids: &[&str]) {
    let new = {
        let state = app.state::<Arrivals>();
        let mut inner = state.0.lock().unwrap();
        let new = inner.seen.new_entries(machine, ids);
        if let Some(burst) = inner.burst.as_mut().filter(|_| !new) {
            burst.recount(machine, ids.len());
        }
        new
    };
    if new && !focused(app) {
        let count = ids.len();
        note(app, |burst, now| burst.waiting(machine, count, now));
    }
}

/// The window's switch, sent when it loads and whenever it changes.
#[tauri::command]
pub fn set_notify(state: State<Arrivals>, on: bool) {
    state.0.lock().unwrap().enabled = Some(on);
}

/// `still` says whether the switch is still on, for when macOS answers. `answered` is told what became of it.
#[cfg(all(target_os = "macos", not(feature = "desktop-test")))]
fn post(notice: &Notice, still: impl Fn() -> bool + 'static, answered: impl Fn(Posted) + 'static) {
    mac::post(notice, still, answered);
}

#[cfg(not(all(target_os = "macos", not(feature = "desktop-test"))))]
fn post(notice: &Notice, still: impl Fn() -> bool + 'static, answered: impl Fn(Posted) + 'static) {
    let _ = (notice, still);
    answered(Posted::No);
}

#[cfg(all(target_os = "macos", not(feature = "desktop-test")))]
mod mac;

#[cfg(test)]
mod tests {
    use super::*;

    fn at(start: Instant, ms: u64) -> Instant {
        start + Duration::from_millis(ms)
    }

    fn burst(arrivals: &[Arrival]) -> Burst {
        burst_at(Instant::now(), arrivals)
    }

    fn burst_at(start: Instant, arrivals: &[Arrival]) -> Burst {
        let mut burst = Burst::new(start);
        for a in arrivals {
            burst.arrive(a.clone(), start);
        }
        burst
    }

    fn remote(machine: &str) -> Arrival {
        Arrival::Remote(machine.into())
    }

    #[test]
    fn stays_behind_only_when_a_notification_can_say_so() {
        let behind = Standing {
            enabled: Some(true),
            can_post: true,
            refused: false,
            shown: true,
            was_focused: false,
        };
        assert!(held(behind));
        // Each of these brings the window forward as before, so nothing arrives unseen.
        for forward in [
            Standing {
                enabled: Some(false),
                ..behind
            },
            Standing {
                enabled: None,
                ..behind
            },
            Standing {
                can_post: false,
                ..behind
            },
            Standing {
                refused: true,
                ..behind
            },
            Standing {
                shown: false,
                ..behind
            },
            Standing {
                was_focused: true,
                ..behind
            },
        ] {
            assert!(!held(forward), "{forward:?}");
        }
    }

    #[test]
    fn a_review_says_one_is_waiting_and_never_who_asked() {
        let body = |arrivals: &[Arrival]| words(&burst(arrivals)).unwrap().body;
        assert_eq!(
            body(&[Arrival::Review(None)]),
            "A review is waiting in Sidelit."
        );
        assert_eq!(
            body(&[Arrival::Review(Some("arthur".into()))]),
            "A review from arthur is waiting in Sidelit."
        );
        assert_eq!(
            body(&[
                Arrival::Review(None),
                Arrival::Review(Some("arthur".into())),
                Arrival::Local
            ]),
            "2 reviews are waiting in Sidelit, and a document is ready."
        );
        assert_eq!(
            body(&[Arrival::Review(Some("bad/label".into()))]),
            "A review from another machine is waiting in Sidelit."
        );
    }

    #[test]
    fn says_what_arrived_and_from_where() {
        let body = |arrivals: &[Arrival]| words(&burst(arrivals)).unwrap().body;
        assert_eq!(body(&[Arrival::Local]), "A document is ready in Sidelit.");
        assert_eq!(
            body(&[remote("arthur")]),
            "A document from arthur is ready in Sidelit."
        );
        assert_eq!(
            body(&[remote("arthur"), remote("arthur")]),
            "2 documents from arthur are ready in Sidelit."
        );
        assert_eq!(
            body(&[Arrival::Local, Arrival::Local, Arrival::Local]),
            "3 documents are ready in Sidelit."
        );
        // From more than one place: no machine named.
        assert_eq!(
            body(&[Arrival::Local, remote("arthur")]),
            "2 documents are ready in Sidelit."
        );
        assert_eq!(
            body(&[remote("arthur"), remote("ford")]),
            "2 documents are ready in Sidelit."
        );
        assert_eq!(words(&burst(&[])), None);
    }

    #[test]
    fn says_how_many_wait_on_a_machine() {
        let start = Instant::now();
        let mut b = Burst::new(start);
        b.waiting("arthur", 1, start);
        assert_eq!(
            words(&b),
            Some(Notice {
                kind: "waiting",
                body: "A document is waiting on arthur.".into()
            })
        );
        b.waiting("arthur", 3, start);
        assert_eq!(
            words(&b).unwrap().body,
            "3 documents are waiting on arthur."
        );
        b.waiting("ford", 2, start);
        assert_eq!(
            words(&b).unwrap().body,
            "5 documents are waiting on 2 machines."
        );
        // A request in the same burst is what the notification is about.
        b.arrive(remote("ford"), start);
        assert_eq!(
            words(&b),
            Some(Notice {
                kind: "arrived",
                body: "A document from ford is ready in Sidelit.".into()
            })
        );
    }

    /// The rule: only a count, fixed words, and a machine label `label_ok` accepts ever reach a notification.
    #[test]
    fn a_notification_never_holds_a_name_a_path_or_text() {
        let hostile = [
            "/Users/someone/secret plan.md",
            "../report.md",
            "a b",
            "-rf",
            "machine\nsecond line",
            "",
            "é",
            &"x".repeat(65),
        ];
        for name in hostile {
            for b in [burst(&[remote(name)]), {
                let mut b = Burst::new(Instant::now());
                b.waiting(name, 2, Instant::now());
                b
            }] {
                let body = words(&b).unwrap().body;
                assert!(!body.contains(name) || name.is_empty(), "{body}");
                assert!(body.contains("another machine"), "{body}");
            }
        }
        // Every word is fixed but the count and the label.
        let shape = |body: &str| {
            body.split(' ').all(|word| {
                [
                    "A",
                    "document",
                    "documents",
                    "is",
                    "are",
                    "ready",
                    "in",
                    "Sidelit.",
                    "from",
                    "waiting",
                    "on",
                    "machines.",
                    "arthur",
                    "arthur.",
                    "another",
                    "machine",
                    "machine.",
                ]
                .contains(&word)
                    || word.parse::<usize>().is_ok()
            })
        };
        for arrivals in [
            vec![Arrival::Local],
            vec![remote("arthur"); 4],
            vec![remote("bad/label")],
            vec![Arrival::Local, remote("arthur")],
        ] {
            let body = words(&burst(&arrivals)).unwrap().body;
            assert!(shape(&body), "{body}");
        }
    }

    #[test]
    fn a_burst_makes_one_notification_once_it_is_over() {
        let start = Instant::now();
        let mut b = Burst::new(start);
        b.arrive(Arrival::Local, start);
        assert_eq!(
            decide(&b, Some(true), at(start, 100)),
            Decision::Wait(at(start, 1500))
        );
        // Another request moves the end, but never past the longest a burst lasts.
        b.arrive(Arrival::Local, at(start, 1000));
        assert_eq!(
            decide(&b, Some(true), at(start, 1100)),
            Decision::Wait(at(start, 2500))
        );
        for ms in [1800, 2600, 3400] {
            b.arrive(Arrival::Local, at(start, ms));
        }
        assert_eq!(
            decide(&b, Some(true), at(start, 3500)),
            Decision::Wait(at(start, 4000))
        );
        assert_eq!(
            decide(&b, Some(true), at(start, 4000)),
            Decision::Post(Notice {
                kind: "arrived",
                body: "5 documents are ready in Sidelit.".into()
            })
        );
    }

    #[test]
    fn nothing_while_switched_off() {
        let start = Instant::now();
        let b = burst_at(start, &[Arrival::Local]);
        let later = at(start, 5000);
        assert_eq!(decide(&b, Some(false), later), Decision::Drop);
        assert!(matches!(decide(&b, Some(true), later), Decision::Post(_)));
    }

    #[test]
    fn a_burst_waits_for_the_window_to_say_whether_to_notify() {
        let start = Instant::now();
        let b = burst_at(start, &[Arrival::Local]);
        assert_eq!(
            decide(&b, None, at(start, 5000)),
            Decision::Wait(at(start, 6500))
        );
        assert_eq!(decide(&b, None, at(start, 15_000)), Decision::Drop);
    }

    #[test]
    fn a_count_waiting_follows_the_list_during_a_burst() {
        let start = Instant::now();
        let mut b = Burst::new(start);
        b.waiting("arthur", 3, start);
        // Taken or dismissed from another Mac before the burst is over.
        b.recount("arthur", 1);
        assert_eq!(words(&b).unwrap().body, "A document is waiting on arthur.");
        // A machine not in the burst is not added by a recount.
        b.recount("ford", 2);
        assert_eq!(words(&b).unwrap().body, "A document is waiting on arthur.");
        b.recount("arthur", 0);
        assert_eq!(words(&b), None);
        assert_eq!(decide(&b, Some(true), at(start, 5000)), Decision::Drop);
    }

    #[test]
    fn waiting_documents_are_announced_once_each() {
        let mut seen = Seen::default();
        assert!(!seen.new_entries("arthur", &[]));
        assert!(seen.new_entries("arthur", &["a", "b"]));
        // A reconnect gives the same list.
        assert!(!seen.new_entries("arthur", &["a", "b"]));
        assert!(!seen.new_entries("arthur", &["b"]));
        assert!(seen.new_entries("arthur", &["c", "b"]));
        // Another machine's ids are its own.
        assert!(seen.new_entries("ford", &["a"]));
        // Bounded: the oldest are forgotten first.
        let many: Vec<String> = (0..SEEN_PER_MACHINE + 10).map(|i| i.to_string()).collect();
        let ids: Vec<&str> = many.iter().map(String::as_str).collect();
        assert!(seen.new_entries("zaphod", &ids));
        assert_eq!(seen.0["zaphod"].len(), SEEN_PER_MACHINE);
        assert!(!seen.new_entries("zaphod", &ids[10..]));
        for i in 0..MACHINES + 1 {
            seen.new_entries(&format!("m{i}"), &["x"]);
        }
        assert!(seen.0.len() <= MACHINES);
    }
}
