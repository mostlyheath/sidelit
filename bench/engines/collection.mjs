// Default runs only observe natural collections. Optional graph capture
// happens after both checks and has its own phase in the event log.
import { webkit } from "@playwright/test";
import { preview } from "vite";
import { readFileSync } from "node:fs";
import { installMock } from "../../browser/mock.ts";
import { LAST_REFERENCE, scorroReport } from "../scorro-report.ts";
import { rss, summarize } from "./heap-graph.mjs";

const capture = process.env.SCORRO_CAPTURE === "1";
const probe = readFileSync(new URL("./mac.js", import.meta.url), "utf8");
const server = await preview({ configFile: false, build: { outDir: process.argv[2] || "dist" },
  preview: { host: "127.0.0.1", port: 5261, strictPort: true } });

async function run(observe) {
  const browser = await webkit.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1180, height: 800 } });
    const path = "/samples/report.md";
    await page.addInitScript(installMock, { root: "/samples", open: [], files: { [path]: scorroReport(1280) }, targets: [] });
    await page.goto(server.resolvedUrls.local[0]);
    const home = page.locator(".app:not([inert]) .home-bar");
    await home.waitFor();
    await page.evaluate(probe + "\nwindow.measureReader = measureReader; window.closedRefs = []; void 0");
    const events = [], visits = [], memory = [];
    let visit = 0, phase = "home";
    const session = observe ? page._connection.toImpl(page).delegate._session : undefined;
    if (observe) {
      session.on("Heap.garbageCollected", ({ collection: { type, startTime, endTime } }) => {
        events.push({ visit, phase, type, ms: Math.round((endTime - startTime) * 1000) });
      });
      await session.send("Heap.enable");
    }
    if (capture && process.env.SCORRO_CATEGORIES === "1") {
      session.on("Memory.trackingUpdate", ({ event }) => {
        memory.push({ visit, phase, bytes: Object.fromEntries(event.categories.map(c => [c.type, c.size])) });
      });
      await session.send("Memory.enable");
      await session.send("Memory.startTracking");
    }
    while (visit < 10) {
      visit++;
      phase = "reading";
      const sample = await page.evaluate(async ({ path, query }) => {
        const early = {}, div = document.createElement("div");
        const result = window.measureReader(query, "native");
        window.__mock.queue([{ path, directory: false, chosen: true, source: false, append: false, stops: [] }]);
        const sample = await result;
        const reader = document.querySelector(".scorro-reader");
        const article = reader.querySelector(".scorro-page");
        const last = article.lastElementChild;
        if (!last.classList.contains("sc-batch")) throw Error("Missing batch");
        let fiber = reader[Object.keys(reader).find(k => k.startsWith("__reactFiber$"))], model;
        for (; fiber; fiber = fiber.return) {
          for (let hook = fiber.memoizedState; hook; hook = hook.next) {
            if (hook.memoizedState?.stage === "ready") model = hook.memoizedState.doc;
          }
          if (model) break;
        }
        if (!model) throw Error("Missing model");
        window.closedRefs.push([early, div, article, last, fiber, model, {}, document.createElement("div")]
          .map(value => new WeakRef(value)));
        return sample;
      }, { path, query: LAST_REFERENCE });
      phase = "closing";
      await page.evaluate(() => document.querySelector('.sc-top [aria-label="Close document"]').click());
      await home.waitFor();
      await page.evaluate(() => { window.__mock.calls.length = 0; });
      visits.push(sample);
    }
    phase = "tail";
    const check = () => page.evaluate(() => window.closedRefs.map(refs => refs.map(ref => !!ref.deref())));
    await page.waitForTimeout(3000);
    const after3 = await check();
    await page.waitForTimeout(12000);
    if (observe && !events.length) throw Error("No collection events");
    const result = { observe, browser: browser.version(), visits, after3, after15: await check(), events };
    if (capture) {
      // Mark only after both untouched checks. Save RSS before the snapshot,
      // which changes reachability by requesting a full collection.
      phase = "capture";
      await page.evaluate(() => {
        for (const [i, refs] of window.closedRefs.entries()) {
          for (const [j, name] of ["Early", "Div", "Page", "Group", "Fiber"].entries()) {
            const value = refs[j].deref();
            if (value) value["scorroProbe" + name + (i + 1)] = {};
          }
        }
      });
      result.memory = memory;
      result.rssKiB = rss(process.pid);
      if (!result.rssKiB || (process.env.SCORRO_CATEGORIES === "1" && !memory.length))
        throw Error("Missing memory samples");
      result.snapshot = summarize(JSON.parse((await session.send("Heap.snapshot")).snapshotData));
      result.afterCapture = await check();
    }
    console.log(JSON.stringify(result));
  } finally { await browser.close(); }
}

try {
  for (const observe of capture ? [true, true] : [false, true, true, false]) await run(observe);
} finally { await server.close(); }
