import { parseDocument } from "@sidelit/scorro";
import { createRenderer } from "@sidelit/scorro/render";
import { createReader } from "@sidelit/scorro/reader";
import "@sidelit/scorro/page.css";
import { paint, geometry, releaseCanvas } from "@sidelit/scorro-pdf";
import { startWorker } from "@sidelit/scorro-pdf/workers";
import { getDocument, PDFWorker, PDFDataRangeTransport } from "pdfjs-dist/legacy/build/pdf.mjs";

const host = document.querySelector("main");
const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
const now = () => performance.now();
const decode = bytes => new TextDecoder("utf-8", { fatal: true }).decode(bytes);

window.measure = async ({ name, size, chunk, endpoint, initial, tail }) => {
  const start = now();
  const stats = { name, size, chunk, requests: 0, bytes: 0 };
  const controller = new AbortController();
  let revision;
  async function read(begin, end) {
    const headers = { Range: `bytes=${begin}-${end - 1}` };
    if (revision) headers["If-Match"] = revision;
    stats.requests++;
    const response = await fetch(endpoint ?? "/fixture/" + name, { headers, signal: controller.signal });
    const tag = response.headers.get("ETag");
    if (!tag || (revision && tag !== revision) || response.status !== 206 ||
        response.headers.get("Content-Range") !== `bytes ${begin}-${end - 1}/${size}`) throw Error("Changed range");
    revision = tag;
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length !== end - begin) throw Error("Short read");
    stats.bytes += bytes.length;
    return bytes;
  }
  async function visible() {
    await frame();
    await frame();
    stats.firstMs = Math.round(now() - start);
    stats.firstBytes = stats.bytes;
    stats.firstRequests = stats.requests;
  }
  const first = read(0, initial || chunk || size);
  if (name.endsWith(".pdf")) {
    const port = startWorker();
    const worker = PDFWorker.create({ port });
    let task;
    try {
      const data = await first;
      const failed = Promise.withResolvers();
      // Overlap the end-of-file index request with PDF.js startup. A
      // transferred buffer is detached, so consume the prefetch only once.
      const last = chunk ? Math.floor((size - 1) / chunk) * chunk : 0;
      let index;
      if (tail && last >= data.length) {
        index = read(last, size);
        index.catch(failed.reject);
      }
      class Transport extends PDFDataRangeTransport {
        requestDataRange(begin, end) {
          let response;
          if (index && begin === last && end === size) {
            response = index;
            index = undefined;
            stats.tailHit = true;
          } else response = read(begin, end);
          response.then(bytes => this.onDataRange(begin, bytes)).catch(failed.reject);
        }
      }
      task = getDocument({ worker, disableWorkerRendering: true, useWorkerFetch: false, useWasm: false,
        ...(chunk ? { range: new Transport(size, data, true), rangeChunkSize: chunk,
          disableAutoFetch: true, disableStream: true } : { data }) });
      const doc = await Promise.race([task.promise, failed.promise]);
      stats.pixels = [];
      for (const n of [1, doc.numPages]) {
        const page = await Promise.race([doc.getPage(n), failed.promise]);
        const drawing = paint(page, geometry(page, 760, 1));
        await Promise.race([Promise.all([drawing.raster, drawing.selection]), failed.promise]);
        if (!drawing.layer.textContent.includes("Station log " + n)) throw Error("Wrong page");
        const canvas = drawing.canvas;
        host.replaceChildren(canvas);
        if (n === 1) await visible();
        else stats.lastMs = Math.round(now() - start);
        const pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
        stats.pixels.push(Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", pixels.data))).join("."));
        releaseCanvas(canvas);
        page.cleanup();
      }
    } finally {
      controller.abort();
      await task?.destroy();
      worker.destroy();
      port.terminate();
      host.replaceChildren();
    }
  } else {
    const preview = document.createElement("article");
    preview.inert = true;
    preview.className = "scorro-page";
    const reader = createReader(host);
    try {
      let bytes = await first;
      async function show(text, id) {
        const opened = reader.open({ text, id: name, revision: id });
        let complete = false;
        const ready = opened.then(() => { complete = true; });
        while (!host.querySelector(".sc-embed p") && !complete) await Promise.race([frame(), ready]);
        if (!host.querySelector(".sc-embed p")) throw Error("No paragraph");
        preview.remove();
        if (!stats.firstMs) await visible();
        await ready;
        return host.querySelector(".sc-embed p").innerHTML;
      }
      if (chunk) {
        const rest = read(chunk, size);
        // Deliberately test the tempting but unsafe strategy of parsing a prefix alone.
        const prefix = new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: true });
        if (chunk === 16384) {
          stats.preview = await show(prefix.slice(0, prefix.lastIndexOf("\n\n")), "preview");
        } else {
          // Restrict the experiment to a complete title and a single plain paragraph.
          const match = /^(?:---\ntitle: [a-zA-Z ]+\n---\n\n)?(#[ a-zA-Z]+\n\n[A-Za-z][A-Za-z .,]+)\n\n/.exec(prefix);
          if (match) {
            const renderer = createRenderer(parseDocument({ text: match[1], id: name, revision: "preview" }));
            preview.append(renderer.renderBlock(0), renderer.renderBlock(1));
            host.prepend(preview);
            await visible();
            stats.preview = preview.querySelector("p").innerHTML;
          } else stats.withheld = true;
        }
        const full = new Uint8Array(size);
        full.set(bytes);
        full.set(await rest, chunk);
        bytes = full;
      }
      stats.final = await show(decode(bytes), revision);
      stats.completeMs = Math.round(now() - start);
      const before = now();
      if (reader.find("Hawthorn observatory archive").matches.length !== 1) throw Error("Missing end marker");
      stats.findMs = +(now() - before).toFixed(2);
    } finally {
      controller.abort();
      reader.dispose();
    }
  }
  return stats;
};

