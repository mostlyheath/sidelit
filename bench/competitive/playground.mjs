// Measure the complete Scorro playground including file decoding and the built-in Find action.
import { chromium } from "@playwright/test";
import { preview } from "vite";
import { readFileSync } from "node:fs";
import { loadavg } from "node:os";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { scorroReport, LAST_REFERENCE } from "../scorro-report.ts";

const sizes = { small: 80, medium: 420, large: 1280 };
const notes = process.env.SCORRO_NOTES === "1";
const chooser = notes && process.env.SCORRO_CHOOSER === "1";
async function session(round, size, port, build) {
  const chapters = size === "note" ? 32 : sizes[size];
  const buffer = Buffer.from(scorroReport(chapters));
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({viewport: {width: 1280, height: 860}});
    await page.goto("http://127.0.0.1:" + port + "/");
    await page.locator('.scorro-reader[data-state="ready"]').waitFor();
    await page.evaluate(() => document.fonts.ready);
    const cdp = await browser.newBrowserCDPSession();
    const memory = async () => {
      if (process.platform !== "linux") return null;
      const {processInfo} = await cdp.send("SystemInfo.getProcessInfo");
      return Math.max(...processInfo.filter(p => p.type === "renderer").map(p =>
        Number(readFileSync("/proc/" + p.id + "/status", "utf8").match(/^VmHWM:\s+(\d+) kB/m)[1])/1024));
    };
    const priorPeak = await memory();
    for (let open = 1; open <= 3; open++) {
      const name = size + "-" + open + ".md";
      const load = loadavg()[0];
      const clock = await page.evaluateHandle(name => {
        const clock = { first: 0, ready: 0, gap: 0 };
        document.addEventListener("change", () => {
          const start = performance.now();
          let last = start;
          const check = () => {
            const now = performance.now();
            clock.gap = Math.max(clock.gap, now - last);
            last = now;
            const article = document.querySelector("article");
            if (article?.ariaLabel === name) {
              if (!clock.first) {
                const p = article.querySelector("p");
                if (p?.textContent.startsWith("The observatory logged")) {
                  const r = p.getBoundingClientRect();
                  if (r.top >= 0 && r.bottom <= innerHeight && r.width) clock.first = performance.now() - start;
                }
              }
              if (clock.first && article.closest(".scorro-reader").dataset.state === "ready") {
                clock.ready = performance.now() - start;
                return;
              }
            }
            requestAnimationFrame(check);
          };
          requestAnimationFrame(check);
        }, {capture: true, once: true});
        return clock;
      }, name);
      const file = { name, mimeType: "text/markdown", buffer };
      if (chooser) {
        // Exercise work triggered by the button. Supply the file as soon as
        // the chooser opens, keeping the same clock from the change event.
        const [picker] = await Promise.all([
          page.waitForEvent("filechooser"),
          page.getByRole("button", { name: "Open local file" }).click(),
        ]);
        await picker.setFiles(file);
      } else await page.locator("input[type=file]").setInputFiles(file);
      await page.waitForFunction(c => c.ready > 0, clock);
      const result = await clock.jsonValue();
      await clock.dispose();
      const peak = await memory();
      const coverage = await page.evaluate(() => {
        const article = document.querySelector("article");
        return {sections: article.querySelectorAll("h2").length - 1, math: article.querySelectorAll(".katex").length,
          tables: article.querySelectorAll("table").length};
      });
      assert.equal(coverage.sections, chapters);
      assert.equal(coverage.math, Math.ceil(chapters / 24));
      assert.equal(coverage.tables, coverage.math);
      const end = page.locator("article p[data-block]").last();
      assert.equal(await end.textContent(), LAST_REFERENCE);
      if (notes) {
        console.log(JSON.stringify({ size, round, open, build, chooser, ...result, peak, load, browser: browser.version() }));
        continue;
      }
      // A separate workload. Keep the ordinary scrolling and built-in Find
      // benchmark unchanged, and do not mix these samples with its results.
      if (process.env.SCORRO_BROWSER_FIND === "1") {
        const idleGap = await page.evaluate(async () => {
          const start = performance.now();
          let previous = start, gap = 0;
          while (previous - start < 5000) {
            await new Promise(requestAnimationFrame);
            const now = performance.now();
            gap = Math.max(gap, now - previous);
            previous = now;
          }
          return gap;
        });
        const idlePeak = await memory();
        const browserFind = await page.evaluate(async reference => {
          const start = performance.now();
          if (!window.find(reference)) throw Error("Missing reference");
          const range = getSelection().getRangeAt(0);
          range.startContainer.parentElement.scrollIntoView({ block: "center" });
          await new Promise(requestAnimationFrame);
          await new Promise(requestAnimationFrame);
          const rect = range.getBoundingClientRect();
          const pane = document.querySelector(".sc-scroll").getBoundingClientRect();
          if (!rect.height || rect.bottom <= pane.top || rect.top >= pane.bottom || range.toString() !== reference)
            throw Error("Search result outside reader");
          return performance.now() - start;
        }, LAST_REFERENCE);
        console.log(JSON.stringify({ size, round, build, ...result, idleGap, browserFind,
          peak, idlePeak, searchPeak: await memory(), load, browser: browser.version() }));
        return;
      }
      const scrollGap = await page.evaluate(async () => {
        const view = document.querySelector(".sc-scroll");
        await document.fonts.ready;
        const tick = () => new Promise(resolve => requestAnimationFrame(resolve));
        let previous = await tick(), gap = 0;
        for (let i = 0; i < 48; i++) {
          view.scrollTop += 180;
          const next = await tick();
          gap = Math.max(gap, next - previous);
          previous = next;
        }
        if (view.scrollTop < 8000) throw Error("Scroll failed");
        view.scrollTop = 0;
        await tick();
        return gap;
      });
      await page.locator(".sc-top").getByRole("button", { name: "Find in document" }).click();
      const search = await end.evaluateHandle(node => {
        const timer = {elapsed: 0};
        document.addEventListener("input", () => {
          const start = performance.now();
          const check = () => {
            const r = node.getBoundingClientRect();
            const v = node.closest(".sc-scroll").getBoundingClientRect();
            if (r.bottom > v.top && r.top < v.bottom) timer.elapsed = performance.now() - start;
            else requestAnimationFrame(check);
          };
          requestAnimationFrame(check);
        }, {capture: true, once: true});
        return timer;
      });
      await page.locator(".sc-find input").fill(LAST_REFERENCE);
      await page.waitForFunction(t => t.elapsed > 0, search);
      const find = (await search.jsonValue()).elapsed;
      await search.dispose();
      console.log(JSON.stringify({ size, round, open, build, ...result, scrollGap, find, priorPeak, peak, load, browser: browser.version() }));
    }
  } finally { await browser.close(); }
}
const serve = (port, outDir) => preview({
  configFile: "vite.scorro.config.ts", build: outDir ? { outDir: resolve(outDir) } : {},
  preview: { host: "127.0.0.1", port, strictPort: true },
});
const server = await serve(5197);
try {
  if (process.env.SCORRO_BASELINE) {
    const baseline = await serve(5198, process.env.SCORRO_BASELINE);
    try {
      for (let round = 1; round <= 4; round++) {
        for (const size of notes ? ["note", "small"] : ["large"]) {
          for (const port of round % 2 ? [5198, 5197] : [5197, 5198]) {
            await session(round, size, port, port === 5198 ? "before" : "after");
          }
        }
      }
    } finally { await baseline.close(); }
  } else {
    for (let round = 1; round <= 3; round++) {
      const order = Object.keys(sizes);
      for (const size of order.slice(round-1).concat(order.slice(0,round-1))) await session(round, size, 5197);
    }
  }
} finally { await server.close(); }
