//! Documents on another machine, read through the Sidelit host there (docs/host-protocol.md),
//! reached by running the `rex` command, or `ssh` for a machine the person added (`ssh.rs`). Read only: the protocol
//! has no way to write.
//!
//! A remote document or folder is named to the window as `remote://MACHINE/ABSOLUTE/PATH`. No
//! local absolute path can equal it, so every local filesystem command refuses it (`files::identity`
//! takes absolute paths only), and every command here refuses anything else. The window chooses
//! only among the machines Rex lists, read again on every call, and the ones the person added over SSH and
//! Rust remembered, and among paths Rust granted: the ones a host sent in an `openRequest`, the ones the person
//! confirmed in a native dialog, and a code or text file an open document there links to, in that document's
//! folder or a granted one (`linked`). It never names an address, a port, or a command.
mod claude;
mod lines;
mod link;
mod pdf;
mod pi;
pub mod rex;
pub mod ssh;
#[cfg(test)]
mod support;

use crate::{cli, files::Snapshot, service::Image};
pub use claude::CLAUDE_REQUESTS;
use link::{
    Delivery, Endpoint, Events, Failure, Link, Local, OpenRequest, Reach, ReviewLine,
    ReviewRequest, State, Status, Waiting,
};
pub use pi::{PI_ANSWERS, PI_REQUESTS};
use rex::{Asked, Rex};
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, OnceLock},
    thread,
    time::Duration,
};
use tauri::{AppHandle, Emitter, State as Managed};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

pub use sidelit_client::PREFIX;
const _: () = assert!(sidelit_client::TEXT_LIMIT as u64 == crate::files::MAX_BYTES);
const MAX_GRANTS: usize = 4096;
const MAX_LINKS: usize = 8;
const MAX_ENTRIES: usize = 1000;

type Result<T> = std::result::Result<T, String>;

/// An absolute path as the protocol names one: UTF-8, no `.` or `..`, no empty part.
pub fn clean(path: &str) -> Option<PathBuf> {
    sidelit_client::clean_path(path).then(|| PathBuf::from(path))
}

pub fn identity(machine: &str, path: &Path) -> String {
    format!("{PREFIX}{machine}{}", path.to_string_lossy())
}

/// The machine and path a remote identity names. A local path is refused.
pub fn parse(id: &str) -> Result<(String, PathBuf)> {
    sidelit_client::parse_identity(id, machine_ok)
        .map(|(machine, path)| (machine.to_owned(), PathBuf::from(path)))
        .ok_or_else(|| "Not a document on another machine.".to_string())
}

/// A machine's label as an identity carries it: one Rex lists (`rex::label_ok`), or a destination added over SSH,
/// which may be `USER@NAME`.
pub fn machine_ok(label: &str) -> bool {
    rex::label_ok(label) || ssh::destination_ok(label)
}

/// What Rust lets the window read on each machine, for this run of the app.
#[derive(Default)]
struct Grants {
    pdfs: HashMap<String, HashSet<PathBuf>>,
    documents: HashMap<String, HashSet<PathBuf>>,
    folders: HashMap<String, HashSet<PathBuf>>,
    open: HashMap<String, HashSet<PathBuf>>,
}

fn insert(map: &mut HashMap<String, HashSet<PathBuf>>, machine: &str, path: &Path) -> Result<()> {
    let set = map.entry(machine.to_string()).or_default();
    if set.len() >= MAX_GRANTS && !set.contains(path) {
        return Err("Sidelit has opened too many files on that machine.".into());
    }
    set.insert(path.to_path_buf());
    Ok(())
}

impl Grants {
    fn folder(&self, machine: &str, path: &Path) -> bool {
        self.folders
            .get(machine)
            .is_some_and(|folders| folders.iter().any(|f| path.starts_with(f)))
    }

    fn document(&self, machine: &str, path: &Path) -> bool {
        self.documents
            .get(machine)
            .is_some_and(|docs| docs.contains(path))
            || self.folder(machine, path)
    }

    fn opened(&self, machine: &str, path: &Path) -> bool {
        self.open
            .get(machine)
            .is_some_and(|open| open.contains(path))
    }

    /// Whether the window may read a file as a document. Markdown: granted by itself or by its folder. A code or
    /// other text file: only granted by itself, by a host's `openRequest`, the person's choice from the list, or a
    /// link from an open document (`linked`); a granted folder is for the Markdown in it. HTML and MDX: never.
    fn readable(&self, machine: &str, path: &Path) -> bool {
        if crate::files::markdown(path) {
            return self.document(machine, path);
        }
        crate::files::plain_text(path)
            && self
                .documents
                .get(machine)
                .is_some_and(|docs| docs.contains(path))
    }
}

/// How the window learns what happens, and how a request from a host reaches its queue.
pub trait Sink: Send + Sync {
    fn status(&self, status: &Status);
    fn changed(&self, id: &str);
    /// True once the request is queued for the window, as a command-line request is. `forward` brings the
    /// window forward too.
    fn queue(&self, request: cli::Request, forward: bool) -> bool;
    /// A machine's list of documents waiting changed.
    fn waiting(&self, list: &MachineWaiting);
    /// Whether the window is focused.
    fn focused(&self) -> bool;
    /// Whether a document arriving now stays behind and is announced instead of bringing the window forward.
    fn holds(&self, was_focused: bool) -> bool;
    /// A host's `openRequest` was queued: an agent there handed over a document. `was_focused` is `focused` from
    /// before it was queued, and `held` what `holds` said then. Not called for one the person took from the list.
    fn arrived(&self, machine: &str, was_focused: bool, held: bool);
    /// Where reviews are held, when this window takes them.
    fn verdicts(&self) -> Option<&crate::verdicts::Verdicts> {
        None
    }
    /// A review ended without the window: `withdrawn`, `lost`, or `replaced`.
    fn review_ended(&self, id: &str, why: &str) {
        let _ = (id, why);
    }
    /// A review was queued, as `arrived` is for a document.
    fn review_arrived(&self, machine: &str, was_focused: bool, held: bool) {
        let _ = (machine, was_focused, held);
    }
}

/// The way back to a command on another machine, as a review's reply.
struct RemoteReply(ReviewLine);

impl crate::verdicts::Reply for RemoteReply {
    fn unchanged(&self, document: &str, hash: &str) -> bool {
        parse(document).is_ok_and(|(_, path)| self.0.unchanged(&path, hash))
    }
    fn verdict(
        &self,
        verdict: &str,
        text: &str,
    ) -> std::result::Result<(), crate::verdicts::Undelivered> {
        use crate::verdicts::Undelivered;
        match self.0.verdict(verdict, text) {
            Ok(()) => Ok(()),
            // The host has no such review any more, or the connection it came on is gone.
            Err(Delivery::Refused(_)) => Err(Undelivered::Gone),
            Err(Delivery::Unsent(link::NOT_CONNECTED)) => Err(Undelivered::Gone),
            Err(_) => Err(Undelivered::Failed),
        }
    }
    fn none(&self, why: &'static str) {
        self.0.none(why);
    }
}

/// A document an agent on another machine handed over while no app took it, as the window sees
/// it: where it is, when, and whether it has a walkthrough. Never its text.
#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WaitingEntry {
    /// The host's id for the entry, for `remote_take` and `remote_dismiss`.
    id: String,
    /// The document's remote identity.
    path: String,
    /// Seconds since 1970, on that machine's clock.
    at: u64,
    walk: bool,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MachineWaiting {
    machine: String,
    /// Newest first. Empty when there are none, or none can be shown.
    entries: Vec<WaitingEntry>,
    /// The machine stopped answering, so its list is empty because none can be taken now, not because none wait. The
    /// window keeps the last list it drew, greyed, until a list comes again.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    away: bool,
}

