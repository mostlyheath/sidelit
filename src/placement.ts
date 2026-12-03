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
  // A selection that fills the pane has no free edge: sit at the top of the pane, as near as possible.
  return { left, top: Math.max(bounds.top, Math.min(above, bounds.bottom - size.height)), side: 'above' };
}
