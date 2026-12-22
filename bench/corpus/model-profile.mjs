// Diagnostic only. Measure public inputs in a real playground build. A worker
// wrapper timestamps messages without retaining a body or changing their order.
import { chromium } from "@playwright/test";
import { preview } from "vite";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { LAST_REFERENCE, scorroReport } from "../scorro-report.ts";

async function sample(outDir, build, round, variants) {
  const server = await preview({ configFile: false, build: { outDir: resolve(outDir) }, preview: { host: "127.0.0.1", port: 0 } });
  const browser = await chromium.launch();
  const directory = mkdtempSync(resolve(tmpdir(), "scorro-model-"));
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    const cdp = await page.context().newCDPSession(page);
    const events = [];
    cdp.on("Tracing.dataCollected", ({ value }) => events.push(...value));
    await page.route("**/worker-*.js", async route => {
      const res = await route.fetch();
      // A burst begins with the text or resume message and ends at pause.
      const header = `
        const sendReply = self.postMessage.bind(self);
        let burstStart, active = 0, pause = 0, lastPause, posting = 0;
        self.addEventListener("message", () => {
          performance.mark("burst-start");
          burstStart = performance.now();
          if (lastPause) pause += burstStart - lastPause;
        });
        self.postMessage = reply => {
          const begin = performance.now();
          if (reply.type === "complete") reply.stats = { active: active + begin - burstStart, pause, posting };
          if (reply.type === "complete" || reply.type === "pause") performance.mark("burst-end");
          sendReply(reply);
          const now = performance.now();
          posting += now - begin;
          if (reply.type === "pause") {
            active += now - burstStart;
            lastPause = now;
          }
        };
      `;
      await route.fulfill({ response: res, body: header + await res.text() });
    });
    await page.addInitScript(() => {
      const now = () => performance.now() - start;
      let start;
      const metrics = {};
      window.profile = metrics;
      document.addEventListener("change", () => { start = performance.now(); metrics.drawing = metrics.model = 0; }, true);
      const onmessage = Object.getOwnPropertyDescriptor(Worker.prototype, "onmessage");
      Object.defineProperty(Worker.prototype, "onmessage", { ...onmessage, set(listener) {
        if (!listener) return onmessage.set.call(this, listener);
        onmessage.set.call(this, function(event) {
          const begin = now();
          try { listener.call(this, event); }
          finally {
            if (start) {
              metrics.handle += now() - begin;
              if (event.data.type === "complete") Object.assign(metrics, event.data.stats, { model: now() });
            }
          }
        });
      } });
      const send = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function(...args) {
        if (start && typeof args[0]?.text === "string") Object.assign(metrics, { input: now(), handle: 0, model: 0, drawing: 0 });
        return send.apply(this, args);
      };
      const replace = Element.prototype.replaceChildren;
      Element.prototype.replaceChildren = function(...args) {
        if (start && metrics.model && this.tagName === "ARTICLE" && !metrics.drawing) {
          metrics.replace = now();
          metrics.blocks = args[0]?.childElementCount;
        }
        return replace.apply(this, args);
      };
      new MutationObserver(() => {
        if (start && metrics.model && !metrics.drawing && document.querySelector('.scorro-reader[data-state="drawing"]'))
          metrics.drawing = now();
      }).observe(document, { attributes: true, attributeFilter: ["data-state"], subtree: true });
    });
    await page.goto("http://127.0.0.1:" + server.httpServer.address().port);
    await page.locator('.scorro-reader[data-state="ready"]').waitFor();
    for (const [variant, text] of variants) {
      const name = variant + ".md";
      const file = resolve(directory, name);
      writeFileSync(file, text);
      await cdp.send("Tracing.start", { categories: "-*,blink.user_timing" });
      await page.locator("input[type=file]").setInputFiles(file);
      await page.waitForFunction(name => window.profile.drawing && document.querySelector("article")?.ariaLabel === name, name);
      const metrics = await page.evaluate(() => window.profile);
      const complete = new Promise(done => cdp.once("Tracing.tracingComplete", done));
      await cdp.send("Tracing.end");
      await complete;
      const marks = events.filter(e => e.name === "burst-start" || e.name === "burst-end").sort((a, b) => a.ts - b.ts);
      assert(marks.length && marks.length % 2 === 0);
      if (marks.every(e => Number.isFinite(e.tts))) {
        let cpu = 0;
        for (let i = 0; i < marks.length; i += 2) {
          assert(marks[i].name === "burst-start" && marks[i + 1].name === "burst-end" && marks[i].tid === marks[i + 1].tid);
          cpu += marks[i + 1].tts - marks[i].tts;
        }
        metrics.workerThread = cpu / 1000;
      }
      events.length = 0;
      assert(metrics.active > 0 && metrics.model > 0 && metrics.handle > 0);
      const times = Object.fromEntries(Object.entries(metrics).map(([k, v]) => [k, Math.round(v * 10) / 10]));
      console.log(JSON.stringify({ round, build, variant, chromium: browser.version(), ...times }));
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
    await browser.close();
    await server.close();
  }
}

const report = scorroReport(1280);
let section = 0;
const unique = report.replaceAll("At dawn the observer", () => "At dawn observer " + ++section);
const variants = [["standard", report], ["unique", unique], ["prose", "# Start\n\nOpening.\n\n" +
  Array.from({ length: 2400 }, (_, i) => "## Section " + i + "\n\n" +
    ("A paragraph with **marked words** in the middle. ".repeat(21).trim())).join("\n\n") + "\n\n" + LAST_REFERENCE]];
const builds = process.argv[3] ? [["before", process.argv[3]], ["after", process.argv[2]]] : [["current", process.argv[2] ?? "dist-playground"]];
for (let round = 1; round <= Number(process.argv[4] ?? 2); round++) {
  variants.push(variants.shift());
  for (const [build, path] of builds) await sample(path, build, round, variants);
  builds.reverse();
}
