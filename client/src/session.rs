//! One host binding. The adapter serializes changes under the same lock as
//! negotiated capabilities. Never hold that lock during transport I/O.
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::Arc,
};

pub const MAX_WATCHES: usize = 256;

pub struct Session<C> {
    generation: u64,
    running: bool,
    host: Option<String>,
    connection: Option<Arc<C>>,
    watches: HashMap<PathBuf, Option<String>>,
}

impl<C> Default for Session<C> {
    fn default() -> Self {
        Self {
            generation: 0,
            running: false,
            host: None,
            connection: None,
            watches: HashMap::new(),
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
        if let Some(last) = self.watches.get_mut(path) {
            *last = Some(hash.to_owned());
        }
        true
    }
    pub fn unwatch(&mut self, path: &Path) -> Option<Arc<C>> {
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
