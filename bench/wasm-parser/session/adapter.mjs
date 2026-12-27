// Only the trial build redirects reader.ts's imports to these hooks.
// All mounting, DOM ownership checks and revision publication stay in Scorro.
import * as documents from "../../../packages/engine/src/document.ts";
import * as incremental from "../../../packages/engine/src/incremental.ts";
import { rowFragment } from "../../../packages/engine/src/row-fragment.ts";
import { decode } from "../../../packages/engine/wasm/model.mjs";
import { wasm, rust, buffers } from "./wasm.mjs";
export * from "../../../packages/engine/src/document.ts";
export * from "../../../packages/engine/src/incremental.ts";

const staged = new WeakMap();
const sessions = new WeakMap();
const query = "ab";

export function planEdit(previous, input) {
  const patch = staged.get(previous);
  if (!patch || patch.input.text !== input.text || patch.input.id !== input.id ||
      patch.input.revision !== input.revision) return incremental.planEdit(previous, input);
  const { first, remove, offset, line, lineDelta, source, root } = patch;
  const old = documents.blockAt(previous, first);
  const node = root.children[0];
  // Preserve native ranges inside the same unformatted text node.
  if (!lineDelta && remove === 1 && root.children.length === 1 &&
      old.type === "paragraph" && node.type === "paragraph" &&
      old.children.length === 1 && node.children.length === 1 &&
      old.children[0].type === "text" && node.children[0].type === "text") {
    const paragraph = documents.translated(node, offset, line - 1, input.text);
    const doc = documents.replaceParagraph(previous, input, first, paragraph);
    patch.doc = doc;
    if (doc) return { doc, block: first, child: 0, before: old.children[0].value, after: node.children[0].value };
  }
  return { first, remove, offset, line, lineDelta, source, root };
}

// A rejected fragment or retired DOM can cause reader.update to reopen
// even after planning succeeds. Only its exact published model owns our hits.
export function finishBlocks(previous, input, plan, fragment) {
  const result = incremental.finishBlocks(previous, input, plan, fragment);
  const patch = staged.get(previous);
  if (patch && plan.root === patch.root) patch.doc = result?.doc;
  return result;
}

export function simpleFragment(previous, plan) {
  if (!plan.root) return incremental.simpleFragment(previous, plan);
  // The reader validates table boundaries before reusing any mounted row.
  const rows = plan.remove === 1 && plan.root.children[0]?.type === "list" &&
    rowFragment(previous, plan.first, plan.source);
  if (rows) return rows;
  documents.freezeTree(plan.root);
  return documents.assemble(plan.source, plan.root);
}

export function findMatches(doc, needle, limit) {
  const session = sessions.get(doc);
  if (!session || needle !== query || limit !== undefined)
    return documents.findMatches(doc, needle, limit);
  const data = session.hits();
  if (!data) return documents.findMatches(doc, needle, limit);
  const matches = [];
  for (let i = 0; i < data.length; i += session.stride) {
    matches.push({ block: data[i], start: data[i + 1], end: data[i + 2] });
  }
  session.searches++;
  return { matches, truncated: false };
}

function patchFor(w, revision, previous, cache) {
  const size = w.session_patch(revision);
  if (size < 10) return;
  const words = new Uint32Array(w.memory.buffer, w.nodes(), size);
  const [first, remove, offset, oldEnd, end, delta] = words;
  const old = documents.blockAt(previous, first);
  if (old?.position?.start.offset !== offset ||
      documents.blockOffset(previous, first + remove - 1, "end") !== oldEnd) return;
  const raw = String.fromCharCode(...new Uint16Array(w.memory.buffer, w.session_source() + 2 * offset, end - offset));
  const root = decode(raw, words.subarray(6));
  return assemblePatch(revision, previous, cache, first, remove, offset, oldEnd, raw, root, delta);
}

function assemblePatch(revision, previous, cache, first, remove, offset, oldEnd, raw, root, delta) {
  if (root.children.some(n => n.position.start.column !== 1 || !incremental.isLocalBlock(n, raw))) return;
  // Mirror the reader's boundary checks before publishing a new search
  // index. Reopening can change block counts outside the parsed region.
  const after = first + remove;
  if (first && root.children[0].type === "code" && /^[ \t]/.test(raw) &&
      ["list", "code"].includes(documents.blockKind(previous, first - 1))) return;
  if (after < documents.blockCount(previous) && documents.blockKind(previous, after) === "code" &&
      /[ \t]/.test(previous.input.text[documents.blockOffset(previous, after, "start")])) return;
  // Reuse the stable prefix/suffix during a typing burst. Construct each
  // immutable string from three pieces without a chain of old revisions.
  if (cache.offset !== offset || cache.end !== oldEnd) {
    cache.prefix = previous.input.text.slice(0, offset);
    cache.suffix = previous.input.text.slice(oldEnd);
  }
  cache.offset = offset;
  cache.end = offset + raw.length;
  cache.raw = raw;
  const input = { id: previous.input.id, revision: String(revision), text: cache.prefix + raw + cache.suffix };
  const source = Object.freeze({ ...input, text: raw });
  const line = documents.blockAt(previous, first).position.start.line;
  return { first, remove, offset, line, lineDelta: delta | 0, source, input, root };
}

function locate(doc, pos) {
  let lo = 0, hi = documents.blockCount(doc);
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (documents.blockOffset(doc, mid, "start") <= pos) lo = mid + 1;
    else hi = mid;
  }
  return lo && pos <= documents.blockOffset(doc, lo - 1, "end") ? lo - 1 : -1;
}

