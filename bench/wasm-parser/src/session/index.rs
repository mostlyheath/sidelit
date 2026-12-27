//! The mounted reader owns the source and immutable tree. Keep only an
//! active query and block-local matches between edits in this variant.
use super::{input, Kind, Session, BUFFERS, MAX_HITS};
use std::cell::RefCell;

#[derive(Debug, PartialEq)]
struct Index {
    revision: u32,
    blocks: usize,
    query: Vec<u16>,
    hits: Vec<[u32; 3]>,
}

impl Index {
    fn seed(&mut self, hit: [u32; 3]) -> bool {
        if self.revision != 0
            || hit[0] as usize >= self.blocks
            || hit[1] >= hit[2]
            || self.hits.len() >= MAX_HITS
            || self.hits.last().is_some_and(|prev| *prev >= hit)
        {
            return false;
        }
        self.hits.push(hit);
        true
    }

    fn splice(
        &mut self,
        revision: u32,
        first: usize,
        remove: usize,
        source: Vec<u16>,
    ) -> Option<Session> {
        if revision != self.revision
            || revision == u32::MAX
            || !(1..=16).contains(&remove)
            || first >= self.blocks
            || remove > self.blocks - first
            || source.len() > 8192
            || source.ends_with(&[10])
        {
            return None;
        }
        let mut fragment = Session::open(source)?;
        // A definition may resolve references in untouched blocks. Only
        // a whole document replacement has all the necessary context.
        if remove != self.blocks
            && fragment
                .blocks
                .iter()
                .any(|b| b.tree[0] == Kind::Definition as u32 || b.unresolved())
        {
            return None;
        }
        let added = fragment.blocks.len();
        let count = self.blocks - remove + added;
        if added > 16 || count > 32768 {
            return None;
        }
        fragment.find(&self.query)?;
        let after = first + remove;
        let lo = self.hits.partition_point(|h| (h[0] as usize) < first);
        let hi = self.hits.partition_point(|h| (h[0] as usize) < after);
        if self.hits.len() - (hi - lo) + fragment.hits.len() > MAX_HITS {
            return None;
        }

        // Commit only after the replacement and the complete result fit.
        if added != remove {
            for hit in &mut self.hits[hi..] {
                hit[0] = (hit[0] as usize - remove + added) as u32;
            }
        }
        self.hits.splice(
            lo..hi,
            fragment
                .hits
                .iter()
                .map(|h| [h[0] + first as u32, h[1], h[2]]),
        );
        self.blocks = count;
        self.revision += 1;
        Some(fragment)
    }
}

thread_local! {
    static INDEX: RefCell<Option<Index>> = const { RefCell::new(None) };
}

#[no_mangle]
pub extern "C" fn index_open(blocks: usize, bytes: usize) -> bool {
    INDEX.with_borrow_mut(|slot| {
        *slot = None;
        if !(1..=32768).contains(&blocks) || !(1..=128).contains(&bytes) {
            return false;
        }
        let Some(query) = input(bytes).filter(|s| s.iter().all(|c| (32..=126).contains(c))) else {
            return false;
        };
        *slot = Some(Index {
            revision: 0,
            blocks,
            query,
            hits: vec![],
        });
        true
    })
}

#[no_mangle]
pub extern "C" fn index_seed(block: u32, start: u32, end: u32) -> bool {
    INDEX.with_borrow_mut(|slot| slot.as_mut().is_some_and(|i| i.seed([block, start, end])))
}

#[no_mangle]
pub extern "C" fn index_edit(revision: u32, first: usize, remove: usize, bytes: usize) -> usize {
    if bytes > 3 * 8192 {
        return 0;
    }
    INDEX.with_borrow_mut(|slot| {
        let Some(part) = slot
            .as_mut()
            .and_then(|i| i.splice(revision, first, remove, input(bytes)?))
        else {
            return 0;
        };
        BUFFERS.with_borrow_mut(|b| {
            b.nodes.clear();
            part.write_blocks(0, part.blocks.len() - 1, 0, &mut b.nodes);
            b.nodes.len()
        })
    })
}

#[no_mangle]
pub extern "C" fn index_hits(revision: u32) -> usize {
    INDEX.with_borrow(|slot| {
        let Some(index) = slot.as_ref().filter(|i| i.revision == revision) else {
            return usize::MAX;
        };
        BUFFERS.with_borrow_mut(|b| {
            b.nodes.clear();
            b.nodes.extend_from_slice(index.hits.as_flattened());
            b.nodes.len()
        })
    })
}

