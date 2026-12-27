// Measure an exact indexed jump independently of native Find and polling.
import { chromium, webkit } from "@playwright/test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { openPlugin } from "../../extensions/scorro/bb-test.mjs";
import { scorroPaper } from "../scorro-report.ts";
import { manual } from "./bb-manual.mjs";

const [count, baseline, input = "manual"] = process.argv.slice(2);
const rounds = Number(count);
assert.ok(baseline && Number.isSafeInteger(rounds) && rounds > 0 && ["manual", "crlf", "paper"].includes(input));
const builds = [
  ["before", await readFile(baseline, "utf8")],
  ["current", await readFile(process.env.SCORRO_CANDIDATE ?? "extensions/bb-plugin-scorro/dist/app.js", "utf8")],
];
const lf = "# Report\n\nInitial needle.\n\n" + (input === "paper" ? scorroPaper(640) : manual) + "## Final target needle";
const text = input === "crlf" ? lf.replaceAll("\n", "\r\n") : lf;
const engine = process.env.WEBKIT_BINARY ? webkit : chromium;
const browser = await engine.launch({ executablePath: process.env.WEBKIT_BINARY });

function observe(mode) {
  const now = () => performance.timeOrigin + performance.now();
  const query = "Final target";
  const times = window.times = {};
  function visible() {
    const range = CSS.highlights.get("scorro-found")?.values().next().value;
    if (!range || range.toString() !== query) return false;
    const box = range.getBoundingClientRect();
    const pane = document.querySelector(".sc-scroll").getBoundingClientRect();
    return box.height > 0 && box.top >= pane.top && box.bottom <= pane.bottom;
  }
  new MutationObserver((_, observer) => {
    const reader = document.querySelector(".scorro-reader");
    if (!reader) return;
    if (reader.dataset.state === "ready") times.ready ??= now();
    if (!times.request && (mode === "opening" || times.ready)) {
      const button = reader.querySelector('button[aria-label="Find in document"]:enabled');
      if (!button) return;
      times.request = now();
      button.click();
    }
    if (!times.query) {
      const field = reader.querySelector(".sc-find input");
      if (!field) return;
      times.query = now();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, query);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }
    if (!times.hit && reader.querySelector(".sc-find [role=status]")?.textContent === "1 / 1" && visible())
      times.hit = now();
    if (times.hit && times.ready) {
      observer.disconnect();
      requestAnimationFrame(() => requestAnimationFrame(() => { times.stable = visible(); }));
    }
  }).observe(document, { childList: true, subtree: true, characterData: true, attributes: true,
    attributeFilter: ["data-state", "disabled"] });
}

try {
  for (let round = 0; round < rounds; round++) {
    for (const mode of ["opening", "ready"]) {
      for (const [build, code] of round % 2 ? builds.slice().reverse() : builds) {
        const page = await browser.newPage();
        try {
          await page.addInitScript(observe, mode);
          const attached = page.waitForEvent("frameattached");
          await openPlugin(page, code, "manual.md", text);
          const start = await page.evaluate(() => performance.timeOrigin + window.started);
          const frame = await attached;
          await frame.waitForFunction(() => window.times.stable !== undefined, undefined, { timeout: 15000 });
          const { request, query, hit, ready, stable } = await frame.evaluate(() => window.times);
          assert.ok(stable && request >= start && query >= request && hit >= query && ready >= start);
          assert.ok(mode === "opening" ? query < ready : query >= ready);
          console.log(JSON.stringify({ engine: engine.name(), version: browser.version(), input, round, mode, build,
            request: request - start, query: query - start, openToHit: hit - start,
            queryToHit: hit - query, ready: ready - start }));
        } finally { await page.close(); }
      }
    }
  }
} finally { await browser.close(); }
