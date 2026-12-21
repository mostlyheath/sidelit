import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";

type Destination = string | unknown[];
type Place = { page: number; x: number; y: number };
export const PdfLinkContext = createContext<(dest: Destination) => void>(() => {});

// WebKit truncates scroll coordinates. Undo floating-point noise from
// page fractions without losing genuine subpixel offsets on zoomed pages.
export function scrollCoordinate(value: number) {
  const pixel = Math.round(value);
  return Math.abs(value - pixel) < 1e-7 ? pixel : value;
}

async function internalLinks(source: PDFPageProxy) {
  const viewport = source.getViewport({ scale: 1 });
  const links: { dest: Destination; left: string; top: string; width: string; height: string }[] = [];
  // Never mount a PDF.js annotation layer. Only take bounded page rectangles
  // and internal destinations. No URLs, file actions, HTML, scripts or forms.
  for (const link of await source.getAnnotations({ intent: "display" })) {
    if (links.length >= 256) break;
    if (link.subtype !== "Link" || link.url || link.unsafeUrl || link.action || link.actions || link.attachment ||
        link.setOCGState || link.hidden || link.noView || link.hasJSActions ||
        !(typeof link.dest === "string" || Array.isArray(link.dest)) ||
        !Array.isArray(link.rect) || link.rect.length !== 4 || !link.rect.every(Number.isFinite)) continue;
    const [x, y] = viewport.convertToViewportPoint(link.rect[0], link.rect[1]);
    const [u, v] = viewport.convertToViewportPoint(link.rect[2], link.rect[3]);
    const left = Math.max(0, Math.min(x, u)), top = Math.max(0, Math.min(y, v));
    const w = Math.min(viewport.width, Math.max(x, u)) - left;
    const h = Math.min(viewport.height, Math.max(y, v)) - top;
    if (!(w > 0 && h > 0)) continue;
    links.push({ dest: link.dest, left: left / viewport.width * 100 + "%", top: top / viewport.height * 100 + "%",
      width: w / viewport.width * 100 + "%", height: h / viewport.height * 100 + "%" });
  }
  return links;
}

export function PdfLinks({ source }: { source: PDFPageProxy }) {
  const follow = useContext(PdfLinkContext);
  const [links, setLinks] = useState<Awaited<ReturnType<typeof internalLinks>>>([]);
  useEffect(() => {
    let active = true;
    void internalLinks(source).then(value => { if (active && value.length) setLinks(value); }, () => {});
    return () => { active = false; };
  }, [source]);
  return <>{links.map(({ dest, ...style }, i) => <button className="pdf-reference" key={i} style={style}
    aria-label={"Follow reference " + (i + 1) + " on page " + source.pageNumber} title="Follow reference"
    onClick={() => follow(dest)} />)}</>;
}

export async function destination(doc: PDFDocumentProxy, dest: Destination) {
  const target = typeof dest === "string" ? await doc.getDestination(dest) : dest;
  if (!Array.isArray(target) || !target.length) return;
  const [ref, kind, left, top] = target;
  const index = Number.isInteger(ref) ? ref : ref && await doc.getPageIndex(ref);
  if (!Number.isInteger(index) || index < 0 || index >= doc.numPages) return;
  const place: Place = { page: index + 1, x: 0, y: 0 };
  const y = kind?.name === "XYZ" ? top : ["FitH", "FitBH"].includes(kind?.name) ? left : undefined;
  if (Number.isFinite(y)) {
    const viewport = (await doc.getPage(place.page)).getViewport({ scale: 1 });
    const [vx, vy] = viewport.convertToViewportPoint(kind.name === "XYZ" && Number.isFinite(left) ? left : viewport.viewBox[0], y);
    place.x = Math.max(0, Math.min(1, vx / viewport.width));
    place.y = Math.max(0, Math.min(1, vy / viewport.height));
  }
  return place;
}

function capture(root: HTMLElement, page: number): Place | undefined {
  const view = root.querySelector(".pdf-scroll");
  const box = root.querySelector('.pdf-page[data-page="' + page + '"]')?.getBoundingClientRect();
  if (!view || !box?.width || !box.height) return;
  const bounds = view.getBoundingClientRect();
  return { page, x: (bounds.left - box.left) / box.width, y: (bounds.top - box.top) / box.height };
}

export function usePdfTrail(doc: PDFDocumentProxy | undefined, frame: RefObject<HTMLElement | null>,
  page: number, jump: number, go: (page: number) => void) {
  const [trail, setTrail] = useState<Place[]>([]);
  const [failed, setFailed] = useState(false);
  const ticket = useRef(0);
  const pending = useRef<Place>(undefined);
  useLayoutEffect(() => {
    setTrail([]);
    return () => { pending.current = undefined; };
  }, [doc]);
  useLayoutEffect(() => {
    setFailed(false);
    const root = frame.current!;
    const place = pending.current;
    pending.current = undefined;
    let observer: MutationObserver | undefined;
    if (place && place.page === page) {
      // Wait for the destination's raster and real dimensions, including
      // after a mixed-size page displaces estimates in continuous mode.
      const restore = () => {
        const paper = root.querySelector('.pdf-page[data-page="' + page + '"]');
        const view = root.querySelector(".pdf-scroll");
        if (!view || !paper?.querySelector("canvas")) return;
        const bounds = view.getBoundingClientRect(), box = paper.getBoundingClientRect();
        if (!box.height) return;
        observer?.disconnect();
        view.scrollBy(scrollCoordinate(box.left - bounds.left + place.x * box.width),
          scrollCoordinate(box.top - bounds.top + place.y * box.height));
      };
      observer = new MutationObserver(restore);
      observer.observe(root, { subtree: true, childList: true });
      restore();
    }
    return () => { observer?.disconnect(); ticket.current++; };
  }, [doc, page, jump, frame]);
  function visit(place: Place) {
    pending.current = place;
    go(place.page);
    frame.current?.focus({ preventScroll: true });
  }
  async function follow(dest: Destination) {
    if (!doc || !frame.current) return;
    const origin = capture(frame.current, page);
    const sequence = ++ticket.current;
    const place = await destination(doc, dest).catch(() => undefined);
    if (sequence !== ticket.current) return;
    if (!origin || !place) { setFailed(true); return; }
    setTrail(old => [...old.slice(-31), origin]);
    visit(place);
  }
  function back() {
    if (!trail.length) return;
    ticket.current++;
    setTrail(old => old.slice(0, -1));
    visit(trail[trail.length - 1]);
  }
  return { follow, back, previous: trail.at(-1)?.page, failed };
}
