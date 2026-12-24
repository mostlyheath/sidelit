//! Sidelit host protocol v1. Callers own connection selection, grants and UI.
//! Parsed names identify resources. They never authorize access.
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};

pub mod cancel;
pub mod embedded;
pub mod pdf;
pub mod session;

pub const PREFIX: &str = "remote://";
pub const TEXT_LIMIT: usize = 16 * 1024 * 1024;

/// Protocol paths use Unix separators even on a client with different local paths.
pub fn clean_path(path: &str) -> bool {
    path.starts_with('/')
        && path.len() <= 4096
        && !path.contains('\0')
        && (path == "/"
            || path[1..]
                .split('/')
                .all(|part| !matches!(part, "" | "." | "..")))
}

/// The transport supplies its machine label rules. Never URL-decode a protocol path.
pub fn parse_identity(id: &str, accepts: impl FnOnce(&str) -> bool) -> Option<(&str, &str)> {
    let rest = id.strip_prefix(PREFIX)?;
    let (machine, path) = rest.split_at(rest.find('/')?);
    (!machine.is_empty() && accepts(machine) && clean_path(path)).then_some((machine, path))
}

/// A verified UTF-8 snapshot. Omit content and paths from diagnostics.
pub struct TextSnapshot {
    pub text: String,
    pub hash: String,
}

/// Consume an open/read response so large text never needs to be cloned.
pub fn text_snapshot(mut reply: Map<String, Value>) -> Option<TextSnapshot> {
    let Value::Object(mut snapshot) = reply.remove("snapshot")? else {
        return None;
    };
    let Value::String(text) = snapshot.remove("text")? else {
        return None;
    };
    let Value::String(hash) = snapshot.remove("hash")? else {
        return None;
    };
    if text.len() > TEXT_LIMIT
        || hash.len() != 64
        || hash != format!("{:x}", Sha256::digest(text.as_bytes()))
    {
        return None;
    }
    Some(TextSnapshot { text, hash })
}

#[derive(Debug, PartialEq)]
pub enum ReadError<E> {
    Fetch(E),
    Invalid,
}

/// Read a previously authorized text document. The caller supplies the
/// pinned connection and an optional hash belonging to this exact document.
pub fn read_text<E>(
    path: &str,
    if_hash: Option<&str>,
    call: impl FnOnce(&str, Map<String, Value>) -> Result<Map<String, Value>, E>,
) -> Result<Option<TextSnapshot>, ReadError<E>> {
    if !clean_path(path) {
        return Err(ReadError::Invalid);
    }
    let mut fields = Map::new();
    fields.insert("path".into(), path.into());
    if let Some(hash) = if_hash {
        fields.insert("ifHash".into(), hash.into());
    }
    let reply = call("read", fields).map_err(ReadError::Fetch)?;
    text_result(reply, if_hash)
}

fn text_result<E>(
    reply: Map<String, Value>,
    if_hash: Option<&str>,
) -> Result<Option<TextSnapshot>, ReadError<E>> {
    if reply.get("unchanged") == Some(&Value::Bool(true)) {
        if if_hash.is_none() || reply.contains_key("snapshot") {
            return Err(ReadError::Invalid);
        }
        return Ok(None);
    }
    text_snapshot(reply).map(Some).ok_or(ReadError::Invalid)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn preserves_literal_paths_and_checks_machine_policy() {
        let parse = |id| parse_identity(id, |name| name == "user@one");
        assert_eq!(
            parse("remote://user@one/a%20b#c"),
            Some(("user@one", "/a%20b#c"))
        );
        for id in [
            "remote://two/a",
            "remote://user@one//a",
            "remote://user@one/a/../b",
            "/a",
        ] {
            assert!(parse(id).is_none());
        }
        assert!(parse_identity("remote:///a", |_| true).is_none());
        assert!(!clean_path(&format!("/{}", "a".repeat(4096))));
    }

    #[test]
    fn only_a_conditional_read_can_reuse_the_previous_snapshot() {
        let hash = "a".repeat(64);
        let result = read_text::<()>("/notes.md", Some(&hash), |op, fields| {
            assert_eq!(op, "read");
            assert_eq!(fields["path"], "/notes.md");
            assert_eq!(fields["ifHash"], hash);
            Ok(Map::from_iter([("unchanged".into(), true.into())]))
        });
        assert!(matches!(result, Ok(None)));
        let result = read_text::<()>("/notes.md", None, |_, fields| {
            assert!(!fields.contains_key("ifHash"));
            Ok(Map::from_iter([("unchanged".into(), true.into())]))
        });
        assert!(matches!(result, Err(ReadError::Invalid)));
        let result = read_text::<()>("/notes.md", Some(&hash), |_, _| {
            Ok(Map::from_iter([
                ("unchanged".into(), true.into()),
                ("snapshot".into(), Value::Null),
            ]))
        });
        assert!(matches!(result, Err(ReadError::Invalid)));
        let result = read_text("/notes.md", None, |_, _| Err("offline"));
        assert!(matches!(result, Err(ReadError::Fetch("offline"))));
    }

    #[test]
    fn validates_and_moves_the_received_text() {
        let mut reply = json!({"snapshot":{"text":"abc","hash":"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad","future":1}});
        let original = reply["snapshot"]["text"].as_str().unwrap().as_ptr();
        let Value::Object(fields) = reply.take() else {
            unreachable!()
        };
        let snapshot = text_snapshot(fields).unwrap();
        assert_eq!(snapshot.text.as_ptr(), original);
        for invalid in [Value::Null, json!("def"), json!(123)] {
            let Value::Object(fields) = json!({"snapshot":{"text":invalid,"hash":snapshot.hash}})
            else {
                unreachable!()
            };
            assert!(text_snapshot(fields).is_none());
        }
    }
}
