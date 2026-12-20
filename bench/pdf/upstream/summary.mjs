import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = name => readFileSync(new URL(name, import.meta.url), "utf8").trim().split("\n");
function median(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return (sorted[mid] + sorted[sorted.length - 1 - mid]) / 2;
}
function stats(pairs) {
  const before = median(pairs.map(p => p[0]));
  const after = median(pairs.map(p => p[1]));
  const wins = pairs.filter(([a, b]) => a > b).length;
  return [before.toFixed(3), after.toFixed(3), (100 * (after / before - 1)).toFixed(1) + "%", wins + "/" + pairs.length];
}
const table = [];
const runs = read("gray.txt").map(line => line.split(/\s+/));
assert.equal(runs.length, 8);
const samples = [];
for (let i = 0; i < runs.length; i += 2) {
  const pair = runs.slice(i, i + 2);
  assert.deepEqual(pair.map(r => r[0]), i % 4 ? ["candidate", "stock"] : ["stock", "candidate"]);
  // The verbose Vitest columns end with mean, four percentiles, RME and count.
  samples.push(["stock", "candidate"].map(v => Number(pair.find(r => r[0] === v).at(-7))));
}
table.push(["Vitest mean", "issue7891_bc0", ...stats(samples)]);
for (const [file, count] of [["render", 12], ["repeat", 16], ["masked", 32], ["profile", 8]]) {
  const rows = read(file + ".jsonl").map(line => JSON.parse(line));
  const names = file === "masked" ? ["masked"] :
    file === "repeat" ? ["gray", "masked", "rgb"] : ["scan", "gray", "masked", "rgb", "paper"];
  assert.equal(rows.length, 2 * names.length * count);
  for (const name of names) {
    const pairs = [];
    for (let i = 1; i <= count; i++) {
      const pair = rows.filter(r => r.name === name && r.round === i);
      assert.deepEqual(pair.map(r => r.variant), i % 2 ? ["stock", "candidate"] : ["candidate", "stock"]);
      const [a, b] = i % 2 ? pair : pair.reverse();
      for (const key of ["chromium", "build", "sha256", "output"]) assert.deepEqual(a[key], b[key]);
      for (const row of pair) {
        assert.equal(row.build, "89c957d");
        assert.equal(row.profile, file === "profile");
        assert.equal(row.images.length, row.profile ? (name === "rgb" ? 2 : 1) : 0);
      }
      assert.deepEqual(a.images.map(x => x.slice(0, 4)), b.images.map(x => x.slice(0, 4)));
      pairs.push(pair.map(row => row.profile ? row.images[0][4] : row.ms));
    }
    if (file === "profile" && name === "rgb") continue; // Two overlapping image calls.
    table.push([file, name, ...stats(pairs)]);
  }
}
console.log("| Measurement | Input | Stock ms | Candidate ms | Change | Faster pairs |");
console.log("| --- | --- | ---: | ---: | ---: | ---: |");
for (const row of table) console.log("| " + row.join(" | ") + " |");
