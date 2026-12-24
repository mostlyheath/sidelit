use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use sidelit_client::{
    embedded::{refresh, Refresh, Revision},
    ReadError,
};

const PATH: &str = "/folder/report%20.md";
const HOST: &str = "0123456789abcdef0123456789abcdef";

fn fields(value: Value) -> Map<String, Value> {
    let Value::Object(map) = value else { panic!() };
    map
}

fn exchange(state: Value, reply: Value) -> Result<Refresh, ReadError<()>> {
    refresh(PATH, &fields(state), |_| Ok(fields(reply)))
}

#[test]
fn a_switch_pins_the_host_but_fetches_text_and_a_check_keeps_the_baseline() {
    let body = "revision 🙂";
    let hash = format!("{:x}", Sha256::digest(body));
    for state in [
        json!({"v":1,"future":true}),
        json!({"v":1,"instance":HOST,"path":PATH}),
    ] {
        let result = refresh(PATH, state.as_object().unwrap(), |request| {
            assert_eq!(request["op"], "refreshSnapshot");
            assert_eq!(request["path"], PATH);
            assert_eq!(request.get("instance"), state.get("instance"));
            assert!(!request.contains_key("ifHash"));
            Ok::<_, ()>(fields(json!({"v":1,"instance":HOST,"path":PATH,
                "snapshot":{"text":body,"hash":hash},"future":true})))
        })
        .unwrap();
        assert_eq!(result.instance, HOST);
        let Revision::Snapshot(snapshot) = result.revision else {
            panic!()
        };
        assert_eq!(snapshot.text, body);
        assert_eq!(snapshot.hash, hash);
    }

    let mut state = json!({"v":1,"instance":HOST,"path":PATH,"hash":hash});
    let same = exchange(
        state.clone(),
        json!({"v":1,"instance":HOST,"path":PATH,"unchanged":true}),
    )
    .unwrap();
    assert!(matches!(same.revision, Revision::Unchanged(h) if h == hash));
    state["checkOnly"] = json!(true);
    let checked = refresh(PATH, state.as_object().unwrap(), |request| {
        assert_eq!(request["ifHash"], hash);
        assert_eq!(request["checkOnly"], true);
        Ok::<_, ()>(fields(
            json!({"v":1,"instance":HOST,"path":PATH,"changed":true}),
        ))
    })
    .unwrap();
    assert!(matches!(checked.revision, Revision::Changed(true)));
    assert_eq!(state["hash"], hash);
}

#[test]
fn invalid_state_never_reaches_transport() {
    for state in [
        json!({"v":2}),
        json!({"v":1,"instance":HOST,"path":"/different"}),
        json!({"v":1,"instance":HOST,"path":PATH,"hash":"bad"}),
        json!({"v":1,"instance":"?".repeat(32),"path":PATH}),
        json!({"v":1,"checkOnly":true}),
        json!({"v":1,"checkOnly":"yes"}),
        json!({"v":1,"hash":"b".repeat(64)}),
    ] {
        assert!(matches!(
            refresh::<()>(PATH, &fields(state), |_| panic!()),
            Err(ReadError::Invalid)
        ));
    }
}

#[test]
fn reject_substituted_or_ambiguous_replies() {
    let state = json!({"v":1,"instance":HOST,"path":PATH,"hash":"b".repeat(64),"checkOnly":true});
    for patch in [
        json!({"instance":"c".repeat(32)}),
        json!({"path":"/folder/report .md"}),
        json!({"error":"denied"}),
        json!({"v":2}),
        json!({"snapshot":{}}),
        json!({"unchanged":true}),
        json!({"changed":0}),
    ] {
        let mut reply = fields(json!({"v":1,"instance":HOST,"path":PATH,"changed":true}));
        reply.extend(fields(patch));
        assert!(matches!(
            exchange(state.clone(), Value::Object(reply)),
            Err(ReadError::Invalid)
        ));
    }
    assert!(matches!(
        exchange(
            json!({"v":1}),
            json!({"v":1,"instance":HOST,"path":PATH,"unchanged":true})
        ),
        Err(ReadError::Invalid)
    ));
    assert!(matches!(
        exchange(
            json!({"v":1}),
            json!({"v":1,"instance":HOST,"path":PATH,"snapshot":{"text":"wrong","hash":"a".repeat(64)}})
        ),
        Err(ReadError::Invalid)
    ));
}