/// The window's view of a remote document, shaped as a local `open_document` answer.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Opened {
    path: String,
    parent: String,
    snapshot: Snapshot,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    path: String,
    name: String,
    directory: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Listing {
    path: String,
    entries: Vec<Entry>,
    truncated: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Machines {
    /// Whether the rex command was found.
    rex: bool,
    machines: Vec<Status>,
    /// The machines in the list that are reached over SSH, which the person added.
    ssh: Vec<String>,
    /// Machines the person added over SSH that Rex lists too: Rex reaches those, and the window says so.
    shadowed: Vec<String>,
}

/// A path the host resolved, before the person is asked about it.
#[derive(Debug)]
pub struct Resolved {
    machine: String,
    path: PathBuf,
    folder: bool,
    host: link::Pinned,
}

type Lister = dyn Fn() -> Result<Vec<String>> + Send + Sync;

pub struct Inner {
    transfers: Mutex<pdf::Transfers>,
    links: Mutex<HashMap<String, Arc<Link>>>,
    grants: Mutex<Grants>,
    /// Each connected machine's list of documents waiting, as its host last gave it.
    waiting: Mutex<HashMap<String, Vec<WaitingEntry>>>,
    sink: OnceLock<Arc<dyn Sink>>,
    reach: Arc<dyn Reach>,
    /// The machines Rex lists, read again each time.
    listed: Box<Lister>,
    /// The machines the person added over SSH.
    store: Option<Arc<ssh::Store>>,
    /// What was open on a machine when a request went to Pi there, in memory only.
    requests: pi::Captures,
    pi_sent: pi::Sent,
    /// The Explain and Review requests among them: only these have an answer to ask for.
    pi_asked: pi::Sent,
    /// The Claude Code sessions listed on other machines and the requests sent to them, in memory only.
    claude: Mutex<claude::Kept>,
}

#[derive(Clone)]
pub struct Remote(Arc<Inner>);

impl Default for Remote {
    fn default() -> Self {
        Self::with_ssh(ssh::Ssh::system())
    }
}

impl Remote {
    fn with_ssh(ssh: ssh::Ssh) -> Self {
        let store = ssh::Store::for_app();
        Remote::with_store(
            Arc::new(Routed {
                rex: ThroughRex(None),
                ssh: ThroughSsh(ssh),
                store: store.clone(),
            }),
            Box::new(|| {
                Rex::find()
                    .ok_or_else(|| rex::unavailable().to_string())?
                    .machines()
            }),
            store,
        )
    }

    #[cfg(test)]
    pub fn new(reach: Arc<dyn Reach>, listed: Box<Lister>) -> Self {
        Remote::with_store(reach, listed, None)
    }

    fn with_store(
        reach: Arc<dyn Reach>,
        listed: Box<Lister>,
        store: Option<Arc<ssh::Store>>,
    ) -> Self {
        Remote(Arc::new(Inner {
            transfers: Mutex::default(),
            links: Mutex::default(),
            grants: Mutex::default(),
            waiting: Mutex::default(),
            sink: OnceLock::new(),
            reach,
            listed,
            store,
            requests: Default::default(),
            pi_sent: Default::default(),
            pi_asked: Default::default(),
            claude: Default::default(),
        }))
    }

    pub fn attach(&self, sink: Arc<dyn Sink>) {
        let _ = self.0.sink.set(sink);
    }

    /// At exit: stops every link without waiting. Each forward's script also stops its forward
    /// when this process ends, since its standard input closes with it.
    pub fn shutdown(&self) {
        let links: Vec<Arc<Link>> = self.0.links.lock().unwrap().values().cloned().collect();
        for link in links {
            link.stop("Sidelit quit.");
        }
    }
}

impl Inner {
    /// Grants the document an `openRequest` or the person's choice from the list names, and queues it for the
    /// window. True once it is queued.
    fn grant_and_queue(
        &self,
        machine: &str,
        request: OpenRequest,
        forward: bool,
        chosen: bool,
        review: Option<cli::Waiting>,
    ) -> bool {
        let Some(sink) = self.sink.get() else {
            return false;
        };
        // An agent on that machine asked for this document, so the window may open it.
        let pdf = crate::files::pdf(&request.path);
        let new = {
            let mut grants = self.grants.lock().unwrap();
            let new = if pdf {
                !grants
                    .pdfs
                    .get(machine)
                    .is_some_and(|set| set.contains(&request.path))
            } else {
                !grants.readable(machine, &request.path)
            };
            let map = if pdf {
                &mut grants.pdfs
            } else {
                &mut grants.documents
            };
            if new && insert(map, machine, &request.path).is_err() {
                return false;
            }
            new
        };
        let queued = sink.queue(
            cli::Request {
                path: PathBuf::from(identity(machine, &request.path)),
                directory: false,
                chosen,
                source: request.source,
                stops: request.stops,
                append: request.append,
                anchor: None,
                machine: Some(machine.to_string()),
                review,
            },
            forward,
        );
        if !queued && new {
            let mut grants = self.grants.lock().unwrap();
            let map = if pdf {
                &mut grants.pdfs
            } else {
                &mut grants.documents
            };
            if let Some(docs) = map.get_mut(machine) {
                docs.remove(&request.path);
            }
        }
        queued
    }
}

impl Events for Inner {
    fn status(&self, status: &Status) {
        if let Some(sink) = self.sink.get() {
            sink.status(status);
        }
    }

    fn changed(&self, machine: &str, path: &Path) {
        if let Some(sink) = self.sink.get() {
            sink.changed(&identity(machine, path));
        }
    }

    fn open_request(&self, machine: &str, request: OpenRequest) -> bool {
        // Judged before queueing. A document that arrives while the window is behind another app stays there
        // and is announced, when a notification can say so; otherwise queueing brings the window forward.
        let was_focused = self.sink.get().is_some_and(|sink| sink.focused());
        let held = self.sink.get().is_some_and(|sink| sink.holds(was_focused));
        let queued = self.grant_and_queue(machine, request, !held, false, None);
        if queued {
            if let Some(sink) = self.sink.get() {
                sink.arrived(machine, was_focused, held);
            }
        }
        queued
    }

    fn review(
        &self,
        machine: &str,
        request: ReviewRequest,
        line: ReviewLine,
    ) -> std::result::Result<(), &'static str> {
        let sink = self.sink.get().ok_or("refused")?;
        let verdicts = sink.verdicts().ok_or("refused")?;
        let was_focused = sink.focused();
        let held = sink.holds(was_focused);
        let document = identity(machine, &request.path);
        let (id, replaced) = verdicts.add(
            &document,
            None,
            Some(machine),
            Some(&request.key),
            Arc::new(RemoteReply(line)),
        )?;
        if let Some(old) = replaced {
            sink.review_ended(&old, "replaced");
        }
        let open = OpenRequest {
            path: request.path,
            source: false,
            stops: Vec::new(),
            append: false,
        };
        let waiting = cli::Waiting {
            id: id.clone(),
            from: request.from,
        };
        if !self.grant_and_queue(machine, open, !held, false, Some(waiting)) {
            verdicts.forget(&id);
            return Err("refused");
        }
        sink.review_arrived(machine, was_focused, held);
        Ok(())
    }

    fn review_withdrawn(&self, machine: &str, key: &str, answered: bool) {
        let Some(sink) = self.sink.get() else { return };
        if let Some(id) = sink.verdicts().and_then(|v| v.withdrawn(machine, key)) {
            sink.review_ended(&id, if answered { "answered" } else { "withdrawn" });
        }
    }

    fn reviews_lost(&self, machine: &str) {
        let Some(sink) = self.sink.get() else { return };
        for id in sink.verdicts().map(|v| v.lost(machine)).unwrap_or_default() {
            sink.review_ended(&id, "lost");
        }
    }

    fn replaced(&self, machine: &str) {
        let mut grants = self.grants.lock().unwrap();
        grants.documents.remove(machine);
        grants.pdfs.remove(machine);
        grants.folders.remove(machine);
        grants.open.remove(machine);
    }

    fn waiting(&self, machine: &str, entries: Option<Vec<Waiting>>) {
        // Only a dropped link says `None`; a failed ask on a live one says nothing at all.
        let away = entries.is_none();
        let entries: Vec<WaitingEntry> = entries
            .unwrap_or_default()
            .into_iter()
            .map(|w| WaitingEntry {
                id: w.id,
                path: identity(machine, &w.path),
                at: w.at,
                walk: w.walk,
            })
            .collect();
        {
            let mut waiting = self.waiting.lock().unwrap();
            if waiting
                .get(machine)
                .map_or(entries.is_empty(), |e| *e == entries)
            {
                return;
            }
            if entries.is_empty() {
                waiting.remove(machine);
            } else {
                waiting.insert(machine.to_string(), entries.clone());
            }
        }
        if let Some(sink) = self.sink.get() {
            sink.waiting(&MachineWaiting {
                machine: machine.to_string(),
                entries,
                away,
            });
        }
    }
}

