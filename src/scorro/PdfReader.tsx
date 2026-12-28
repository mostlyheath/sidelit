import { PdfLinks, PdfLinkContext, scrollCoordinate, usePdfTrail } from "./PdfLinks";
import { PdfNotes } from "./PdfNotes";
import { PdfContents, PdfFind, PdfHighlight, type Match, type FindControls } from "./PdfNavigation";
import { useCallback, useMemo, useLayoutEffect, type RefObject, useRef, useState } from "react";
import {
  Frames, geometry, cachePixels, paint, releaseCanvas, loadPdf, PasswordException, PdfSizeError, PdfReadError,
  type PDFDocumentProxy, type PDFPageProxy, type PdfInput,
} from "@sidelit/scorro-pdf";
export type { PdfInput } from "@sidelit/scorro-pdf";
import "@sidelit/scorro-pdf/page.css";
import { largePdf, openingWindow } from "../remote-pdf";
import { ReadingTools } from "../ReadingTools";
import { Icon } from "./Icon";
import "./pdf-reader.css";

const zoomLevels = [.5, .75, 1, 1.25, 1.5, 2, 2.5, 3, 4];
const fit = zoomLevels.indexOf(1);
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
  measure: (page: number, ratio: number) => void; ready: (page: number) => void;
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
      ready(number);
      if (!await drawing.selection) drawing.layer.remove();
      if (active) page.cleanup();
    }
    void render().catch(() => {
      if (active) { setFailed(true); ready(number); }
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

function Continuous({ doc, number, zoom, jump, turn, position, defer }: {
  defer: boolean;
  position?: PdfPosition;
  doc: PDFDocumentProxy; number: number; zoom: number; jump: number; turn: (n: number) => void;
}) {
  const pane = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  // A return to fit after a zoom needs fresh canvases, even at the same width.
  const layout = useMemo(() => ({ width, zoom }), [width, zoom]);
  const [progress, setProgress] = useState<{
    layout: typeof layout; pages: number[] | "warm"; opening: boolean;
  }>();
  const pages = progress?.layout === layout ? progress.pages : undefined;
  const neighbors = pages === "warm";
  const warm = useCallback(() => setProgress({ layout, pages: "warm", opening: false }), [layout]);
  const ready = useCallback((page: number) => setProgress(old => {
    if (old?.layout !== layout) return { layout, pages: [page], opening: !old };
    if (old.pages === "warm") return old;
    return { ...old, pages: [...old.pages, page] };
  }), [layout]);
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
  const anchor = useRef({ jump, fraction: position?.fraction ?? 0, top: 0, span: 0 });
  const top = offsets[number - 1];
  const span = offsets[number] - top;
  useLayoutEffect(() => {
    if (!width) return;
    const previous = anchor.current;
    // Writing scrollTop back during a wheel gesture interrupts WebKit's momentum.
    // Only reposition for navigation or a change to the anchored page's geometry.
    if (previous.jump === jump && previous.top === top && previous.span === span) return;
    const fraction = previous.jump === jump ? previous.fraction : 0;
    anchor.current = { jump, fraction, top, span };
    if (position) position.fraction = fraction;
    pane.current!.scrollTop = scrollCoordinate(top + fraction * span);
  }, [top, span, width, jump, position]);
  // Start visible sheets first. During repeated zooms or resizes, avoid
  // decoding offscreen images for scales the reader has already left.
  const [ahead, setAhead] = useState(0);
  useLayoutEffect(() => {
    if (!pages || neighbors) {
      setAhead(0);
      return;
    }
    const view = pane.current!;
    const bottom = view.scrollTop + view.clientHeight;
    let end = number;
    while (end < Math.min(doc.numPages, number + 3) && offsets[end] < bottom) end++;
    if (!progress?.opening || (defer && end === number)) {
      setAhead(end - number);
      // A second visible scan can take longer than the prefetch delay.
      for (let i = number; i <= end; i++) if (!pages.includes(i)) return;
      const timer = window.setTimeout(warm, openingWindow);
      return () => clearTimeout(timer);
    }
    const id = requestAnimationFrame(warm);
    return () => cancelAnimationFrame(id);
  }, [pages, neighbors, number, offsets, doc, warm, progress, defer]);
  function scroll() {
    const view = pane.current!;
    if (!width) return;
    // Anchor adjustments also fire scroll events. Only a real change of
    // reading position should end the pause before prefetch.
    const previous = anchor.current;
    const expected = previous.top + previous.fraction * previous.span;
    if (progress && !neighbors && Math.abs(view.scrollTop - expected) > 1) warm();
    let page = number;
    const y = view.scrollTop + 1;
    while (page < doc.numPages && offsets[page] <= y) page++;
    while (page > 1 && offsets[page - 1] > y) page--;
    const start = offsets[page - 1];
    const span = offsets[page] - start;
    const fraction = Math.max(0, Math.min(1, (view.scrollTop - start) / span));
    anchor.current = { jump, fraction, top: start, span };
    if (position) position.fraction = fraction;
    if (page !== number) turn(page);
  }
  const sheets = [];
  const first = neighbors ? Math.max(1, number - 1) : number;
  const last = Math.min(doc.numPages, number + (neighbors ? 3 : pages ? ahead : 0));
  for (let i = first; width && i <= last; i++) {
    sheets.push(<div key={i} role="region" aria-current={number === i ? "page" : undefined} aria-label={"Page " + i} style={{
      position: "absolute", top: offsets[i - 1], width: width * zoom, height: offsets[i] - offsets[i - 1] - 14,
    }}>
      <Sheet doc={doc} number={i} width={width} zoom={zoom} measure={measure} ready={ready} />
    </div>);
  }
  return <div className="pdf-scroll pdf-continuous" ref={pane} tabIndex={0} role="region" aria-label="Continuous pages" onScroll={scroll}>
    <div style={{ position: "relative", margin: "0 auto", width: width * zoom,
      height: offsets[doc.numPages], minHeight: 'calc(100% + ' + offsets[doc.numPages - 1] + 'px)' }}>
      {sheets}
      {!progress && <p role="status" style={{ top: offsets[number - 1], bottom: "auto" }}>Loading page {number}…</p>}
    </div>
  </div>;
}


// A host sends a path first. Its size is known only when the native read completes.
export type PdfFile = { name: string; size?: number } & (
  { machine?: undefined; arrayBuffer(): Promise<ArrayBuffer> } |
  { machine: string; remoteRead(signal: AbortSignal): NonNullable<PdfInput["source"]> }
);

export interface PdfPosition {
  page: number; fraction?: number; continuous: boolean; level?: number;
  layoutChanged: (continuous: boolean) => void;
  changed?: (page: number, total: number, level: number) => void;
}

export interface PdfWorkspace {
  openNotes: () => import("../annotations").AnnotationFile;
  find?: RefObject<((delta?: number) => void) | null>;
  findCount?: (count: number | undefined) => void;
  sidebar: boolean;
  toggleSidebar: () => void;
  tabbed: boolean;
  action: (id: string) => void;
}

export default function PdfReader({ file, onClose, claim, workspace, position }: {
  file: PdfFile; workspace?: PdfWorkspace; position?: PdfPosition; onClose: () => void; claim: (file: PdfFile) => PdfInput;
}) {
  const frame = useRef<HTMLElement>(null);
  const attach = useCallback((element: HTMLElement | null) => { frame.current = element; }, []);
  const [doc, setDoc] = useState<PDFDocumentProxy>();
  const [error, setError] = useState<string>();
  const [deferNeighbors, setDeferNeighbors] = useState(false);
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
  function chooseLayout(on: boolean) {
    if (position) {
      position.continuous = on;
      if (on !== continuous) position.fraction = 0;
      position.layoutChanged(on);
    }
    if (on && !continuous) frames.clear();
    setContinuous(on);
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
    const session = loadPdf(claim(file), {
      size: file.size,
      onFailure() {
        if (!active) return;
        frames.clear();
        setError("Couldn’t open this PDF.");
        setDoc(undefined);
      },
      onRanges(source) {
        if (!active) return;
        setReceiving(false);
        setDeferNeighbors(!!file.machine && source.size > largePdf);
        setRevision(source.revision);
      },
      onBytes(data, useRenderer) {
        if (!active) return;
        setReceiving(false);
        frames.continuous = useRenderer;
        // Snapshot the bytes before PDF.js transfers them, off the rendering path.
        if (canAnnotate) {
          const verify = async () => {
            const hash = await crypto.subtle.digest("SHA-256", data);
            return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
          };
          void verify().catch(() => "").then(value => { if (active) setRevision(value); });
        }
      },
    });
    setDoc(undefined);
    setRevision(undefined);
    setError(undefined);
    setReceiving(!!file.machine);
    setDeferNeighbors(false);
    setNumber(1);
    setLevel(position?.level ?? fit);
    setEditing(undefined);
    void session.document.then(pdf => {
      if (!active) return;
      // PDF.js caches the promise. Start it before React lays out the toolbar.
      const first = Math.min(position?.page ?? 1, pdf.numPages);
      void pdf.getPage(first).catch(() => {});
      setNumber(first);
      setDoc(pdf);
    }).catch(reason => {
      if (!active) return;
      setError(reason instanceof PdfSizeError ? "Choose a PDF of 64 MiB or less." :
        reason instanceof PasswordException ? "Password-protected PDFs aren’t supported yet." :
        reason instanceof PdfReadError && file.machine ? `Couldn’t read this PDF from ${file.machine}. Check the connection and file.` :
        "Couldn’t open this PDF.");
    });
    return () => {
      active = false;
      frames.clear();
      session.dispose();
    };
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
          {!workspace && <button aria-pressed={continuous} onClick={() => chooseLayout(!continuous)}>Scroll</button>}
        </div>}
        {workspace && <ReadingTools onOpen={closeLibrary} workspace={{ action: workspace.action, pdf: true, pdfActions: doc ? [
          { label: "Find in PDF", icon: <Icon name="find" />, run: openFind },
          { label: "PDF contents", icon: <Icon name="contents" />, run: () => setPanel("contents") },
          { label: "Highlights and notes", icon: <Icon name="bookmark" />, run: () => setPanel("notes") },
          { label: "Continuous scrolling", pressed: continuous, run: () => chooseLayout(true) },
          { label: "Single page", pressed: !continuous, run: () => chooseLayout(false) },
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
    {doc && continuous ? <Continuous defer={deferNeighbors} doc={doc} position={position} number={number} zoom={zoomLevels[level]} jump={jump} turn={setNumber} /> :
      doc ? <Page key={number} frames={frames} doc={doc} number={number} zoom={zoomLevels[level]} /> :
      <p role={error ? "alert" : "status"}>{error ?? (receiving ? `Receiving PDF from ${file.machine}…` : "Opening PDF…")}
        {error && file.machine && <button onClick={() => retry(n => n + 1)}>Retry</button>}
      </p>}
    </PdfLinkContext.Provider>
  </Frame>;
}
