// Isolate cold parser work and structured cloning from file upload, rendering
// and React. Each sample creates its own real worker from a built module.
import { chromium } from "@playwright/test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";
import assert from "node:assert/strict";
import { scorroReport } from "../scorro-report.ts";

function source(outDir) {
  const assets = join(outDir, "assets");
  const files = readdirSync(assets).filter(name => /^worker-.*\.js$/.test(name));
  assert.equal(files.length, 1);
  return readFileSync(join(assets, files[0]), "utf8");
}

const current = source(process.argv[2] ?? "dist-playground");
const before = source(process.argv[3]);
const report = scorroReport(1280);
let id = 0;
const unique = report.replaceAll("At dawn the observer", () => "At dawn observer " + ++id);
const variants = [["standard", report], ["unique", unique], ["prose",
  Array.from({ length: 2400 }, (_, i) => "## Part " + i + "\n\n" +
    "A paragraph with **marked words** in the middle. ".repeat(21).trim()).join("\n\n")]];
const orders = ["012", "210", "120", "021", "201", "102"];
const server = createServer((request, response) => {
  if (request.url === "/") {
    response.writeHead(200, { "Content-Type": "text/html" });
    response.end("<!doctype html>");
  } else {
    response.writeHead(200, { "Content-Type": "text/javascript", "Cache-Control": "no-store" });
    response.end(request.url === "/before.js" ? before : current);
  }
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto("http://127.0.0.1:" + server.address().port);
  await page.evaluate(inputs => {
    window.measure = (variant, build) => new Promise((resolve, reject) => {
      const text = inputs[variant];
      const start = performance.now();
      const worker = new Worker(build === 0 ? "/before.js" : "/revised.js", { type: "module" });
      let blocks = 0, batches = 0, packed = 0;
      worker.onerror = event => reject(Error("Worker failed " + event.message));
      worker.onmessage = ({ data }) => {
        if (data.type === "pause") worker.postMessage({ type: "resume" });
        if (data.type === "blocks") {
          batches++;
          const n = data.prose?.[0] ?? data.children.length;
          blocks += n;
          packed += n - data.children.length;
        }
        if (data.type === "complete") {
          const elapsed = performance.now() - start;
          worker.terminate();
          resolve({ elapsed: Math.round(elapsed * 10) / 10, blocks, batches, packed, end: data.root.position.end.offset });
        }
        if (data.type === "error" || data.type === "reset") reject(Error("Unexpected fallback"));
      };
      worker.postMessage({ text, preview: false, proseVersion: build === 2 ? 1 : undefined });
    });
  }, Object.fromEntries(variants));
  for (let round = 0; round < Number(process.argv[4] ?? 12); round++) {
    variants.push(variants.shift());
    for (const [variant, text] of variants) {
      let expected;
      for (const index of orders[round % orders.length]) {
        const build = ["before", "legacy", "after"][index];
        const result = await page.evaluate(([name, build]) => window.measure(name, build), [variant, Number(index)]);
        expected ??= result.blocks;
        assert(result.blocks === expected && result.end === text.length && (result.packed > 0) === (build === "after"));
        console.log(JSON.stringify({ chromium: browser.version(), round: round + 1, variant, build, ...result }));
      }
    }
  }
} finally { server.close(); await browser.close(); }
