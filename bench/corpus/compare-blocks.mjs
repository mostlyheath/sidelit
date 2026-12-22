// Untimed fidelity check. Measuring every line forces layout of deferred groups.
import { chromium } from "@playwright/test";
import { preview } from "vite";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { findReport, longParagraphs } from "./find-report.mjs";

async function blocks(browser, outDir, width, chapters) {
  const server = await preview({ configFile: false, build: { outDir: resolve(outDir) },
    preview: { host: "127.0.0.1", port: 0 } });
  const page = await browser.newPage({ viewport: { width, height: 860 } });
  try {
    await page.goto("http://127.0.0.1:" + server.httpServer.address().port);
    await page.locator('.scorro-reader[data-state="ready"]').waitFor();
    await page.locator("input[type=file]").setInputFiles({
      name: "sample.md", mimeType: "text/markdown", buffer: Buffer.from(findReport(chapters)),
    });
    await page.waitForFunction(() =>
      document.querySelector('.scorro-reader[data-state="ready"] article')?.ariaLabel === "sample.md");
    return await page.evaluate(async () => {
      const article = document.querySelector("article");
      const elements = [...article.querySelectorAll("[data-block]")];
      // A box with automatic visibility can still report an estimated
      // height. Measure its contents first, including code and table cells.
      const range = new Range();
      for (const el of elements) {
        range.selectNodeContents(el);
        range.getBoundingClientRect();
      }
      await document.fonts.ready;
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      return elements.map(el => {
        range.selectNodeContents(el);
        const fragments = range.getClientRects();
        const rect = el.getBoundingClientRect();
        const lines = el.matches("p, h1, h2, h3, h4, h5, h6")
          ? Array.from(fragments, r => [r.x - rect.x, r.y - rect.y, r.width, r.height]) : [];
        return [el.outerHTML, rect.width, rect.height, lines];
      });
    });
  } finally {
    await page.close();
    await server.close();
  }
}

const browser = await chromium.launch();
try {
  for (const [width, chapters] of [[1280, 80], [1280, 420], [1280, 1280], [390, 80]]) {
    const before = await blocks(browser, process.argv[2], width, chapters);
    const after = await blocks(browser, process.argv[3] ?? "dist-playground", width, chapters);
    assert(before.length && before.length === after.length, "Block count changed");
    let markup = 0, wraps = 0, vertical = 0, maxHeightDelta = 0, maxLineDelta = 0;
    for (const [i, [html, width, height, lines]] of before.entries()) {
      const [newHtml, newWidth, newHeight, newLines] = after[i];
      if (html !== newHtml) markup++;
      maxHeightDelta = Math.max(maxHeightDelta, Math.abs(height - newHeight));
      if (width !== newWidth || lines.length !== newLines.length ||
          lines.some(([x, , w], j) => x !== newLines[j][0] || w !== newLines[j][2])) {
        wraps++;
        continue;
      }
      let delta = 0;
      for (const [j, [, y, , h]] of lines.entries())
        delta = Math.max(delta, Math.abs(y - newLines[j][1]), Math.abs(h - newLines[j][3]));
      if (delta || height !== newHeight) vertical++;
      maxLineDelta = Math.max(maxLineDelta, delta);
    }
    // At large document offsets, browser rectangles can round vertical
    // coordinates differently. Report the maximum even for subpixel changes.
    console.log(JSON.stringify({ chromium: browser.version(), longParagraphs: longParagraphs || undefined, width, chapters, blocks: before.length,
      markup, wraps, vertical, maxHeightDelta, maxLineDelta }));
    if (markup || wraps || maxHeightDelta >= 1 || maxLineDelta >= 1) process.exitCode = 1;
  }
} finally { await browser.close(); }
