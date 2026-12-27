import {
  AnnotationMode, getDocument, GlobalWorkerOptions, PDFWorker, PasswordException, TextLayer, VerbosityLevel,
  type PDFDocumentLoadingTask, type PDFDocumentProxy, type PDFPageProxy,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import { RangeTransport, rangeChunk, type PdfRangeSource } from "./ranges.js";
export { adaptiveRanges } from "./adaptive.js";
export { rangeChunk, type PdfRangeSource } from "./ranges.js";
import { rendererLimit, rendererUrl, startWorker, prepareRenderer, pdfLimit } from "./workers.js";
import { PdfCanvasFactory, prepareZoom, releaseCanvas, renderedCanvas } from "./canvas.js";
export { releaseCanvas } from "./canvas.js";
export { PasswordException };
export type { PDFDocumentProxy, PDFPageProxy };

GlobalWorkerOptions.rendererSrc = rendererUrl();

const maxPixels = 10_000_000;
type Frame = { source: PDFPageProxy; canvas: HTMLCanvasElement; layer: HTMLDivElement; fitWidth?: number };

// Two recent frames and one optional forward frame, each at most 10 MB RGBA.
export const cachePixels = 2_500_000;
export class Frames {
  continuous = false;
  private entries = new Map<string, Frame>();
  private source?: PDFPageProxy;
  interrupted = false;
  // Only one decoded page at a time, including speculative draws.
  prepare(page: PDFPageProxy) {
    if (this.source !== page) this.source?.cleanup();
    this.source = page;
  }
  get reversing() { return this.interrupted && !!this.ahead; }
  resumeOnReturn(key: string, drawing: ReturnType<typeof paint>) {
    if (!this.interrupted || this.source !== drawing.source) return false;
    void this.hold(key, drawing);
    return true;
  }
  private ahead?: { key: string; drawing: ReturnType<typeof paint> };
  page(number: number) {
    if (this.ahead?.drawing.source.pageNumber === number) return this.ahead.drawing.source;
    for (const frame of this.entries.values()) if (frame.source.pageNumber === number) return frame.source;
  }
  private discardAhead() {
    if (!this.ahead) return;
    const { drawing } = this.ahead;
    this.ahead = undefined;
    drawing.cancel();
    releaseCanvas(drawing.canvas);
  }
  async startAhead(source: PDFPageProxy, size: ReturnType<typeof geometry>) {
    if (this.entries.has(size.key) || this.ahead) return;
    this.prepare(source);
    await this.hold(size.key, paint(source, size));
  }
  private async hold(key: string, drawing: ReturnType<typeof paint>) {
    this.ahead = { key, drawing };
    try {
      await drawing.raster;
      if (await drawing.selection && drawing.layer.childElementCount <= 1500) return;
    } catch { /* Only foreground failures should be visible. */ }
    if (this.ahead?.drawing === drawing) this.discardAhead();
  }
  take(key: string, source: PDFPageProxy, width: number) {
    // Transfer ownership even if paint is still in progress. Only the new
    // owner may cancel the drawing or attach its canvas and text.
    const prepared = this.ahead?.key === key ? this.ahead.drawing : undefined;
    if (prepared) this.ahead = undefined;
    else this.discardAhead();
    const frame = this.entries.get(key);
    this.entries.delete(key);
    // Keep the way back to fit width through a sequence of zoom steps.
    if (this.entries.size > 1) this.evict(source, width);
    return { frame, prepared };
  }
  keep(key: string, frame: Frame) {
    if (frame.canvas.width * frame.canvas.height <= cachePixels && frame.layer.childElementCount <= 1500)
      this.entries.set(key, frame);
  }
  release(canvas: HTMLCanvasElement | null) {
    if (!canvas) return;
    for (const frame of this.entries.values()) if (frame.canvas === canvas) return;
    releaseCanvas(canvas);
  }
  private evict(source?: PDFPageProxy, width?: number) {
    const entries = this.entries.entries();
    let [key, frame] = entries.next().value!;
    if (source && frame.source === source && frame.fitWidth === width)
      [key, frame] = entries.next().value!;
    this.entries.delete(key);
    // A visible intermediate zoom stays painted until draw replaces it.
    if (!source || !frame.canvas.isConnected) releaseCanvas(frame.canvas);
  }
  clear() {
    this.discardAhead();
    this.source?.cleanup();
    this.source = undefined;
    while (this.entries.size) this.evict();
  }
}

export function geometry(source: PDFPageProxy, width: number, zoom: number, pixels = maxPixels) {
  if (!(width > 0 && zoom > 0 && pixels >= 1 && pixels <= maxPixels))
    throw new RangeError("Invalid page dimensions or pixel budget");
  const base = source.getViewport({ scale: 1 });
  const viewport = source.getViewport({ scale: width * zoom / base.width });
  const { width: w, height: h } = viewport;
  if (!(w >= 1 && h >= 1 && w <= 32768 && h <= 32768)) throw new Error("Invalid PDF page size");
  const ratio = Math.min(window.devicePixelRatio || 1, 2, 8192 / Math.max(w, h), Math.sqrt(pixels / (w * h)));
  const key = [source.pageNumber, w, h, ratio].join("/");
  return { viewport, w, h, key, zoom, pixelWidth: Math.max(1, Math.floor(w * ratio)),
    pixelHeight: Math.max(1, Math.floor(h * ratio)) };
}

export function paint(source: PDFPageProxy, { viewport, w, h, zoom, pixelWidth, pixelHeight }: ReturnType<typeof geometry>) {
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.width = pixelWidth;
  canvas.height = pixelHeight;
  const task = source.render({
    canvas, viewport, annotationMode: AnnotationMode.DISABLE,
    transform: [canvas.width / w, 0, 0, canvas.height / h, 0, 0],
  });
  if (zoom > 1) prepareZoom(canvas, task);
  const layer = document.createElement("div");
  layer.className = "pdf-text";
  // PDF.js emits positioned text nodes only. A scan or broken text map
  // must not prevent reading the page image.
  let text: TextLayer | undefined;
  let selection: Promise<boolean> | undefined;
  try {
    text = new TextLayer({ container: layer, viewport, textContentSource: source.streamTextContent() });
    layer.style.setProperty("--total-scale-factor", String(viewport.scale * viewport.userUnit));
    const rotated = viewport.rotation % 180 !== 0;
    layer.style.width = (rotated ? h : w) + "px";
    layer.style.height = (rotated ? w : h) + "px";
    selection = text.render().then(() => true, () => false);
  } catch { /* The raster is still useful without selectable text. */ }
  return { source, get canvas() { return renderedCanvas(canvas); }, layer, raster: task.promise, selection,
    cancel() { task.cancel(); text?.cancel(); } };
}

export type PdfInput = {
  port: Worker;
  renderer?: ReturnType<typeof prepareRenderer>;
  bytes?: Promise<ArrayBuffer>;
  source?: Promise<PdfRangeSource | ArrayBuffer>;
  cancelRead?: () => void;
  ranges?: PdfRangeSource;
};

export class PdfSizeError extends Error {}
export class PdfReadError extends Error {}

interface LoadOptions {
  size?: number;
  onRanges?: (source: PdfRangeSource) => void;
  onBytes?: (data: ArrayBuffer, useRenderer: boolean) => void;
  onFailure?: () => void;
}

/** Claim a dedicated parser and optional prepared renderer. Dispose on close, even during loading. */
export function loadPdf({ port, bytes, source, cancelRead, ranges: supplied, renderer }: PdfInput, options: LoadOptions = {}) {
  let loading: PDFDocumentLoadingTask | undefined;
  let worker: PDFWorker | undefined;
  let transport: RangeTransport | undefined;
  let disposed = false;
  let rejectOpen: (reason: Error) => void;
  const stopped = new Promise<never>((_, reject) => { rejectOpen = reject; });
  function dispose() {
    if (disposed) return;
    disposed = true;
    transport?.abort();
    cancelRead?.();
    port.onerror = null;
    rejectOpen(new DOMException("Closed PDF", "AbortError"));
    const release = () => { worker?.destroy(); port.terminate(); renderer?.dispose(); };
    if (loading) void loading.destroy().then(release, release);
    else release();
  }
  function fail() {
    if (disposed) return;
    rejectOpen(new PdfReadError("PDF transfer or worker failed"));
    dispose();
    options.onFailure?.();
  }
  port.onerror = fail;
  async function open() {
    if (options.size !== undefined && options.size > rendererLimit) renderer?.dispose();
    worker = PDFWorker.create({ port, verbosity: VerbosityLevel.ERRORS });
    let data: ArrayBuffer | undefined;
    let useRenderer = false;
    if ((source && bytes) || (supplied && (source || bytes))) throw new PdfReadError("Ambiguous PDF input");
    let input: PdfRangeSource | ArrayBuffer | undefined;
    try { input = supplied ?? await (source ?? bytes); }
    catch { throw new PdfReadError("Unable to read the PDF"); }
    if (disposed) throw new DOMException("Closed PDF", "AbortError");
    const ranges = input instanceof ArrayBuffer ? undefined : input;
    const block = ranges?.chunkSize ?? rangeChunk;
    if (ranges) {
      if (!Number.isSafeInteger(ranges.size) || ranges.size > pdfLimit ||
          (block !== rangeChunk && block !== 1024 * 1024) ||
          ranges.size <= block || (options.size !== undefined && options.size !== ranges.size) ||
          ranges.initial.length !== block ||
          !String.fromCharCode(...ranges.initial.subarray(0, 1024)).includes("%PDF-"))
        throw new PdfReadError("Invalid PDF range source");
      transport = new RangeTransport(ranges, fail);
      options.onRanges?.(ranges);
    } else {
      data = input instanceof ArrayBuffer ? input : undefined;
      if (!data || data.byteLength > pdfLimit || (options.size ?? 0) > pdfLimit)
        throw new PdfSizeError("Choose a PDF of 64 MiB or less.");
      useRenderer = Math.max(options.size ?? 0, data.byteLength) <= rendererLimit;
      options.onBytes?.(data, useRenderer);
    }
    if (!useRenderer) renderer?.dispose();
    // PDF.js claims its renderer synchronously. Restore its global ports
    // before yielding so another document cannot take this worker.
    const prepared = useRenderer && renderer?.connect();
    const ports = GlobalWorkerOptions.rendererPorts;
    try {
      if (prepared) GlobalWorkerOptions.rendererPorts = [prepared];
      loading = getDocument({
        worker, ...(transport ? { range: transport, rangeChunkSize: block,
          disableAutoFetch: !ranges?.autoFetch, disableStream: true } : { data }), CanvasFactory: PdfCanvasFactory, verbosity: VerbosityLevel.ERRORS, enableXfa: false, useWorkerFetch: false,
        useWasm: false, disableWorkerRendering: !useRenderer, maxImageSize: 24_000_000,
        canvasMaxAreaInBytes: maxPixels * 4,
      });
    } finally {
      if (prepared) GlobalWorkerOptions.rendererPorts = ports;
    }
    const doc = await loading.promise;
    if (ranges && (ranges.finishAfter || ranges.autoFetch)) {
      void Promise.resolve(ranges.finishAfter).then(async () => {
        if (disposed) return;
        // An incremental worker already fetches missing chunks. Calling getData
        // would queue all gaps at once and copy the entire PDF back to the UI.
        const complete = await (ranges.autoFetch ? doc.getDownloadInfo() : doc.getData());
        if (complete.length !== ranges.size) throw new PdfReadError("Incomplete PDF");
        if (!disposed) ranges.onComplete?.();
      }).catch(fail);
    }
    return doc;
  }
  const document = Promise.race([open(), stopped]).catch(error => { dispose(); throw error; });
  return { document, dispose };
}

/** Open an authorized local Blob or transfer ownership of a non-shared ArrayBuffer. */
export function openPdf(input: Blob | ArrayBuffer) {
  return openFile(input);
}

function openFile(input: Blob | ArrayBuffer, parser?: Worker) {
  const size = input instanceof ArrayBuffer ? input.byteLength : input.size;
  if (size > pdfLimit) throw new PdfSizeError("Choose a PDF of 64 MiB or less.");
  const bytes = input instanceof ArrayBuffer ? Promise.resolve(input) : input.arrayBuffer();
  const port = parser ?? startWorker();
  return loadPdf({ port, bytes, renderer: size <= rendererLimit ? prepareRenderer() : undefined }, { size });
}

/** Start one dedicated parser while a picker is open. No file is read until
 * open(). Dispose on cancellation. After expiry or use, open() starts fresh. */
export function preparePdf() {
  let parser: Worker | undefined;
  let timer: number | undefined;
  function take() {
    const worker = parser;
    if (worker) {
      parser = undefined;
      worker.onerror = null;
      clearTimeout(timer);
      window.removeEventListener("pagehide", dispose);
    }
    return worker;
  }
  function dispose() { take()?.terminate(); }
  try {
    parser = startWorker();
    parser.onerror = dispose;
    timer = window.setTimeout(dispose, 30_000);
    window.addEventListener("pagehide", dispose);
  } catch { dispose(); }
  return {
    dispose,
    open(input: Blob | ArrayBuffer) {
      const worker = take();
      try { return openFile(input, worker); }
      catch (error) { worker?.terminate(); throw error; }
    },
  };
}

// Finished canvases and text layers don't need the decoded page. Keep one
// for same-page zoom, even if the host keeps several frames on screen.
const recent = new WeakMap<PDFDocumentProxy, { page: PDFPageProxy }>();

/** Paint one page at the requested CSS width. Release the returned frame on replacement. */
export async function renderPage(pdf: PDFDocumentProxy, pageNumber: number, width: number, zoom = 1) {
  const page = await pdf.getPage(pageNumber);
  const size = geometry(page, width, zoom);
  const previous = recent.get(pdf);
  if (previous && previous.page !== page) previous.page.cleanup();
  const drawing = paint(page, size);
  const owner = { page };
  recent.set(pdf, owner);
  const element = document.createElement("div");
  element.style.cssText = `position:relative;overflow:hidden;width:${size.w}px;height:${size.h}px`;
  let released = false;
  function dispose() {
    if (released) return;
    released = true;
    element.remove();
    drawing.cancel();
    releaseCanvas(drawing.canvas);
    // An older zoom or stale asynchronous result must not evict a newer one.
    if (recent.get(pdf) === owner) {
      recent.delete(pdf);
      page.cleanup();
    }
  }
  try {
    await drawing.raster;
    drawing.canvas.style.cssText = "display:block;width:100%;height:100%";
    element.append(drawing.canvas);
    if (await drawing.selection) element.append(drawing.layer);
    return { element, dispose };
  } catch (error) { dispose(); throw error; }
}
