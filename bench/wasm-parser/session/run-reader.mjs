import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { build, preview } from "vite";
import { config } from "../../corpus/update/config.mjs";
import { changes, text } from "./changes.mjs";
import { profile } from "./profile.mjs";
import { registry } from "./registry.mjs";

const count = Number(process.argv[2] ?? 1000);
const rounds = Number(process.argv[3] ?? 2);
const audit = process.argv.includes("--audit");
const guards = process.argv.includes("--guards");
const conformance = process.argv.includes("--conformance");
const compatibility = process.argv.includes("--compatibility");
const rustFirst = process.argv.includes("--rust-first");
const profiling = process.argv.includes("--profile");
const useRegistry = process.argv.includes("--registry");
const candidateRegistry = process.argv.includes("--candidate-registry");
const index = process.argv.includes("--index");
const shiftFind = process.argv.includes("--shift-find");
const rows = Number(process.argv.find(arg => arg.startsWith("--tables="))?.split("=")[1] ?? 0);
assert(Number.isInteger(rows) && (rows === 0 || (rows >= 2 && rows <= 60)));
assert(Number.isInteger(count) && count > 0 && count <= 10000 && count % 100 === 0);
assert(Number.isInteger(rounds) && rounds > 0);
const edits = changes(count);
const root = "bench/wasm-parser/session";
const site = {
  ...config, root,
  plugins: [profiling && profile(), (useRegistry || candidateRegistry) && registry(), {
    name: "scorro-session-reader", enforce: "pre",
    resolveId(id, importer) {
      if (importer?.endsWith("/packages/engine/src/reader.ts") && ["./incremental", "./document"].includes(id))
        return resolve(root, "adapter.mjs");
    },
  }],
  build: { ...config.build, outDir: resolve("test-results/scorro-session/reader"), assetsInlineLimit: 0,
    rolldownOptions: { input: resolve(root, "reader.html") } },
};
function stats(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const at = p => +sorted[Math.ceil(p * sorted.length) - 1].toFixed(2);
  return { n: sorted.length, p50: at(.5), p95: at(.95), p99: at(.99), max: at(1),
    over16: values.filter(v => v > 16).length, over33: values.filter(v => v > 33.5).length };
}
await build(site);
const server = await preview(site);
let browser;
const checks = new Map();
async function measure(round, rust) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  const cdp = await page.context().newCDPSession(page);
  let workers = 0;
  page.on("worker", () => workers++);
  page.on("pageerror", e => console.error(e));
  const memory = async () => {
    await cdp.send("HeapProfiler.collectGarbage");
    const { usedSize, embedderHeapUsedSize } = await cdp.send("Runtime.getHeapUsage");
    const { nodes, jsEventListeners } = await cdp.send("Memory.getDOMCounters");
    return { js: usedSize, blink: embedderHeapUsedSize, nodes, jsEventListeners };
  };
  await page.goto(server.resolvedUrls.local[0] + "reader.html");
  const registered = useRegistry || (rust && candidateRegistry);
  await page.evaluate(flag => { window.useBlockRegistry = flag; }, registered);
  const empty = await memory();
  if (profiling) await page.evaluate(() => { window.reindexes = []; window.tableTimes = []; });
  if (rows) {
    const { times, ...result } = await page.evaluate(args => window.tables(args), { count, rust, index, rows });
    const byKind = Object.fromEntries([...new Set(times.map(t => t[0]))].map(kind =>
      [kind, stats(times.filter(t => t[0] === kind).map(t => t[1]))]));
    assert.equal(times.length, count);
    const phases = profiling ? await page.evaluate(() => window.tableTimes.reduce(([r,p], [a,b]) =>
      [r + a, p + b], [0, 0])) : undefined;
    console.log(JSON.stringify({ round, rust, index: rust && index, phases, rows, count, chromium: browser.version(),
      ...result, edits: stats(times.map(t => t[1])), byKind }));
    await page.close();
    return;
  }
  const init = await page.evaluate(args => window.start(args), { text, edits, rust, index });
  const opened = workers;
  const probe = () => page.evaluate(() => window.probe());
  const idle = [], native = [], times = [], searches = [], frames = [];
  const shifted = shiftFind ? [] : undefined;
  for (let i = 0; i < 3; i++) idle.push(await probe());
  const loaded = await memory();
  let expected = text, hits = 0, work = 0, verified, retained;
  for (let i = 0; i < count; i += 1000) {
    const n = Math.min(count - i, 1000);
    const batch = await page.evaluate(args => window.batch(args), { count: n, audit, shiftFind });
    if (shifted) shifted.push(...batch.shifted);
    times.push(...batch.edits);
    searches.push(...batch.searches);
    frames.push(...batch.frames);
    hits += batch.hits;
    work += batch.work;
    if (!checks.has(i)) checks.set(i, batch.checksum);
    assert.equal(checks.get(i), batch.checksum);
    native.push(await probe());
    for (const { from, to, insert } of edits.slice(i, i + n))
      expected = expected.slice(0, from) + insert + expected.slice(to);
    verified = await page.evaluate(s => window.verify(s), expected);
    retained = await memory();
  }
  assert.equal(workers, opened);
  assert.equal(times.length, count);
  const reindexes = profiling ? await page.evaluate(() => window.reindexes) : undefined;
  await page.evaluate(() => window.finish());
  const closed = await memory();
  assert(closed.nodes < empty.nodes + 1000 && closed.js < empty.js + 12 * 1048576);
  await page.close();
  const byKind = Object.fromEntries([...new Set(times.map(t => t[0]))].map(kind =>
    [kind, stats(times.filter(t => t[0] === kind).map(t => t[1]))]));
  console.log(JSON.stringify({ round, rust, index: rust && index, audit, registry: registered, count, chromium: browser.version(), ...init, ...verified,
    hits, work, reindexes, edits: stats(times.map(t => t[1])), byKind, search: stats(searches), frames: stats(frames),
    idle, native, shifted, empty, loaded, retained, closed }));
}
try {
  browser = await chromium.launch();
  if (conformance) {
    const { fixtures, version } = await import("../fixtures.mjs");
    const cases = [...fixtures()].flatMap(s => s.inputs);
    const runs = [[null, false], [null, true], [false, false], [false, true], [true, false], [true, true]];
    await Promise.all(runs.map(async ([mode, surround]) => {
      const page = await browser.newPage();
      await page.goto(server.resolvedUrls.local[0] + "reader.html");
      const result = await page.evaluate(args => window.conformance(args), { cases, index: mode, surround });
      console.log(JSON.stringify({ chromium: browser.version(), version, mode: mode === null ? "reader" : mode ? "index" : "session", surround, ...result }));
      if (result.errors.length) process.exitCode = 1;
      await page.close();
    }));
  }
  if (compatibility) {
    for (const mode of [false, true]) {
      const page = await browser.newPage();
      await page.goto(server.resolvedUrls.local[0] + "reader.html");
      await page.evaluate(flag => { window.useBlockRegistry = flag; }, useRegistry || candidateRegistry);
      const cases = await page.evaluate(index => window.compatibility(index), mode);
      console.log(JSON.stringify({ chromium: browser.version(), index: mode, cases }));
      await page.close();
    }
  }
  if (guards || audit) {
    const page = await browser.newPage();
    await page.goto(server.resolvedUrls.local[0] + "reader.html");
    await page.evaluate(flag => { window.useBlockRegistry = flag; }, useRegistry || candidateRegistry);
    await page.evaluate(index => window.guards(index), index);
    await page.close();
    console.error("Reader selection, stale revision and fallback checks passed");
  }
  for (let round = 1; !guards && !conformance && !compatibility && round <= rounds; round++) {
    const first = round % 2 ? rustFirst : !rustFirst;
    for (const rust of [first, !first]) await measure(round, rust);
  }
} finally {
  try { await browser?.close(); } finally { await server.close(); }
}
