import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
function rows(file) {
  return readFileSync(file, "utf8").trim().split("\n").map(row => JSON.parse(row));
}
function median(values) {
  assert.ok(values.length && values.every(Number.isFinite));
  values.sort((a,b) => a - b);
  const mid = Math.floor(values.length / 2);
  return ((values[mid] + values[values.length - 1 - mid]) / 2).toFixed(2);
}
const [coverage, ...runs] = rows(process.argv[2]);
console.log(coverage);
for (const key of ["js", "wasm"]) {
  console.log(key, "warm model (ms)", median(runs.filter(r => !r.warmup).map(r => r[key])));
}
const samples = rows(process.argv[3]);
const clocks = ["first", "drawing", "ready", "painted", "find"];
console.log(["sample", "build", "route", "pairs", ...clocks, "paint wins"].join("\t"));
for (const sample of new Set(samples.map(s => s.sample))) {
  const group = samples.filter(s => s.sample === sample);
  const pairs = [false, true].map(candidate => group.filter(s => s.candidate === candidate));
  assert.equal(pairs[0].length, pairs[1].length);
  const wins = pairs[1].filter((r,i) => {
    assert.equal(r.round, pairs[0][i].round);
    assert.equal(r.count, pairs[0][i].count);
    return r.painted < pairs[0][i].painted;
  }).length;
  for (const [i, rows] of pairs.entries()) {
    assert.ok(rows.length && rows.every(row => row.route === rows[0].route));
    console.log([sample, i ? "trial" : "base", rows[0].route, rows.length,
      ...clocks.map(k => median(rows.map(row => row[k]))), i ? wins : ""].join("\t"));
  }
}

for (const file of process.argv.slice(4)) {
  const workers = rows(file);
  console.log(["cloned", "packed"].includes(workers[0].worker)
    ? "Cold Wasm loadDocument in ms (cloned / packed)"
    : workers[0].worker === "split" || workers[0].worker === "reused"
    ? "Prepared loadDocument in ms (split / reused)" : "Cold loadDocument in ms (JS / trial)");
  for (const sample of new Set(workers.map(row => row.sample))) {
    const pair = [false, true].map(candidate => workers.filter(row => row.sample === sample && row.candidate === candidate));
    assert.ok(pair.every(group => group.length === 6));
    const wins = pair[1].filter((row, i) => {
      assert.equal(row.round, pair[0][i].round);
      return row.elapsed < pair[0][i].elapsed;
    }).length;
    console.log(sample, ...pair.map(group => median(group.map(row => row.elapsed))), wins + "/6");
  }
}