fn verified(reply: Map<String, Value>) -> Result<Snapshot> {
    let sidelit_client::TextSnapshot { text, hash } =
        sidelit_client::text_snapshot(reply).ok_or(link::UNREADABLE)?;
    Ok(Snapshot { text, hash })
}

fn path_field(reply: &Map<String, Value>, name: &str) -> Result<PathBuf> {
    reply
        .get(name)
        .and_then(Value::as_str)
        .and_then(clean)
        .ok_or_else(|| "The Sidelit host's answer could not be read.".into())
}

const NOT_GRANTED: &str = "Sidelit has not been allowed to read that on that machine.";
const OUTSIDE: &str = "That image is outside the folders Sidelit may read on that machine.";
const IMAGE_FROM: &str = "Only a Markdown document's images are read from that machine.";
/// Why a link from a document on another machine to a code or text file there does not open. The window shows
/// these as they are; `tests/remote-text.test.ts` holds its copies to them.
pub const LINK_OUTSIDE: &str =
    "That file is outside this document's folder and the folders Sidelit may read on that machine.";
/// What is said of a code or text file when the connected host did not list `textFiles`: of a link to one, and of
/// one already open when its machine comes back as an older host. That host is asked nothing about the file. A
/// host that is running keeps its version when the install line is run again, so the remedy names both steps; the
/// app starts a host only when none answers (`ThroughRex::reach`), which is so once that one is stopped.
pub const TEXT_TOO_OLD: &str = "The Sidelit host on that machine is too old to open code and text files. Run the install line there again, then sidelit-host stop there; Sidelit starts the new host when it reconnects.";
/// What follows the install line wherever a running host is too old, in `TEXT_TOO_OLD`'s words.
pub const THEN_STOP: &str =
    "then sidelit-host stop there; Sidelit starts the new host when it reconnects.";
const LINK_KIND: &str = "Only a link to a code or text file opens this way.";
const CHANGED_WHILE_ASKING: &str = "That machine changed while Sidelit was asking.";

/// Whether a path has a hidden part (a name that begins with `.`) below every folder that admits it: the linking
/// document's folder, and each folder the person allowed on that machine. A folder they opened or allowed is
/// theirs to have chosen, hidden or not; what lies hidden below it was not chosen.
fn hidden_below(grants: &Grants, machine: &str, folder: &Path, path: &Path) -> bool {
    let allowed = grants.folders.get(machine);
    std::iter::once(folder)
        .chain(allowed.into_iter().flatten().map(PathBuf::as_path))
        .filter_map(|base| path.strip_prefix(base).ok())
        .all(|below| {
            below
                .components()
                .any(|part| part.as_os_str().as_encoded_bytes().starts_with(b"."))
        })
}

