import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { build, preview } from "vite";
import { chromium, webkit } from "@playwright/test";
import { rendererPid, memory } from "../../renderer-memory.ts";
import { fixtures, report } from "../fixtures.mjs";

const rounds = Number(process.argv[2] ?? 4);
const modes = (process.argv[3] ?? "whole,exact,aligned,adaptive").split(",");
const zoom = process.argv.includes("--zoom");
const single = process.argv.includes("--single");
const engine = process.argv.includes("--webkit") ? webkit : chromium;
assert(Number.isInteger(rounds) && rounds >= 0);
assert(modes.includes("whole") && modes.every(m => ["whole", "release", "limited", "exact", "aligned", "adaptive"].includes(m)));
const control = resolve("packages/pdf/src/index.ts") + "?control";
const out = resolve("test-results/scorro-pdf-scans");
await mkdir(out, { recursive: true });
const temp = await mkdtemp(out + "/run-");
const config = {
  root: resolve("bench/pdf/scans"), configFile: false, logLevel: "error",
  plugins: [{
    name: "scorro-scan-control",
    resolveId(id) { if (id === "scan-control") return control; },
    load(id) {
      if (id === control) return execFileSync("git", ["show", "dc6b3da:packages/pdf/src/index.ts"], { encoding: "utf8" });
    },
  }],
  build: { target: "safari16", outDir: temp + "/dist" },
  preview: { host: "127.0.0.1", port: 0 },
};
let server, browser;
try {
  await build(config);
  server = await preview(config);
  const origin = "http://127.0.0.1:" + server.httpServer.address().port;
  browser = await engine.launch({ executablePath: engine === webkit ? process.env.WEBKIT_EXECUTABLE : undefined });
  for (const [name, pages] of [["scans", 10], ["plates", 60]]) {
    const bytes = report({ ...fixtures[name], pages });
    assert(bytes.length > 50 * 2 ** 20 && bytes.length <= 64 * 2 ** 20);
    const path = temp + "/" + name + ".pdf";
    await writeFile(path, bytes);
    let reference;
    for (let round = -1; round < rounds; round++) {
      const order = modes.length === 4 ? [0, 1, 3, 2] : modes.map((_, i) => i);
      for (const index of order) {
        const mode = modes[(index + Math.max(0, round)) % modes.length];
        const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
        const errors = [];
        page.on("pageerror", error => errors.push(String(error)));
        page.on("request", request => {
          if (new URL(request.url()).origin !== origin) errors.push("External request");
        });
        try {
          await page.goto(origin + "/?mode=" + mode + (round === -1 ? "&fidelity" : "") +
            (zoom ? "&zoom" : "") + (single ? "&single" : ""));
          const pid = engine === chromium && await rendererPid(page);
          const start = pid && await memory(pid);
          await page.exposeFunction("resident", () => pid && memory(pid));
          const [picker] = await Promise.all([page.waitForEvent("filechooser"), page.locator("input").click()]);
          await page.waitForTimeout(350);
          await picker.setFiles(path);
          const { checks, ...stats } = await page.evaluate(() => window.result);
          assert.equal(stats.count, pages);
          assert.equal(await page.locator("main > *").count(), 0);
          for (let i = 0; i < 100 && page.workers().length; i++) await page.waitForTimeout(20);
          assert.equal(page.workers().length, 0);
          assert.deepEqual(errors, []);
          if (round === -1) {
            assert.equal(checks.length, stats.steps.length);
            assert.deepEqual(checks, reference ??= checks);
            if (!rounds) console.log(JSON.stringify({ name, mode, zoom, engine: engine.name(), browser: browser.version(),
              steps: checks.length, digest: createHash("sha256").update(JSON.stringify(checks)).digest("hex") }));
          } else {
            if (pid) {
              const cdp = await page.context().newCDPSession(page);
              await cdp.send("HeapProfiler.collectGarbage");
              await cdp.detach();
            }
            const end = pid && await memory(pid);
            console.log(JSON.stringify({ name, round, mode, zoom, ...(single && { single }), bytes: bytes.length, engine: engine.name(),
              browser: browser.version(), ...stats, ...(end && { start, end }) }));
          }
        } finally { await page.close(); }
      }
    }
  }
} finally {
  try { await browser?.close(); } finally {
    try { await server?.close(); } finally { await rm(temp, { recursive: true, force: true }); }
  }
}
