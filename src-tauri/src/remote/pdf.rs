// Only a handed-off PDF can be fetched. No folder, image or text grant
// authorizes a binary read, even for another path on the same machine.
use super::{link, object, parse, path_field, Inner, Result, NOT_GRANTED};
use crate::files::{self, PDF_CHUNK, PDF_LIMIT};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Map, Value};
use std::path::Path;

impl Inner {
    pub(super) fn pdf(&self, id: &str) -> Result<Vec<u8>> {
        let (machine, path) = parse(id)?;
        let granted = || {
            self.grants
                .lock()
                .unwrap()
                .pdfs
                .get(&machine)
                .is_some_and(|paths| paths.contains(&path))
        };
        if !files::pdf(&path) || !granted() {
            return Err(NOT_GRANTED.into());
        }
        self.listed(&machine)?;
        let link = self.link(&machine)?;
        let host = link.pinned().ok_or(link::NOT_CONNECTED)?;
        if !host.pdf_files {
            return Err("Update and restart sidelit-host on that machine to read PDFs.".into());
        }
        // Never resume a partial file over a replacement connection.
        let bytes = assemble(&path, |offset| {
            if !granted() {
                return Err(NOT_GRANTED.into());
            }
            host.call("pdfChunk", object(json!({"path": path, "offset":offset})))
        })?;
        if !granted() || link.host().as_ref() != Some(&host.host) {
            return Err(NOT_GRANTED.into());
        }
        Ok(bytes)
    }
}

fn assemble(
    path: &Path,
    mut fetch: impl FnMut(usize) -> Result<Map<String, Value>>,
) -> Result<Vec<u8>> {
    let mut bytes = Vec::new();
    let mut snapshot: Option<(usize, String)> = None;
    loop {
        let offset = bytes.len();
        let chunk = fetch(offset)?;
        let size = chunk
            .get("size")
            .ok_or(link::UNREADABLE)?
            .as_u64()
            .filter(|n| (1..=PDF_LIMIT).contains(n))
            .ok_or(link::UNREADABLE)? as usize;
        let revision = chunk
            .get("revision")
            .ok_or(link::UNREADABLE)?
            .as_str()
            .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
            .ok_or(link::UNREADABLE)?;
        if path_field(&chunk, "path")? != path
            || chunk.get("offset").ok_or(link::UNREADABLE)?.as_u64() != Some(offset as u64)
            || offset >= size
        {
            return Err(link::UNREADABLE.into());
        }
        if let Some((total, ref first)) = snapshot {
            if size != total || revision != first {
                return Err("The PDF changed during transfer. Open it again.".into());
            }
        } else {
            snapshot = Some((size, revision.to_owned()));
        }
        let n = PDF_CHUNK.min(size - offset);
        let data = chunk
            .get("data")
            .ok_or(link::UNREADABLE)?
            .as_str()
            .filter(|s| s.len() == n.div_ceil(3) * 4)
            .ok_or(link::UNREADABLE)?;
        STANDARD
            .decode_vec(data, &mut bytes)
            .map_err(|_| link::UNREADABLE)?;
        if bytes.len() != offset + n || (offset == 0 && !files::pdf_header(&bytes)) {
            return Err(link::UNREADABLE.into());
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

    #[test]
    fn rejects_bad_headers_sizes_encodings_and_mixed_snapshots() {
        let path = Path::new("/paper.pdf");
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
            assert!(
                assemble(path, |_| Ok(replies.next().unwrap())).is_err(),
                "{field}"
            );
        }
        for (data, length) in [
            (b"no pdf".as_slice(), 6),
            (b"%PDF-", PDF_LIMIT + 1),
            (b"%PDF-", 0),
        ] {
            assert!(assemble(path, |_| Ok(object(json!({"path":path,"offset":0,"size":length,"revision":revision,"data":STANDARD.encode(data)})))).is_err());
        }
    }
}
