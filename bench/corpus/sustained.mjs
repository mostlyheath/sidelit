import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { build, preview } from "vite";
import { config } from "./update/config.mjs";

const edits = Number(process.argv[2] ?? 10000);
const readTree = process.argv.includes("--read-tree");
const activeFind = process.argv.includes("--active-find");
assert(Number.isInteger(edits) && edits > 0 && edits <= 10000 && edits % 100 === 0);
function stats(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const at = p => +sorted[Math.ceil(sorted.length * p) - 1].toFixed(2);
  return { n: values.length, p50: at(.5), p95: at(.95), p99: at(.99), max: at(1),
    over16: values.filter(n => n > 16).length, over50: values.filter(n => n > 50).length };
}
const site = { ...config, build: { ...config.build, outDir: resolve("test-results/scorro-sustained"),
  rolldownOptions: { input: resolve(config.root, "sustained.html") } } };
await build(site);
const server = await preview(site);
let browser;
try {
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  const cdp = await page.context().newCDPSession(page);
  let workers = 0;
  page.on("worker", () => workers++);
  const memory = async () => {
    await cdp.send("HeapProfiler.collectGarbage");
    const { usedSize, embedderHeapUsedSize } = await cdp.send("Runtime.getHeapUsage");
    const { nodes, jsEventListeners } = await cdp.send("Memory.getDOMCounters");
    const mib = n => +(n / 1048576).toFixed(2);
    return { js: mib(usedSize), blink: mib(embedderHeapUsedSize), nodes, jsEventListeners };
  };
  const log = row => console.log(JSON.stringify(row));
  await page.goto(server.resolvedUrls.local[0] + "sustained.html");
  const empty = await memory();
  const fixture = await page.evaluate(() => window.start());
  const opened = workers;
  const idle = [];
  for (let i = 0; i < 10; i++) idle.push(await page.evaluate(() => window.probe()));
  log({ chromium: browser.version(), edits, readTree, activeFind, ...fixture, empty, loaded: await memory(), idle });
  const updates = [], indexed = [], native = [];
  let warm;
  for (let i = 0; i < edits; i += 1000) {
    const count = Math.min(1000, edits - i);
    const batch = await page.evaluate(args => window.run(...args), [i / 100, count / 100, readTree, activeFind]);
    assert.equal(batch.updates.length, count);
    assert.equal(batch.indexed.length, activeFind ? count : count / 25);
    updates.push(...batch.updates);
    indexed.push(...batch.indexed);
    const find = await page.evaluate(() => window.probe());
    native.push(find);
    await page.evaluate(() => window.verify());
    const retained = await memory();
    log({ revision: i + count, update: stats(batch.updates.map(e => e[1])), indexed: stats(batch.indexed),
      native: find, retained, workers: workers - opened });
    // The first full-tree comparison warms the parser and expands the current tree.
    warm ??= retained;
    assert(retained.js < warm.js + 4 && retained.blink < warm.blink + 4 &&
      retained.nodes < warm.nodes + 100 && retained.jsEventListeners === warm.jsEventListeners,
      "Unexpected growth across batches");
  }
  await page.evaluate(() => window.finish());
  const closed = await memory();
  const byKind = Object.fromEntries([...new Set(updates.map(e => e[0]))].map(kind =>
    [kind, stats(updates.filter(e => e[0] === kind).map(e => e[1]))]));
  log({ update: stats(updates.map(e => e[1])), byKind, indexed: stats(indexed), native: stats(native),
    idle: stats(idle), closed });
  assert.equal(workers, opened);
  assert(closed.nodes < empty.nodes + 1000 && closed.js < empty.js + 12, "Unexpected retention after disposal");
  if (process.argv.includes("--check")) {
    const { p50, p95 } = stats(updates.map(e => e[1]));
    assert(p50 < 5 && p95 < 16, "Missed sustained edit budget");
    if (activeFind) assert(stats(indexed).p95 < 1, "Missed live Find budget");
  }
} finally {
  try { await browser?.close(); } finally { await server.close(); }
}
