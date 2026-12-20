import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const rows = readFileSync(process.argv[2] || new URL("zoom.jsonl", import.meta.url),
  "utf8").trim().split("\n").map(line => JSON.parse(line));
const median = values => {
  const sorted = values.toSorted((a, b) => a - b);
  return ((sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2).toFixed(1);
};
console.log("Warm page redraws in milliseconds. Twelve measured cycles per variant and browser. Zoom excludes returns to fit.\n");
console.log("| Browser | Variant | 125% | 150% | 200% | Fit | Zoom | Zoom p95 | Faster zooms vs stock |");
console.log("| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
for (const engine of ["chromium", "firefox"]) {
  const group = rows.filter(row => row.engine === engine);
  assert.deepEqual(group.map(row => row.variant), ["stock", "direct", "replay", "bitmap"]);
  const baseline = group[0].times.filter((_, i) => i % 4 !== 3);
  assert.equal(new Set(group[0].hashes).size, 4);
  for (const { version, variant, times, hashes } of group) {
    assert.equal(version, group[0].version);
    assert.deepEqual(hashes, group[0].hashes);
    assert.equal(times.length, 48);
    assert(times.every(t => t >= 0 && Number.isFinite(t)));
    const zoom = times.filter((_, i) => i % 4 !== 3);
    const levels = [0, 1, 2, 3].map(j => median(times.filter((_, i) => i % 4 === j)));
    const wins = zoom.filter((t, i) => t < baseline[i]).length;
    const p95 = zoom.toSorted((a, b) => a - b)[Math.ceil(zoom.length * .95) - 1];
    console.log("| " + [engine + " " + version, variant, ...levels, median(zoom), p95,
      variant === "stock" ? "—" : wins + "/" + zoom.length].join(" | ") + " |");
  }
}
