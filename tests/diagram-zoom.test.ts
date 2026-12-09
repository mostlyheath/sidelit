import { describe, expect, it } from 'vitest';
import { FIT_CAP, MAX_ZOOM, MIN_ZOOM, PAD, clampZoom, fitZoom, naturalSize, percent, scrollAfter } from '../src/diagram-zoom';

const svg = (attributes: { viewBox?: string; width?: string; height?: string }) => ({ getAttribute: (name: string) => (attributes as Record<string, string | undefined>)[name] ?? null });

describe('the expanded diagram', () => {
  it('reads the drawing\'s own size from its viewBox, then its width and height', () => {
    expect(naturalSize(svg({ viewBox: '0 0 241 64', width: '10', height: '10' }))).toEqual({ width: 241, height: 64 });
    expect(naturalSize(svg({ viewBox: '0,0,300,120' }))).toEqual({ width: 300, height: 120 });
    expect(naturalSize(svg({ width: '120', height: '80' }))).toEqual({ width: 120, height: 80 });
    for (const bad of [{}, { viewBox: '0 0 0 64' }, { viewBox: '0 0 x y' }, { width: '100%', height: '80' }, { viewBox: '0 0 -5 5' }])
      expect(naturalSize(svg(bad))).toBeUndefined();
  });
  it('opens with the whole drawing in the pane, and never blows a small one up past the cap', () => {
    const pane = { width: 1000 + 2 * PAD, height: 500 + 2 * PAD };
    expect(fitZoom({ width: 2000, height: 100 }, pane)).toBe(0.5);
    expect(fitZoom({ width: 100, height: 2000 }, pane)).toBe(0.25);
    expect(fitZoom({ width: 100, height: 50 }, pane)).toBe(FIT_CAP);
    // A pane with no size yet, or a drawing far too large, stays inside the range.
    expect(fitZoom({ width: 100, height: 50 }, { width: 0, height: 0 })).toBe(MIN_ZOOM);
    expect(fitZoom({ width: 1e9, height: 1 }, pane)).toBe(MIN_ZOOM);
  });
  it('holds zoom to its range', () => {
    expect(clampZoom(100)).toBe(MAX_ZOOM);
    expect(clampZoom(0)).toBe(MIN_ZOOM);
    expect(clampZoom(-3)).toBe(MIN_ZOOM);
    expect(clampZoom(NaN)).toBe(1);
    expect(clampZoom(1.5)).toBe(1.5);
    expect(percent(0.826)).toBe('83%');
  });
  it('keeps the point under the pointer where it is while zooming', () => {
    // Where a point of the drawing lands in the pane, as the page lays it out: centered when it fits, scrolled when not.
    const lead = (pane: number, drawing: number, zoom: number) => Math.max(0, (pane - drawing * zoom - 2 * PAD) / 2) + PAD;
    const shown = (at: number, scroll: number, pane: number, drawing: number, zoom: number) => at * zoom + lead(pane, drawing, zoom) - scroll;
    for (const [pane, drawing, from, to, scroll, point] of [
      [800, 2000, 1, 2, 300, 250], [800, 2000, 2, 1, 900, 640], [800, 2000, 1, 1.25, 0, 400], [800, 300, 3, 4, 50, 100], [600, 1500, 0.5, 3, 40, 599],
    ]) {
      const at = (scroll + point - lead(pane, drawing, from)) / from;
      expect(shown(at, scrollAfter(scroll, point, pane, drawing, from, to), pane, drawing, to)).toBeCloseTo(point, 6);
    }
    // Zooming out until the drawing fits leaves nothing to scroll.
    expect(scrollAfter(500, 100, 800, 2000, 1, 0.1)).toBe(0);
  });
});
