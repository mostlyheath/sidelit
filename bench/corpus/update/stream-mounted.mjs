// From the repository root: pnpm exec node bench/corpus/update/stream-mounted.mjs 12 f51dba1
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { build, preview } from "vite";
import { scorroReport } from "../../scorro-report.ts";
import { config } from "./config.mjs";

const rounds = Number(process.argv[2] ?? 12);
const baseline = process.argv[3] ?? "f51dba1";
assert(Number.isInteger(rounds) && rounds > 0 && !(rounds % 2));
const old = new Map(["surface", "render", "render-code", "render-anchor"].map(name => {
  const file = "packages/engine/src/" + name + ".ts";
  return [resolve(file), execFileSync("git", ["show", baseline + ":" + file], { encoding: "utf8" })];
}));
const prefix = scorroReport(96) + "\n## Analysis script\n\n";
const sample = Array.from({ length: 320 }, (_, i) =>
  "const correction" + i + " = calibrate(samples[" + i + "], darkFrame, " + (i % 37) + "); // Exposure " + i + "\n").join("");
const servers = new Map();
const modes = ["before", "current"];
let browser;
try {
  for (const mode of modes) {
    const settings = { ...config,
      plugins: mode === "before" ? [{ name: "control", enforce: "pre", load: id => old.get(id) }] : [],
      build: { ...config.build, outDir: resolve("test-results/scorro-mounted-stream/" + mode) } };
    await build(settings);
    servers.set(mode, await preview(settings));
  }
  browser = await chromium.launch();
  for (let round = -1; round < rounds; round++) {
    for (const language of ["ts", "text"]) {
      for (const mode of round % 2 ? modes.slice().reverse() : modes) {
        const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
        try {
          let workers = 0;
          page.on("worker", () => workers++);
          await page.goto(servers.get(mode).resolvedUrls.local[0]);
          await page.evaluate(async ({ prefix, language, sample }) => {
            const reader = window.reader;
            const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve(performance.now())));
            const wait = async test => {
              const deadline = performance.now() + 10000;
              while (!test()) {
                if (performance.now() > deadline) throw Error("Timed out waiting for syntax");
                await frame();
              }
            };
            let text = prefix + "~~~" + language + "\n" + sample;
            const input = revision => ({ id: "stream", revision: String(revision), text });
            const doc = await reader.open(input(0));
            reader.goTo(doc.root.children.length - 1);
            const leaf = () => [...document.querySelectorAll("article pre code")].at(-1)?.firstChild;
            const original = leaf();
            const colored = () => {
              if (language === "text") return true;
              const node = leaf().parentNode.lastChild;
              const last = node.data.lastIndexOf("const ");
              return [...CSS.highlights.get("scorro-code-keyword") ?? []].some(
                range => range.startContainer === node && range.startOffset === last);
            };
            await document.fonts.ready;
            await wait(colored);
            reader.find("東京");
            const selection = getSelection();
            const at = sample.indexOf("correction0");
            selection.setBaseAndExtent(original, at, original, at + "correction0".length);
            await frame();
            window.runStream = async () => {
              const steps = [];
              let last = await frame();
              const start = last;
              for (let i = 1; i <= 12; i++) {
                text += "const sample" + i + " = measure('東京', " + i + ");\n";
                const begin = performance.now();
                await reader.update(input(i));
                const updated = performance.now();
                const hits = reader.find("東京").matches;
                const found = performance.now();
                if (hits.length !== i || hits.at(-1).revision !== String(i)) throw Error("Stale search");
                const now = await frame();
                steps.push([updated - begin, found - updated, now - last]);
                last = now;
              }
              await wait(colored);
              const settled = await frame() - start;
              return { steps, settled, units: text.length, code: sample.length };
            };
            window.checkStream = () => {
              const anchor = reader.selection();
              const kept = anchor?.quote === "correction0" && anchor.ranges[0].start === text.indexOf("correction0") &&
                anchor.revision === "12" && leaf() === original;
              if (leaf().parentNode.textContent !== text.slice(text.indexOf(sample), -1)) throw Error("Wrong rendered code");
              selection.removeAllRanges();
              const lookup = performance.now();
              const exact = window.find("sample12 = measure", true, false, true);
              const native = performance.now() - lookup;
              if (!exact || selection.toString() !== "sample12 = measure" ||
                  reader.selection()?.ranges[0].start !== text.indexOf("sample12 = measure")) throw Error("Wrong native match");
              reader.dispose();
              return { native, kept };
            };
          }, { prefix, language, sample });
          const client = await page.context().newCDPSession(page);
          await client.send("Performance.enable", { timeDomain: "threadTicks" });
          const counters = async () => Object.fromEntries((await client.send("Performance.getMetrics")).metrics.map(
            m => [m.name, m.value]));
          const start = await counters();
          const series = await page.evaluate(() => window.runStream());
          const end = await counters();
          const ms = key => (end[key] - start[key]) * 1000;
          const result = { ...series, ...await page.evaluate(() => window.checkStream()),
            main: ms("TaskDuration"), layout: ms("LayoutDuration"), style: ms("RecalcStyleDuration") };
          assert.equal(result.kept, mode === "current");
          assert.equal(workers, 1);
          if (round >= 0) console.log(JSON.stringify({ round, mode, language, workers,
            chromium: browser.version(), baseline, ...result }));
        } finally { await page.close(); }
      }
    }
  }
} finally {
  try { await browser?.close(); } finally { for (const server of servers.values()) await server.close(); }
}
