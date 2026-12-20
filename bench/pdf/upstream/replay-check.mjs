// Isolate frame scheduling from the uninstrumented navigation timings.
import { chromium, firefox } from "@playwright/test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fixtures, report } from "../fixtures.mjs";

const [baseline, replay] = process.argv.slice(2);
const input = report({ ...fixtures.atlas, pages: 1 });
for (const name of ["pdf.worker.mjs", "pdf.renderer.mjs"]) {
  assert(readFileSync(join(baseline, name)).equals(readFileSync(join(replay, name))));
}

async function check(browser, dir, mainThread) {
  const page = await browser.newPage();
  try {
    await page.route("**/*", route => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/") return route.fulfill({ contentType: "text/html", body: "<!doctype html>" });
      if (path === "/input") return route.fulfill({ body: input });
      if (!["/pdf.mjs", "/pdf.renderer.mjs", "/pdf.worker.mjs"].includes(path)) return route.abort();
      return route.fulfill({ contentType: "text/javascript", path: join(dir, path) });
    });
    await page.goto("http://localhost/");
    return await page.evaluate(async disabled => {
      const pdf = await import("/pdf.mjs");
      pdf.GlobalWorkerOptions.workerSrc = "/pdf.worker.mjs";
      pdf.GlobalWorkerOptions.rendererSrc = "/pdf.renderer.mjs";
      const data = await (await fetch("/input")).arrayBuffer();
      const task = pdf.getDocument({ data, disableWorkerRendering: disabled });
      const doc = await task.promise;
      const source = await doc.getPage(1);
      const frame = window.requestAnimationFrame.bind(window);
      const send = Worker.prototype.postMessage;
      let stats;
      window.requestAnimationFrame = callback => {
        if (stats) stats.frames++;
        return frame(callback);
      };
      Worker.prototype.postMessage = function (message, ...args) {
        if (stats && message.action === "AppendOperatorList") stats.append++;
        if (stats && message.action === "ExecuteOperatorList") stats.execute++;
        return send.call(this, message, ...args);
      };
      const steps = {};
      for (const name of ["first", "cancel", "zoom", "filtered", "fit"]) {
        const viewport = source.getViewport({ scale: name === "first" || name === "fit" ? 1 : 1.5 });
        const canvas = document.createElement("canvas");
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        stats = { frames: 0, append: 0, execute: 0 };
        const draw = source.render({ canvas, viewport, operationsFilter: name === "filtered" ? () => true : null });
        if (name === "cancel") {
          draw.onContinue = resume => {
            draw.cancel();
            resume();
          };
          const error = await draw.promise.then(() => null, e => e.name);
          if (error !== "RenderingCancelledException") throw Error("Expected cancellation");
          steps.cancel = stats;
        } else {
          await draw.promise;
          const bytes = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
          const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).toHex();
          steps[name] = { ...stats, hash };
        }
        stats = null;
        canvas.width = 0;
      }
      await task.destroy();
      return steps;
    }, mainThread);
  } finally { await page.close(); }
}

for (const engine of [chromium, firefox]) {
  const browser = await engine.launch();
  try {
    for (const mainThread of [false, true]) {
      const before = await check(browser, baseline, mainThread);
      const after = await check(browser, replay, mainThread);
      for (const row of [before, after]) {
        assert(row.first.frames > 0 && row.filtered.frames > 0);
        assert.equal(row.cancel.execute, 0);
        assert.equal(row.first.hash, row.fit.hash);
        assert.equal(row.zoom.hash, row.filtered.hash);
        assert.equal(row.zoom.append, 0);
        assert.equal(row.first.append > 0, !mainThread);
        assert.equal(row.zoom.execute > 0, !mainThread);
      }
      for (const name of ["first", "zoom", "filtered", "fit"]) {
        assert.equal(before[name].hash, after[name].hash);
        assert(before[name].frames > 0);
      }
      for (const name of ["zoom", "fit"]) assert.equal(after[name].frames > 0, mainThread);
      console.log(engine.name(), mainThread ? "main thread" : "worker", "passed");
    }
  } finally { await browser.close(); }
}
