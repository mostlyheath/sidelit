import type { Nodes } from "mdast";
import { decodeString } from "micromark-util-decode-string";
import { searchBlocks } from "./anchor-search";
import { blockAt, blockCount, blockKind, blockOffset, blockText, childSeparator, plainText, SCORRO_LIMIT,
  type ScorroDocument, type ScorroMatch } from "./document";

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

// A soft wrap in a block quote can merge two lines into one text leaf.
// Only strip continuation markers when the entire leaf round-trips.
function quoteLines(raw: string, value: string) {
  if (!raw.includes("\n> ") || decodeString(raw) === value) return;
  const body = raw.replaceAll("\n> ", "\n");
  if (decodeString(body) === value) return body;
}

// GFM consumes the slash in an escaped table pipe even inside inline code.
// Verify the entire decoded value before using this boundary map.
function pipeCode(raw: string, value: string) {
  if (!raw.startsWith("`") || !raw.endsWith("`") || !raw.includes("\\|")) return;
  const body = raw.slice(1, -1);
  if (body.includes("`") || body.replaceAll("\\|", "|") !== value) return;
  const points = [1];
  for (let i = 0; i < body.length; i++) {
    if (body[i] === "\\" && body[i + 1] === "|") i++;
    points.push(i + 2);
  }
  return points;
}

// A literal backtick can also occur in both delimiters. Only use
// the exact body or the body with one unit of padding on either side.
function inlineOffset(raw: string, value: string) {
  const ticks = /^`+/.exec(raw)?.[0];
  if (!ticks || !raw.endsWith(ticks)) return;
  const body = raw.slice(ticks.length, -ticks.length);
  if (body === value) return ticks.length;
  const left = /^(?: |\r?\n)/.exec(body)?.[0], right = /(?: |\r?\n)$/.exec(body)?.[0];
  if (left && right && body.slice(left.length, -right.length) === value) return ticks.length + left.length;
}

// A multiline code block or wrapped text leaf can lose a different
// container prefix on each line. Compare the corresponding physical line
// with its complete visible suffix. Never look for a hit in the info string.
function lineShift(raw: string, value: string, code: boolean, from: number, to: number, reverse = false) {
  const fenced = code && /^(?:`{3}|~{3})/.test(raw);
  let source = fenced ? raw.indexOf("\n") + 1 : 0, visible = 0;
  if (fenced && !source) return;
  while (visible < value.length) {
    const nl = value.indexOf("\n", visible);
    const end = nl < 0 ? value.length : nl;
    const stop = raw.indexOf("\n", source);
    if (nl >= 0 && stop < 0) return;
    if (from >= (reverse ? source : visible) && to <= (reverse ? (stop < 0 ? raw.length : stop) : end)) {
      let line = raw.slice(source, stop < 0 ? raw.length : stop);
      if (nl < 0 && fenced) line = line.replace(/\r$/, "");
      const body = value.slice(visible, end);
      const prefix = line.length - body.length;
      if (prefix < 0 || !line.endsWith(body) || !/^[> \t]*$/.test(line.slice(0, prefix))) return;
      if (reverse && (from < source + prefix || to > source + line.length)) return;
      return source + prefix - visible;
    }
    if (nl < 0 || stop < 0) return;
    source = stop + 1;
    visible = nl + 1;
  }
}

