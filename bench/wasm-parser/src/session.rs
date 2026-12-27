//! Isolated experiment on generated, blank-line-separated technical manuals.
//! Offsets at the API boundary are UTF-16 units, as in the editor and DOM.
#[cfg(test)]
use super::parse_into;
use super::{parse_records, Kind, BUFFERS, MAX_WORDS};
use std::cell::RefCell;

mod index;

const LIMIT: usize = 4 * 1024 * 1024;
const MAX_HITS: usize = 1000;
// Escapes and entities occupy more than one source unit. The full-model
// wire format declines matches touching them. The reader maps them in JS.
const EXPANDED: u32 = 1 << 31;

#[derive(Debug, PartialEq)]
struct Block {
    // Whitespace before this block belongs to the source, never to Find.
    gap: usize,
    // Local preorder records can survive a displacement without rewriting
    // nested positions. The fourth word stays a next-sibling word index.
    tree: Vec<u32>,
    visible: Vec<u16>,
    positions: Vec<u32>,
}

impl Block {
    // A literal opening bracket can become a link against a definition
    // outside the fragment. Only a whole parse has that information.
    fn unresolved(&self) -> bool {
        self.tree
            .as_chunks::<4>()
            .0
            .iter()
            .any(|node| node[0] == Kind::Unresolved as u32)
    }

    fn end(&self) -> usize {
        self.tree[2] as usize
    }

    fn append(&mut self, source: &[u16], from: usize, to: usize) -> Option<()> {
        self.visible.extend(source.get(from..to)?);
        self.positions.extend(from as u32..to as u32);
        Some(())
    }

    fn read(&mut self, source: &[u16], at: usize) -> Option<()> {
        let kind = self.tree[at];
        let from = self.tree[at + 1] as usize;
        let to = self.tree[at + 2] as usize;
        let end = self.tree[at + 3] as usize;
        if kind == Kind::Text as u32
            || kind == Kind::Unresolved as u32
            || kind == Kind::SoftBreak as u32
            || kind == Kind::Html as u32
        {
            return self.append(source, from, to);
        }
        if kind == Kind::Escaped as u32 {
            let first = self.positions.len();
            self.append(source, from + 1, to)?;
            *self.positions.get_mut(first)? |= EXPANDED;
            return Some(());
        }
        if kind & 0xff == Kind::Entity as u32 {
            for record in self.tree[at..end].as_chunks::<4>().0 {
                let scalar = char::from_u32(record[0] >> 8)?;
                self.visible
                    .extend_from_slice(scalar.encode_utf16(&mut [0; 2]));
                self.positions
                    .resize(self.visible.len(), from as u32 | EXPANDED);
            }
            return Some(());
        }
        if kind == Kind::TableCode as u32 {
            for i in from + 1..to - 1 {
                if source[i] == 92 && source[i + 1] == 124 {
                    continue;
                }
                self.visible.push(source[i]);
                let escape = source[i] == 124 && source[i - 1] == 92;
                self.positions
                    .push(i as u32 | if escape { EXPANDED } else { 0 });
            }
            return Some(());
        }
        if kind == Kind::Rule as u32 || kind == Kind::Definition as u32 {
            return Some(());
        }
        if kind == Kind::InlineCode as u32 {
            if end != at + 4 {
                return self.read(source, at + 4);
            }
            return self.append(source, from + 1, to.checked_sub(1)?);
        }
        if kind == Kind::HardBreak as u32 {
            return self.append(source, to - 1, to);
        }
        let item = [Kind::Item, Kind::CheckedItem, Kind::UncheckedItem]
            .into_iter()
            .any(|k| k as u32 == kind);
        let separate = item
            || [Kind::List, Kind::Table, Kind::Row, Kind::Blockquote]
                .into_iter()
                .any(|k| k as u32 == kind);
        if !separate
            && ![
                Kind::Paragraph,
                Kind::Fenced,
                Kind::Indented,
                Kind::Deleted,
                Kind::Heading,
                Kind::Link,
                Kind::Image,
                Kind::ImageReference,
                Kind::Autolink,
                Kind::Email,
                Kind::Reference,
                Kind::Collapsed,
                Kind::Shortcut,
                Kind::Strong,
                Kind::Emphasis,
                Kind::Cell,
            ]
            .into_iter()
            .any(|k| k as u32 == kind)
        {
            return None;
        }
        let mut child = at + 4;
        let mut inline = false;
        while child < end {
            // Tight list items can omit a paragraph after a heading, too.
            let next_inline = item
                && ![
                    Kind::List,
                    Kind::Paragraph,
                    Kind::Blockquote,
                    Kind::Fenced,
                    Kind::Indented,
                    Kind::Heading,
                    Kind::Rule,
                    Kind::Table,
                ]
                .into_iter()
                .any(|k| self.tree[child] == k as u32);
            if separate && child > at + 4 && !(inline && next_inline) {
                self.visible.push(10);
                self.positions.push(u32::MAX);
            }
            inline = next_inline;
            self.read(source, child)?;
            child = self.tree[child + 3] as usize;
        }
        Some(())
    }
}

