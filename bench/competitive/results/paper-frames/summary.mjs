// Medians per open for interaction, per session for the renderer high-water mark.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
function median(values) {
  assert(values.length && values.every(Number.isFinite));
  values.sort((a, b) => a - b);
  return (values[Math.floor(values.length / 2)] + values[Math.ceil(values.length / 2) - 1]) / 2;
}
for (const file of process.argv.slice(2)) {
  const rows = readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line));
  const { mode, chromium, chapters, disk } = rows[0];
  assert.equal(rows.length, 4);
  for (const build of ["before", "after"]) {
    const runs = rows.filter(r => r.build === build);
    assert.deepEqual(runs.map(r => r.round), [1, 2]);
    assert(runs.every(r => r.mode === mode && r.fixture === "paper" && r.chromium === chromium &&
      r.chapters === chapters && r.disk === disk && r.opens.length === (mode === "settled" ? 1 : 4)));
    const opens = runs.flatMap(r => r.opens);
    const results = mode === "early-switch"
      ? { visibleMs: median(opens.map(o => o.visibleMs)) }
      : { nativeMs: median(opens.map(o => o.nativeMs)),
          ...(mode === "settled" ? { idleGap: median(opens.map(o => o.idleGap)) } : opens[0].openMs === undefined ? {} : {
            readyMs: median(opens.map(o => o.openMs)), combinedMs: median(opens.map(o => o.openMs + o.nativeMs)),
          }),
          firstReadyPeak: median(runs.map(r => r.opens[0].ready.peak)),
          firstReadyHeap: median(runs.map(r => r.opens[0].ready.js)) };
    console.log(file, build, JSON.stringify({ ...results, sessionPeak: median(runs.map(r => r.closed.peak)),
      collected: median(runs.map(r => r.collected.rss)) }));
  }
}
