import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { itinerary } from "../sustained.mjs";
import { fixtures } from "../fixtures.mjs";

function median(list) {
  const sorted = list.toSorted((a, b) => a - b);
  return ((sorted[Math.floor((list.length - 1) / 2)] + sorted[Math.floor(list.length / 2)]) / 2).toFixed(1);
}

const sequence = itinerary(fixtures.atlas.pages);
const inputs = new Map(), workers = new Map();
function check(map, key, value) {
  if (!map.has(key)) map.set(key, value);
  assert.equal(map.get(key), value);
}
console.log("Times in ms. Each session uses a fresh browser. Memory in MiB covers the Chromium renderer process.\n");
console.log("| Engine | Round | Worker | Turns | Turn | Turn p95 | Jump | Zoom | Fit | RSS every 100 turns | Peak | Closed |");
console.log("| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: |");
for (const file of process.argv.slice(2)) {
  const rows = readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line));
  const count = rows[0].api ? 3 : 2;
  assert(rows.length > 0 && rows.length % count === 0);
  const label = rows[1].variant;
  assert(["direct", "pr22751"].includes(label));
  const order = count === 3 ? ["stock", label, "replay"] : ["stock", label];
  const baseApi = rows[0].api;
  if (count === 3) assert(rows[2].api && rows[2].api !== baseApi);
  for (const [i, row] of rows.entries()) {
    const { engine, version, round, cycles, variant, times, checkpoints, settled, closed } = row;
    assert.equal(round, 1 + Math.floor(i / count));
    assert.equal(variant, (round % 2 ? order : order.toReversed())[i % count]);
    assert.equal(row.api, variant === "replay" ? rows[2].api : baseApi);
    if (variant === "replay") assert.equal(row.worker, rows[1].worker);
    assert.equal(row.build, "89c957d");
    check(inputs, "atlas", row.input);
    check(workers, variant, row.worker);
    check(inputs, engine, version);
    assert.equal(cycles, rows[0].cycles);
    assert.equal(engine, rows[0].engine);
    assert.equal(times.length, cycles * sequence.length);
    const groups = { turn: [], jump: [], zoom: [], fit: [] };
    for (const [index, time] of times.entries()) {
      assert(Number.isFinite(time) && time >= 0);
      groups[sequence[index % sequence.length].kind].push(time);
    }
    const { turn, jump, zoom, fit } = groups;
    const p95 = turn.toSorted((a, b) => a - b)[Math.ceil(turn.length * .95) - 1];
    assert.equal(checkpoints.length, engine === "chromium" ? cycles * 10 : 0);
    if (engine === "chromium") {
      assert(settled.peak >= settled.rss && closed.rss > 0);
      for (const c of checkpoints) assert(c.rss > 0 && c.rss <= c.peak && c.peak <= settled.peak);
    }
    const rss = checkpoints.filter((_, n) => n % 10 === 9).map(c => c.rss).join(" / ");
    console.log("| " + [engine + " " + version, round, variant, turn.length, median(turn), p95,
      median(jump), median(zoom), median(fit), rss || "—", settled?.peak ?? "—", closed?.rss ?? "—"].join(" | ") + " |");
  }
}
assert(workers.has("stock"));
for (const [label, worker] of workers) {
  if (label !== "stock") assert.notEqual(workers.get("stock"), worker);
}
