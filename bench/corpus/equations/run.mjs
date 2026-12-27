// From the repository root: pnpm exec node bench/corpus/equations/run.mjs 10 dc6b3da
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { chromium, webkit } from "@playwright/test";
import { build, preview, runnerImport } from "vite";
import { config } from "../update/config.mjs";

const rounds = Number(process.argv[2] ?? 10);
const baseline = process.argv[3] ?? "dc6b3da";
const engine = process.argv[4] ?? "chromium";
assert(Number.isInteger(rounds) && rounds > 0 && !(rounds % 2));
const file = "packages/engine/src/render-graphics.ts";
const old = execFileSync("git", ["show", baseline + ":" + file], { encoding: "utf8" });
const { module: { corpus } } = await runnerImport(resolve("bench/corpus/fixtures.ts"), { configFile: false });
const { id, text, target } = corpus().find(item => item.id === "equations");

// Pairwise calibration. Each pair of channels has its own coefficient, sample means and residuals.
function calibration(unique) {
  const names = "abcdefghijklmno";
  const pairs = [...names].flatMap((x, i) => [...names.slice(i + 1)].map(y => [x, y]));
  const blocks = pairs.map(([x, y], i) => {
    const n = i + 25;
    const label = unique ? "\\text{run " + n + "}: " : "";
    return [
      "## Channel pair " + x + " and " + y,
      "Estimate $" + label + "r_{" + x + y + "}$ from $" + label + "n=" + n + "$ exposures. " +
        "Center each series on its sample mean and compute the cross product $" + label + "s_{" + x + y + "}$.",
      "$$\n" + label + "s_{" + x + y + "} = \\frac{1}{" + (n - 1) + "} \\sum_{i=1}^{" + n +
        "} (" + x + "_i - \\bar{" + x + "})(" + y + "_i - \\bar{" + y + "})\n$$",
    ].join("\n\n");
  });
  return { id: unique ? "labels" : "channels", target, count: pairs.length * 4,
    text: ["# Channel calibration", ...blocks, target].join("\n\n") };
}

const cases = [{ id, text, target, count: 240 }, calibration(false), calibration(true)]
  .filter(sample => !process.argv[5] || sample.id === process.argv[5]);
assert(cases.length);
const servers = new Map();
const modes = ["before", "current"];
let browser;
try {
  for (const mode of modes) {
    const settings = { ...config, root: "bench/corpus/equations",
      plugins: mode === "before" ? [{ name: "control", enforce: "pre", load: id => id === resolve(file) ? old : undefined }] : [],
      build: { ...config.build, outDir: resolve("test-results/scorro-equations/" + mode) } };
    await build(settings);
    servers.set(mode, await preview(settings));
  }
  browser = await ({ chromium, webkit })[engine].launch(
    engine === "webkit" ? { executablePath: process.env.WEBKIT_BINARY } : {});
  const digests = new Map();
  for (let round = -1; round < rounds; round++) {
    for (const sample of cases) {
      for (const mode of round % 2 ? modes.slice().reverse() : modes) {
        const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
        try {
          const errors = [];
          page.on("pageerror", error => errors.push(error.message));
          await page.goto(servers.get(mode).resolvedUrls.local[0]);
          const timing = await page.evaluate(sample => window.measure(sample), sample);
          assert.deepEqual(errors, []);
          assert(timing.first > 0);
          if (!digests.has(sample.id)) digests.set(sample.id, timing.markup);
          assert.equal(timing.markup, digests.get(sample.id));
          if (round >= 0) console.log(JSON.stringify({ round, mode, id: sample.id, count: sample.count,
            engine, version: browser.version(), baseline, ...timing }));
        } finally { await page.close(); }
      }
    }
  }
} finally {
  try { await browser?.close(); } finally { for (const server of servers.values()) await server.close(); }
}
