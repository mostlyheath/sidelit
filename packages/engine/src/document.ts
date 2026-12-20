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

export function assemble(input: ScorroInput, root: Root, partial = false): ScorroDocument {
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
  return Object.freeze({ input, root, headings: Object.freeze(headings), partial });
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
  for (let block = 0; block < doc.root.children.length; block++) {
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
