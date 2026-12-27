import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { reports } from "./inputs.mjs";
import { mkdtemp, mkdir, rm, readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium, webkit } from "@playwright/test";
import { build, preview } from "vite";
import { config } from "../update/config.mjs";
import { rendererPid, memory } from "../../renderer-memory.ts";

const rounds = Number(process.argv[2] ?? 6);
const cases = reports(process.env.SCORRO_REPORT_DIR);
const engine = process.argv[3] === "webkit" ? webkit : chromium;
assert(Number.isInteger(rounds) && rounds > 0 && !(rounds % 2));
const dir = resolve("test-results/scorro-sections");
await mkdir(dir, { recursive: true });
const outDir = await mkdtemp(dir + "/site-");
// Vite fills in environment options during build. Do not spread a resolved
// build into the next one or the second build can overwrite the first.
function settings(outDir) {
  const copy = structuredClone(config);
  copy.root = "bench/corpus/sections";
  copy.build.outDir = outDir;
  return copy;
}
let server, control;
const baseline = process.argv.includes("--baseline");
try {
  await build(settings(outDir));
  server = await preview(settings(outDir));
  const address = server => "http://127.0.0.1:" + server.httpServer.address().port;
  if (baseline) {
    const file = "packages/engine/src/parse.ts";
    const source = execFileSync("git", ["show", "c3fb100:" + file], { encoding: "utf8" });
    const original = () => [{ name: "control", enforce: "pre", load(id) {
      if (id === resolve(file)) return source;
    } }];
    const old = settings(outDir + "-control");
    old.plugins = original();
    old.worker.plugins = original;
    await build(old);
    control = await preview(settings(outDir + "-control"));
  }
  async function worker(dir, expected) {
    const assets = resolve(dir, "assets");
    const files = (await readdir(assets)).filter(name => /^worker-.*\.js$/.test(name));
    assert.equal(files.length, 1);
    const code = await readFile(resolve(assets, files[0]), "utf8");
    assert.equal(code.includes("   URL: http"), expected, "Unexpected parser in worker");
    return files[0];
  }
  const currentWorker = await worker(outDir, true);
  const oldWorker = baseline && await worker(outDir + "-control", false);
  const order = baseline ? ["before", "full"] : ["full", "section"];
  if (process.argv.includes("--reverse")) order.reverse();
  for (let round = 0; round < rounds; round++) {
    for (const report of cases) for (const mode of order) {
      const url = address(mode === "before" ? control : server);
      const browser = await engine.launch({ executablePath: engine === webkit ? process.env.WEBKIT_BINARY : undefined });
      try {
        const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
        const errors = [];
        page.on("pageerror", () => errors.push("page error"));
        await page.route("**/*", route => {
          if (new URL(route.request().url()).origin === url) return route.continue();
          errors.push("external request");
          return route.abort();
        });
        await page.goto(url);
        await page.evaluate(() => document.fonts.ready);
        const pid = engine === chromium && await rendererPid(page);
        const cdp = pid && await page.context().newCDPSession(page);
        const sample = async () => pid ? { ...await memory(pid), ...await cdp.send("Memory.getDOMCounters") } : undefined;
        const workers = [];
        page.on("worker", w => workers.push(w.url().split("/").at(-1)));
        const initial = await sample();
        const result = await page.evaluate(opts => window.openPaper(opts), { mode, report });
        const opened = await sample();
        assert.deepEqual(workers, [mode === "before" ? oldWorker : currentWorker]);
        const jumps = await page.evaluate(() => window.navigate());
        const navigated = await sample();
        const whole = await page.evaluate(mode => window.whole(mode), mode);
        const finished = await sample();
        await page.evaluate(() => window.closeReader());
        await page.waitForTimeout(250);
        if (cdp) await cdp.send("HeapProfiler.collectGarbage");
        const collected = await sample();
        if (collected) assert(collected.nodes < initial.nodes + 1000, "Retained DOM");
        assert.deepEqual(errors, []);
        console.log(JSON.stringify({ round, mode, worker: workers[0], bytes: report.bytes, browser: engine.name(), version: browser.version(),
          ...result, jumps, ...whole, initial, opened, navigated, finished, collected }));
      } finally { await browser.close(); }
    }
    order.reverse();
  }
} finally {
  try { await Promise.all([server?.close(), control?.close()]); } finally {
    await rm(outDir, { recursive: true, force: true });
    if (baseline) await rm(outDir + "-control", { recursive: true, force: true });
  }
}
