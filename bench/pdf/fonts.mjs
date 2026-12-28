// Run the real PDF.js text path without a canvas, drawing worker or image decode.
// The worker probes exist only on the benchmark's loopback origin.
import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { fontSample } from "./font-sample.ts";
import { paperHash } from "./fixtures.mjs";

assert(process.env.PDF_PAPER, "Set PDF_PAPER to the pinned public paper.");
const paper = readFileSync(process.env.PDF_PAPER);
const hash = createHash("sha256").update(paper).digest("hex");
assert.equal(hash, paperHash);
const rounds = Number(process.env.PDF_ROUNDS ?? 10);
assert(Number.isInteger(rounds) && rounds > 0);
const build = "node_modules/pdfjs-dist/legacy/build/";
const source = readFileSync(build + "pdf.worker.min.mjs", "utf8");
// In-memory trial against the pinned worker only. Use the stock minified parser in both arms.
const warmup = process.env.PDF_FONT_WARMUP === "1";
const candidate = warmup ? source : source.replace("52845*(e[a]+s)", "Math.imul(52845,e[a]+s)")
  .replace("52845*(t+s)", "Math.imul(52845,t+s)");
if (!warmup) assert.equal(candidate.length - source.length, 18, "Review the trial against this PDF.js version");

// Time only the synchronous constructors. Hash the generated font programs
// after text extraction so digest work is outside the measured interval.
function instrument() {
  let fontMs = 0, type1Ms = 0, type1 = 0;
  const fonts = [];
  Type1Font = new Proxy(Type1Font, {
    construct(target, args) {
      const start = performance.now();
      const result = Reflect.construct(target, args);
      type1Ms += performance.now() - start;
      type1++;
      return result;
    },
  });
  Font = new Proxy(Font, {
    construct(target, args) {
      const start = performance.now();
      const result = Reflect.construct(target, args);
      fontMs += performance.now() - start;
      if (result.data?.byteLength) fonts.push(result.data);
      return result;
    },
  });
  self.addEventListener("message", async ({ data }) => {
    if (data?.probe !== "fonts") return;
    if (data.reset) {
      self.postMessage({ probe: "reset", type1, programs: fonts.length });
      fonts.length = type1 = type1Ms = fontMs = 0;
      return;
    }
    const digests = [];
    for (const bytes of fonts) {
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      digests.push(Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, "0")).join(""));
    }
    self.postMessage({ probe: "fonts", fontMs, type1Ms, type1, digests });
  });
}

const probes = "\n(" + instrument.toString() + ")();";
const files = new Map([
  ["/pdf.mjs", readFileSync(build + "pdf.mjs")],
  ["/stock.mjs", source + probes],
  ["/trial.mjs", candidate + probes],
]);
const server = createServer((request, response) => {
  if (request.url === "/") return response.end("<!doctype html>");
  const file = files.get(request.url);
  if (!file) return response.writeHead(404).end();
  response.writeHead(200, { "Content-Type": "text/javascript" }).end(file);
});

async function measure({ variant, sample }) {
  const { PDFWorker, getDocument, version } = await import("/pdf.mjs");
  const port = new Worker("/" + variant + ".mjs", { type: "module" });
  const message = probe => new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error("Worker timeout")), 10000);
    function receive({ data }) {
      if (!probe(data)) return;
      clearTimeout(timeout);
      port.removeEventListener("message", receive);
      resolve(data);
    }
    port.addEventListener("message", receive);
  });
  await message(data => data.action === "ready");
  const worker = PDFWorker.create({ port });
  const open = data => getDocument({ worker, data, enableXfa: false,
    disableWorkerRendering: true, useWorkerFetch: false, useWasm: false, verbosity: 0 });
  let preparationMs;
  if (sample) {
    const start = performance.now();
    const warm = open(Uint8Array.from(sample));
    const doc = await warm.promise;
    const text = await (await doc.getPage(1)).getTextContent();
    await warm.destroy();
    preparationMs = performance.now() - start;
    const reset = message(data => data.probe === "reset");
    port.postMessage({ probe: "fonts", reset: true });
    const counts = await reset;
    if (counts.type1 !== 1 || counts.programs !== 1 ||
        text.items.map(item => item.str).join("") !== "ABCDEFGHIJKLMNOPQRSTUVWXYZ") throw Error("Invalid font sample");
  }
  const loading = open(window.paper.slice());
  try {
    const doc = await loading.promise;
    const page = await doc.getPage(1);
    const start = performance.now();
    const text = await page.getTextContent();
    const textMs = performance.now() - start;
    const result = message(data => data.probe === "fonts");
    port.postMessage({ probe: "fonts" });
    const { fontMs, type1Ms, type1, digests } = await result;
    // PDF.js names fonts using its per-document ID. Compare all other bytes.
    const normalize = name => name.replace("g_" + loading.docId + "_", "g_d0_");
    for (const item of text.items) if (item.fontName) item.fontName = normalize(item.fontName);
    text.styles = Object.fromEntries(Object.entries(text.styles).map(([name, style]) => [normalize(name), style]));
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(text)));
    const ms = value => Math.round(value * 10) / 10;
    return { version, ...(sample && { preparationMs: ms(preparationMs) }), textMs: ms(textMs), fontMs: ms(fontMs), type1Ms: ms(type1Ms), type1, digests,
      textHash: Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, "0")).join("") };
  } finally {
    await loading.destroy();
    worker.destroy();
    port.terminate();
  }
}

const browser = await chromium.launch();
try {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const page = await browser.newPage();
  const samples = [];
  let first;
  for (let round = 1; round <= rounds; round++) {
    for (const variant of round % 2 ? ["stock", "trial"] : ["trial", "stock"]) {
      // Fresh viewer module keeps PDF.js document IDs in font names comparable.
      await page.goto("http://127.0.0.1:" + server.address().port + "/");
      await page.evaluate(base64 => { window.paper = Uint8Array.from(atob(base64), c => c.charCodeAt(0)); }, paper.toString("base64"));
      const { digests, textHash, version, ...times } = await page.evaluate(measure, {
        variant, sample: warmup && variant === "trial" ? Array.from(fontSample()) : null,
      });
      assert.equal(times.type1, 12);
      assert.equal(digests.length, 13);
      first ??= { digests, textHash, version };
      assert.deepEqual({ digests, textHash, version }, first);
      samples.push({ round, variant, ...times });
    }
  }
  mkdirSync("test-results/pdf", { recursive: true });
  writeFileSync(warmup ? "test-results/pdf/font-warmup.json" : "test-results/pdf/fonts.json", JSON.stringify({ hash, chromium: browser.version(), ...first, samples }, null, 2) + "\n");
  const median = values => {
    const sorted = values.sort((a, b) => a - b);
    return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
  };
  console.table(["stock", "trial"].map(variant => {
    const rows = samples.filter(row => row.variant === variant);
    return { variant, rounds, fonts: first.digests.length, type1: rows[0].type1,
      textMs: median(rows.map(r => r.textMs)), fontMs: median(rows.map(r => r.fontMs)),
      type1Ms: median(rows.map(r => r.type1Ms)) };
  }));
} finally {
  await browser.close();
  server.close();
}
