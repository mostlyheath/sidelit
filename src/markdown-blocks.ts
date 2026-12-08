// The rich editor's Markdown, written block by block. Writing a 256 KiB document in full takes over 100 ms, on every
// key press, because the draft comes only from a real editor transaction (invariant 2). Top-level blocks are
// immutable nodes, so each one's Markdown is kept by node, and a transaction writes only the blocks it made.
//
// remark joins top-level blocks with one blank line (`containerFlow` and `joinDefaults` in mdast-util-to-markdown):
// its other joins need a list or item parent, or indented code, which Crepe never writes, and Crepe adds no join of
// its own. Each block is handed the same `before` and `after`, so it is written the same wherever it stands, except:
// - A list remembers its bullet until a block that is not a list has been written (`bulletLastUsed`), and a list
//   written while it is remembered takes the other bullet or delimiter. So a list, or a block that can hold one,
//   straight after a list is written together with the blocks before it, back to one that cannot depend on them.
// - Milkdown's doc writer leaves out an empty paragraph at the end. That one is left out here too; one elsewhere
//   writes `<br />` on its own.
// A document holding a block the test has not driven, or a block whose Markdown cannot be found again in front of a
// plain paragraph, is written in full. tests/markdown-blocks*.test.ts hold this to a full write, byte for byte,
// after every transaction they drive.
import type { Node } from "@milkdown/kit/prose/model";

const LISTS = new Set(["bullet_list", "ordered_list"]);
// Top-level blocks the test drives through real transactions.
const KNOWN = new Set(["paragraph", "heading", "blockquote", "code_block", "hr", "bullet_list", "ordered_list", "table", "footnote_definition"]);
// Blocks that cannot hold a list, so are written the same after one.
const FLAT = new Set(["paragraph", "heading", "code_block", "hr", "table"]);
const SENTINEL = "Sentinel";
const AFTER = "\n\n" + SENTINEL + "\n";
// Past this many blocks not yet written, a full write is quicker; the rest are then written while the window is idle.
const COLD = 16;
const SLICE_MS = 8;

export interface BlockWriter {
  /** The Markdown the serializer gives, written block by block where that is known to give the same bytes. */
  write(doc: Node): string;
  /** Whether the last `write` was a full write. */
  readonly full: boolean;
  /** Writes the last block-by-block result in full, once. When they differ, returns the full write and turns off. */
  verify(): string | undefined;
  /** Every later `write` is a full write, and nothing written is kept. */
  off(): void;
}

// Top-level blocks in runs that are each written the same wherever they stand: [first, end) indexes.
function runsOf(doc: Node, count: number) {
  const runs: [number, number][] = [];
  for (let at = 0; at < count; at++) {
    const node = doc.child(at);
    if (!KNOWN.has(node.type.name)) return undefined;
    if (at && LISTS.has(doc.child(at - 1).type.name) && !FLAT.has(node.type.name)) runs[runs.length - 1][1] = at + 1;
    else runs.push([at, at + 1]);
  }
  return runs;
}

export function blockWriter(serializer: () => (doc: Node) => string, later: (work: () => void) => void = (work) => setTimeout(work)): BlockWriter {
  // By a run's first block: the run's blocks, and its Markdown as remark writes it between blank lines, or null when
  // that could not be found. Only for the serializer it was written with.
  let kept = new WeakMap<Node, { nodes: Node[]; out: string | null }>();
  let keptFor: unknown;
  const serialize = (doc: Node) => {
    const current = serializer();
    if (current !== keptFor) { kept = new WeakMap(); keptFor = current; }
    return current(doc);
  };
  let disabled = false, full = false, warming = false;
  let unchecked: { doc: Node; out: string } | undefined;
  let latest: Node | undefined;
  const has = (doc: Node, [from, to]: [number, number]) => {
    const run = kept.get(doc.child(from));
    return !!run && run.nodes.length === to - from && run.nodes.every((node, i) => node === doc.child(from + i));
  };
  const written = (doc: Node, [from, to]: [number, number]) => {
    const first = doc.child(from);
    if (has(doc, [from, to])) return kept.get(first)!.out;
    const nodes: Node[] = [];
    for (let at = from; at < to; at++) nodes.push(doc.child(at));
    const { schema } = doc.type;
    // Written in front of a plain paragraph, the run's Markdown is everything before the blank line ahead of it.
    const pair = serialize(doc.type.create(doc.attrs, [...nodes, schema.nodes.paragraph.create(null, schema.text(SENTINEL))]));
    const out = pair.endsWith(AFTER) && pair.length > AFTER.length ? pair.slice(0, -AFTER.length) : null;
    kept.set(first, { nodes, out });
    return out;
  };
  const end = (doc: Node) => {
    const last = doc.lastChild;
    return last?.type.name === "paragraph" && !last.content.size ? doc.childCount - 1 : doc.childCount;
  };
  const warm = () => {
    const start = performance.now();
    const doc = latest;
    const runs = doc && !disabled ? runsOf(doc, end(doc)) : undefined;
    let wrote = false;
    for (const run of runs ?? []) {
      if (has(doc!, run)) continue;
      // At least one run each time, so a slow scan cannot keep it from finishing.
      if (wrote && performance.now() - start > SLICE_MS) { later(warm); return; }
      written(doc!, run);
      wrote = true;
    }
    warming = false;
    latest = undefined;
  };
  const cached = (doc: Node) => {
    if (disabled) return undefined;
    if (serializer() !== keptFor) { kept = new WeakMap(); keptFor = serializer(); }
    // Warming follows the document as it is edited, not the one that started it.
    if (warming) latest = doc;
    const count = end(doc);
    const runs = count ? runsOf(doc, count) : undefined;
    if (!runs) return undefined;
    let cold = 0;
    for (const run of runs) if (!has(doc, run)) cold += run[1] - run[0];
    if (cold > COLD) {
      latest = doc;
      if (!warming) { warming = true; later(warm); }
      return undefined;
    }
    const parts: string[] = [];
    for (const run of runs) {
      const out = written(doc, run);
      if (out === null) return undefined;
      parts.push(out);
    }
    const text = parts.join("\n\n");
    const last = text.charCodeAt(text.length - 1);
    return last !== 10 && last !== 13 ? text + "\n" : text;
  };
  return {
    write(doc) {
      const out = cached(doc);
      full = out === undefined;
      unchecked = out === undefined ? undefined : { doc, out };
      return out ?? serialize(doc);
    },
    get full() { return full; },
    verify() {
      const last = unchecked;
      unchecked = undefined;
      if (!last || disabled) return undefined;
      const out = serialize(last.doc);
      if (out === last.out) return undefined;
      this.off();
      return out;
    },
    off() { disabled = true; kept = new WeakMap(); unchecked = undefined; latest = undefined; },
  };
}

// Before a draft is written to disk, the rich editor showing it, if one is, checks that the draft it last wrote block
// by block matches a full write, and corrects the draft if not (Rich.tsx). Registered by path while it is mounted.
const checks = new Map<string, () => void>();
export function checkBeforeWrite(path: string, check: () => void) {
  checks.set(path, check);
  return () => { if (checks.get(path) === check) checks.delete(path); };
}
export function checkDraft(path: string) {
  checks.get(path)?.();
}
