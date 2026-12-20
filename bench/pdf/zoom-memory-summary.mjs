import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const rows = readFileSync(process.argv[2] ?? new URL("results/zoom-memory.jsonl", import.meta.url),
  "utf8").trim().split("\n").map(line => JSON.parse(line));
assert.equal(rows.length, 4);
console.log("Chromium " + rows[0].chromium + " renderer RSS in MiB. One atlas page per fresh browser.\n");
console.log("Start, live and closed follow forced collection. Each cycle ends at fit without forced collection. The final pixel check follows the live sample.\n");
console.log("| Width | Build | Start | Cycle 1 | 2 | 3 | 4 | 5 | Live | Closed |");
console.log("| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
for (const [i, row] of rows.entries()) {
  const { build, width, chromium, start, cycles, live, closed, output } = row;
  assert.equal(build, i % 2 ? "current" : "before");
  assert.equal(width, i < 2 ? 1280 : 390);
  assert.equal(chromium, rows[0].chromium);
  assert.equal(cycles.length, 5);
  assert([start, ...cycles, live, closed].every(n => Number.isInteger(n) && n > 0));
  assert.equal(new Set(output.map(m => m.hash)).size, 4);
  assert.deepEqual(output.map(m => m.bitmap), [true, true, true, false]);
  if (i % 2) assert.deepEqual(output, rows[i - 1].output);
  console.log("| " + [width, build, start, ...cycles, live, closed].join(" | ") + " |");
}
