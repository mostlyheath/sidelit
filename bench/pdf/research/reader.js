// Browser side of the local Scorro PDF consumer benchmark.
import { openPdf, preparePdf, loadPdf, renderPage } from "@sidelit/scorro-pdf";
import { startWorker } from "@sidelit/scorro-pdf/workers";
import "@sidelit/scorro-pdf/page.css";

const host = document.querySelector("main");
const picker = document.querySelector("input");
const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve(performance.now())));
const options = new URLSearchParams(location.search);
let total = 0, reads = 0;
const read = Blob.prototype.arrayBuffer;
Blob.prototype.arrayBuffer = function () {
  total += this.size;
  reads++;
  return read.call(this);
};

function trial(file, chunkSize) {
  const get = async (begin, end) => new Uint8Array(await file.slice(begin, end).arrayBuffer());
  const source = get(0, chunkSize).then(initial => ({
    size: file.size, initial, chunkSize, read: get,
  }));
  return loadPdf({ port: startWorker(), source }, { size: file.size });
}

let intent, prepared;
picker.onclick = () => {
  intent = performance.now();
  if (options.has("prepare")) prepared = preparePdf();
};
picker.oncancel = () => prepared?.dispose();
async function show(file) {
  const start = performance.now();
  if (reads) throw Error("Read before selection");
  const chunk = Number(options.get("chunk"));
  const session = chunk ? trial(file, chunk) : prepared ? prepared.open(file) : openPdf(file);
  const metrics = { picker: start - intent };
  let current;
  try {
    const pdf = await session.document;
    metrics.document = performance.now() - start;
    metrics.count = pdf.numPages;
    for (const [name, number] of [["open", 1], ["jump", pdf.numPages - 1], ["plate", pdf.numPages]]) {
      const from = name === "open" ? start : performance.now();
      current?.dispose();
      current = await renderPage(pdf, number, host.clientWidth);
      host.replaceChildren(current.element);
      const time = await frame();
      metrics[name] = time - from;
      if (name === "open") metrics.total = time - intent;
      metrics[name + "Bytes"] = total;
      metrics[name + "Reads"] = reads;
      const text = host.querySelector(".pdf-text")?.textContent;
      if (!text?.includes("Observation " + number + " complete")) throw Error("Wrong selection layer");
      const canvas = host.querySelector("canvas");
      if (!canvas?.width || !canvas.height) throw Error("Missing raster");
      if (options.has("fidelity")) {
        const bytes = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
        const hash = async data => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", data)));
        metrics[name + "Check"] = [canvas.width, canvas.height, await hash(bytes), await hash(new TextEncoder().encode(text))];
      }
    }
    return metrics;
  } finally {
    current?.dispose();
    session.dispose();
  }
}
picker.onchange = () => { window.result = show(picker.files[0]); };
