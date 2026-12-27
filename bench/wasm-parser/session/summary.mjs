import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function median(values) {
  assert(values.length && values.every(Number.isFinite));
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return (values[mid] + values[values.length - 1 - mid]) / 2;
}

const file = process.argv[2] ?? new URL("../results/session.jsonl", import.meta.url);
const [fixture, ...runs] = readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line));
const names = ["current", "ranged", "wasmEdit", "wasmSnapshot"];
const rounds = runs.length / names.length;
assert(Number.isInteger(rounds) && rounds > 0);
const trace = Boolean(runs[0].gc);
const mib = bytes => (bytes / 1048576).toFixed(2);
console.log({ ...fixture, rounds, trace });
console.log(["model", "open ms", "total ms", "µs/edit", "p95 ms", "p99 ms", "max ms",
  ">16 ms", "JS MiB", "Wasm MiB", ...(trace ? ["minor", "major", "GC ms", "longest ms", "overlap"] : [])
].join("\t"));

for (const name of names) {
  const rows = runs.filter(row => row.name === name);
  assert.equal(rows.length, rounds);
  for (const [i, row] of rows.entries()) {
    assert.equal(row.round, i + 1);
    assert.equal(row.checksum, runs[0].checksum);
    assert.equal(row.count, fixture.hits);
    assert.equal(Boolean(row.gc), trace);
    if (trace) assert(row.gc.overlap <= row.over16);
  }
  const mid = fn => median(rows.map(fn));
  const sum = fn => rows.reduce((acc, row) => acc + fn(row), 0);
  const elapsed = mid(row => row.elapsed);
  console.log([
    name, mid(row => row.load + row.open).toFixed(1), elapsed.toFixed(1),
    (1000 * elapsed / fixture.revisions).toFixed(1),
    mid(row => row.p95).toFixed(2), mid(row => row.p99).toFixed(2),
    Math.max(...rows.map(r => r.max)).toFixed(1), sum(row => row.over16),
    mib(mid(row => row.retained - row.empty)), mib(mid(row => row.linear)),
    ...(trace ? [
      sum(row => row.gc.minor), sum(row => row.gc.major),
      sum(row => row.gc.ms).toFixed(1), Math.max(...rows.map(r => r.gc.longest)).toFixed(1),
      sum(row => row.gc.overlap),
    ] : []),
  ].join("\t"));
}
