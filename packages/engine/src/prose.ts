import type { Heading, PhrasingContent, Root, Text } from "mdast";
import { bodyOffset } from "./frontmatter";

// A verified block can cross the worker boundary without duplicating source
// text or cloning nested mdast positions. Inline offsets are block-relative.
type Mark = [kind: "emphasis" | "strong", from: number, to: number] |
  [kind: "linkReference", from: number, to: number, captionEnd: number];

export interface ProseLine {
  type: "prose";
  line: number;
  offset: number;
  end: number;
  depth: 0 | Heading["depth"];
  marks: Mark[];
}

export type ParsedBlock = Root["children"][number] | ProseLine;

// The caller verifies block boundaries and any soft continuations.
// Leave escaping, HTML, entities, literal links and ambiguous delimiters to
// remark. In particular a word start rules out all list and fence markers.
export function proseLine(source: string, offset: number, line: number, links?: ReadonlySet<string>,
    verifiedSection = false): ProseLine | undefined {
  const prefix = /^(#{1,6}) /.exec(source);
  const first = prefix?.[0].length ?? 0;
  // A section number after ATX markers cannot introduce an ordered list.
  if (!/\p{L}/u.test(source[first] ?? "") && !(prefix && /[0-9]/.test(source[first] ?? ""))) return;
  if (/[\x00-\x1f\\`~_$<>&@|!]|www\.|https?:\/\/|\s$|#$/i.test(source)) return;
  const spans: Mark[] = [];
  const marks = /[\[\]*]/g;
  let start = first;
  for (;;) {
    marks.lastIndex = start;
    if (!marks.test(source)) break;
    const i = marks.lastIndex - 1;
    // A numeric citation is ordinary text unless it resolves as a shortcut
    // link. Local edits have only a subset of the definitions. Section
    // parsing checks its hints against the complete document before commit.
    if ((!links || verifiedSection) && source[i] === "[" && source[i - 1] === " ") {
      const citation = /\[(\d+(?:[,–-] ?\d+)*)\](?![\[(])/y;
      citation.lastIndex = i;
      const match = citation.exec(source);
      if (match) {
        start = citation.lastIndex;
        if (links?.has(match[1])) {
          // For a shortcut the caption ends at the final closing bracket.
          // Keep the same word boundaries as known full references below.
          if (match[1].length > 999 || !/^\d+(?:-\d+)*$/.test(match[1]) ||
              (start < source.length && !/[ .,;:?)]/.test(source[start]))) return;
          spans.push(["linkReference", i, start, start - 1]);
        }
        continue;
      }
    }
    // In an independent prefix with no definitions, plain bracket
    // labels are literal text. The full parser always supplies links.
    if (!links && source[i] === "[") {
      const literal = /\[\^?[\p{L}\p{N}. -]+\](?!\()/uy;
      literal.lastIndex = i;
      if (!literal.test(source)) return;
      start = literal.lastIndex;
      continue;
    }
    if (source[i - 1] !== " ") return;
    // Only isolated emphasis around plain words and explicit, known
    // references. No nested punctuation, images or shortcut resolution.
    if (source[i] === "*") {
      const emphasis = /(\*\*?)[\p{L}\p{N}]+(?: [\p{L}\p{N}]+)*\1(?=$|[ .,;:?)])/uy;
      emphasis.lastIndex = i;
      const match = emphasis.exec(source);
      if (!match) return;
      const n = match[1].length;
      start = emphasis.lastIndex;
      spans.push([n === 2 ? "strong" : "emphasis", i, start]);
    } else {
      const reference = /\[([\p{L}\p{N}]+(?: [\p{L}\p{N}]+)*)\]\[([\w.-]{1,999})\](?=$|[ .,;:?)])/uy;
      reference.lastIndex = i;
      const match = reference.exec(source);
      if (!match || !links?.has(match[2].toUpperCase())) return;
      start = reference.lastIndex;
      spans.push(["linkReference", i, start, i + 1 + match[1].length]);
    }
  }
  return { type: "prose", line, offset, end: offset + source.length,
    depth: prefix ? prefix[1].length as Heading["depth"] : 0, marks: spans };
}

// Keep rendering, indexed text and the full inline tree on the same
// half-open UTF-16 intervals. All marks are non-nested and verified.
export function visitProse(line: ProseLine, visit: (kind: "text" | Mark[0], from: number, to: number,
  start: number, end: number) => void) {
  let start = line.depth ? line.depth + 1 : 0;
  for (const mark of line.marks) {
    const kind = mark[0], from = mark[1], to = mark[2];
    visit("text", start, from, start, from);
    const n = kind === "strong" ? 2 : 1;
    visit(kind, from, to, from + n, mark[3] ?? to - n);
    start = to;
  }
  const length = line.end - line.offset;
  if (start < length) visit("text", start, length, start, length);
}

export function expandBlock(input: string, block: ParsedBlock): Root["children"][number] {
  if (block.type !== "prose") return block;
  return expandLine(input.slice(block.offset, block.end), block);
}

export function expandLine(source: string, block: ProseLine): Root["children"][number] {
  const { line, offset, depth } = block;
  // Offsets are UTF-16. Only an expanded multiline paragraph needs the
  // line starts, including the extra code unit for a CR before LF.
  const starts: number[] | undefined = source.includes("\n") ? [0] : undefined;
  if (starts) {
    for (let i = source.indexOf("\n"); i >= 0; i = source.indexOf("\n", i + 1)) starts.push(i + 1);
  }
  const point = (i: number) => {
    if (!starts) return { line, column: i + 1, offset: offset + i };
    let low = 0, high = starts.length;
    while (low + 1 < high) {
      const mid = (low + high) >>> 1;
      if (starts[mid] <= i) low = mid;
      else high = mid;
    }
    return { line: line + low, column: i - starts[low] + 1, offset: offset + i };
  };
  // These nodes are frozen before publication. Adjacent siblings can
  // share the same UTF-16 boundary, including the edges of the line.
  const range = { start: point(0), end: point(source.length) };
  let boundary = range.start;
  const sibling = (a: number, b: number) => {
    const start = boundary.offset === offset + a ? boundary : point(a);
    boundary = b === source.length ? range.end : point(b);
    return { start, end: boundary };
  };
  const text = (a: number, b: number, position = { start: point(a), end: point(b) }): Text => ({
    type: "text", value: source.slice(a, b), position,
  });
  const children: PhrasingContent[] = [];
  visitProse(block, (type, from, to, start, end) => {
    const position = sibling(from, to);
    if (type === "text") children.push(text(start, end, position));
    else if (type === "linkReference") {
      const shortcut = end === to - 1;
      const label = shortcut ? source.slice(start, end) : source.slice(end + 2, to - 1);
      children.push({ type, referenceType: shortcut ? "shortcut" : "full", label, identifier: label.toLowerCase(),
        children: [text(start, end)], position });
    } else children.push({ type, children: [text(start, end)], position });
  });
  if (depth) return { type: "heading", depth, children, position: range };
  return { type: "paragraph" as const, children, position: range };
}

// Only publish the run if every line is an isolated top-level block.
// With no definitions, even a possible reference must trigger fallback.
export function isolatedProse(text: string, limit: number) {
  const children: ProseLine[] = [];
  const row = /([^\r\n]+)(?:(\r?\n)(\r?\n|$)|$)/y;
  const links = new Set<string>();
  let line = 1, column = 1;
  while (row.lastIndex < text.length) {
    const offset = row.lastIndex;
    const match = row.exec(text);
    if (!match || children.length === limit) return;
    const parsed = proseLine(match[1], offset, line, links);
    if (!parsed) return;
    children.push(parsed);
    if (match[2]) line += match[3] ? 2 : 1;
    column = match[2] ? 1 : match[1].length + 1;
  }
  const position = {
    start: { line: 1, column: 1, offset: 0 }, end: { line, column, offset: text.length },
  };
  return { children, position };
}

// At the start of a file a self-contained paragraph followed by a blank
// line cannot affect the remaining Markdown. Accept no references here.
// Leave EOF to the regular parser, which supplies the root end position.
export function* leadingProse(text: string, offset: number, lines: number) {
  const links = new Set<string>();
  const row = /([^\r\n]+)\r?\n\r?\n/y;
  let batch: ProseLine[] = [];
  while (offset < text.length) {
    row.lastIndex = offset;
    const match = row.exec(text);
    // A BOM at a new parser boundary could disappear as initial metadata.
    if (!match || row.lastIndex === text.length || text[row.lastIndex] === "\uFEFF") break;
    // Keep speculative delimiter work bounded even in a single huge line.
    if (match[1].length > 16384 && /[\[*]/.test(match[1])) break;
    const node = proseLine(match[1], offset, lines + 1, links);
    if (!node) break;
    batch.push(node);
    offset = row.lastIndex;
    lines += 2;
    if (batch.length === 128) {
      yield batch;
      batch = [];
    }
  }
  if (batch.length) yield batch;
  return { offset, lines };
}

// Keep the intervening LF or CRLF inside the text run. Only the marks
// need rebasing. Each continuation was checked as a complete physical line.
function wrap(previous: ProseLine, next: ProseLine) {
  const shift = next.offset - previous.offset;
  for (const mark of next.marks) {
    mark[1] += shift;
    mark[2] += shift;
    if (mark[0] === "linkReference") mark[3] += shift;
    previous.marks.push(mark);
  }
  previous.end = next.end;
}

// Enter only at a verified top-level heading. Stop before the next heading
// so the regular section parser can always resume with its definition tables.
export function proseRun(text: string, start: number, lines: number, links: ReadonlySet<string>, limit: number) {
  const children: ParsedBlock[] = [];
  const row = /([^\r\n]+)\r?\n(\r?\n)?/y;
  let wrapped: ProseLine | undefined;
  let line = lines + 1;
  let offset = start, count = 0, end = start;
  while (offset < text.length) {
    if (!wrapped && text[offset] === "#" && /^#{1,6}[ \t]/.test(text.slice(offset, offset + 7))) {
      end = offset;
      count = children.length;
      lines = line - 1;
    }
    // A long chapter may have no following heading. Bound speculative work
    // even when the entire file consists of tiny single-line paragraphs.
    if (offset - start >= limit) break;
    row.lastIndex = offset;
    const match = row.exec(text);
    if (!match || match[1].length > limit) break;
    const node = proseLine(match[1], offset, line, links, true);
    if (!node) break;
    if (wrapped || !match[2]) {
      if (node.depth) break;
      if (wrapped) wrap(wrapped, node);
      else wrapped = node;
      if (match[2]) {
        children.push(wrapped);
        wrapped = undefined;
      }
    } else children.push(node);
    offset = row.lastIndex;
    line += match[2] ? 2 : 1;
  }
  if (!count) return;
  children.length = count;
  return { children, end, lines };
}

// The first screen can precede worker startup. Never commit these nodes.
export function prosePreview(input: string): Root | undefined {
  const prefix = input.slice(0, 1024);
  let offset: number;
  try { offset = bodyOffset(prefix); }
  catch { return; }
  if (prefix.includes("]:")) return;
  const children: Root["children"] = [];
  let line = prefix.slice(0, offset).split("\n").length;
  const start = { line, column: 1, offset };
  while (prefix[offset] === "\n" || prefix.startsWith("\r\n", offset)) {
    offset += prefix[offset] === "\n" ? 1 : 2;
    line++;
  }
  const row = /([^\r\n]+)\r?\n\r?\n/y;
  for (;;) {
    row.lastIndex = offset;
    const match = row.exec(prefix);
    if (!match) break;
    const parsed = proseLine(match[1], offset, line);
    if (!parsed) break;
    if (children.length >= 24) return;
    children.push(expandBlock(prefix, parsed));
    offset = row.lastIndex;
    line += 2;
  }
  // Like the worker, withhold the last (potentially incomplete) block.
  const last = prefix.slice(offset);
  if (children.length < 2 || !children.some(node => node.type === "paragraph")) return;
  const incomplete = last && !/[\r\n]/.test(last) && /^(?:#{1,6} )?\p{L}/u.test(last);
  // A table, equation or wrapped paragraph can interrupt the first screen.
  // A title and complete introduction before that blank line stand alone.
  if (!incomplete && children[0].type !== "heading") return;
  const end = incomplete ? { line, column: last.length + 1, offset: prefix.length } : { line, column: 1, offset };
  return { type: "root", children, position: { start, end } };
}

// A single typed array avoids cloning thousands of small arrays of
// inline marks. After the block count, each record holds a batch index,
// line, source bounds, heading depth, mark count and the marks.
export function packBlocks(blocks: ParsedBlock[]) {
  const children: Root["children"] = [];
  const words: number[] = [blocks.length];
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (block.type !== "prose") {
      children.push(block);
      continue;
    }
    words.push(i, block.line, block.offset, block.end, block.depth, block.marks.length);
    for (const mark of block.marks) {
      if (mark[0] === "linkReference") words.push(3, mark[1], mark[2], mark[3]);
      else words.push(mark[0] === "strong" ? 2 : 1, mark[1], mark[2]);
    }
  }
  return { children, prose: words.length > 1 ? Uint32Array.from(words) : undefined };
}

export function unpackBlocks({ children, prose }: { children: ParsedBlock[]; prose?: Uint32Array }): ParsedBlock[] {
  if (!prose) return children;
  const blocks: ParsedBlock[] = [];
  let rich = 0;
  for (let i = 1; i < prose.length;) {
    const index = prose[i++];
    if (index < blocks.length || index - blocks.length > children.length - rich || i + 5 > prose.length)
      throw new Error("Invalid prose batch");
    while (blocks.length < index) blocks.push(children[rich++]);
    const line = prose[i++], offset = prose[i++], end = prose[i++];
    const depth = prose[i++] as ProseLine["depth"];
    const count = prose[i++];
    if (count * 3 > prose.length - i) throw new Error("Invalid prose marks");
    const marks: Mark[] = [];
    for (let j = 0; j < count; j++) {
      const kind = prose[i++], from = prose[i++], to = prose[i++];
      if (kind < 1 || kind > 3 || i + (kind === 3 ? 1 : 0) > prose.length) throw new Error("Invalid prose mark");
      if (kind === 3) marks.push(["linkReference", from, to, prose[i++]]);
      else marks.push([kind === 2 ? "strong" : "emphasis", from, to]);
    }
    blocks.push({ type: "prose", line, offset, end, depth, marks });
  }
  while (rich < children.length) blocks.push(children[rich++]);
  if (blocks.length !== prose[0]) throw new Error("Invalid block count");
  return blocks;
}