// Stress real parser cancellation independently of the transport model.
window.switchReports = async count => {
  const sources = await Promise.all(["late.md", "plain.md"].map(async name => {
    const response = await fetch("/fixture/" + name, { headers: { Range: "bytes=0-262143" } });
    if (response.status !== 206) throw Error("Missing fixture");
    // This workload is a generated stand-alone document, never an offered preview.
    const text = await response.text();
    return text.slice(0, text.lastIndexOf("\n\n"));
  }));
  const reader = createReader(host);
  const pending = [];
  let canceled = 0;
  try {
    for (let i = 0; i < count; i++) {
      const marker = "Switch number " + i + ".";
      pending.push(reader.open({ id: String(i % 2), revision: String(i), text: marker + "\n\n" + sources[i % 2] })
        .catch(error => {
          if (error.name !== "AbortError" || i === count - 1) throw error;
          canceled++;
        }));
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    await Promise.all(pending);
    await frame();
    if (host.querySelector("p")?.textContent !== "Switch number " + (count - 1) + "." ||
        reader.document?.input.revision !== String(count - 1) ||
        reader.find("Switch number").matches.length !== 1) throw Error("Stale document after switching");
    return { count, canceled };
  } finally { reader.dispose(); }
};

// The real-host driver opens a single temporary pane. Only the generated
// fixture assigned by the driver is accessible during each measurement.
const key = new URLSearchParams(location.search).get("live");
if (key && /^[0-9a-f]{48}$/.test(key)) {
  const base = "/live/" + key;
  const submit = data => fetch(base + "/result", { method: "POST", body: JSON.stringify(data) });
  async function run() {
    for (;;) {
      const response = await fetch(base + "/next");
      if (response.status === 204) return;
      if (!response.ok) throw Error();
      const job = await response.json();
      document.title = "Scorro · " + job.name + (job.chunk ? " · Ranges" : " · Snapshot");
      const result = await window.measure({ ...job, endpoint: base + "/" + job.index });
      if (!(await submit(result)).ok) throw Error();
    }
  }
  run().catch(() => {
    document.title = "Scorro · Test failed";
    void submit({ failed: true }).catch(() => {});
  });
}
