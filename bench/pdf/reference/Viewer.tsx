import { useLayoutEffect, useRef, useState } from "react";
// The web component reads globalThis.pdfjsLib as its module initializes.
import {
  AnnotationEditorType, AnnotationMode, GlobalWorkerOptions, VerbosityLevel,
  getDocument, type PDFDocumentLoadingTask,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { EventBus, PDFSinglePageViewer, RenderingStates, type PDFPageView } from "pdfjs-dist/legacy/web/pdf_viewer.mjs";
import "pdfjs-dist/legacy/web/pdf_viewer.css";
import "./viewer.css";

GlobalWorkerOptions.workerSrc = workerUrl;

const levels = [.5, .75, 1, 1.25, 1.5, 2, 2.5, 3, 4];
const fit = levels.indexOf(1);
type DrawEvent = { source: PDFPageView; error?: unknown; isDetailView?: boolean };

export default function Viewer({ file, onClose }: { file: File; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const [total, setTotal] = useState(0);
  const [number, setNumber] = useState(1);
  const [level, setLevel] = useState(fit);
  const [failed, setFailed] = useState(false);
  const navigate = useRef<(page: number, zoom: number) => void>(() => {});

  useLayoutEffect(() => {
    const modal = dialog.current!;
    const container = pane.current!;
    modal.showModal();
    const lifetime = new AbortController();
    const { signal } = lifetime;
    const eventBus = new EventBus();
    const options = {
      container, eventBus, abortSignal: signal,
      removePageBorders: true, annotationMode: AnnotationMode.DISABLE,
      annotationEditorMode: AnnotationEditorType.DISABLE, enableAutoLinking: false,
      maxCanvasPixels: 10_000_000, maxCanvasDim: 8192, capCanvasAreaFactor: -1,
      enableDetailCanvas: false,
    };
    const viewer = new PDFSinglePageViewer(options);
    let task: PDFDocumentLoadingTask | undefined;
    let zoom = fit;

    // Single-page mode also renders neighbors. Only credit events for the
    // visible page, including a completed canvas returned from its cache.
    const painted = new WeakMap<HTMLCanvasElement, number>();
    const selectable = new WeakMap<HTMLCanvasElement, number>();
    function sync() {
      delete modal.dataset.painted;
      delete modal.dataset.ready;
      const view = viewer.getPageView(viewer.currentPageNumber - 1);
      if (!view?.div.isConnected || view.renderingState !== RenderingStates.FINISHED) return;
      const canvas = view.div.querySelector("canvas");
      if (!canvas?.width || painted.get(canvas) !== view.scale) return;
      modal.dataset.painted = "true";
      const text = view.div.querySelector(".textLayer");
      if (!text || text.hasAttribute("hidden") || selectable.get(canvas) !== view.scale) return;
      text.classList.add("pdf-text");
      modal.dataset.ready = "true";
    }
    function completed(event: DrawEvent, marks: WeakMap<HTMLCanvasElement, number>) {
      if (event.isDetailView || signal.aborted) return;
      const { source, error } = event;
      const canvas = source.div.querySelector("canvas");
      if (error || !canvas) {
        if (source.id === viewer.currentPageNumber) setFailed(true);
        return;
      }
      marks.set(canvas, source.scale);
      if (source.id === viewer.currentPageNumber) sync();
    }
    eventBus.on("pagerendered", (event: DrawEvent) => completed(event, painted), { signal });
    eventBus.on("textlayerrendered", (event: DrawEvent) => completed(event, selectable), { signal });

    function resize() {
      if (!viewer.pagesCount || signal.aborted) return;
      const view = viewer.getPageView(viewer.currentPageNumber - 1);
      view.div.classList.add("pdf-page");
      // PDF.js' page-width preset includes container padding. Use the same
      // content box as the reader and let the viewer perform all zoom work.
      const width = container.clientWidth - 2 * parseFloat(getComputedStyle(container).paddingLeft);
      const scale = width * levels[zoom] * view.scale / view.width;
      if (Math.abs(scale - viewer.currentScale) > 1e-8) viewer.currentScale = scale;
      sync();
    }
    navigate.current = (page, nextZoom) => {
      if (!viewer.pagesCount || !Number.isInteger(page)) return;
      zoom = nextZoom;
      const next = Math.min(viewer.pagesCount, Math.max(1, page));
      if (viewer.currentPageNumber !== next) {
        viewer.currentPageNumber = next;
        container.scrollTop = 0;
      }
      resize();
      setNumber(next);
      setLevel(zoom);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    eventBus.on("pagesinit", () => {
      setTotal(viewer.pagesCount);
      resize();
    }, { signal });

    async function open() {
      if (file.size > 64 * 1024 * 1024) throw new Error("Size limit");
      const data = await file.arrayBuffer();
      if (signal.aborted) return;
      task = getDocument({
        data, verbosity: VerbosityLevel.ERRORS, enableXfa: false, useWorkerFetch: false,
        useWasm: false, disableWorkerRendering: true, maxImageSize: 24_000_000,
        canvasMaxAreaInBytes: 40_000_000,
      });
      const pdf = await task.promise;
      if (signal.aborted) return;
      viewer.setDocument(pdf);
      await viewer.pagesPromise;
    }
    void open().catch(() => { if (!signal.aborted) setFailed(true); });
    return () => {
      observer.disconnect();
      lifetime.abort();
      viewer.setDocument(null);
      void viewer.l10n?.destroy();
      void task?.destroy().catch(() => {});
      modal.close();
    };
  }, [file]);

  return <dialog className="pdf-reader" ref={dialog} aria-label="PDF reader"
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <header>
      <button aria-label="Close PDF" onClick={onClose}>×</button>
      <strong>{file.name}</strong>
      <div className="pdf-pages">
        <button aria-label="Previous page" disabled={number <= 1} onClick={() => navigate.current(number - 1, level)}>←</button>
        <input aria-label="Page number" key={number} defaultValue={number} inputMode="numeric"
          onFocus={event => event.currentTarget.select()}
          onBlur={event => {
            const target = Number(event.currentTarget.value.trim() || number);
            event.currentTarget.value = String(number);
            navigate.current(target, level);
          }}
          onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} />
        <span>of {total}</span>
        <button aria-label="Next page" disabled={number >= total} onClick={() => navigate.current(number + 1, level)}>→</button>
      </div>
      <div className="pdf-zoom">
        <button aria-label="Zoom out" disabled={!level} onClick={() => navigate.current(number, level - 1)}>−</button>
        <button aria-label="Fit to width" onClick={() => navigate.current(number, fit)}>{level === fit ? "Fit width" : levels[level] * 100 + "%"}</button>
        <button aria-label="Zoom in" disabled={level === levels.length - 1} onClick={() => navigate.current(number, level + 1)}>+</button>
      </div>
    </header>
    <div className="pdf-scroll" role="region" aria-label={"Page " + number} tabIndex={0} ref={pane}>
      <div className="pdfViewer" />
    </div>
    {failed && <p role="alert">Couldn’t display this PDF.</p>}
  </dialog>;
}
