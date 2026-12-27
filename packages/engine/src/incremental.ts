import type { Nodes, Root } from "mdast";
import { assemble, blockAt, blockCount, blockOffset, freezeTree, replaceBlocks, replaceParagraph, type BlockEdit, type ScorroDocument, type ScorroInput } from "./document";
import { rowFragment } from "./row-fragment";
import { proseLine, expandLine, expandBlock, isolatedProse } from "./prose";

// Check the actual snapshots once for both the paragraph and block paths.
export function planEdit(previous: ScorroDocument, input: ScorroInput) {
  if (previous.partial || previous.input.id !== input.id || previous.input.text === input.text) return;
  const first = difference(previous.input.text, input.text);
  return paragraphEdit(previous, input, first) ?? blockPlan(previous, input, first);
}

// A single text leaf can change without invalidating the page's link targets,
// heading slugs, footnotes, grouping or surrounding Markdown grammar.
function paragraphEdit(previous: ScorroDocument, input: ScorroInput, first: number) {
  const { text } = input, old = previous.input.text;

  const count = blockCount(previous);
  let low = 0, high = count;
  while (low < high) {
    const mid = (low + high) >>> 1;
    const end = blockOffset(previous, mid, "end");
    if (end === undefined) return;
    if (end < first) low = mid + 1;
    else high = mid;
  }
  const node = blockAt(previous, low);
  if (node?.type !== "paragraph" || !node.position) return;
  const { start, end } = node.position;
  const from = start.offset, to = end.offset;
  if (from === undefined || to === undefined || start.column !== 1 || start.line !== end.line || first < from) return;
  const nextEnd = to + text.length - old.length;
  if (nextEnd <= from || nextEnd < first || Math.max(to, nextEnd) - from > 8192) return;
  if (from && !/\r?\n\r?\n$/.test(old.slice(Math.max(0, from - 4), from))) return;
  if (to < old.length && !/^\r?\n(?:\r?\n|$)/.test(old.slice(to, to + 4))) return;
  if (old.slice(to) !== text.slice(nextEnd)) return;

  const links = new Set<string>();
  for (const child of node.children) if (child.type === "linkReference") links.add(child.identifier.toUpperCase());
  const before = proseLine(old.slice(from, to), from, start.line, links);
  const after = proseLine(text.slice(from, nextEnd), from, start.line, links);
  if (!before || before.depth || !after || after.depth) return;
  // A retained slice of each edited line could pin one entire input per
  // changed paragraph. Copy just the verified, bounded UTF-16 line.
  const paragraph = expandLine(text.slice(from, nextEnd).split("").join(""), after);
  if (paragraph.type !== "paragraph" || paragraph.children.length !== node.children.length) return;
  let change;
  for (let i = 0; i < node.children.length; i++) {
    const a = node.children[i], b = paragraph.children[i];
    if (a.type !== b.type || !a.position || !b.position) return;
    const raw = old.slice(a.position.start.offset, a.position.end.offset);
    if (raw === text.slice(b.position.start.offset, b.position.end.offset)) continue;
    if (change || a.type !== "text" || b.type !== "text" || a.value !== raw) return;
    change = { child: i, before: a.value, after: b.value };
  }
  if (!change) return;
  freezeTree(paragraph);
  const doc = replaceParagraph(previous, input, low, paragraph);
  if (doc) return { doc, block: low, ...change };
}

function difference(old: string, text: string) {
  let first = 0;
  while (first + 16384 <= old.length && old.slice(first, first + 16384) === text.slice(first, first + 16384))
    first += 16384;
  while (first + 512 <= old.length && old.slice(first, first + 512) === text.slice(first, first + 512))
    first += 512;
  while (first < old.length && old.charCodeAt(first) === text.charCodeAt(first)) first++;
  return first;
}

// Authored HTML stays literal. Unlike ordinary blocks, raw text, comments
// and declarations can absorb a later paragraph across a blank line.
function boundedHtml(value: string) {
  const raw = value.trimStart();
  if (raw.startsWith("<!--")) return raw.includes("-->", 4);
  if (raw.startsWith("<?")) return raw.includes("?>", 2);
  if (raw.startsWith("<![CDATA[")) return raw.includes("]]>", 9);
  if (raw.startsWith("<!")) return raw.includes(">", 2);
  const tag = /^<(pre|script|style|textarea)\b/i.exec(raw);
  if (tag) return raw.toLowerCase().includes("</" + tag[1].toLowerCase() + ">");
  return /<\/[a-z][\w-]*\s*>|\/>/i.test(raw);
}

