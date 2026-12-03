import { describe, expect, it } from 'vitest';
import { placeActions } from '../src/placement';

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
  it('stays inside the window sideways', () => {
    expect(placeActions({ x: 1150, y: 400, width: 10, height: 20 }, size, bounds).left).toBe(1168 - 230);
    expect(placeActions({ x: -50, y: 400, width: 10, height: 20 }, size, bounds).left).toBe(12);
  });
});
