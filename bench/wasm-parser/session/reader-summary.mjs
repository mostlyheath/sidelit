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
const label = r => (r.index ? "Index" : r.rust ? "Wasm" : "JS") + (r.registry ? "+registry" : "");
console.log(["Reader", "work ms", "edit p50", "p95", "p99", "over16", "search p95", "frame p95",
  "idle Find", "native Find", "JS MiB", "Wasm MiB"].join("\t"));
for (const [i, r] of runs.entries()) {
  if (i % 2) assert.notEqual(r.rust, runs[i - 1].rust);
  assert.equal(r.count, runs[0].count);
  assert.equal(r.hits, runs[0].hits);
  assert.equal(r.count, r.edits.n);
  assert.equal(r.count, r.search.n);
  assert.equal(r.audit, false);
  assert.equal(!!r.shifted, !!runs[0].shifted);
  assert.equal(!!r.reindexes, !!runs[0].reindexes);
  if (r.rust) {
    assert.equal(r.patches, r.count);
    assert.equal(r.searches, r.count);
  }
  console.log([label(r), r.work.toFixed(1), r.edits.p50, r.edits.p95, r.edits.p99,
    r.edits.over16, r.search.p95, r.shifted ? "-" : r.frames.p95, median(r.idle), median(r.native),
    mib(r.retained.js), mib(r.linear)].join("\t"));
}
for (const name of new Set(runs.map(label))) {
  const rows = runs.filter(r => label(r) === name);
  if (rows[0].shifted) {
    const probes = rows.flatMap(r => r.shifted);
    assert.equal(probes.length, rows.length * rows[0].count / 50);
    console.log(name, { probes: probes.length, inserted: median(probes.filter((_, i) => i % 2 === 0)),
      removed: median(probes.filter((_, i) => i % 2 === 1)), combined: median(probes) });
    continue;
  }
  if (rows[0].reindexes) {
    const early = rows.flatMap(r => r.reindexes).filter(r => r[0] >= 6000);
    const mean = i => +(early.reduce((sum, r) => sum + r[i], 0) / early.length).toFixed(2);
    assert(early.length > 0);
    console.log(name, { early: early.length, blocks: mean(0), ownership: mean(1),
      targets: mean(2), renumber: mean(3), headings: mean(4) });
    continue;
  }
  console.log(name, {
    work: median(rows.map(r => r.work)),
    native: median(rows.flatMap(r => r.native)),
    slowEdits: rows.reduce((total, r) => total + r.edits.over16, 0),
    slowFrames: rows.reduce((total, r) => total + r.frames.over33, 0),
  });
}
