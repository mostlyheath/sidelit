// Only a handed-off PDF can be fetched. No folder, image or text grant
// authorizes a binary read, even for another path on the same machine.
use super::{link, object, parse, Inner, Result, NOT_GRANTED};
use crate::files::{self, PDF_CHUNK, PDF_LIMIT};
use serde_json::json;
use sidelit_client::pdf::{assemble, TransferError};

const _: () = assert!(
    PDF_LIMIT == sidelit_client::pdf::PDF_LIMIT && PDF_CHUNK == sidelit_client::pdf::PDF_CHUNK
);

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
        let bytes = assemble(path.to_str().ok_or(NOT_GRANTED)?, |offset| {
            if !link.active(&host) || !granted() {
                return Err(NOT_GRANTED.into());
            }
            host.call("pdfChunk", object(json!({"path": path, "offset":offset})))
        })
        .map_err(|error| match error {
            TransferError::Fetch(message) => message,
            TransferError::Invalid => link::UNREADABLE.into(),
            TransferError::Changed => "The PDF changed during transfer. Open it again.".into(),
        })?;
        if !link.active(&host) || !granted() {
            return Err(NOT_GRANTED.into());
        }
        Ok(bytes)
    }
}
