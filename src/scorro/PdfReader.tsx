import { PdfLinks, PdfLinkContext, scrollCoordinate, usePdfTrail } from "./PdfLinks";
import { PdfNotes } from "./PdfNotes";
import { PdfContents, PdfFind, PdfHighlight, type Match, type FindControls } from "./PdfNavigation";
import { useCallback, useMemo, useLayoutEffect, type RefObject, useRef, useState } from "react";
import {
  AnnotationMode, getDocument, GlobalWorkerOptions, PDFWorker, PasswordException, TextLayer, VerbosityLevel,
  type PDFDocumentLoadingTask, type PDFDocumentProxy, type PDFPageProxy,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import { rendererLimit, rendererUrl, type prepareRenderer } from "./pdf-renderer";
import { ReadingTools } from "../ReadingTools";
import { Icon } from "./Icon";
import { PdfCanvasFactory, prepareZoom, releaseCanvas, renderedCanvas } from "./pdf-canvas";
import "./pdf-reader.css";

GlobalWorkerOptions.rendererSrc = rendererUrl();

const zoomLevels = [.5, .75, 1, 1.25, 1.5, 2, 2.5, 3, 4];
const fit = zoomLevels.indexOf(1);
const maxPixels = 10_000_000;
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

function geometry(source: PDFPageProxy, width: number, zoom: number, pixels = maxPixels) {
  const base = source.getViewport({ scale: 1 });
  const viewport = source.getViewport({ scale: width * zoom / base.width });
  const { width: w, height: h } = viewport;
  if (!(w >= 1 && h >= 1 && w <= 32768 && h <= 32768)) throw new Error("Invalid PDF page size");
  const ratio = Math.min(window.devicePixelRatio || 1, 2, 8192 / Math.max(w, h), Math.sqrt(pixels / (w * h)));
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
    const surface = host.firstElementChild!;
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
        surface.replaceChildren(cached.canvas, cached.layer);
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
      surface.replaceChildren(canvas, layer);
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
      surface.replaceChildren();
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
    <div className="pdf-page" data-page={number} ref={paper}>
      <div className="pdf-surface" />
      {status === "ready" && page && <PdfLinks source={page} />}
    </div>
  </div>;
}

// In continuous mode each mounted sheet owns its drawing, independently of
// the single-page lookahead cache. Bound raster memory even on a Retina zoom.
function Sheet({ doc, number, width, zoom, measure, ready }: {
  doc: PDFDocumentProxy; number: number; width: number; zoom: number;
  measure: (page: number, ratio: number) => void; ready: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const [source, setSource] = useState<PDFPageProxy>();
  useLayoutEffect(() => {
    const paper = host.current!;
    let active = true;
    let drawing: ReturnType<typeof paint> | undefined;
    setFailed(false);
    async function render() {
      const page = await doc.getPage(number);
      if (!active) return;
      const size = geometry(page, width, zoom, cachePixels);
      measure(number, size.h / size.w);
      drawing = paint(page, size);
      await drawing.raster;
      if (!active) return;
      paper.replaceChildren(drawing.canvas, drawing.layer);
      setSource(page);
      ready();
      if (!await drawing.selection) drawing.layer.remove();
      if (active) page.cleanup();
    }
    void render().catch(() => {
      if (active) { setFailed(true); ready(); }
    });
    return () => {
      active = false;
      if (drawing) {
        drawing.cancel();
        releaseCanvas(drawing.canvas);
        drawing.source.cleanup();
      }
      paper.replaceChildren();
    };
  }, [doc, number, width, zoom, measure, ready]);
  return <>
    <div className="pdf-page" data-page={number}>
      <div ref={host} className="pdf-surface" />
      {source && !failed && <PdfLinks source={source} />}
    </div>
    {failed && <p role="alert">Couldn’t display page {number}.</p>}
  </>;
}

function Continuous({ doc, number, zoom, jump, turn, position }: {
  position?: PdfWorkspace["position"];
  doc: PDFDocumentProxy; number: number; zoom: number; jump: number; turn: (n: number) => void;
}) {
  const pane = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  // Don't make the opening page compete with up to four other rasters.
  // Give it a paint opportunity before starting the neighboring sheets.
  const [neighbors, setNeighbors] = useState(false);
  const [painted, setPainted] = useState(false);
  const ready = useCallback(() => setPainted(true), []);
  useLayoutEffect(() => {
    if (!painted) return;
    const id = requestAnimationFrame(() => setNeighbors(true));
    return () => cancelAnimationFrame(id);
  }, [painted]);
  const [ratios, setRatios] = useState(() => new Map<number, number>());
  const measure = useCallback((page: number, ratio: number) => {
    setRatios(old => old.get(page) === ratio ? old : new Map(old).set(page, ratio));
  }, []);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    const view = pane.current!;
    const style = getComputedStyle(view);
    setWidth(Math.floor(view.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)));
    observer.observe(view);
    return () => observer.disconnect();
  }, []);
  // Keep the top of the current page stable when an estimate above it is
  // replaced by the actual height, even for mixed orientations.
  const offsets = useMemo(() => {
    const result = [0];
    for (let i = 1; i <= doc.numPages; i++)
      result.push(result[i - 1] + (ratios.get(i) ?? 1.3) * width * zoom + 14);
    return result;
  }, [doc, ratios, width, zoom]);
  const anchor = useRef({ jump, fraction: position?.fraction ?? 0 });
  useLayoutEffect(() => {
    if (!width) return;
    const view = pane.current!;
    const top = offsets[number - 1];
    const fraction = anchor.current.jump === jump ? anchor.current.fraction : 0;
    anchor.current = { jump, fraction };
    if (position) position.fraction = fraction;
    view.scrollTop = scrollCoordinate(top + fraction * (offsets[number] - top));
  }, [offsets, width, jump, number, position]);
  function scroll() {
    const view = pane.current!;
    if (!width) return;
    let page = number;
    const y = view.scrollTop + 1;
    while (page < doc.numPages && offsets[page] <= y) page++;
    while (page > 1 && offsets[page - 1] > y) page--;
    const start = offsets[page - 1];
    anchor.current.fraction = Math.max(0, Math.min(1, (view.scrollTop - start) / (offsets[page] - start)));
    if (position) position.fraction = anchor.current.fraction;
    if (page !== number) turn(page);
  }
  const sheets = [];
  const first = neighbors ? Math.max(1, number - 1) : number;
  const last = neighbors ? Math.min(doc.numPages, number + 3) : number;
  for (let i = first; width && i <= last; i++) {
    sheets.push(<div key={i} role="region" aria-current={number === i ? "page" : undefined} aria-label={"Page " + i} style={{
      position: "absolute", top: offsets[i - 1], width: width * zoom, height: offsets[i] - offsets[i - 1] - 14,
    }}>
      <Sheet doc={doc} number={i} width={width} zoom={zoom} measure={measure} ready={ready} />
    </div>);
  }
  return <div className="pdf-scroll pdf-continuous" ref={pane} tabIndex={0} role="region" aria-label="Continuous pages" onScroll={scroll}>
    <div style={{ position: "relative", margin: "0 auto", width: width * zoom,
      height: offsets[doc.numPages], minHeight: 'calc(100cqh + ' + offsets[doc.numPages - 1] + 'px)' }}>
      {sheets}
      {!painted && <p role="status" style={{ top: offsets[number - 1], bottom: "auto" }}>Loading page {number}…</p>}
    </div>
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
  openNotes: () => import("../annotations").AnnotationFile;
  find?: RefObject<((delta?: number) => void) | null>;
  findCount?: (count: number | undefined) => void;
  position: {
    page: number; fraction?: number; continuous: boolean; level?: number;
    layoutChanged: (continuous: boolean) => void;
    changed?: (page: number, total: number, level: number) => void;
  };
  sidebar: boolean;
  toggleSidebar: () => void;
  tabbed: boolean;
  action: (id: string) => void;
}