// A standalone fragment must neither supply nor consume definitions,
// nor leave an open construct that can absorb an unchanged suffix.
export function isLocalBlock(node: Nodes, source: string, atEOF = false): boolean {
  switch (node.type) {
    case "text": case "inlineCode": case "break": case "thematicBreak": return true;
    case "html": return boundedHtml(node.value);
    case "code": {
      if (!node.position || node.lang?.toLowerCase() === "mermaid") return false;
      const raw = source.slice(node.position.start.offset, node.position.end.offset);
      if (/^(?: {4}| {0,3}\t)/.test(raw)) return true;
      const open = /^(`{3,}|~{3,})/.exec(raw)?.[1];
      // A streamed fence can stay open only when there is no suffix to
      // absorb. Never extend this exception into lists or blockquotes.
      if (open && atEOF && node.position.end.offset === source.length) return true;
      // A fence-like last line might still be payload, for example when
      // indented too far. Verify the parser excluded it from the value.
      const close = /\n[> \t]*(`{3,}|~{3,})[ \t]*$/.exec(raw)?.[1];
      if (!open || !close?.startsWith(open)) return false;
      const lines = raw.split("\n").length;
      return (lines === 2 && !node.value) || lines === node.value.split("\n").length + 2;
    }
    case "heading": case "paragraph": case "emphasis": case "strong": case "delete": case "link":
    case "tableCell":
      // Inline tags are already bounded by their phrasing container.
      return node.children.every(child => child.type === "html" || isLocalBlock(child, source));
    case "blockquote": case "list": case "listItem": case "table": case "tableRow":
      return node.children.every(child => isLocalBlock(child, source));
    default: return false;
  }
}

// Unresolved labels can become links against a definition outside the
// fragment. Account for each opening bracket using the parsed syntax.
function independentLabels(fragment: ScorroDocument) {
  const { text } = fragment.input;
  if (!text.includes("[")) return true;
  let remaining = text.split("[").length - 1;
  function visit(node: Nodes) {
    if (node.type === "code" || node.type === "inlineCode" || node.type === "html")
      remaining -= text.slice(node.position!.start.offset, node.position!.end.offset).split("[").length - 1;
    if (node.type === "listItem" && node.checked != null) remaining--;
    if (node.type === "link" && text[node.position!.start.offset!] === "[") remaining--;
    if ("children" in node) node.children.forEach(visit);
  }
  visit(fragment.root);
  return remaining === 0;
}

const blank = /\r?\n\r?\n$/;
function isolated(text: string, at: number) {
  return !at || blank.test(text.slice(Math.max(0, at - 4), at));
}

type Plan = Omit<BlockEdit, "fragment"> & { source: ScorroInput; prepared?: ScorroDocument };

// Start at a known top-level boundary. End at the first unchanged block
// whose entire suffix still matches and is separated by a blank line.
function blockPlan(previous: ScorroDocument, input: ScorroInput, change: number): Plan | undefined {
  const old = previous.input.text, text = input.text;
  const count = blockCount(previous);
  if (!count || count > 32768) return;
  let low = 0, high = count;
  while (low < high) {
    const mid = (low + high) >>> 1;
    const start = blockOffset(previous, mid, "start");
    if (start === undefined) return;
    if (start <= change) low = mid + 1;
    else high = mid;
  }
  if (!low) return;
  const first = low - 1;
  const start = blockAt(previous, first).position!.start;
  const offset = start.offset!;
  if (start.column !== 1 || !isolated(old, offset)) return;
  const delta = text.length - old.length;
  for (let end = first; end <= Math.min(first + 16, count); end++) {
    const boundary = blockAt(previous, end)?.position?.start;
    const to = boundary?.offset ?? old.length, next = to + delta;
    const large = Math.max(to, next) - offset > 8192;
    // A pure append can grow an existing final fence past the normal
    // fragment budget. Never pass a larger region to a general parser.
    if (large && (end !== count || first + 1 !== count || change !== old.length ||
        delta > 8192 || next - offset > 32768 || blockAt(previous, first).type !== "code")) return;
    if (next < offset || (boundary && (boundary.column !== 1 || !isolated(old, to) || !isolated(text, next)))) continue;
    if (old.slice(to) !== text.slice(next)) continue;
    // Indented code can become a continuation of a preceding list even
    // though its mdast position starts at column one.
    if ((!first && end === count) || (boundary && /[ \t]/.test(old[to]))) return;
    const fragment = text.slice(offset, next), removed = old.slice(offset, to);
    // A BOM or metadata delimiter can change meaning at a synthetic file start.
    if (/^[\uFEFF]|^(?:---|\+\+\+)[ \t]*(?:\r?\n|$)/.test(text.slice(offset)) ||
        /\r(?!\n)/.test(fragment) || /\r(?!\n)/.test(removed)) return;
    for (let i = first; i < end; i++) if (!isLocalBlock(blockAt(previous, i), old, i === count - 1)) return;
    const source = Object.freeze({ ...input, text: fragment.split("").join("") });
    const parsed = large ? fenceFragment(source) : undefined;
    if (large && !parsed) return;
    const breaks = (value: string) => value.split("\n").length - 1;
    return { first, remove: end - first, offset, line: start.line, lineDelta: breaks(fragment) - breaks(removed),
      source, prepared: parsed };
  }
}

