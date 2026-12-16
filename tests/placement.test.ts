import { describe, expect, it } from 'vitest';
import { paneBounds, placeActions } from '../src/placement';

const bounds = { top: 90, bottom: 770, left: 12, right: 1168 };
const size = { width: 230, height: 34 };
const overlaps = (a: { left: number; top: number }, r: { x: number; y: number; width: number; height: number }) =>
  a.left < r.x + r.width && a.left + size.width > r.x && a.top < r.y + r.height && a.top + size.height > r.y;

describe('selection actions placement', () => {
  it('sits above the selection when there is room', () => {
    const rect = { x: 300, y: 400, width: 200, height: 20 };
    const at = placeActions(rect, size, bounds);
    expect(at.side).toBe('above'); expect(at.top).toBe(400 - 34 - 8); expect(overlaps(at, rect)).toBe(false);
  });
  it('sits below it near the top of the pane, and never over the text', () => {
    const rect = { x: 300, y: 100, width: 200, height: 20 };
    const at = placeActions(rect, size, bounds);
    expect(at.side).toBe('below'); expect(at.top).toBe(128); expect(overlaps(at, rect)).toBe(false);
  });
  it('uses the other side when the formatting toolbar flips', () => {
    const rect = { x: 300, y: 400, width: 200, height: 20 };
    const toolbar = { x: 280, y: 346, width: 240, height: 44 };
    expect(placeActions(rect, size, bounds, toolbar).side).toBe('below');
    expect(placeActions(rect, size, bounds, { ...toolbar, y: 430 }).side).toBe('above');
  });
  it('stacks the menus inside the pane at the top and bottom edges', () => {
    const rect = { x: 300, y: 100, width: 200, height: 20 };
    const toolbar = { x: 280, y: 130, width: 240, height: 44 };
    const nearTop = placeActions(rect, size, bounds, toolbar);
    expect(nearTop.top).toBeGreaterThan(toolbar.y + toolbar.height);
    expect(nearTop.top + size.height).toBeLessThanOrEqual(bounds.bottom);
    const nearBottom = placeActions({ ...rect, y: 740 }, size, bounds, { ...toolbar, y: 686 });
    expect(nearBottom.top + size.height).toBeLessThan(686);
    expect(nearBottom.top).toBeGreaterThanOrEqual(bounds.top);
  });
  it('stays inside the window sideways', () => {
    expect(placeActions({ x: 1150, y: 400, width: 10, height: 20 }, size, bounds).left).toBe(1168 - 230);
    expect(placeActions({ x: -50, y: 400, width: 10, height: 20 }, size, bounds).left).toBe(12);
  });
  it('goes below the end of a selection that fills the pane, held inside its bottom edge, not over its first lines', () => {
    const rect = { x: 300, y: 92, width: 400, height: 670 };
    const at = placeActions(rect, size, bounds);
    expect(at.side).toBe('below');
    expect(at.top).toBe(770 - 34);
    expect(at.top).toBeGreaterThan(rect.y + rect.height / 2);
  });
  it('stays inside the pane that owns the selection, not the window', () => {
    // 720 by 480, MDX stacked: Source above, Preview below.
    const source = { x: 8, y: 96, width: 700, height: 176 }, preview = { x: 8, y: 272, width: 700, height: 176 };
    const rect = { x: 100, y: 280, width: 120, height: 16 };
    const inPreview = paneBounds([source, preview], rect, bounds);
    expect(inPreview.top).toBeGreaterThanOrEqual(preview.y);
    const at = placeActions(rect, size, inPreview);
    expect(at.side).toBe('below');
    expect(at.top).toBeGreaterThanOrEqual(preview.y);
    expect(at.top + size.height).toBeLessThanOrEqual(preview.y + preview.height);
    // Nothing owns it: the window bounds hold.
    expect(paneBounds([source, preview], { x: 100, y: 20, width: 10, height: 10 }, bounds)).toEqual(bounds);
    expect(paneBounds([], undefined, bounds)).toEqual(bounds);
  });
});