function sourcePart(doc: ScorroDocument, node: Nodes, value: string, from: number, to: number): SourceRange | undefined {
  const start = node.position?.start.offset, end = node.position?.end.offset;
  if (start === undefined || end === undefined) return;
  const raw = doc.input.text.slice(start, end);
  if (raw === value) return { start: start + from, end: start + to };
  if (node.type === "text") {
    const body = quoteLines(raw, value);
    const decoded = textRange(body ?? raw, value, from, to);
    if (!decoded) {
      if (!raw.includes("\n")) return;
      const shift = lineShift(raw, value, false, from, to);
      if (shift !== undefined) return { start: start + shift + from, end: start + shift + to };
      return;
    }
    if (body === undefined) return { start: start + decoded.start, end: start + decoded.end };
    let shift = 0;
    for (const m of raw.matchAll(/\n> /g)) {
      const at = m.index - shift + 1;
      if (at > decoded.start) {
        if (at < decoded.end) return;
        break;
      }
      shift += 2;
    }
    return { start: start + shift + decoded.start, end: start + shift + decoded.end };
  }
  if (node.type === "code" || node.type === "inlineCode") {
    const points = node.type === "inlineCode" && pipeCode(raw, value);
    if (points) return { start: start + points[from], end: start + points[to] };
    if (node.type === "inlineCode") {
      const offset = inlineOffset(raw, value);
      if (offset !== undefined) return { start: start + offset + from, end: start + offset + to };
    }
    const at = raw.indexOf(value);
    if (at === -1 && node.type === "code") {
      const shift = lineShift(raw, value, true, from, to);
      if (shift !== undefined) return { start: start + shift + from, end: start + shift + to };
    }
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

/** Resolve a literal source hit to a visible text run. Visit each leaf once,
 * even when a long code block or paragraph repeats the same word. */
export function matchSourceText(doc: ScorroDocument, { start, end }: SourceRange): ScorroMatch | undefined {
  if (doc.partial || end <= start || !boundary(doc.input.text, start) || !boundary(doc.input.text, end)) return;
  const count = blockCount(doc);
  let block = 0;
  while (block < count && ((blockOffset(doc, block, "start") ?? Infinity) > start ||
      (blockOffset(doc, block, "end") ?? 0) < end)) block++;
  if (block === count) return;
  const text = doc.input.text.slice(start, end);
  let offset = 0;
  function visit(node: Nodes): ScorroMatch | undefined {
    if ("children" in node) {
      const gap = childSeparator(node).length;
      for (const child of node.children) {
        const hit = visit(child);
        if (hit) return hit;
        offset += gap;
      }
      offset -= node.children.length ? gap : 0;
      return;
    }
    const value = plainText(node);
    const base = offset;
    offset += value.length;
    const from = node.position?.start.offset, to = node.position?.end.offset;
    if (!value || from === undefined || to === undefined || start < from || end > to) return;
    const raw = doc.input.text.slice(from, to);
    const points = node.type === "inlineCode" && pipeCode(raw, value);
    let index = start - from;
    if (points) index = points.indexOf(index);
    else if (node.type === "inlineCode") index -= inlineOffset(raw, value) ?? raw.indexOf(value);
    else if ((node.type === "text" || node.type === "code") && raw.includes("\n") && !raw.includes(value) &&
        (node.type === "code" || (quoteLines(raw, value) === undefined && decodeString(raw) !== value))) {
      const shift = lineShift(raw, value, node.type === "code", index, end - from, true);
      if (shift === undefined) return;
      index -= shift;
    } else if (raw !== value && node.type === "text") {
      const prefix = raw.slice(0, index);
      index = decodeString(quoteLines(raw, value) === undefined ? prefix : prefix.replaceAll("\n> ", "\n")).length;
    } else if (raw !== value) index -= raw.indexOf(value);
    if (index < 0 || !value.startsWith(text, index)) return;
    const span = sourcePart(doc, node, value, index, index + text.length);
    if (span?.start === start && span.end === end) {
      return { block, start: base + index, end: base + index + text.length };
    }
  }
  return visit(blockAt(doc, block));
}

/** Return only verified spans. Hidden syntax between text runs stays outside the selection. */
export function sourceRanges(doc: ScorroDocument, match: ScorroMatch): SourceRange[] | undefined {
  const { block, start, end } = match;
  if (!Number.isInteger(block) || block < 0 || block >= blockCount(doc)) return;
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
  return visit(blockAt(doc, block)) && ranges.length ? ranges : undefined;
}

export type AnchorReadResult =
  | { status: "ok"; anchor: ScorroAnchor }
  | { status: "unsupported"; version: number }
  | { status: "invalid" };

function validOffset(n: number) {
  return Number.isInteger(n) && n >= 0 && n <= SCORRO_LIMIT;
}

function identity(s: string) {
  return typeof s === "string" && s.length <= 4096 && !!s.trim();
}

function valid(a: ScorroAnchor): boolean {
  if (!identity(a.id) || !identity(a.revision) ||
      typeof a.kind !== "string" || !a.kind || a.kind.length > 64 ||
      typeof a.quote !== "string" || a.quote.length > MAX_QUOTE || !a.quote.trim() ||
      typeof a.before !== "string" || a.before.length > CONTEXT ||
      typeof a.after !== "string" || a.after.length > CONTEXT ||
      typeof a.source !== "string" || a.source.length > 2 * MAX_QUOTE ||
      typeof a.repeated !== "boolean" ||
      !Array.isArray(a.path) || a.path.length > 6 ||
      !Array.isArray(a.ranges) || !a.ranges.length || a.ranges.length > 256) return false;
  for (const s of a.path) if (typeof s !== "string" || s.length > 160) return false;
  const m = a.match;
  if (!m || !validOffset(m.block) || !validOffset(m.start) || !validOffset(m.end) ||
      m.end - m.start !== a.quote.length || a.before.length > m.start ||
      (a.before.length !== m.start && a.before.length < CONTEXT - 1)) return false;
  let last = 0, length = 0;
  for (const r of a.ranges) {
    if (!r || !validOffset(r.start) || !validOffset(r.end) || r.start < last || r.start >= r.end) return false;
    last = r.end;
    length += r.end - r.start;
  }
  return length === a.source.length;
}

// A short slice can keep a whole closed revision alive in V8. Rebuild
// bounded excerpts from UTF-16 units without normalizing their contents.
function detached(text: string) {
  return text.split("").join("");
}

function freezeAnchor(a: ScorroAnchor): ScorroAnchor {
  const { block, start, end } = a.match;
  return Object.freeze({
    version: 1, id: detached(a.id), revision: detached(a.revision), kind: detached(a.kind),
    path: Object.freeze(a.path.map(detached)), match: Object.freeze({ block, start, end }),
    ranges: Object.freeze(a.ranges.map(({ start, end }) => Object.freeze({ start, end }))),
    quote: detached(a.quote), source: detached(a.source), repeated: a.repeated,
    before: detached(a.before), after: detached(a.after),
  });
}

function checkAnchor(value: unknown): AnchorReadResult {
  if (!value || typeof value !== "object" || !("version" in value) ||
      typeof value.version !== "number" || !Number.isSafeInteger(value.version) || value.version < 1) {
    return { status: "invalid" };
  }
  if (value.version !== 1) return { status: "unsupported", version: value.version };
  const a = value as ScorroAnchor;
  return valid(a) ? { status: "ok", anchor: a } : { status: "invalid" };
}

/** Decode a parsed JSON value. Keep the original record for round trips and future versions. */
export function readAnchor(value: unknown): AnchorReadResult {
  const result = checkAnchor(value);
  return result.status === "ok" ? { status: "ok", anchor: freezeAnchor(result.anchor) } : result;
}

// Clip context on scalar boundaries without extending the storage bound.
function clip(text: string, start: number, end: number) {
  return text.slice(start, end).replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, "");
}

// Parent links avoid rescanning every preceding sibling for each annotation.
const parents = new WeakMap<ScorroDocument, Int32Array>();
function headingPath(doc: ScorroDocument, block: number): string[] {
  let parent = parents.get(doc);
  if (!parent) {
    parent = new Int32Array(doc.headings.length);
    for (let i = 0; i < doc.headings.length; i++) {
      let p = i - 1;
      while (p >= 0 && doc.headings[p].depth >= doc.headings[i].depth) p = parent[p];
      parent[i] = p;
    }
    parents.set(doc, parent);
  }
  let lo = 0, hi = doc.headings.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (doc.headings[mid].block <= block) lo = mid + 1;
    else hi = mid;
  }
  const path: string[] = [];
  for (let i = lo - 1; i >= 0; i = parent[i]) {
    const h = doc.headings[i];
    if (h.title) path.unshift(clip(h.title, 0, 160));
  }
  return path;
}

