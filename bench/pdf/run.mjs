// One fresh Chromium per workload. All instrumentation lives in the driver.
import { chromium } from "@playwright/test";
import { preview } from "vite";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fixtures, paperHash, report } from "./fixtures.mjs";
import { instrumentRaster } from "./raster.mjs";
import { sustain } from "./sustained.mjs";
import { rendererPid, memory } from "../renderer-memory.ts";

const dir = resolve("test-results/pdf");
const env = process.env;
const rounds = Number(env.PDF_ROUNDS ?? 3);
const builds = [
  ...env.PDF_BASELINE ? [["before", env.PDF_BASELINE]] : [],
  ...env.PDF_REFERENCE ? [["reference", dir + "/reference"]] : [],
  ["current", process.argv[2] ?? dir + "/site"],
];
const widths = (env.PDF_WIDTHS ?? "1280,390").split(",").map(Number);
const inputs = (env.PDF_CASES ?? "brief,atlas,scans").split(",");
if (inputs.includes("paper")) assert(env.PDF_PAPER, "Set PDF_PAPER to the pinned public paper.");
const pickerMs = env.PDF_PICKER_MS === undefined ? undefined : Number(env.PDF_PICKER_MS);
const desktop = pickerMs !== undefined;
if (desktop) assert(!env.PDF_REFERENCE && Number.isInteger(pickerMs) && pickerMs >= 0 && pickerMs <= 10000);
const raster = env.PDF_RASTER === "1";
if (raster) assert(env.PDF_PROFILE && !env.PDF_REFERENCE, "Use PDF_PROFILE=1 without the reference for raster diagnostics.");
const rapid = env.PDF_RAPID === "1";
const pause = Number(env.PDF_PAUSE_MS ?? 0);
assert(Number.isInteger(pause) && pause >= 0 && pause <= 10000);
const fidelity = env.PDF_FIDELITY === "1";
const sustained = env.PDF_SUSTAINED === "1";
if (sustained) {
  assert(!env.PDF_REFERENCE && !env.PDF_PROFILE && !fidelity && !rapid && !env.PDF_PAPER);
  assert(inputs.every(name => ["atlas", "scans"].includes(name)), "Use PDF_CASES=atlas,scans");
}
assert(widths.every(width => width === 390 || width === 1280));
assert(!fidelity || env.PDF_BASELINE, "Set PDF_BASELINE to a built playground for fidelity comparisons.");
assert(Number.isInteger(rounds) && rounds >= 1);
assert(process.platform === "linux", "Requires local Linux Chromium and /proc.");
mkdirSync(dir, { recursive: true });
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const corpus = inputs.filter(name => name !== "paper").map(name => {
  const config = fixtures[name];
  assert(config);
  const bytes = report(config);
  const path = dir + "/" + name + ".pdf";
  writeFileSync(path, bytes);
  return { name, path, pages: config.pages, bytes: bytes.length, hash: sha(bytes) };
});
if (env.PDF_PAPER) {
  // Only accept the published paper used in this experiment. No excerpts or local names in results.
  const bytes = readFileSync(env.PDF_PAPER);
  const hash = sha(bytes);
  assert.equal(hash, paperHash);
  corpus.push({ name: "paper", pages: 15, bytes: bytes.length, hash, path: env.PDF_PAPER });
}

