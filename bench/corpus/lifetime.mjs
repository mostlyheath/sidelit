// One process, one embedded reader. No forced collection until the final teardown check.
import { chromium } from "@playwright/test";
import { build, preview } from "vite";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";

const outDir = resolve(process.argv[2] ?? "test-results/lifetime");
if (process.argv[3] === "build") {
  await build({ configFile: false, root: "bench/corpus/lifetime", publicDir: false,
    resolve: { conditions: ["worker", "module", "browser", "development|production"] },
    worker: { format: "es" }, build: { outDir, target: "safari16", emptyOutDir: false } });
  process.exit(0);
}
assert(process.platform === "linux");
const opens = Number(process.argv[3] ?? 200);
const sizes = (process.argv[4] ?? "80,80,420,80,80,80,80,420,80,1280").split(",").map(Number);
const retain = process.argv[5] !== "discard";
assert(Number.isSafeInteger(opens) && opens > 0 && sizes.every(n => Number.isSafeInteger(n) && n > 0 && n <= 1280));
const server = await preview({ configFile: false, build: { outDir }, preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  await page.goto("http://127.0.0.1:" + server.httpServer.address().port);
  await page.waitForFunction(() => !!window.measure);
  const cdp = await page.context().newCDPSession(page);
  const processes = await browser.newBrowserCDPSession();
  async function memory() {
    const { nodes, jsEventListeners } = await cdp.send("Memory.getDOMCounters");
    const { usedSize, embedderHeapUsedSize } = await cdp.send("Runtime.getHeapUsage");
    const { processInfo } = await processes.send("SystemInfo.getProcessInfo");
    const renderer = processInfo.filter(p => p.type === "renderer").map(p => {
      const status = readFileSync("/proc/" + p.id + "/status", "utf8");
      return { rss: Math.round(Number(status.match(/^VmRSS:\s+(\d+) kB/m)[1]) / 1024),
        peak: Math.round(Number(status.match(/^VmHWM:\s+(\d+) kB/m)[1]) / 1024) };
    }).sort((a, b) => b.peak - a.peak)[0];
    return { ...renderer, nodes, jsEventListeners, js: Math.round(usedSize / 1048576), blink: Math.round(embedderHeapUsedSize / 1048576) };
  }
  const initial = await memory();
  console.log(JSON.stringify({ chromium: browser.version(), opens, sizes, retain, initial }));
  for (let i = 0; i < opens; i++) {
    const chapters = sizes[i % sizes.length];
    const sample = await page.evaluate(args => window.measure(...args), [i, chapters, retain]);
    const time = Object.fromEntries(Object.entries(sample).map(([k, v]) => [k, Math.round(v * 10) / 10]));
    console.log(JSON.stringify({ open: i + 1, chapters, ...time, ...await memory() }));
  }
  const saved = await page.evaluate(() => window.finish());
  assert.equal(saved, retain ? opens : 0);
  await page.waitForTimeout(250);
  const closed = await memory();
  await cdp.send("HeapProfiler.collectGarbage");
  const collected = await memory();
  console.log(JSON.stringify({ saved, closed, collected }));
  assert(collected.nodes < initial.nodes + 1000);
  // Leave room for browser bookkeeping and the small public anchors. Enable
  // for regression checks, omit when reproducing the historical retention.
  if (process.env.SCORRO_CHECK_HEAP === "1")
    assert(collected.js < initial.js + 12 + Math.ceil(saved / 1024), "Unexpected retained JS after disposal");
} finally {
  await browser.close();
  await server.close();
}
