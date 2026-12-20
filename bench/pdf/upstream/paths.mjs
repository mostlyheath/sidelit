// Run PDF.js directly, without Sidelit's cache, UI, or page preparation.
import { chromium, firefox } from "@playwright/test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fixtures, report } from "../fixtures.mjs";
import { itinerary } from "../sustained.mjs";
import { memory, rendererPid } from "../../renderer-memory.ts";

const [stock, candidate, replay] = process.argv.slice(2);
const label = process.env.PDF_VARIANT ?? "direct";
assert(["direct", "pr22751"].includes(label));
const cycles = Number(process.env.PDF_CYCLES ?? 1);
const engine = process.env.PDF_BROWSER ?? "chromium";
const rounds = Number(process.env.PDF_ROUNDS ?? 1);
const firstRound = Number(process.env.PDF_START_ROUND ?? 1);
assert(Number.isInteger(firstRound) && firstRound > 0);
assert(["chromium", "firefox"].includes(engine));
assert(Number.isInteger(cycles) && cycles > 0 && cycles <= 10);
assert(Number.isInteger(rounds) && rounds > 0);
const file = report(fixtures.atlas);
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const read = (dir, name) => readFileSync(join(dir, name), "utf8");
const modules = new Map();
for (const name of ["pdf.mjs", "pdf.renderer.mjs"]) {
  const body = read(stock, name);
  const normalize = source => source.replace(/const INTERNAL_EVT = "[\da-f-]+";/, "");
  assert(normalize(body) === normalize(read(candidate, name)), name + " mismatch");
  modules.set("/" + name, body);
}
const workers = { stock: read(stock, "pdf.worker.mjs"), [label]: read(candidate, "pdf.worker.mjs") };
assert(workers.stock !== workers[label]);
assert(workers[label].includes(label === "direct" ? "addPath(fn, path, minMax)" : "new Float32Array(pathDataLength)"));
const order = ["stock", label];
const replayApi = replay && read(replay, "pdf.mjs");
if (replay) {
  assert(replayApi.includes("canReplay(this.operatorList)"));
  assert(read(replay, "pdf.renderer.mjs") === modules.get("/pdf.renderer.mjs"));
  workers.replay = workers[label];
  order.push("replay");
}
const route = itinerary(fixtures.atlas.pages);

async function session(variant, round) {
  const browser = await ({ chromium, firefox })[engine].launch();
  try {
    const page = await browser.newPage();
    const api = variant === "replay" ? replayApi : modules.get("/pdf.mjs");
    const errors = [];
    page.on("pageerror", error => errors.push(error.name));
    await page.route("**/*", request => {
      const { pathname } = new URL(request.request().url());
      if (pathname === "/") return request.fulfill({ contentType: "text/html", body: "<!doctype html>" });
      if (pathname === "/input") return request.fulfill({ body: file });
      const body = pathname === "/pdf.worker.mjs" ? workers[variant] :
        pathname === "/pdf.mjs" ? api : modules.get(pathname);
      return body ? request.fulfill({ contentType: "text/javascript", body }) : request.abort();
    });
    await page.goto("http://localhost/");
    const pid = engine === "chromium" ? await rendererPid(page) : null;
    const sample = async () => {
      if (!pid) return null;
      const { rss, peak } = await memory(pid);
      return { rss: Math.round(rss / 1024), peak: Math.round(peak / 1024) };
    };
    const start = await sample();
    const build = await page.evaluate(async () => {
      const pdf = await import("/pdf.mjs");
      pdf.GlobalWorkerOptions.workerSrc = "/pdf.worker.mjs";
      pdf.GlobalWorkerOptions.rendererSrc = "/pdf.renderer.mjs";
      const data = await (await fetch("/input")).arrayBuffer();
      const task = pdf.getDocument({ data, useSystemFonts: true });
      const doc = await task.promise;
      let previous, canvas, zoom = 0;
      window.finish = async () => {
        canvas.width = 0;
        previous.cleanup();
        await task.destroy();
      };
      window.draw = async ({ number, kind, rest }) => {
        if (rest) await new Promise(resolve => setTimeout(resolve, 350));
        const begin = performance.now();
        if (previous && previous.pageNumber !== number) previous.cleanup();
        const source = await doc.getPage(number);
        zoom = kind === "zoom" ? zoom + 1 : 0;
        const viewport = source.getViewport({ scale: 1248 / 600 * [1, 1.25, 1.5, 2][zoom] });
        const next = document.createElement("canvas");
        next.width = Math.floor(viewport.width);
        next.height = Math.floor(viewport.height);
        const [, text] = await Promise.all([
          source.render({ canvas: next, viewport, annotationMode: pdf.AnnotationMode.DISABLE }).promise,
          source.getTextContent(),
        ]);
        const elapsed = performance.now() - begin;
        if (!text.items.some(item => item.str === "Record " + number + " complete")) {
          throw Error("Wrong text for page " + number);
        }
        if (canvas) canvas.width = 0;
        previous = source;
        canvas = next;
        return Math.round(elapsed * 10) / 10;
      };
      await window.draw({ number: 1 });
      return pdf.build;
    });
    assert.equal(build, "89c957d");
    const checkWorkers = () => assert.deepEqual(page.workers().map(w => new URL(w.url(), page.url()).pathname).sort(),
      ["/pdf.renderer.mjs", "/pdf.worker.mjs"]);
    checkWorkers();
    const times = [], checkpoints = [];
    for (let i = 0; i < cycles; i++) {
      for (let j = 0; j < route.length; j += 15) {
        const block = await page.evaluate(async steps => {
          const result = [];
          for (const step of steps) result.push(await window.draw(step));
          return result;
        }, route.slice(j, j + 15));
        times.push(...block);
        checkWorkers();
        if (pid) checkpoints.push(await sample());
      }
    }
    await page.waitForTimeout(500);
    const settled = await sample();
    await page.evaluate(() => window.finish());
    await page.waitForTimeout(500);
    assert.equal(page.workers().length, 0);
    assert.deepEqual(errors, []);
    return { engine, version: browser.version(), build, input: sha(file), worker: sha(workers[variant]),
      ...(replay && { api: sha(api) }), variant, round, cycles, times, start, checkpoints, settled, closed: await sample() };
  } finally { await browser.close(); }
}

for (let round = firstRound; round < firstRound + rounds; round++) {
  for (const variant of round % 2 ? order : order.toReversed()) {
    console.log(JSON.stringify(await session(variant, round)));
  }
}