/// The raster type an image's own bytes name, by their first bytes.
fn raster(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        Some("image/jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}
const GONE: &str =
    "That document is no longer waiting. It may have been opened or dismissed from another Mac.";

impl Inner {
    /// What the person added over SSH.
    fn remembered(&self) -> Vec<String> {
        self.store.as_ref().map(|s| s.list()).unwrap_or_default()
    }

    /// Every machine the window may name, read again each time: the ones Rex lists, then the ones added over SSH that
    /// Rex does not list (Rex wins), and the added ones Rex does list. Rex being absent or failing is no failure when
    /// machines were added over SSH.
    fn known(&self) -> Result<(Vec<String>, Vec<String>, Vec<String>)> {
        let added = self.remembered();
        let rex = match (self.listed)() {
            Ok(labels) => labels,
            Err(e) if added.is_empty() => return Err(e),
            Err(_) => Vec::new(),
        };
        let (shadowed, ssh): (Vec<String>, Vec<String>) = added
            .into_iter()
            .partition(|a| rex.iter().any(|r| r.eq_ignore_ascii_case(a)));
        Ok((rex, ssh, shadowed))
    }

    fn listed(&self, machine: &str) -> Result<()> {
        let (rex, ssh, _) = self.known()?;
        if rex.iter().chain(&ssh).any(|m| m == machine) {
            Ok(())
        } else if !rex::preference::active() {
            Err(rex::unavailable().into())
        } else if self.store.is_some() {
            Err("Rex does not list that machine, and it was not added over SSH.".into())
        } else {
            Err("Rex does not list that machine.".into())
        }
    }

    /// Before a look at a request already sent to a machine: with a live connection to it nothing is asked of Rex,
    /// since the look goes through that connection, which was made while Rex listed the machine, and names nothing
    /// to Rex. A request is looked at every second and a half, and for as long as its session there sits idle, and
    /// `rex hosts` is a subprocess. Only with no live connection is Rex asked whether it still lists the machine.
    fn reachable(&self, machine: &str) -> Result<()> {
        let link = self.links.lock().unwrap().get(machine).cloned();
        if link.is_some_and(|link| link.pinned().is_some()) {
            return Ok(());
        }
        self.listed(machine)
    }

    /// Whether a destination may be offered to the person: well formed, not already added, not one Rex reaches,
    /// and room for it.
    fn ssh_check(&self, destination: &str) -> Result<()> {
        if !ssh::destination_ok(destination) {
            return Err(ssh::REFUSED.into());
        }
        let store = self
            .store
            .as_ref()
            .ok_or("This build of Sidelit does not add machines over SSH.")?;
        let added = store.list();
        if added.iter().any(|m| m.eq_ignore_ascii_case(destination)) {
            return Err("That machine is already added.".into());
        }
        // Rex failing or missing says nothing: Rex reaches only what it lists.
        if (self.listed)()
            .is_ok_and(|labels| labels.iter().any(|l| l.eq_ignore_ascii_case(destination)))
        {
            return Err("Rex already reaches that machine.".into());
        }
        if added.len() >= ssh::MAX_MACHINES {
            return Err(format!(
                "Sidelit keeps at most {} machines added over SSH. Forget one first.",
                ssh::MAX_MACHINES
            ));
        }
        Ok(())
    }

    /// Remembers what the person confirmed, checking again, since Rex may have listed it while they decided.
    fn ssh_add(&self, destination: &str) -> Result<String> {
        self.ssh_check(destination)?;
        self.store
            .as_ref()
            .ok_or("This build of Sidelit does not add machines over SSH.")?
            .add(destination)?;
        Ok(destination.to_string())
    }

    fn ssh_forget(&self, machine: &str) -> Result<()> {
        let store = self
            .store
            .as_ref()
            .ok_or("This build of Sidelit does not add machines over SSH.")?;
        // As it was added, whatever case the window has it in.
        let Some(machine) = store
            .list()
            .into_iter()
            .find(|m| m.eq_ignore_ascii_case(machine))
        else {
            return Err("That machine was not added over SSH.".into());
        };
        let machine = machine.as_str();
        store.forget(machine)?;
        // A label Rex lists too is Rex's link, which stays.
        if self
            .known()
            .is_ok_and(|(rex, _, _)| rex.iter().any(|r| r.eq_ignore_ascii_case(machine)))
        {
            return Ok(());
        }
        if let Some(link) = self.links.lock().unwrap().remove(machine) {
            link.stop("Forgotten.");
        }
        self.replaced(machine);
        self.waiting.lock().unwrap().remove(machine);
        Ok(())
    }

    fn link(&self, machine: &str) -> Result<Arc<Link>> {
        self.links
            .lock()
            .unwrap()
            .get(machine)
            .cloned()
            .ok_or_else(|| link::NOT_CONNECTED.into())
    }

    pub fn machines(&self, rex: bool) -> Result<Machines> {
        let (mut labels, ssh, shadowed) = self.known()?;
        labels.extend(ssh.iter().cloned());
        let links = self.links.lock().unwrap();
        let machines = labels
            .into_iter()
            .map(|machine| match links.get(&machine) {
                Some(link) => link.status(),
                None => Status {
                    machine,
                    state: State::NotConnected {
                        reason: "Not connected.".into(),
                    },
                },
            })
            .collect();
        Ok(Machines {
            rex,
            machines,
            ssh,
            shadowed,
        })
    }

    pub fn statuses(&self) -> Vec<Status> {
        let mut all: Vec<Status> = self
            .links
            .lock()
            .unwrap()
            .values()
            .map(|l| l.status())
            .collect();
        all.sort_by(|a, b| a.machine.cmp(&b.machine));
        all
    }

    pub fn connect(self: &Arc<Self>, machine: &str) -> Result<Status> {
        self.listed(machine)?;
        let link = {
            let mut links = self.links.lock().unwrap();
            let running = links.values().filter(|l| l.running()).count();
            if running >= MAX_LINKS && !links.get(machine).is_some_and(|l| l.running()) {
                return Err(format!(
                    "Sidelit connects to at most {MAX_LINKS} machines at once."
                ));
            }
            let events: Arc<dyn Events> = Arc::clone(self) as Arc<dyn Events>;
            let link = Arc::clone(
                links
                    .entry(machine.to_string())
                    .or_insert_with(|| Link::new(machine, Arc::clone(&self.reach), events)),
            );
            // Started under the lock, so two calls cannot both pass the count.
            link.start();
            link
        };
        Ok(link.status())
    }

    /// Stops a link. Nothing is run for the label, so it need not be listed any more.
    pub fn disconnect(&self, machine: &str) {
        if let Ok(link) = self.link(machine) {
            link.stop("Disconnected.");
        }
    }

    pub fn root(&self, machine: &str) -> Result<String> {
        self.listed(machine)?;
        let root = self.link(machine)?.root().ok_or(link::NOT_CONNECTED)?;
        Ok(identity(machine, &root))
    }

    /// Asks the host where a path leads, so the person is asked about the place itself.
    pub fn resolve(&self, id: &str, folder: bool) -> Result<Resolved> {
        let (machine, path) = parse(id)?;
        // The person is asked about Markdown only: a code or text file opens when an agent there hands it over, or
        // from a link in an open document (`linked`), never by naming it here.
        let markdown = |path: &Path| {
            if folder || crate::files::markdown(path) {
                Ok(())
            } else {
                Err(link::refusal(Some("not_supported")))
            }
        };
        markdown(&path)?;
        self.listed(&machine)?;
        let link = self.link(&machine)?;
        let host = link.pinned().ok_or(link::NOT_CONNECTED)?;
        let reply = if folder {
            host.call("list", object(json!({"dir": path.to_string_lossy()})))?
        } else {
            host.call("open", object(json!({"path": path.to_string_lossy()})))?
        };
        let path = path_field(&reply, if folder { "dir" } else { "path" })?;
        markdown(&path)?;
        if !link.active(&host) {
            return Err(CHANGED_WHILE_ASKING.into());
        }
        Ok(Resolved {
            host,
            machine,
            path,
            folder,
        })
    }

    /// Grants what the person confirmed, unless the label reached another host meanwhile.
    pub fn grant(&self, resolved: &Resolved) -> Result<String> {
        let link = self.link(&resolved.machine)?;
        let mut grants = self.grants.lock().unwrap();
        if !link.active(&resolved.host) {
            return Err(CHANGED_WHILE_ASKING.into());
        }
        Self::grant_locked(
            &mut grants,
            &resolved.machine,
            &resolved.path,
            resolved.folder,
        )
    }

    #[cfg(test)]
    fn grant_path(&self, machine: &str, path: &Path, folder: bool) -> Result<String> {
        Self::grant_locked(&mut self.grants.lock().unwrap(), machine, path, folder)
    }

    fn grant_locked(
        grants: &mut Grants,
        machine: &str,
        path: &Path,
        folder: bool,
    ) -> Result<String> {
        if folder {
            insert(&mut grants.folders, machine, path)?;
        } else {
            insert(&mut grants.documents, machine, path)?;
        }
        Ok(identity(machine, path))
    }

    pub fn open(&self, id: &str) -> Result<Opened> {
        let (machine, path) = parse(id)?;
        // A page from another machine is not opened, as text or drawn.
        let kind = |path: &Path| {
            if crate::files::markdown(path) || crate::files::plain_text(path) {
                Ok(())
            } else {
                Err(link::refusal(Some("not_supported")))
            }
        };
        kind(&path)?;
        if !self.grants.lock().unwrap().readable(&machine, &path) {
            return Err(NOT_GRANTED.into());
        }
        self.listed(&machine)?;
        // One connection for the exchange: the host that is asked is the one whose `hello` was read. A code or
        // text file is not named to a host that did not say it serves them.
        let link = self.link(&machine)?;
        let host = link.pinned().ok_or(link::NOT_CONNECTED)?;
        if !self.grants.lock().unwrap().readable(&machine, &path) {
            return Err(NOT_GRANTED.into());
        }
        if !link::asked(&path, host.text_files) {
            return Err(TEXT_TOO_OLD.into());
        }
        // reviewRequest contains a path, not bytes. Keep the first verified open on the app side.
        let arrival = self
            .sink
            .get()
            .and_then(|sink| sink.verdicts())
            .and_then(|reviews| reviews.remote_arrival(id));
        let reply = host.call("open", object(json!({"path": path.to_string_lossy()})))?;
        let canonical = path_field(&reply, "path")?;
        kind(&canonical)?;
        if !link::asked(&canonical, host.text_files) {
            return Err(link::refusal(Some("not_supported")));
        }
        let snapshot = verified(reply)?;
        let mut grants = self.grants.lock().unwrap();
        // A link may lead somewhere the person was not asked about, or to a file of another kind.
        if !link.active(&host) || !grants.readable(&machine, &canonical) {
            return Err(NOT_GRANTED.into());
        }
        if let Some(arrival) = arrival {
            if canonical != path {
                return Err(NOT_GRANTED.into());
            }
            let _ = arrival.set(snapshot.hash.clone());
        }
        insert(&mut grants.open, &machine, &canonical)?;
        let parent = canonical.parent().unwrap_or(Path::new("/"));
        Ok(Opened {
            path: identity(&machine, &canonical),
            parent: identity(&machine, parent),
            snapshot,
        })
    }

    fn opened(&self, id: &str) -> Result<(String, PathBuf)> {
        let (machine, path) = parse(id)?;
        if !self.grants.lock().unwrap().opened(&machine, &path) {
            return Err("That document is not open.".into());
        }
        self.listed(&machine)?;
        Ok((machine, path))
    }

    /// The document's text, or `None` when its hash is still `if_hash`.
    pub fn read(&self, id: &str, if_hash: Option<&str>) -> Result<Option<Snapshot>> {
        let (machine, path) = self.opened(id)?;
        let link = self.link(&machine)?;
        let host = link.pinned().ok_or(link::NOT_CONNECTED)?;
        if !self.grants.lock().unwrap().opened(&machine, &path) {
            return Err(NOT_GRANTED.into());
        }
        // The tab keeps what it last read; the window says why (`remote_read`'s caller).
        if !link::asked(&path, host.text_files) {
            return Err(TEXT_TOO_OLD.into());
        }
        let snapshot =
            sidelit_client::read_text(path.to_str().ok_or(NOT_GRANTED)?, if_hash, |op, fields| {
                host.call(op, fields)
            })
            .map_err(|error| match error {
                sidelit_client::ReadError::Fetch(message) => message,
                sidelit_client::ReadError::Invalid => link::UNREADABLE.into(),
            })?;
        if !link.active(&host) || !self.grants.lock().unwrap().opened(&machine, &path) {
            return Err(NOT_GRANTED.into());
        }
        let Some(sidelit_client::TextSnapshot { text, hash }) = snapshot else {
            return Ok(None);
        };
        if !link.seen(&host, &path, &hash) {
            return Err(link::NOT_CONNECTED.into());
        }
        Ok(Some(Snapshot { text, hash }))
    }

    /// An image a remote document names, resolved against it as `local_asset` resolves one against
    /// a local document. It must lie in the document's folder or below it, or in a folder the
    /// person allowed, both where it was asked for and where the host says it leads. The bytes are
    /// judged here, not by the host.
    pub fn image(&self, document: &str, reference: &str) -> Result<Image> {
        use base64::Engine as _;
        let (machine, doc) = self.opened(document)?;
        // A code or text file is only ever text: it names no image, and lends its folder to nothing.
        if !crate::files::markdown(&doc) {
            return Err(IMAGE_FROM.into());
        }
        let base = url::Url::from_file_path(&doc).map_err(|_| "Invalid document path")?;
        let target = base.join(reference).map_err(|e| e.to_string())?;
        if target.scheme() != "file" {
            return Err("Only images on that machine are allowed".into());
        }
        let target = crate::service::local_file(&target)
            .and_then(|p| clean(p.to_str()?))
            .ok_or("Invalid image path")?;
        crate::service::image_type(&target)?;
        let folder = doc.parent().unwrap_or(Path::new("/"));
        let allowed = |path: &Path| {
            let grants = self.grants.lock().unwrap();
            grants.opened(&machine, &doc)
                && (path.starts_with(folder) || grants.folder(&machine, path))
        };
        if !allowed(&target) {
            return Err(OUTSIDE.into());
        }
        let link = self.link(&machine)?;
        let host = link.pinned().ok_or(link::NOT_CONNECTED)?;
        if !allowed(&target) {
            return Err(OUTSIDE.into());
        }
        let reply = host.call("image", object(json!({"path": target.to_string_lossy()})))?;
        // A link on that machine may lead out of both.
        let canonical = path_field(&reply, "path")?;
        if !link.active(&host) || !allowed(&canonical) {
            return Err(OUTSIDE.into());
        }
        let named = crate::service::image_type(&canonical)?;
        let data = reply
            .get("data")
            .and_then(Value::as_str)
            .ok_or(link::UNREADABLE)?;
        if data.len() > (crate::files::MAX_BYTES as usize).div_ceil(3) * 4 {
            return Err(link::refusal(Some("too_large")));
        }
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(data)
            .map_err(|_| link::UNREADABLE)?;
        if bytes.len() as u64 > crate::files::MAX_BYTES {
            return Err(link::refusal(Some("too_large")));
        }
        // The type is the app's own: an SVG by its name and `svg::check`, any other by its bytes.
        let mime = if named == "image/svg+xml" {
            named
        } else {
            raster(&bytes).ok_or("Not a PNG, JPEG, GIF, or WebP image")?
        };
        crate::service::image_of(bytes, mime)
    }

    /// Grants a code or other text file that an open document on another machine links to, and returns its
    /// identity for `open`. The window names only the open document and the link as written; the rule is here, and
    /// it is the image's: the linking document is open, and the file lies in that document's folder or below it, or
    /// in a folder the person allowed on that machine, both where the link points and where the host says it leads.
    /// Only a host that lists `textFiles` is asked, and its answer is held to the app's own bound and hash.
    ///
    /// A hidden file, or one in a hidden folder, is the person's to allow: when a part of the path below the folder
    /// that admits it begins with `.`, where the link points or where the host says it leads, `ask` puts the
    /// machine and the path to them, and `None` is their no. The parts of the document's own folder, or of a folder
    /// they allowed, do not count: they chose those. After a yes everything is checked again, and nothing is
    /// granted when the document was closed, the folder is no longer allowed, or the label reached another host.
    pub fn linked(
        &self,
        document: &str,
        reference: &str,
        ask: &dyn Fn(&str, &Path) -> bool,
    ) -> Result<Option<String>> {
        let (machine, doc) = self.opened(document)?;
        if !crate::files::markdown(&doc) {
            return Err("Only a link in a Markdown document is followed.".into());
        }
        let base = url::Url::from_file_path(&doc).map_err(|_| "Invalid document path")?;
        let target = base.join(reference).map_err(|e| e.to_string())?;
        if target.scheme() != "file" {
            return Err(LINK_KIND.into());
        }
        let target = crate::service::local_file(&target)
            .and_then(|p| clean(p.to_str()?))
            .ok_or("Invalid file path")?;
        if !crate::files::plain_text(&target) {
            return Err(LINK_KIND.into());
        }
        let folder = doc.parent().unwrap_or(Path::new("/"));
        let allowed = |grants: &Grants, path: &Path| {
            grants.opened(&machine, &doc)
                && (path.starts_with(folder) || grants.folder(&machine, path))
        };
        if !allowed(&self.grants.lock().unwrap(), &target) {
            return Err(LINK_OUTSIDE.into());
        }
        // One connection for the whole exchange, so what is granted is what this host resolved.
        let link = self.link(&machine)?;
        let host = link.pinned().ok_or(link::NOT_CONNECTED)?;
        if !host.text_files {
            return Err(TEXT_TOO_OLD.into());
        }
        if !allowed(&self.grants.lock().unwrap(), &target) {
            return Err(LINK_OUTSIDE.into());
        }
        let reply = host.call("open", object(json!({"path": target.to_string_lossy()})))?;
        let canonical = path_field(&reply, "path")?;
        verified(reply)?;
        {
            // A link on that machine may lead out of both, or to a file of another kind. Checked and granted under
            // one lock: a host that took the label meanwhile has cleared what was open, and nothing is granted on it.
            let mut grants = self.grants.lock().unwrap();
            if !link.active(&host)
                || !crate::files::plain_text(&canonical)
                || !allowed(&grants, &canonical)
            {
                return Err(LINK_OUTSIDE.into());
            }
            let hidden = hidden_below(&grants, &machine, folder, &target)
                || hidden_below(&grants, &machine, folder, &canonical);
            if !hidden {
                insert(&mut grants.documents, &machine, &canonical)?;
                return Ok(Some(identity(&machine, &canonical)));
            }
        }
        // Asked with nothing held, and about where the host said the link leads, as `remote_choose` asks.
        if !ask(&machine, &canonical) {
            return Ok(None);
        }
        // What was true before the question may not be now. The host first: one that took the label has cleared
        // what was open, so the rule fails on it too.
        let mut grants = self.grants.lock().unwrap();
        if !link.active(&host) {
            return Err(CHANGED_WHILE_ASKING.into());
        }
        if !allowed(&grants, &canonical) {
            return Err(LINK_OUTSIDE.into());
        }
        insert(&mut grants.documents, &machine, &canonical)?;
        Ok(Some(identity(&machine, &canonical)))
    }

    pub fn list(&self, id: &str) -> Result<Listing> {
        let (machine, path) = parse(id)?;
        if !self.grants.lock().unwrap().folder(&machine, &path) {
            return Err(NOT_GRANTED.into());
        }
        self.listed(&machine)?;
        let link = self.link(&machine)?;
        let host = link.pinned().ok_or(link::NOT_CONNECTED)?;
        if !self.grants.lock().unwrap().folder(&machine, &path) {
            return Err(NOT_GRANTED.into());
        }
        let reply = host.call("list", object(json!({"dir": path.to_string_lossy()})))?;
        let dir = path_field(&reply, "dir")?;
        if !link.active(&host) || !self.grants.lock().unwrap().folder(&machine, &dir) {
            return Err(NOT_GRANTED.into());
        }
        let mut entries = Vec::new();
        for entry in reply
            .get("entries")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .take(MAX_ENTRIES)
        {
            let Some(name) = entry.get("name").and_then(Value::as_str) else {
                continue;
            };
            let directory = match entry.get("kind").and_then(Value::as_str) {
                Some("folder") => true,
                Some("document") => false,
                _ => continue,
            };
            let Some(child) = clean(&dir.join(name).to_string_lossy())
                .filter(|child| child.parent() == Some(dir.as_path()))
            else {
                continue;
            };
            entries.push(Entry {
                path: identity(&machine, &child),
                name: name.to_string(),
                directory,
            });
        }
        Ok(Listing {
            path: identity(&machine, &dir),
            entries,
            truncated: reply.get("truncated") == Some(&json!(true)),
        })
    }

    pub fn watch(&self, id: &str, if_hash: Option<String>) -> Result<()> {
        let (machine, path) = self.opened(id)?;
        let link = self.link(&machine)?;
        let host = link.pinned().ok_or(link::NOT_CONNECTED)?;
        if !self.grants.lock().unwrap().opened(&machine, &path) {
            return Err(NOT_GRANTED.into());
        }
        link.watch(&host, &path, if_hash)
    }

    pub fn unwatch(&self, id: &str) -> Result<()> {
        let (machine, path) = parse(id)?;
        if let Ok(link) = self.link(&machine) {
            link.unwatch(&path);
        }
        Ok(())
    }

    /// Every connected machine's list of documents waiting, for a window that missed the events.
    pub fn waiting_lists(&self) -> Vec<MachineWaiting> {
        let mut all: Vec<MachineWaiting> = self
            .waiting
            .lock()
            .unwrap()
            .iter()
            .map(|(machine, entries)| MachineWaiting {
                machine: machine.clone(),
                entries: entries.clone(),
                away: false,
            })
            .collect();
        all.sort_by(|a, b| a.machine.cmp(&b.machine));
        all
    }

    /// Opens a document from the list, as the host's `openRequest` would have: the host takes it
    /// off the list for every client, Rust grants it, and the request joins the window's queue
    /// with its stops. Returns its identity.
    pub fn take(&self, machine: &str, entry: &str) -> Result<String> {
        if !link::entry_ok(entry) {
            return Err(GONE.into());
        }
        self.listed(machine)?;
        let link = self.link(machine)?;
        let host = link.host();
        let request = link.take(entry).map_err(|e| {
            if e == link::refusal(Some("not_found")) {
                GONE.into()
            } else {
                e
            }
        })?;
        // The answer came from the host the label reached when it was asked; grant nothing if the
        // label has since reached another.
        if link.host() != host {
            return Err("That machine changed while Sidelit was opening it.".into());
        }
        let id = identity(machine, &request.path);
        // The person chose it, so it is not announced.
        if !self.grant_and_queue(machine, request, true, true, None) {
            return Err("Sidelit could not open it. It is no longer on the list.".into());
        }
        Ok(id)
    }

    /// Removes entries from the list for every client. Says how many were still there.
    pub fn dismiss(&self, machine: &str, entries: &[String]) -> Result<u64> {
        if entries.is_empty()
            || entries.len() > link::MAX_WAITING
            || !entries.iter().all(|e| link::entry_ok(e))
        {
            return Err(GONE.into());
        }
        self.listed(machine)?;
        self.link(machine)?.dismiss(entries)
    }

    pub fn close(&self, id: &str) -> Result<()> {
        let (machine, path) = parse(id)?;
        if let Some(open) = self.grants.lock().unwrap().open.get_mut(&machine) {
            open.remove(&path);
        }
        self.unwatch(id)
    }
}

fn object(value: Value) -> Map<String, Value> {
    match value {
        Value::Object(map) => map,
        _ => Map::new(),
    }
}

/// Reaches a machine's host through Rex: finds the host its `sidelit` command reaches, or starts
/// one, then forwards a port on this Mac to it. The program is the `rex` found each time, or,
/// in tests, a stand-in.
struct ThroughRex(Option<PathBuf>);

impl ThroughRex {
    /// Whether Rex lists the machine now. Rex missing or failing says no.
    fn lists(&self, machine: &str) -> bool {
        let rex = match &self.0 {
            Some(program) => Some(Rex::at(program.clone())),
            None => Rex::find(),
        };
        rex.and_then(|rex| rex.machines().ok())
            .is_some_and(|labels| labels.iter().any(|m| m.eq_ignore_ascii_case(machine)))
    }
}

impl Reach for ThroughRex {
    fn reach(
        &self,
        machine: &str,
        previous: Option<Endpoint>,
    ) -> std::result::Result<Endpoint, Failure> {
        let retry = Failure::Retry;
        let rex = match &self.0 {
            Some(program) => Rex::at(program.clone()),
            None => Rex::find().ok_or_else(|| retry(rex::unavailable().into()))?,
        };
        if !rex.machines().map_err(retry)?.iter().any(|m| m == machine) {
            return Err(Failure::Stop(State::NotConnected {
                reason: "Rex no longer lists this machine.".into(),
            }));
        }
        let there = rex
            .instance(Some(machine))
            .map_err(|_| retry("Rex could not reach that machine.".into()))?;
        // Never start a host on this Mac because Rex fell back to its own server.
        if rex.instance(None).is_ok_and(|here| here == there) {
            return Err(Failure::Stop(State::NotConnected {
                reason: "Rex reached this Mac instead of that machine.".into(),
            }));
        }
        let (session, created) = rex.session(machine).map_err(retry)?;
        let result = Self::connect_session(&rex, machine, &session, created, previous);
        if created && result.is_err() {
            rex.remove_empty_session(machine, &session);
        }
        result
    }
}

impl ThroughRex {
    fn connect_session(
        rex: &Rex,
        machine: &str,
        session: &str,
        created: bool,
        mut previous: Option<Endpoint>,
    ) -> std::result::Result<Endpoint, Failure> {
        let retry = Failure::Retry;
        let mut asked = rex.ask(machine, session).map_err(retry)?;
        if asked == Asked::NotRunning {
            rex.tidy(machine, session);
            let pane = rex.start_host(machine, session).map_err(retry)?;
            for _ in 0..10 {
                thread::sleep(Duration::from_millis(500));
                asked = rex.ask(machine, session).map_err(retry)?;
                if asked != Asked::NotRunning {
                    break;
                }
            }
            // A host in the background has left its pane by now; one from before `--detach` runs in it.
            if let Some(pane) = pane {
                rex.close_if_ended(machine, session, &pane);
            }
        }
        let listening = match asked {
            Asked::Listening(listening) => listening,
            Asked::NotInstalled => return Err(Failure::Stop(State::NotInstalled)),
            Asked::TooOld => return Err(Failure::Stop(State::TooOld { version: None })),
            Asked::NotRunning => return Err(retry("The Sidelit host did not start.".into())),
        };
        // Keep the old forward until its replacement has a block in this session.
        // Otherwise cleanup could remove the empty session between the two.
        let mut owned = created;
        if let Some(mut endpoint) = previous.take() {
            if !created
                && endpoint.remote == listening.port
                && endpoint.forward.as_mut().is_some_and(|f| f.alive())
            {
                endpoint.token = listening.token;
                return Ok(endpoint);
            }
            owned |= endpoint
                .forward
                .as_ref()
                .and_then(|f| f.owned_session.as_deref())
                == Some(session);
            previous = Some(endpoint);
        }
        rex.tidy(machine, session);
        let forward = rex
            .forward(machine, session, owned, listening.port)
            .map_err(retry)?;
        drop(previous);
        Ok(Endpoint {
            local: link::Local::Port(forward.port),
            remote: listening.port,
            token: listening.token,
            forward: Some(forward),
        })
    }
}

/// Reaches a machine added over SSH: asks it which host its `sidelit-host` reaches, starts one when none answers,
/// then makes one `ssh -W` connection to the host's port.
struct ThroughSsh(ssh::Ssh);

impl Reach for ThroughSsh {
    fn reach(
        &self,
        machine: &str,
        previous: Option<Endpoint>,
    ) -> std::result::Result<Endpoint, Failure> {
        let ssh = &self.0;
        let mut asked = ssh.ask(machine)?;
        if asked == Asked::NotRunning {
            ssh.start(machine)?;
            for _ in 0..6 {
                thread::sleep(Duration::from_millis(500));
                asked = ssh.ask(machine)?;
                if asked != Asked::NotRunning {
                    break;
                }
            }
        }
        let listening = match asked {
            Asked::Listening(listening) => listening,
            Asked::NotInstalled => return Err(Failure::Stop(State::NotInstalled)),
            Asked::TooOld => return Err(Failure::Stop(State::TooOld { version: None })),
            Asked::NotRunning => {
                return Err(Failure::Retry("The Sidelit host did not start.".into()))
            }
        };
        // A connection serves once: the last one is ended, and this makes another.
        drop(previous);
        let (forward, stream) = ssh.forward(machine, listening.port)?;
        Ok(Endpoint {
            local: Local::pipe(stream),
            remote: listening.port,
            token: listening.token,
            forward: Some(forward),
        })
    }
}

/// Chooses the way to a machine each time: a label added over SSH that Rex does not list goes over SSH, any other
/// through Rex.
struct Routed {
    rex: ThroughRex,
    ssh: ThroughSsh,
    store: Option<Arc<ssh::Store>>,
}

impl Reach for Routed {
    fn reach(
        &self,
        machine: &str,
        previous: Option<Endpoint>,
    ) -> std::result::Result<Endpoint, Failure> {
        let added = self
            .store
            .as_ref()
            .is_some_and(|s| s.list().iter().any(|m| m == machine));
        if added && !self.rex.lists(machine) {
            return self.ssh.reach(machine, previous);
        }
        // A forward made the other way is no use here.
        let previous = previous.filter(|p| matches!(p.local, Local::Port(_)));
        self.rex.reach(machine, previous)
    }

    fn explain(&self, machine: &str, endpoint: &mut Endpoint) -> Option<Failure> {
        if !matches!(endpoint.local, Local::Pipe(_)) {
            return None;
        }
        self.ssh.0.explain(machine, endpoint.forward.as_mut()?)
    }
}

struct AppSink(AppHandle);

impl Sink for AppSink {
    fn status(&self, status: &Status) {
        let _ = self.0.emit("remote-state", status);
    }
    fn changed(&self, id: &str) {
        let _ = self.0.emit("remote-changed", json!({"id": id}));
    }
    fn queue(&self, request: cli::Request, forward: bool) -> bool {
        crate::service::enqueue_remote(&self.0, request, forward)
    }
    fn waiting(&self, list: &MachineWaiting) {
        let _ = self.0.emit("remote-waiting", list);
        let ids: Vec<&str> = list.entries.iter().map(|e| e.id.as_str()).collect();
        crate::arrivals::waiting(&self.0, &list.machine, &ids);
    }
    fn focused(&self) -> bool {
        crate::arrivals::focused(&self.0)
    }
    fn holds(&self, was_focused: bool) -> bool {
        crate::arrivals::holds(&self.0, was_focused)
    }
    fn arrived(&self, machine: &str, was_focused: bool, held: bool) {
        crate::arrivals::arrived(
            &self.0,
            crate::arrivals::Arrival::Remote(machine.to_string()),
            was_focused,
            held,
        );
    }
    fn verdicts(&self) -> Option<&crate::verdicts::Verdicts> {
        use tauri::Manager;
        Some(self.0.state::<crate::verdicts::Verdicts>().inner())
    }
    fn review_ended(&self, id: &str, why: &str) {
        crate::verdicts::ended(&self.0, id, why);
    }
    fn review_arrived(&self, machine: &str, was_focused: bool, held: bool) {
        crate::arrivals::arrived(
            &self.0,
            crate::arrivals::Arrival::Review(Some(machine.to_string())),
            was_focused,
            held,
        );
    }
}

impl Remote {
    /// The machine and path of an open remote Markdown document, its machine listed by Rex now, for a request
    /// about it. Anything else is refused: no request goes about a code or text file there.
    pub(crate) fn opened_document(&self, id: &str) -> Result<(String, PathBuf)> {
        let (machine, path) = self.0.opened(id)?;
        if !crate::files::markdown(&path) {
            return Err(pi::ONLY_MARKDOWN.into());
        }
        Ok((machine, path))
    }

    /// Whether the machine is one the person added over SSH and Rex does not list: no Rex pane is there to list or
    /// type into, so the pane route lists nothing for it. With none added, nothing is asked.
    pub(crate) fn over_ssh(&self, machine: &str) -> bool {
        // Added over SSH at all, whatever Rex lists now: a document open from that connection must never reach a Rex pane.
        self.0
            .remembered()
            .iter()
            .any(|m| m.eq_ignore_ascii_case(machine))
    }

    /// What is open on that machine as a request leaves through an agent's pane there, for what changed.
    pub(crate) fn capture_request(&self, machine: &str, id: &str) {
        self.0.capture_for(machine, id)
    }

    /// The `Inner` the window's commands use, for code outside this module that runs on a blocking thread.
    pub(crate) fn handle(&self) -> Remote {
        Remote(Arc::clone(&self.0))
    }
}

pub fn attach(app: &AppHandle, remote: &Remote) {
    remote.attach(Arc::new(AppSink(app.clone())));
}

async fn blocking<T: Send + 'static>(
    job: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|_| "Sidelit could not finish that.".to_string())?
}