// The index shares the reader's revision and block boundaries. Only bounded
// replacement regions cross the bridge. Scorro retains all source mapping.
function indexOnly(w, doc) {
  const { send, words } = buffers(w);
  const initial = documents.findMatches(doc, query);
  if (initial.truncated || !w.index_open(documents.blockCount(doc), send(query)) ||
      !initial.matches.every(m => w.index_seed(m.block, m.start, m.end))) {
    w.index_close();
    return;
  }
  return {
    close: () => w.index_close(),
    hits(revision) {
      const n = w.index_hits(revision);
      if (n < 0) throw Error("index revision mismatch");
      return words(n);
    },
    patch(op, revision, previous, cache, nextRevision) {
      const first = locate(previous, op.from), last = locate(previous, op.to);
      if (first < 0 || last < first || last - first >= 16) return;
      const offset = documents.blockOffset(previous, first, "start");
      const oldEnd = documents.blockOffset(previous, last, "end");
      if (oldEnd - offset > 8192) return;
      let old = cache.raw;
      if (cache.offset !== offset || cache.end !== oldEnd) {
        const text = previous.input.text;
        if ((offset && !/\r?\n\r?\n$/.test(text.slice(Math.max(0, offset - 4), offset))) ||
            !/^(?:\r?\n\r?\n|\r?\n?$)/.test(text.slice(oldEnd, oldEnd + 4))) return;
        // Keep leaves from pinning one full old input per edited region.
        old = text.slice(offset, oldEnd).split("").join("");
      }
      const raw = old.slice(0, op.from - offset) + op.insert + old.slice(op.to - offset);
      if (!raw.length || raw.length > 8192 || !raw.isWellFormed()) return;
      // The index doesn't own the old tree. Removing a definition can
      // change distant links even when the replacement is plain text.
      if (old.includes("[")) {
        for (let i = first; i <= last; i++)
          if (!incremental.isLocalBlock(documents.blockAt(previous, i), previous.input.text)) return;
      }
      const remove = last - first + 1;
      const n = w.index_edit(revision, first, remove, send(raw));
      if (!n) return;
      const root = decode(raw, words(n));
      if ((first && root.children[0].type === "list" && documents.blockKind(previous, first - 1) === "list") ||
          (last + 1 < documents.blockCount(previous) && root.children.at(-1).type === "list" &&
           documents.blockKind(previous, last + 1) === "list")) return;
      const delta = root.position.end.line - 1 - (documents.blockAt(previous, last).position.end.line -
        documents.blockAt(previous, first).position.start.line);
      return assemblePatch(nextRevision, previous, cache, first, remove, offset, oldEnd, raw, root, delta);
    },
  };
}

export async function attach(reader, index = false) {
  const w = await wasm();
  let model = index ? indexOnly(w, reader.document) : rust(w, reader.document.input.text, false, query, true);
  let cache = {};
  let revision = 0, wireRevision = 0;
  let current = reader.document;
  const session = {
    patches: 0, searches: 0, fallback: 0,
    stride: index ? 3 : 5,
    hits: () => index ? model?.hits(wireRevision) : model?.hits(true),
    get source() { return index ? undefined : model?.source; },
    linear: () => w.memory.buffer.byteLength,
    close() {
      sessions.delete(current);
      current = undefined;
      model?.close();
      model = undefined;
    },
    async apply(op, expected) {
      const previous = reader.document;
      if (!current || previous !== current || expected !== revision || previous.input.revision !== String(expected))
        throw Error("stale session");
      if (!Number.isSafeInteger(op.from) || !Number.isSafeInteger(op.to) || op.from < 0 ||
          op.from > op.to || op.to > previous.input.text.length || typeof op.insert !== "string")
        throw RangeError("invalid edit");
      sessions.delete(previous);
      let patch;
      try {
        // Re-seed a retired index from the actual reader revision. A full
        // Rust session cannot assume it can parse the whole document again.
        if (index && !model) {
          model = indexOnly(w, previous);
          wireRevision = 0;
        }
        if (model && op.insert.length <= 8192 && op.insert.isWellFormed()) {
          if (index) patch = model.patch(op, wireRevision, previous, cache, revision + 1);
          else if (model.edit(op, revision, true)) patch = patchFor(w, revision + 1, previous, cache);
        }
      } catch (error) {
        // An unsupported packed subtree or a Wasm trap retires this session.
        if (typeof error !== "symbol" && !(error instanceof WebAssembly.RuntimeError)) {
          session.close();
          throw error;
        }
      }
      if (patch) staged.set(previous, patch);
      try {
        const doc = await reader.update(patch?.input ?? replace(previous.input, op, revision + 1));
        if (reader.document !== doc || doc.input.revision !== String(revision + 1))
          throw Error("patch was superseded");
        revision++;
        current = doc;
        if (patch?.doc === doc) {
          wireRevision++;
          sessions.set(current, session);
          session.patches++;
        } else {
          session.fallback++;
          model?.close();
          model = undefined;
          cache = {};
        }
        return doc;
      } catch (error) {
        session.close();
        throw error;
      } finally {
        staged.delete(previous);
      }
    },
  };
  if (model) sessions.set(current, session);
  return session;
}

export function replace({ id, text }, { from, to, insert }, revision) {
  return { id, text: text.slice(0, from) + insert + text.slice(to), revision: String(revision) };
}