#[no_mangle]
pub extern "C" fn index_close() {
    INDEX.with_borrow_mut(|slot| *slot = None);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn units(s: &str) -> Vec<u16> {
        s.encode_utf16().collect()
    }

    #[test]
    fn wire_results_require_the_current_revision_and_live_index() {
        fn write(s: &str) -> usize {
            BUFFERS.with_borrow_mut(|b| b.input = s.as_bytes().to_vec());
            s.len()
        }
        assert!(index_open(2, write("ab")));
        assert!(index_seed(1, 0, 2));
        assert_eq!(index_edit(0, 0, 1, write("😀 **AB**\n\nMore.")), 24);
        assert_eq!(index_hits(0), usize::MAX);
        assert_eq!(index_hits(1), 6);
        BUFFERS.with_borrow(|b| assert_eq!(b.nodes, [0, 3, 5, 2, 0, 2]));
        assert_eq!(index_edit(0, 1, 1, write("stale")), 0);
        assert_eq!(index_hits(1), 6);
        index_close();
        assert_eq!(index_hits(1), usize::MAX);
        assert_eq!(index_edit(1, 0, 1, write("closed")), 0);
    }

    #[test]
    fn repeated_region_edits_match_a_fresh_search() {
        let mut parts = vec!["Start.", "Middle.", "End."];
        let mut index = Index {
            revision: 0,
            blocks: parts.len(),
            query: units("ab"),
            hits: vec![],
        };
        for revision in 0..120 {
            let i = revision as usize;
            let first = (i * 7) % parts.len();
            let remove = if i % 2 == 1 && first + 1 < parts.len() {
                2
            } else {
                1
            };
            let region = [
                "ab 東京\n\n## Next AB",
                "No matches.",
                "😀 a**b**",
                "ab ab",
                "AB\n\n`ab`",
                "[ab](map.md)",
            ][i % 6];
            index
                .splice(revision, first, remove, units(region))
                .unwrap();
            parts.splice(first..first + remove, region.split("\n\n"));
            let mut fresh = Session::open(units(&parts.join("\n\n"))).unwrap();
            fresh.find(&index.query).unwrap();
            assert_eq!(index.blocks, fresh.blocks.len());
            assert_eq!(
                index.hits,
                fresh
                    .hits
                    .iter()
                    .map(|h| [h[0], h[1], h[2]])
                    .collect::<Vec<_>>()
            );
        }
    }

    #[test]
    fn shifts_seeded_hits_and_serializes_local_trees() {
        let mut i = Index {
            revision: 0,
            blocks: 3,
            query: units("ab"),
            hits: vec![],
        };
        assert!(i.seed([0, 1, 3]));
        assert!(i.seed([1, 0, 2]));
        assert!(i.seed([2, 4, 6]));
        assert!(!i.seed([1, 0, 2]));
        let s = "東京 😀 ab\n\n## AB";
        let fragment = i.splice(0, 1, 1, units(s)).unwrap();
        assert_eq!(i.hits, [[0, 1, 3], [1, 6, 8], [2, 0, 2], [3, 4, 6]]);
        let mut words = vec![];
        fragment.write_blocks(0, 1, 0, &mut words);
        let mut full = vec![];
        super::super::parse_into(s, &mut full).unwrap();
        assert_eq!(words, full);
        assert!(!i.seed([3, 8, 10]));
        i.splice(1, 1, 2, units("x")).unwrap();
        assert_eq!(i.hits, [[0, 1, 3], [2, 4, 6]]);
    }

    #[test]
    fn invalid_edits_do_not_advance_the_index() {
        let mut i = Index {
            revision: 2,
            blocks: 2,
            query: units("ab"),
            hits: vec![[1, 0, 2]],
        };
        for (rev, at, n, s) in [
            (0, 0, 1, "a"),
            (2, 1, 2, "a"),
            (2, 0, 0, "b"),
            (2, 0, 1, "[[x"),
            (2, 0, 1, "[ref]: /ab"),
            (2, 0, 1, "*ab**😀*"),
            (2, 0, 1, "a*ab***a*"),
            (2, 0, 1, &"ab".repeat(MAX_HITS)),
        ] {
            assert!(i.splice(rev, at, n, units(s)).is_none());
            assert_eq!(i.revision, 2);
            assert_eq!(i.blocks, 2);
            assert_eq!(i.hits, [[1, 0, 2]]);
        }
    }
}