fn blocks(source: &[u16]) -> Option<Vec<Block>> {
    let text = String::from_utf16(source).ok()?;
    let mut tree = vec![];
    parse_records(&text, &mut tree, true)?;
    let mut result = vec![];
    let mut at = 0;
    let mut cursor = 0;
    while at < tree.len() {
        let start = tree[at + 1] as usize;
        let end = tree[at + 2] as usize;
        let gap = source.get(cursor..start)?;
        if !gap.iter().all(|u| matches!(u, 9 | 10 | 13 | 32)) {
            return None;
        }
        let next = tree[at + 3] as usize;
        let mut local = tree[at..next].to_vec();
        for record in local.as_chunks_mut::<4>().0 {
            record[1] = record[1].checked_sub(start as u32)?;
            record[2] = record[2].checked_sub(start as u32)?;
            record[3] -= at as u32;
        }
        let mut block = Block {
            gap: gap.len(),
            tree: local,
            visible: vec![],
            positions: vec![],
        };
        block.read(source.get(start..end)?, 0)?;
        result.push(block);
        cursor = end;
        at = next;
    }
    (!result.is_empty() && matches!(&source[cursor..], [] | [10] | [13, 10])).then_some(result)
}

// A bounded literal search for ASCII queries. The Kelvin sign and long s
// are the non-ASCII characters that fold to ASCII in Unicode simple folding.
fn fold(unit: u16) -> u16 {
    match unit {
        65..=90 => unit + 32,
        0x212a => 107,
        0x17f => 115,
        _ => unit,
    }
}

#[derive(Debug)]
struct Session {
    revision: u32,
    source: Vec<u16>,
    blocks: Vec<Block>,
    starts: Vec<usize>,
    words: usize,
    query: Vec<u16>,
    // block, visible start, visible end, local source start and end.
    hits: Vec<[u32; 5]>,
    patch: Option<Patch>,
}

#[derive(Debug)]
struct Patch {
    first: usize,
    removed: usize,
    added: usize,
    old_end: usize,
    line_delta: i32,
}