function evidence(doc: ScorroDocument, match: ScorroMatch) {
  const { block, start, end } = match;
  if (end - start > MAX_QUOTE) return;
  const ranges = sourceRanges(doc, match);
  if (!ranges || ranges.length > 256) return;
  const text = blockText(doc, block), quote = text.slice(start, end);
  if (!quote.trim()) return;
  const source = ranges.map(r => doc.input.text.slice(r.start, r.end)).join("");
  if (source.length > 2 * MAX_QUOTE) return;
  return {
    kind: blockKind(doc, block), path: headingPath(doc, block),
    match, ranges, quote, source,
    before: clip(text, Math.max(0, start - CONTEXT), start),
    after: clip(text, end, end + CONTEXT),
  };
}

/** Capture a selection from one block. No coordinates from screen layout are persisted. */
export function createAnchor(doc: ScorroDocument, selection: ScorroMatch): ScorroAnchor | undefined {
  const { id, revision } = doc.input;
  if (!identity(id) || !identity(revision)) return;
  const located = evidence(doc, selection);
  if (!located) return;
  // Losing the selected copy must never transfer a note to a surviving copy.
  let repeated = false;
  for (let i = 0, count = blockCount(doc); i < count; i++) {
    const text = blockText(doc, i);
    const found = text.indexOf(located.quote);
    if (found >= 0 && (i !== selection.block || found !== selection.start ||
        text.indexOf(located.quote, found + 1) >= 0)) {
      repeated = true;
      break;
    }
  }
  return freezeAnchor({ ...located, id, revision, version: 1, repeated });
}

