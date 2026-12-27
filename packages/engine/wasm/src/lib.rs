//! Scorro worker parser. Unsupported Markdown declines the current region.
use pulldown_cmark::{CodeBlockKind, Event, LinkType, Options, Parser, Tag, TagEnd};
use std::cell::RefCell;

#[cfg(feature = "session")]
mod session;

const MAX_BYTES: usize = 3 * 4 * 1024 * 1024;
const MAX_WORDS: usize = 4 * 100_000;

// Preorder records: kind, UTF-16 start, exclusive end, index of next sibling
// (in words). Use the original input for values. No strings cross back.
#[repr(u32)]
enum Kind {
    Paragraph = 1,
    Heading,
    Text,
    InlineCode,
    Code,
    Link,
    Strong,
    Emphasis,
    List,
    Item,
    Table,
    Row,
    Cell,
    Blockquote,
    Rule,
    SoftBreak,
    Deleted,
    Image,
    Display,
    Html,
    TableCode,
    RaggedRow,
    Escaped,
    Entity,
    CheckedItem,
    UncheckedItem,
    Autolink,
    Email,
    Definition,
    Reference,
    Collapsed,
    Shortcut,
    Fenced,
    Indented,
    HardBreak,
    ImageReference,
    Unresolved,
}

// Most bytes are ASCII. Store only changes to the byte-to-UTF-16 delta.
fn offsets(text: &str) -> impl Fn(usize) -> u32 {
    let mut changes = Vec::new();
    let mut delta = 0;
    for (index, c) in text.char_indices() {
        if !c.is_ascii() {
            delta += c.len_utf8() - c.len_utf16();
            changes.push((index, delta));
        }
    }
    move |i| {
        let n = changes.partition_point(|&(index, _)| index < i);
        (i - if n == 0 { 0 } else { changes[n - 1].1 }) as u32
    }
}

// A literal event may start *after* an escape. Inspect its neighbors in
// the source and check possible GFM constructs in one pass over the bytes.
fn plain_text(
    source: &[u8],
    start: usize,
    raw: &[u8],
    literal_emphasis: bool,
    session: bool,
) -> bool {
    if start > 0 && source[start - 1] == b'\\' {
        return false;
    }
    for (i, byte) in raw.iter().enumerate() {
        let at = start + i;
        match byte {
            b'*' | b'_' if literal_emphasis => continue,
            b'[' if session && source.get(at + 1) != Some(&b'^') => continue,
            b']' | b'>' | b'`' if session => continue,
            // A literal strike run can change whether a neighboring
            // emphasis marker opens or closes under GFM.
            b'~' if session
                && !matches!(source.get(at + 1), Some(b'*' | b'_'))
                && !(at > 0 && matches!(source[at - 1], b'*' | b'_'))
                && (source.get(at + 1) == Some(&b'~') || (at > 0 && source[at - 1] == b'~')) =>
            {
                continue
            }
            b'\\' if session && !source.get(at + 1).is_some_and(u8::is_ascii_punctuation) => {
                continue
            }
            b'<' if session && !source.get(at + 1).is_some_and(|c| matches!(c, b'!' | b'?')) => {
                continue
            }
            b'$' | b'[' | b']' | b'>' | b'~' | b'\\' | b'*' | b'`' => return false,
            b':' if raw[i..].starts_with(b"://") => return false,
            b'w' | b'W'
                if raw
                    .get(i..i + 4)
                    .is_some_and(|s| s.eq_ignore_ascii_case(b"www.")) =>
            {
                return false
            }
            b'@' if at > 0 && !source[at - 1].is_ascii_whitespace() => return false,
            b'<' if !source.get(at + 1).is_some_and(u8::is_ascii_digit) => return false,
            b'_' if at == 0
                || !(source[at - 1].is_ascii_alphanumeric() || source[at - 1] == b'.')
                || !source.get(at + 1).is_some_and(u8::is_ascii_alphanumeric) =>
            {
                return false
            }
            _ => {}
        }
    }
    true
}