impl Session {
    fn open(source: Vec<u16>) -> Option<Self> {
        if source.len() > LIMIT {
            return None;
        }
        let blocks = blocks(&source)?;
        let words = blocks.iter().map(|b| b.tree.len()).sum();
        let mut doc = Self {
            revision: 0,
            source,
            blocks,
            starts: vec![],
            words,
            query: vec![],
            hits: vec![],
            patch: None,
        };
        doc.reindex(0);
        Some(doc)
    }
    fn reindex(&mut self, first: usize) {
        self.starts.truncate(first);
        let mut pos = if first == 0 {
            0
        } else {
            self.starts[first - 1] + self.blocks[first - 1].end()
        };
        for block in &self.blocks[first..] {
            pos += block.gap;
            self.starts.push(pos);
            pos += block.end();
        }
    }
    fn find(&mut self, query: &[u16]) -> Option<()> {
        if query.is_empty() || query.len() > 128 || query.iter().any(|u| !(32..=126).contains(u)) {
            return None;
        }
        self.query = query.iter().copied().map(fold).collect();
        self.hits.clear();
        self.scan(0, self.blocks.len());
        Some(())
    }
    fn scan(&mut self, first: usize, count: usize) {
        let n = self.query.len();
        if n == 0 {
            return;
        }
        for i in first..first + count {
            let block = &self.blocks[i];
            let mut j = 0;
            while j + n <= block.visible.len() {
                if block.visible[j..j + n]
                    .iter()
                    .copied()
                    .map(fold)
                    .eq(self.query.iter().copied())
                {
                    let start = block.positions[j];
                    let end = block.positions[j + n - 1] + 1;
                    self.hits
                        .push([i as u32, j as u32, (j + n) as u32, start, end]);
                    if self.hits.len() > MAX_HITS {
                        return;
                    }
                    j += n;
                } else {
                    j += 1;
                }
            }
        }
    }
    fn locate(&self, at: usize) -> Option<usize> {
        let i = self.starts.partition_point(|&v| v <= at).checked_sub(1)?;
        (at <= self.starts[i] + self.blocks[i].end()).then_some(i)
    }
    fn edit(&mut self, revision: u32, from: usize, to: usize, insert: &[u16]) -> Option<()> {
        if self.revision != revision
            || revision == u32::MAX
            || from > to
            || to > self.source.len()
            || self.source.len() - (to - from) + insert.len() > LIMIT
        {
            return None;
        }
        let first = self.locate(from)?;
        let last = self.locate(to)?;
        let start = self.starts[first];
        let end = self.starts[last] + self.blocks[last].end();
        if end - start > 8192
            || end - start - (to - from) + insert.len() > 8192
            || last - first >= 16
        {
            return None;
        }
        let mut region = self.source[start..from].to_vec();
        region.extend(insert);
        region.extend(&self.source[to..end]);
        if region.ends_with(&[10]) {
            return None;
        }
        // A document can have arbitrary gaps. Only splice when both
        // exterior boundaries are isolated and stay at column one.
        if (start != 0
            && !self.source[..start].ends_with(&[10, 10])
            && !self.source[..start].ends_with(&[13, 10, 13, 10]))
            || (!matches!(&self.source[end..], [] | [10] | [13, 10])
                && !self.source[end..].starts_with(&[10, 10])
                && !self.source[end..].starts_with(&[13, 10, 13, 10]))
        {
            return None;
        }
        let mut replacement = blocks(&region)?;
        if replacement.first()?.gap != 0
            || ((first != 0 || last + 1 != self.blocks.len())
                && replacement.iter().any(Block::unresolved))
        {
            return None;
        }
        replacement[0].gap = self.blocks[first].gap;
        // Adding, removing or changing a definition can alter arbitrary
        // blocks outside this patch, including previously literal labels.
        if self.blocks[first..=last]
            .iter()
            .chain(&replacement)
            .any(|b| b.tree[0] == Kind::Definition as u32)
        {
            return None;
        }
        let count = replacement.len();
        let words = self.words
            - self.blocks[first..=last]
                .iter()
                .map(|b| b.tree.len())
                .sum::<usize>()
            + replacement.iter().map(|b| b.tree.len()).sum::<usize>();
        if words > MAX_WORDS || count > 16 {
            return None;
        }
        // Lists and indented code may merge even across a blank line.
        let merges = |a: &Block, b: &Block| {
            let list = Kind::List as u32;
            let code = Kind::Indented as u32;
            (a.tree[0] == list && b.tree[0] == list)
                || ((a.tree[0] == list || a.tree[0] == code) && b.tree[0] == code)
        };
        if (first > 0 && merges(&self.blocks[first - 1], replacement.first()?))
            || (last + 1 < self.blocks.len() && merges(replacement.last()?, &self.blocks[last + 1]))
        {
            return None;
        }
        // Commit only after validating all offsets and the replacement.
        let lines = |s: &[u16]| s.iter().filter(|&&u| u == 10).count() as i32;
        self.patch = Some(Patch {
            first,
            removed: last + 1 - first,
            added: count,
            old_end: end,
            line_delta: lines(insert) - lines(&self.source[from..to]),
        });
        self.source.splice(from..to, insert.iter().copied());
        self.blocks.splice(first..=last, replacement);
        self.words = words;
        self.reindex(first);
        if self.hits.len() > MAX_HITS {
            self.hits.clear();
            self.scan(0, self.blocks.len());
        } else {
            self.hits.retain_mut(|hit| {
                let i = hit[0] as usize;
                if i > last {
                    hit[0] = (i - (last + 1 - first) + count) as u32;
                }
                i < first || i > last
            });
            self.scan(first, count);
            self.hits.sort_unstable();
        }
        self.revision += 1;
        Some(())
    }
    fn snapshot(&mut self, revision: u32, next: &[u16]) -> Option<()> {
        let start = self
            .source
            .iter()
            .zip(next)
            .take_while(|(a, b)| a == b)
            .count();
        // A newly inserted row may start with the same LF as the old
        // block separator. Include that LF in the diff on both sides.
        let mut start = start;
        while start > 0 && self.source[start - 1] == 10 {
            start -= 1;
        }
        let tail = self.source[start..]
            .iter()
            .rev()
            .zip(next[start..].iter().rev())
            .take_while(|(a, b)| a == b)
            .count();
        self.edit(
            revision,
            start,
            self.source.len() - tail,
            &next[start..next.len() - tail],
        )
    }

