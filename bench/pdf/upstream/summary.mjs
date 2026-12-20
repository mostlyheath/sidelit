import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = name => readFileSync(process.argv[2] ? resolve(process.argv[2], name) :
  new URL(name, import.meta.url), "utf8").trim().split("\n");
function median(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return (sorted[mid] + sorted[sorted.length - 1 - mid]) / 2;
}
function stats(pairs) {
  assert(pairs.every(p => p.length === 2 && p.every(t => Number.isFinite(t) && t >= 0)));
  const before = median(pairs.map(p => p[0]));
  const after = median(pairs.map(p => p[1]));
  const delta = median(pairs.map(([a, b]) => b - a));
  const wins = pairs.filter(([a, b]) => a > b).length;
  return [before.toFixed(3), after.toFixed(3), (100 * (after / before - 1)).toFixed(1) + "%", delta.toFixed(3), wins + "/" + pairs.length];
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
const all = ["scan", "gray", "masked", "rgb", "paper"];
const inputs = new Map();
const versions = new Map();
for (const [file, count, names, engine = "chromium"] of [
  ["render", 12, all],
  ["repeat", 16, ["gray", "masked", "rgb"]],
  ["masked", 32, ["masked"]],
  ["profile", 8, all],
  ["identical", 16, ["masked"]],
  ["firefox", 12, ["masked", "scan"], "firefox"],
  ["firefox-profile", 8, ["masked", "scan"], "firefox"],
]) {
  const rows = read(file + ".jsonl").map(line => JSON.parse(line));
  assert.equal(rows.length, 2 * names.length * count);
  for (const name of names) {
    const pairs = [];
    for (let i = 1; i <= count; i++) {
      const pair = rows.filter(r => r.name === name && r.round === i);
      assert.deepEqual(pair.map(r => r.variant), i % 2 ? ["stock", "candidate"] : ["candidate", "stock"]);
      const [a, b] = i % 2 ? pair : pair.reverse();
      assert.deepEqual(a.output, b.output);
      for (const row of pair) {
        assert(row[engine]);
        assert.match(row.sha256, /^[0-9a-f]{64}$/);
        assert.equal(row.output.length, 4);
        for (const digest of row.output.slice(2)) assert.match(digest, /^[0-9a-f]{64}$/);
        if (!versions.has(engine)) versions.set(engine, row[engine]);
        assert.equal(row[engine], versions.get(engine));
        if (!inputs.has(name)) inputs.set(name, row.sha256);
        assert.equal(row.sha256, inputs.get(name));
        assert.equal(row.build, "89c957d");
        assert.equal(row.profile, file.endsWith("profile"));
        assert.equal(row.images.length, row.profile ? (name === "rgb" ? 2 : 1) : 0);
        if (row.profile && name === "masked") {
          assert.deepEqual(row.images[0].slice(0, 4), ["DeviceRGB", 8, 480, 501]);
        }
      }
      assert.deepEqual(a.images.map(x => x.slice(0, 4)), b.images.map(x => x.slice(0, 4)));
      pairs.push(pair.map(row => row.profile ? row.images[0][4] : row.ms));
    }
    if (file.endsWith("profile") && name === "rgb") continue; // Two overlapping image calls.
    table.push([file, name, ...stats(pairs)]);
  }
}
console.log("A is stock. B uses the patch except in the identical run, where both are stock. Paired Δ is the median of B − A within each pair. Change compares the two medians.\n");
console.log("| Measurement | Input | A ms | B ms | Change | Paired Δ ms | B faster |");
console.log("| --- | --- | ---: | ---: | ---: | ---: | ---: |");
for (const row of table) console.log("| " + row.join(" | ") + " |");
