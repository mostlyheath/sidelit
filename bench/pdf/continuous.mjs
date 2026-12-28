// Compare production playground builds. Time complete, selectable pages and
// the whole warm window separately so postponing background work is visible.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { preview } from "vite";
import { fixtures, report } from "./fixtures.mjs";

const builds = process.argv.slice(2);
assert.equal(builds.length, 2);

async function open(browser, server, filename, width) {
  const page = await browser.newPage({ viewport: { width, height: 860 }, deviceScaleFactor: width === 390 ? 2 : 1 });
  await page.goto("http://127.0.0.1:" + server.httpServer.address().port);
  await page.locator("input[type=file]").setInputFiles(filename);
  await page.locator(".pdf-text").filter({ hasText: "Record 1 complete" }).waitFor();
  const number = page.getByRole("textbox", { name: "Page number" });
  await number.fill("4");
  await number.press("Enter");
  await page.getByRole("button", { name: "Scroll", exact: true }).click();
  await page.locator('.pdf-continuous [data-page="7"] .pdf-text').filter({ hasText: "Record 7 complete" }).waitFor();
  return page;
}

async function cycle(page, verify = false) {
  await page.bringToFront();
  return page.evaluate(async verify => {
    const view = document.querySelector(".pdf-continuous");
    const sheet = n => view.querySelector('[data-page="' + n + '"]');
    const canvas = n => sheet(n)?.querySelector("canvas");
    const layer = n => sheet(n)?.querySelector(".pdf-text");
    const text = n => layer(n)?.textContent;
    const ready = n => canvas(n) && text(n)?.includes("Record " + n + " complete");
    const warm = () => [3, 4, 5, 6, 7].every(ready);
    async function until(test) {
      const start = performance.now();
      do {
        await new Promise(resolve => requestAnimationFrame(resolve));
        if (performance.now() - start > 10000) throw Error("Timed out waiting for " + test);
      } while (!test());
    }
    await until(warm);
    const fit = sheet(4).getBoundingClientRect().width;
    const steps = [];
    let offscreen = 0;
    const start = performance.now();
    for (const scale of [1.25, 1.5, 2, 1]) {
      // Bitmap canvases can be recycled. The text layer is always new.
      const old = layer(4);
      const button = document.querySelector('[aria-label="' + (scale === 1 ? "Fit to width" : "Zoom in") + '"]');
      const click = performance.now();
      button.click();
      await until(() => ready(4) && layer(4) !== old);
      const elapsed = performance.now() - click;
      const rect = sheet(4).getBoundingClientRect();
      if (Math.abs(rect.width - fit * scale) > 1 || !sheet(4).closest('[aria-current="page"]')) throw Error("Wrong zoom or page");
      const nextVisible = rect.bottom + 14 < view.getBoundingClientRect().bottom;
      if (nextVisible && !ready(5)) await until(() => ready(5));
      offscreen += view.querySelectorAll(".pdf-page").length - (nextVisible ? 2 : 1);
      if (verify) {
        for (const n of nextVisible ? [4, 5] : [4]) {
          const { width, height } = canvas(n);
          const ctx = new OffscreenCanvas(width, height).getContext("2d");
          ctx.drawImage(canvas(n), 0, 0);
          const hash = await crypto.subtle.digest("SHA-256", ctx.getImageData(0, 0, width, height).data);
          steps.push({ n, width, height, text: text(n), rgba: [...new Uint8Array(hash)] });
        }
      } else steps.push(Math.round(elapsed));
    }
    const visible = performance.now() - start;
    await until(warm);
    return verify ? steps : { steps, offscreen, visible: Math.round(visible), warm: Math.round(performance.now() - start) };
  }, verify);
}

const servers = [];
const dir = await mkdtemp(resolve(tmpdir(), "scorro-"));
try {
  for (const build of builds) servers.push(await preview({ configFile: false, build: { outDir: resolve(build) },
    preview: { host: "127.0.0.1", port: 0 } }));
  for (const fixture of ["atlas", "scans"]) for (const width of [1280, 390]) {
    const browser = await chromium.launch();
    try {
      const pages = [];
      const input = resolve(dir, fixture + ".pdf");
      await writeFile(input, report(fixtures[fixture]));
      for (const server of servers) {
        const page = await open(browser, server, input, width);
        await cycle(page);
        pages.push(page);
      }
      const times = [[], []];
      for (let i = 0; i < Number(process.env.PDF_ROUNDS ?? 6); i++) {
        for (const idx of i % 2 ? [1, 0] : [0, 1]) times[idx].push(await cycle(pages[idx]));
      }
      assert.deepEqual(await cycle(pages[0], true), await cycle(pages[1], true));
      console.log(JSON.stringify({ chromium: browser.version(), fixture, width, before: times[0], after: times[1] }));
    } finally { await browser.close(); }
  }
} finally {
  await rm(dir, { recursive: true });
  for (const server of servers) await server.close();
}
