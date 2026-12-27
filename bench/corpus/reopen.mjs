// Run against built playgrounds. Only the final teardown check requests GC.
// All measurements use public synthetic text, never a user-selected file.
import { chromium } from "@playwright/test";
import { preview } from "vite";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { LAST_REFERENCE, scorroManual, scorroPaper } from "../scorro-report.ts";
import { findReport, longParagraphs } from "./find-report.mjs";

const fixture = process.env.SCORRO_PAPER === "1" ? "paper" : process.env.SCORRO_MANUAL === "1" ? "manual" : undefined;
if (fixture) assert.ok(!longParagraphs);
const report = fixture === "paper" ? scorroPaper : fixture ? scorroManual : findReport;
const chapters = process.env.SCORRO_CHAPTERS ? Number(process.env.SCORRO_CHAPTERS) : 1280;
const capacity = process.env.SCORRO_CAPACITY === "1";
if (capacity) assert(fixture === "paper" && [2400, 3600, 4780].includes(chapters) &&
  process.env.SCORRO_DISK_INPUT === "1" && !process.argv[3] && process.argv[4] === "native");
else assert.ok(chapters === 1280 || (fixture === "paper" && chapters === 2400));
const reports = [false, true].map(revised => Buffer.from(report(chapters, revised)));
if (fixture === "paper") assert.ok(reports.every(buffer => buffer.byteLength <= (capacity ? 8 : 4) * 1024 * 1024));
const mib = bytes => Math.round(bytes / 1048576);
// Playwright's in-memory file transport allocates in the renderer. Keep
// that historical benchmark and measure ordinary file paths separately.
const disk = process.env.SCORRO_DISK_INPUT === "1";