#[tauri::command]
pub async fn remote_machines(remote: Managed<'_, Remote>) -> Result<Machines> {
    let inner = Arc::clone(&remote.0);
    blocking(move || {
        let rex = Rex::find().is_some();
        if !rex && inner.remembered().is_empty() {
            return Ok(Machines {
                rex,
                machines: Vec::new(),
                ssh: Vec::new(),
                shadowed: Vec::new(),
            });
        }
        inner.machines(rex)
    })
    .await
}

/// Adds a machine over SSH: the person types its destination, Rust checks it and asks in a native dialog naming it and
/// what Sidelit will run, and only a yes is remembered. Returns the destination, or `None` for Cancel.
#[tauri::command]
pub async fn remote_ssh_add(
    app: AppHandle,
    remote: Managed<'_, Remote>,
    destination: String,
) -> Result<Option<String>> {
    let inner = Arc::clone(&remote.0);
    let label = destination.trim().to_string();
    let checked = label.clone();
    blocking(move || inner.ssh_check(&checked)).await?;
    let question = format!("Add {label} as a machine over SSH?\n\nSidelit will run ssh {label} on this Mac, with your own SSH settings, to start and reach the Sidelit host there. It never asks for a password or a passphrase. Sidelit reads the documents you open there and never changes them.");
    let confirmed = app
        .dialog()
        .message(question)
        .title("Add a machine over SSH")
        .buttons(MessageDialogButtons::OkCancel)
        .blocking_show();
    if !confirmed {
        return Ok(None);
    }
    let inner = Arc::clone(&remote.0);
    blocking(move || inner.ssh_add(&label).map(Some)).await
}

