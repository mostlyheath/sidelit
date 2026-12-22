// Reuse both production harnesses without adding test hooks to Sidelit or
// changing what counts as ready or visible in either measurement.
import { chromium, firefox, webkit } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { arch, cpus, platform, release } from "node:os";
import { resolve } from "node:path";
import { preview } from "vite";
import { scorroReport } from "../scorro-report.ts";
import { report } from "./summary.ts";

const directory = resolve("test-results/scorro-engines");
const rounds = Number(process.env.SCORRO_ROUNDS ?? 1);
if (!Number.isSafeInteger(rounds) || rounds < 1) throw Error("Expected positive SCORRO_ROUNDS");
const viewport = { width: 1280, height: 860 };
const browsers = [chromium, webkit, firefox];
const sizes = [80, 420, 1280];
const data = {
  schema: 1, started: new Date(), revision: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  platform: platform(), kernel: release(), arch: arch(), cpu: cpus()[0].model, cores: cpus().length,
  node: process.version, viewport, rounds, complete: false, capabilities: {}, samples: [],
};
await mkdir(directory, { recursive: true });
const save = () => writeFile(resolve(directory, "results.json"), JSON.stringify(data, null, 2) + "\n");
await save();
await writeFile(resolve(directory, "report.md"), "Incomplete Scorro browser run. See results.json for partial samples.\n");
async function session(type, round, chapters, workload, url) {
  const browser = await type.launch();
  try {
    const page = await browser.newPage({ viewport });
    const errors = [];
    page.on("pageerror", error => errors.push(error));
    const native = workload === "native";
    await page.goto(url + (native ? "/?name=scorro&chapters=" + chapters : "/"));
    await page.waitForFunction(() => !!window.measure);
    data.capabilities[type.name()] ??= await page.evaluate(() => ({
      nativeFind: typeof window.find === "function",
      idle: typeof requestIdleCallback === "function",
      finePointer: matchMedia("(pointer: fine)").matches,
      memoryGiB: navigator.deviceMemory ?? null,
      overflowAnchor: CSS.supports("overflow-anchor", "auto"),
      contentVisibility: CSS.supports("content-visibility", "auto"),
      intrinsicSize: CSS.supports("contain-intrinsic-block-size", "auto 1lh"),
    }));
    for (let i = 0; i < 2; i++) {
      const text = native ? scorroReport(chapters) : scorroReport(chapters, !!i) + "\nRevision " + i + ".\n";
      const timings = await page.evaluate(([native, i, chapters]) =>
        native ? window.measure() : window.measure(i, chapters, true), [native, i, chapters]);
      if (errors.length) throw errors[0];
      const layout = await page.evaluate(() => {
        const page = document.querySelector("article");
        if (!page) throw Error("Missing article");
        return page.classList.contains("sc-eager") ? "eager" : page.classList.contains("sc-long") ? "deferred" : "ungrouped";
      });
      const sample = { layout, browser: type.name(), version: browser.version(), round, chapters, open: i + 1, workload,
        bytes: Buffer.byteLength(text), sha256: createHash("sha256").update(text).digest("hex"), timings };
      data.samples.push(sample);
      await save();
      console.log(type.name(), round, chapters, workload, i + 1, timings.find ?? timings.visible);
    }
    if (!native && await page.evaluate(() => window.finish()) !== 2) throw Error("Lost selection");
    if (errors.length) throw errors[0];
  } finally { await browser.close(); }
}

const servers = new Map();
try {
  for (const workload of ["native", "indexed"]) {
    servers.set(workload, await preview({ configFile: false, build: { outDir: resolve(directory, workload) },
      preview: { host: "127.0.0.1", port: 0 } }));
  }
  for (let round = 0; round < rounds; round++) {
    for (const [index, chapters] of sizes.entries()) {
      for (let i = 0; i < browsers.length; i++) {
        const type = browsers[(i + index + round) % browsers.length];
        for (const [workload, server] of servers) {
          await session(type, round, chapters, workload, "http://127.0.0.1:" + server.httpServer.address().port);
        }
      }
    }
  }
  await writeFile(resolve(directory, "report.md"), report(data.samples));
  data.complete = true;
  await save();
} finally {
  for (const server of servers.values()) await server.close();
}
