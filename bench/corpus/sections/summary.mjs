import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
function median(values) {
  assert(values.length && values.every(Number.isFinite));
  values.sort((a,b) => a - b);
  return (values[Math.floor(values.length / 2)] + values[Math.ceil(values.length / 2) - 1]) / 2;
}
for (const file of process.argv.slice(2)) {
  const all = readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line));
  for (const bytes of new Set(all.map(r => r.bytes))) {
    const rows = all.filter(r => r.bytes === bytes);
    const parser = !!rows[0].build;
    const modes = parser ? ["before", "after"] : rows.some(r => r.mode === "before") ? ["before", "full"] : ["full", "section"];
    const [a,b] = modes.map(name => rows.filter(r => (r.build ?? r.mode) === name));
    assert(a.length && a.length % 2 === 0 && a.length === b.length && rows.length === 2*a.length);
    assert(rows.every(r => r.version === rows[0].version && r.chapters === rows[0].chapters &&
      r.blocks === rows[0].blocks && (parser || r.jumps.length === 8)));
    assert(a.every((r,i) => r.round === i && b[i].round === i));
    console.log(file, bytes ?? rows[0].chapters, a.length, "pairs, medians and second-build wins", ...modes);
    const metrics = parser ? { parse: r => r.parse, find: r => r.find } : {
      available: r => r.available, reached: r => r.reached, mounted: r => r.mounted, ready: r => r.ready,
      longest: r => Math.max(...r.gaps), stalls: r => r.gaps.filter(n => n > 50).length,
      jumps: r => r.jumps.reduce((x,y) => x + y), full: r => r.full, native: r => r.native,
      fullAndNative: r => r.fullAndNative, route: r => r.ready + r.jumps.reduce((x,y) => x + y) + r.fullAndNative,
      ...(a[0].opened && { openMiB: r => r.opened.peak / 1024, navigationMiB: r => r.navigated.peak / 1024,
        fullMiB: r => r.finished.peak / 1024, collectedMiB: r => r.collected.rss / 1024 }),
    };
    for (const [name,metric] of Object.entries(metrics)) {
      console.log(name, median(a.map(metric)).toFixed(1), median(b.map(metric)).toFixed(1),
        a.filter((r,i) => metric(b[i]) < metric(r)).length);
    }
  }
}
