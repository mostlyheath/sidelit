import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const rows = readFileSync(process.argv[2] ?? 0, "utf8").trim().split("\n").map(line => JSON.parse(line));
const modes = new Set(rows.map(r => r.mode));
function stats(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return [(sorted[mid] + sorted[sorted.length - 1 - mid]) / 2,
    sorted[Math.ceil(.9 * sorted.length) - 1]].map(x => +x.toFixed(2));
}
for (const row of rows) {
  assert.equal(row.browser, rows[0].browser);
  assert.equal(row.zoom, rows[0].zoom);
  assert.equal(row.single, rows[0].single);
  assert(["scans", "plates"].includes(row.name));
  const { steps, start, end } = row;
  assert.equal(steps.length, row.zoom ? 6 : 8);
  const first = steps[0], last = steps.at(-1);
  const sum = items => items.reduce((acc, item) => acc + item.ms, 0);
  row.metrics = {
    open: first.ms, totalOpen: first.ms + row.pickerMs,
    jump: steps[row.zoom ? 3 : 2].ms, second: steps[1].ms,
    ...(row.zoom && { zooms: sum(steps.filter((_, i) => i % 3)), lastZoom: last.ms }),
    rest: sum(steps.slice(1)), route: sum(steps),
    openMiB: first.total / 2 ** 20, finalMiB: last.total / 2 ** 20, reads: last.reads,
    ...(end && {
      openPeak: (first.peak - start.rss) / 1024, jumpPeak: (steps[row.zoom ? 3 : 2].peak - start.rss) / 1024,
      peak: (end.peak - start.rss) / 1024, absolute: end.peak / 1024,
      closed: (end.rss - start.rss) / 1024,
    }),
  };
}
console.log("fixture\tmetric\tmode\trounds\tmedian\tp90\tlower than whole");
for (const name of ["scans", "plates"]) {
  const group = rows.filter(r => r.name === name);
  const before = group.filter(r => r.mode === "whole");
  assert(before.length);
  for (const key of Object.keys(rows[0].metrics)) {
    for (const mode of modes) {
      const sample = group.filter(r => r.mode === mode);
      assert.equal(sample.length, before.length);
      for (const [i, row] of sample.entries()) {
        assert.equal(row.round, i);
        assert.equal(row.bytes, before[i].bytes);
        assert(Number.isFinite(row.metrics[key]));
      }
      const lower = sample.filter((row, i) => row.metrics[key] < before[i].metrics[key]).length;
      console.log([name, key, mode, sample.length, ...stats(sample.map(r => r.metrics[key])), lower].join("\t"));
    }
  }
}
