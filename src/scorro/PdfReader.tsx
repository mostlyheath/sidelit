import { useLayoutEffect, useRef, useState } from "react";
import {
  AnnotationMode, getDocument, GlobalWorkerOptions, PDFWorker, PasswordException, TextLayer, VerbosityLevel,
  type PDFDocumentLoadingTask, type PDFDocumentProxy, type PDFPageProxy,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import { ReadingTools } from "../ReadingTools";
import { Icon } from "./Icon";
import { PdfCanvasFactory, prepareZoom, releaseCanvas, renderedCanvas } from "./pdf-canvas";
import rendererUrl from "pdfjs-dist/legacy/build/pdf.renderer.min.mjs?url";
import "./pdf-reader.css";

GlobalWorkerOptions.rendererSrc = rendererUrl;

export function prepareRenderer() {
  if (typeof OffscreenCanvas === "undefined" || !document.fonts) return;
  try {
    let port: Worker | undefined = new Worker(rendererUrl, { type: "module" });
    // Failed preparation leaves PDF.js free to use its normal fallback.
    function dispose() {
      port?.terminate();
      port = undefined;
    }
    port.onerror = dispose;
    return {
      dispose,
      connect() {
        if (port) port.onerror = null;
        return port;
      },
    };
  } catch { return undefined; }
}

const zoomLevels = [.5, .75, 1, 1.25, 1.5, 2, 2.5, 3, 4];
const fit = zoomLevels.indexOf(1);
const maxPixels = 10_000_000;
// Copying large images to a second worker costs more memory and time on scans.
const rendererLimit = 8 * 1024 * 1024;

type Frame = { source: PDFPageProxy; canvas: HTMLCanvasElement; layer: HTMLDivElement; fitWidth?: number };

// Two recent frames and one optional forward frame, each at most 10 MB RGBA.
const cachePixels = 2_500_000;
class Frames {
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

function geometry(source: PDFPageProxy, width: number, zoom: number) {
  const base = source.getViewport({ scale: 1 });
  const viewport = source.getViewport({ scale: width * zoom / base.width });
  const { width: w, height: h } = viewport;
  if (!(w >= 1 && h >= 1 && w <= 32768 && h <= 32768)) throw new Error("Invalid PDF page size");
  const ratio = Math.min(window.devicePixelRatio || 1, 2, 8192 / Math.max(w, h), Math.sqrt(maxPixels / (w * h)));
  const key = [source.pageNumber, w, h, ratio].join("/");
  return { viewport, w, h, key, zoom, pixelWidth: Math.max(1, Math.floor(w * ratio)),
    pixelHeight: Math.max(1, Math.floor(h * ratio)) };
}

function paint(source: PDFPageProxy, { viewport, w, h, zoom, pixelWidth, pixelHeight }: ReturnType<typeof geometry>) {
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

function Page({ doc, number, zoom, frames }: { doc: PDFDocumentProxy; number: number; zoom: number; frames: Frames }) {
  const pane = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [page, setPage] = useState<PDFPageProxy>();
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");

  useLayoutEffect(() => {
    let active = true;
    const host = paper.current!;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    setWidth(host.clientWidth);
    observer.observe(pane.current!);
    const known = frames.page(number);
    let delay: number | undefined;
    const load = () => doc.getPage(number).then(value => {
      if (!active) return;
      setPage(value);
    }, () => { if (active) setStatus("failed"); });
    // While a prepared turn is unfinished, briefly defer uncached destinations
    // so a reversal can reuse it. Ordinary forward turns have no delay.
    if (known) setPage(known);
    else if (frames.reversing) delay = window.setTimeout(load, 32);
    else void load();
    return () => {
      active = false;
      clearTimeout(delay);
      observer.disconnect();
      const canvas = host.querySelector("canvas");
      frames.interrupted = !canvas;
      frames.release(canvas);
    };
  }, [doc, number, frames]);

  useLayoutEffect(() => {
    if (!page || !width) return;
    const view = pane.current!;
    const host = paper.current!;
    let current: ReturnType<typeof paint> | undefined;
    let pendingKey: string | undefined;
    let forward = false;
    let timer: number | undefined;
    let active = true;
    async function draw(source: PDFPageProxy) {
      const size = geometry(source, width, zoom);
      const { w, h, key } = size;
      // Keep the same part of the page under the reader during zoom. CSS
      // stretches the old frame until its higher-resolution replacement lands.
      const oldWidth = host.offsetWidth;
      const oldHeight = host.offsetHeight;
      const left = oldWidth > view.clientWidth ? (view.scrollLeft + view.clientWidth / 2) / oldWidth : .5;
      const top = oldHeight ? view.scrollTop / oldHeight : 0;
      host.style.width = w + "px";
      host.style.height = h + "px";
      view.scrollLeft = left * w - view.clientWidth / 2;
      view.scrollTop = top * h;
      const { frame: cached, prepared } = frames.take(key, source, width);
      const previous = host.querySelector("canvas");
      if (cached) {
        host.replaceChildren(cached.canvas, cached.layer);
        frames.keep(key, cached);
        if (previous !== cached.canvas) frames.release(previous);
        setStatus("ready");
        return;
      }
      frames.prepare(source);
      const drawing = prepared ?? paint(source, size);
      current = drawing;
      if (prepared) {
        forward = true;
        pendingKey = key;
      }
      await drawing.raster;
      pendingKey = undefined;
      if (!active) return;
      const { canvas, layer } = drawing;
      host.replaceChildren(canvas, layer);
      frames.release(previous);
      setStatus("ready");
      if (!await drawing.selection) layer.remove();
      else if (active) frames.keep(key, { source, canvas, layer, fitWidth: zoom === 1 ? width : undefined });
    }

    async function prepareNext() {
      if (!active || document.hidden) return;
      const next = await doc.getPage(number + 1);
      if (!active) return;
      const size = geometry(next, width, zoom);
      if (size.pixelWidth * size.pixelHeight <= cachePixels) await frames.startAhead(next, size);
    }
    void draw(page).then(() => {
      // A prepared turn signals forward reading. Give jumps and reversals
      // a pause so they don’t start a chain of unwanted renders.
      if (!active || zoom !== 1 || number >= doc.numPages || !view.isConnected) return;
      const start = () => { void prepareNext().catch(() => {}); };
      if (number === 1 || (forward && frames.continuous)) start();
      else timer = window.setTimeout(start, 120);
    }, () => {
      if (!active) return;
      setStatus("failed");
      frames.release(host.querySelector("canvas"));
      host.replaceChildren();
      host.style.height = "0";
    });
    return () => {
      active = false;
      clearTimeout(timer);
      // A quick reversal can still use the unfinished forward frame.
      if (current && pendingKey && frames.resumeOnReturn(pendingKey, current)) current = undefined;
      current?.cancel();
      host.querySelector(".pdf-text")?.remove();
      if (current && !current.canvas.isConnected) frames.release(current.canvas);
    };
  }, [doc, page, width, zoom, number, frames]);

  return <div className="pdf-scroll" role="region" tabIndex={0} aria-label={"Page " + number} ref={pane}>
    {status === "loading" && <p role="status">Loading page {number}…</p>}
    {status === "failed" && <p role="alert">Couldn’t display page {number}.</p>}
    <div className="pdf-page" ref={paper} />
  </div>;
}

// A host sends a path first. Its size is known only when the native read completes.
export type PdfFile = Pick<File, "name" | "arrayBuffer"> & { size?: number; machine?: string };

export type PdfInput = {
  port: Worker;
  renderer?: ReturnType<typeof prepareRenderer>;
  bytes?: Promise<ArrayBuffer>;
};

export interface PdfWorkspace {
  position: { page: number; level?: number; changed?: (page: number, total: number, level: number) => void };
  sidebar: boolean;
  toggleSidebar: () => void;
  tabbed: boolean;
  action: (id: string) => void;
}

export default function PdfReader({ file, onClose, claim, workspace }: { file: PdfFile; workspace?: PdfWorkspace; onClose: () => void; claim: (file: PdfFile) => PdfInput }) {
  const frame = useRef<HTMLElement>(null);
  const position = workspace?.position;
  const [doc, setDoc] = useState<PDFDocumentProxy>();
  const [error, setError] = useState<string>();
  const [number, setNumber] = useState(1);
  const [editing, setEditing] = useState<string>();
  const [level, setLevel] = useState(fit);
  const [frames] = useState(() => new Frames());
  const [attempt, retry] = useState(0);
  const total = doc?.numPages ?? 0;
  function go(target: number) {
    setEditing(undefined);
    if (total && Number.isInteger(target)) setNumber(Math.min(total, Math.max(1, target)));
  }

  useLayoutEffect(() => {
    const element = frame.current!;
    if (!(element instanceof HTMLDialogElement)) {
      element.focus({ preventScroll: true });
      return;
    }
    element.showModal();
    return () => element.close();
  }, []);

  useLayoutEffect(() => {
    let active = true;
    let loading: PDFDocumentLoadingTask | undefined;
    const { port, bytes, renderer } = claim(file);
    if (file.size !== undefined && file.size > rendererLimit) renderer?.dispose();
    const worker = PDFWorker.create({ port, verbosity: VerbosityLevel.ERRORS });
    function dispose() {
      if (!active) return;
      active = false;
      frames.clear();
      port.onerror = null;
      const release = () => { worker.destroy(); port.terminate(); renderer?.dispose(); };
      if (loading) void loading.destroy().then(release, release);
      else release();
    }
    function fail() {
      port.terminate();
      setError("Couldn’t open this PDF.");
      setDoc(undefined);
      dispose();
    }
    port.onerror = fail;
    setDoc(undefined);
    setError(undefined);
    setNumber(1);
    setLevel(position?.level ?? fit);
    setEditing(undefined);
    async function open() {
      let data: ArrayBuffer | undefined;
      try {
        data = await bytes;
      } catch {
        if (active) setError(file.machine ? `Couldn’t read this PDF from ${file.machine}. Check the connection and file.` : "Couldn’t open this PDF.");
        dispose();
        return;
      }
      if (!active) return;
      if (!data || data.byteLength > 64 * 1024 * 1024) {
        setError("Choose a PDF of 64 MiB or less.");
        dispose();
        return;
      }
      frames.continuous = Math.max(file.size ?? 0, data.byteLength) <= rendererLimit;
      if (!frames.continuous) renderer?.dispose();
      // Supply bytes only. No URL, auxiliary asset servers, forms or scripting.
      // PDF.js takes a renderer port synchronously. Never share it with another document.
      const prepared = frames.continuous && renderer?.connect();
      const ports = GlobalWorkerOptions.rendererPorts;
      try {
        if (prepared) GlobalWorkerOptions.rendererPorts = [prepared];
        loading = getDocument({
          worker, data, CanvasFactory: PdfCanvasFactory, verbosity: VerbosityLevel.ERRORS, enableXfa: false, useWorkerFetch: false,
          useWasm: false, disableWorkerRendering: !frames.continuous, maxImageSize: 24_000_000,
          canvasMaxAreaInBytes: maxPixels * 4,
        });
      } finally {
        if (prepared) GlobalWorkerOptions.rendererPorts = ports;
      }
      const pdf = await loading.promise;
      if (!active) return;
      // PDF.js caches the promise. Start it before React lays out the toolbar.
      const first = Math.min(position?.page ?? 1, pdf.numPages);
      void pdf.getPage(first).catch(() => {});
      setNumber(first);
      setDoc(pdf);
    }
    void open().catch(reason => {
      if (active) setError(reason instanceof PasswordException ?
        "Password-protected PDFs aren’t supported yet." : "Couldn’t open this PDF.");
      dispose();
    });
    return dispose;
  }, [file, claim, frames, position, attempt]);
  useLayoutEffect(() => {
    if (position && doc) {
      position.page = number;
      position.level = level;
      position.changed?.(number, doc.numPages, level);
    }
  }, [position, doc, number, level]);

  const Frame = workspace ? "section" : "dialog";
  return <Frame className="pdf-reader" aria-label="PDF reader" ref={element => { frame.current = element; }} tabIndex={workspace ? -1 : undefined}
    onCancel={event => { event.preventDefault(); onClose(); }}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.target instanceof HTMLInputElement || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        if (level > fit) return;
        event.preventDefault();
        go(number + (event.key === "ArrowRight" ? 1 : -1));
      }
    }}>
    <header data-tabbed={workspace?.tabbed || undefined}>
      {workspace && <div className="pdf-tools">
        <button aria-label="Library" title="Library" aria-expanded={workspace.sidebar} onClick={workspace.toggleSidebar}><Icon name="library" /></button>
      </div>}
      {!workspace && <button type="button" aria-label="Close PDF" title="Close PDF" onClick={onClose}><Icon name="close" /></button>}
      <strong>{!workspace?.tabbed && file.name}{file.machine && `${workspace?.tabbed ? "" : " · "}on ${file.machine} · read only`}</strong>
      {doc && <>
        <div className="pdf-pages">
          <button aria-label="Previous page" title="Previous page" disabled={number <= 1} onClick={() => go(number - 1)}><Icon name="back" /></button>
          <input aria-label="Page number" inputMode="numeric" value={editing ?? number}
            onFocus={event => event.currentTarget.select()} onChange={event => setEditing(event.currentTarget.value)}
            onBlur={() => go(editing?.trim() ? Number(editing) : number)}
            onKeyDown={event => { if (event.key === "Enter") frame.current?.focus({ preventScroll: true }); }} />
          <span>of {total}</span>
          <button aria-label="Next page" title="Next page" disabled={number >= total} onClick={() => go(number + 1)}><Icon name="forward" /></button>
        </div>
        <div className="pdf-zoom">
          <button aria-label="Zoom out" title="Zoom out" disabled={!level} onClick={() => setLevel(level - 1)}>−</button>
          <button aria-label="Fit to width" aria-description={zoomLevels[level] * 100 + "% of page width"}
            title="Fit to width" onClick={() => setLevel(fit)}>
            {level === fit ? "Fit width" : zoomLevels[level] * 100 + "%"}
          </button>
          <button aria-label="Zoom in" title="Zoom in" disabled={level === zoomLevels.length - 1} onClick={() => setLevel(level + 1)}>+</button>
        </div>
      </>}
      {workspace && <div className="pdf-actions">
        <ReadingTools workspace={{ action: workspace.action, pdf: true }} />
        {!workspace.tabbed && <button type="button" aria-label="Close PDF" title="Close PDF" onClick={onClose}><Icon name="close" /></button>}
      </div>}
    </header>
    {doc ? <Page key={number} frames={frames} doc={doc} number={number} zoom={zoomLevels[level]} /> :
      <p role={error ? "alert" : "status"}>{error ?? "Opening PDF…"}
        {error && file.machine && <button onClick={() => retry(n => n + 1)}>Retry</button>}
      </p>}
  </Frame>;
}
