import { useLayoutEffect, useRef, useState } from "react";
import {
  AnnotationMode, getDocument, GlobalWorkerOptions, PDFWorker, PasswordException, TextLayer, VerbosityLevel,
  type PDFDocumentLoadingTask, type PDFDocumentProxy, type PDFPageProxy,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import { Icon } from "./Icon";
import rendererUrl from "pdfjs-dist/legacy/build/pdf.renderer.min.mjs?url";
import "./pdf-reader.css";

GlobalWorkerOptions.rendererSrc = rendererUrl;

const zoomLevels = [.5, .75, 1, 1.25, 1.5, 2, 2.5, 3, 4];
const fit = zoomLevels.indexOf(1);
const maxPixels = 10_000_000;
// Copying large images to a second worker costs more memory and time on scans.
const rendererLimit = 8 * 1024 * 1024;

type Frame = { canvas: HTMLCanvasElement; layer: HTMLDivElement };

// Two recent frames and one optional forward frame, each at most 10 MB RGBA.
const cachePixels = 2_500_000;
class Frames {
  private entries = new Map<string, Frame>();
  private source?: PDFPageProxy;
  // A cached back/forward trip needs no new decode. Keep the last drawn
  // page ready for zoom, and release its resources before drawing another.
  prepare(page: PDFPageProxy) {
    if (this.source !== page) this.source?.cleanup();
    this.source = page;
  }
  private ahead?: { key: string; frame: Frame };
  has(key: string) { return this.entries.has(key) || this.ahead?.key === key; }
  offer(key: string, frame: Frame) {
    if (frame.layer.childElementCount <= 1500) this.ahead = { key, frame };
    else frame.canvas.width = 0;
  }
  take(key: string) {
    const frame = this.ahead?.key === key ? this.ahead.frame : this.entries.get(key);
    if (this.ahead && this.ahead.frame !== frame) this.ahead.frame.canvas.width = 0;
    this.ahead = undefined;
    this.entries.delete(key);
    while (this.entries.size > 1) this.evict();
    return frame;
  }
  keep(key: string, frame: Frame) {
    if (frame.canvas.width * frame.canvas.height <= cachePixels && frame.layer.childElementCount <= 1500)
      this.entries.set(key, frame);
  }
  release(canvas: HTMLCanvasElement | null) {
    if (!canvas) return;
    for (const frame of this.entries.values()) if (frame.canvas === canvas) return;
    canvas.width = 0;
  }
  private evict() {
    const [key, frame] = this.entries.entries().next().value!;
    this.entries.delete(key);
    frame.canvas.width = 0;
  }
  clear() {
    if (this.ahead) this.ahead.frame.canvas.width = 0;
    this.ahead = undefined;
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
  return { viewport, w, h, key, pixelWidth: Math.max(1, Math.floor(w * ratio)),
    pixelHeight: Math.max(1, Math.floor(h * ratio)) };
}

function paint(source: PDFPageProxy, { viewport, w, h, pixelWidth, pixelHeight }: ReturnType<typeof geometry>) {
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.width = pixelWidth;
  canvas.height = pixelHeight;
  const task = source.render({
    canvas, viewport, annotationMode: AnnotationMode.DISABLE,
    transform: [canvas.width / w, 0, 0, canvas.height / h, 0, 0],
  });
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
  return { canvas, layer, raster: task.promise, selection,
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
    doc.getPage(number).then(value => {
      if (!active) return;
      setPage(value);
    }, () => { if (active) setStatus("failed"); });
    return () => {
      active = false;
      observer.disconnect();
      frames.release(host.querySelector("canvas"));
    };
  }, [doc, number, frames]);

  useLayoutEffect(() => {
    if (!page || !width) return;
    const view = pane.current!;
    const host = paper.current!;
    let current: ReturnType<typeof paint> | undefined;
    let ahead: ReturnType<typeof paint> | undefined;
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
      const cached = frames.take(key);
      const previous = host.querySelector("canvas");
      if (cached) {
        host.replaceChildren(cached.canvas, cached.layer);
        frames.keep(key, cached);
        if (previous !== cached.canvas) frames.release(previous);
        setStatus("ready");
        return;
      }
      frames.prepare(source);
      const drawing = paint(source, size);
      current = drawing;
      const { canvas, layer } = drawing;
      await drawing.raster;
      if (!active) return;
      host.replaceChildren(canvas, layer);
      frames.release(previous);
      setStatus("ready");
      if (!await drawing.selection) layer.remove();
      else if (active) frames.keep(key, { canvas, layer });
    }

    async function prepareNext() {
      if (!active || document.hidden) return;
      const next = await doc.getPage(number + 1);
      if (!active) return;
      const size = geometry(next, width, zoom);
      if (size.pixelWidth * size.pixelHeight > cachePixels || frames.has(size.key)) return;
      frames.prepare(next);
      const drawing = paint(next, size);
      ahead = drawing;
      await drawing.raster;
      if (!active) return;
      if (await drawing.selection && active) {
        frames.offer(size.key, { canvas: drawing.canvas, layer: drawing.layer });
        ahead = undefined;
      } else cancelAhead();
    }
    function cancelAhead() {
      if (!ahead) return;
      ahead.cancel();
      ahead.canvas.width = 0;
      ahead = undefined;
    }
    void draw(page).then(() => {
      // Wait out rapid turns. Never queue a chain of speculative pages.
      if (!active || zoom !== 1 || number >= doc.numPages || !view.isConnected) return;
      timer = window.setTimeout(() => {
        void prepareNext().catch(cancelAhead);
      }, 200);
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
      cancelAhead();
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

export default function PdfReader({ file, onClose, claim }: { file: File; onClose: () => void; claim: () => Worker }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy>();
  const [error, setError] = useState<string>();
  const [number, setNumber] = useState(1);
  const [editing, setEditing] = useState<string>();
  const [level, setLevel] = useState(fit);
  const [frames] = useState(() => new Frames());
  const total = doc?.numPages ?? 0;
  function go(target: number) {
    setEditing(undefined);
    if (total && Number.isInteger(target)) setNumber(Math.min(total, Math.max(1, target)));
  }

  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);

  useLayoutEffect(() => {
    let active = true;
    let loading: PDFDocumentLoadingTask | undefined;
    const port = claim();
    const worker = PDFWorker.create({ port, verbosity: VerbosityLevel.ERRORS });
    function dispose() {
      if (!active) return;
      active = false;
      frames.clear();
      port.onerror = null;
      const release = () => { worker.destroy(); port.terminate(); };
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
    setLevel(fit);
    setEditing(undefined);
    async function open() {
      if (file.size > 64 * 1024 * 1024) {
        setError("Choose a PDF of 64 MiB or less.");
        dispose();
        return;
      }
      const data = await file.arrayBuffer();
      if (!active) return;
      // Supply bytes only. No URL, auxiliary asset servers, forms or scripting.
      loading = getDocument({
        worker, data, verbosity: VerbosityLevel.ERRORS, enableXfa: false, useWorkerFetch: false,
        useWasm: false, disableWorkerRendering: file.size > rendererLimit, maxImageSize: 24_000_000,
        canvasMaxAreaInBytes: maxPixels * 4,
      });
      const pdf = await loading.promise;
      if (active) setDoc(pdf);
    }
    void open().catch(reason => {
      if (active) setError(reason instanceof PasswordException ?
        "Password-protected PDFs aren’t supported yet." : "Couldn’t open this PDF.");
      dispose();
    });
    return dispose;
  }, [file, claim, frames]);

  return <dialog className="pdf-reader" aria-label="PDF reader" ref={dialog}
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
    <header>
      <button type="button" aria-label="Close PDF" title="Close PDF" onClick={onClose}><Icon name="close" /></button>
      <strong>{file.name}</strong>
      {doc && <>
        <div className="pdf-pages">
          <button aria-label="Previous page" title="Previous page" disabled={number <= 1} onClick={() => go(number - 1)}><Icon name="back" /></button>
          <input aria-label="Page number" inputMode="numeric" value={editing ?? number}
            onFocus={event => event.currentTarget.select()} onChange={event => setEditing(event.currentTarget.value)}
            onBlur={() => go(editing?.trim() ? Number(editing) : number)}
            onKeyDown={event => { if (event.key === "Enter") dialog.current?.focus({ preventScroll: true }); }} />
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
    </header>
    {doc ? <Page key={number} frames={frames} doc={doc} number={number} zoom={zoomLevels[level]} /> :
      <p role={error ? "alert" : "status"}>{error ?? "Opening PDF…"}</p>}
  </dialog>;
}
