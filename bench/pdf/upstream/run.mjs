// Run two local, matched "gulp generic" builds without Sidelit's viewer.
import { chromium, firefox } from "@playwright/test";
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
const paths = process.env.PDF_PATHS === "1";
if (paths) {
  files.atlas = report({ ...fixtures.atlas, pages: 1 });
  files.sparse = report({ ...fixtures.brief, pages: 1, points: 0 });
}
if (process.env.PDF_PAPER) {
  files.paper = readFileSync(process.env.PDF_PAPER);
  assert.equal(hash(files.paper), paperHash);
  if (paths) files.figure = files.paper;
}
function build(dir) {
  const api = readFileSync(join(dir, "pdf.mjs"));
  const worker = readFileSync(join(dir, "pdf.worker.mjs"), "utf8");
  if (paths) {
    assert(!profile);
    return { api, worker, renderer: readFileSync(join(dir, "pdf.renderer.mjs")) };
  }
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
const engine = process.env.PDF_BROWSER ?? "chromium";
assert(["chromium", "firefox"].includes(engine));
const browser = await ({ chromium, firefox })[engine].launch();
async function session(name, variant, round) {
  const page = await browser.newPage();
  const images = [];
  page.on("console", msg => {
    if (msg.type() === "debug" && msg.text().startsWith("image:")) {
      images.push(JSON.parse(msg.text().slice(6)));
    }
  });
  const { api, worker, renderer } = builds[variant];
  await page.route("**/*", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/") return route.fulfill({ contentType: "text/html", body: "<!doctype html>" });
    if (path === "/input") return route.fulfill({ body: files[name] });
    if (renderer && path === "/pdf.renderer.mjs") return route.fulfill({ contentType: "text/javascript", body: renderer });
    if (path === "/pdf.mjs" || path === "/pdf.worker.mjs") {
      return route.fulfill({ contentType: "text/javascript", body: path === "/pdf.mjs" ? api : worker });
    }
    return route.abort();
  });
  await page.goto("http://localhost/");
  const result = await page.evaluate(async ({ paths, number }) => {
    const stats = { paths: 0, buffers: 0, bytes: 0 };
    if (paths) {
      const send = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (message, ...rest) {
        if (message.action === "AppendOperatorList") {
          const { fnArray, argsArray } = message.data;
          const buffers = new Set();
          for (let i = 0; i < fnArray.length; i++) {
            if (fnArray[i] !== 91) continue; // OPS.constructPath
            const [, [coords], bounds] = argsArray[i];
            if (!coords) continue;
            stats.paths++;
            buffers.add(coords.buffer);
            buffers.add(bounds.buffer);
          }
          stats.buffers += buffers.size;
          for (const buffer of buffers) stats.bytes += buffer.byteLength;
        }
        return send.call(this, message, ...rest);
      };
    }
    const pdf = await import("/pdf.mjs");
    pdf.GlobalWorkerOptions.workerSrc = "/pdf.worker.mjs";
    if (paths) pdf.GlobalWorkerOptions.rendererSrc = "/pdf.renderer.mjs";
    const worker = new pdf.PDFWorker();
    await worker.promise;
    if (!worker.port || !(worker.port instanceof Worker)) throw Error("Missing PDF worker");
    const data = await (await fetch("/input")).arrayBuffer();
    const start = performance.now();
    const task = pdf.getDocument({ data, worker, useSystemFonts: true });
    const doc = await task.promise;
    const first = await doc.getPage(number);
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
    const output = [canvas.width, canvas.height, pixels, text];
    if (paths) {
      const zoom = first.getViewport({ scale: 2 });
      canvas.width = Math.ceil(zoom.width);
      canvas.height = Math.ceil(zoom.height);
      await first.render({ canvas, viewport: zoom }).promise;
      output.push(canvas.width, canvas.height, await digest(canvas.getContext("2d")
        .getImageData(0, 0, canvas.width, canvas.height).data));
    }
    await task.destroy();
    worker.destroy();
    return { build: pdf.build, ...(paths ? { stats } : { ms }), output };
  }, { paths, number: name === "figure" ? 2 : 1 });
  await page.close();
  if (profile && name === "scan") {
    assert.equal(images.length, 1);
    assert.deepEqual(images[0].slice(0, 4), ["DeviceGray", 8, 2048, 3072]);
  }
  return { round, name, variant, profile, [engine]: browser.version(), sha256: hash(files[name]), ...result, images };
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
      if (paths) {
        assert.equal(a.stats.paths, b.stats.paths);
        if (name === "atlas" || name === "sparse") {
          const count = name === "atlas" ? fixtures.atlas.points + 1 : 1;
          const [base, patched] = a.variant === "stock" ? [a, b] : [b, a];
          assert.equal(base.stats.paths, count);
          assert.equal(base.stats.buffers, 2 * count);
          assert(patched.stats.buffers < base.stats.buffers);
        }
      }
      for (const row of [a, b]) console.log(JSON.stringify(row));
    }
  }
} finally {
  await browser.close();
}
