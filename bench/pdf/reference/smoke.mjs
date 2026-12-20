// Isolated functional checks, separate from the benchmark and its timing.
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { preview } from "vite";

const server = await preview({
  configFile: "bench/pdf/reference/vite.config.ts",
  preview: { host: "127.0.0.1", port: 5267, strictPort: true },
});
const browser = await chromium.launch();
try {
  const generator = await browser.newPage();
  await generator.setContent(`<style>@page { size: 480pt 600pt; margin: 0 } body { margin: 0 }
    p { break-before: page; background: green; color: white; margin: 0; padding: 30px }
    p:first-child { break-before: auto }</style><p>First page</p><p>Second page</p><p>Third page</p>`);
  const buffer = await generator.pdf({ preferCSSPageSize: true, printBackground: true });
  await generator.close();
  for (const [width, height, gutter, header] of [[1280, 860, 16, 53], [390, 844, 5, 95]]) {
    const deviceScaleFactor = width === 390 ? 2 : 1;
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
    const button = name => page.getByRole("button", { name, exact: true }).click();
    const open = () => page.locator("input[type=file]").setInputFiles({
      name: "example.pdf", mimeType: "application/pdf", buffer,
    });
    async function check(n, zoom = 1) {
      const ready = page.locator('dialog[data-painted="true"][data-ready="true"]');
      await ready.locator('.pdf-scroll[aria-label="Page ' + n + '"] .pdf-text span').first().waitFor();
      const text = await ready.locator(".pdf-text").textContent();
      assert.ok(text.includes(["First", "Second", "Third"][n - 1]));
      const pane = await ready.locator(".pdf-scroll").boundingBox();
      assert.deepEqual(pane, { x: 0, y: header, width, height: height - header });
      const result = await ready.locator(".pdf-page canvas").evaluate(canvas => ({
        css: canvas.getBoundingClientRect().width,
        pixels: canvas.width,
        green: canvas.getContext("2d").getImageData(5, 5, 1, 1).data[1],
      }));
      const expected = (width - gutter * 2) * zoom;
      // PDF.js rounds the page box down to whole CSS pixels at these ratios.
      assert.ok(Math.abs(result.css - expected) <= 1 && result.pixels === result.css * deviceScaleFactor,
        JSON.stringify({ result, expected, deviceScaleFactor }));
      assert.ok(result.green > 60 && result.green < 200);
    }
    try {
      await page.goto("http://127.0.0.1:5267/");
      await open();
      await check(1);
      await button("Next page");
      await check(2);
      await button("Previous page");
      await check(1);
      await button("Zoom in");
      await check(1, 1.25);
      await button("Fit to width");
      await check(1);
      const number = page.getByLabel("Page number");
      await number.fill("3");
      await number.blur();
      await check(3);
      await button("Close PDF");
      await page.locator("dialog").waitFor({ state: "detached" });
      await open();
      await check(1);
      await page.keyboard.press("Escape");
      await page.locator("dialog").waitFor({ state: "detached" });
      assert.deepEqual(errors, []);
      console.log(width, height, "passed");
    } catch (error) {
      console.error(errors, await page.locator("body").innerText());
      throw error;
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
  await server.close();
}
