import type { Heading, PhrasingContent, Root, Text } from "mdast";

// Every accepted line is a complete top-level block between blank lines.
// Leave escaping, HTML, entities, literal links and ambiguous delimiters to
// remark. In particular a word start rules out all list and fence markers.
function block(source: string, offset: number, line: number, links: ReadonlySet<string>) {
  const prefix = /^(#{1,6}) /.exec(source);
  const first = prefix?.[0].length ?? 0;
  if (!/\p{L}/u.test(source[first] ?? "")) return;
  if (/[\x00-\x1f\\`~_$<>&@|!]|www\.|https?:\/\/|\s$|#$/i.test(source)) return;
  const point = (i: number) => ({ line, column: i + 1, offset: offset + i });
  const position = (a: number, b: number) => ({ start: point(a), end: point(b) });
  const text = (a: number, b: number): Text => ({
    type: "text", value: source.slice(a, b), position: position(a, b),
  });
  const children: PhrasingContent[] = [];
  const marks = /[\[\]*]/g;
  let start = first;
  for (;;) {
    marks.lastIndex = start;
    const mark = marks.exec(source);
    if (!mark) break;
    const i = mark.index;
    if (source[i - 1] !== " ") return;
    children.push(text(start, i));
    // Only isolated emphasis around plain words and explicit, known
    // references. No nested punctuation, images or shortcut resolution.
    if (source[i] === "*") {
      const emphasis = /(\*\*?)[\p{L}\p{N}]+(?: [\p{L}\p{N}]+)*\1(?=$|[ .,;:?)])/uy;
      emphasis.lastIndex = i;
      const match = emphasis.exec(source);
      if (!match) return;
      const n = match[1].length;
      start = emphasis.lastIndex;
      children.push({ type: n === 2 ? "strong" : "emphasis",
        children: [text(i + n, start - n)], position: position(i, start) });
    } else {
      const reference = /\[([\p{L}\p{N}]+(?: [\p{L}\p{N}]+)*)\]\[([\w.-]{1,999})\](?=$|[ .,;:?)])/uy;
      reference.lastIndex = i;
      const match = reference.exec(source);
      if (!match || !links.has(match[2].toUpperCase())) return;
      start = reference.lastIndex;
      children.push({ type: "linkReference", referenceType: "full", label: match[2], identifier: match[2].toLowerCase(),
        children: [text(i + 1, i + 1 + match[1].length)], position: position(i, start) });
    }
  }
  if (start < source.length) children.push(text(start, source.length));
  const range = position(0, source.length);
  if (prefix) return { type: "heading" as const, depth: prefix[1].length as Heading["depth"], children, position: range };
  return { type: "paragraph" as const, children, position: range };
}

// Enter only at a verified top-level heading. Stop before the next heading
// so the regular section parser can always resume with its definition tables.
export function proseRun(text: string, start: number, lines: number, links: ReadonlySet<string>, limit: number) {
  const children: Root["children"] = [];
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
