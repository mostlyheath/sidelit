import { expandBlock, visitProse, type ParsedBlock, type ProseLine } from "./prose";
import { rememberSearch, resumeSearch, reviseSearch } from "./search-index";
import type { Nodes, Paragraph, Root } from "mdast";

/** The bound for this experimental read path, in UTF-16 code units. */
export const SCORRO_LIMIT = 4 * 1024 * 1024;
/** Bound literal queries before escaping and compiling a Unicode search expression. */
export const SCORRO_QUERY_LIMIT = 4096;

export interface ScorroInput {
  readonly id: string;
  readonly revision: string;
  readonly text: string;
}

export interface ScorroHeading {
  readonly id: string;
  readonly depth: number;
  readonly title: string;
  readonly block: number;
}

export interface ScorroDocument {
  readonly input: ScorroInput;
  readonly root: Root;
  readonly headings: readonly ScorroHeading[];
  /** The opening screen may have unresolved definitions. Only the final tree is authoritative. */
  readonly partial?: boolean;
}

export function snapshot({ id, revision, text }: ScorroInput): ScorroInput {
  if (text.length > SCORRO_LIMIT) throw new Error("Scorro can read up to 4,194,304 characters in this build. Use Source for this file.");
  return Object.freeze({ id, revision, text });
}

/** The plain text coordinate system for Find and anchors, independent of the mounted DOM. */
export function plainText(node: Nodes): string {
  switch (node.type) {
    case "image":
    case "imageReference":
      return node.alt ?? "";
    case "definition":
    case "footnoteReference":
      return "";
    case "break":
      return "\n";
    default:
      if ("value" in node) return node.value;
      if (!("children" in node)) return "";
      if (node.children.length === 1) return plainText(node.children[0]);
      return node.children.map(plainText).join(childSeparator(node));
  }
}

export function childSeparator(node: Nodes): string {
  return node.type === "heading" || node.type === "paragraph" || node.type === "tableCell" ||
    node.type === "strong" || node.type === "emphasis" || node.type === "delete" ||
    node.type === "link" || node.type === "linkReference" ? "" : "\n";
}

const lines = new WeakMap<Paragraph, ProseLine>();

// The parser owns these decoded marks. Keep them private and materialize
// exact frozen mdast children only for consumers that walk the inline tree.
export function compactParagraph(input: string, line: ProseLine): Paragraph {
  const { offset, end, line: number } = line;
  let last = offset, row = number;
  for (let i = input.indexOf("\n", offset); i >= 0 && i < end; i = input.indexOf("\n", i + 1)) {
    last = i + 1;
    row++;
  }
  const position = Object.freeze({
    start: Object.freeze({ line: number, column: 1, offset }),
    end: Object.freeze({ line: row, column: end - last + 1, offset: end }),
  });
  let children: Paragraph["children"] | undefined;
  const paragraph: Paragraph = {
    type: "paragraph", position,
    get children() {
      if (!children) {
        const node = expandBlock(input, line);
        if (node.type !== "paragraph") throw Error("Invalid prose");
        freezeTree(node);
        children = node.children;
        lines.delete(paragraph);
      }
      return children;
    },
  };
  lines.set(paragraph, line);
  return Object.freeze(paragraph);
}

export function isCompact(node: Nodes) {
  return node.type === "paragraph" && lines.has(node);
}

export function visitParagraph(node: Paragraph, input: string, visit: (kind: "text" | "strong" | "emphasis" | "linkReference",
  value: string, identifier?: string, raw?: string) => void) {
  const line = lines.get(node);
  if (!line) return false;
  const { offset } = line;
  visitProse(line, (kind, from, to, start, end) => {
    const value = input.slice(offset + start, offset + end);
    if (kind === "linkReference") {
      const identifier = end === to - 1 ? value : input.slice(offset + end + 2, offset + to - 1).toLowerCase();
      visit(kind, value, identifier, input.slice(offset + from, offset + to));
    } else visit(kind, value);
  });
  return true;
}

// An unchanged original node has the same visible text at any block
// number. Sharing weak keys avoids copying the entire index on each edit.
const indices = new WeakMap<ScorroDocument, WeakMap<Nodes, string>>();
export function blockText(doc: ScorroDocument, block: number): string {
  const base = origins.get(doc);
  const node = originalNode(doc, base, block);
  if (!node) return "";
  let index = indices.get(doc);
  if (!index) {
    index = new WeakMap();
    indices.set(doc, index);
  }
  const cached = index.get(node);
  if (cached !== undefined) return cached;
  const line = node.type === "paragraph" && lines.get(node);
  let text = "";
  if (!line) text = plainText(node);
  else {
    // Compact originals always belong to the initial input.
    const source = base?.source ?? doc.input.text;
    visitProse(line, (_, _from, _to, start, end) => {
      text += source.slice(line.offset + start, line.offset + end);
    });
  }
  index.set(node, text);
  return text;
}