// Runs that can both open and close can group differently under the
// two parsers' multiple-of-three rules. For mixed widths, require all
// such markers to be consumed. Long interior runs can differ even then.
fn allow_literal_emphasis(bytes: &[u8]) -> Option<bool> {
    let mut widths = [0, 0];
    let mut mixed = [false; 2];
    let mut interior = [0, 0];
    let mut i = 0;
    while i < bytes.len() {
        let marker = bytes[i];
        if !matches!(marker, b'*' | b'_' | b'~') {
            i += 1;
            continue;
        }
        let start = i;
        while bytes.get(i) == Some(&marker) {
            i += 1;
        }
        // JS classifies individual UTF-16 units beside non-BMP symbols.
        if bytes.get(i).is_some_and(|&c| c >= 0xf0) || (start >= 4 && bytes[start - 4] >= 0xf0) {
            return None;
        }
        if marker != b'~' {
            let n = usize::from(marker == b'_');
            let width = i - start;
            mixed[n] |= widths[n] != 0 && widths[n] != width;
            widths[n] = width;
            if start > 0
                && i < bytes.len()
                && !bytes[start - 1].is_ascii_whitespace()
                && !bytes[i].is_ascii_whitespace()
            {
                interior[n] = interior[n].max(width);
            }
            if mixed[n] && interior[n] >= 3 {
                return None;
            }
        }
    }
    Some(!(0..2).any(|n| mixed[n] && interior[n] > 0))
}

fn parse_into(text: &str, out: &mut Vec<u32>) -> Option<()> {
    parse_records(text, out, false)
}

// Pulldown starts an indented block at the first payload byte. mdast
// includes the four indentation columns after the container prefix.
fn indent_start(text: &str, start: usize) -> Option<usize> {
    let before = &text[..start];
    if before.ends_with("    ") {
        return Some(start - 4);
    }
    let line = before.rsplit('\n').next()?;
    (line.len() <= 4 && line.ends_with('\t') && line[..line.len() - 1].trim_matches(' ').is_empty())
        .then_some(start - line.len())
}

// A fence that continues outside the replacement would change later
// blocks. Check the closing line and reject any payload overlapping it.
fn fence_body_end(raw: &str) -> Option<usize> {
    let marker = raw.chars().next()?;
    let width = raw.len() - raw.trim_start_matches(marker).len();
    let (body, last) = raw.rsplit_once('\n')?;
    let close = last
        .trim_start_matches([' ', '\t', '>'])
        .trim_end_matches([' ', '\t']);
    (width >= 3 && close.len() >= width && close.trim_matches(marker).is_empty())
        .then_some(body.len())
}

// Most HTML blocks stop at a blank line. The other forms can consume
// later blocks even across a gap, so require a terminator in this region.
fn bounded_html(raw: &str) -> bool {
    let s = raw.trim_start_matches(' ');
    for (open, close) in [
        ("<!--", "-->"),
        ("<?", "?>"),
        ("<![CDATA[", "]]>"),
        ("<!", ">"),
    ] {
        if let Some(body) = s.strip_prefix(open) {
            return body
                .split_once(close)
                .is_some_and(|(_, rest)| !rest.contains('\n'));
        }
    }
    for (open, close) in [
        ("<pre", "</pre>"),
        ("<script", "</script>"),
        ("<style", "</style>"),
        ("<textarea", "</textarea>"),
    ] {
        if s.get(..open.len())
            .is_some_and(|p| p.eq_ignore_ascii_case(open))
        {
            // Pulldown can miss a mixed-case closer. A later paragraph
            // must never be swallowed as part of the raw text.
            let lower = s.to_ascii_lowercase();
            return lower.split_once(close).is_some_and(|(body, rest)| {
                !rest.contains('\n')
                    && !["</pre>", "</script>", "</style>", "</textarea>"]
                        .iter()
                        .any(|tag| body.contains(tag))
            });
        }
    }
    s.starts_with('<')
}

// Pulldown drops body cells beyond the header width. Restore only plain
// trailing cells for which the literal source also gives the visible text.
fn extra_cells(
    mut rest: &str,
    mut start: usize,
    out: &mut Vec<u32>,
    utf16: &impl Fn(usize) -> u32,
) -> Option<()> {
    while !rest.is_empty() {
        let after = rest.strip_prefix('|')?;
        let (raw, tail) = after.split_once('|').unwrap_or((after, ""));
        let final_cell = tail.trim_matches([' ', '\t']).is_empty();
        let width = if final_cell {
            rest.len()
        } else {
            1 + raw.len()
        };
        let trimmed = raw.trim_start_matches([' ', '\t']);
        let value = trimmed.trim_end_matches([' ', '\t']);
        let from = start + 1 + raw.len() - trimmed.len();
        let next = out.len() + if value.is_empty() { 4 } else { 8 };
        if next > MAX_WORDS || !value.chars().all(|c| c.is_alphanumeric() || c == ' ') {
            return None;
        }
        out.extend([
            Kind::Cell as u32,
            utf16(start),
            utf16(start + width),
            next as u32,
        ]);
        if !value.is_empty() {
            out.extend([
                Kind::Text as u32,
                utf16(from),
                utf16(from + value.len()),
                next as u32,
            ]);
        }
        start += width;
        rest = &rest[width..];
    }
    Some(())
}

