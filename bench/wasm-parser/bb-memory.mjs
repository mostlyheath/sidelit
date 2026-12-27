// Count retained documents and nodes after repeated bb sandbox replacement.
// Forced collections interfere with ordinary timing. Keep these runs separate.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { openPlugin } from "../../extensions/scorro/bb-test.mjs";
import { manual } from "./bb-manual.mjs";

const [count, baseline] = process.argv.slice(2);
const rounds = Number(count);
assert.ok(baseline && Number.isSafeInteger(rounds) && rounds > 0);
const builds = [
  ["before", await readFile(baseline, "utf8")],
  ["current", await readFile(process.env.SCORRO_CANDIDATE ?? "extensions/bb-plugin-scorro/dist/app.js", "utf8")],
];

async function measure(browser, round, [build, code]) {
  const page = await browser.newPage();
  try {
    const cdp = await page.context().newCDPSession(page);
    async function sample(open) {
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      await cdp.send("HeapProfiler.collectGarbage");
      const memory = await cdp.send("Runtime.getHeapUsage");
      const counters = await cdp.send("Memory.getDOMCounters");
      assert.equal(page.frames().length, open ? 2 : 1);
      assert.equal(page.workers().length, 0);
      if (open) assert.ok(counters.nodes > 6000, "Missing frame in DOM counts");
      console.log(JSON.stringify({ round, build, chromium: browser.version(), open, ...memory, ...counters }));
    }
    for (let n = 1; n <= 8; n++) {
      const title = "manual-" + n + ".md";
      const content = "# Report " + n + "\n\nInitial needle.\n\n" + manual + "## Final target needle";
      const attached = page.waitForEvent("frameattached");
      if (n === 1) await openPlugin(page, code, title, content);
      else await page.evaluate(({ title, content }) => {
        window.sdk.files.read = async () => ({ content, contentEncoding: "utf8", sizeBytes: content.length });
        window.mount(window.openerComponent, { ...window.props, path: title });
      }, { title, content });
      const frame = await attached;
      await frame.locator('.scorro-reader[data-state="ready"]').waitFor();
      assert.equal(await frame.locator(".scorro-page h1").textContent(), "Report " + n);
      await frame.getByRole("button", { name: "Find in document" }).click();
      await frame.locator(".sc-find input").fill("needle");
      await frame.locator(".sc-find [role=status]").filter({ hasText: "1 / 2" }).waitFor();
      await sample(n);
    }
    await page.evaluate(() => window.mount(() => null, {}));
    await page.locator("iframe").waitFor({ state: "detached" });
    await sample(0);
  } finally { await page.close(); }
}

const browser = await chromium.launch();
try {
  for (let round = 0; round < rounds; round++) {
    for (const build of round % 2 ? builds.slice().reverse() : builds) await measure(browser, round, build);
  }
} finally { await browser.close(); }
