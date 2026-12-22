// Diagnostic only. Use reopen.mjs for uninstrumented timing and memory.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { preview } from "vite";
import { LAST_REFERENCE, scorroReport } from "../scorro-report.ts";

const outDir = resolve(process.argv[2] ?? "dist-playground");
const opens = Number(process.argv[3] ?? 4);
assert(Number.isSafeInteger(opens) && opens > 0);
const reports = [false, true].map(revised => Buffer.from(scorroReport(1280, revised)));
const server = await preview({ configFile: false, build: { outDir }, preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  await page.goto("http://127.0.0.1:" + server.httpServer.address().port);
  await page.locator('.scorro-reader[data-state="ready"]').waitFor();
  await page.evaluate(() => document.fonts.ready);
  const cdp = await page.context().newCDPSession(page);
  const events = [];
  cdp.on("Tracing.dataCollected", ({ value }) => events.push(...value));

  for (let i = 0; i < opens; i++) {
    const name = "revision-" + i + ".md";
    await cdp.send("Tracing.start", { categories: "-*,devtools.timeline,blink.user_timing,blink_gc,v8" });
    await page.locator("input[type=file]").setInputFiles({ name, mimeType: "text/markdown", buffer: reports[i % 2] });
    await page.waitForFunction(name =>
      document.querySelector('.scorro-reader[data-state="ready"] article')?.ariaLabel === name, name);
    const { nodes } = await cdp.send("Memory.getDOMCounters");
    const { usedSize, embedderHeapUsedSize } = await cdp.send("Runtime.getHeapUsage");
    await page.evaluate(async target => {
      const pane = document.querySelector("article").parentElement;
      performance.mark("search-start");
      if (!window.find(target)) throw Error("Missing native match");
      performance.mark("search-end");
      const range = getSelection().getRangeAt(0);
      range.startContainer.parentElement.scrollIntoView({ block: "center" });
      performance.mark("centered");
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      const box = range.getBoundingClientRect(), rect = pane.getBoundingClientRect();
      if (range.toString() !== target || !box.height || box.top >= rect.bottom || box.bottom <= rect.top)
        throw Error("Native result offscreen");
      performance.mark("visible");
    }, LAST_REFERENCE);
    const complete = new Promise(done => cdp.once("Tracing.tracingComplete", done));
    await cdp.send("Tracing.end");
    await complete;

    const [start, end, centered, visible] = ["search-start", "search-end", "centered", "visible"].map(name =>
      events.find(e => e.name === name && e.cat.includes("blink.user_timing")));
    assert(start && end && centered && visible, "Incomplete Chromium trace");
    const main = events.filter(e => e.ph === "X" && e.pid === start.pid && e.tid === start.tid &&
      e.ts >= start.ts && e.ts < visible.ts).sort((a, b) => a.ts - b.ts);
    const ms = us => Math.round(us / 100) / 10;
    // A trace mark can carry both a wall timestamp and renderer thread ticks.
    // Leave thread time absent where the tracing backend provides only wall time.
    const span = (a, b) => ({
      wall: ms(b.ts - a.ts),
      thread: Number.isFinite(a.tts) && Number.isFinite(b.tts) ? ms(b.tts - a.tts) : undefined,
    });
    function duration(names) {
      let cursor = start.ts, elapsed = 0;
      for (const span of main) {
        if (!names.includes(span.name)) continue;
        const until = Math.min(visible.ts, span.ts + span.dur);
        elapsed += Math.max(0, until - Math.max(cursor, span.ts));
        cursor = Math.max(cursor, until);
      }
      return ms(elapsed);
    }
    console.log(JSON.stringify({ chromium: browser.version(), open: i + 1, nodes,
      js: Math.round(usedSize / 1048576), blink: Math.round(embedderHeapUsedSize / 1048576),
      call: span(start, end), center: span(end, centered), presentation: span(centered, visible),
      total: span(start, visible), layout: duration(["Layout", "UpdateLayoutTree"]),
      gc: duration(["MajorGC", "MinorGC"]) }));
    events.length = 0;
  }
} finally {
  await browser.close();
  await server.close();
}