export function freezeTree(node: Nodes) {
  if ("children" in node) {
    // Loader table chunks arrive already frozen, including all descendants.
    if (node.type === "table") {
      for (const row of node.children) if (!Object.isFrozen(row)) freezeTree(row);
    } else node.children.forEach(freezeTree);
    Object.freeze(node.children);
  }
  if (node.type === "table" && node.align) Object.freeze(node.align);
  if (node.position) {
    Object.freeze(node.position.start);
    Object.freeze(node.position.end);
    Object.freeze(node.position);
  }
  Object.freeze(node);
}

// Pairs of [first, end) block indexes for runs accepted by proseRun.
const proseRuns = new WeakMap<ScorroDocument, readonly number[]>();

// Compact lines can reference links but never define them or contain
// footnotes or math. Documents from other parsers require a full walk.
export function indexRichBlocks(doc: ScorroDocument, visit: (node: Root["children"][number], block: number) => void) {
  const runs = proseRuns.get(doc);
  const blocks = doc.root.children;
  for (let block = 0, run = 0; block < blocks.length;) {
    if (runs && block === runs[run]) {
      block = runs[run + 1];
      run += 2;
    } else {
      visit(blocks[block], block);
      block++;
    }
  }
}

// Only original, fully verified models from this engine can bypass parsing.
// A structured clone loses the frozen tree and the private compact ranges.
const completeDocuments = new WeakSet<ScorroDocument>();

// Keep one original per block, never a chain of previous revisions. The
// source tree is frozen. Translate its nested positions only when requested.
interface Layout {
  nodes: Root["children"];
  offsets?: Int32Array;
  rows?: Int32Array;
  leaf?: { index: number; node: Paragraph; delta: number };
}

interface Origins extends Layout {
  source: string;
  at: (index: number) => Root["children"][number];
}
const origins = new WeakMap<ScorroDocument, Origins>();

function originalNode(doc: ScorroDocument, base: Origins | undefined, index: number) {
  if (base?.leaf && base.leaf.index === index) return base.leaf.node;
  return (base?.nodes ?? doc.root.children)[index];
}

function shiftAt(base: Layout, index: number) {
  const leaf = base.leaf;
  if (leaf?.index === index) return 0;
  return (base.offsets?.[index] ?? 0) + (leaf && index > leaf.index ? leaf.delta : 0);
}

export function blockCount(doc: ScorroDocument) {
  return (origins.get(doc)?.nodes ?? doc.root.children).length;
}

export function blockKind(doc: ScorroDocument, index: number) {
  return originalNode(doc, origins.get(doc), index).type;
}

export function blockAt(doc: ScorroDocument, index: number) {
  const base = origins.get(doc);
  return base ? base.at(index) : doc.root.children[index];
}

// Binary searches and layout bounds need only offsets. Translating an
// entire table because it straddles a midpoint can dominate an edit.
export function blockOffset(doc: ScorroDocument, index: number, edge: "start" | "end") {
  const base = origins.get(doc);
  const offset = originalNode(doc, base, index)?.position?.[edge].offset;
  return offset === undefined || !base ? offset : offset + shiftAt(base, index);
}

export function translated(node: Nodes, delta: number, rows: number, input: string): Nodes {
  const compact = node.type === "paragraph" && lines.get(node);
  if (compact) return compactParagraph(input, {
    ...compact, line: compact.line + rows, offset: compact.offset + delta, end: compact.end + delta,
  });
  const copy = { ...node };
  if (node.position) {
    const { start, end } = node.position;
    copy.position = Object.freeze({
      start: Object.freeze({ ...start, line: start.line + rows, offset: start.offset === undefined ? undefined : start.offset + delta }),
      end: Object.freeze({ ...end, line: end.line + rows, offset: end.offset === undefined ? undefined : end.offset + delta }),
    });
  }
  if ("children" in copy) {
    copy.children = copy.children.map(child => translated(child, delta, rows, input)) as typeof copy.children;
    Object.freeze(copy.children);
  }
  return Object.freeze(copy);
}

