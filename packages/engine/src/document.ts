import type { Nodes, Root } from "mdast";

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
      return node.children.map(plainText).join(childSeparator(node));
  }
}

export function childSeparator(node: Nodes): string {
  return node.type === "heading" || node.type === "paragraph" || node.type === "tableCell" ||
    node.type === "strong" || node.type === "emphasis" || node.type === "delete" ||
    node.type === "link" || node.type === "linkReference" ? "" : "\n";
}

// A WeakMap keeps repeated searches cheap, without retaining a closed document.
const indices = new WeakMap<ScorroDocument, string[]>();
export function blockText(doc: ScorroDocument, block: number): string {
  const node = doc.root.children[block];
  if (!node) return "";
  let index = indices.get(doc);
  if (!index) {
    index = [];
    indices.set(doc, index);
  }
  return index[block] ??= plainText(node);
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

export function assemble(input: ScorroInput, root: Root, partial = false, prose?: readonly number[]): ScorroDocument {
  // GitHub-style slugs, reserving generated suffixes as well as literal ones.
  const taken = new Map<string, number>();
  const headings: ScorroHeading[] = [];
  root.children.forEach((node, block) => {
    if (node.type !== "heading") return;
    const title = plainText(node).trim();
    const base = title.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "").replace(/ /g, "-") || "section";
    let id = base;
    let next = taken.get(base) ?? 0;
    while (taken.has(id)) id = base + "-" + ++next;
    taken.set(base, next);
    if (id !== base) taken.set(id, 0);
    headings.push(Object.freeze({ id, title, depth: node.depth, block }));
  });
  Object.freeze(root.children);
  Object.freeze(root);
  const doc = Object.freeze({ input, root, headings: Object.freeze(headings), partial });
  if (prose?.length) proseRuns.set(doc, prose);
  return doc;
}

export interface ScorroMatch {
  /** Index in root.children, including non-rendered definitions. */
  block: number;
  /** Half-open UTF-16 range within blockText(document, block). */
  start: number;
  end: number;
}

export function findMatches(doc: ScorroDocument, query: string, limit = 1000) {
  const matches: ScorroMatch[] = [];
  const needle = query.trim();
  if (!needle) return { matches, truncated: false };
  if (needle.length > SCORRO_QUERY_LIMIT) return { matches, truncated: true, tooLong: true };
  const pattern = new RegExp(needle.replace(/[.*+?^{}$()|[\]\\]/g, "\\$&"), "giu");
  // In compact prose the only inline marks start after a space and end
  // before punctuation, a space or the end of the line. No escapes or
  // entities are decoded. Each letter/number run therefore occurs intact
  // in the source. Only reject a batch on absence, never accept a hit here.
  const runs = proseRuns.get(doc);
  const word = runs && needle.match(/[\p{L}\p{N}]{2,}/gu)?.reduce((a, b) => a.length >= b.length ? a : b);
  const required = word && new RegExp(word, "iu");
  const blocks = doc.root.children;
  for (let block = 0, run = 0; block < blocks.length; block++) {
    if (required && runs && block === runs[run]) {
      const end = runs[run + 1];
      run += 2;
      const startOffset = blocks[block].position!.start.offset!;
      const endOffset = blocks[end - 1].position!.end.offset!;
      if (!required.test(doc.input.text.slice(startOffset, endOffset))) {
        block = end - 1;
        continue;
      }
    }
    const text = blockText(doc, block);
    // The final failed exec resets lastIndex for the next block. Avoid cloning
    // the same Unicode expression and allocating an iterator for each block.
    let m: RegExpExecArray | null;
    while ((m = pattern.exec(text))) {
      if (matches.length >= limit) return { matches, truncated: true };
      matches.push({ block, start: m.index, end: m.index + m[0].length });
    }
  }
  return { matches, truncated: !!doc.partial };
}
