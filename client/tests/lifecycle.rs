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

#[test]
fn changes_during_subscription_are_coalesced_and_only_released_on_success() {
    let mut session = Session::default();
    let generation = session.start().unwrap();
    let conn = Arc::new(());
    assert!(session.attach(generation, "A".into(), conn.clone()));
    let path = Path::new("/same.md");
    let other = Path::new("/other.md");
    let start = session
        .begin_watch(&conn, path, Some("old".into()))
        .unwrap();
    assert_eq!(start.fields()["ifHash"], "old");
    assert_eq!(start.fields()["path"], "/same.md");
    assert!(session.begin_watch(&conn, other, None).is_none());
    assert!(!session.changed(&conn, other));
    assert!(!session.changed(&conn, path));
    assert!(!session.changed(&conn, path));
    assert!(!session.watching(path));
    assert!(session.seen(&conn, path, "newer"));
    assert_eq!(session.finish_watch(&conn, start.clone(), true), Some(true));
    assert_eq!(session.finish_watch(&conn, start, true), None);
    assert!(session.changed(&conn, path));
    assert_eq!(session.watch_hash(&conn, path), Some(Some("newer".into())));

    let refused = session.begin_watch(&conn, other, None).unwrap();
    assert!(!refused.fields().contains_key("ifHash"));
    assert!(!session.changed(&conn, other));
    assert!(session.changed(&conn, path));
    assert_eq!(session.finish_watch(&conn, refused, false), None);
    assert!(!session.watching(other));
    let next = session.begin_watch(&conn, other, None).unwrap();
    assert_eq!(session.finish_watch(&conn, next, true), Some(false));
}

#[test]
fn late_watch_replies_cannot_claim_a_reopened_path_or_replacement_host() {
    let path = Path::new("/report.md");
    let mut session = Session::default();
    let generation = session.start().unwrap();
    let a = Arc::new(());
    let b = Arc::new(());
    assert!(session.attach(generation, "A".into(), a.clone()));
    let closed = session.begin_watch(&a, path, None).unwrap();
    assert!(!session.changed(&a, path));
    session.unwatch(path);
    let reopened = session.begin_watch(&a, path, None).unwrap();
    assert_eq!(session.finish_watch(&a, closed, true), None);
    assert!(!session.changed(&a, path));
    assert!(session.dropped(&a));
    assert!(session.attach(generation, "B".into(), b.clone()));
    let fresh = session.begin_watch(&b, path, None).unwrap();
    assert_eq!(session.finish_watch(&a, reopened, true), None);
    assert!(!session.changed(&a, path));
    assert_eq!(session.finish_watch(&b, fresh, true), Some(false));
    assert!(!session.changed(&a, path));
    assert!(session.changed(&b, path));
}

#[test]
fn reconnect_delay_is_capped_and_resets_independently() {
    let mut a = sidelit_client::session::Reconnect::default();
    let mut b = sidelit_client::session::Reconnect::default();
    for seconds in [1, 2, 4, 8, 16, 30, 30, 30] {
        assert_eq!(a.retry_after().as_secs(), seconds);
    }
    assert_eq!(b.retry_after().as_secs(), 1);
    a.connected();
    assert_eq!(a.retry_after().as_secs(), 1);
    assert_eq!(b.retry_after().as_secs(), 2);
}

#[test]
fn rearming_uses_latest_baseline_and_skips_closed_documents() {
    use sidelit_client::session::WatchRequest;
    let mut session = Session::default();
    let generation = session.start().unwrap();
    let (a, b) = (Arc::new(()), Arc::new(()));
    let (one, two) = (Path::new("/a.md"), Path::new("/b.md"));
    assert!(session.attach(generation, "host".into(), a.clone()));
    for path in [one, two] {
        assert!(session.watched(&a, path, Some("original".into())));
    }
    assert!(session.dropped(&a));
    assert!(session.attach(generation, "host".into(), b.clone()));
    assert!(session.rearm_paths(&a).is_empty());
    assert_eq!(session.rearm_paths(&b).len(), 2);
    session.unwatch(one);
    assert!(session.begin_rearm(&b, one).is_none());
    assert!(session.seen(&b, two, "before"));
    let request = session.begin_rearm(&b, two).unwrap();
    assert_eq!(request.fields()["ifHash"], "before");
    assert!(session.seen(&b, two, "during"));
    assert_eq!(session.finish_watch(&b, request, true), Some(false));
    assert_eq!(session.watch_hash(&b, two), Some(Some("during".into())));
    for (payload, expected) in [
        (serde_json::json!({"watching":true,"future":1}), true),
        (serde_json::json!({"watching":false}), false),
        (serde_json::json!({"watching":"true"}), false),
        (serde_json::json!({"watching":true,"error":"denied"}), false),
    ] {
        assert_eq!(
            WatchRequest::acknowledged(payload.as_object().unwrap()),
            expected
        );
    }
}
