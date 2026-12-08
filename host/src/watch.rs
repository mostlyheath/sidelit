use crate::{
    paths::{Code, Root},
    protocol::{changed, Outbox},
};
use notify_debouncer_full::{
    new_debouncer,
    notify::{RecommendedWatcher, RecursiveMode},
    DebounceEventResult, Debouncer, RecommendedCache,
};
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};

pub const MAX_WATCHES: usize = 256;
// The same quiet period as the app's own watcher in service.rs.
const DEBOUNCE: Duration = Duration::from_millis(350);

type Last = Arc<Mutex<HashMap<PathBuf, Option<String>>>>;

enum Watcher {
    Unmade,
    Made(Debouncer<RecommendedWatcher, RecommendedCache>),
    // Not retried: the library leaves a thread behind each time making one fails.
    Failed,
}

/// One connection's watches, through one watcher. Each watched document's folder is watched,
/// never the file itself (invariant 8), so a rename over the file, a delete, and a new file in
/// its place are all seen. After a folder settles, each watched document there is read again, and
/// `changed` is sent only when its hash, or whether it can be read, differs from the last one.
///
/// This is a small version of `update_watches` in service.rs rather than a shared one: the app's
/// watcher only says that something changed, to the window, while this one names the document.
pub struct Watches {
    watcher: Watcher,
    folders: HashSet<PathBuf>,
    last: Last,
    root: Arc<Root>,
    out: Outbox,
}

impl Watches {
    pub fn new(root: Arc<Root>, out: Outbox) -> Watches {
        Watches {
            watcher: Watcher::Unmade,
            folders: HashSet::new(),
            last: Arc::default(),
            root,
            out,
        }
    }

    /// Watches a document. `seen` is the hash the app last read, if any: a change between that
    /// read and this watch is then reported at once, not lost.
    pub fn watch(&mut self, path: PathBuf, seen: Option<String>) -> Result<(), Code> {
        {
            let last = self.last.lock().unwrap();
            if !last.contains_key(&path) && last.len() == MAX_WATCHES {
                return Err(Code::TooMany);
            }
        }
        let folder = path.parent().ok_or(Code::BadRequest)?.to_path_buf();
        if !self.folders.contains(&folder) {
            let debouncer = self.debouncer()?;
            debouncer
                .watch(&folder, RecursiveMode::NonRecursive)
                .map_err(|_| Code::Unwatchable)?;
            self.folders.insert(folder);
        }
        // The folder is watched before the file is read, so any later change is an event.
        let baseline = match seen {
            Some(hash) => Some(hash),
            None => self.root.fingerprint(&path),
        };
        self.last.lock().unwrap().insert(path.clone(), baseline);
        settle(&[path], &self.root, &self.last, &self.out);
        Ok(())
    }

    pub fn unwatch(&mut self, path: &Path) {
        let unused = {
            let mut last = self.last.lock().unwrap();
            last.remove(path);
            path.parent()
                .filter(|folder| !last.keys().any(|p| p.parent() == Some(*folder)))
                .map(Path::to_path_buf)
        };
        if let (Some(folder), Watcher::Made(debouncer)) = (unused, &mut self.watcher) {
            let _ = debouncer.unwatch(&folder);
            self.folders.remove(&folder);
        }
    }

    fn debouncer(&mut self) -> Result<&mut Debouncer<RecommendedWatcher, RecommendedCache>, Code> {
        if let Watcher::Unmade = self.watcher {
            let last = Arc::clone(&self.last);
            let root = Arc::clone(&self.root);
            let out = self.out.clone();
            let made = new_debouncer(DEBOUNCE, None, move |result: DebounceEventResult| {
                let watched: Vec<PathBuf> = {
                    let last = last.lock().unwrap();
                    match &result {
                        Ok(events) => {
                            let touched: HashSet<&Path> = events
                                .iter()
                                .flat_map(|e| e.paths.iter())
                                .flat_map(|p| [Some(p.as_path()), p.parent()])
                                .flatten()
                                .collect();
                            last.keys()
                                .filter(|p| p.parent().is_some_and(|f| touched.contains(f)))
                                .cloned()
                                .collect()
                        }
                        // An error from the watcher is treated as a change everywhere.
                        Err(_) => last.keys().cloned().collect(),
                    }
                };
                settle(&watched, &root, &last, &out);
            });
            self.watcher = match made {
                Ok(debouncer) => Watcher::Made(debouncer),
                Err(_) => Watcher::Failed,
            };
        }
        match &mut self.watcher {
            Watcher::Made(debouncer) => Ok(debouncer),
            _ => Err(Code::Unwatchable),
        }
    }
}

fn settle(paths: &[PathBuf], root: &Root, last: &Last, out: &Outbox) {
    for path in paths {
        // Read outside the lock; the file may be large.
        let now = root.fingerprint(path);
        let mut last = last.lock().unwrap();
        // Unwatched while it was being read.
        let Some(previous) = last.get_mut(path) else {
            continue;
        };
        if *previous != now {
            *previous = now;
            drop(last);
            // Never waits for the app: an event is small, and a watcher that blocked here would
            // let the library's event buffer grow instead.
            out.notify(changed(path));
        }
    }
}
