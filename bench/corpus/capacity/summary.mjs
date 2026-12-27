import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const rows = readFileSync(process.argv[2], "utf8").trim().split("\n").map(line => JSON.parse(line));
assert.equal(rows.length, 9);
for (const chapters of [2400, 3600, 4780]) {
  const group = rows.filter(r => r.chapters === chapters);
  assert.equal(group.length, 3);
  assert(group.every(r => r.opens.length === 1 && r.mode === "native" && r.disk &&
    r.fixture === "paper" && r.chromium === rows[0].chromium && r.bytes === group[0].bytes));
  const median = get => {
    const values = group.map(row => get(row, row.opens[0]));
    assert(values.every(Number.isFinite));
    return values.sort((a,b) => a - b)[1];
  };
  console.log({ chapters, bytes: group[0].bytes, ready: median((_,o) => o.openMs),
    native: median((_,o) => o.nativeMs), nodes: median((_,o) => o.ready.nodes),
    readyPeak: median((_,o) => o.ready.peak), findPeak: median((_,o) => o.after.peak),
    collected: median(row => row.collected.rss) });
}