    // Export only the new subtree, with positions relative to the first
    // changed block. The reader can keep unchanged DOM and source slices.
    fn write_patch(&self, revision: u32, out: &mut Vec<u32>) -> Option<()> {
        let patch = self.patch.as_ref().filter(|_| self.revision == revision)?;
        let start = self.starts[patch.first];
        let last = patch.first + patch.added - 1;
        let end = self.starts[last] + self.blocks[last].end();
        out.extend([
            patch.first as u32,
            patch.removed as u32,
            start as u32,
            patch.old_end as u32,
            end as u32,
            patch.line_delta as u32,
        ]);
        self.write_blocks(patch.first, last, start, out);
        Some(())
    }

    fn write_blocks(&self, first: usize, last: usize, start: usize, out: &mut Vec<u32>) {
        let header = out.len();
        for i in first..=last {
            let delta = (self.starts[i] - start) as u32;
            let base = (out.len() - header) as u32;
            for &[kind, from, to, next] in self.blocks[i].tree.as_chunks::<4>().0 {
                out.extend([kind, from + delta, to + delta, next + base]);
            }
        }
    }
}

thread_local! {
    static DOC: RefCell<Option<Session>> = const { RefCell::new(None) };
}

fn input(bytes: usize) -> Option<Vec<u16>> {
    BUFFERS.with_borrow(|b| {
        Some(
            std::str::from_utf8(b.input.get(..bytes)?)
                .ok()?
                .encode_utf16()
                .collect(),
        )
    })
}

#[no_mangle]
pub extern "C" fn session_open(bytes: usize) -> bool {
    DOC.with_borrow_mut(|doc| {
        *doc = input(bytes).and_then(Session::open);
        doc.is_some()
    })
}

#[no_mangle]
pub extern "C" fn session_find(bytes: usize) -> bool {
    DOC.with_borrow_mut(|doc| doc.as_mut().and_then(|d| d.find(&input(bytes)?)).is_some())
}

#[no_mangle]
pub extern "C" fn session_edit(revision: u32, from: usize, to: usize, bytes: usize) -> bool {
    DOC.with_borrow_mut(|doc| {
        doc.as_mut()
            .and_then(|d| d.edit(revision, from, to, &input(bytes)?))
            .is_some()
    })
}

#[no_mangle]
pub extern "C" fn session_snapshot(revision: u32, bytes: usize) -> bool {
    DOC.with_borrow_mut(|doc| {
        doc.as_mut()
            .and_then(|d| d.snapshot(revision, &input(bytes)?))
            .is_some()
    })
}

#[no_mangle]
pub extern "C" fn session_patch(revision: u32) -> usize {
    DOC.with_borrow(|doc| {
        BUFFERS.with_borrow_mut(|b| {
            b.nodes.clear();
            if let Some(d) = doc {
                d.write_patch(revision, &mut b.nodes);
            }
            b.nodes.len()
        })
    })
}