export type AnchorReason =
  | "invalid" | "version" | "document" | "partial" | "not-found" | "unmapped"
  | "repeated" | "multiple" | "range" | "quote" | "context" | "source" | "kind" | "heading";

export interface AnchorInspection {
  readonly resolution: Resolution;
  readonly reasons: readonly AnchorReason[];
  /** At most two source-verified coordinates, in document order. */
  readonly candidates: readonly ScorroMatch[];
}

function refusal(status: "missing" | "ambiguous" | "unsupported" | "unavailable", reason: AnchorReason): AnchorInspection {
  return { resolution: { status }, reasons: [reason], candidates: [] };
}

function verify(doc: ScorroDocument, a: ScorroAnchor, match: ScorroMatch): AnchorInspection {
  const located = evidence(doc, match);
  if (!located) return refusal("missing", "unmapped");
  const stationary = located.ranges.length === a.ranges.length &&
    located.ranges.every((r, i) => r.start === a.ranges[i].start && r.end === a.ranges[i].end);
  const reasons: AnchorReason[] = [];
  if (located.kind !== a.kind) reasons.push("kind");
  if (located.quote !== a.quote) reasons.push("quote");
  if (located.before !== a.before || located.after !== a.after) reasons.push("context");
  if (located.source !== a.source) reasons.push("source");
  // An intact paragraph can move deeper into its original section.
  const nestedMove = !stationary && a.path.length && located.path.length > a.path.length &&
    !a.before && !a.after && !located.before && !located.after;
  if ((!nestedMove && located.path.length !== a.path.length) ||
      a.path.some((s, i) => located.path[i] !== s)) reasons.push("heading");
  if (!stationary) reasons.push("range");
  if (a.revision === doc.input.revision && reasons.length) {
    return { resolution: { status: "missing" }, reasons, candidates: [] };
  }
  const changed = reasons.some(r => r !== "range");
  const resolution: Resolution = changed ? { status: "modified", candidate: match } :
    { status: stationary ? "unchanged" : "moved", match };
  return { resolution, reasons, candidates: [match] };
}

interface Edit {
  left: string;
  right: string;
  whole: boolean;
}

function editPattern(a: ScorroAnchor): Edit | undefined {
  const formula = a.kind === "math" || a.source === "$" + a.quote + "$";
  if (a.before || a.after) {
    if (!formula && a.before.length + a.after.length < 12) return;
    return { left: a.before, right: a.after, whole: false };
  }
  const edge = Math.min(20, Math.floor(a.quote.length / 3));
  // A short equation or a final number can lack one of the usual edges.
  // Preserve the literal text around that value, including operators.
  const number = /\d+(?:\.\d+)?/.exec(a.quote);
  if (number && (number.index < edge || number.index + number[0].length > a.quote.length - edge || edge < 6)) {
    const left = a.quote.slice(0, number.index), right = a.quote.slice(number.index + number[0].length);
    if ((left + right).trim().length >= (formula ? 2 : 12)) return { left, right, whole: true };
  }
  if (edge >= 6) return { left: a.quote.slice(0, edge), right: a.quote.slice(-edge), whole: true };
}

interface Search {
  doc: ScorroDocument;
  anchor: ScorroAnchor;
  edit?: Edit;
  hits: ScorroMatch[];
}

function triggers({ anchor, edit }: Search): string[] {
  if (!edit) return [anchor.quote];
  const needle = edit.left.length >= edit.right.length ? edit.left : edit.right;
  return anchor.quote.includes(needle) ? [needle] : [needle, anchor.quote];
}

