// Diagnostic only. Use reopen.mjs for uninstrumented timing and memory.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { preview } from "vite";
import { LAST_REFERENCE } from "../scorro-report.ts";
import { findReport, longParagraphs } from "./find-report.mjs";

const outDir = resolve(process.argv[2] ?? "dist-playground");
const opens = Number(process.argv[3] ?? 4);
assert(Number.isSafeInteger(opens) && opens > 0);
const reports = [false, true].map(revised => Buffer.from(findReport(1280, revised)));
const server = await preview({ configFile: false, build: { outDir }, preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  await page.goto("http://127.0.0.1:" + server.httpServer.address().port);
  await page.locator('.scorro-reader[data-state="ready"]').waitFor();
  await page.evaluate(() => document.fonts.ready);
  if (process.env.SCORRO_PROFILE_READS === "1") await page.evaluate(() => {
    // Track group identity without keeping old DOM or the text alive.
    const read = new WeakSet();
    const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "innerText");
    Object.defineProperty(HTMLElement.prototype, "innerText", { ...descriptor, get() {
      if (this.classList.contains("sc-batch")) read.add(this);
      return descriptor.get.call(this);
    } });
    window.readCoverage = () => {
      const article = document.querySelector("article");
      const groups = [...article.querySelectorAll(":scope > .sc-batch")];
      return { eager: article.classList.contains("sc-eager"), groups: groups.length,
        prepared: groups.filter(group => read.has(group)).length };
    };
  });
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
    const coverage = await page.evaluate(async target => {
      const pane = document.querySelector("article").parentElement;
      const coverage = window.readCoverage?.();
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
      return coverage;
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
    function duration(names, from = start.ts) {
      let cursor = from, elapsed = 0;
      for (const span of main) {
        if (!names.includes(span.name)) continue;
        const until = Math.min(visible.ts, span.ts + span.dur);
        elapsed += Math.max(0, until - Math.max(cursor, span.ts));
        cursor = Math.max(cursor, until);
      }
      return ms(elapsed);
    }
    console.log(JSON.stringify({ chromium: browser.version(), longParagraphs: longParagraphs || undefined, open: i + 1, nodes, coverage,
      js: Math.round(usedSize / 1048576), blink: Math.round(embedderHeapUsedSize / 1048576),
      call: span(start, end), center: span(end, centered), presentation: span(centered, visible),
      total: span(start, visible), layout: duration(["Layout", "UpdateLayoutTree"]),
      gc: duration(["MajorGC", "MinorGC"]),
      // Rows can overlap. In particular, JS can synchronously force layout.
      afterCenter: {
        script: duration(["FunctionCall", "RunMicrotasks", "EvaluateScript"], centered.ts),
        events: duration(["EventDispatch"], centered.ts),
        layout: duration(["Layout", "UpdateLayoutTree"], centered.ts),
        paint: duration(["PrePaint", "Paint", "Layerize"], centered.ts),
      } }));
    events.length = 0;
  }
} finally {
  await browser.close();
  await server.close();
}