export default function PdfReader({ file, onClose, claim, workspace }: { file: PdfFile; workspace?: PdfWorkspace; onClose: () => void; claim: (file: PdfFile) => PdfInput }) {
  const frame = useRef<HTMLElement>(null);
  const attach = useCallback((element: HTMLElement | null) => { frame.current = element; }, []);
  const position = workspace?.position;
  const [doc, setDoc] = useState<PDFDocumentProxy>();
  const [error, setError] = useState<string>();
  const [receiving, setReceiving] = useState(!!file.machine);
  const [number, setNumber] = useState(1);
  const [editing, setEditing] = useState<string>();
  const [level, setLevel] = useState(fit);
  const [frames] = useState(() => new Frames());
  const [attempt, retry] = useState(0);
  const total = doc?.numPages ?? 0;
  const canAnnotate = !!workspace;
  const [revision, setRevision] = useState<string>();
  const [panel, setPanel] = useState<"contents" | "find" | "notes">();
  const [match, setMatch] = useState<Match>();
  const [continuous, setContinuous] = useState(!!position?.continuous);
  const [jump, setJump] = useState(0);
  const controls = useRef<FindControls>(null);
  const select = useCallback((hit?: Match) => {
    setMatch(hit);
    if (hit) {
      setNumber(hit.page);
      setJump(value => value + 1);
    }
  }, []);
  function closeLibrary() {
    if (workspace?.sidebar && window.innerWidth <= 720) workspace.toggleSidebar();
  }
  function openFind() {
    closeLibrary();
    setPanel("find");
    controls.current?.focus();
  }
  const find = workspace?.find;
  const count = workspace?.findCount;
  useLayoutEffect(() => {
    if (!find || !doc) return;
    find.current = delta => delta ? controls.current?.step(delta) : openFind();
    return () => { find.current = null; };
  }, [find, doc, workspace]);
  useLayoutEffect(() => {
    if (panel !== "find" || !doc) setMatch(undefined);
    if (!doc) setPanel(undefined);
    return () => count?.(undefined);
  }, [panel, count, doc]);
  function dismiss() {
    setPanel(undefined);
    frame.current?.focus({ preventScroll: true });
  }
  function toggleScrolling() {
    if (position) {
      position.continuous = !continuous;
      position.fraction = 0;
      position.layoutChanged(!continuous);
    }
    if (!continuous) frames.clear();
    setContinuous(!continuous);
    frame.current?.focus({ preventScroll: true });
  }
  function go(target: number) {
    setEditing(undefined);
    if (total && Number.isInteger(target)) {
      setNumber(Math.min(total, Math.max(1, target)));
      setJump(value => value + 1);
    }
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
    setRevision(undefined);
    setError(undefined);
    setReceiving(!!file.machine);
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
      setReceiving(false);
      if (!data || data.byteLength > 64 * 1024 * 1024) {
        setError("Choose a PDF of 64 MiB or less.");
        dispose();
        return;
      }
      // Web Crypto snapshots the bytes before PDF.js transfers them. Let
      // page rendering proceed independently of annotation verification.
      if (canAnnotate) {
        const verify = async () => {
          const hash = await crypto.subtle.digest("SHA-256", data);
          return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
        };
        void verify().catch(() => "").then(value => { if (active) setRevision(value); });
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
  }, [file, claim, frames, position, attempt, canAnnotate]);
  useLayoutEffect(() => {
    if (position && doc) {
      position.page = number;
      position.level = level;
      position.changed?.(number, doc.numPages, level);
    }
  }, [position, doc, number, level]);

  const trail = usePdfTrail(doc, frame, number, jump, go);
  const Frame = workspace ? "section" : "dialog";
  return <Frame className="pdf-reader" aria-label="PDF reader" ref={attach} tabIndex={workspace ? -1 : undefined}
    onCancel={event => { event.preventDefault(); if (panel) dismiss(); else onClose(); }}
    onKeyDown={event => {
      event.stopPropagation();
      if (!doc || event.nativeEvent.isComposing || event.defaultPrevented) return;
      if (event.key === "Escape" && panel) { event.preventDefault(); dismiss(); return; }
      if (event.altKey && event.key === "ArrowLeft" && trail.previous && !(event.target as Element).closest("textarea, input")) {
        event.preventDefault(); trail.back(); return;
      }
      if (event.metaKey || event.ctrlKey) {
        if (event.key.toLowerCase() === "f") { event.preventDefault(); openFind(); }
        return;
      }
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.altKey || (event.shiftKey && event.key !== "+") ||
          (event.target as Element).closest(".pdf-contents, .reading-actions")) return;
      if (event.key === "Home" || event.key === "End") {
        event.preventDefault(); go(event.key === "Home" ? 1 : total);
      }
      if (event.key === "PageDown" || event.key === "PageUp") {
        event.preventDefault();
        const direction = event.key === "PageDown" ? 1 : -1;
        const view = frame.current?.querySelector(".pdf-scroll");
        if (view && continuous) view.scrollBy(0, direction * view.clientHeight * .9);
        else go(number + direction);
      }
      if (event.key === "+" || event.key === "-" || event.key === "=" || event.key === "0") {
        event.preventDefault();
        setLevel(event.key === "0" ? fit : Math.min(zoomLevels.length - 1, Math.max(0, level + (event.key === "-" ? -1 : 1))));
      }
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        if (level > fit) return;
        event.preventDefault();
        go(number + (event.key === "ArrowRight" ? 1 : -1));
      }
    }}>
    <header data-tabbed={workspace?.tabbed || undefined} data-long={total >= 1000 || undefined}>
      {workspace && <div className="pdf-tools">
        <button aria-label="Library" title="Library" aria-expanded={workspace.sidebar} onClick={() => { if (!workspace.sidebar && panel && window.innerWidth <= 720) dismiss(); workspace.toggleSidebar(); }}><Icon name="library" /></button>
      </div>}
      {!workspace && <button type="button" aria-label="Close PDF" title="Close PDF" onClick={onClose}><Icon name="close" /></button>}
      <strong>{!workspace?.tabbed && file.name}{file.machine && `${workspace?.tabbed ? "" : " · "}on ${file.machine} · read only`}</strong>
      {doc && <>
        <div className="pdf-pages">
          <button aria-label="Previous page" title="Previous page" disabled={number <= 1} onClick={() => go(number - 1)}><Icon name="back" /></button>
          <input aria-label="Page number" inputMode="numeric" value={editing ?? number}
            onFocus={event => event.currentTarget.select()} onChange={event => setEditing(event.currentTarget.value)}
            onBlur={() => { if (editing?.trim()) go(Number(editing)); else setEditing(undefined); }}
            onKeyDown={event => { if (event.key === "Enter") frame.current?.focus({ preventScroll: true }); }} />
          <span>of {total}</span>
          <button aria-label="Next page" title="Next page" disabled={number >= total} onClick={() => go(number + 1)}><Icon name="forward" /></button>
        </div>
        <div className="pdf-zoom">
          <button aria-label="Zoom out" title="Zoom out" disabled={!level} onClick={() => setLevel(level - 1)}>−</button>
          <button aria-label="Fit to width" aria-description={zoomLevels[level] * 100 + "% of page width"}
            title="Fit to width" onClick={() => setLevel(fit)}>
            {level === fit ? <>Fit<span> width</span></> : zoomLevels[level] * 100 + "%"}
          </button>
          <button aria-label="Zoom in" title="Zoom in" disabled={level === zoomLevels.length - 1} onClick={() => setLevel(level + 1)}>+</button>
        </div>
      </>}
      <div className="pdf-actions">
        {doc && <div className="pdf-navigation">
          <button aria-label="PDF contents" title="Contents" aria-expanded={panel === "contents"}
            onClick={() => panel === "contents" ? dismiss() : setPanel("contents")}><Icon name="contents" /></button>
          <button aria-label="Find in PDF" title="Find in PDF" aria-expanded={panel === "find"} onClick={openFind}><Icon name="find" /></button>
          {workspace && <button aria-label="Highlights and notes" title="Highlights and notes" aria-expanded={panel === "notes"}
            onClick={() => panel === "notes" ? dismiss() : setPanel("notes")}><Icon name="bookmark" /></button>}
          {!workspace && <button aria-pressed={continuous} onClick={toggleScrolling}>Scroll</button>}
        </div>}
        {workspace && <ReadingTools onOpen={closeLibrary} workspace={{ action: workspace.action, pdf: true, pdfActions: doc ? [
          { label: "Find in PDF", icon: <Icon name="find" />, run: openFind },
          { label: "PDF contents", icon: <Icon name="contents" />, run: () => setPanel("contents") },
          { label: "Highlights and notes", icon: <Icon name="bookmark" />, run: () => setPanel("notes") },
          { label: "Continuous scrolling", pressed: continuous, run: toggleScrolling },
        ] : [] }} />}
        {workspace && !workspace.tabbed && <button type="button" aria-label="Close PDF" title="Close PDF" onClick={onClose}><Icon name="close" /></button>}
      </div>
    </header>
    {doc && panel === "find" && <PdfFind doc={doc} select={select} controls={controls} close={dismiss} count={count} />}
    {doc && panel === "contents" && <PdfContents doc={doc} go={go} close={dismiss} />}
    {doc && workspace && revision !== undefined && <PdfNotes frame={frame} openNotes={workspace.openNotes} revision={revision}
      page={number} open={panel === "notes"} show={() => { closeLibrary(); setPanel("notes"); }} close={dismiss} go={go} />}
    {doc && match && number === match.page && <PdfHighlight key={String(continuous)} frame={frame} match={match} />}
    {doc && trail.previous && <button className="pdf-return" title="Return to reference (Alt + Left)" onClick={trail.back}>
      <Icon name="back" />Back to page {trail.previous}
    </button>}
    {doc && trail.failed && <span role="status" className="pdf-reference-error">Couldn’t find that reference.</span>}
    <PdfLinkContext.Provider value={trail.follow}>
    {doc && continuous ? <Continuous doc={doc} position={position} number={number} zoom={zoomLevels[level]} jump={jump} turn={setNumber} /> :
      doc ? <Page key={number} frames={frames} doc={doc} number={number} zoom={zoomLevels[level]} /> :
      <p role={error ? "alert" : "status"}>{error ?? (receiving ? `Receiving PDF from ${file.machine}…` : "Opening PDF…")}
        {error && file.machine && <button onClick={() => retry(n => n + 1)}>Retry</button>}
      </p>}
    </PdfLinkContext.Provider>
  </Frame>;
}