function install({ reference, paper, profile, raster }) {
  const get = selector => document.querySelector(selector);
  const button = label => get('button[aria-label="' + label + '"]');
  const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve(performance.now())));
  let change, intent;
  let phases = {};
  let firstPage = false;
  let images;
  if (raster) {
    const draw = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (...args) {
      if (!firstPage) return draw.apply(this, args);
      const begin = performance.now();
      const result = draw.apply(this, args);
      images.drawMs += performance.now() - begin;
      return result;
    };
  }
  window.addEventListener("click", event => {
    if (event.target.closest("button")?.textContent !== "Read PDF…") return;
    intent = performance.now();
    phases = {};
    firstPage = false;
  }, true);
  function mark(label) { phases[label] ??= performance.now(); }
  function timings() {
    return Object.fromEntries(Object.entries(phases).map(([label, value]) =>
      [label, ["readBytes", "fontCount", "fontBytes"].includes(label) ? value : Math.round(value - change)]));
  }
  if (profile) {
    const read = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = async function () {
      mark("read");
      const data = await read.call(this);
      mark("bytes");
      phases.readBytes = (phases.readBytes ?? 0) + data.byteLength;
      return data;
    };
    window.Worker = class extends Worker {
      postMessage(data, ...args) {
        // Read-ahead can start before the first visible frame is sampled.
        if (data?.action === "GetPage" && data.data.pageIndex !== 0) firstPage = false;
        if (["GetDocRequest", "GetPage", "GetOperatorList", "GetTextContent", "InitializeGraphics", "AppendOperatorList", "ExecuteOperatorList"].includes(data?.action))
          mark(data.action);
        super.postMessage(data, ...args);
      }
      constructor(...args) {
        super(...args);
        const renderer = String(args[0]).includes("pdf.renderer");
        mark(renderer ? "renderer" : "worker");
        this.addEventListener("message", ({ data }) => {
          if (raster && firstPage && data?.probe === "pdf-image") {
            images.count++;
            images.pixels += data.pixels;
            images.decodeMs += data.elapsed;
          }
          if (raster && firstPage && data?.probe === "pdf-mask") {
            images.masks++;
            images.maskMs += data.elapsed;
            if (data.packed) images.packed++;
          }
          if (raster && firstPage && data?.probe === "pdf-scale") images.scaleMs += data.elapsed;
          if (firstPage && !renderer && data?.action === "commonobj" && data.data[1] === "Font") {
            mark("firstFont");
            phases.lastFont = performance.now();
            phases.fontCount++;
            phases.fontBytes += data.data[2]?.buffer?.byteLength ?? 0;
          }
          if (["ready", "GetDoc", "StartRenderPage", "RenderFrame"].includes(data?.action))
            mark(renderer ? "renderer." + data.action : data.action);
        });
      }
    };
  }
  window.addEventListener("change", event => {
    if (event.target.type === "file") {
      if (intent == null) phases = {};
      if (profile) {
        if (raster) images = { count: 0, pixels: 0, masks: 0, packed: 0, maskMs: 0, decodeMs: 0, scaleMs: 0, drawMs: 0 };
        firstPage = true;
        phases.fontCount = phases.fontBytes = 0;
      }
      change = performance.now();
      window.openTime = window.timePdf({ action: "open", number: 1 });
    }
  }, true);
  const tasks = [];
  const observer = new PerformanceObserver(list => tasks.push(...list.getEntries()));
  observer.observe({ type: "longtask" });
  window.timePdf = async ({ action, number }) => {
    const previous = get(".pdf-page canvas");
    let time = performance.now();
    let gap = 0;
    const start = time;
    const sequence = action === "burst" ? [[2, "Next"], [3, "Next"], [4, "Next"], [3, "Previous"]] :
      action === "forward" ? [[3, "Next"]] : undefined;
    if (sequence) {
      for (const [target, direction] of sequence) {
        button(direction + " page").click();
        const now = await frame();
        gap = Math.max(gap, now - time);
        time = now;
        if (get('[aria-label="Page number"]').value !== String(target)) throw Error("Missed rapid turn");
      }
      button(action === "burst" ? "Previous page" : "Next page").click();
    } else if (action === "open" || action === "reopen") time = change;
    else if (action === "jump") {
      const input = get('[aria-label="Page number"]');
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, String(number));
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await Promise.resolve();
      input.blur();
    } else button(action).click();
    let last = time, drawn;
    for (;;) {
      const now = await frame();
      const elapsed = now - time;
      if (elapsed > 15000) throw Error(action + " failed on page " + number);
      gap = Math.max(gap, now - last);
      last = now;
      const dialog = get(".pdf-reader");
      if (profile && dialog) mark("dialog");
      const canvas = get(".pdf-page canvas");
      if (!dialog || !canvas || !canvas.width || get('[aria-label="Page number"]')?.value !== String(number)) continue;
      if (reference ? dialog.dataset.painted !== "true" : canvas === previous) continue;
      if (profile) mark("attached");
      drawn ??= elapsed;
      const layer = get(".pdf-text");
      const marker = paper ? (number === 1 ? "Context" : number === 2 ? "Harness-driven" : number === 4 ? "used the API." : "15") : "Record " + number + " complete";
      if (!layer?.textContent.includes(marker) || (reference && dialog.dataset.ready !== "true")) continue;
      const count = layer.querySelectorAll("span").length;
      // The public paper has no synthetic end markers. Wait for every text run.
      if (paper && count < ({ 1: 93, 2: 167, 4: 118, 15: 113 })[number]) continue;
      const next = await frame();
      gap = Math.max(gap, next - now);
      const pixels = canvas.width * canvas.height;
      if (!count || !pixels || (!reference && pixels > 10000000)) throw Error("Invalid PDF output");
      const longest = Math.max(0, ...tasks.filter(t => t.startTime >= Math.min(start, time)).map(t => t.duration));
      return { ...(intent != null && action === "open" && { picker: Math.round(change - intent), total: Math.round(now - intent) }),
        ...(sequence && { total: Math.round(now - start) }), ...(profile && { phases: timings() }), ...(raster && action === "open" && { images: { ...images } }), drawn: Math.round(drawn), ready: Math.round(elapsed), gap: Math.round(gap), longest, pixels, count };
    }
  };
  window.scrollPdf = async () => {
    const view = get(".pdf-scroll");
    const direction = view.scrollHeight > view.clientHeight ? "scrollTop" : "scrollLeft";
    const end = direction === "scrollTop" ? view.scrollHeight - view.clientHeight : view.scrollWidth - view.clientWidth;
    if (end <= 0) return null;
    let last = await frame(), gap = 0;
    for (let n = 1; n <= 12; n++) {
      view[direction] = end * n / 12;
      const next = await frame();
      gap = Math.max(gap, next - last);
      last = next;
    }
    if (view[direction] < end - 1) throw Error("Incomplete scroll");
    view[direction] = 0;
    return Math.round(gap);
  };
}

