export interface Box { x: number; y: number; width: number; height: number }
export interface Bounds { top: number; bottom: number; left: number; right: number }

// Where the selection actions go: above the selection when there is room, below it when there is not,
// and never over it. Pure, so it can be checked without a layout engine.
export function placeActions(rect: Box | undefined, size: { width: number; height: number }, bounds: Bounds, gap = 8): { left: number; top: number; side: 'above' | 'below' } {
  const r = rect ?? { x: bounds.left, y: bounds.top, width: 0, height: 0 };
  const left = Math.max(bounds.left, Math.min(bounds.right - size.width, r.x));
  const above = r.y - size.height - gap, below = r.y + r.height + gap;
  if (above >= bounds.top) return { left, top: above, side: 'above' };
  if (below + size.height <= bounds.bottom) return { left, top: below, side: 'below' };
  // A selection that fills the pane has no free edge. Go below the end of the selection, held inside the pane's
  // bottom edge: that covers the last lines, not the first, which are what the person was reading from.
  return { left, top: Math.max(bounds.top, Math.min(below, bounds.bottom - size.height)), side: 'below' };
}

/** The pane that owns a selection: the smallest one holding its centre, else `fallback`, inset so the actions never touch an edge. */
export function paneBounds(panes: Box[], rect: Box | undefined, fallback: Bounds, inset = 4): Bounds {
  const at = rect ? { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 } : undefined;
  const owner = at && panes
    .filter(pane => at.x >= pane.x && at.x <= pane.x + pane.width && at.y >= pane.y && at.y <= pane.y + pane.height)
    .sort((a, b) => a.width * a.height - b.width * b.height)[0];
  if (!owner) return fallback;
  return { top: owner.y + inset, bottom: owner.y + owner.height - inset, left: owner.x + inset * 3, right: owner.x + owner.width - inset * 3 };
}
