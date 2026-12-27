import { adaptiveRanges, loadPdf, rangeChunk, renderPage as control } from "scan-control";
import { renderPage as limited } from "@sidelit/scorro-pdf";
import { startWorker, pdfLimit } from "@sidelit/scorro-pdf/workers";
import "@sidelit/scorro-pdf/page.css";

const host = document.querySelector("main");
const picker = document.querySelector("input");
const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve(performance.now())));
const options = new URLSearchParams(location.search);
const mode = options.get("mode");
const renderPage = mode === "limited" ? limited : control;
const retained = options.has("single") ? 1 : 2;
let total = 0, reads = 0;
async function read(blob) {
  reads++;
  total += blob.size;
  return blob.arrayBuffer();
}

async function input(file) {
  if (file.size > pdfLimit) throw Error("Oversized fixture");
  if (mode === "whole" || mode === "release" || mode === "limited") return read(file);
  const chunkSize = mode === "aligned" ? 1024 * 1024 : rangeChunk;
  const source = {
    size: file.size, chunkSize, initial: new Uint8Array(await read(file.slice(0, chunkSize))),
    async read(begin, end, signal) {
      signal.throwIfAborted();
      const part = new Uint8Array(await read(file.slice(begin, end)));
      signal.throwIfAborted();
      return part;
    },
  };
  return mode === "adaptive" ? adaptiveRanges(source) : source;
}

let intent, port;
picker.onclick = () => {
  intent = performance.now();
  port = startWorker();
};
picker.oncancel = () => port.terminate();
async function inspect(element) {
  const canvas = element.querySelector("canvas");
  const { width, height } = canvas;
  const bytes = canvas.getContext("2d").getImageData(0, 0, width, height).data;
  // Exclude the heading, chart and footer. The image must draw too.
  let dark = 0;
  for (let y = Math.floor(height * .3); y < height * .7; y++) {
    for (let x = Math.floor(width * .3); x < width * .7; x++)
      if (bytes[4 * (width * y + x)] < 100) dark++;
  }
  if (dark < 100) throw Error("Missing scan");
  const hash = async data => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", data)));
  const text = element.querySelector(".pdf-text").textContent;
  return [width, height, await hash(bytes), await hash(new TextEncoder().encode(text))];
}
async function show(file) {
  const start = performance.now();
  if (reads) throw Error("Read before selection");
  let failed = false;
  const session = loadPdf({ port, source: input(file) }, { size: file.size, onFailure() { failed = true; } });
  const steps = [], checks = [], kept = [];
  try {
    const pdf = await session.document;
    const documentMs = performance.now() - start;
    const n = pdf.numPages, mid = Math.ceil(n / 2);
    const route = options.has("zoom") ? [1, 1, 1, n, n, n] : [1, 2, n - 1, n, mid, mid + 1, 3, 1];
    for (const [i, number] of route.entries()) {
      const zoom = options.has("zoom") ? [1, 1.25, 1.5][i % 3] : 1;
      const from = i === 0 ? start : performance.now();
      if (mode === "release" && i > 0 && number !== route[i - 1]) (await pdf.getPage(route[i - 1])).cleanup();
      const current = await renderPage(pdf, number, host.clientWidth, zoom);
      kept.push(current);
      if (kept.length > retained) kept.shift().dispose();
      host.prepend(current.element);
      const time = await frame();
      const text = current.element.querySelector(".pdf-text")?.textContent;
      if (!text?.includes("Record " + number + " complete")) throw Error("Wrong selection layer");
      const canvas = current.element.querySelector("canvas");
      if (!canvas?.width || !canvas.height || failed) throw Error("Failed render");
      steps.push({ number, ms: time - from, total, reads, ...await window.resident() });
      if (options.has("fidelity")) {
        if (kept.length > 1 && JSON.stringify(await inspect(kept[0].element)) !== JSON.stringify(checks.at(-1)))
          throw Error("Previous frame changed");
        checks.push(await inspect(current.element));
      }
    }
    return { count: n, pickerMs: start - intent, documentMs, steps, checks };
  } finally {
    for (const current of kept) current.dispose();
    session.dispose();
  }
}
picker.onchange = () => { window.result = show(picker.files[0]); };