/// Forgets a machine added over SSH, and ends its link.
#[tauri::command]
pub async fn remote_ssh_forget(remote: Managed<'_, Remote>, machine: String) -> Result<()> {
    let inner = Arc::clone(&remote.0);
    blocking(move || inner.ssh_forget(&machine)).await
}

#[tauri::command]
pub fn remote_status(remote: Managed<'_, Remote>) -> Vec<Status> {
    remote.0.statuses()
}

#[tauri::command]
pub async fn remote_connect(remote: Managed<'_, Remote>, machine: String) -> Result<Status> {
    let inner = Arc::clone(&remote.0);
    blocking(move || inner.connect(&machine)).await
}

#[tauri::command]
pub fn remote_disconnect(remote: Managed<'_, Remote>, machine: String) {
    remote.0.disconnect(&machine);
}

#[tauri::command]
pub async fn remote_root(remote: Managed<'_, Remote>, machine: String) -> Result<String> {
    let inner = Arc::clone(&remote.0);
    blocking(move || inner.root(&machine)).await
}

/// Asks the person, in a native dialog naming the machine and the path, whether Sidelit may read
/// a document, or list and read a folder and what is inside it. Returns the identity granted.
#[tauri::command]
pub async fn remote_choose(
    app: AppHandle,
    remote: Managed<'_, Remote>,
    id: String,
    folder: bool,
) -> Result<Option<String>> {
    let inner = Arc::clone(&remote.0);
    let resolved = blocking(move || inner.resolve(&id, folder)).await?;
    let (machine, shown) = (&resolved.machine, resolved.path.to_string_lossy());
    let question = if folder {
        format!("Let Sidelit list and read the Markdown in {shown} on {machine}, and in the folders inside it?\n\nSidelit cannot change anything there.")
    } else {
        format!("Open {shown} from {machine}?\n\nSidelit reads it from the Sidelit host on that machine and cannot change it.")
    };
    if !confirm(&app, question) {
        return Ok(None);
    }
    remote.0.grant(&resolved).map(Some)
}