fn possible_table(raw: &str) -> bool {
    if !raw.contains('\n') || !raw.contains(['|', ':']) {
        return false;
    }
    let mut prev = "";
    for line in raw.lines() {
        let line = line
            .trim_start_matches(['>', ' ', '\t'])
            .trim_end_matches([' ', '\t']);
        if !prev.is_empty()
            && line.contains('-')
            && line.contains(['|', ':'])
            && line.trim_matches([' ', '\t', '|', ':', '-']).is_empty()
        {
            let columns = |s: &str| {
                let left = s.strip_prefix('|').unwrap_or(s);
                left.strip_suffix('|').unwrap_or(left).split('|').count()
            };
            if prev.contains('\\') || columns(prev) == columns(line) {
                return true;
            }
        }
        prev = line;
    }
    false
}

fn parse_records(text: &str, out: &mut Vec<u32>, session: bool) -> Option<()> {
    if session && text.len() <= MAX_BYTES && text.contains('\r') {
        // Pulldown normalizes CRLF inside code events. Parse a single
        // newline convention and translate all ranges back to the input.
        let mut breaks = Vec::new();
        for (i, unit) in text.encode_utf16().enumerate() {
            if unit == 13 {
                breaks.push((i - breaks.len()) as u32);
            }
        }
        let lf = text.replace("\r\n", "\n");
        if lf.contains('\r') {
            return None;
        }
        let first = out.len();
        parse_records(&lf, out, true)?;
        for record in out[first..].as_chunks_mut::<4>().0 {
            for pos in &mut record[1..=2] {
                *pos += breaks.partition_point(|n| n < pos) as u32;
            }
        }
        return Some(());
    }
    if text.len() > MAX_BYTES
        || (!session && (text.lines().any(|line| line.ends_with(' ')) || text.contains('\t')))
        || (session
            && text.split_once('\n').is_some_and(|(first, _)| {
                matches!(first.trim_end_matches([' ', '\t']), "---" | "+++")
            }))
        || text.contains(['\0', '\r'])
        || text.starts_with('\u{feff}')
    {
        return None;
    }
    let mut options = Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_MATH;
    if session {
        options |= Options::ENABLE_TASKLISTS;
    }
    let mut literal_emphasis = false;
    let mut possible_destination = false;
    let parser = Parser::new_ext(text, options);
    // Pulldown resolves references but omits their definitions from the
    // event stream. Restore top-level definitions, including adjacent
    // ones and those with a destination or title on the following line.
    let mut definitions = Vec::new();
    for (_, def) in parser.reference_definitions().iter() {
        let mut span = def.span.clone();
        let raw = text.get(span.clone())?;
        let indent = text[..span.start].rsplit('\n').next()?;
        if !session
            || raw.starts_with("[^")
            || indent.len() > 3
            || !indent.trim_matches(' ').is_empty()
        {
            return None;
        }
        let rest = text[span.end..].trim_start_matches([' ', '\t']);
        if !rest.is_empty() && !rest.starts_with('\n') {
            return None;
        }
        span.end = text.len() - rest.len();
        definitions.push(span);
    }
    definitions.sort_unstable_by_key(|s| s.start);
    let mut definitions = definitions.into_iter().peekable();
    let utf16 = offsets(text);
    let mut stack = Vec::new();
    let mut fence = false;
    let mut code_end = None;
    let mut html_block = false;
    let mut cell = false;
    let mut columns = 0;
    let mut row = 0..0;
    let mut table_indent = "";
    let mut skip_row = false;
    let mut events = parser.into_offset_iter().peekable();
    loop {
        let next = events.next();
        if stack.is_empty() {
            let boundary = next.as_ref().map_or(text.len(), |(_, range)| range.start);
            while let Some(span) = definitions.next_if(|s| s.end <= boundary) {
                if out.len() >= MAX_WORDS {
                    return None;
                }
                // mdast can start a setext heading at the preceding
                // definition, giving two blocks overlapping positions.
                if matches!(next, Some((Event::Start(Tag::Heading { .. }), _)))
                    && !text[boundary..].starts_with('#')
                    && text[span.end..boundary].matches('\n').nth(1).is_none()
                {
                    return None;
                }
                out.extend([
                    Kind::Definition as u32,
                    utf16(span.start),
                    utf16(span.end),
                    (out.len() + 4) as u32,
                ]);
            }
            // Never move a list or quote's definition to the root.
            if let Some((_, range)) = &next {
                if definitions.peek().is_some_and(|s| s.start < range.end) {
                    return None;
                }
            }
        }
        let Some((event, range)) = next else { break };
        if skip_row {
            if matches!(event, Event::End(TagEnd::TableRow)) {
                skip_row = false;
            }
            continue;
        }
        let mut start = range.start;
        let raw = text.get(range)?;
        if session && stack.is_empty() && matches!(event, Event::Start(_)) {
            literal_emphasis = allow_literal_emphasis(raw.as_bytes())?;
            possible_destination = raw.contains("](");
        }
        let mut end = start + raw.trim_end_matches('\n').len();
        let mut container = false;
        let kind = match event {
            Event::End(tag) => {
                let i: usize = stack.pop()?;
                if session && tag == TagEnd::TableRow && !row.is_empty() {
                    extra_cells(text.get(row.clone())?, row.start, out, &utf16)?;
                }
                if tag == TagEnd::Table {
                    // A lone pipe or other continuation can extend a GFM
                    // table even if pulldown ended it at the previous row.
                    let rest = &text[end..];
                    let interrupted = session
                        && (rest.starts_with("\n>\n")
                            || (stack.is_empty()
                                && matches!(
                                    events.peek(),
                                    Some((Event::Start(Tag::List(_) | Tag::BlockQuote(None)), _))
                                )));
                    if !matches!(rest, "" | "\n") && !rest.starts_with("\n\n") && !interrupted {
                        return None;
                    }
                }
                out[i + 3] = out.len() as u32;
                // The list event can extend into the indentation before
                // the next block. Its final item owns the actual end.
                if session && tag == TagEnd::Item {
                    out[*stack.last()? + 2] = out[i + 2];
                }
                fence = false;
                code_end = None;
                html_block = false;
                if out[i] == Kind::Cell as u32 {
                    cell = false;
                }
                continue;
            }
            Event::Start(tag) => {
                container = true;
                match tag {
                    // Keep HTML as a single literal, never as elements. Nested
                    // blocks can omit container prefixes inside the payload.
                    Tag::HtmlBlock if session && stack.is_empty() => {
                        let line = text[..start].rfind('\n').map_or(0, |i| i + 1);
                        if !text[line..start].trim_matches(' ').is_empty()
                            || !bounded_html(&text[line..end])
                        {
                            return None;
                        }
                        start = line;
                        html_block = true;
                        Kind::Html
                    }
                    // The standalone trial accepts only a single-line comment.
                    Tag::HtmlBlock
                        if stack.is_empty()
                            && (start == 0 || text.as_bytes()[start - 1] == b'\n')
                            && text[start..end]
                                .strip_prefix("<!-- ")
                                .and_then(|s| s.strip_suffix(" -->"))
                                .is_some_and(|s| !s.contains(['<', '>', '\n'])) =>
                    {
                        html_block = true;
                        Kind::Html
                    }
                    // GFM can interrupt a paragraph with a table even when
                    // pulldown kept its header and delimiter as prose.
                    Tag::Paragraph | Tag::Heading { .. } if session && possible_table(raw) => {
                        return None
                    }
                    Tag::Paragraph => Kind::Paragraph,
                    Tag::Heading { .. } if session || raw.starts_with('#') => Kind::Heading,
                    Tag::List(_) => {
                        if session {
                            start += raw.len() - raw.trim_start_matches(' ').len();
                            // A lone dash after another block can also be
                            // a setext underline or literal continuation.
                            if (start != 0 && raw.trim() == "-")
                                || (!stack.is_empty() && raw.lines().next()?.trim() == "-")
                            {
                                return None;
                            }
                        }
                        Kind::List
                    }
                    // A final quote marker can belong to the container
                    // rather than the last item in the list.
                    Tag::Item
                        if !text[start..end].ends_with('>')
                            || (session
                                && !text[start..end]
                                    .rsplit('\n')
                                    .next()?
                                    .trim_matches([' ', '>'])
                                    .is_empty()) =>
                    {
                        if session {
                            start += raw.len() - raw.trim_start_matches(' ').len();
                            // A whitespace-only separator is outside the item.
                            while let Some((body, tail)) = text[start..end].rsplit_once('\n') {
                                if !tail.trim_matches([' ', '\t']).is_empty() {
                                    break;
                                }
                                end = start + body.len();
                            }
                        }
                        Kind::Item
                    }
                    Tag::BlockQuote(None) if session && raw.contains("\t>") => return None,
                    Tag::BlockQuote(None) => Kind::Blockquote,
                    Tag::Strikethrough => Kind::Deleted,
                    Tag::CodeBlock(CodeBlockKind::Fenced(_)) if session => {
                        code_end = Some(start + fence_body_end(&text[start..end])?);
                        Kind::Fenced
                    }
                    Tag::CodeBlock(CodeBlockKind::Indented) if session => {
                        code_end = Some(end);
                        start = indent_start(text, start)?;
                        Kind::Indented
                    }
                    Tag::CodeBlock(CodeBlockKind::Fenced(_)) if raw.starts_with("```") => {
                        fence = true;
                        Kind::Code
                    }
                    Tag::Link {
                        link_type: LinkType::Inline,
                        title,
                        ..
                    } if session || title.is_empty() => Kind::Link,
                    Tag::Link { link_type, .. } if session => match link_type {
                        LinkType::Autolink => Kind::Autolink,
                        LinkType::Email => Kind::Email,
                        LinkType::Reference => Kind::Reference,
                        LinkType::Collapsed => {
                            // Pulldown's span excludes the empty second label.
                            text.get(end..)?.strip_prefix("[]")?;
                            end += 2;
                            Kind::Collapsed
                        }
                        LinkType::Shortcut => Kind::Shortcut,
                        _ => return None,
                    },
                    Tag::Image {
                        link_type: LinkType::Inline,
                        title,
                        ..
                    } if session || title.is_empty() => Kind::Image,
                    Tag::Image { link_type, .. } if session => {
                        match link_type {
                            LinkType::Reference | LinkType::Shortcut => {}
                            LinkType::Collapsed => {
                                text.get(end..)?.strip_prefix("[]")?;
                                end += 2;
                            }
                            _ => return None,
                        }
                        Kind::ImageReference
                    }
                    Tag::Strong => Kind::Strong,
                    Tag::Emphasis => Kind::Emphasis,
                    Tag::Table(cols) => {
                        // Parsers disagree about pipes after a run of
                        // escapes, including inside link destinations.
                        if raw.contains(r"\\|") {
                            return None;
                        }
                        table_indent = text[..start].rsplit('\n').next()?;
                        columns = cols.len();
                        Kind::Table
                    }
                    Tag::TableHead | Tag::TableRow if session => {
                        let indent = text[..start].rsplit('\n').next()?;
                        if raw.starts_with('<')
                            || indent.contains('\t')
                            || (indent.ends_with("    ") && indent != table_indent)
                        {
                            return None;
                        }
                        row = start..end;
                        Kind::Row
                    }
                    // Pulldown pads or truncates to the header width. GFM
                    // source positions require the cells actually present.
                    Tag::TableRow
                        if stack.len() == 1
                            && raw.starts_with('|')
                            && text[start..end].ends_with('|')
                            && !raw.contains(['\\', '[', ']', '$', '<'])
                            && raw.matches('|').count() != columns + 1 =>
                    {
                        skip_row = true;
                        container = false;
                        Kind::RaggedRow
                    }
                    Tag::TableHead | Tag::TableRow
                        if raw.starts_with('|') && raw.trim_end_matches('\n').ends_with('|') =>
                    {
                        Kind::Row
                    }
                    Tag::TableCell if session => {
                        // Ignore synthetic padding. Real cells own their
                        // preceding pipe and any final pipe and whitespace.
                        if row.is_empty() {
                            if !raw.is_empty()
                                || !matches!(events.next()?, (Event::End(TagEnd::TableCell), _))
                            {
                                return None;
                            }
                            continue;
                        }
                        let left = row.start;
                        let prefix = text.get(left..start)?;
                        if !matches!(prefix, "" | "|") {
                            return None;
                        }
                        start = left;
                        let tail = text.get(end..row.end)?;
                        if let Some(rest) = tail.strip_prefix('|') {
                            if raw.ends_with('\\') {
                                return None;
                            }
                            if rest.trim_matches([' ', '\t']).is_empty() {
                                end = row.end;
                            }
                        } else if !tail.is_empty() {
                            return None;
                        }
                        row.start = end;
                        cell = true;
                        Kind::Cell
                    }
                    Tag::TableCell => {
                        // mdast includes the opening pipe and the last closing pipe.
                        start = start.checked_sub(1)?;
                        if text.as_bytes()[start] != b'|' || text.as_bytes().get(end) != Some(&b'|')
                        {
                            return None;
                        }
                        if matches!(text.as_bytes().get(end + 1), None | Some(b'\n')) {
                            end += 1;
                        }
                        cell = true;
                        Kind::Cell
                    }
                    _ => return None,
                }
            }
            Event::TaskListMarker(checked) if session => {
                // In loose lists the paragraph is already on the stack.
                let item = stack
                    .iter()
                    .rev()
                    .copied()
                    .find(|&i| out[i] == Kind::Item as u32)?;
                if text.as_bytes().get(end) != Some(&b' ')
                    || matches!(text.as_bytes().get(end + 1), None | Some(b' ' | b'\n'))
                {
                    return None;
                }
                out[item] = if checked {
                    Kind::CheckedItem
                } else {
                    Kind::UncheckedItem
                } as u32;
                continue;
            }
            Event::DisplayMath(_)
                if stack.len() == 1 && raw.starts_with("$$\n") && raw.ends_with("\n$$") =>
            {
                Kind::Display
            }
            Event::Rule => Kind::Rule,
            Event::HardBreak if session && raw.ends_with('\n') => {
                // mdast omits hard breaks while flattening an image label.
                if stack
                    .iter()
                    .any(|&i| out[i] == Kind::Image as u32 || out[i] == Kind::ImageReference as u32)
                {
                    continue;
                }
                end = start + raw.len();
                // After a failed link destination mdast can include the
                // following list indent in the hard break's source span.
                if possible_destination
                    && matches!(text.as_bytes().get(end), Some(b' ' | b'\t'))
                    && stack.iter().any(|&i| out[i] == Kind::List as u32)
                {
                    return None;
                }
                Kind::HardBreak
            }
            Event::SoftBreak if raw == "\n" => {
                end = start + 1;
                Kind::SoftBreak
            }
            Event::Html(_) if html_block => continue,
            Event::InlineHtml(value)
                if session
                    && value.as_ref() == raw
                    && (!raw.contains('\n')
                        || (stack.len() == 1 && !raw.contains("\n ") && !raw.contains("\n\t"))) =>
            {
                // A stand-alone tag on a lazy continuation line can end
                // a list or quote instead of extending its paragraph.
                if text[..start]
                    .trim_end_matches([' ', '\t', '>'])
                    .ends_with('\n')
                    && stack
                        .iter()
                        .any(|&i| out[i] == Kind::List as u32 || out[i] == Kind::Blockquote as u32)
                {
                    return None;
                }
                Kind::Html
            }
            Event::Text(_) if fence => continue,
            Event::Text(value) if code_end.is_some() => {
                // Keep literal spans, including interior newlines, so that
                // quote markers and list indentation stay out of search.
                let limit = code_end?;
                if value.as_ref() != raw || start + raw.len() > limit + 1 {
                    return None;
                }
                end = (start + raw.len()).min(limit);
                if start == end {
                    continue;
                }
                Kind::Text
            }
            // pulldown omits the escaping slash from a literal event.
            // Include it in the range so the reader can map selections.
            Event::Text(value)
                if session
                    && value.as_ref() == raw
                    && start > 0
                    && text.as_bytes()[start - 1] == b'\\'
                    && raw.as_bytes().first().is_some_and(u8::is_ascii_punctuation) =>
            {
                if (start > 1 && text.as_bytes()[start - 2] == b'\\')
                    || !plain_text(
                        text.as_bytes(),
                        start + 1,
                        &raw.as_bytes()[1..],
                        literal_emphasis,
                        session,
                    )
                {
                    return None;
                }
                start -= 1;
                Kind::Escaped
            }
            Event::Text(value)
                if session
                    && raw.starts_with('&')
                    && raw.ends_with(';')
                    && value.as_ref() != raw =>
            {
                // One or two Unicode scalars, each packed above the low
                // byte of a record tag. Both refer to the same raw span.
                let n = value.chars().count();
                let next = out.len() + n * 4;
                if !(1..=2).contains(&n) || next > MAX_WORDS || stack.len() >= 63 {
                    return None;
                }
                for c in value.chars() {
                    out.extend([
                        Kind::Entity as u32 | (c as u32) << 8,
                        utf16(start),
                        utf16(end),
                        next as u32,
                    ]);
                }
                continue;
            }
            Event::Text(value) if value.as_ref() == raw => {
                let autolink = stack.last().is_some_and(|&i| {
                    out[i] == Kind::Autolink as u32 || out[i] == Kind::Email as u32
                });
                if !autolink
                    && !plain_text(
                        text.as_bytes(),
                        start,
                        raw.as_bytes(),
                        literal_emphasis,
                        session,
                    )
                {
                    return None;
                }
                if session && !autolink && raw.contains('[') {
                    Kind::Unresolved
                } else {
                    Kind::Text
                }
            }
            Event::Code(value) => {
                let code = raw.strip_prefix('`')?.strip_suffix('`')?;
                if cell && code.contains(r"\|") {
                    // GFM removes one escaping backslash only inside tables.
                    if code.contains(r"\\") || code.replace(r"\|", "|") != value.as_ref() {
                        return None;
                    }
                    Kind::TableCode
                } else if code == value.as_ref() {
                    Kind::InlineCode
                } else if session {
                    // mdast preserves physical line breaks inside a code
                    // span. Verify pulldown's space-normalized view before
                    // retaining the exact payload as a child text record.
                    let width = raw.len() - raw.trim_start_matches('`').len();
                    let body = raw.get(width..raw.len() - width)?;
                    let pad = usize::from(
                        body.starts_with([' ', '\n'])
                            && body.ends_with([' ', '\n'])
                            && !body.trim_matches([' ', '\n']).is_empty(),
                    );
                    let body = body.get(pad..body.len() - pad)?;
                    let i = out.len();
                    if body.is_empty()
                        || !body
                            .bytes()
                            .map(|b| if b == b'\n' { b' ' } else { b })
                            .eq(value.bytes())
                        || i + 8 > MAX_WORDS
                        || stack.len() >= 63
                    {
                        return None;
                    }
                    let next = (i + 8) as u32;
                    out.extend([
                        Kind::InlineCode as u32,
                        utf16(start),
                        utf16(end),
                        next,
                        Kind::Text as u32,
                        utf16(start + width + pad),
                        utf16(end - width - pad),
                        next,
                    ]);
                    continue;
                } else {
                    return None;
                }
            }
            _ => return None,
        };
        let i = out.len();
        if i >= MAX_WORDS || stack.len() >= 64 || start >= end {
            return None;
        }
        if container {
            stack.push(i);
        }
        out.extend([kind as u32, utf16(start), utf16(end), (i + 4) as u32]);
    }
    (stack.is_empty() && !skip_row).then_some(())
}

