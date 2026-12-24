// Only a handed-off PDF can be fetched. No folder, image or text grant
// authorizes a binary read, even for another path on the same machine.
use super::{link, object, parse, Inner, Result, NOT_GRANTED};
use crate::files::{self, PDF_CHUNK, PDF_LIMIT};
use serde_json::json;
use sidelit_client::cancel::Cancellation;
use sidelit_client::pdf::{assemble_checked, TransferError};
use std::{collections::BTreeMap, sync::Arc};

const _: () = assert!(
    PDF_LIMIT == sidelit_client::pdf::PDF_LIMIT && PDF_CHUNK == sidelit_client::pdf::PDF_CHUNK
);

// A reservation carries no document or grant. A cancel that races ahead
// of the blocking job consumes its reservation before any path is opened.
#[derive(Default)]
pub(super) struct Transfers {
    next: u32,
    reads: BTreeMap<u32, Option<Arc<Cancellation>>>,
}

const CANCELLED: &str = "PDF read cancelled.";
impl Transfers {
    pub(super) fn reserve(&mut self) -> Result<u32> {
        if self.reads.len() >= 8 {
            // An abandoned window may have reserved without claiming.
            let stale = self
                .reads
                .iter()
                .find(|(_, v)| v.is_none())
                .map(|(id, _)| *id)
                .ok_or("Too many PDF reads in progress.")?;
            self.reads.remove(&stale);
        }
        self.next = self.next.checked_add(1).ok_or(CANCELLED)?;
        self.reads.insert(self.next, None);
        Ok(self.next)
    }

    pub(super) fn claim(&mut self, id: u32) -> Result<Arc<Cancellation>> {
        let entry = self.reads.get_mut(&id).ok_or(CANCELLED)?;
        if entry.is_some() {
            return Err(CANCELLED.into());
        }
        let cancel = Arc::new(Cancellation::default());
        *entry = Some(cancel.clone());
        Ok(cancel)
    }

    pub(super) fn remove(&mut self, id: u32) -> Option<Arc<Cancellation>> {
        self.reads.remove(&id).flatten()
    }
}

impl Inner {
    #[cfg(test)]
    pub(super) fn pdf(&self, id: &str) -> Result<Vec<u8>> {
        self.read_pdf(id, &Cancellation::default())
    }

    pub(super) fn read_pdf(&self, id: &str, cancel: &Cancellation) -> Result<Vec<u8>> {
        if cancel.cancelled() {
            return Err(CANCELLED.into());
        }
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
        assemble_checked(
            path.to_str().ok_or(NOT_GRANTED)?,
            |offset| host.pdf_chunk(object(json!({"path": path, "offset":offset})), cancel),
            || {
                if cancel.cancelled() {
                    return Err(CANCELLED.into());
                }
                if link.active(&host) && granted() {
                    Ok(())
                } else {
                    Err(NOT_GRANTED.into())
                }
            },
        )
        .map_err(|error| match error {
            TransferError::Fetch(message) => message,
            TransferError::Invalid => link::UNREADABLE.into(),
            TransferError::Changed => "The PDF changed during transfer. Open it again.".into(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn early_and_late_cancels_cannot_claim_another_transfer() {
        let mut transfers = Transfers::default();
        let first = transfers.reserve().unwrap();
        transfers.remove(first);
        assert!(transfers.claim(first).is_err());
        let next = transfers.reserve().unwrap();
        let active = transfers.claim(next).unwrap();
        assert!(transfers.claim(next).is_err());
        for _ in 0..32 {
            transfers.reserve().unwrap();
        }
        assert_eq!(transfers.reads.len(), 8);
        assert!(transfers.remove(first).is_none());
        assert!(!active.cancelled());
        transfers.remove(next).unwrap().cancel();
        assert!(active.cancelled());
        assert!(transfers.remove(next).is_none());
    }
}
