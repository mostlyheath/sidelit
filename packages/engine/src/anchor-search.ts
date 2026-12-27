import { blockCount, blockText, type ScorroDocument } from "./document";

interface State {
  next: Map<number, State>;
  fail?: State;
  output?: State;
  hits: number[];
}

function state(): State {
  return { next: new Map(), hits: [] };
}

function advance(node: State, unit: number): State {
  for (;;) {
    const next = node.next.get(unit);
    if (next) return next;
    if (!node.fail) return node;
    node = node.fail;
  }
}

// Aho-Corasick over short, necessary substrings. Emit a search at most once
// per block. The caller verifies full quotes and context with the same code
// as single resolution. Nothing is retained on the document.
export function searchBlocks(
  doc: ScorroDocument,
  triggers: readonly string[][],
  visit: (index: number, block: number, text: string) => void,
) {
  if (!triggers.length) return;
  const count = blockCount(doc);
  if (triggers.length < 8) {
    for (let block = 0; block < count; block++) {
      const text = blockText(doc, block);
      for (let i = 0; i < triggers.length; i++) visit(i, block, text);
    }
    return;
  }
  const root = state();
  triggers.forEach((patterns, index) => {
    for (const pattern of patterns) {
      let node = root;
      for (let j = 0; j < Math.min(32, pattern.length); j++) {
        const unit = pattern.charCodeAt(j);
        let child = node.next.get(unit);
        if (!child) node.next.set(unit, child = state());
        node = child;
      }
      node.hits.push(index);
    }
  });
  const queue = [root];
  for (let i = 0; i < queue.length; i++) {
    const node = queue[i];
    for (const [unit, child] of node.next) {
      const suffix = node.fail ? advance(node.fail, unit) : root;
      child.fail = suffix;
      child.output = suffix.hits.length ? suffix : suffix.output;
      queue.push(child);
    }
  }
  // Most characters in prose never start a search. Avoid a map lookup on
  // that hot path without allocating an entire UTF-16 transition table.
  const initial = Array.from({ length: 128 }, (_, i) => root.next.get(i) ?? root);
  const seen = new Int32Array(triggers.length).fill(-1);
  for (let block = 0; block < count; block++) {
    const text = blockText(doc, block);
    let node = root;
    for (let j = 0; j < text.length; j++) {
      const unit = text.charCodeAt(j);
      node = node === root && unit < initial.length ? initial[unit] : advance(node, unit);
      if (!node.hits.length && !node.output) continue;
      for (let at: State | undefined = node; at; at = at.output) {
        for (const index of at.hits) {
          if (seen[index] === block) continue;
          seen[index] = block;
          visit(index, block, text);
        }
      }
    }
  }
}