async function session(url, build, mode, round) {
  const browser = await chromium.launch();
  const directory = disk ? mkdtempSync(join(tmpdir(), "scorro-reopen-")) : undefined;
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    const cdp = await page.context().newCDPSession(page);
    const processes = await browser.newBrowserCDPSession();
    await page.goto(url);
    await page.locator('.scorro-reader[data-state="ready"]').waitFor();
    await page.evaluate(() => document.fonts.ready);

    async function sample() {
      const { nodes, jsEventListeners } = await cdp.send("Memory.getDOMCounters");
      const { usedSize, embedderHeapUsedSize } = await cdp.send("Runtime.getHeapUsage");
      const { processInfo } = await processes.send("SystemInfo.getProcessInfo");
      const renderer = processInfo.filter(p => p.type === "renderer").map(p => {
        const status = readFileSync("/proc/" + p.id + "/status", "utf8");
        const rss = mib(Number(status.match(/^VmRSS:\s+(\d+) kB/m)[1]) * 1024);
        const peak = mib(Number(status.match(/^VmHWM:\s+(\d+) kB/m)[1]) * 1024);
        return { rss, peak };
      }).sort((a, b) => b.peak - a.peak)[0];
      assert(renderer);
      return { ...renderer, nodes, jsEventListeners, js: mib(usedSize), blink: mib(embedderHeapUsedSize) };
    }
    async function open(index, buffer, waitForReady = true) {
      const name = "revision-" + index + ".md";
      const path = directory && join(directory, name);
      if (path) writeFileSync(path, buffer);
      await page.locator("input[type=file]").setInputFiles(path || { name, mimeType: "text/markdown", buffer });
      if (!waitForReady) {
        await page.waitForFunction(name => document.querySelector("article")?.ariaLabel === name, name);
        return;
      }
      await page.waitForFunction(name =>
        document.querySelector('.scorro-reader[data-state="ready"] article')?.ariaLabel === name, name);
    }
    const initial = await sample();
    const opens = [];
    for (let i = 0; i < (capacity || mode === "settled" ? 1 : 4); i++) {
      const early = mode === "early-switch";
      const start = performance.now();
      await open(i, reports[i % 2], !early);
      const openMs = early ? undefined : Math.round(performance.now() - start);
      const ready = early ? undefined : await sample();
      const idleGap = mode === "settled" ? await page.evaluate(async () => {
        const start = performance.now();
        let previous = start, gap = 0;
        while (previous - start < 5000) {
          await new Promise(requestAnimationFrame);
          const now = performance.now();
          gap = Math.max(gap, now - previous);
          previous = now;
        }
        return Math.round(gap);
      }) : undefined;
      const elapsed = early ? undefined : await page.evaluate(async ({ mode, target, chapters }) => {
        const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
        const article = document.querySelector("article");
        if (article.querySelectorAll("h2").length !== chapters + 1) throw Error("Missing sections");
        if (mode === "switch") return;
        const start = performance.now();
        if (!window.find(target)) throw Error("Native search failed");
        const range = getSelection().getRangeAt(0);
        range.startContainer.parentElement.scrollIntoView({ block: "center" });
        await frame();
        await frame();
        const rect = range.getBoundingClientRect(), pane = article.parentElement.getBoundingClientRect();
        if (range.toString() !== target || rect.bottom <= pane.top || rect.top >= pane.bottom || !rect.height)
          throw Error("Wrong search destination");
        return Math.round(performance.now() - start);
      }, { mode, target: LAST_REFERENCE, chapters });
      let visibleMs, stage;
      if (mode === "switch" || early) {
        await page.locator(".sc-top").getByRole("button", { name: "Find in document" }).click();
        await page.locator(".sc-find input").fill(LAST_REFERENCE);
        await page.waitForFunction(() => document.querySelector(".sc-find [role=status]")?.textContent === "1 / 1");
        assert(await page.evaluate(target => {
          const el = [...document.querySelectorAll("article p[data-block]")].at(-1);
          const r = el.getBoundingClientRect(), v = el.closest(".sc-scroll").getBoundingClientRect();
          return el.textContent === target && r.height && r.top < v.bottom && r.bottom > v.top;
        }, LAST_REFERENCE));
        if (early) {
          visibleMs = Math.round(performance.now() - start);
          stage = await page.locator(".scorro-reader").getAttribute("data-state");
        }
        await page.keyboard.press("Escape");
        await page.waitForTimeout(800);
      }
      const trial = fixture && await page.evaluate(() => globalThis.__scorroTrial);
      if (fixture && mode === "native" && build === "after" && process.env.VITE_WASM_PACK === "1") assert.ok(trial?.packedNodes);
      opens.push({ trial, openMs, ready, after: await sample(), idleGap, nativeMs: elapsed, visibleMs, stage });
    }
    await open("end", Buffer.from("# End\n\nFinished."));
    await page.waitForTimeout(250);
    const closed = await sample();
    await cdp.send("HeapProfiler.collectGarbage");
    const collected = await sample();
    console.log(JSON.stringify({ round, build, mode, fixture, chapters, ...(capacity && { bytes: reports[0].length }), disk: disk || undefined, chromium: browser.version(), longParagraphs: longParagraphs || undefined,
      initial, opens, closed, collected }));
    // Allow browser and framework bookkeeping. A retained report has over 75,000 nodes.
    assert(collected.nodes < initial.nodes + 1000, "Unexpected retained DOM after replacing report");
    assert(collected.js < initial.js + 12, "Unexpected retained JS after replacing report");
  } finally {
    if (directory) rmSync(directory, { recursive: true, force: true });
    await browser.close();
  }
}

if (process.platform !== "linux") throw Error("Local Linux Chromium and /proc are required.");
const modes = ["switch", "native", "settled"];
if (process.argv[4]) assert([...modes, "early-switch"].includes(process.argv[4]), "Unknown workload");
const current = process.argv[2] ?? "dist-playground";
const baseline = process.argv[3];
const builds = baseline ? [["before", baseline], ["after", current]] : [["current", current]];
for (const round of baseline ? [1, 2] : [1]) {
  for (const [build, outDir] of round === 1 ? builds : [...builds].reverse()) {
    const server = await preview({ configFile: false, build: { outDir: resolve(outDir) },
      preview: { host: "127.0.0.1", port: 0 } });
    try {
      for (const mode of process.argv[4] ? [process.argv[4]] : modes) {
        await session("http://127.0.0.1:" + server.httpServer.address().port, build, mode, round);
      }
    } finally { await server.close(); }
  }
}
