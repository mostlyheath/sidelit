import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const rows = readFileSync(process.argv[2] ?? 0, "utf8").trim().split("\n").map(line => JSON.parse(line));
function report(group, key) {
  const sorted = group.map(row => row[key]).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return [(sorted[mid] + sorted[sorted.length - 1 - mid]) / 2,
    sorted[Math.ceil(.9 * sorted.length) - 1]].map(x => +x.toFixed(2));
}
for (const { name, round, browser, wait, chunk, count, bytes } of rows) {
  assert.equal(browser, rows[0].browser);
  assert.equal(wait, rows[0].wait);
  assert.equal(chunk, rows[0].chunk);
  assert.equal(count, 1200);
  assert.equal(bytes, rows[0].bytes);
  assert(["grouped", "scattered"].includes(name) && Number.isInteger(round) && round >= 0);
}
console.log("layout\tmetric\tpairs\twhole median\twhole p90\ttrial median\ttrial p90\tlower");
for (const name of ["grouped", "scattered"]) {
  const group = rows.filter(r => r.name === name);
  const [before, after] = ["whole", rows[0].chunk ? "range" : "prepared"].map(mode => group.filter(r => r.mode === mode));
  assert(before.length && before.length === after.length && before.length * 2 === group.length);
  for (const [i, row] of before.entries()) {
    assert.equal(row.round, i);
    assert.equal(after[i].round, i);
  }
  for (const row of group) row.throughJump = row.open + row.jump;
  for (const key of ["picker", "document", "open", "total", "jump", "throughJump", "plate", "openBytes", "growthKiB"]) {
    if (!(key in rows[0])) continue;
    assert(group.every(r => Number.isFinite(r[key]) && r[key] >= 0));
    const lower = after.filter((row, i) => row[key] < before[i][key]).length;
    console.log([name, key, before.length, ...report(before, key), ...report(after, key), lower].join("\t"));
  }
}
