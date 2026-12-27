// Production reader, identical full snapshots. Begin with the search
// index warm and fonts ready. Only the idle control starts on revision b.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { build, preview } from "vite";
import { LAST_REFERENCE, scorroManual, scorroReport } from "../scorro-report.ts";

const config = {
  configFile: false, root: "bench/corpus/update", publicDir: false, logLevel: "error",
  resolve: { conditions: ["worker", "module", "browser", "production"] },
  worker: { format: "es" }, preview: { host: "127.0.0.1", port: 0 },
  build: { target: "safari16", outDir: resolve("test-results/scorro-update/site"), emptyOutDir: true },
};
const meridian = scorroReport(1280);
const manual = scorroManual();
const firstFind = process.argv.includes("--first-find");
assert(!(firstFind && process.argv.includes("--find")), "Choose first or settled Find");
const rowsOnly = firstFind || process.argv.includes("--rows");
const structural = rowsOnly || process.argv.includes("--structure");
const cases = structural ? {
  insertion: [meridian, meridian.replace("## Observation 640", "Another observation arrived.\n\n## Observation 640"),
    "Another observation arrived"],
  heading: [meridian, meridian.replace("## Observation 640", "### Revised observation"), "Revised observation"],
  list: [manual, manual.replace("- Check `station-640`.", "- Check `station-640`.\n- Verify calibration."), "Verify calibration"],
  table: [manual, manual.replace("| 640 | `ready` |", "| 640 | `ready` |\n| 640a | verified |"), "640a"],
} : {
  meridian: [meridian, meridian.replace("Exposure 640.1. The plates", "Exposure 640.1. Revised plates"), "Revised plates"],
  manual: [manual, scorroManual(1280, true), "after calibration"],
};
const rounds = Number(process.argv[2] ?? 5);
assert(Number.isSafeInteger(rounds) && rounds > 0);
if (firstFind) assert(rounds % 6 === 0, "Use a multiple of six rounds for --first-find");
// Balance page order and the preceding operation every six rounds.
// The idle control opens the final revision up front so the first native
// search sees identical text in all three cases.
const orders = [
  ["idle", "update", "open"], ["update", "open", "idle"], ["open", "idle", "update"],
  ["idle", "open", "update"], ["open", "update", "idle"], ["update", "idle", "open"],
];
await build(config);
const server = await preview(config);
let browser;
try {
  browser = await chromium.launch();
  for (const [name, [text, next, query]] of Object.entries(cases)) {
    if (rowsOnly && name !== "list" && name !== "table") continue;
    if (process.argv.includes("--find")) {
      await repeatedFind(browser, name, text, next);
      continue;
    }
    for (let round = 1; round <= rounds; round++) {
      const order = firstFind ? orders[(round - 1) % orders.length] : round % 2 ? ["update", "open"] : ["open", "update"];
      for (const method of order) {
        const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
        let workers = 0;
        page.on("worker", () => workers++);
        await page.goto(server.resolvedUrls.local[0]);
        await page.evaluate(data => { window.fixture = data; }, { text, next, query, target: LAST_REFERENCE });
        await page.evaluate(async idle => {
          const { reader, fixture: { text, next, target } } = window;
          await reader.open({ id: "bench", text: idle ? next : text, revision: idle ? "b" : "a" });
          reader.find(target);
          await document.fonts.ready;
          await new Promise(requestAnimationFrame);
          await new Promise(requestAnimationFrame);
        }, method === "idle");
        const started = workers;
        const metrics = await page.evaluate(async method => {
          const { reader, fixture: { next, query, target } } = window;
          const input = { id: "bench", text: next, revision: "b" };
          const first = document.querySelector("article h1");
          const start = performance.now();
          const doc = method === "idle" ? reader.document : await reader[method](input);
          const ready = performance.now() - start;
          await new Promise(requestAnimationFrame);
          await new Promise(requestAnimationFrame);
          const frames = performance.now() - start;
          const lookup = performance.now();
          const result = reader.find(query);
          const indexed = performance.now() - lookup;
          if (result.matches.length !== 1 || result.matches[0].revision !== "b") throw Error("Wrong index");
          const block = document.querySelector('[data-block="' + result.matches[0].block + '"]');
          if (!block?.textContent.includes(query)) throw Error("Stale paragraph");
          document.getSelection().removeAllRanges();
          const search = performance.now();
          const found = window.find(target, true, false, true);
          const end = performance.now();
          const native = end - search;
          const anchor = reader.selection();
          if (!found || anchor?.revision !== "b" || anchor.quote !== target ||
              anchor.ranges[0].start !== next.indexOf(target)) throw Error("Wrong native Find or anchor");
          return { blocks: doc.root.children.length, preserved: first.isConnected, ready, frames, indexed, native,
            throughFind: end - start };
        }, method);
        assert.equal(metrics.preserved, method !== "open");
        if (method !== "open") assert.equal(workers, started);
        console.log(JSON.stringify({ name, bytes: Buffer.byteLength(next), chromium: browser.version(), round,
          method, workers: workers - started, rowReuse: structural, ...metrics }));
        await page.close();
      }
    }
  }
} finally {
  try { await browser?.close(); } finally { await server.close(); }
}

// Isolate native Find on a settled page. Both arms start at the first
// heading. Alternate the order and change the paragraph in both directions.
async function repeatedFind(browser, name, text, next) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  await page.goto(server.resolvedUrls.local[0]);
  const samples = await page.evaluate(async ({ text, next, rounds, target }) => {
    const { reader } = window;
    const frame = () => new Promise(requestAnimationFrame);
    let revision = 0;
    await reader.open({ id: "bench", text, revision: String(revision) });
    await document.fonts.ready;
    const heading = document.querySelector("article h1");
    const samples = [];
    // One warmup pair before timing the steady state.
    for (let round = 0; round <= rounds; round++) {
      for (const method of round % 2 ? ["update", "idle"] : ["idle", "update"]) {
        reader.goTo(0);
        document.getSelection().collapse(heading.firstChild, 0);
        await frame();
        if (method === "update") {
          revision++;
          await reader.update({ id: "bench", text: revision % 2 ? next : text, revision: String(revision) });
        }
        await frame();
        await frame();
        const start = performance.now();
        const found = window.find(target, true, false, false);
        const native = performance.now() - start;
        const anchor = reader.selection();
        if (!heading.isConnected || !found || anchor?.quote !== target || anchor.revision !== String(revision) ||
            anchor.ranges[0].start !== reader.document.input.text.indexOf(target)) throw Error("Find lost its source");
        if (round) samples.push({ round, method, native });
      }
    }
    return samples;
  }, { text, next, rounds, target: LAST_REFERENCE });
  for (const sample of samples) console.log(JSON.stringify({ name, chromium: browser.version(), ...sample }));
  await page.close();
}
