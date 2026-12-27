import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const rows = readFileSync(process.argv[2], "utf8").trim().split("\n").map(line => JSON.parse(line));
const groups = new Map();
function add(name, value, round) {
  assert.ok(Number.isFinite(value) && value >= 0);
  const group = groups.get(name) ?? new Map();
  assert(!group.has(round));
  group.set(round, value);
  groups.set(name, group);
}
for (const row of rows) {
  const { name, round, build, refreshed, phase, preceded, samples } = row;
  if (samples) {
    const group = [name, refreshed ? "refresh" : "initial", preceded ? "sequence" : "alone", phase].join(" ");
    add(group, samples.reduce((total, sample) => total + sample.ms, 0), round);
  } else {
    for (const key of ["parse", "find"]) add([name, key, build].join(" "), row[key], round);
  }
}
const rounds = Math.max(...rows.map(row => row.round)) + 1;
for (const [group, values] of groups) {
  assert.equal(values.size, rounds);
  const sorted = [...values.values()].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const median = (sorted[mid] + sorted[sorted.length - 1 - mid]) / 2;
  console.log(group, "n", rounds, "median", median.toFixed(2), "p90", sorted[Math.ceil(rounds * .9) - 1].toFixed(2));
}
