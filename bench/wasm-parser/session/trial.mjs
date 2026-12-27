// Synthetic model comparison only. No DOM, renderer or worker in the timed loop.
import { parseDocument, updateDocument, blockText, findMatches, sourceRanges } from "@sidelit/scorro";
import url from "../../../test-results/scorro-session/cargo/wasm32-unknown-unknown/release/scorro_wasm_trial.wasm?url";

const query = "ab";
const kinds = { paragraph: 1, heading: 2, code: 5, list: 9, table: 11 };
const input = (text, revision = 0) => ({ text, revision: String(revision), id: "manual" });
const splice = (s, { from, to, insert }) => s.slice(0, from) + insert + s.slice(to);
function check(ok, message) {
  if (!ok) throw Error(message);
}

function results(doc) {
  const { matches, truncated } = findMatches(doc, query);
  check(!truncated, "query budget");
  const out = new Uint32Array(matches.length * 5);
  let i = 0;
  for (const m of matches) {
    const ranges = sourceRanges(doc, m);
    check(ranges?.length === 1, "expected one literal range");
    out[i++] = m.block;
    out[i++] = m.start;
    out[i++] = m.end;
    out[i++] = ranges[0].start;
    out[i++] = ranges[0].end;
  }
  return out;
}

function inspect(doc) {
  return doc.root.children.map((node, i) => {
    const { start, end } = node.position;
    return [kinds[node.type], start.offset, end.offset, blockText(doc, i)];
  });
}

function current(text) {
  let doc = parseDocument(input(text));
  return {
    edit(op, r) { doc = updateDocument(doc, input(splice(doc.input.text, op), r + 1)); },
    hits: () => results(doc),
    source: () => doc.input.text,
    inspect: () => inspect(doc),
  };
}

// Like the Rust session, keep only the current revision, parse just the
// touched block region and shift hits in later blocks. No document outline.
function ranged(text) {
  function parse(region) {
    const doc = parseDocument(input(region));
    const blocks = doc.root.children.map((node, i) => ({
      node,
      raw: region.slice(node.position.start.offset, node.position.end.offset),
      visible: blockText(doc, i),
    }));
    const records = results(doc);
    const hits = [];
    for (let i = 0; i < records.length; i += 5) {
      const start = blocks[records[i]].node.position.start.offset;
      hits.push([records[i], records[i + 1], records[i + 2], records[i + 3] - start, records[i + 4] - start]);
    }
    return { blocks, hits };
  }
  const { blocks, hits } = parse(text);
  const starts = blocks.map(b => b.node.position.start.offset);
  const ending = text.endsWith("\n") ? "\n" : "";
  function locate(pos) {
    let low = 0, high = starts.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (starts[mid] <= pos) low = mid + 1;
      else high = mid;
    }
    check(low && pos <= starts[low - 1] + blocks[low - 1].raw.length, "unsupported boundary");
    return low - 1;
  }
  let revision = 0;
  return {
    edit({ from, to, insert }, r) {
      check(r === revision, "revision mismatch");
      const a = locate(from), b = locate(to);
      const section = blocks[a].raw.slice(0, from - starts[a]) + insert + blocks[b].raw.slice(to - starts[b]);
      const next = parse(section);
      const removed = b + 1 - a;
      const shift = next.blocks.length - removed;
      const start = starts[a];
      blocks.splice(a, removed, ...next.blocks);
      starts.length = blocks.length;
      let pos = start;
      for (let i = a; i < blocks.length; i++) {
        starts[i] = pos;
        pos += blocks[i].raw.length + 2;
      }
      let first = 0;
      while (first < hits.length && hits[first][0] < a) first++;
      let end = first;
      while (end < hits.length && hits[end][0] <= b) end++;
      if (shift) for (let i = end; i < hits.length; i++) hits[i][0] += shift;
      for (const hit of next.hits) hit[0] += a;
      hits.splice(first, end - first, ...next.hits);
      revision++;
    },
    hits() {
      const out = new Uint32Array(hits.length * 5);
      let i = 0;
      for (const hit of hits) {
        const start = starts[hit[0]];
        out[i++] = hit[0];
        out[i++] = hit[1];
        out[i++] = hit[2];
        out[i++] = start + hit[3];
        out[i++] = start + hit[4];
      }
      return out;
    },
    source: () => blocks.map(b => b.raw).join("\n\n") + ending,
    inspect: () => blocks.map((b, i) => [kinds[b.node.type], starts[i], starts[i] + b.raw.length, b.visible]),
  };
}

