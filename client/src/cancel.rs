//! Cancellation for a single sequential transfer. The adapter supplies a
//! way to wake just the current request, leaving the connection usable.
use std::sync::Mutex;

#[derive(Default)]
pub struct Cancellation {
    state: Mutex<State>,
}

#[derive(Default)]
struct State {
    cancelled: bool,
    wake: Option<Box<dyn FnOnce() + Send>>,
}

pub struct Waiting<'a>(&'a Cancellation);

impl Drop for Waiting<'_> {
    fn drop(&mut self) {
        self.0.state.lock().unwrap().wake = None;
    }
}

impl Cancellation {
    pub fn cancelled(&self) -> bool {
        self.state.lock().unwrap().cancelled
    }

    /// Hold the guard until this request ends. A cancelled transfer cannot
    /// register a new request or overwrite another request's wake function.
    #[must_use]
    pub fn waiting(&self, wake: impl FnOnce() + Send + 'static) -> Option<Waiting<'_>> {
        let mut state = self.state.lock().unwrap();
        if state.cancelled || state.wake.is_some() {
            return None;
        }
        state.wake = Some(Box::new(wake));
        Some(Waiting(self))
    }

    pub fn cancel(&self) {
        let wake = {
            let mut state = self.state.lock().unwrap();
            state.cancelled = true;
            state.wake.take()
        };
        if let Some(wake) = wake {
            wake();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    #[test]
    fn cancellation_only_wakes_the_current_wait_once() {
        let cancel = Cancellation::default();
        let (tx, rx) = mpsc::channel();
        let first = cancel.waiting(|| panic!("stale wait")).unwrap();
        assert!(cancel.waiting(|| panic!("overlap")).is_none());
        drop(first);
        let _second = cancel.waiting(move || tx.send(()).unwrap()).unwrap();
        cancel.cancel();
        cancel.cancel();
        assert!(cancel.cancelled());
        assert!(cancel.waiting(|| panic!("late wait")).is_none());
        assert_eq!(rx.try_recv(), Ok(()));
        assert!(rx.try_recv().is_err());
    }
}
