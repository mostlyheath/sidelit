//! Private v1 conditional reads for a trusted embedded adapter. The adapter
//! owns path authorization, the same-user transport and its rendering limit.
//! Never send the state or the returned instance and hash to a reader frame.
use crate::{clean_path, ReadError, TextSnapshot};
use serde_json::{json, Map, Value};

type Fields = Map<String, Value>;

pub enum Revision {
    Snapshot(TextSnapshot),
    Unchanged(String),
    Changed(bool),
}

pub struct Refresh {
    pub instance: String,
    pub revision: Revision,
}

fn instance_id(value: &Value) -> Option<&str> {
    let s = value.as_str()?;
    // The host encodes 24 random bytes as unpadded standard base64.
    (s.len() == 32
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/')))
    .then_some(s)
}

/// The launcher supplies an explicit path for every call. A switch keeps the
/// instance but omits the hash, so the receiving reader gets a full snapshot.
/// A check returns only a change flag and never advances the accepted hash.
pub fn refresh<E>(
    path: &str,
    state: &Fields,
    exchange: impl FnOnce(Fields) -> Result<Fields, E>,
) -> Result<Refresh, ReadError<E>> {
    use ReadError::Invalid;
    if !clean_path(path) || state.get("v") != Some(&json!(1)) {
        return Err(Invalid);
    }
    let previous = match state.get("instance") {
        None if !state.contains_key("hash") && !state.contains_key("path") => None,
        Some(id) if state.get("path").and_then(Value::as_str) == Some(path) => {
            Some(instance_id(id).ok_or(Invalid)?)
        }
        _ => return Err(Invalid),
    };
    let hash = match state.get("hash") {
        None => None,
        Some(value) => Some(
            value
                .as_str()
                .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
                .ok_or(Invalid)?,
        ),
    };
    let check = match state.get("checkOnly") {
        Some(Value::Bool(true)) if hash.is_some() => true,
        None | Some(Value::Bool(false)) => false,
        _ => return Err(Invalid),
    };

    let mut fields = Fields::new();
    fields.insert("v".into(), json!(1));
    fields.insert("op".into(), json!("refreshSnapshot"));
    fields.insert("path".into(), path.into());
    if let Some(id) = previous {
        fields.insert("instance".into(), id.into());
    }
    if let Some(hash) = hash {
        fields.insert("ifHash".into(), hash.into());
    }
    if check {
        fields.insert("checkOnly".into(), Value::Bool(true));
    }
    let reply = exchange(fields).map_err(ReadError::Fetch)?;
    let instance = reply
        .get("instance")
        .and_then(instance_id)
        .ok_or(Invalid)?
        .to_owned();
    if reply.get("v") != Some(&json!(1))
        || reply.get("path").and_then(Value::as_str) != Some(path)
        || previous.is_some_and(|prior| prior != instance)
        || reply.contains_key("error")
    {
        return Err(Invalid);
    }
    let revision = if check {
        if reply.contains_key("snapshot") || reply.contains_key("unchanged") {
            return Err(Invalid);
        }
        Revision::Changed(
            reply
                .get("changed")
                .and_then(Value::as_bool)
                .ok_or(Invalid)?,
        )
    } else {
        if reply.contains_key("changed") {
            return Err(Invalid);
        }
        match crate::text_result(reply, hash)? {
            Some(snapshot) => Revision::Snapshot(snapshot),
            None => Revision::Unchanged(hash.ok_or(Invalid)?.to_owned()),
        }
    };
    Ok(Refresh { instance, revision })
}
