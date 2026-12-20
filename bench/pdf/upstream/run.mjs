// Run two local, matched "gulp generic" builds without Sidelit's viewer.
import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fixtures, paperHash, report } from "../fixtures.mjs";

const [stock, candidate, root] = process.argv.slice(2);
const rounds = Number(process.env.ROUNDS ?? 8);
assert(stock && candidate && root && Number.isSafeInteger(rounds) && rounds > 0);
const profile = process.env.PROFILE === "1";
const hash = data => createHash("sha256").update(data).digest("hex");
const files = {
  scan: report({ ...fixtures.scans, pages: 1 }),
  gray: readFileSync(join(root, "test/pdfs/issue7891_bc0.pdf")),
  masked: readFileSync(join(root, "test/pdfs/bug1868759.pdf")),
  rgb: readFileSync(join(root, "test/pdfs/issue11931.pdf")),
};
if (process.env.PDF_PAPER) {
  files.paper = readFileSync(process.env.PDF_PAPER);
  assert.equal(hash(files.paper), paperHash);
}
function build(dir) {
  const api = readFileSync(join(dir, "pdf.mjs"));
  const worker = readFileSync(join(dir, "pdf.worker.mjs"), "utf8");
  const method = "async createImageData(";
  assert.equal(worker.split(method).length, 2);
  const replacement = `async createImageData(...args) {
    const start = performance.now();
    const result = await this.timedImage(...args);
    console.debug("image:" + JSON.stringify([this.colorSpace.name, this.bpc,
      this.width, this.height, performance.now() - start]));
    return result;
  }
  async timedImage(`;
  return { api, worker: profile ? worker.replace(method, replacement) : worker };
}
const builds = { stock: build(stock), candidate: build(candidate) };
const names = process.env.CASES?.split(",") ?? Object.keys(files);
assert(names.every(name => Object.hasOwn(files, name)));
const browser = await chromium.launch();
async function session(name, variant, round) {
  const page = await browser.newPage();
  const images = [];
  page.on("console", msg => {
    if (msg.type() === "debug" && msg.text().startsWith("image:")) {
      images.push(JSON.parse(msg.text().slice(6)));
    }
  });
  const { api, worker } = builds[variant];
  await page.route("**/*", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/") return route.fulfill({ contentType: "text/html", body: "<!doctype html>" });
    if (path === "/input") return route.fulfill({ body: files[name] });
    if (path === "/pdf.mjs" || path === "/pdf.worker.mjs") {
      return route.fulfill({ contentType: "text/javascript", body: path === "/pdf.mjs" ? api : worker });
    }
    return route.abort();
  });
  await page.goto("http://localhost/");
  const result = await page.evaluate(async () => {
    const pdf = await import("/pdf.mjs");
    pdf.GlobalWorkerOptions.workerSrc = "/pdf.worker.mjs";
    const worker = new pdf.PDFWorker();
    await worker.promise;
    if (!worker.port || !(worker.port instanceof Worker)) throw Error("Missing PDF worker");
    const data = await (await fetch("/input")).arrayBuffer();
    const start = performance.now();
    const task = pdf.getDocument({ data, worker, useSystemFonts: true });
    const doc = await task.promise;
    const first = await doc.getPage(1);
    const viewport = first.getViewport({ scale: 1.5 });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await first.render({ canvas, viewport }).promise;
    const ms = performance.now() - start;
    const digest = async bytes => new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).toHex();
    const rgba = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
    if (!rgba.some((v, i) => i % 4 !== 3 && v < 200)) throw Error("Blank page");
    const pixels = await digest(rgba);
    const text = await digest(new TextEncoder().encode(JSON.stringify((await first.getTextContent()).items)));
    await task.destroy();
    worker.destroy();
    return { build: pdf.build, ms, output: [canvas.width, canvas.height, pixels, text] };
  });
  await page.close();
  if (profile && name === "scan") {
    assert.equal(images.length, 1);
    assert.deepEqual(images[0].slice(0, 4), ["DeviceGray", 8, 2048, 3072]);
  }
  return { round, name, variant, profile, chromium: browser.version(), sha256: hash(files[name]), ...result, images };
}
try {
  for (let round = 1; round <= rounds; round++) {
    for (const name of names) {
      const variants = Object.keys(builds);
      if (round % 2 === 0) variants.reverse();
      const a = await session(name, variants[0], round);
      const b = await session(name, variants[1], round);
      assert.equal(a.build, b.build);
      assert.deepEqual(a.output, b.output, name);
      for (const row of [a, b]) console.log(JSON.stringify(row));
    }
  }
} finally {
  await browser.close();
}