async function fingerprint() {
  const canvas = document.querySelector(".pdf-page canvas");
  const { width, height } = canvas;
  let context = canvas.getContext("2d");
  if (!context) {
    // A bitmap renderer cannot also provide a 2D readback context.
    const copy = canvas.cloneNode(false);
    context = copy.getContext("2d");
    context.drawImage(canvas, 0, 0);
  }
  const data = context.getImageData(0, 0, width, height).data;
  const hash = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    b => b.toString(16).padStart(2, "0")).join("");
  const text = document.querySelector(".pdf-text").textContent;
  if (!data.some((b, i) => i % 4 !== 3 && b < 128)) throw Error("Blank page");
  return [width, height, await hash(data), await hash(new TextEncoder().encode(text))];
}

async function session(url, build, input, width, round) {
  const browser = await chromium.launch();
  try {
    const reference = build === "reference";
    const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 860 },
      deviceScaleFactor: width === 390 ? 2 : 1 });
    const errors = [];
    page.on("pageerror", error => errors.push(error.name));
    page.on("request", req => {
      if (/^https?:/.test(req.url()) && !req.url().startsWith(url + "/")) errors.push("external request");
    });
    if (desktop) {
      const { installMock } = await import("../../browser/mock.ts");
      await page.addInitScript(installMock, { root: "", files: {}, open: [], targets: [] });
    }
    if (raster) await instrumentRaster(page);
    await page.goto(url);
    const read = page.getByRole("button", { name: "Read PDF…", exact: true });
    if (desktop) await read.waitFor();
    else if (!reference) await page.locator('.scorro-reader[data-state="ready"] .sc-figure-expand').waitFor();
    await page.evaluate(() => document.fonts.ready);
    const pid = await rendererPid(page);
    const cdp = await page.context().newCDPSession(page);
    const sample = async () => {
      const { rss, peak } = await memory(pid);
      const { usedSize } = await cdp.send("Runtime.getHeapUsage");
      const { nodes } = await cdp.send("Memory.getDOMCounters");
      return { rss: Math.round(rss / 1024), peak: Math.round(peak / 1024), heap: Math.round(usedSize / 1048576), nodes };
    };
    await page.evaluate(install, { reference, paper: input.name === "paper", profile: !!env.PDF_PROFILE, raster });
    const initial = await sample();
    const times = {}, images = {};
    const measure = async (key, action, number) => {
      if (action === "open" || action === "reopen") {
        if (desktop) {
          const chooser = page.waitForEvent("filechooser");
          await read.click();
          const picker = await chooser;
          if (pickerMs) await page.waitForTimeout(pickerMs);
          await picker.setFiles(input.path);
        } else await page.locator("input[type=file]").setInputFiles(input.path);
      }
      times[key] = await page.evaluate(args => args.action === "open" || args.action === "reopen" ?
        window.openTime : window.timePdf(args), { action, number });
      if (fidelity) images[key] = await page.evaluate(fingerprint);
    };
    const close = async () => {
      await page.evaluate(() => document.querySelector('[aria-label="Close PDF"]').click());
      await page.locator(".pdf-reader").waitFor({ state: "detached" });
      for (let n = 0; n < 100 && page.workers().length; n++) await page.waitForTimeout(20);
      assert.equal(page.workers().length, 0, "Worker left running after close");
    };
    await measure("open", "open", 1);
    const workers = page.workers().length;
    assert(workers === 1 || (workers === 2 && page.workers().some(w => w.url().includes("pdf.renderer"))));
    const first = await sample();
    if (sustained) {
      const pressure = env.PDF_PRESSURE === "1";
      const collect = async () => {
        if (pressure) {
          await cdp.send("Memory.simulatePressureNotification", { level: "critical" });
          await page.waitForTimeout(500);
        }
        await cdp.send("HeapProfiler.collectGarbage");
        return sample();
      };
      const cycles = Number(env.PDF_CYCLES ?? 1);
      assert(Number.isInteger(cycles) && cycles >= 1 && cycles <= 10);
      const samples = await sustain({ page, pages: input.pages, sample, measure, times, pause, workers, close, collect, cycles });
      assert.deepEqual(errors, []);
      for (const after of [samples.collected, samples.final]) assert(after.nodes < initial.nodes + 1000, "Retained PDF DOM");
      const { path, ...info } = input;
      return { round, build, pickerMs, ...info, width, workers, pause, cycles, ...(pressure && { pressure }), chromium: browser.version(),
        times, initial, first, ...samples };
    }
    const pauseGap = pause ? await page.evaluate(async duration => {
      const start = performance.now();
      let last = start, gap = 0;
      while (last - start < duration) {
        await new Promise(resolve => requestAnimationFrame(resolve));
        const now = performance.now();
        gap = Math.max(gap, now - last);
        last = now;
      }
      return Math.round(gap);
    }, pause) : null;
    await measure("next", "Next page", 2);
    await measure("back", "Previous page", 1);
    await measure("return", "Next page", 2);
    await measure("zoom", "Zoom in", 2);
    const scrollGap = await page.evaluate(() => window.scrollPdf());
    await measure("fit", "Fit to width", 2);
    if (fidelity && input.name === "transparent") await measure("inverted", "jump", 3);
    await measure("jump", "jump", input.pages);
    const last = await sample();
    await close();
    const reopens = [];
    if (!fidelity) for (let i = 0; i < 2; i++) {
      await measure("reopen" + i, "reopen", 1);
      if (rapid && i === 0) {
        await measure("burst", "burst", 2);
        await measure("forward", "forward", 4);
      }
      // A fresh document on the last reopen exercises a turn with no reading pause.
      if (pause && i === 1) await measure("immediate", "Next page", 2);
      reopens.push(await sample());
      await close();
    }
    await page.waitForTimeout(100);
    const closed = await sample();
    await cdp.send("HeapProfiler.collectGarbage");
    const collected = await sample();
    assert.deepEqual(errors, []);
    assert(collected.nodes < initial.nodes + 1000, "Retained PDF DOM");
    const { path, ...info } = input;
    return { round, build, ...(desktop && { pickerMs }), ...info, width, workers, pause, pauseGap, chromium: browser.version(), times, scrollGap,
      initial, first, last, reopens, closed, collected, ...(fidelity && { images }) };
  } finally { await browser.close(); }
}

const output = dir + (sustained ? "/sustained.jsonl" : fidelity ? "/fidelity.jsonl" : "/results.jsonl");
writeFileSync(output, "");
for (let round = 1; round <= rounds; round++) {
  for (const input of corpus) for (const width of widths) {
    let baseline;
    for (const [build, out] of round % 2 ? builds : [...builds].reverse()) {
      const server = await preview({ configFile: false, build: { outDir: resolve(out) },
        preview: { host: "127.0.0.1", port: 0 } });
      try {
        const result = await session("http://127.0.0.1:" + server.httpServer.address().port, build, input, width, round);
        if (fidelity && build !== "reference") {
          baseline ??= result.images;
          assert.deepEqual(result.images, baseline, "Canvas or selectable text changed");
        }
        appendFileSync(output, JSON.stringify(result) + "\n");
        console.log("PDF", round, input.name, width, build, result.times.open.ready + " ms");
      } finally { await server.close(); }
    }
  }
}
