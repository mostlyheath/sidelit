//! One host binding. The adapter serializes changes under the same lock as
//! negotiated capabilities. Never hold that lock during transport I/O.
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};

pub const MAX_WATCHES: usize = 256;

/// One retry sequence per connection supervisor. Only transport failures
/// advance it. The adapter owns the interruptible wait and permanent refusals.
#[derive(Default)]
pub struct Reconnect {
    seconds: u64,
}

impl Reconnect {
    pub fn connected(&mut self) {
        self.seconds = 0;
    }

    pub fn retry_after(&mut self) -> Duration {
        self.seconds = (self.seconds * 2).clamp(1, 30);
        Duration::from_secs(self.seconds)
    }
}

/// An adapter serializes watch commands, but its reader can receive a change
/// before the acknowledgment. A request identity protects close and reopen.
pub struct WatchRequest {
    path: PathBuf,
    baseline: Option<String>,
}

impl WatchRequest {
    /// Validate the host payload after the transport has matched the reply ID.
    pub fn acknowledged(reply: &serde_json::Map<String, serde_json::Value>) -> bool {
        !reply.contains_key("error")
            && reply.get("watching").and_then(serde_json::Value::as_bool) == Some(true)
    }

    pub fn fields(&self) -> serde_json::Map<String, serde_json::Value> {
        let mut fields = serde_json::Map::new();
        fields.insert("path".into(), self.path.to_string_lossy().into());
        if let Some(hash) = &self.baseline {
            fields.insert("ifHash".into(), hash.as_str().into());
        }
        fields
    }
}

struct PendingWatch {
    request: Arc<WatchRequest>,
    changed: bool,
    newer: Option<String>,
}

pub struct Session<C> {
    generation: u64,
    running: bool,
    host: Option<String>,
    connection: Option<Arc<C>>,
    watches: HashMap<PathBuf, Option<String>>,
    pending: Option<PendingWatch>,
}

impl<C> Default for Session<C> {
    fn default() -> Self {
        Self {
            generation: 0,
            running: false,
            host: None,
            connection: None,
            watches: HashMap::new(),
            pending: None,
        }
    }
}

impl<C> Session<C> {
    pub fn running(&self) -> bool {
        self.running
    }
    pub fn start(&mut self) -> Option<u64> {
        if self.running {
            return None;
        }
        self.generation += 1;
        self.running = true;
        Some(self.generation)
    }
    pub fn current(&self, generation: u64) -> bool {
        self.running && generation == self.generation
    }
    pub fn stop(&mut self) -> Option<Arc<C>> {
        self.pending = None;
        self.running = false;
        self.connection.take()
    }
    pub fn host(&self) -> Option<&str> {
        self.host.as_deref()
    }
    pub fn connection(&self) -> Option<Arc<C>> {
        self.connection.clone()
    }
    pub fn active(&self, conn: &Arc<C>) -> bool {
        self.connection
            .as_ref()
            .is_some_and(|current| Arc::ptr_eq(current, conn))
    }
    /// Return true when the adapter must revoke old grants before attaching.
    pub fn replaces(&self, host: &str) -> bool {
        self.host().is_some_and(|old| old != host)
    }
    pub fn attach(&mut self, generation: u64, host: String, conn: Arc<C>) -> bool {
        if !self.current(generation) || self.connection.is_some() {
            return false;
        }
        if self.replaces(&host) {
            self.watches.clear();
        }
        self.host = Some(host);
        self.connection = Some(conn);
        true
    }
    pub fn dropped(&mut self, conn: &Arc<C>) -> bool {
        if !self.active(conn) {
            return false;
        }
        self.pending = None;
        self.connection = None;
        true
    }
    pub fn watching(&self, path: &Path) -> bool {
        self.watches.contains_key(path)
    }
    /// An active watch can have no baseline hash yet.
    pub fn watch_hash(&self, conn: &Arc<C>, path: &Path) -> Option<Option<String>> {
        if !self.active(conn) {
            return None;
        }
        self.watches.get(path).cloned()
    }
    pub fn can_watch(&self, path: &Path) -> bool {
        path.to_str().is_some_and(crate::clean_path)
            && (self.watching(path) || self.watches.len() < MAX_WATCHES)
    }
    /// Reserve before sending the request. Call finish_watch even on a
    /// transport failure. Only confirmed subscriptions survive a disconnect.
    pub fn begin_watch(
        &mut self,
        conn: &Arc<C>,
        path: &Path,
        baseline: Option<String>,
    ) -> Option<Arc<WatchRequest>> {
        if self.pending.is_some() || !self.active(conn) || !self.can_watch(path) {
            return None;
        }
        let request = Arc::new(WatchRequest {
            path: path.to_owned(),
            baseline,
        });
        self.pending = Some(PendingWatch {
            request: request.clone(),
            changed: false,
            newer: None,
        });
        Some(request)
    }