#[derive(Default)]
struct Buffers {
    input: Vec<u8>,
    nodes: Vec<u32>,
}
thread_local! {
    static BUFFERS: RefCell<Buffers> = RefCell::default();
}

// Single synchronous caller per worker. JS obtains views after each operation
// that can grow linear memory and consumes output before the next allocation.
#[no_mangle]
pub extern "C" fn reserve(bytes: usize) -> *mut u8 {
    BUFFERS.with_borrow_mut(|b| {
        b.input.clear();
        b.nodes.clear();
        if bytes > MAX_BYTES {
            return std::ptr::null_mut();
        }
        b.input.resize(bytes, 0);
        b.input.as_mut_ptr()
    })
}

#[no_mangle]
pub extern "C" fn parse(bytes: usize) -> usize {
    parse_buffer(bytes, parse_into)
}

// Use the extended grammar for bounded worker regions without retaining a
// second document or its search results after the worker finishes.
#[no_mangle]
pub extern "C" fn parse_region(bytes: usize) -> usize {
    if bytes > 3 * 65536 {
        return 0;
    }
    parse_buffer(bytes, |text, out| {
        // Pulldown omits repeated definitions and trims whitespace-only
        // lines from indented code. Both change source offsets in mdast.
        if text.contains("]:")
            || text
                .lines()
                .any(|line| !line.is_empty() && line.trim_matches([' ', '\t']).is_empty())
        {
            return None;
        }
        parse_records(text, out, true)
    })
}

