// Interleave warmed renders of the same page. Keep readback out of the timings.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, firefox } from "@playwright/test";
import { fixtures, report } from "../fixtures.mjs";

const [stock, replay] = process.argv.slice(2);
const read = (dir, file) => readFileSync(join(dir, file), "utf8");
const display = read(replay, "pdf.mjs");
const original = "ctx.drawImage(frame.bitmap, 0, 0);";
assert.equal(display.split(original).length, 2);
const bitmap = display.replace(original,
  'if (ctx) ctx.drawImage(frame.bitmap, 0, 0); else this.#canvas.getContext("bitmaprenderer").transferFromImageBitmap(frame.bitmap);');
const renderer = read(stock, "pdf.renderer.mjs");
assert(renderer === read(replay, "pdf.renderer.mjs"));
const scripts = {
  stock: read(stock, "pdf.mjs"), direct: read(stock, "pdf.mjs"), replay: display, bitmap,
};
const input = report({ ...fixtures.atlas, pages: 1 });
const variants = Object.keys(scripts);
const rounds = 12;
const orders = [[0, 1, 3, 2], [1, 2, 0, 3], [2, 3, 1, 0], [3, 0, 2, 1]];

for (const engine of [chromium, firefox]) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage();
    await page.route("**/*", route => {
      const { pathname } = new URL(route.request().url());
      if (pathname === "/") return route.fulfill({ contentType: "text/html", body: "<!doctype html>" });
      if (pathname === "/input") return route.fulfill({ body: input });
      const [, variant, name] = pathname.split("/");
      if (!variants.includes(variant)) return route.abort();
      const body = name === "pdf.worker.mjs" ? read(variant === "stock" ? stock : replay, name) :
        name === "pdf.renderer.mjs" ? renderer : scripts[variant];
      return route.fulfill({ contentType: "text/javascript", body });
    });
    await page.goto("http://localhost/");
    const result = await page.evaluate(async ({ variants, rounds, orders }) => {
      const data = await (await fetch("/input")).arrayBuffer();
      const targets = [];
      for (const variant of variants) {
        const base = "/" + variant + "/";
        const pdf = await import(base + "pdf.mjs");
        pdf.GlobalWorkerOptions.workerSrc = base + "pdf.worker.mjs";
        pdf.GlobalWorkerOptions.rendererSrc = base + "pdf.renderer.mjs";
        const task = pdf.getDocument({ data: data.slice(0), useSystemFonts: true });
        const source = await (await task.promise).getPage(1);
        let previous;
        async function draw(scale, verify = false) {
          const start = performance.now();
          const viewport = source.getViewport({ scale: 1248 / 600 * scale });
          const canvas = document.createElement("canvas");
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          const job = source.render({ canvas, viewport, annotationMode: pdf.AnnotationMode.DISABLE });
          if (variant === "bitmap") {
            job.onContinue = resume => {
              if (job.isWorkerRendering) canvas.getContext("bitmaprenderer");
              resume();
            };
          }
          await job.promise;
          const ms = Math.round((performance.now() - start) * 10) / 10;
          if (!job.isWorkerRendering) throw Error("Expected renderer worker");
          if (variant === "bitmap" && !canvas.getContext("bitmaprenderer")) throw Error("Missing bitmap renderer");
          if (previous) previous.width = 0;
          previous = canvas;
          if (!verify) return ms;
          const copy = document.createElement("canvas");
          copy.width = canvas.width;
          copy.height = canvas.height;
          const ctx = copy.getContext("2d");
          ctx.drawImage(canvas, 0, 0);
          const bytes = ctx.getImageData(0, 0, copy.width, copy.height).data;
          if (!bytes.some((v, i) => i % 4 !== 3 && v < 128)) throw Error("Blank page");
          return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).toHex();
        }
        targets.push({ variant, task, draw, times: [], hashes: [] });
      }
      const scales = [1.25, 1.5, 2, 1];
      for (const target of targets) {
        for (const scale of [1, ...scales]) await target.draw(scale);
      }
      for (let round = 0; round < rounds; round++) {
        for (const i of orders[round % orders.length]) {
          const target = targets[i];
          for (const scale of scales) target.times.push(await target.draw(scale));
        }
      }
      for (const target of targets) {
        for (const scale of scales) target.hashes.push(await target.draw(scale, true));
        await target.task.destroy();
      }
      return targets.map(({ variant, times, hashes }) => ({ variant, times, hashes }));
    }, { variants, rounds, orders });
    for (const row of result) {
      assert.deepEqual(row.hashes, result[0].hashes);
      console.log(JSON.stringify({ engine: engine.name(), version: browser.version(), ...row }));
    }
  } finally { await browser.close(); }
}
