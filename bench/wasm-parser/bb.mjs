// Pass an optional saved dist/app.js to alternate a baseline with this checkout.
import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { openPlugin } from "../../extensions/scorro/bb-test.mjs";
import { scorroPaper } from "../scorro-report.ts";
import { manual } from "./bb-manual.mjs";

const repeat = process.argv.includes("--repeat");
const firstFrame = process.argv.includes("--first-frame");
const traceLayout = process.argv.includes("--trace-layout");
const stages = process.argv.includes("--stages");
for (const arg of process.argv.slice(2)) {
  if (arg.startsWith("--")) assert.ok(["--first-frame", "--repeat", "--trace-layout", "--stages"].includes(arg) ||
    arg.startsWith("--cases="), "Unknown flag " + arg);
}
const cases = process.argv.find(arg => arg.startsWith("--cases="))?.slice(8).split(",");
const [rounds, baseline] = process.argv.slice(2).filter(arg => !arg.startsWith("--"));
const runs = Number(rounds ?? 5);
assert.ok(Number.isSafeInteger(runs) && runs > 0, "Pass a positive number of rounds");
const builds = [["current", await readFile(process.env.SCORRO_CANDIDATE ?? "extensions/bb-plugin-scorro/dist/app.js", "utf8")]];
if (baseline) builds.push(["before", await readFile(baseline, "utf8")]);
const varied = Array.from({ length: 1600 }, (_, i) =>
  i % 40 === 0 ? "## Field notes " + i : "Station " + i + " recorded " +
    (i % 3 ? "a clear" : "**a clear**") + " morning and " + (i % 7 + 1) + " passing clouds.").join("\n\n") + "\n\n";
const workloads = {
  paper: scorroPaper(640), manual, crlf: manual, prose: "This paragraph contains some ordinary words.\n\n".repeat(2000),
  code: "```ts\nconst count: number = 42;\n```\n\n" + manual,
  figures: "Area $A = \\pi r^2$.\n\n~~~mermaid\nflowchart LR\nA[Alpha] --> B[Beta]\n~~~\n\n" + manual,
  varied,
};
const selected = cases ?? ["manual", "prose", "code", "figures"];
for (const name of selected) assert.ok(Object.hasOwn(workloads, name), "Unknown workload " + name);

// Keep tracing opt-in. It adds overhead, particularly for large documents.
async function startTrace(page) {
  const client = await page.context().newCDPSession(page);
  const events = [];
  client.on("Tracing.dataCollected", ({ value }) => events.push(...value));
  await client.send("Tracing.start", { categories: "devtools.timeline,blink.user_timing", transferMode: "ReportEvents" });
  return async () => {
    const done = new Promise(resolve => client.once("Tracing.tracingComplete", resolve));
    await client.send("Tracing.end");
    await done;
    await client.detach();
    const start = events.find(e => e.name === "firstParagraph");
    const end = events.find(e => e.name === "readerReady");
    assert.ok(start && end && start.pid === end.pid && start.tid === end.tid);
    const drawing = events.filter(e => e.pid === start.pid && e.tid === start.tid &&
      e.ts >= start.ts && e.ts < end.ts && e.dur);
    const frames = drawing.filter(e => e.name === "FireAnimationFrame");
    const layout = drawing.filter(e => e.name === "Layout" || e.name === "UpdateLayoutTree");
    const forced = layout.filter(e => frames.some(f => f.ts <= e.ts && e.ts + e.dur <= f.ts + f.dur));
    const ms = us => Math.round(us / 100) / 10;
    const duration = rows => ms(rows.reduce((sum, e) => sum + e.dur, 0));
    return { layout: duration(layout), forced: duration(forced), callbacks: frames.length,
      maxCallback: ms(Math.max(0, ...frames.map(e => e.dur))), slowCallbacks: frames.filter(e => e.dur > 16000).length };
  };
}