function rust(w, text, full) {
  const encoder = new TextEncoder();
  function send(s) {
    const length = s.length * 3;
    const ptr = w.reserve(length);
    check(ptr && s.isWellFormed(), "invalid source");
    const { read, written } = encoder.encodeInto(s, new Uint8Array(w.memory.buffer, ptr, length));
    check(read === s.length, "short write");
    return written;
  }
  function words(length) {
    return new Uint32Array(w.memory.buffer, w.nodes(), length);
  }
  check(w.session_open(send(text)) && w.session_find(send(query)), "Rust declined open");
  let snapshot = full ? text : null;
  return {
    edit(op, r) {
      const accepted = full ? w.session_snapshot(r, send(snapshot = splice(snapshot, op)))
        : w.session_edit(r, op.from, op.to, send(op.insert));
      if (!accepted) throw Error("Rust declined " + op.kind + " at " + r);
    },
    hits() {
      const n = w.session_hits();
      check(n >= 0, "unsupported or truncated search result");
      return words(n).slice();
    },
    source() {
      const source = new Uint16Array(w.memory.buffer, w.session_source(), w.session_units());
      return new TextDecoder("utf-16le").decode(source);
    },
    inspect() {
      const data = words(w.session_inspect());
      const result = [];
      for (let i = 0; i < data.length;) {
        const end = i + 4 + data[i + 3];
        result.push([data[i], data[i + 1], data[i + 2], String.fromCharCode(...data.subarray(i + 4, end))]);
        i = end;
      }
      return result;
    },
    close: () => w.session_close(),
  };
}

async function wasm() {
  return (await WebAssembly.instantiateStreaming(fetch(url))).instance.exports;
}
const methods = {
  current,
  ranged,
  wasmEdit: (text, w) => rust(w, text, false),
  wasmSnapshot: (text, w) => rust(w, text, true),
};

window.verify = async ({ text, ops }) => {
  const oracle = current(text);
  const others = [ranged(text), rust(await wasm(), text, true), rust(await wasm(), text, false)];
  function compare(r) {
    const expected = oracle.inspect();
    for (const other of others) {
      check(other.source() === oracle.source(), "source at " + r);
      const actual = other.inspect();
      check(actual.length === expected.length, "block count at " + r);
      for (let i = 0; i < expected.length; i++) {
        if (!expected[i].every((v, k) => v === actual[i][k])) {
          throw Error("block " + i + " at " + r + " " + JSON.stringify([expected[i], actual[i]]));
        }
      }
    }
  }
  compare(0);
  let hits = 0;
  for (let i = 0; i < ops.length; i++) {
    oracle.edit(ops[i], i);
    const expected = oracle.hits();
    hits += expected.length / 5;
    for (const other of others) {
      other.edit(ops[i], i);
      const result = other.hits();
      check(result.length === expected.length && result.every((v, k) => v === expected[k]), "hit at " + i);
    }
    if (i === 0 || (i >= 90 && i < 100) || (i + 1) % 1000 === 0 || i === ops.length - 1) compare(i + 1);
  }
  for (const other of others) other.close?.();
  return { revisions: ops.length, hits };
};

let model, instance, ops;
window.setup = async ({ text, edits, name }) => {
  ops = edits;
  const start = performance.now();
  if (name.startsWith("wasm")) instance = await wasm();
  const loaded = performance.now();
  model = methods[name](text, instance);
  check(model.hits().length === 0, "unexpected initial match");
  return { load: loaded - start, open: performance.now() - loaded };
};
window.run = (trace = false) => {
  let count = 0, checksum = 0;
  const latencies = new Float64Array(ops.length);
  const slow = [];
  const marker = trace && performance.mark("session-start").startTime;
  const start = performance.now();
  for (let i = 0; i < ops.length; i++) {
    const t = performance.now();
    model.edit(ops[i], i);
    const out = model.hits();
    latencies[i] = performance.now() - t;
    if (trace && latencies[i] > 16) slow.push([t - marker, latencies[i]]);
    count += out.length / 5;
    for (const unit of out) checksum = (checksum + unit) >>> 0;
  }
  const elapsed = performance.now() - start;
  if (trace) performance.mark("session-stop");
  latencies.sort();
  const at = p => latencies[Math.ceil(latencies.length * p) - 1];
  return {
    elapsed, count, checksum, slow,
    p50: at(.5), p95: at(.95), p99: at(.99), max: at(1),
    over16: latencies.filter(v => v > 16).length,
    linear: instance?.memory.buffer.byteLength ?? 0,
  };
};
window.finish = () => {
  model.close?.();
  model = instance = ops = undefined;
};
