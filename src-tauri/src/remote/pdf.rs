// Only a handed-off PDF can be fetched. No folder, image or text grant
// authorizes a binary read, even for another path on the same machine.
use super::{link, object, parse, Inner, Result, NOT_GRANTED};
use crate::files::{self, PDF_CHUNK, PDF_LIMIT};
use serde_json::json;
use sidelit_client::cancel::Cancellation;
use sidelit_client::pdf::{Ranges, TransferError};
use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex},
};

const _: () = assert!(PDF_LIMIT <= 64 * PDF_CHUNK as u64);
const _: () = assert!(
    PDF_LIMIT == sidelit_client::pdf::PDF_LIMIT && PDF_CHUNK == sidelit_client::pdf::PDF_CHUNK
);

// A reservation carries no document or grant. A cancel that races ahead
// of the blocking job consumes its reservation before any path is opened.
#[derive(Default)]
pub(super) struct Transfers {
    next: u32,
    reads: BTreeMap<u32, Option<Arc<Read>>>,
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

    pub(super) fn claim(&mut self, id: u32) -> Result<Arc<Read>> {
        let entry = self.reads.get_mut(&id).ok_or(CANCELLED)?;
        if entry.is_some() {
            return Err(CANCELLED.into());
        }
        let read = Arc::new(Read::default());
        *entry = Some(read.clone());
        Ok(read)
    }

    pub(super) fn remove(&mut self, id: u32) -> Option<Arc<Read>> {
        self.reads.remove(&id).flatten()
    }
}

type Fetch = Box<dyn FnMut(usize) -> Result<serde_json::Map<String, serde_json::Value>> + Send>;
type Check = Box<dyn Fn() -> Result<()> + Send>;

struct Pending {
    reader: Ranges<'static, Fetch, Check>,
    // One bit per host chunk, including the initial chunk.
    seen: u64,
}

#[derive(Default)]
pub(super) struct Read {
    pub(super) cancel: Arc<Cancellation>,
    // One outstanding host call per PDF. Cancellation never waits on this lock.
    pending: Mutex<Option<Pending>>,
}

fn message(error: TransferError<String>) -> String {
    match error {
        TransferError::Fetch(message) => message,
        TransferError::Invalid => link::UNREADABLE.into(),
        TransferError::Changed => "The PDF changed during transfer. Open it again.".into(),
    }
}

impl Inner {
    fn start_pdf(
        self: &Arc<Self>,
        id: &str,
        read: &Read,
        slot: &mut Option<Pending>,
    ) -> Result<Vec<u8>> {
        let (machine, path) = parse(id)?;
        let weak = Arc::downgrade(self);
        let target = path.clone();
        let label = machine.clone();
        let granted = move || {
            weak.upgrade().is_some_and(|inner| {
                inner
                    .grants
                    .lock()
                    .unwrap()
                    .pdfs
                    .get(&label)
                    .is_some_and(|paths| paths.contains(&target))
            })
        };
        if !files::pdf(&path) || !granted() {
            return Err(NOT_GRANTED.into());
        }
        self.listed(&machine)?;
        let link = self.link(&machine)?;
        let host = Arc::new(link.pinned().ok_or(link::NOT_CONNECTED)?);
        if !host.pdf_files {
            return Err("Update and restart sidelit-host on that machine to read PDFs.".into());
        }
        let name = path.to_str().ok_or(NOT_GRANTED)?.to_owned();
        let pinned = host.clone();
        let cancel = read.cancel.clone();
        let fetch: Fetch = Box::new(move |offset| {
            pinned.pdf_chunk(object(json!({"path": path, "offset":offset})), &cancel)
        });
        let cancel = read.cancel.clone();
        let check: Check = Box::new(move || {
            if cancel.cancelled() {
                return Err(CANCELLED.into());
            }
            if link.active(&host) && granted() {
                Ok(())
            } else {
                Err(NOT_GRANTED.into())
            }
        });
        let (reader, first) = Ranges::open(name, fetch, check).map_err(message)?;
        // Desktop IPC v1: version, little-endian size, 64 ASCII revision bytes, chunk zero.
        let mut frame = Vec::with_capacity(69 + first.len());
        frame.push(1);
        frame.extend_from_slice(&(reader.size() as u32).to_le_bytes());
        frame.extend_from_slice(reader.revision().as_bytes());
        frame.extend(first);
        if reader.size() > PDF_CHUNK {
            *slot = Some(Pending { reader, seen: 1 });
        }
        Ok(frame)
    }

    pub(super) fn pdf_part(
        self: &Arc<Self>,
        transfer: u32,
        id: Option<String>,
        offset: usize,
    ) -> Result<Vec<u8>> {
        let read = {
            let mut transfers = self.transfers.lock().unwrap();
            if id.is_some() {
                transfers.claim(transfer)?
            } else {
                transfers
                    .reads
                    .get(&transfer)
                    .and_then(Clone::clone)
                    .ok_or(CANCELLED)?
            }
        };
        let mut slot = read.pending.lock().unwrap();
        let result = match id {
            Some(id) => self.start_pdf(&id, &read, &mut slot),
            None => Read::chunk(&mut slot, offset),
        };
        let done = result.is_err() || slot.is_none();
        let mut transfers = self.transfers.lock().unwrap();
        if !transfers.reads.contains_key(&transfer) {
            return Err(CANCELLED.into());
        }
        if done {
            transfers.remove(transfer);
        }
        result
    }

    #[cfg(test)]
    pub(super) fn pdf(self: &Arc<Self>, id: &str) -> Result<Vec<u8>> {
        let transfer = self.transfers.lock().unwrap().reserve()?;
        let frame = self.pdf_part(transfer, Some(id.to_owned()), 0)?;
        let size = u32::from_le_bytes(frame[1..5].try_into().unwrap()) as usize;
        let mut bytes = frame[69..].to_vec();
        while bytes.len() < size {
            bytes.extend(self.pdf_part(transfer, None, bytes.len())?);
        }
        Ok(bytes)
    }
}

impl Read {
    fn chunk(slot: &mut Option<Pending>, offset: usize) -> Result<Vec<u8>> {
        let mut pending = slot.take().ok_or(CANCELLED)?;
        let size = pending.reader.size();
        if offset >= size || !offset.is_multiple_of(PDF_CHUNK) {
            return Err(link::UNREADABLE.into());
        }
        let bit = 1u64 << (offset / PDF_CHUNK);
        if pending.seen & bit != 0 {
            return Err(link::UNREADABLE.into());
        }
        let bytes = pending
            .reader
            .read(offset..size.min(offset + PDF_CHUNK))
            .map_err(message)?;
        pending.seen |= bit;
        if (pending.seen.count_ones() as usize) < size.div_ceil(PDF_CHUNK) {
            *slot = Some(pending);
        }
        Ok(bytes)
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
        assert!(!active.cancel.cancelled());
        transfers.remove(next).unwrap().cancel.cancel();
        assert!(active.cancel.cancelled());
        assert!(transfers.remove(next).is_none());
    }
}