const browser = await chromium.launch();
async function* measure(code, text, name) {
  const page = await browser.newPage();
  let finishTrace;
  try {
    await page.addInitScript(({ name, firstFrame, traceLayout, stages }) => {
      // Observe only stage boundaries, never the payload. This instrumentation
      // belongs to the diagnostic run, outside the production opener.
      if (stages) {
        const now = () => performance.timeOrigin + performance.now();
        const times = window.stages = { frame: now() };
        addEventListener("message", event => {
          if (event.data?.type === "scorro.reader.v2") times.assets = now();
        });
        window.Worker = class extends Worker {
          constructor(...args) {
            times.worker = now();
            super(...args);
            this.addEventListener("message", event => {
              times.reply ??= now();
              if (event.data?.type === "complete") times.complete = now();
            });
          }
        };
      }
      // Locator polling can put hundreds of milliseconds between ready and
      // Find. Run inside the frame so the amount of idle time is controlled.
      window.measureNative = () => {
        const start = performance.now();
        const found = window.find("Final target");
        const native = performance.now() - start;
        return { native, delay: performance.timeOrigin + start - window.ready,
          exact: found && getSelection()?.toString() === "Final target" };
      };
      function scheduleFind() {
        if (firstFrame) window.earlyFind = new Promise(resolve =>
          requestAnimationFrame(() => resolve(window.measureNative())));
      }
      new MutationObserver((_, observer) => {
        const reader = document.querySelector(".scorro-reader");
        if (!reader) return;
        if (stages && reader.dataset.state === "drawing")
          window.stages.drawing ??= performance.timeOrigin + performance.now();
        if (!window.first && reader.querySelector(".scorro-page p")) {
          window.first = performance.timeOrigin + performance.now();
          if (traceLayout) performance.mark("firstParagraph");
        }
        if (name === "figures") {
          if (!window.math && reader.querySelector(".scorro-page .katex")) window.math = performance.timeOrigin + performance.now();
          if (!window.diagram && reader.querySelector(".scorro-diagram > svg")) window.diagram = performance.timeOrigin + performance.now();
        }
        if (reader.dataset.state === "ready") {
          if (traceLayout && !window.ready) performance.mark("readerReady");
          window.ready ??= performance.timeOrigin + performance.now();
          if (name === "figures" && !(window.math && window.diagram)) return;
          observer.disconnect();
          if (name === "code") {
            const check = () => {
              if (CSS.highlights.get("scorro-code-keyword")?.size) {
                window.colored = performance.timeOrigin + performance.now();
                scheduleFind();
              } else requestAnimationFrame(check);
            };
            check();
          } else scheduleFind();
        }
      }).observe(document, { attributes: true, attributeFilter: ["data-state"], childList: true, subtree: true });
    }, { name, firstFrame, traceLayout, stages });
    // Use the frame directly so Playwright doesn't have to inspect a
    // potentially multi-megabyte srcdoc attribute during the timed open.
    if (traceLayout) finishTrace = await startTrace(page);
    const attached = page.waitForEvent("frameattached");
    await openPlugin(page, code, "manual.md", text);
    yield { repeat: false, ...await timings(attached) };
    if (repeat) {
      // A new target remounts the sandbox but keeps the plugin's asset cache.
      if (traceLayout) finishTrace = await startTrace(page);
      const remounted = page.waitForEvent("frameattached");
      await page.evaluate(content => {
        window.sdk.files.read = async () => ({ content, contentEncoding: "utf8", sizeBytes: new TextEncoder().encode(content).length });
        window.started = performance.now();
        window.mount(window.openerComponent, {
          ...window.props, source: { ...window.props.source, environmentId: "second" },
        });
      }, text);
      yield { repeat: true, ...await timings(remounted) };
    }
  } finally { await page.close(); }

  async function timings(attached) {
    const started = await page.evaluate(() => performance.timeOrigin + window.started);
    const frame = await attached;
    const reader = frame.locator('.scorro-reader[data-state="ready"]');
    const [first, open] = await reader.evaluate(() => [window.first, window.ready]);
    const timing = stages ? await frame.evaluate(start =>
      Object.fromEntries(Object.entries(window.stages).map(([k, v]) => [k, v - start])), started) : undefined;
    assert.ok(first >= started && open >= first);
    // Leave the first block in view until its grammar has run. Native
    // Find scrolls to the end and can otherwise cancel that work.
    let highlighted, math, diagram;
    if (name === "code") {
      await frame.waitForFunction(() => window.colored, undefined, { timeout: 10000 });
      highlighted = await frame.evaluate(() => window.colored) - started;
    } else if (name === "figures") {
      await frame.waitForFunction(() => window.math && window.diagram, undefined, { timeout: 10000 });
      [math, diagram] = await frame.evaluate(start => [window.math - start, window.diagram - start], started);
    }
    const { native, delay, exact } = await reader.evaluate((_, early) =>
      early ? window.earlyFind : window.measureNative(), firstFrame);
    assert.ok(exact, "Native Find missed the exact final target");
    await frame.getByRole("button", { name: "Find in document" }).click();
    const find = await reader.evaluate(() => {
      const input = document.querySelector(".sc-find input");
      const start = performance.now();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "needle");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      return new Promise((resolve, reject) => {
        const check = () => {
          if (document.querySelector(".sc-find [role=status]").textContent === "1 / 2") resolve(performance.now() - start);
          else if (performance.now() - start > 15000) reject(Error("Find timed out"));
          else requestAnimationFrame(check);
        };
        check();
      });
    });
    await page.evaluate(content => {
      window.sdk.files.read = async () => ({ content, contentEncoding: "utf8", sizeBytes: new TextEncoder().encode(content).length });
    }, text.replace("Initial needle", "Revised passage"));
    const result = await reader.evaluate(() => new Promise((resolve, reject) => {
      const first = document.querySelector(".scorro-page h1");
      const start = performance.now();
      const observer = new MutationObserver(() => {
        if (!document.querySelector('.scorro-reader[data-state="ready"]') ||
            !document.querySelector(".scorro-page p")?.textContent.includes("Revised passage")) return;
        observer.disconnect();
        resolve({ refresh: performance.now() - start, retained: first.isConnected,
          search: document.querySelector(".sc-find [role=status]")?.textContent ?? null });
      });
      observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
      document.querySelector('[aria-label="Refresh document"]').click();
      setTimeout(() => reject(Error("Refresh timed out")), 15000);
    }));
    return { first: first - started, open: open - started, gap: open - first, highlighted, math, diagram,
      firstFrame, stages: timing, delay, native, find, ...result, ...await finishTrace?.() };
  }
}

try {
  for (let round = 0; round < runs; round++) {
    for (const name of selected) {
      const body = workloads[name];
      const lf = "# Report\n\nInitial needle.\n\n" + body + "## Final target needle";
      const text = name === "crlf" ? lf.replaceAll("\n", "\r\n") : lf;
      for (const [build, code] of round % 2 ? builds.slice().reverse() : builds) {
        for await (const result of measure(code, text, name)) {
          if (build === "current") {
            assert.equal(result.retained, true);
            assert.equal(result.search, "1 / 1");
          }
          console.log(JSON.stringify({ round, name, build, bytes: Buffer.byteLength(text), ...result }));
        }
      }
    }
  }
} finally { await browser.close(); }
