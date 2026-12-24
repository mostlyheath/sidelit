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

/// One immutable PDF revision. The adapter must capture a single connection
/// and an exact path grant. A failed read drops both callbacks and its buffer.
pub struct Ranges<'a, F, A> {
    path: std::borrow::Cow<'a, str>,
    size: usize,
    revision: String,
    source: Option<(F, A)>,
}

type Reply = Map<String, Value>;

impl<'a, E, F, A> Ranges<'a, F, A>
where
    F: FnMut(usize) -> Result<Reply, E>,
    A: Fn() -> Result<(), E>,
{
    /// Establish identity from chunk zero. The caller owns the returned bytes
    /// and should pass them directly to the renderer as its initial data.
    pub fn open(
        path: impl Into<std::borrow::Cow<'a, str>>,
        mut fetch: F,
        authorize: A,
    ) -> Result<(Self, Vec<u8>), TransferError<E>> {
        let path = path.into();
        if !crate::clean_path(&path) {
            return Err(TransferError::Invalid);
        }
        authorize().map_err(TransferError::Fetch)?;
        let chunk = fetch(0).map_err(TransferError::Fetch)?;
        let (size, revision) = identity(&chunk)?;
        let mut first = Vec::new();
        decode(&mut first, &path, 0, size, &chunk)?;
        authorize().map_err(TransferError::Fetch)?;
        Ok((
            Self {
                path,
                size,
                revision: revision.to_owned(),
                source: Some((fetch, authorize)),
            },
            first,
        ))
    }

    pub fn size(&self) -> usize {
        self.size
    }

    pub fn revision(&self) -> &str {
        &self.revision
    }

    /// Read an aligned half-open range in any order. Only EOF may be short.
    /// On any error discard this reader and all previously displayed data.
    pub fn read(&mut self, range: std::ops::Range<usize>) -> Result<Vec<u8>, TransferError<E>> {
        self.append(Vec::new(), range)
    }

    fn append(
        &mut self,
        mut bytes: Vec<u8>,
        range: std::ops::Range<usize>,
    ) -> Result<Vec<u8>, TransferError<E>> {
        // Only restore the pinned source on success. A failure must never
        // silently resume the request on a new connection or revision.
        let (mut fetch, authorize) = self.source.take().ok_or(TransferError::Invalid)?;
        if range.is_empty()
            || range.end > self.size
            || !range.start.is_multiple_of(PDF_CHUNK)
            || (range.end != self.size && !range.end.is_multiple_of(PDF_CHUNK))
        {
            return Err(TransferError::Invalid);
        }
        // decode_vec reserves space for a full triplet before removing padding.
        bytes.reserve_exact(range.len() + 2);
        for offset in range.step_by(PDF_CHUNK) {
            authorize().map_err(TransferError::Fetch)?;
            let chunk = fetch(offset).map_err(TransferError::Fetch)?;
            let (size, revision) = identity(&chunk)?;
            if size != self.size || revision != self.revision {
                return Err(TransferError::Changed);
            }
            decode(&mut bytes, &self.path, offset, size, &chunk)?;
        }
        authorize().map_err(TransferError::Fetch)?;
        self.source = Some((fetch, authorize));
        Ok(bytes)
    }
}

fn identity<E>(chunk: &Reply) -> Result<(usize, &str), TransferError<E>> {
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
    Ok((size, revision))
}

fn decode<E>(
    bytes: &mut Vec<u8>,
    path: &str,
    offset: usize,
    size: usize,
    chunk: &Reply,
) -> Result<(), TransferError<E>> {
    let start = bytes.len();
    if chunk.get("path").and_then(Value::as_str) != Some(path)
        || chunk.get("offset").ok_or(TransferError::Invalid)?.as_u64() != Some(offset as u64)
        || offset >= size
    {
        return Err(TransferError::Invalid);
    }
    let n = PDF_CHUNK.min(size - offset);
    let data = chunk
        .get("data")
        .ok_or(TransferError::Invalid)?
        .as_str()
        .filter(|s| s.len() == n.div_ceil(3) * 4)
        .ok_or(TransferError::Invalid)?;
    STANDARD
        .decode_vec(data, bytes)
        .map_err(|_| TransferError::Invalid)?;
    if bytes.len() != start + n || (offset == 0 && !pdf_header(&bytes[start..])) {
        return Err(TransferError::Invalid);
    }
    Ok(())
}

