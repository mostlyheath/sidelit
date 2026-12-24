//! Deterministic fault schedules. Keep the oracle independent of Arc identity.
use sidelit_client::session::Session;
use std::{path::Path, sync::Arc};

#[test]
fn reconnects_and_delayed_messages_never_cross_host_boundaries() {
    for seed in 1..=32u64 {
        let mut state = seed;
        let mut session = Session::default();
        let mut running = false;
        let mut generation = 0u64;
        let mut host = None;
        let mut live = None;
        let mut sockets = vec![Arc::new(0usize)];
        let mut watches = [const { None }; 4];
        let paths = ["/0.md", "/1.md", "/2.md", "/3.md"].map(Path::new);
        for step in 0..4096 {
            state = state.wrapping_mul(6364136223846793005).wrapping_add(1);
            let bits = (state >> 32) as usize;
            let i = (bits >> 4) % paths.len();
            let path = paths[i];
            let source = if bits & 64 == 0 {
                live.unwrap_or(0)
            } else {
                (bits >> 8) % sockets.len()
            };
            let active = Some(source) == live;
            let socket = sockets[source].clone();
            let hash = format!("{seed}-{step}");
            match bits % 16 {
                0 => {
                    assert_eq!(session.stop().as_deref().copied(), live.take());
                    running = false;
                }
                1..=3 => {
                    let started = session.start();
                    assert_eq!(started.is_some(), !running);
                    if !running {
                        generation += 1;
                        running = true;
                    }
                }
                4..=7 => {
                    let target = if bits & 128 == 0 { "a" } else { "b" };
                    let token = if bits & 256 == 0 {
                        generation
                    } else {
                        generation.saturating_sub(1)
                    };
                    let id = sockets.len();
                    sockets.push(Arc::new(id));
                    let accepted = running && token == generation && live.is_none();
                    assert_eq!(
                        session.attach(token, target.into(), sockets[id].clone()),
                        accepted
                    );
                    if accepted {
                        if host != Some(target) {
                            watches.fill(None);
                        }
                        host = Some(target);
                        live = Some(id);
                    }
                }
                8 => {
                    assert_eq!(session.dropped(&socket), active);
                    if active {
                        live = None;
                    }
                }
                9..=11 => {
                    let baseline = (bits & 128 == 0).then_some(hash);
                    assert_eq!(session.watched(&socket, path, baseline.clone()), active);
                    if active {
                        watches[i] = Some(baseline);
                    }
                }
                12 => {
                    let expected = watches[i].take().and(live);
                    assert_eq!(session.unwatch(path).as_deref().copied(), expected);
                }
                _ => {
                    assert_eq!(session.seen(&socket, path, &hash), active);
                    if active && watches[i].is_some() {
                        watches[i] = Some(Some(hash));
                    }
                }
            }
            assert_eq!(session.running(), running);
            assert_eq!(session.host(), host);
            assert_eq!(session.connection().as_deref().copied(), live);
            for (path, expected) in paths.iter().zip(&watches) {
                assert_eq!(session.watching(path), expected.is_some());
                if let Some(id) = live {
                    assert_eq!(
                        &session.watch_hash(&sockets[id], path),
                        expected,
                        "seed {seed}, step {step}"
                    );
                }
            }
            if live != Some(source) {
                assert!(session.rearm(&socket).is_empty());
                assert!(session.watch_hash(&socket, path).is_none());
            }
        }
    }
}