    /// The list is only a work queue. Resolve each baseline just before
    /// sending it so a newer read or close wins while earlier paths wait.
    pub fn rearm_paths(&self, conn: &Arc<C>) -> Vec<PathBuf> {
        if !self.active(conn) {
            return vec![];
        }
        self.watches.keys().cloned().collect()
    }

    pub fn begin_rearm(&mut self, conn: &Arc<C>, path: &Path) -> Option<Arc<WatchRequest>> {
        let hash = self.watch_hash(conn, path)?;
        self.begin_watch(conn, path, hash)
    }

    /// True means notify the reader now. Coalesce early notices into a
    /// single invalidation, without retaining any document bytes.
    pub fn changed(&mut self, conn: &Arc<C>, path: &Path) -> bool {
        if !self.active(conn) || !path.to_str().is_some_and(crate::clean_path) {
            return false;
        }
        if self.watching(path) {
            return true;
        }
        if let Some(pending) = self.pending.as_mut().filter(|p| p.request.path == path) {
            pending.changed = true;
        }
        false
    }

    /// None means stale or refused. On success notify once if requested,
    /// after releasing both the session lock and the watch command lock.
    pub fn finish_watch(
        &mut self,
        conn: &Arc<C>,
        request: Arc<WatchRequest>,
        accepted: bool,
    ) -> Option<bool> {
        if !self.active(conn) || !Arc::ptr_eq(&self.pending.as_ref()?.request, &request) {
            return None;
        }
        let pending = self.pending.take()?;
        if !accepted {
            return None;
        }
        let hash = pending.newer.or_else(|| request.baseline.clone());
        self.watched(conn, &request.path, hash)
            .then_some(pending.changed)
    }

    pub fn watched(&mut self, conn: &Arc<C>, path: &Path, hash: Option<String>) -> bool {
        if !self.active(conn) || !self.can_watch(path) {
            return false;
        }
        self.watches.insert(path.to_owned(), hash);
        true
    }
    pub fn seen(&mut self, conn: &Arc<C>, path: &Path, hash: &str) -> bool {
        if !self.active(conn) {
            return false;
        }
        if let Some(pending) = self.pending.as_mut().filter(|p| p.request.path == path) {
            pending.newer = Some(hash.to_owned());
        }
        if let Some(last) = self.watches.get_mut(path) {
            *last = Some(hash.to_owned());
        }
        true
    }
    pub fn unwatch(&mut self, path: &Path) -> Option<Arc<C>> {
        if self
            .pending
            .as_ref()
            .is_some_and(|p| p.request.path == path)
        {
            self.pending = None;
            self.watches.remove(path);
            return self.connection();
        }
        self.watches.remove(path)?;
        self.connection()
    }
    pub fn rearm(&self, conn: &Arc<C>) -> Vec<(PathBuf, Option<String>)> {
        if !self.active(conn) {
            return vec![];
        }
        self.watches
            .iter()
            .map(|(p, h)| (p.clone(), h.clone()))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reconnect_retains_only_the_original_hosts_watches() {
        let mut session = Session::default();
        let generation = session.start().unwrap();
        assert_eq!(session.start(), None);
        let (a, b, c) = (Arc::new(1), Arc::new(2), Arc::new(3));
        let path = Path::new("/a.md");
        assert!(session.attach(generation, "first".into(), a.clone()));
        assert!(session.watched(&a, path, None));
        assert!(session.seen(&a, path, "saved"));
        assert!(session.dropped(&a));
        assert!(session.attach(generation, "first".into(), b.clone()));
        assert!(!session.seen(&a, path, "late"));
        assert!(!session.watched(&a, path, None));
        assert!(!session.dropped(&a));
        assert!(session.rearm(&a).is_empty());
        assert_eq!(
            session.rearm(&b),
            vec![(path.to_owned(), Some("saved".into()))]
        );
        session.stop();
        let next = session.start().unwrap();
        assert!(session.replaces("second"));
        assert!(!session.attach(generation, "second".into(), c.clone()));
        assert!(session.attach(next, "second".into(), c.clone()));
        assert!(session.rearm(&c).is_empty());
        assert!(!session.watching(path));
    }

    #[test]
    fn watches_are_bounded_and_removable_offline() {
        let mut session = Session::default();
        let generation = session.start().unwrap();
        let conn = Arc::new(());
        assert!(session.attach(generation, "host".into(), conn.clone()));
        assert!(!session.can_watch(Path::new("/../file")));
        for i in 0..MAX_WATCHES {
            assert!(session.watched(&conn, Path::new(&format!("/{i}")), None));
        }
        assert!(!session.can_watch(Path::new("/extra")));
        assert!(session.can_watch(Path::new("/0")));
        session.dropped(&conn);
        session.unwatch(Path::new("/0"));
        assert!(session.can_watch(Path::new("/extra")));
    }
}
