// Search in real bb frames. Keep native Find and cold open measurements separate.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { openPlugin } from "../../extensions/scorro/bb-test.mjs";
import { scorroManual, scorroPaper } from "../scorro-report.ts";

const rounds = Number(process.argv[2]);
assert.ok(Number.isSafeInteger(rounds) && rounds > 0 && rounds % 2 === 0);
const code = await readFile(process.env.SCORRO_CANDIDATE ?? "extensions/bb-plugin-scorro/dist/app.js", "utf8");
const typed = Array.from("Hawthorn", (_, i) => "Hawthorn".slice(0, i + 1));
const correction = ["Hawthorr", "Hawthor", "Hawtho", "Hawth", "Hawtho", "Hawthor", "Hawthorn"];
const distinct = ["archive", "plate", "Station 60", "μs", "東京", "938"];

// Run inside the reader. Time through verifying layout and the exact range.
// Check again on the next frame, outside the timer, before advancing.
async function measure({ queries, absent }) {
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  const field = document.querySelector(".sc-find input");
  const status = document.querySelector(".sc-find [role=status]");
  const pane = document.querySelector(".sc-scroll");
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  function exact(query) {
    const range = CSS.highlights.get("scorro-found")?.values().next().value;
    if (absent.includes(query)) return !range && status.textContent === "No matches";
    if (!status.textContent.startsWith("1 / ") || range?.toString().toLowerCase() !== query.toLowerCase()) return false;
    const box = range.getBoundingClientRect(), viewport = pane.getBoundingClientRect();
    return box.height > 0 && box.top >= viewport.top && box.bottom <= viewport.bottom;
  }
  const results = [];
  for (const query of queries) {
    const start = performance.now();
    set.call(field, query);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    await Promise.resolve();
    while (!exact(query)) {
      if (performance.now() - start > 3000) throw Error(query + " " + status.textContent);
      await frame();
    }
    results.push({ query, ms: performance.now() - start, status: status.textContent });
    await frame();
    if (!exact(query)) throw Error("Lost " + query);
  }
  return results;
}

const browser = await chromium.launch();
try {
  for (let round = 0; round < rounds; round++) {
    for (const [name, document] of [["paper", scorroPaper(640)], ["manual", scorroManual(640)]]) {
      const text = "# Report\n\nInitial passage.\n\n" + document;
      const absent = ["Hawthorr", ...name === "manual" ? ["plate", "μs"] : ["Station 60", "東京"]];
      const controls = new Map();
      for (const preceded of round % 2 ? [true, false] : [false, true]) {
        const page = await browser.newPage();
        try {
          const attached = page.waitForEvent("frameattached");
          await openPlugin(page, code, "research.md", text);
          const frame = await attached;
          await frame.locator('.scorro-reader[data-state="ready"]').waitFor();
          await frame.getByRole("button", { name: "Find in document" }).click();
          await frame.locator(".sc-find input").waitFor();
          for (const refreshed of [false, true]) {
            if (refreshed) {
              await page.evaluate(content => {
                window.sdk.files.read = async () => ({ content, contentEncoding: "utf8",
                  sizeBytes: new TextEncoder().encode(content).length });
              }, text.replace("Initial passage", "Revised passage"));
              await frame.getByRole("button", { name: "Refresh document" }).click();
              await frame.locator('.scorro-reader[data-state="ready"] .scorro-page p').first()
                .filter({ hasText: "Revised passage" }).waitFor();
              assert.equal(await frame.locator(".sc-find input").inputValue(), "938");
            }
            const sequences = preceded ? { typed, correction, distinct } : { distinct };
            for (const [phase, queries] of Object.entries(sequences)) {
              const samples = await frame.evaluate(measure, { queries, absent });
              if (phase === "distinct") {
                const counts = samples.map(row => row.status);
                if (controls.has(refreshed)) assert.deepEqual(counts, controls.get(refreshed));
                controls.set(refreshed, counts);
              }
              console.log(JSON.stringify({ round, browser: browser.version(), name, preceded, refreshed, phase, samples }));
            }
          }
        } finally { await page.close(); }
      }
    }
  }
} finally { await browser.close(); }
