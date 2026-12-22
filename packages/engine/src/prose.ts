import type { Heading, PhrasingContent, Root, Text } from "mdast";
import { bodyOffset } from "./frontmatter";

// A verified line can cross the worker boundary without duplicating source
// text or cloning nested mdast positions. Inline offsets are line-relative.
type Mark = [kind: "emphasis" | "strong", from: number, to: number] |
  [kind: "linkReference", from: number, to: number, captionEnd: number];

interface ProseLine {
  type: "prose";
  line: number;
  offset: number;
  end: number;
  depth: 0 | Heading["depth"];
  marks: Mark[];
}

export type ParsedBlock = Root["children"][number] | ProseLine;

// Every accepted line is a complete top-level block between blank lines.
// Leave escaping, HTML, entities, literal links and ambiguous delimiters to
// remark. In particular a word start rules out all list and fence markers.
function block(source: string, offset: number, line: number, links?: ReadonlySet<string>): ProseLine | undefined {
  const prefix = /^(#{1,6}) /.exec(source);
  const first = prefix?.[0].length ?? 0;
  if (!/\p{L}/u.test(source[first] ?? "")) return;
  if (/[\x00-\x1f\\`~_$<>&@|!]|www\.|https?:\/\/|\s$|#$/i.test(source)) return;
  const spans: Mark[] = [];
  const marks = /[\[\]*]/g;
  let start = first;
  for (;;) {
    marks.lastIndex = start;
    const mark = marks.exec(source);
    if (!mark) break;
    const i = mark.index;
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

export function expandBlock(input: string, block: ParsedBlock): Root["children"][number] {
  if (block.type !== "prose") return block;
  const { line, offset, end, depth, marks } = block;
  const source = input.slice(offset, end);
  const point = (i: number) => ({ line, column: i + 1, offset: offset + i });
  const position = (a: number, b: number) => ({ start: point(a), end: point(b) });
  const text = (a: number, b: number): Text => ({
    type: "text", value: source.slice(a, b), position: position(a, b),
  });
  const children: PhrasingContent[] = [];
  let start = depth ? depth + 1 : 0;
  for (const [type, from, to, captionEnd] of marks) {
    children.push(text(start, from));
    if (type === "linkReference") {
      const label = source.slice(captionEnd + 2, to - 1);
      children.push({ type, referenceType: "full", label, identifier: label.toLowerCase(),
        children: [text(from + 1, captionEnd)], position: position(from, to) });
    } else {
      const n = type === "strong" ? 2 : 1;
      children.push({ type, children: [text(from + n, to - n)], position: position(from, to) });
    }
    start = to;
  }
  if (start < source.length) children.push(text(start, source.length));
  const range = position(0, source.length);
  if (depth) return { type: "heading", depth, children, position: range };
  return { type: "paragraph" as const, children, position: range };
}

// Enter only at a verified top-level heading. Stop before the next heading
// so the regular section parser can always resume with its definition tables.
export function proseRun(text: string, start: number, lines: number, links: ReadonlySet<string>, limit: number) {
  const children: ProseLine[] = [];
  const row = /([^\r\n]+)\r?\n\r?\n/y;
  let offset = start, count = 0, end = start;
  while (offset < text.length) {
    if (text[offset] === "#" && /^#{1,6}[ \t]/.test(text.slice(offset, offset + 7))) {
      end = offset;
      count = children.length;
    }
    // A long chapter may have no following heading. Bound speculative work
    // even when the entire file consists of tiny single-line paragraphs.
    if (offset - start >= limit) break;
    row.lastIndex = offset;
    const match = row.exec(text);
    if (!match || match[1].length > limit) break;
    const node = block(match[1], offset, lines + 2 * children.length + 1, links);
    if (!node) break;
    children.push(node);
    offset = row.lastIndex;
  }
  if (!count) return;
  children.length = count;
  return { children, end, lines: lines + 2 * count };
}

// The first screen can precede worker startup when the short prefix
// consists entirely of isolated prose lines. Never commit these nodes.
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
    const parsed = block(match[1], offset, line);
    if (!parsed || children.length >= 24) return;
    children.push(expandBlock(prefix, parsed));
    offset = row.lastIndex;
    line += 2;
  }
  // Like the worker, withhold the last (potentially incomplete) block.
  const last = prefix.slice(offset);
  if (children.length < 2 || !children.some(node => node.type === "paragraph") ||
      !last || /[\r\n]/.test(last) || !/^(?:#{1,6} )?\p{L}/u.test(last)) return;
  const end = { line, column: last.length + 1, offset: prefix.length };
  return { type: "root", children, position: { start, end } };
}
