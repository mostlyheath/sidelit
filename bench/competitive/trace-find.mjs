// Diagnostic only. Use readers.perf.ts without tracing for the comparison.
import { chromium } from "@playwright/test";
import { preview } from "vite";
import { writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { resolve } from "node:path";

const outDir = resolve("test-results/reader-comparison/trace");
const server = await preview({ configFile: false, build: { outDir }, preview: { host: "127.0.0.1", port: 0 } });
const url = "http://127.0.0.1:" + server.httpServer.address().port;
function summarize(events) {
  const markers = ["scroll-start", "scroll-end", "find-start", "find-return", "center-end", "visible"]
    .map(name => events.find(e => e.name === name && e.cat.includes("blink.user_timing")));
  if (markers.some(m => !m)) throw Error("Build with --mode find-trace first");
  const { pid, tid } = markers[0];
  const main = events.filter(e => e.pid === pid && e.tid === tid && e.ph === "X").sort((a,b) => a.ts - b.ts);
  const ms = us => Math.round(us / 100) / 10;
  const phases = {};
  for (const [i, start] of markers.slice(0, -1).entries()) {
    const end = markers[i + 1];
    const totals = {elapsed: ms(end.ts - start.ts)};
    for (const name of ["UpdateLayoutTree", "Layout", "InlineNode::ShapeTextIncludingFirstLine", "PrePaint", "Paint", "FireIdleCallback"]) {
      const spans = main.filter(e => e.name === name && e.ts >= start.ts && e.ts < end.ts);
      // Paint can nest inside Paint. Count the union for each event name.
      let cursor = start.ts, duration = 0;
      for (const span of spans) {
        const until = Math.min(end.ts, span.ts + span.dur);
        duration += Math.max(0, until - Math.max(cursor, span.ts));
        cursor = Math.max(cursor, until);
      }
      if (spans.length) totals[name] = [ms(duration), spans.length];
    }
    phases[start.name] = totals;
  }
  return phases;
}
try {
  for (const chapters of [1280, 420, 80]) {
    for (const name of ["scorro", "markdown-it", "settled"]) {
      if (name === "settled" && chapters !== 1280) continue;
      const browser = await chromium.launch();
      try {
        const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
        const cdp = await page.context().newCDPSession(page);
        const reader = name === "settled" ? "scorro&settled" : name;
        await page.goto(url + "/?name=" + reader + "&chapters=" + chapters);
        await page.waitForFunction(() => !!window.measure);
        const events = [];
        cdp.on("Tracing.dataCollected", ({ value }) => events.push(...value));
        await cdp.send("Tracing.start", { categories: "-*,devtools.timeline,blink.user_timing,blink" });
        const timings = await page.evaluate(() => window.measure());
        const complete = new Promise(resolve => cdp.once("Tracing.tracingComplete", resolve));
        await cdp.send("Tracing.end");
        await complete;
        writeFileSync(outDir + "/" + name + "-" + chapters + ".json.gz", gzipSync(JSON.stringify({traceEvents: events})));
        console.log(JSON.stringify({name, chapters, chromium: browser.version(), ...timings, phases: summarize(events)}));
      } finally { await browser.close(); }
    }
  }
} finally { await server.close(); }
