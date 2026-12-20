import type { Nodes } from "mdast";
import { decodeString } from "micromark-util-decode-string";
import { blockText, childSeparator, plainText, type ScorroDocument, type ScorroMatch } from "./document";

export interface SourceRange {
  /** Half-open UTF-16 offsets in the original input, including frontmatter. */
  readonly start: number;
  readonly end: number;
}

export interface ScorroAnchor {
  readonly version: 1;
  readonly id: string;
  readonly revision: string;
  readonly kind: string;
  readonly path: readonly string[];
  readonly match: Readonly<ScorroMatch>;
  readonly ranges: readonly SourceRange[];
  readonly quote: string;
  readonly repeated: boolean;
  readonly before: string;
  readonly after: string;
  readonly source: string;
}

export type Resolution =
  | { status: "unchanged" | "moved"; match: ScorroMatch }
  | { status: "modified"; candidate: ScorroMatch }
  | { status: "ambiguous" | "missing" | "unavailable" | "unsupported" };

const MAX_QUOTE = 4096;
const CONTEXT = 64;

function boundary(text: string, point: number) {
  return Number.isInteger(point) && point >= 0 && point <= text.length &&
    !(point > 0 && /[\uD800-\uDBFF]/.test(text[point - 1]) && /[\uDC00-\uDFFF]/.test(text[point]));
}

