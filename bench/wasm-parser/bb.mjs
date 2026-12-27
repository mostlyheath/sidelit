// Pass an optional saved dist/app.js to alternate a baseline with this checkout.
import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { openPlugin } from "../../extensions/scorro/bb-test.mjs";

const repeat = process.argv.includes("--repeat");
const cases = process.argv.find(arg => arg.startsWith("--cases="))?.slice(8).split(",");
const [rounds, baseline] = process.argv.slice(2).filter(arg => arg !== "--repeat" && !arg.startsWith("--cases="));
const runs = Number(rounds ?? 5);
const builds = [["current", await readFile("extensions/bb-plugin-scorro/dist/app.js", "utf8")]];
if (baseline) builds.push(["before", await readFile(baseline, "utf8")]);
const manual = Array.from({ length: 600 }, (_, i) =>
  "## Task " + i + "\n\n- Run **step " + i + "** with `--check`.\n- Review the output before continuing.\n\n" +
  "| Name | Value |\n| --- | --- |\n| State | Running |\n| Index | " + i + " |\n\n").join("");
const varied = Array.from({ length: 1600 }, (_, i) =>
  i % 40 === 0 ? "## Field notes " + i : "Station " + i + " recorded " +
    (i % 3 ? "a clear" : "**a clear**") + " morning and " + (i % 7 + 1) + " passing clouds.").join("\n\n") + "\n\n";
const workloads = {
  manual, prose: "This paragraph contains some ordinary words.\n\n".repeat(2000),
  code: "```ts\nconst count: number = 42;\n```\n\n" + manual,
  figures: "Area $A = \\pi r^2$.\n\n~~~mermaid\nflowchart LR\nA[Alpha] --> B[Beta]\n~~~\n\n" + manual,
  varied,
};
const selected = cases ?? ["manual", "prose", "code", "figures"];
for (const name of selected) assert.ok(Object.hasOwn(workloads, name), "Unknown workload " + name);
const browser = await chromium.launch();
async function* measure(code, text, name) {
  const page = await browser.newPage();
  try {
    await page.addInitScript(name => {
      new MutationObserver((_, observer) => {
        const reader = document.querySelector(".scorro-reader");
        if (!reader) return;
        if (!window.first && reader.querySelector(".scorro-page p")) window.first = performance.timeOrigin + performance.now();
        if (name === "figures") {
          if (!window.math && reader.querySelector(".scorro-page .katex")) window.math = performance.timeOrigin + performance.now();
          if (!window.diagram && reader.querySelector(".scorro-diagram > svg")) window.diagram = performance.timeOrigin + performance.now();
        }
        if (reader.dataset.state === "ready") {
          window.ready ??= performance.timeOrigin + performance.now();
          if (name === "figures" && !(window.math && window.diagram)) return;
          observer.disconnect();
          if (name === "code") {
            const check = () => {
              if (CSS.highlights.get("scorro-code-keyword")?.size) window.colored = performance.timeOrigin + performance.now();
              else requestAnimationFrame(check);
            };
            check();
          }
        }
      }).observe(document, { attributes: true, attributeFilter: ["data-state"], childList: true, subtree: true });
    }, name);
    // Use the frame directly so Playwright doesn't have to inspect a
    // potentially multi-megabyte srcdoc attribute during the timed open.
    const attached = page.waitForEvent("frameattached");
    await openPlugin(page, code, "manual.md", text);
    yield { repeat: false, ...await timings(attached) };
    if (repeat) {
      // A new target remounts the sandbox but keeps the plugin's asset cache.
      const remounted = page.waitForEvent("frameattached");
      await page.evaluate(content => {
        window.sdk.files.read = async () => ({ content, contentEncoding: "utf8", sizeBytes: content.length });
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
    const native = await reader.evaluate(() => {
      const start = performance.now();
      if (!window.find("Final target")) throw Error("Native Find missed the end");
      const elapsed = performance.now() - start;
      if (getSelection()?.toString() !== "Final target") throw Error("Native Find selected the wrong text");
      return elapsed;
    });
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
      window.sdk.files.read = async () => ({ content, contentEncoding: "utf8", sizeBytes: content.length });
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
    return { first: first - started, open: open - started, gap: open - first, highlighted, math, diagram, native, find, ...result };
  }
}

try {
  for (let round = 0; round < runs; round++) {
    for (const name of selected) {
      const body = workloads[name];
      const text = "# Report\n\nInitial needle.\n\n" + body + "## Final target needle";
      for (const [build, code] of round % 2 ? builds.slice().reverse() : builds) {
        for await (const result of measure(code, text, name)) {
          if (build === "current") {
            assert.equal(result.retained, true);
            assert.equal(result.search, "1 / 1");
          }
          console.log(JSON.stringify({ round, name, build, bytes: text.length, ...result }));
        }
      }
    }
  }
} finally { await browser.close(); }
