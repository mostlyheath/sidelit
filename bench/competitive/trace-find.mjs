// Diagnostic only. Use readers.perf.ts without tracing for the comparison.
import { chromium } from "@playwright/test";
import { preview } from "vite";
import { writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { summarize } from "./trace-summary.ts";
import { resolve } from "node:path";

const fixture = ["--manual", "--paper"].includes(process.argv[2]) ? process.argv[2].slice(2) : undefined;
const outDir = resolve(fixture ? process.argv[3] : "test-results/reader-comparison/trace");
const server = await preview({ configFile: false, build: { outDir }, preview: { host: "127.0.0.1", port: 0 } });
const url = "http://127.0.0.1:" + server.httpServer.address().port;

try {
  for (const chapters of fixture ? [1280] : [1280, 420, 80]) {
    for (const name of ["scorro", "markdown-it", "settled"]) {
      if (name === "settled" && chapters !== 1280) continue;
      const browser = await chromium.launch();
      try {
        const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
        const cdp = await page.context().newCDPSession(page);
        const reader = name === "settled" ? "scorro&settled" : name;
        await page.goto(url + "/?name=" + reader + "&chapters=" + chapters + (fixture ? "&fixture=" + fixture : ""));
        await page.waitForFunction(() => !!window.measure);
        const events = [];
        cdp.on("Tracing.dataCollected", ({ value }) => events.push(...value));
        await cdp.send("Tracing.start", { categories: "-*,devtools.timeline,blink.user_timing,blink" });
        const timings = await page.evaluate(() => window.measure());
        const complete = new Promise(resolve => cdp.once("Tracing.tracingComplete", resolve));
        await cdp.send("Tracing.end");
        await complete;
        writeFileSync(outDir + "/" + name + "-" + chapters + ".json.gz", gzipSync(JSON.stringify({traceEvents: events})));
        console.log(JSON.stringify({name, chapters, fixture, chromium: browser.version(), ...timings, phases: summarize(events)}));
      } finally { await browser.close(); }
    }
  }
} finally { await server.close(); }
