import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { build, preview } from "vite";
import { chromium, webkit } from "@playwright/test";
import { rendererPid, memory } from "../../renderer-memory.ts";
import { report } from "./report.mjs";

const rounds = Number(process.argv[2] ?? 10);
const chunk = Number(process.argv[3] ?? 0);
const wait = Number(process.argv[4] ?? 350);
const variant = chunk ? "range" : "prepared";
const reverse = process.argv.includes("--reverse");
const engine = process.argv.includes("--webkit") ? webkit : chromium;
assert(Number.isInteger(rounds) && rounds > 0);
const out = resolve("test-results/scorro-pdf-research");
await mkdir(out, { recursive: true });
const temp = await mkdtemp(out + "/run-");
const config = {
  root: resolve("bench/pdf/research"), configFile: false, logLevel: "error",
  build: { target: "safari16", outDir: temp + "/dist" },
  preview: { host: "127.0.0.1", port: 0 },
};
let server, browser;
try {
  await build(config);
  server = await preview(config);
  const origin = "http://127.0.0.1:" + server.httpServer.address().port;
  browser = await engine.launch({ executablePath: engine === webkit ? process.env.WEBKIT_EXECUTABLE : undefined });
  for (const name of ["grouped", "scattered"]) {
    const bytes = report(1200, name === "grouped");
    const path = temp + "/" + name + ".pdf";
    await writeFile(path, bytes);
    for (let round = -1; round < rounds; round++) {
      let reference;
      for (const mode of Boolean(round % 2) !== reverse ? [variant, "whole"] : ["whole", variant]) {
        const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
        const errors = [];
        page.on("pageerror", error => errors.push(String(error)));
        page.on("request", request => {
          if (new URL(request.url()).origin !== origin) errors.push("External request");
        });
        try {
          await page.goto(origin + "/?" + (mode === "prepared" ? "prepare" : "chunk=" + (mode === "range" ? chunk : 0)) +
            (round === -1 ? "&fidelity" : ""));
          const pid = engine === chromium && await rendererPid(page);
          const start = pid && await memory(pid);
          const [picker] = await Promise.all([page.waitForEvent("filechooser"), page.locator("input").click()]);
          if (wait) await page.waitForTimeout(wait);
          await picker.setFiles(path);
          const stats = await page.evaluate(() => window.result);
          const end = pid && await memory(pid);
          assert.equal(stats.count, 1200);
          assert.equal(await page.locator("main > *").count(), 0);
          for (let i = 0; i < 100 && page.workers().length; i++) await page.waitForTimeout(20);
          assert.equal(page.workers().length, 0);
          assert.deepEqual(errors, []);
          if (round === -1) {
            const checks = [stats.openCheck, stats.jumpCheck, stats.plateCheck];
            assert.deepEqual(checks, reference ??= checks);
          } else console.log(JSON.stringify({ name, round, mode, chunk, wait, bytes: bytes.length,
            browser: browser.version(), ...stats, ...(end && { peakKiB: end.peak, growthKiB: end.peak - start.rss }) }));
        } finally { await page.close(); }
      }
    }
  }
} finally {
  try { await browser?.close(); } finally {
    try { await server?.close(); } finally { await rm(temp, { recursive: true, force: true }); }
  }
}
