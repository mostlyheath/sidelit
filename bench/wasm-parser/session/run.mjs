import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { build, preview } from "vite";
import { config } from "../../corpus/update/config.mjs";
import { manualText, edits, stationFor } from "../../corpus/update/edits.mjs";

const count = Number(process.argv[2] ?? 10000);
const rounds = Number(process.argv[3] ?? 4);
const trace = process.argv.includes("--trace");
assert(Number.isInteger(count) && count > 0 && count <= 10000 && count % 100 === 0);
assert(Number.isInteger(rounds) && rounds >= 0);

// The edit generator runs outside the page. The models receive identical
// editor-style UTF-16 replacements, without parser or block hints.
const text = manualText();
function changes() {
  let source = text;
  const ops = [];
  for (let i = 0; i < count / 100; i++) {
    for (const [kind, before, after] of edits(stationFor(i))) {
      const start = source.indexOf(before);
      assert(start >= 0);
      const common = Math.min(before.length, after.length);
      let prefix = 0, suffix = 0;
      while (prefix < common && before[prefix] === after[prefix]) prefix++;
      while (suffix < common - prefix && before.at(-suffix - 1) === after.at(-suffix - 1)) suffix++;
      const from = start + prefix, to = start + before.length - suffix;
      const insert = after.slice(prefix, after.length - suffix);
      ops.push({ kind, from, to, insert });
      source = source.slice(0, from) + insert + source.slice(to);
    }
  }
  return ops;
}
const ops = changes();
const site = {
  ...config,
  root: "bench/wasm-parser/session",
  build: { ...config.build, outDir: resolve("test-results/scorro-session/site"), assetsInlineLimit: 0 },
};
await build(site);
const server = await preview(site);
let browser;
const log = obj => console.log(JSON.stringify(obj));

// Keep tracing out of normal runs. Count only main-thread GC events between
// the page marks, excluding the forced collections used for heap snapshots.
async function measure(page, cdp) {
  const events = [];
  if (trace) {
    const keep = new Set(["session-start", "session-stop", "MinorGC", "MajorGC"]);
    cdp.on("Tracing.dataCollected", ({ value }) => {
      for (const e of value) if (keep.has(e.name)) events.push(e);
    });
    await cdp.send("Tracing.start", {
      categories: "-*,devtools.timeline,blink.user_timing,v8",
      transferMode: "ReportEvents",
    });
  }
  const { slow, ...metrics } = await page.evaluate(enabled => window.run(enabled), trace);
  if (!trace) return metrics;
  const done = new Promise(resolve => cdp.once("Tracing.tracingComplete", resolve));
  await cdp.send("Tracing.end");
  await done;
  const start = events.find(e => e.name === "session-start");
  const stop = events.find(e => e.name === "session-stop");
  assert(start && stop && start.ts < stop.ts, "missing page marks");
  const gc = events.filter(e => e.pid === start.pid && e.tid === start.tid &&
    e.ph === "X" && e.ts >= start.ts && e.ts < stop.ts &&
    (e.name === "MinorGC" || e.name === "MajorGC"));
  const pauses = gc.map(e => [(e.ts - start.ts) / 1000, e.dur / 1000]);
  metrics.gc = {
    minor: gc.filter(e => e.name === "MinorGC").length,
    major: gc.filter(e => e.name === "MajorGC").length,
    ms: pauses.reduce((sum, [, duration]) => sum + duration, 0),
    longest: Math.max(0, ...pauses.map(p => p[1])),
    overlap: slow.filter(([t, d]) => pauses.some(([p, n]) => t < p + n && p < t + d)).length,
  };
  return metrics;
}

try {
  browser = await chromium.launch();
  async function pageForRun() {
    const page = await browser.newPage();
    await page.goto(server.resolvedUrls.local[0]);
    return page;
  }
  const page = await pageForRun();
  const verified = await page.evaluate(args => window.verify(args), { text, ops });
  log({ chromium: browser.version(), units: text.length, ...verified });
  await page.close();
  let checksum;
  const names = ["current", "wasmEdit", "wasmSnapshot", "ranged"];
  for (let round = 0; round < rounds; round++) {
    for (const name of names) {
      const page = await pageForRun();
      const cdp = await page.context().newCDPSession(page);
      const heap = async () => {
        await cdp.send("HeapProfiler.collectGarbage");
        const { usedSize } = await cdp.send("Runtime.getHeapUsage");
        return usedSize;
      };
      const empty = await heap();
      const timing = await page.evaluate(args => window.setup(args), { text, edits: ops, name });
      const loaded = await heap();
      const metrics = await measure(page, cdp);
      checksum ??= metrics.checksum;
      assert.equal(metrics.checksum, checksum);
      assert.equal(metrics.count, verified.hits);
      const retained = await heap();
      await page.evaluate(() => window.finish());
      const closed = await heap();
      log({ round: round + 1, name, ...timing, ...metrics, empty, loaded, retained, closed });
      await page.close();
    }
    names.push(names.shift());
  }
} finally {
  try {
    await browser?.close();
  } finally {
    await server.close();
  }
}
