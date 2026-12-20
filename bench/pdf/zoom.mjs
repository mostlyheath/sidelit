// Alternate two production frontends within each browser. No instrumentation
// is installed in the reader. Pixel readback happens after all timed cycles.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium, firefox, webkit } from "@playwright/test";
import { preview } from "vite";
import { installMock } from "../../browser/mock.ts";
import { memory, rendererPid } from "../renderer-memory.ts";
import { fixtures, report } from "./fixtures.mjs";

const engines = [chromium, firefox, webkit].filter(engine =>
  !process.env.PDF_BROWSER || process.env.PDF_BROWSER === engine.name());
const builds = process.argv.slice(2);
assert(engines.length && builds.length === 2);
const input = report({ ...fixtures.atlas, pages: 1 });

async function open(browser, server, width) {
  const page = await browser.newPage({ viewport: { width, height: 860 }, deviceScaleFactor: width === 390 ? 2 : 1 });
  await page.addInitScript(installMock, { root: "", files: {}, open: [], targets: [] });
  await page.goto("http://127.0.0.1:" + server.httpServer.address().port);
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Read PDF…", exact: true }).click();
  await (await chooser).setFiles({ name: "atlas.pdf", mimeType: "application/pdf", buffer: input });
  await page.locator(".pdf-text").filter({ hasText: "Record 1 complete" }).waitFor();
  return page;
}

async function cycle(page, verify) {
  await page.bringToFront();
  return page.evaluate(async verify => {
    const canvas = () => document.querySelector(".pdf-page canvas");
    const fit = canvas();
    const marks = [];
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    await frame();
    for (const scale of [1.25, 1.5, 2, 1]) {
      const old = canvas();
      const button = document.querySelector('[aria-label="' + (scale === 1 ? "Fit to width" : "Zoom in") + '"]');
      const start = performance.now();
      button.click();
      do {
        await frame();
        if (performance.now() - start > 10000) throw Error("Zoom timed out");
      } while (!canvas() || old === canvas() ||
        !document.querySelector(".pdf-text")?.textContent.includes("Record 1 complete"));
      const elapsed = performance.now() - start;
      const current = canvas();
      if (Math.abs(current.width - fit.width * scale) > 2 || (scale === 1 && current !== fit)) {
        throw Error("Unexpected raster size or missing cached fit");
      }
      if (!verify) {
        marks.push(Math.round(elapsed * 10) / 10);
        continue;
      }
      const { width, height } = current;
      const copy = current.cloneNode(false);
      const ctx = copy.getContext("2d");
      ctx.drawImage(current, 0, 0);
      const bytes = ctx.getImageData(0, 0, width, height).data;
      if (!bytes.some((v, i) => i % 4 !== 3 && v < 128)) throw Error("Blank output");
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
        b => b.toString(16).padStart(2, "0")).join("");
      marks.push({ width, height, bitmap: !!current.getContext("bitmaprenderer"), hash });
    }
    return marks;
  }, verify);
}

// Keep GC, RSS sampling and browser traces out of all latency tests.
async function zoomMemory(server, width, build) {
  const browser = await chromium.launch();
  try {
    const page = await open(browser, server, width);
    const pid = await rendererPid(page);
    const cdp = await page.context().newCDPSession(page);
    const sample = async collect => {
      if (collect) await cdp.send("HeapProfiler.collectGarbage");
      await page.waitForTimeout(100);
      const { rss } = await memory(pid);
      return Math.round(rss / 1024);
    };
    const start = await sample(true);
    const cycles = [];
    for (let i = 0; i < 5; i++) {
      await cycle(page, false);
      cycles.push(await sample(false));
    }
    const live = await sample(true);
    const output = await cycle(page, true);
    await page.getByRole("button", { name: "Close PDF" }).click();
    const closed = await sample(true);
    return { build, width, chromium: browser.version(), start, cycles, live, closed, output };
  } finally { await browser.close(); }
}

const servers = [];
try {
  for (const dir of builds) servers.push(await preview({ configFile: false, build: { outDir: resolve(dir) },
    preview: { host: "127.0.0.1", port: 0 } }));
  if (process.env.PDF_ZOOM_MEMORY === "1") {
    assert(process.platform === "linux" && engines.includes(chromium));
    for (const width of [1280, 390]) {
      const before = await zoomMemory(servers[0], width, "before");
      const current = await zoomMemory(servers[1], width, "current");
      assert.equal(before.chromium, current.chromium);
      assert.deepEqual(current.output, before.output);
      assert.equal(current.output.filter(m => m.bitmap).length, 3);
      console.log(JSON.stringify(before));
      console.log(JSON.stringify(current));
    }
  } else for (const engine of engines) for (const width of [1280, 390]) {
    const browser = await engine.launch({ executablePath: engine === webkit ? process.env.WEBKIT_EXECUTABLE : undefined });
    try {
      const pages = [];
      for (const server of servers) {
        const page = await open(browser, server, width);
        await cycle(page, false);
        pages.push(page);
      }
      const times = [[], []];
      for (let i = 0; i < 10; i++) {
        for (const idx of i % 2 ? [1, 0] : [0, 1]) times[idx].push(await cycle(pages[idx], false));
      }
      const baseline = await cycle(pages[0], true);
      const candidate = await cycle(pages[1], true);
      assert.deepEqual(candidate.map(m => ({ ...m, bitmap: false })), baseline);
      const transfers = candidate.filter(m => m.bitmap).length;
      if (engine === chromium || engine === firefox) assert.equal(transfers, 3);
      console.log(JSON.stringify({ engine: engine.name(), version: browser.version(), width, times, candidate }));
    } finally { await browser.close(); }
  }
} finally {
  for (const server of servers) await server.close();
}
