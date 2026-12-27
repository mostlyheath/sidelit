// Only the trial build redirects reader.ts's imports to these hooks.
// All mounting, DOM ownership checks and revision publication stay in Scorro.
import * as documents from "../../../packages/engine/src/document.ts";
import * as incremental from "../../../packages/engine/src/incremental.ts";
import { rowFragment } from "../../../packages/engine/src/row-fragment.ts";
import { decode } from "../model.mjs";
import { wasm, rust } from "./wasm.mjs";
export * from "../../../packages/engine/src/document.ts";
export * from "../../../packages/engine/src/incremental.ts";

const staged = new WeakMap();
const sessions = new WeakMap();
const query = "ab";

export function planEdit(previous, input) {
  const patch = staged.get(previous);
  if (!patch || patch.input.text !== input.text || patch.input.id !== input.id ||
      patch.input.revision !== input.revision) return incremental.planEdit(previous, input);
  patch.used = true;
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
    if (doc) return { doc, block: first, child: 0, before: old.children[0].value, after: node.children[0].value };
  }
  return { first, remove, offset, line, lineDelta, source, root };
}

export function simpleFragment(previous, plan) {
  if (!plan.root) return incremental.simpleFragment(previous, plan);
  // Only the engine's independent row verifier can authorize DOM reuse.
  const rows = plan.remove === 1 && rowFragment(previous, plan.first, plan.source);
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
  for (let i = 0; i < data.length; i += 5) {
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
  // Reuse the stable prefix/suffix during a typing burst. Construct each
  // immutable string from three pieces without a chain of old revisions.
  if (cache.offset !== offset || cache.end !== oldEnd) {
    cache.prefix = previous.input.text.slice(0, offset);
    cache.suffix = previous.input.text.slice(oldEnd);
  }
  cache.offset = offset;
  cache.end = end;
  const input = { id: previous.input.id, revision: String(revision), text: cache.prefix + raw + cache.suffix };
  const source = Object.freeze({ ...input, text: raw });
  return { first, remove, offset, line: old.position.start.line, lineDelta: delta | 0, source, input, root };
}

export async function attach(reader) {
  const w = await wasm();
  const model = rust(w, reader.document.input.text, false, query);
  const cache = {};
  let revision = 0;
  let current = reader.document;
  const session = {
    patches: 0, searches: 0, fallback: 0,
    hits: () => model.hits(true),
    source: () => model.source(),
    linear: () => w.memory.buffer.byteLength,
    close() {
      sessions.delete(current);
      current = undefined;
      model.close();
    },
    async apply(op, expected) {
      const previous = reader.document;
      if (!current || previous !== current || expected !== revision || previous.input.revision !== String(expected))
        throw Error("stale session");
      if (!Number.isSafeInteger(op.from) || !Number.isSafeInteger(op.to) || op.from < 0 ||
          op.from > op.to || op.to > previous.input.text.length || typeof op.insert !== "string")
        throw RangeError("invalid edit");
      if (session.fallback) {
        const doc = await reader.update(replace(previous.input, op, revision + 1));
        current = doc;
        revision++;
        return doc;
      }
      sessions.delete(previous);
      let patch;
      try {
        if (op.insert.length <= 8192 && op.insert.isWellFormed() && model.edit(op, revision, true))
          patch = patchFor(w, revision + 1, previous, cache);
      } catch (error) {
        // An unsupported packed subtree or a Wasm trap retires this session.
        if (typeof error !== "symbol" && !(error instanceof WebAssembly.RuntimeError)) {
          session.close();
          throw error;
        }
      }
      if (!patch) {
        session.fallback++;
        session.close();
        current = await reader.update(replace(previous.input, op, revision + 1));
        revision++;
        return current;
      }
      staged.set(previous, patch);
      try {
        const doc = await reader.update(patch.input);
        if (!patch.used || reader.document !== doc || doc.input.revision !== String(revision + 1))
          throw Error("patch was superseded");
        revision++;
        current = doc;
        sessions.set(current, session);
        session.patches++;
        return doc;
      } catch (error) {
        session.close();
        throw error;
      } finally {
        staged.delete(previous);
      }
    },
  };
  sessions.set(current, session);
  return session;
}

export function replace({ id, text }, { from, to, insert }, revision) {
  return { id, text: text.slice(0, from) + insert + text.slice(to), revision: String(revision) };
}
