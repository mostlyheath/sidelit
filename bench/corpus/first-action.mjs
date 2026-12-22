// Time an immediate user action from the file change event to the visible
// passage. Keep the regular post-ready browser and indexed Find trials separate.
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";
import { preview } from "vite";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { LAST_REFERENCE, scorroReport } from "../scorro-report.ts";

if (process.platform !== "linux") throw Error("Local Linux Chromium and /proc are required.");
const current = process.argv[2] ?? "dist-playground";
const before = process.argv[3];
const actions = process.argv[4] ? [process.argv[4]] : ["find", "contents"];
assert(actions.every(action => action === "find" || action === "contents"));
const builds = before ? [["before", before], ["after", current]] : [["current", current]];
const buffer = Buffer.from(scorroReport(1280));
async function measure(url, build, round, action) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    await page.goto(url);
    await page.locator('.scorro-reader[data-state="ready"]').waitFor();
    await page.evaluate(() => document.fonts.ready);
    const name = "opening.md";
    const handle = await page.evaluateHandle(({ name, action, target }) => {
      const result = { prose: 0, drawing: 0, requested: 0, visible: 0, ready: 0, worstGap: 0, drift: 0 };
      let hit;
      document.addEventListener("change", () => {
        const start = performance.now();
        let previous = start, opened = false, firstTop;
        function frame() {
          const now = performance.now();
          const ms = Math.round(now - start);
          result.worstGap = Math.max(result.worstGap, Math.round(now - previous));
          previous = now;
          const article = document.querySelector("article");
          const root = article?.closest(".scorro-reader");
          if (!root || article.ariaLabel !== name) return requestAnimationFrame(frame);
          const stage = root.dataset.state;
          if (!result.prose) {
            const first = article.querySelector("p")?.getBoundingClientRect();
            if (first?.height && first.top >= 0 && first.bottom <= innerHeight)
              result.prose = Math.round(performance.now() - start);
          }
          if (stage === "drawing") result.drawing ||= ms;
          if (stage === "ready") result.ready ||= ms;
          if (!opened) {
            const button = root.querySelector(action === "find" ? '.sc-top [aria-label="Find in document"]' : '.sc-top [aria-label="Contents"]');
            if (button && !button.disabled) { button.click(); opened = true; }
          } else if (!result.requested) {
            if (action === "find") {
              const field = root.querySelector(".sc-find input");
              if (field) {
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, target);
                field.dispatchEvent(new Event("input", { bubbles: true }));
                result.requested = ms;
              }
            } else {
              const item = [...root.querySelectorAll(".sc-outline .sc-item:enabled")].at(-1);
              if (item?.textContent.endsWith("Sources")) { item.click(); result.requested = ms; }
            }
          } else {
            if (!hit) {
              const node = article.querySelector('[data-anchor="sources"]');
              if (node) hit = action === "find" ? [...article.querySelectorAll("p[data-block]")].at(-1) : node;
              if (hit?.textContent !== (action === "find" ? target : "Sources")) hit = undefined;
            }
            if (hit) {
              const pane = article.parentElement.getBoundingClientRect();
              const box = hit.getBoundingClientRect();
              if (firstTop !== undefined) result.drift = Math.max(result.drift, Math.abs(firstTop - box.top));
              if (box.height && box.bottom > pane.top && box.top < pane.bottom) {
                if (result.ready && result.visible && now - start > result.ready + 150) return;
                firstTop ??= box.top;
                result.visible ||= Math.round(performance.now() - start);
              }
            }
          }
          requestAnimationFrame(frame);
        }
        requestAnimationFrame(frame);
      }, { capture: true, once: true });
      return result;
    }, { name, action, target: LAST_REFERENCE });
    await page.locator("input[type=file]").setInputFiles({ name, mimeType: "text/markdown", buffer });
    await page.waitForFunction(r => r.ready && r.visible, handle);
    await page.waitForTimeout(250);
    const stats = await handle.jsonValue();
    if (action === "find") assert.equal(await page.locator(".sc-find [role=status]").textContent(), "1 / 1");
    const article = page.locator("article");
    assert(await article.evaluate(el => {
      const blocks = el.querySelectorAll("[data-block]");
      return el.querySelectorAll("h2").length === 1281 && !el.querySelector("[data-pending]") &&
        [...blocks].every((b, i) => Number(b.dataset.block) === i);
    }));
    const target = action === "find" ? article.locator("p[data-block]").last() : article.locator('[data-anchor="sources"]');
    assert.equal(await target.textContent(), action === "find" ? LAST_REFERENCE : "Sources");
    assert(await target.evaluate(el => {
      const p = el.closest(".sc-scroll").getBoundingClientRect(), r = el.getBoundingClientRect();
      return r.height > 0 && r.bottom > p.top && r.top < p.bottom;
    }));
    // Check a second, independent search after returning to the opening.
    await page.locator('.sc-top [aria-label="Back"]').click();
    const native = await article.evaluate(async (el, target) => {
      const frame = () => new Promise(requestAnimationFrame);
      await frame();
      await frame();
      const pane = el.closest(".sc-scroll");
      if (pane.scrollTop !== 0) throw Error("Back missed the opening");
      // Removing the focused search box can leave a collapsed caret after the article.
      getSelection().removeAllRanges();
      const start = performance.now();
      if (!window.find(target)) throw Error("Native Find missed");
      const range = getSelection().getRangeAt(0);
      range.startContainer.parentElement.scrollIntoView({ block: "center" });
      await frame();
      await frame();
      const box = range.getBoundingClientRect(), view = pane.getBoundingClientRect();
      if (range.toString() !== target || !box.height || box.top >= view.bottom || box.bottom <= view.top)
        throw Error("Native result offscreen");
      return Math.round(performance.now() - start);
    }, LAST_REFERENCE);
    const { processInfo } = await (await browser.newBrowserCDPSession()).send("SystemInfo.getProcessInfo");
    const peak = Math.max(...processInfo.filter(p => p.type === "renderer").map(p =>
      Math.round(Number(readFileSync("/proc/" + p.id + "/status", "utf8").match(/^VmHWM:\s+(\d+)/m)[1]) / 1024)));
    console.log(JSON.stringify({ round, build, action, chromium: browser.version(), ...stats, native, peak }));
  } finally { await browser.close(); }
}

for (const round of before ? [1, 2] : [1]) {
  for (const [build, outDir] of round === 1 ? builds : [...builds].reverse()) {
    const server = await preview({ configFile: false, build: { outDir: resolve(outDir) },
      preview: { host: "127.0.0.1", port: 0 } });
    try {
      for (const action of actions)
        await measure("http://127.0.0.1:" + server.httpServer.address().port, build, round, action);
    } finally { await server.close(); }
  }
}