#[no_mangle]
pub extern "C" fn session_hits() -> usize {
    DOC.with_borrow(|doc| {
        BUFFERS.with_borrow_mut(|b| {
            b.nodes.clear();
            if let Some(d) = doc {
                if d.hits.len() > MAX_HITS {
                    return usize::MAX;
                }
                for hit in &d.hits {
                    // This wire format only represents one contiguous source span.
                    if hit[3] & EXPANDED != 0
                        || hit[4] & EXPANDED != 0
                        || hit[4] - hit[3] != hit[2] - hit[1]
                    {
                        b.nodes.clear();
                        return usize::MAX;
                    }
                    let start = d.starts[hit[0] as usize] as u32;
                    b.nodes
                        .extend([hit[0], hit[1], hit[2], start + hit[3], start + hit[4]]);
                }
            }
            b.nodes.len()
        })
    })
}

#[no_mangle]
pub extern "C" fn session_inspect() -> usize {
    DOC.with_borrow(|doc| {
        BUFFERS.with_borrow_mut(|b| {
            b.nodes.clear();
            if let Some(d) = doc {
                for (i, block) in d.blocks.iter().enumerate() {
                    let start = d.starts[i] as u32;
                    // Inspection exposes mdast block kinds. Fenced and
                    // indented records differ only on the decoder wire.
                    let kind = block.tree[0];
                    let code = kind == Kind::Fenced as u32 || kind == Kind::Indented as u32;
                    b.nodes.extend([
                        if code { Kind::Code as u32 } else { kind },
                        start,
                        start + block.end() as u32,
                        block.visible.len() as u32,
                    ]);
                    b.nodes
                        .extend(block.visible.iter().map(|&unit| unit as u32));
                }
            }
            b.nodes.len()
        })
    })
}