// A single column-one fence needs no indentation removal or inline
// decoding. Leave escaped info strings, metadata and following blocks to
// the parser. Keep physical newlines in the body except the last one.
function fenceFragment(source: ScorroInput) {
  const { text } = source;
  const open = /^(`{3,}|~{3,})[ \t]*([\w.+-]+)?(?:\r?\n|$)/.exec(text);
  if (!open || text.includes("\0")) return;
  let end = text.length, body = end;
  for (const close of text.matchAll(/\n {0,3}(`{3,}|~{3,})[ \t]*(?=\r?\n|$)/g)) {
    if (!close[1].startsWith(open[1])) continue;
    end = close.index + close[0].length;
    if (/[^\r\n]/.test(text.slice(end))) return;
    body = close.index + 1;
    break;
  }
  const point = (offset: number) => ({
    offset, line: text.slice(0, offset).split("\n").length, column: offset - text.lastIndexOf("\n", offset - 1),
  });
  const start = { line: 1, column: 1, offset: 0 };
  const position = { start, end: point(end) };
  const value = text.slice(open[0].length, body).replace(/\r?\n$/, "");
  const root: Root = { type: "root", position: end === text.length ? position : { start, end: point(text.length) },
    children: [{ type: "code", lang: open[2] ?? null, meta: null, value, position }] };
  freezeTree(root);
  return assemble(source, root);
}

export function simpleFragment(previous: ScorroDocument, { first, remove, source, prepared }: Plan) {
  if (prepared) return prepared;
  if (source.text.startsWith("```") || source.text.startsWith("~~~")) return fenceFragment(source);
  if (remove === 1) {
    const fragment = rowFragment(previous, first, source);
    if (fragment) return fragment;
  }
  const run = isolatedProse(source.text, 16);
  if (!run) return;
  const root: Root = { type: "root", position: run.position,
    children: run.children.map(line => expandBlock(source.text, line)) };
  freezeTree(root);
  return assemble(source, root);
}

export function finishBlocks(previous: ScorroDocument, input: ScorroInput, plan: Plan, fragment: ScorroDocument) {
  const added = fragment.root.children;
  const atEOF = plan.offset + fragment.input.text.length === input.text.length;
  if (added.length > 16 || added.some(n => n.position?.start.column !== 1 || !isLocalBlock(n, fragment.input.text, atEOF)) ||
      !independentLabels(fragment)) return;
  const { first, remove } = plan;
  const before = blockAt(previous, first - 1), after = blockAt(previous, first + remove);
  // Lists and indented code can merge even across blank lines.
  const indented = (node: Nodes | undefined, text: string) => node?.type === "code" &&
    /[ \t]/.test(text[node.position!.start.offset!]);
  if (((before?.type === "list" || before?.type === "code") && indented(added[0], fragment.input.text)) ||
      indented(after, previous.input.text)) return;
  if ((before?.type === "list" && (added[0] ?? after)?.type === "list") ||
      (after?.type === "list" && added.at(-1)?.type === "list")) return;
  const edit = { ...plan, fragment };
  const doc = replaceBlocks(previous, input, edit);
  if (doc) return { doc, edit };
}