/// The one native question about reading something on another machine, for `remote_choose` and a link to a hidden
/// file. Cancel is the person's no, and nothing more is said.
fn confirm(app: &AppHandle, question: String) -> bool {
    app.dialog()
        .message(question)
        .title("Open from another machine")
        .buttons(MessageDialogButtons::OkCancel)
        .blocking_show()
}

#[tauri::command]
pub fn remote_pdf_start(remote: Managed<'_, Remote>) -> Result<u32> {
    remote.0.transfers.lock().unwrap().reserve()
}

#[tauri::command]
pub fn remote_pdf_cancel(remote: Managed<'_, Remote>, transfer: u32) {
    let read = remote.0.transfers.lock().unwrap().remove(transfer);
    if let Some(read) = read {
        read.cancel.cancel();
    }
}

#[tauri::command]
pub async fn remote_pdf(
    remote: Managed<'_, Remote>,
    id: String,
    transfer: u32,
) -> Result<tauri::ipc::Response> {
    let inner = Arc::clone(&remote.0);
    blocking(move || inner.pdf_part(transfer, Some(id), 0))
        .await
        .map(tauri::ipc::Response::new)
}

#[tauri::command]
pub async fn remote_pdf_chunk(
    remote: Managed<'_, Remote>,
    transfer: u32,
    offset: usize,
) -> Result<tauri::ipc::Response> {
    let inner = Arc::clone(&remote.0);
    blocking(move || inner.pdf_part(transfer, None, offset))
        .await
        .map(tauri::ipc::Response::new)
}

