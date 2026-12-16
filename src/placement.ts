export interface Box { x: number; y: number; width: number; height: number }
export interface Bounds { top: number; bottom: number; left: number; right: number }

// Prefer a free edge of the selection. Near the pane edges the two menus may need to stack.
export function placeActions(rect: Box | undefined, size: { width: number; height: number }, bounds: Bounds, toolbar?: Box): { left: number; top: number; side: 'above' | 'below' } {
  const gap = 8;
  const r = rect ?? { x: bounds.left, y: bounds.top, width: 0, height: 0 };
  const left = Math.max(bounds.left, Math.min(bounds.right - size.width, r.x));
  const above = r.y - size.height - gap, below = r.y + r.height + gap;
  const bottom = bounds.bottom - size.height;
  const fits = (y: number) => y >= bounds.top && y <= bottom;
  const clear = (y: number) => !toolbar || left >= toolbar.x + toolbar.width + gap || left + size.width + gap <= toolbar.x ||
    y >= toolbar.y + toolbar.height + gap || y + size.height + gap <= toolbar.y;
  if (fits(above) && clear(above)) return { left, top: above, side: 'above' };
  if (fits(below) && clear(below)) return { left, top: below, side: 'below' };
  if (toolbar) {
    const over = toolbar.y - size.height - gap, under = toolbar.y + toolbar.height + gap;
    if (over <= above && fits(over)) return { left, top: over, side: 'above' };
    if (under >= below && fits(under)) return { left, top: under, side: 'below' };
  }
  // A selection filling the pane has no free edge. Preserve the first lines when possible.
  const top = Math.max(bounds.top, Math.min(below, bottom));
  if (toolbar && !clear(top)) return { left, top: Math.max(bounds.top, toolbar.y - size.height - gap), side: 'above' };
  return { left, top, side: 'below' };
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
