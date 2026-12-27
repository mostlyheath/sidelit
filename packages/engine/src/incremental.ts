import { freezeTree, replaceParagraph, type ScorroDocument, type ScorroInput } from "./document";
import { proseLine, expandLine } from "./prose";

// Check the actual snapshots, even when the host has its own edit ranges.
// A single text leaf can change without invalidating the page's link targets,
// heading slugs, footnotes, grouping or surrounding Markdown grammar.
export function paragraphEdit(previous: ScorroDocument, input: ScorroInput) {
  const { text } = input, old = previous.input.text;
  if (previous.partial || previous.input.id !== input.id || old === text) return;
  let first = 0;
  while (first + 16384 <= old.length && old.slice(first, first + 16384) === text.slice(first, first + 16384))
    first += 16384;
  while (first < old.length && old.charCodeAt(first) === text.charCodeAt(first)) first++;

  const nodes = previous.root.children;
  let low = 0, high = nodes.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    const end = nodes[mid].position?.end.offset;
    if (end === undefined) return;
    if (end < first) low = mid + 1;
    else high = mid;
  }
  const node = nodes[low];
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