/// Whole-file convenience for a stream whose lifetime already pins authorization.
pub fn assemble<E>(
    path: &str,
    fetch: impl FnMut(usize) -> Result<Reply, E>,
) -> Result<Vec<u8>, TransferError<E>> {
    assemble_checked(path, fetch, || Ok(()))
}

/// Keep the first allocation and append directly into the final snapshot.
pub fn assemble_checked<E>(
    path: &str,
    fetch: impl FnMut(usize) -> Result<Reply, E>,
    authorize: impl Fn() -> Result<(), E>,
) -> Result<Vec<u8>, TransferError<E>> {
    let (mut reader, first) = Ranges::open(path, fetch, authorize)?;
    if first.len() == reader.size {
        return Ok(first);
    }
    reader.append(first, PDF_CHUNK..reader.size)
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

#[cfg(test)]
mod range_tests {
    use super::*;
    use serde_json::json;
    use std::cell::Cell;

    const PATH: &str = "/file.pdf";
    const SIZE: usize = 2 * PDF_CHUNK + 7;

    fn reply(offset: usize) -> Result<Reply, &'static str> {
        let mut data = vec![(offset / PDF_CHUNK) as u8; PDF_CHUNK.min(SIZE - offset)];
        if offset == 0 {
            data[..5].copy_from_slice(b"%PDF-");
        }
        let Value::Object(reply) = json!({
            "path": PATH, "offset": offset, "size": SIZE, "revision": "a".repeat(64),
            "data": STANDARD.encode(data)
        }) else {
            unreachable!()
        };
        Ok(reply)
    }

    #[test]
    fn invalid_bounds_never_fetch_and_end_the_session() {
        for range in [
            0..0,
            1..PDF_CHUNK,
            0..PDF_CHUNK - 1,
            PDF_CHUNK..usize::MAX,
            SIZE..SIZE,
        ] {
            let (mut reader, _) = Ranges::open(
                PATH,
                |offset| {
                    assert_eq!(offset, 0);
                    reply(offset)
                },
                || Ok(()),
            )
            .unwrap();
            assert_eq!(reader.read(range), Err(TransferError::Invalid));
            assert_eq!(reader.read(PDF_CHUNK..SIZE), Err(TransferError::Invalid));
        }
    }

    #[test]
    fn revoke_during_any_chunk_never_returns_a_partial_range() {
        for stop in [0, PDF_CHUNK, 2 * PDF_CHUNK] {
            let active = Cell::new(true);
            let calls = Cell::new(0);
            let opened = Ranges::open(
                PATH,
                |offset| {
                    calls.set(calls.get() + 1);
                    if offset == stop {
                        active.set(false);
                    }
                    reply(offset)
                },
                || active.get().then_some(()).ok_or("revoked"),
            );
            if stop == 0 {
                assert!(matches!(opened, Err(TransferError::Fetch("revoked"))));
            } else {
                let (mut reader, _) = opened.unwrap();
                assert_eq!(
                    reader.read(PDF_CHUNK..SIZE),
                    Err(TransferError::Fetch("revoked"))
                );
                active.set(true);
                assert_eq!(reader.read(0..PDF_CHUNK), Err(TransferError::Invalid));
            }
            assert_eq!(calls.get(), stop / PDF_CHUNK + 1);
        }
    }

    #[test]
    fn failed_tail_discards_the_entire_response_and_prevents_retries() {
        let (mut reader, _) = Ranges::open(
            PATH,
            |offset| {
                if offset == 2 * PDF_CHUNK {
                    Err("disconnected")
                } else {
                    reply(offset)
                }
            },
            || Ok(()),
        )
        .unwrap();
        assert_eq!(
            reader.read(PDF_CHUNK..SIZE),
            Err(TransferError::Fetch("disconnected"))
        );
        assert_eq!(reader.read(0..PDF_CHUNK), Err(TransferError::Invalid));
    }
}