// Most revisions serve only the reader and indexed queries. Build the
// frozen mdast array on first public access, sharing memoized nodes with
// individual lookups. Never close over a previous document or its getters.
function revisedTree(layout: Layout, text: string, position: Root["position"]) {
  const { nodes, rows, leaf } = layout;
  let children: Root["children"] | undefined;
  const shifted = new Map<number, Root["children"][number]>();
  function at(i: number) {
    if (leaf?.index === i) return leaf.node;
    const shift = shiftAt(layout, i);
    // A probe just past EOF may still have a displacement after typing.
    if (!nodes[i] || (!shift && !rows?.[i])) return nodes[i];
    let node = shifted.get(i);
    if (!node) {
      node = translated(nodes[i], shift, rows?.[i] ?? 0, text) as Root["children"][number];
      shifted.set(i, node);
    }
    return node;
  }
  const root: Root = {
    type: "root",
    get children() {
      if (!children) {
        children = nodes.slice();
        for (let i = 0; i < nodes.length; i++) {
          if (i === leaf?.index) children[i] = leaf.node;
          else if (shiftAt(layout, i) || rows?.[i]) Object.defineProperty(children, i, { get: () => at(i) });
        }
        Object.freeze(children);
      }
      return children;
    },
    position,
  };
  return { root: Object.freeze(root), at };
}

export interface BlockEdit {
  first: number;
  remove: number;
  offset: number;
  line: number;
  lineDelta: number;
  fragment: ScorroDocument;
}

// Preserve sparse index entries as well as the ranges of verified prose.
// The replacement is ordinary mdast, so it does not join either prose run.
function spliceRuns(runs: readonly number[], first: number, remove: number, count: number) {
  const next: number[] = [];
  const end = first + remove, shift = count - remove;
  for (let i = 0; i < runs.length; i += 2) {
    const a = runs[i], b = runs[i + 1];
    if (a < first) next.push(a, Math.min(b, first));
    if (b > end) next.push(Math.max(a, end) + shift, b + shift);
  }
  return next;
}

export function replaceParagraph(previous: ScorroDocument, input: ScorroInput, index: number, paragraph: Paragraph) {
  return revise(previous, input, index, 1, [paragraph], 0);
}

export function replaceBlocks(previous: ScorroDocument, input: ScorroInput, edit: BlockEdit) {
  const { first, remove, fragment, offset, line, lineDelta } = edit;
  const added = fragment.root.children.map(node =>
    translated(node, offset, line - 1, input.text) as Root["children"][number]);
  return revise(previous, input, first, remove, added, lineDelta, edit);
}

function revise(previous: ScorroDocument, input: ScorroInput, index: number, remove: number,
  added: Root["children"], lineDelta: number, edit?: BlockEdit): ScorroDocument | undefined {
  const delta = input.text.length - previous.input.text.length;
  const root = previous.root, position = root.position;
  const count = blockCount(previous);
  const length = count - remove + added.length;
  if (!position || position.end.offset === undefined || length > 32768) return;
  const base = origins.get(previous);
  const original = base?.nodes ?? root.children;
  let layout: Layout;
  let removedHeading = false;
  // A typing burst changes one paragraph and one suffix displacement.
  // Keep just the latest replacement. Fold it into the next block splice
  // or change of paragraph without retaining a chain of documents.
  if (!edit && (!base?.leaf || base.leaf.index === index)) {
    layout = {
      nodes: original, offsets: base?.offsets, rows: base?.rows,
      leaf: { index, node: added[0] as Paragraph, delta: (base?.leaf?.delta ?? 0) + delta },
    };
  } else {
    const nodes = original.slice();
    if (base?.leaf) nodes[base.leaf.index] = base.leaf.node;
    removedHeading = nodes.splice(index, remove, ...added).some(node => node.type === "heading");
    const offsets = new Int32Array(length);
    const rows = lineDelta || base?.rows ? new Int32Array(length) : undefined;
    for (let i = 0; i < length; i++) {
      if (i >= index && i < index + added.length) continue;
      const suffix = i >= index;
      const old = suffix ? i + remove - added.length : i;
      offsets[i] = (base ? shiftAt(base, old) : 0) + (suffix ? delta : 0);
      const row = old === base?.leaf?.index ? 0 : base?.rows?.[old] ?? 0;
      if (rows) rows[i] = row + (suffix ? lineDelta : 0);
    }
    layout = { nodes, offsets, rows };
  }
  let column = position.end.column;
  // A range edit can leave the file's final newline outside its fragment.
  if (edit && index + remove === count) column = input.text.endsWith("\n") ? 1 : edit.fragment.root.position!.end.column;
  else if (!edit && position.end.line === added[0].position!.end.line) column += delta;
  const end = Object.freeze({ line: position.end.line + lineDelta, column, offset: position.end.offset + delta });
  const { root: updated, at } = revisedTree(layout, input.text, Object.freeze({ start: position.start, end }));
  // Only headings participate in slug allocation. A row edit leaves the
  // entire outline intact. Inserting prose can move later targets only.
  let headings = previous.headings;
  if (edit && (edit.fragment.headings.length || removedHeading)) {
    headings = outline(layout.nodes, true);
  } else if (added.length !== remove && headings.length && headings[headings.length - 1].block >= index) {
    const shift = added.length - remove;
    headings = Object.freeze(headings.map(h => h.block < index ? h : Object.freeze({ ...h, block: h.block + shift })));
  }
  const doc = Object.freeze({ input, root: updated, headings, partial: false });
  origins.set(doc, { ...layout, at, source: base?.source ?? previous.input.text });
  const runs = proseRuns.get(previous);
  if (runs) proseRuns.set(doc, edit ? spliceRuns(runs, index, remove, added.length) : runs);
  const cache = indices.get(previous);
  if (cache) indices.set(doc, cache);
  reviseSearch(previous, doc, index, remove, added.length);
  completeDocuments.add(doc);
  return doc;
}

