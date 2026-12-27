import type { List, ListItem, Root, Table, TableRow } from "mdast";
import { assemble, blockAt, freezeTree, translated, type ScorroDocument, type ScorroInput } from "./document";
import { dataRow } from "./table";

interface Line {
  text: string;
  offset: number;
  line: number;
}

function item({ text, line, offset }: Line): ListItem | undefined {
  // A single word-led paragraph cannot start a nested block, task or rule.
  if (!/^- \p{L}[\p{L}\p{N} .,;:?°%-]*$/u.test(text) || text.endsWith(" ") || /www\./i.test(text)) return;
  const start = { line, column: 1, offset };
  const end = { line, column: text.length + 1, offset: offset + text.length };
  const position = { start: { line, column: 3, offset: offset + 2 }, end };
  return { type: "listItem", spread: false, checked: null, position: { start, end },
    children: [{ type: "paragraph", position, children: [{ type: "text", value: text.slice(2), position }] }] };
}

// Reuse only whole, independently parsed rows. Their inline markup can be
// richer than the restricted grammar for newly inserted or replaced rows.
function rows<T extends ListItem | TableRow>(old: string, original: T[], lines: Line[],
  parse: (row: Line) => T | undefined) {
  const known = new Map<string, T>();
  for (const node of original) {
    const pos = node.position;
    if (!pos || pos.start.line !== pos.end.line || pos.start.column !== 1) return;
    known.set(old.slice(pos.start.offset, pos.end.offset), node);
  }
  const children: T[] = [];
  for (const row of lines) {
    const same = known.get(row.text);
    const start = same?.position?.start;
    const node = same && start ? translated(same, row.offset - start.offset!, row.line - start.line, old) as T : parse(row);
    if (!node) return;
    children.push(node);
  }
  return children;
}

function list(old: string, previous: List, lines: Line[]): List | undefined {
  if (previous.ordered || previous.spread || previous.children.some(n => n.checked !== null ||
      n.children.length !== 1 || n.children[0].type !== "paragraph") || lines.some(row => !row.text.startsWith("- "))) return;
  const children = rows(old, previous.children, lines, item);
  if (children) return { ...previous, children };
}

function table(old: string, text: string, previous: Table, lines: Line[]): Table | undefined {
  if (lines.length < 3 || previous.children.length < 2 || lines.some(row => !row.text.startsWith("|") || !row.text.endsWith("|"))) return;
  // The GFM parser already verified the header and alignment delimiter.
  // Both physical lines must be identical, including their line endings.
  const start = previous.position!.start.offset!;
  const body = previous.children[1].position!.start.offset!;
  if (old.slice(start, body) !== text.slice(0, lines[2].offset)) return;
  const width = previous.children[0].children.length;
  if (width * lines.length > 256) return;
  const children = rows(old, previous.children.slice(1), lines.slice(2), row => dataRow(row.text, row.offset, row.line));
  if (!children || children.some(row => row.children.length !== width)) return;
  const header = previous.children[0];
  children.unshift(translated(header, -start, 1 - header.position!.start.line, old) as TableRow);
  return { ...previous, children };
}

const verified = new WeakSet<ScorroDocument>();
export function isRowFragment(doc: ScorroDocument) {
  return verified.has(doc);
}

// An independently parsed table may include richer inline syntax than
// dataRow accepts. Keep the header only when both physical lines match.
export function sameTableHeader(previous: ScorroDocument, first: number, fragment: ScorroDocument) {
  const nodes = fragment.root.children;
  if (nodes.length !== 1 || nodes[0].type !== "table") return false;
  const old = blockAt(previous, first), next = nodes[0];
  if (old.type !== "table" || !old.position || !next.position) return false;
  const a = old.children[1]?.position?.start, b = next.children[1]?.position?.start;
  if (a?.offset === undefined || b?.offset === undefined || a.column !== 1 || b.column !== 1 ||
      old.position.start.column !== 1 || next.position.start.offset !== 0 ||
      a.line !== old.position.start.line + 2 || b.line !== 3) return false;
  const width = next.children[0].children.length;
  return next.children.length * width <= 256 && old.children.length * width <= 256 &&
    old.children.every(row => row.children.length === width) && next.children.every(row => row.children.length === width) &&
    previous.input.text.slice(old.position.start.offset, a.offset) === fragment.input.text.slice(0, b.offset);
}

export function rowFragment(previous: ScorroDocument, first: number, source: ScorroInput) {
  const block = blockAt(previous, first);
  if (block.type !== "list" && block.type !== "table") return;
  const { text } = source;
  const lines: Line[] = [];
  const pattern = /([^\r\n]+)(?:\r?\n|$)/y;
  let offset = 0;
  while (offset < text.length) {
    const match = pattern.exec(text);
    if (!match) break;
    if (lines.length >= 128) return;
    lines.push({ text: match[1], line: lines.length + 1, offset });
    offset = pattern.lastIndex;
  }
  if (!lines.length || !/^(?:\r?\n)*$/.test(text.slice(offset))) return;
  const node = block.type === "list" ? list(previous.input.text, block, lines) : table(previous.input.text, text, block, lines);
  if (!node) return;
  const start = { line: 1, column: 1, offset: 0 };
  const end = node.children.at(-1)!.position!.end;
  node.position = { start, end };
  const root: Root = { type: "root", children: [node], position: { start, end: text.endsWith("\n")
    ? { line: text.split("\n").length, column: 1, offset: text.length } : end } };
  freezeTree(root);
  const doc = assemble(source, root);
  verified.add(doc);
  return doc;
}