// A character reference or escape is indivisible. Refuse a mapping if the
// reconstructed value doesn't match remark, e.g. stripped indentation.
function textRange(raw: string, value: string, start: number, end: number): SourceRange | undefined {
  const syntax = /\\[!-/:-@[-\x60{-~]|&(?:#(?:\d{1,7}|x[\da-f]{1,6})|[\da-z]{1,31});/gi;
  let from = start, to = end, delta = 0;
  for (const m of raw.matchAll(syntax)) {
    const i = m.index - delta;
    const decoded = decodeString(m[0]);
    const j = i + decoded.length;
    if ((i < start && start < j) || (i < end && end < j)) return;
    const extra = m[0].length - decoded.length;
    if (start >= j) from += extra;
    if (end >= j) to += extra;
    delta += extra;
  }
  if (decodeString(raw) === value) return { start: from, end: to };
}

function sourcePart(doc: ScorroDocument, node: Nodes, value: string, from: number, to: number): SourceRange | undefined {
  const start = node.position?.start.offset, end = node.position?.end.offset;
  if (start === undefined || end === undefined) return;
  const raw = doc.input.text.slice(start, end);
  if (raw === value) return { start: start + from, end: start + to };
  if (node.type === "text") {
    const decoded = textRange(raw, value, from, to);
    return decoded && { start: start + decoded.start, end: start + decoded.end };
  }
  if (node.type === "code" || node.type === "inlineCode") {
    const at = raw.indexOf(value);
    if (at !== -1 && at === raw.lastIndexOf(value)) return { start: start + at + from, end: start + at + to };
    // A fence's info string can itself contain the code. Never include it as a fallback.
    return;
  }
  if (node.type === "image" || node.type === "imageReference") {
    // Never pull an image destination into an anchor for its alternative text.
    if (!raw.startsWith("![" + value + "]")) return;
    return { start: start + 2 + from, end: start + 2 + to };
  }
  // Capture complete math expressions and hard breaks as one unit.
  if (!from && to === value.length) return { start, end };
}

/** Return only verified spans. Hidden syntax between text runs stays outside the selection. */
export function sourceRanges(doc: ScorroDocument, match: ScorroMatch): SourceRange[] | undefined {
  const { block, start, end } = match;
  const text = blockText(doc, block);
  if (doc.partial || !boundary(text, start) || !boundary(text, end) || end <= start) return;
  const ranges: SourceRange[] = [];
  let offset = 0;
  function visit(node: Nodes): boolean {
    if (offset >= end) return true;
    if ("children" in node) {
      const gap = childSeparator(node).length;
      return node.children.every((child, i) => {
        if (i) offset += gap;
        return visit(child);
      });
    }
    const value = plainText(node);
    const base = offset;
    offset += value.length;
    if (!value || offset <= start) return true;
    const span = sourcePart(doc, node, value, Math.max(0, start - base), Math.min(value.length, end - base));
    if (!span) return false;
    ranges.push(span);
    return true;
  }
  return visit(doc.root.children[block]) && ranges.length ? ranges : undefined;
}

/** Capture a selection from one block. No coordinates from screen layout are persisted. */
export function createAnchor(doc: ScorroDocument, selection: ScorroMatch): ScorroAnchor | undefined {
  const { block, start, end } = selection;
  if (end - start > MAX_QUOTE) return;
  const ranges = sourceRanges(doc, selection);
  if (!ranges || ranges.length > 256) return;
  const text = blockText(doc, block), quote = text.slice(start, end);
  if (!quote.trim()) return;
  const source = ranges.map(r => doc.input.text.slice(r.start, r.end)).join("");
  if (source.length > 2 * MAX_QUOTE) return;
  const path: string[] = [];
  for (const h of doc.headings) {
    if (h.block > block) break;
    path.length = h.depth - 1;
    path.push(h.title.slice(0, 160));
  }
  // If the selected copy disappears later, a surviving duplicate is not
  // evidence that the reader meant to annotate the surviving copy.
  const repeated = doc.root.children.some((_, i) => {
    const text = blockText(doc, i);
    const found = text.indexOf(quote);
    return found >= 0 && (i !== block || found !== start || text.indexOf(quote, start + 1) >= 0);
  });
  return Object.freeze({
    version: 1, id: doc.input.id, revision: doc.input.revision,
    kind: doc.root.children[block].type,
    path: Object.freeze(path.filter(Boolean)),
    match: Object.freeze({ block, start, end }),
    ranges: Object.freeze(ranges.map(r => Object.freeze(r))),
    quote, source, repeated,
    before: text.slice(Math.max(0, start - CONTEXT), start),
    after: text.slice(end, end + CONTEXT),
  });
}

// Offer a changed passage only for review. Use the exact surrounding text when
// present, or matching edges for an entire quoted paragraph with an edited middle.
function changed(text: string, a: ScorroAnchor, block: number): ScorroMatch | undefined {
  const whole = !a.before && !a.after;
  const edge = Math.min(20, Math.floor(a.quote.length / 3));
  const left = whole ? a.quote.slice(0, edge) : a.before;
  const right = whole ? a.quote.slice(-edge) : a.after;
  if (left.length + right.length < 12) return;
  const at = text.indexOf(left);
  if (at < 0 || (left && at !== text.lastIndexOf(left))) return;
  const start = at + left.length;
  const end = right ? text.indexOf(right, start) : text.length;
  if (end <= start || end - start > MAX_QUOTE || (right && end !== text.lastIndexOf(right))) return;
  return whole ? { block, start: at, end: end + right.length } : { block, start, end };
}

/** Same-revision offsets are authoritative only after evidence verification.
 * Across revisions even an exact quote cannot break a tie by document order. */
export function resolveAnchor(doc: ScorroDocument | undefined, a: ScorroAnchor): Resolution {
  if (a.version !== 1) return { status: "unsupported" };
  if (!doc || doc.partial || a.id !== doc.input.id) return { status: "unavailable" };
  const same = doc.input.revision === a.revision;
  let match: ScorroMatch | undefined, candidate: ScorroMatch | undefined;
  if (!a.quote || a.quote.length > MAX_QUOTE) return { status: "missing" };
  if (same) match = a.match;
  else {
    for (let block = 0; block < doc.root.children.length; block++) {
      const text = blockText(doc, block);
      const start = text.indexOf(a.quote);
      if (start >= 0) {
        if (a.repeated || match || candidate || text.indexOf(a.quote, start + 1) >= 0) return { status: "ambiguous" };
        match = { block, start, end: start + a.quote.length };
      }
      if (doc.root.children[block].type === a.kind) {
        const possible = changed(text, a, block);
        // An edited claim plus its original wording quoted elsewhere is a tie, in either order.
        if (possible && (start < 0 || possible.end <= start || possible.start >= start + a.quote.length)) {
          if (candidate || match) return { status: "ambiguous" };
          candidate = possible;
        }
      }
    }
  }
  if (!match) {
    return candidate ? { status: "modified", candidate } : { status: "missing" };
  }
  const located = createAnchor(doc, match);
  if (!located || located.quote !== a.quote) return { status: "missing" };
  if (located.kind !== a.kind || located.before !== a.before || located.after !== a.after || located.source !== a.source) {
    return { status: "modified", candidate: match };
  }
  const stationary = located.ranges.length === a.ranges.length &&
    located.ranges.every((r, i) => r.start === a.ranges[i].start && r.end === a.ranges[i].end);
  if (same && !stationary) return { status: "missing" };
  return { status: stationary ? "unchanged" : "moved", match };
}