function scan({ doc, anchor, edit, hits }: Search, block: number, text: string) {
  if (hits.length >= 2) return;
  const first = text.indexOf(anchor.quote);
  const second = first < 0 ? -1 : text.indexOf(anchor.quote, first + 1);
  if (first >= 0) hits.push({ block, start: first, end: first + anchor.quote.length });
  if (hits.length >= 2) return;
  if (second >= 0) {
    hits.push({ block, start: second, end: second + anchor.quote.length });
    return;
  }
  if (!edit || blockKind(doc, block) !== anchor.kind) return;
  const { left, right, whole } = edit;
  // Several left contexts can precede a distant right one. Advance each
  // delimiter monotonically, including on adversarial repeated input.
  let to = right ? -1 : text.length;
  for (let at = text.indexOf(left); at >= 0; at = text.indexOf(left, at + 1)) {
    const from = at + left.length;
    if (from > to) to = text.indexOf(right, from);
    if (to < 0) break;
    const start = whole ? at : from, end = whole ? to + right.length : to;
    if (end > start && end - start <= MAX_QUOTE) {
      const candidate = { block, start, end };
      if (first >= 0 && start < first + anchor.quote.length && end > first) {
        // Prefer the whole edited value for review over a matching fragment.
        if (start <= first && end >= first + anchor.quote.length) hits[hits.length - 1] = candidate;
      } else {
        hits.push(candidate);
        if (hits.length >= 2) break;
      }
    }
    if (!left) break;
  }
}

function finish({ doc, anchor, hits }: Search): AnchorInspection {
  if (!hits.length) return refusal("missing", "not-found");
  if (anchor.repeated || hits.length > 1) {
    const result = refusal("ambiguous", anchor.repeated ? "repeated" : "multiple");
    return { ...result, candidates: hits.filter(m => evidence(doc, m))
      .sort((a, b) => a.block - b.block || a.start - b.start) };
  }
  return verify(doc, anchor, hits[0]);
}

function prepare(doc: ScorroDocument | undefined, anchor: ScorroAnchor): AnchorInspection | Search {
  const checked = checkAnchor(anchor);
  if (checked.status === "unsupported") return refusal("unsupported", "version");
  if (checked.status === "invalid") return refusal("missing", "invalid");
  if (!doc || anchor.id !== doc.input.id || !identity(doc.input.revision)) return refusal("unavailable", "document");
  if (doc.partial) return refusal("unavailable", "partial");
  if (anchor.revision === doc.input.revision) {
    const { block, start, end } = anchor.match;
    return verify(doc, anchor, { block, start, end });
  }
  return { doc, anchor, hits: [], edit: editPattern(anchor) };
}

/** Show why a match needs review without duplicating source text. */
export function inspectAnchor(doc: ScorroDocument | undefined, anchor: ScorroAnchor): AnchorInspection {
  const attempt = prepare(doc, anchor);
  if ("resolution" in attempt) return attempt;
  for (let block = 0, count = blockCount(attempt.doc); block < count && attempt.hits.length < 2; block++) {
    scan(attempt, block, blockText(attempt.doc, block));
  }
  return finish(attempt);
}

export function resolveAnchor(doc: ScorroDocument | undefined, anchor: ScorroAnchor): Resolution {
  return inspectAnchor(doc, anchor).resolution;
}

/** Resolve many independent passages in input order. Bound the temporary
 * search index even for a host with a very large collection of notes. */
export function resolveAnchors(doc: ScorroDocument | undefined, anchors: readonly ScorroAnchor[]): Resolution[] {
  if (!doc) return anchors.map(anchor => resolveAnchor(doc, anchor));
  const results = new Array<Resolution>(anchors.length);
  for (let base = 0; base < anchors.length; base += 512) {
    const searches: Search[] = [], indexes: number[] = [];
    for (let i = base; i < Math.min(base + 512, anchors.length); i++) {
      const attempt = prepare(doc, anchors[i]);
      if ("resolution" in attempt) results[i] = attempt.resolution;
      else {
        searches.push(attempt);
        indexes.push(i);
      }
    }
    searchBlocks(doc, searches.map(triggers), (i, block, text) => scan(searches[i], block, text));
    searches.forEach((search, i) => results[indexes[i]] = finish(search).resolution);
  }
  return results;
}