export function requireComplete(source: ScorroDocument) {
  if (!completeDocuments.has(source)) throw new TypeError("Expected a complete document from this Scorro instance");
}

export function readingInput(source: ScorroInput | ScorroDocument) {
  if ("text" in source) return { input: source };
  requireComplete(source);
  return { input: source.input, prepared: source };
}

// Reuse the normalized title of each unchanged heading across edits.
// Allocate slugs in document order every time, including collisions.
const titles = new WeakMap<Nodes, { base: string; heading: ScorroHeading }>();

function outline(nodes: Root["children"], editing = false) {
  // GitHub-style slugs, reserving generated suffixes as well as literal ones.
  const taken = new Map<string, number>();
  const headings: ScorroHeading[] = [];
  nodes.forEach((node, block) => {
    if (node.type !== "heading") return;
    const saved = editing ? titles.get(node) : undefined;
    const title = saved?.heading.title ?? plainText(node).trim();
    const base = saved?.base ?? (title.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "").replace(/ /g, "-") || "section");
    let id = base;
    let next = taken.get(base) ?? 0;
    while (taken.has(id)) id = base + "-" + ++next;
    taken.set(base, next);
    if (id !== base) taken.set(id, 0);
    if (saved?.heading.id === id && saved.heading.block === block) {
      headings.push(saved.heading);
    } else {
      const heading = Object.freeze({ id, title, depth: node.depth, block });
      if (editing) titles.set(node, { base, heading });
      headings.push(heading);
    }
  });
  return Object.freeze(headings);
}

export function assemble(input: ScorroInput, root: Root, partial = false, prose?: readonly number[]): ScorroDocument {
  const headings = outline(root.children);
  Object.freeze(root.children);
  Object.freeze(root);
  const doc = Object.freeze({ input, root, headings, partial });
  if (prose?.length) proseRuns.set(doc, prose);
  if (!partial) completeDocuments.add(doc);
  return doc;
}

// Both parsers can receive speculative sections before late definitions
// have been verified. Keep their nodes and search ranges private until commit.
export function collectBlocks(input: ScorroInput) {
  const children: Root["children"] = [];
  const prose: number[] = [];
  return {
    reset() {
      children.length = prose.length = 0;
    },
    append(batch: ParsedBlock[]) {
      // The synchronous parser can deliver thousands of lines in one batch.
      // A hit at either end shouldn't force Find to flatten the entire run.
      const first = children.length;
      for (const block of batch) {
        if (block.type === "prose") {
          if (children.length > first && prose.at(-1) === children.length &&
              children.length - prose[prose.length - 2] < 128) prose[prose.length - 1]++;
          else prose.push(children.length, children.length + 1);
          if (!block.depth) {
            children.push(compactParagraph(input.text, block));
            continue;
          }
        }
        const node = expandBlock(input.text, block);
        freezeTree(node);
        children.push(node);
      }
    },
    finish(root: Root) {
      // The stream's root has no children. Freezing the assembled tree
      // recursively would eagerly materialize every compact paragraph.
      freezeTree(root);
      return assemble(input, { ...root, children }, false, prose);
    },
  };
}

export interface ScorroMatch {
  /** Index in root.children, including non-rendered definitions. */
  block: number;
  /** Half-open UTF-16 range within blockText(document, block). */
  start: number;
  end: number;
}

