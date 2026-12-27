// Summarize paired bb opens, indexed jumps or layout replays.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const rows = readFileSync(process.argv[2] ?? 0, "utf8").trim().split("\n").map(line => JSON.parse(line));
const traced = rows[0].forced !== undefined;
const replay = rows[0].mount !== undefined;
const indexed = rows[0].openToHit !== undefined;
const metrics = indexed ? ["request", "query", "queryToHit", "openToHit", "ready"] : replay ? ["mount", "style", "layout", "native"] :
  ["first", "gap", "open", "delay", "native", "readyToMatch", "openToMatch", "find", "refresh"];
if (traced) metrics.push("layout", "forced", "maxCallback", "slowCallbacks");

const stages = !!rows[0].stages;
if (stages) {
  for (const key of Object.keys(rows[0].stages)) {
    if (rows.every(row => Number.isFinite(row.stages?.[key]))) metrics.push(key);
  }
}
const pairs = new Map();
for (const row of rows) {
  assert.equal(row.firstFrame, rows[0].firstFrame, "Mixed Find schedules");
  assert.equal(row.forced !== undefined, traced, "Mixed traced and untraced opens");
  assert.equal(row.mount !== undefined, replay, "Mixed layout replays and opens");
  assert.equal(!!row.stages, stages, "Mixed diagnostic and normal runs");
  assert.equal(row.openToHit !== undefined, indexed, "Mixed search benchmarks");
  if (indexed) {
    assert.equal(row.engine, rows[0].engine);
    assert.equal(row.version, rows[0].version);
    assert.ok(["opening", "ready"].includes(row.mode));
    row.name = row.input;
  } else if (!replay) {
    if (stages) Object.assign(row, row.stages);
    assert.ok(row.retained && row.search === "1 / 1", "Refresh lost the heading or active search");
    row.readyToMatch = row.delay + row.native;
    row.openToMatch = row.open + row.readyToMatch;
  }
  assert.ok(metrics.every(key => Number.isFinite(row[key]) && row[key] >= 0), "Missing or invalid measurement");
  const key = JSON.stringify([row.round, row.name, row.mode ?? row.repeat]);
  const pair = pairs.get(key) ?? {};
  assert.ok(["before", "current"].includes(row.build) && !pair[row.build], "Duplicate or unknown build");
  pair[row.build] = row;
  pairs.set(key, pair);
}
for (const { before, current } of pairs.values()) {
  assert.ok(before && current && before.bytes === current.bytes, "Incomplete or mismatched pair");
  if (replay) {
    assert.equal(before.count, current.count, "Block count changed");
    assert.equal(before.height, current.height, "Page height changed");
    assert.equal(before.width, current.width, "First column width changed");
  }
}

function report(group, metric, build) {
  const sorted = group.map(pair => pair[build][metric]).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = (sorted[mid] + sorted[sorted.length - 1 - mid]) / 2;
  const rank = p => sorted[Math.ceil(p * sorted.length) - 1];
  return [median, rank(.90), sorted.length >= 20 ? rank(.95) : null, sorted.length >= 100 ? rank(.99) : null]
    .map(n => n === null ? "–" : +n.toFixed(2));
}

console.log("input\topen\tmetric\tpairs\tbefore median\tbefore p90\tbefore p95\tbefore p99\tcurrent median\tcurrent p90\tcurrent p95\tcurrent p99\tlower in current");
for (const name of new Set(rows.map(r => r.name))) {
  const input = [...pairs.values()].filter(pair => pair.before.name === name);
  for (const mode of indexed ? ["opening", "ready"] : replay ? ["replay"] : ["fresh", "repeat", "both"]) {
    const group = input.filter(pair => indexed ? pair.before.mode === mode : replay || mode === "both" || pair.before.repeat === (mode === "repeat"));
    if (!group.length || (mode === "both" && !input.some(pair => pair.before.repeat))) continue;
    for (const key of metrics) {
      const lower = group.filter(({ before, current }) => current[key] < before[key]).length;
      console.log([name, mode, key, group.length, ...report(group, key, "before"),
        ...report(group, key, "current"), lower].join("\t"));
    }
  }
}
