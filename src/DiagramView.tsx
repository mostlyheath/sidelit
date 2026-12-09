import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Dialog from "./Dialog";
import Icon from "./Icon";
import { MAX_ZOOM, MIN_ZOOM, PAD, STEP, clampZoom, fitZoom, naturalSize, percent, scrollAfter } from "./diagram-zoom";

// A diagram from the page, larger: zoom and pan over the whole window. `drawing` is a copy of the drawing Read already
// shows, made node by node from the sanitized page, so nothing of the document is parsed or drawn again here. It is
// reader state: it never reaches the document, and it shows the diagram as it was when it was opened.
export default function DiagramView({ drawing, from, onClose }: {
  drawing: SVGSVGElement;
  // The button that opened it, which has the focus again afterwards. WebKit does not focus a button on a click, so
  // the dialog's own way back would not find it.
  from?: HTMLElement;
  onClose: () => void;
}) {
  const pane = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const natural = useMemo(() => naturalSize(drawing) ?? { width: 600, height: 400 }, [drawing]);
  // The element holds the size; this is the number shown, and the last one applied.
  const [zoom, setZoom] = useState(1);
  const current = useRef(1);

  // `point` is the place in the pane that stays still: the pointer, or the middle.
  const zoomTo = (next: number, point?: { x: number; y: number }) => {
    const box = pane.current;
    if (!box) return;
    const to = clampZoom(next);
    const from = current.current;
    const at = point ?? { x: box.clientWidth / 2, y: box.clientHeight / 2 };
    const left = scrollAfter(box.scrollLeft, at.x, box.clientWidth, natural.width, from, to);
    const top = scrollAfter(box.scrollTop, at.y, box.clientHeight, natural.height, from, to);
    drawing.style.width = `${natural.width * to}px`;
    drawing.style.height = `${natural.height * to}px`;
    box.scrollLeft = left;
    box.scrollTop = top;
    current.current = to;
    setZoom(to);
  };
  const fit = () => { const box = pane.current; if (box) zoomTo(fitZoom(natural, { width: box.clientWidth, height: box.clientHeight })); };
  const act = useRef({ zoomTo, fit });
  act.current = { zoomTo, fit };

  useLayoutEffect(() => {
    drawing.style.maxWidth = "none";
    drawing.style.display = "block";
    stage.current!.append(drawing);
    return () => drawing.remove();
  }, [drawing]);
  // The pane has a size only once the dialog is shown, which Dialog does in its own effect, before this one.
  const [fitted, setFitted] = useState(false);
  // Once the dialog has closed and put the focus where it found it.
  useEffect(() => () => { queueMicrotask(() => { if (from?.isConnected) from.focus({ preventScroll: true }); }); }, [from]);
  // The pane takes the focus, so the arrow keys scroll it from the start.
  useEffect(() => { act.current.fit(); setFitted(true); pane.current?.focus(); }, [drawing]);

  // Pinch and Control- or Command-scroll zoom about the pointer; these listeners must be able to cancel the event.
  useEffect(() => {
    const box = pane.current!;
    const within = (event: { clientX: number; clientY: number }) => {
      const rect = box.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const delta = Math.max(-50, Math.min(50, event.deltaY));
      act.current.zoomTo(current.current * Math.exp(-delta * 0.01), within(event));
    };
    // WebKit reports a trackpad pinch as gesture events, with the scale since the pinch began.
    let began = 1;
    const start = (event: Event) => { event.preventDefault(); began = current.current; };
    const change = (event: Event) => {
      event.preventDefault();
      const gesture = event as Event & { scale?: number; clientX: number; clientY: number };
      if (typeof gesture.scale === "number") act.current.zoomTo(began * gesture.scale, within(gesture));
    };
    box.addEventListener("wheel", wheel, { passive: false });
    box.addEventListener("gesturestart", start);
    box.addEventListener("gesturechange", change);
    return () => {
      box.removeEventListener("wheel", wheel);
      box.removeEventListener("gesturestart", start);
      box.removeEventListener("gesturechange", change);
    };
  }, []);

  const drag = useRef<{ x: number; y: number; left: number; top: number }>(undefined);
  const [dragging, setDragging] = useState(false);

  return <Dialog title="Diagram" hideTitle onClose={onClose} className="diagram-view">
    <div className="diagram-view-body" onKeyDown={(event) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const box = pane.current!;
      const pan = { ArrowLeft: [-80, 0], ArrowRight: [80, 0], ArrowUp: [0, -80], ArrowDown: [0, 80] }[event.key];
      if (pan) box.scrollBy(pan[0], pan[1]);
      else if (event.key === "+" || event.key === "=") zoomTo(current.current * STEP);
      else if (event.key === "-" || event.key === "_") zoomTo(current.current / STEP);
      else if (event.key === "0") fit();
      else if (event.key === "1") zoomTo(1);
      else return;
      event.preventDefault();
    }}>
      <div className="diagram-view-bar">
        <button className="icon-button" aria-label="Zoom out" title="Zoom out (−)" disabled={zoom <= MIN_ZOOM} onClick={() => zoomTo(current.current / STEP)}><Icon type="minus" /></button>
        <output className="diagram-view-zoom" aria-live="polite" aria-label="Zoom">{percent(zoom)}</output>
        <button className="icon-button" aria-label="Zoom in" title="Zoom in (+)" disabled={zoom >= MAX_ZOOM} onClick={() => zoomTo(current.current * STEP)}><Icon type="plus" /></button>
        <button title="Show the whole diagram (0)" onClick={fit}>Fit</button>
        <button title="The size it has in the document (1)" onClick={() => zoomTo(1)}>Actual size</button>
        <span className="diagram-view-space" />
        <button className="icon-button" aria-label="Close" title="Close (Esc)" onClick={onClose}><Icon type="close" /></button>
      </div>
      <div ref={pane} className={"diagram-view-pane" + (dragging ? " dragging" : "")} tabIndex={0} role="region" aria-label="Diagram"
        onPointerDown={(event) => {
          if (event.button !== 0 || event.pointerType !== "mouse") return;
          const box = event.currentTarget;
          // A press on a scroll bar is the scroll bar's.
          const rect = box.getBoundingClientRect();
          if (event.clientX - rect.left >= box.clientWidth || event.clientY - rect.top >= box.clientHeight) return;
          drag.current = { x: event.clientX, y: event.clientY, left: box.scrollLeft, top: box.scrollTop };
          box.setPointerCapture(event.pointerId);
          setDragging(true);
        }}
        onPointerMove={(event) => {
          const from = drag.current;
          if (!from) return;
          event.currentTarget.scrollLeft = from.left - (event.clientX - from.x);
          event.currentTarget.scrollTop = from.top - (event.clientY - from.y);
        }}
        onPointerUp={() => { drag.current = undefined; setDragging(false); }}
        onPointerCancel={() => { drag.current = undefined; setDragging(false); }}>
        <div ref={stage} className="diagram-view-stage" style={{ padding: PAD, visibility: fitted ? undefined : "hidden" }} />
      </div>
    </div>
  </Dialog>;
}
