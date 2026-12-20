import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const rows = readFileSync(process.argv[2] ?? new URL("results/reader-zoom.jsonl", import.meta.url),
  "utf8").trim().split("\n").map(line => JSON.parse(line));
function median(values) {
  const s = values.toSorted((a, b) => a - b);
  const mid = s.length / 2;
  return ((s[mid - 1] + s[mid]) / 2).toFixed(1);
}
console.log("Ten warmed cycles per build, alternating order. Zoom values exclude fit. Times in ms, before → after.\n");
console.log("| Browser | Width | Bitmap zooms in pixel check | 125% | 150% | 200% | Fit | Median zoom | Faster zooms |");
console.log("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
const seen = new Set();
for (const { engine, version, width, times, candidate } of rows) {
  const key = engine + width;
  assert(!seen.has(key));
  seen.add(key);
  assert.equal(candidate.length, 4);
  assert.equal(new Set(candidate.map(c => c.hash)).size, 4);
  assert.equal(candidate[3].bitmap, false);
  assert.equal(times.length, 2);
  for (const cycles of times) {
    assert.equal(cycles.length, 10);
    for (const group of cycles) {
      assert.equal(group.length, 4);
      assert(group.every(t => Number.isFinite(t) && t >= 0));
    }
  }
  const levels = [0, 1, 2, 3].map(i => times.map(series => median(series.map(g => g[i]))).join(" → "));
  const zoom = times.map(series => series.flatMap(g => g.slice(0, 3)));
  const wins = zoom[1].filter((t, i) => t < zoom[0][i]).length;
  console.log("| " + [engine + " " + version, width, candidate.filter(c => c.bitmap).length,
    ...levels, zoom.map(median).join(" → "), wins + "/30"].join(" | ") + " |");
}