#[no_mangle]
pub extern "C" fn session_source() -> *const u16 {
    DOC.with_borrow(|doc| doc.as_ref().map_or(std::ptr::null(), |d| d.source.as_ptr()))
}
#[no_mangle]
pub extern "C" fn session_units() -> usize {
    DOC.with_borrow(|doc| doc.as_ref().map_or(0, |d| d.source.len()))
}
#[no_mangle]
pub extern "C" fn session_close() {
    DOC.with_borrow_mut(|doc| *doc = None);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn units(s: &str) -> Vec<u16> {
        s.encode_utf16().collect()
    }

    fn check_rebuild(doc: &Session, text: &str) {
        let mut fresh = Session::open(units(text)).unwrap();
        fresh.find(&doc.query).unwrap();
        assert_eq!(doc.source, fresh.source);
        assert_eq!(doc.starts, fresh.starts);
        assert_eq!(doc.blocks, fresh.blocks);
        assert_eq!(doc.words, fresh.words);
        assert_eq!(doc.hits, fresh.hits);
    }

    #[test]
    fn formatted_regions_match_visible_text_and_rebase_utf16() {
        let source = "> 東京 ~~ab~~\n>\n> ab\n\n***\n\n- **ab** and ~~ab~~\n- ab";
        let mut doc = Session::open(units(source)).unwrap();
        assert_eq!(doc.blocks[0].visible, units("東京 ab\nab"));
        assert!(doc.blocks[1].visible.is_empty());
        assert_eq!(doc.blocks[2].visible, units("ab and ab\nab"));
        doc.find(&units("ab")).unwrap();
        assert_eq!(doc.hits.len(), 5);
        for h in &doc.hits {
            let start = doc.starts[h[0] as usize];
            assert_eq!(
                doc.source[start + h[3] as usize..start + h[4] as usize],
                units("ab")
            );
        }
    }

    #[test]
    fn html_is_searchable_literal_source_with_verified_boundaries() {
        let before = "Old\n\nLast ab";
        let mut doc = Session::open(units(before)).unwrap();
        doc.find(&units("ab")).unwrap();
        for fragment in [
            "<!-- ab",
            "<![CDATA[ab>",
            "<?ab",
            "<Script>ab</div>",
            "<pre>ab</PRE>\nTail",
            "- Use <b>\nab\n</b>",
        ] {
            assert!(doc.edit(0, 0, 3, &units(fragment)).is_none(), "{fragment}");
            check_rebuild(&doc, before);
        }
        let block = "<!-- 東京\r\nab -->\n\nUse <b>ab</b>";
        doc.edit(0, 0, 3, &units(block)).unwrap();
        assert_eq!(doc.blocks[0].visible, units("<!-- 東京\r\nab -->"));
        assert_eq!(doc.blocks[1].visible, units("Use <b>ab</b>"));
        assert_eq!(doc.hits.len(), 3);
        check_rebuild(&doc, &before.replace("Old", block));
    }

    #[test]
    fn ragged_tables_index_only_source_cells_and_preserve_utf16_positions() {
        let source = "A | B\r\n--|--\r\nab\r\n| 東京 | ab | ab |";
        let mut doc = Session::open(units(source)).unwrap();
        assert_eq!(doc.blocks[0].visible, units("A\nB\nab\n東京\nab\nab"));
        doc.find(&units("ab")).unwrap();
        assert_eq!(doc.hits.len(), 3);
        for hit in &doc.hits {
            assert_eq!(doc.source[hit[3] as usize..hit[4] as usize], units("ab"));
        }
        for row in ["a | b | **ab**", "a | b | &amp;", "    a | b", "<a>"] {
            assert!(Session::open(units(&format!("a|b\n--|--\n{row}"))).is_none());
        }
    }

    #[test]
    fn decoded_entities_preserve_scalars_and_unresolved_labels_require_context() {
        let text = "a&#98; &ngE; &#x1f600; &copy; ab";
        let mut doc = Session::open(units(text)).unwrap();
        doc.find(&units("ab")).unwrap();
        assert_eq!(doc.blocks[0].visible, units("ab ≧\u{0338} 😀 © ab"));
        assert_eq!(doc.hits.len(), 2);
        assert_ne!(doc.hits[0][4] & EXPANDED, 0);
        let before = "Plain ab\n\n[title]: /ab";
        let mut doc = Session::open(units(before)).unwrap();
        doc.find(&units("ab")).unwrap();
        assert!(doc.edit(0, 0, 8, &units("[title]")).is_none());
        check_rebuild(&doc, before);
    }

    #[test]
    fn table_code_and_escaped_text_skip_only_verified_syntax() {
        let source = "| A | B |\n| - | - |\n| `😀\\|ab` | \\|ab &amp; ~~ab~~ |";
        let mut doc = Session::open(units(source)).unwrap();
        assert_eq!(doc.blocks[0].visible, units("A\nB\n😀|ab\n|ab & ab"));
        doc.find(&units("ab")).unwrap();
        assert_eq!(doc.hits.len(), 3);
        for h in &doc.hits {
            assert_eq!(doc.source[h[3] as usize..h[4] as usize], units("ab"));
        }
        doc.find(&units("|")).unwrap();
        DOC.with_borrow_mut(|slot| *slot = Some(doc));
        assert_eq!(session_hits(), usize::MAX);
        session_close();
    }

    #[test]
    fn nested_code_and_whitespace_rebase_across_crlf_edits() {
        let original = "# Notes\r\n\r\nBefore\r\n\r\nTail ab";
        let body = "> ~~~~rust title=ab\r\n> 😀 ab\r\n>   ab  \r\n> ~~~~\r\n\r\n\r\nab  \r\n   ab";
        let mut doc = Session::open(units(original)).unwrap();
        doc.find(&units("ab")).unwrap();
        let start = doc.starts[1];
        doc.edit(0, start, start + 6, &units(body)).unwrap();
        check_rebuild(&doc, &original.replace("Before", body));
        assert_eq!(doc.blocks[1].visible, units("😀 ab\r\n  ab  "));
        assert_eq!(doc.blocks[2].visible, units("ab\nab"));
        assert_eq!(doc.hits.len(), 5);
        for hit in &doc.hits {
            let base = doc.starts[hit[0] as usize];
            assert_eq!(
                doc.source[base + hit[3] as usize..base + hit[4] as usize],
                units("ab")
            );
        }
        doc.edit(1, start, start + units(body).len(), &units("Before"))
            .unwrap();
        check_rebuild(&doc, original);
    }

    #[test]
    fn uncertain_boundaries_and_unclosed_fences_leave_the_session_untouched() {
        let original = "- ab\n\nBefore\n\n# Tail\nab";
        let mut doc = Session::open(units(original)).unwrap();
        doc.find(&units("ab")).unwrap();
        let start = doc.starts[1];
        for body in [
            "    code",
            "\tcode",
            "~~~\nab",
            "~~~~\nab\n~~~",
            "~~~\nab\n    ~~~",
            "ab\rcd",
        ] {
            assert!(
                doc.edit(0, start, start + 6, &units(body)).is_none(),
                "{body}"
            );
        }
        assert!(doc
            .edit(0, doc.starts[3], doc.source.len(), &units("new"))
            .is_none());
        assert_eq!(doc.revision, 0);
        check_rebuild(&doc, original);
    }

    #[test]
    fn task_toggles_preserve_nested_text_and_search_ranges() {
        let source = "- [ ] **東京 ab**\n  - [X] [ab](/ab \"ab\")\n- [x] <ab@ab.org>";
        let mut doc = Session::open(units(source)).unwrap();
        assert_eq!(doc.blocks[0].visible, units("東京 ab\nab\nab@ab.org"));
        doc.find(&units("ab")).unwrap();
        assert_eq!(doc.hits.len(), 4);
        doc.edit(0, 3, 4, &units("x")).unwrap();
        check_rebuild(&doc, &source.replace("[ ]", "[x]"));
        for hit in &doc.hits {
            assert_eq!(doc.source[hit[3] as usize..hit[4] as usize], units("ab"));
        }
        doc.edit(1, 3, 4, &units(" ")).unwrap();
        check_rebuild(&doc, source);
    }

    #[test]
    fn remote_labels_are_visible_but_definitions_must_be_reparsed_globally() {
        let source = "[ab][id] [Id][] [ID]\n\n[id]: /ab \"ab\"\n\nTail";
        let mut doc = Session::open(units(source)).unwrap();
        assert_eq!(doc.blocks[0].visible, units("ab Id ID"));
        assert!(doc.blocks[1].visible.is_empty());
        doc.find(&units("ab")).unwrap();
        assert_eq!(doc.hits, [[0, 0, 2, 1, 3]]);
        assert!(doc
            .edit(0, doc.starts[1], doc.starts[2] - 2, &units("ab"))
            .is_none());
        assert!(doc.edit(0, 1, 3, &units("new")).is_none());
        check_rebuild(&doc, source);
        doc.edit(0, doc.starts[2], doc.source.len(), &units("ab"))
            .unwrap();
        check_rebuild(&doc, &source.replace("Tail", "ab"));
    }

    #[test]
    fn local_offsets_use_utf16_and_ignore_link_targets() {
        let mut doc =
            Session::open(units("東京 😀 **ab** and [AB](https://example.com/ab)")).unwrap();
        doc.find(&units("aB")).unwrap();
        assert_eq!(doc.hits, [[0, 6, 8, 8, 10], [0, 13, 15, 18, 20]]);
        doc.edit(0, 3, 5, &units("日本語")).unwrap();
        check_rebuild(&doc, "東京 日本語 **ab** and [AB](https://example.com/ab)");
    }

    #[test]
    fn inline_children_and_block_separators() {
        let mut doc = Session::open(units(
            "- Check `station-0`.\n- Confirm status.\n\n```js\nab\n```",
        ))
        .unwrap();
        assert_eq!(
            doc.blocks[0].visible,
            units("Check station-0.\nConfirm status.")
        );
        assert_eq!(doc.blocks[1].visible, units("ab"));
        doc.find(&units("ab")).unwrap();
        assert_eq!(doc.hits, [[1, 0, 2, 6, 8]]);
    }

    #[test]
    fn table_snapshot_keeps_the_row_separator_in_the_change() {
        let start = "| Station | Result |\n| --- | --- |\n| 640 | `ready` |";
        let before = format!("{start}\n\nTail ab.");
        let after = format!("{start}\n| Extra | ab |\n\nTail ab.");
        let mut doc = Session::open(units(&before)).unwrap();
        assert_eq!(doc.blocks[0].visible, units("Station\nResult\n640\nready"));
        doc.find(&units("ab")).unwrap();
        doc.snapshot(0, &units(&after)).unwrap();
        check_rebuild(&doc, &after);
        doc.snapshot(1, &units(&before)).unwrap();
        check_rebuild(&doc, &before);
    }

    #[test]
    fn structural_edits_rebase_hits_in_both_directions() {
        let before = "# Header\n\nA\n\nTail ab.";
        let mut doc = Session::open(units(before)).unwrap();
        doc.find(&units("ab")).unwrap();
        let insert = units("ab\n\n## New ab");
        doc.edit(0, 10, 11, &insert).unwrap();
        check_rebuild(&doc, "# Header\n\nab\n\n## New ab\n\nTail ab.");
        let mut patch = vec![];
        assert!(doc.write_patch(0, &mut patch).is_none());
        doc.write_patch(1, &mut patch).unwrap();
        assert_eq!(&patch[..6], &[1, 1, 10, 11, 23, 2]);
        let mut expected = vec![];
        parse_into("ab\n\n## New ab", &mut expected).unwrap();
        assert_eq!(patch[6..], expected);
        doc.edit(1, 10, 10 + insert.len(), &units("A")).unwrap();
        patch.clear();
        doc.write_patch(2, &mut patch).unwrap();
        assert_eq!(&patch[..6], &[1, 2, 10, 23, 11, (-2i32) as u32]);
        check_rebuild(&doc, before);
    }

    #[test]
    fn rejected_edits_leave_the_revision_and_index_unchanged() {
        let before = "😀 ab\n\n- item";
        let mut doc = Session::open(units(before)).unwrap();
        doc.find(&units("ab")).unwrap();
        for (rev, from, to, insert) in [
            (1, 0, 0, "stale"),
            (0, 1, 1, "split"),
            (0, 5, 4, "backwards"),
            (0, 0, 99, "past end"),
            (0, 0, 5, "<script>"),
            (0, 0, 5, "- merged"),
            (0, 0, 0, &"x".repeat(8193)),
        ] {
            assert!(doc.edit(rev, from, to, &units(insert)).is_none());
            assert_eq!(doc.revision, 0);
            check_rebuild(&doc, before);
        }
    }

    #[test]
    fn image_hits_use_only_visible_alt_text() {
        let source = "![東京 *ab* ![ab](ab) [ab](ab)](ab \"ab\") ![](ab) ![ab][map] ![Map][] ![Map]\n\n[map]: /ab";
        let mut doc = Session::open(units(source)).unwrap();
        assert_eq!(doc.blocks[0].visible, units("東京 ab ab ab  ab Map Map"));
        doc.find(&units("ab")).unwrap();
        assert_eq!(doc.hits.len(), 4);
        for hit in &doc.hits {
            assert_eq!(doc.source[hit[3] as usize..hit[4] as usize], units("ab"));
        }
        let end = doc.blocks[0].end();
        doc.edit(0, 0, end, &units("![a  \nb](ab)")).unwrap();
        assert_eq!(doc.blocks[0].visible, units("ab"));
        check_rebuild(&doc, "![a  \nb](ab)\n\n[map]: /ab");
    }

    #[test]
    fn unsupported_hit_shapes_decline_instead_of_returning_a_partial_range() {
        for source in ["a**b**".to_owned(), "ab".repeat(MAX_HITS + 1)] {
            let mut doc = Session::open(units(&source)).unwrap();
            doc.find(&units("ab")).unwrap();
            DOC.with_borrow_mut(|slot| *slot = Some(doc));
            assert_eq!(session_hits(), usize::MAX);
            session_close();
            assert_eq!(session_units(), 0);
        }
    }
}