type DocumentMatch = ScorroMatch & Partial<Pick<ScorroInput, "id" | "revision">>;

/** Unbound matches are local to the supplied document. A reader match must
 * carry both components of its original revision identity. */
export function validMatch(doc: ScorroDocument, match: DocumentMatch) {
  const { block, start, end } = match;
  if (("id" in match || "revision" in match) &&
      (match.id !== doc.input.id || match.revision !== doc.input.revision)) return false;
  return !doc.partial && Number.isInteger(block) && !!blockAt(doc, block) &&
    Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end > start && end <= blockText(doc, block).length;
}

// GFM search text includes a separator between cells and rows. Those
// characters have no text nodes, so ordinary DOM offsets drift after cell 1.
const cells = new WeakMap<object, { offset: number; row: number; col: number }[]>();
/** Resolve a single text run in block or cell coordinates before touching a
 * renderer. A match across cells can be navigated to but has no single run. */
export function matchTarget(doc: ScorroDocument, match: DocumentMatch) {
  if (!validMatch(doc, match)) return;
  const { start, end } = match;
  const block = blockAt(doc, match.block);
  if (block.type === "table") {
    let entries = cells.get(block);
    if (!entries) {
      entries = [];
      let offset = 0;
      for (const [row, tr] of block.children.entries()) {
        for (const [col, td] of tr.children.entries()) {
          entries.push({ offset, row, col });
          offset += plainText(td).length + 1;
        }
      }
      cells.set(block, entries);
    }
    let low = 0, high = entries.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (entries[mid].offset <= start) low = mid + 1;
      else high = mid;
    }
    if (!low) return;
    const { row, col, offset } = entries[low - 1];
    const text = plainText(block.children[row].children[col]);
    if (end - offset > text.length) return;
    return { text, start: start - offset, end: end - offset, cell: { row, col } };
  }
  return { text: blockText(doc, match.block), start, end };
}

export function findMatches(doc: ScorroDocument, query: string, limit = 1000):
  { matches: ScorroMatch[]; truncated: boolean; tooLong?: boolean } {
  const matches: ScorroMatch[] = [];
  const needle = query.trim();
  if (!needle) return { matches, truncated: false };
  if (needle.length > SCORRO_QUERY_LIMIT) return { matches, truncated: true, tooLong: true };
  const pattern = new RegExp(needle.replace(/[.*+?^{}$()|[\]\\]/g, "\\$&"), "giu");
  // Resolve the snapshot's caches once per query. On edited documents
  // the original node includes any pending single-paragraph replacement.
  const base = origins.get(doc), index = indices.get(doc);
  function scan(block: number) {
    const text = index?.get(originalNode(doc, base, block)) ?? blockText(doc, block);
    // The final failed exec resets lastIndex for the next block. Avoid cloning
    // the same Unicode expression and allocating an iterator for each block.
    let m: RegExpExecArray | null;
    while ((m = pattern.exec(text))) {
      if (matches.length >= limit) return false;
      matches.push({ block, start: m.index, end: m.index + m[0].length });
    }
    return true;
  }
  const reused = resumeSearch(doc, needle, limit, scan, matches);
  if (reused) return reused;

  // In compact prose the only inline marks start after a space and end
  // before punctuation, a space or the end of the line. No escapes or
  // entities are decoded. Each letter/number run therefore occurs intact
  // in the source. Only reject a batch on absence, never accept a hit here.
  const runs = proseRuns.get(doc);
  const words = runs && needle.match(/[\p{L}\p{N}]{2,}/gu);
  const word = words?.reduce((a, b) => a.length >= b.length ? a : b);
  const required = word && new RegExp(word, "iu");
  // A recurring section title can contain the longest word in every
  // batch. Check one other word before materializing all its paragraphs.
  const other = words?.find(w => w !== word && w.length >= 4);
  const secondary = other && new RegExp(other, "iu");
  const blocks = base?.nodes ?? doc.root.children;
  for (let block = 0, run = 0; block < blocks.length; block++) {
    if (required && runs && block === runs[run]) {
      const end = runs[run + 1];
      run += 2;
      const startOffset = blockOffset(doc, block, "start")!;
      const endOffset = blockOffset(doc, end - 1, "end")!;
      const source = doc.input.text.slice(startOffset, endOffset);
      if (!required.test(source) || (secondary && !secondary.test(source))) {
        block = end - 1;
        continue;
      }
    }
    if (!scan(block)) return { matches, truncated: true };
  }
  if (completeDocuments.has(doc)) rememberSearch(doc, needle, matches);
  return { matches, truncated: !!doc.partial };
}
