//! Bounded v1 PDF transfer over an adapter-provided request function.
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{Map, Value};

pub const PDF_LIMIT: u64 = 64 * 1024 * 1024;
pub const PDF_CHUNK: usize = 1024 * 1024;

#[derive(Debug, PartialEq)]
pub enum TransferError<E> {
    Fetch(E),
    Invalid,
    Changed,
}

fn pdf_header(bytes: &[u8]) -> bool {
    bytes[..bytes.len().min(1024)]
        .windows(5)
        .any(|s| s == b"%PDF-")
}

/// Fetch from one pinned, authorized host. Recheck access before each
/// request and before publishing the result. No partial data escapes.
pub fn assemble<E>(
    path: &str,
    mut fetch: impl FnMut(usize) -> Result<Map<String, Value>, E>,
) -> Result<Vec<u8>, TransferError<E>> {
    if !crate::clean_path(path) {
        return Err(TransferError::Invalid);
    }
    let mut bytes = Vec::new();
    let mut snapshot: Option<(usize, String)> = None;
    loop {
        let offset = bytes.len();
        let chunk = fetch(offset).map_err(TransferError::Fetch)?;
        let size = chunk
            .get("size")
            .ok_or(TransferError::Invalid)?
            .as_u64()
            .filter(|n| (1..=PDF_LIMIT).contains(n))
            .ok_or(TransferError::Invalid)? as usize;
        let revision = chunk
            .get("revision")
            .ok_or(TransferError::Invalid)?
            .as_str()
            .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
            .ok_or(TransferError::Invalid)?;
        if chunk.get("path").and_then(Value::as_str) != Some(path)
            || chunk.get("offset").ok_or(TransferError::Invalid)?.as_u64() != Some(offset as u64)
            || offset >= size
        {
            return Err(TransferError::Invalid);
        }
        if let Some((total, ref first)) = snapshot {
            if size != total || revision != first {
                return Err(TransferError::Changed);
            }
        } else {
            snapshot = Some((size, revision.to_owned()));
        }
        let n = PDF_CHUNK.min(size - offset);
        let data = chunk
            .get("data")
            .ok_or(TransferError::Invalid)?
            .as_str()
            .filter(|s| s.len() == n.div_ceil(3) * 4)
            .ok_or(TransferError::Invalid)?;
        STANDARD
            .decode_vec(data, &mut bytes)
            .map_err(|_| TransferError::Invalid)?;
        if bytes.len() != offset + n || (offset == 0 && !pdf_header(&bytes)) {
            return Err(TransferError::Invalid);
        }
        if bytes.len() == size {
            return Ok(bytes);
        }
        if offset == 0 {
            // decode_vec reserves space for a full final triplet before removing padding.
            bytes.reserve_exact(size - bytes.len() + 2);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn object(value: Value) -> Map<String, Value> {
        let Value::Object(fields) = value else {
            unreachable!()
        };
        fields
    }

    #[test]
    fn refuses_ambiguous_paths_before_requesting_any_bytes() {
        for path in ["/a/../paper.pdf", "/a//paper.pdf", "paper.pdf"] {
            assert_eq!(
                assemble::<()>(path, |_| panic!("unexpected fetch")),
                Err(TransferError::Invalid)
            );
        }
    }

    #[test]
    fn rejects_bad_headers_sizes_encodings_and_mixed_snapshots() {
        let path = "/paper.pdf";
        let size = PDF_CHUNK + 1;
        let mut first = vec![0; PDF_CHUNK];
        first[..5].copy_from_slice(b"%PDF-");
        let revision = "0".repeat(64);
        let start = object(
            json!({"path":path, "offset":0,"revision":revision,"size":size,"data":STANDARD.encode(first)}),
        );
        let end = object(
            json!({"path":path,"offset":PDF_CHUNK,"revision":revision,"size":size,"data":"AQ=="}),
        );
        let mut replies = [start.clone(), end.clone()].into_iter();
        let bytes = assemble::<()>(path, |offset| {
            let reply = replies.next().unwrap();
            assert_eq!(reply["offset"], offset);
            Ok(reply)
        })
        .unwrap();
        assert_eq!(bytes.len(), size);
        assert_eq!(bytes.last(), Some(&1));
        let stopped = assemble(path, |offset| match offset {
            0 => Ok(start.clone()),
            PDF_CHUNK => Err("revoked"),
            _ => panic!("unexpected offset"),
        });
        assert_eq!(stopped, Err(TransferError::Fetch("revoked")));

        for (field, invalid) in [
            ("path", json!("/wrong.pdf")),
            ("offset", json!(0)),
            ("size", json!(size + 1)),
            ("revision", json!("1".repeat(64))),
            ("data", json!("AA==extra")),
            ("data", json!("AAAA")),
            ("data", json!("!!!!")),
        ] {
            let mut changed = end.clone();
            changed.insert(field.into(), invalid);
            let mut replies = [start.clone(), changed].into_iter();
            let expected = match field {
                "size" | "revision" => TransferError::Changed,
                _ => TransferError::Invalid,
            };
            assert_eq!(
                assemble::<()>(path, |_| Ok(replies.next().unwrap())).unwrap_err(),
                expected,
                "{field}"
            );
        }
        for (data, length) in [
            (b"no pdf".as_slice(), 6),
            (b"%PDF-", PDF_LIMIT + 1),
            (b"%PDF-", 0),
        ] {
            assert!(assemble::<()>(path, |_| Ok(object(json!({"path":path,"offset":0,"size":length,"revision":revision,"data":STANDARD.encode(data)})))).is_err());
        }
    }
}