#[tauri::command]
pub async fn remote_open(remote: Managed<'_, Remote>, id: String) -> Result<Opened> {
    let inner = Arc::clone(&remote.0);
    blocking(move || inner.open(&id)).await
}

#[tauri::command]
pub async fn remote_read(
    remote: Managed<'_, Remote>,
    id: String,
    if_hash: Option<String>,
) -> Result<Option<Snapshot>> {
    let inner = Arc::clone(&remote.0);
    blocking(move || inner.read(&id, if_hash.as_deref())).await
}

/// An image beside an open remote document, shaped as `image_data` answers.
#[tauri::command]
pub async fn remote_image(
    remote: Managed<'_, Remote>,
    document: String,
    reference: String,
) -> Result<Image> {
    let inner = Arc::clone(&remote.0);
    blocking(move || inner.image(&document, &reference)).await
}

/// Grants the code or text file a link in an open remote document leads to, under the image's folder rule, and
/// returns its identity for `remote_open`. A hidden file, or one in a hidden folder below the folder that admits
/// it, is put to the person first, in `remote_choose`'s dialog; `None` is their no.
#[tauri::command]
pub async fn remote_linked(
    app: AppHandle,
    remote: Managed<'_, Remote>,
    document: String,
    reference: String,
) -> Result<Option<String>> {
    let inner = Arc::clone(&remote.0);
    blocking(move || {
        inner.linked(&document, &reference, &|machine, path| {
            let shown = path.to_string_lossy();
            confirm(&app, format!("Open {shown} from {machine}?\n\nA link in the document you are reading leads to this file, which is hidden or in a hidden folder. Sidelit reads it from the Sidelit host on that machine and cannot change it."))
        })
    })
    .await
}

#[tauri::command]
pub async fn remote_list(remote: Managed<'_, Remote>, id: String) -> Result<Listing> {
    let inner = Arc::clone(&remote.0);
    blocking(move || inner.list(&id)).await
}

#[tauri::command]
pub async fn remote_watch(
    remote: Managed<'_, Remote>,
    id: String,
    if_hash: Option<String>,
) -> Result<()> {
    let inner = Arc::clone(&remote.0);
    blocking(move || inner.watch(&id, if_hash)).await
}

#[tauri::command]
pub async fn remote_unwatch(remote: Managed<'_, Remote>, id: String) -> Result<()> {
    let inner = Arc::clone(&remote.0);
    blocking(move || inner.unwatch(&id)).await
}

#[tauri::command]
pub fn remote_waiting(remote: Managed<'_, Remote>) -> Vec<MachineWaiting> {
    remote.0.waiting_lists()
}

#[tauri::command]
pub async fn remote_take(
    remote: Managed<'_, Remote>,
    machine: String,
    entry: String,
) -> Result<String> {
    let inner = Arc::clone(&remote.0);
    blocking(move || inner.take(&machine, &entry)).await
}

#[tauri::command]
pub async fn remote_dismiss(
    remote: Managed<'_, Remote>,
    machine: String,
    entries: Vec<String>,
) -> Result<u64> {
    let inner = Arc::clone(&remote.0);
    blocking(move || inner.dismiss(&machine, &entries)).await
}

#[tauri::command]
pub async fn remote_close(remote: Managed<'_, Remote>, id: String) -> Result<()> {
    let inner = Arc::clone(&remote.0);
    blocking(move || inner.close(&id)).await
}

/// The Pi sessions on an open remote document's machine whose project holds it.
#[tauri::command]
pub async fn remote_agent_targets(
    remote: Managed<'_, Remote>,
    id: String,
) -> Result<Vec<crate::agents::AgentTarget>> {
    let inner = Arc::clone(&remote.0);
    blocking(move || inner.pi_targets(&id)).await
}

/// Sends a request about an open remote document to a Pi session on its machine.
#[tauri::command]
pub async fn remote_send(
    remote: Managed<'_, Remote>,
    machine: String,
    session: String,
    message: crate::agents::FeedbackMessage,
) -> Result<crate::agents::DeliveryAck> {
    let inner = Arc::clone(&remote.0);
    blocking(move || inner.pi_send(&machine, &session, &message)).await
}

#[tauri::command]
pub async fn remote_feedback_status(
    remote: Managed<'_, Remote>,
    machine: String,
    session: String,
    id: String,
) -> Result<crate::agents::DeliveryAck> {
    let inner = Arc::clone(&remote.0);
    blocking(move || inner.pi_status(&machine, &session, &id)).await
}

/// Pi's answer to an Explain or Review sent from here to a session on that machine, through its host.
#[tauri::command]
pub async fn remote_answer(
    remote: Managed<'_, Remote>,
    machine: String,
    session: String,
    id: String,
) -> Result<crate::agents::Answer> {
    let inner = Arc::clone(&remote.0);
    blocking(move || inner.pi_answer(&machine, &session, &id)).await
}

/// The Claude Code sessions on an open remote document's machine whose folder holds it, as its host lists them.
#[tauri::command]
pub async fn remote_claude_targets(
    remote: Managed<'_, Remote>,
    id: String,
) -> Result<Vec<crate::agents::AgentTarget>> {
    let inner = Arc::clone(&remote.0);
    blocking(move || inner.claude_targets(&id)).await
}

/// Sends a request about an open remote document to a Claude Code session on its machine, through the host there
/// and that session's hook. The window passes only the id Rust listed, the request, and the prompt it built from it.
#[tauri::command]
pub async fn remote_claude_send(
    remote: Managed<'_, Remote>,
    machine: String,
    target_id: String,
    message: crate::agents::FeedbackMessage,
    prompt: String,
) -> Result<crate::agents::DeliveryAck> {
    let inner = Arc::clone(&remote.0);
    blocking(move || inner.claude_send(&machine, &target_id, &message, &prompt)).await
}

#[tauri::command]
pub async fn remote_claude_status(
    remote: Managed<'_, Remote>,
    machine: String,
    target_id: String,
    id: String,
) -> std::result::Result<crate::claude_sessions::Receipt, claude::Unfollowed> {
    let inner = Arc::clone(&remote.0);
    tauri::async_runtime::spawn_blocking(move || inner.claude_status(&machine, &target_id, &id))
        .await
        .map_err(|_| claude::Unfollowed {
            why: "Sidelit could not finish that.".into(),
            later: true,
        })?
}

/// Claude Code's answer to an Explain or Review sent from here to a session on that machine, through its host.
#[tauri::command]
pub async fn remote_claude_answer(
    remote: Managed<'_, Remote>,
    machine: String,
    target_id: String,
    id: String,
) -> Result<crate::agents::Answer> {
    let inner = Arc::clone(&remote.0);
    blocking(move || inner.claude_answer(&machine, &target_id, &id)).await
}

#[tauri::command]
pub async fn remote_request_changes(
    remote: Managed<'_, Remote>,
    id: String,
    revision: Option<String>,
) -> Result<Option<pi::Report>> {
    let inner = Arc::clone(&remote.0);
    blocking(move || inner.pi_changes(&id, revision)).await
}

#[tauri::command]
pub async fn remote_request_baseline(
    remote: Managed<'_, Remote>,
    id: String,
    path: String,
) -> Result<Option<Snapshot>> {
    let inner = Arc::clone(&remote.0);
    blocking(move || inner.pi_baseline(&id, &path)).await
}

#[cfg(test)]
mod tests;
