import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function median(values) {
  assert(values.length && values.every(Number.isFinite));
  const sorted = values.slice().sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return ((sorted[middle] + sorted[sorted.length - 1 - middle]) / 2).toFixed(2);
}
const mib = bytes => (bytes / 1048576).toFixed(2);
const paths = process.argv.slice(2);
if (!paths.length) paths.push(new URL("../results/session-reader.jsonl", import.meta.url));
const runs = paths.flatMap(file => readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line)));
assert(runs.length > 0 && runs.length % 2 === 0);
console.log(["Reader", "work ms", "edit p50", "p95", "p99", "over16", "search p95", "frame p95",
  "idle Find", "native Find", "JS MiB", "Wasm MiB"].join("\t"));
for (const [i, r] of runs.entries()) {
  if (i % 2) assert.notEqual(r.rust, runs[i - 1].rust);
  assert.equal(r.count, runs[0].count);
  assert.equal(r.hits, runs[0].hits);
  assert.equal(r.count, r.edits.n);
  assert.equal(r.count, r.search.n);
  assert.equal(r.audit, false);
  if (r.rust) {
    assert.equal(r.patches, r.count);
    assert.equal(r.searches, r.count);
  }
  console.log([r.rust ? "Wasm" : "JS", r.work.toFixed(1), r.edits.p50, r.edits.p95, r.edits.p99,
    r.edits.over16, r.search.p95, r.frames.p95, median(r.idle), median(r.native),
    mib(r.retained.js), mib(r.linear)].join("\t"));
}
for (const rust of [false, true]) {
  const rows = runs.filter(r => r.rust === rust);
  console.log(rust ? "Wasm" : "JS", {
    work: median(rows.map(r => r.work)),
    native: median(rows.flatMap(r => r.native)),
    slowEdits: rows.reduce((total, r) => total + r.edits.over16, 0),
    slowFrames: rows.reduce((total, r) => total + r.frames.over33, 0),
  });
}