fn parse_buffer(bytes: usize, parser: fn(&str, &mut Vec<u32>) -> Option<()>) -> usize {
    BUFFERS.with_borrow_mut(|b| {
        b.nodes.clear();
        // encodeInto may fill only part of the reserved slice.
        if b.input
            .get(..bytes)
            .and_then(|input| std::str::from_utf8(input).ok())
            .and_then(|s| parser(s, &mut b.nodes))
            .is_none()
        {
            b.nodes.clear();
        }
        b.nodes.len()
    })
}

#[no_mangle]
pub extern "C" fn nodes() -> *const u32 {
    BUFFERS.with_borrow(|b| b.nodes.as_ptr())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_utf16_including_surrogate_pairs() {
        let text = "Aé中😀B";
        let units = offsets(text);
        for i in (0..=text.len()).filter(|&i| text.is_char_boundary(i)) {
            assert_eq!(units(i) as usize, text[..i].encode_utf16().count());
        }
    }

    #[test]
    fn preorder_ranges_are_exclusive() {
        let mut words = vec![];
        parse_into("# Hé😀\n\nTest `a`.", &mut words).unwrap();
        assert_eq!(&words[0..8], &[2, 0, 6, 8, 3, 2, 6, 8]);
        assert_eq!(&words[8..12], &[1, 8, 17, 24]);
        assert_eq!(&words[16..20], &[4, 13, 16, 20]);
    }

    #[test]
    fn preserves_soft_wraps_and_container_ranges() {
        let mut words = vec![];
        parse_into("> One\n> two\n", &mut words).unwrap();
        assert_eq!(&words[0..4], &[Kind::Blockquote as u32, 0, 11, 20]);
        assert_eq!(&words[12..16], &[Kind::SoftBreak as u32, 5, 6, 16]);
        assert_eq!(&words[16..20], &[Kind::Text as u32, 8, 11, 20]);
    }

    #[test]
    fn declines_deep_nesting() {
        let s = "> ".repeat(65) + "deep";
        assert!(parse_into(&s, &mut vec![]).is_none());
    }

    #[test]
    fn isolated_comment_and_table_escapes() {
        let mut words = vec![];
        parse_into(
            "<!-- ok -->\n\n| A | B |\n| - | - |\n| `a \\| b` | c |",
            &mut words,
        )
        .unwrap();
        assert_eq!(&words[..4], &[Kind::Html as u32, 0, 11, 4]);
        assert!(words
            .as_chunks::<4>()
            .0
            .iter()
            .any(|record| record[0] == Kind::TableCode as u32));
        for source in [
            "<!-- a --> <script>",
            "a <!-- test -->",
            "<!-- a\nb -->",
            "<!-- unclosed",
        ] {
            assert!(parse_into(source, &mut vec![]).is_none());
        }
    }

    #[test]
    fn ragged_row_is_a_single_record_with_original_bounds() {
        let text = "| A | B |\n| - | - |\n| a | b | c |\n| d |\n| e | f |";
        let mut words = vec![];
        parse_into(text, &mut words).unwrap();
        let mut rows = vec![];
        for (index, node) in words.as_chunks::<4>().0.iter().enumerate() {
            if node[0] == Kind::RaggedRow as u32 {
                assert_eq!(node[3], (index as u32 + 1) * 4);
                rows.push(&text[node[1] as usize..node[2] as usize]);
            }
        }
        assert_eq!(rows, ["| a | b | c |", "| d |"]);
    }

    #[test]
    fn rejects_rich_or_ambiguous_input() {
        for s in [
            "<div>html</div>",
            "https://example.org",
            "a@example.org",
            "see www.example.org",
            "A [note][id]\n\n[id]: /ref",
            "note[^1]\n\n[^1]: abc",
            "A $x$",
            "x &amp; y",
            "# Title\r\n",
            "- [x] task",
            "a\0b",
            "- foo  \n- bar",
            "> A $formula$",
        ] {
            assert!(parse_into(s, &mut Vec::new()).is_none(), "{s}");
        }
    }

    #[test]
    fn worker_regions_retry_ambiguous_positions() {
        for (source, accepted) in [
            ("[a]: first\n[a]: second\n", false),
            ("    code\n    \n\n", false),
            ("## Title\n\n- [x] finished\n", true),
        ] {
            BUFFERS.with_borrow_mut(|b| b.input = source.as_bytes().to_vec());
            assert_eq!(parse_region(source.len()) != 0, accepted);
        }
        assert_eq!(parse_region(3 * 65536 + 1), 0);
    }

    #[test]
    fn resets_on_bad_or_oversized_input() {
        BUFFERS.with_borrow_mut(|b| b.input.extend(b"Valid"));
        assert_ne!(parse(5), 0);
        assert_eq!(parse(6), 0);
        assert_eq!(parse(0), 0);
        BUFFERS.with_borrow_mut(|b| b.input.push(0xff));
        assert_eq!(parse(6), 0);
        assert_ne!(parse(5), 0);
        assert!(reserve(MAX_BYTES + 1).is_null());
        assert_eq!(parse(6), 0);
    }
}
