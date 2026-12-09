// The arithmetic of the expanded diagram (src/DiagramView.tsx): how large it opens, how far it zooms, and where the
// pane scrolls so the point under the pointer stays under it.

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 8;
/** One press of Zoom In or Zoom Out. */
export const STEP = 1.25;
/** A small diagram is not blown up to fill the window when it opens. */
export const FIT_CAP = 2;
/** The space kept around the drawing, in CSS pixels on each side. */
export const PAD = 24;

export interface Size { width: number; height: number }

export const clampZoom = (zoom: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number.isFinite(zoom) ? zoom : 1));

/** The drawing's own size, at which its text is the document's size: its `viewBox`, or its `width` and `height`. */
export function naturalSize(svg: { getAttribute(name: string): string | null }): Size | undefined {
  const box = (svg.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  const [width, height] = box.length === 4 ? [box[2], box[3]] : [Number(svg.getAttribute("width")), Number(svg.getAttribute("height"))];
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 ? { width, height } : undefined;
}

/** The largest zoom that shows the whole drawing in the pane, up to `FIT_CAP`. */
export function fitZoom(drawing: Size, pane: Size): number {
  const room = { width: Math.max(1, pane.width - 2 * PAD), height: Math.max(1, pane.height - 2 * PAD) };
  return clampZoom(Math.min(room.width / drawing.width, room.height / drawing.height, FIT_CAP));
}

// The drawing sits in the middle of a pane it does not fill, and scrolls in one it does.
const lead = (pane: number, drawing: number, zoom: number) => Math.max(0, (pane - drawing * zoom - 2 * PAD) / 2) + PAD;

/**
 * Where one axis of the pane scrolls after a zoom from `from` to `to`, so the part of the drawing at `point`
 * (measured from the pane's edge) is still there, as far as the pane can scroll.
 */
export function scrollAfter(scroll: number, point: number, pane: number, drawing: number, from: number, to: number): number {
  const at = (scroll + point - lead(pane, drawing, from)) / from;
  const most = Math.max(0, drawing * to + 2 * PAD - pane);
  return Math.min(most, Math.max(0, at * to + lead(pane, drawing, to) - point));
}

export const percent = (zoom: number) => `${Math.round(zoom * 100)}%`;
