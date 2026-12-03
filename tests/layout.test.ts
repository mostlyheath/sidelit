import { describe, expect, it } from 'vitest';
import { columnWidth, initialSidebar, sidebarOpened, sidebarResized, sidebarShown, sidebarToggled } from '../src/layout';

describe('the column beside the document', () => {
  it('is an overlay under 1000', () => {
    expect(columnWidth(999, 0, 420)).toBeUndefined();
    expect(columnWidth(720, 0, 420)).toBeUndefined();
  });
  it('never leaves the document under 420 or takes less than 360', () => {
    for (const window of [1000, 1100, 1180, 1400, 1920]) for (const sidebar of [0, 241, 441]) for (const preferred of [420, 480]) {
      const width = columnWidth(window, sidebar, preferred);
      if (width === undefined) continue;
      expect(width).toBeGreaterThanOrEqual(360);
      expect(width).toBeLessThanOrEqual(preferred);
      expect(window - sidebar - 24 - width).toBeGreaterThanOrEqual(420);
    }
  });
  it('is a column at 1000 with the sidebar closed, and at 1180 with it open', () => {
    expect(columnWidth(1000, 0, 420)).toBe(420);
    expect(columnWidth(1180, 241, 420)).toBe(420);
  });
  it('falls back to the overlay when the sidebar leaves no room for both', () => {
    expect(columnWidth(1000, 241, 420)).toBeUndefined();
  });
});

describe('the sidebar and the window', () => {
  it('closes when the window narrows under 860 and comes back when it widens', () => {
    let state = initialSidebar(1180);
    expect(sidebarShown(state)).toBe(true);
    state = sidebarResized(state, 859);
    expect(sidebarShown(state)).toBe(false);
    state = sidebarResized(state, 700);
    expect(sidebarShown(state)).toBe(false);
    state = sidebarResized(state, 860);
    expect(sidebarShown(state)).toBe(true);
  });
  it('does not reopen a sidebar the person closed', () => {
    let state = sidebarToggled(initialSidebar(1180));
    expect(sidebarShown(state)).toBe(false);
    state = sidebarResized(sidebarResized(state, 700), 1180);
    expect(sidebarShown(state)).toBe(false);
  });
  it('lets the person open it while narrow, and keeps it open', () => {
    let state = sidebarResized(initialSidebar(1180), 700);
    state = sidebarToggled(state);
    expect(sidebarShown(state)).toBe(true);
    state = sidebarResized(state, 720);
    expect(sidebarShown(state)).toBe(true);
    state = sidebarToggled(state);
    expect(sidebarShown(sidebarResized(state, 1180))).toBe(false);
  });
  it('starts closed in a narrow window, opens by choice, and returns when the window widens', () => {
    const narrow = initialSidebar(720);
    expect(sidebarShown(narrow)).toBe(false);
    expect(sidebarShown(sidebarToggled(narrow))).toBe(true);
    expect(sidebarShown(sidebarResized(narrow, 1180))).toBe(true);
  });
  it('opening a folder keeps a narrow window\'s sidebar shut, and reopens one the person closed', () => {
    expect(sidebarShown(sidebarOpened(initialSidebar(720)))).toBe(false);
    expect(sidebarShown(sidebarResized(sidebarOpened(initialSidebar(720)), 1180))).toBe(true);
    expect(sidebarShown(sidebarOpened(sidebarToggled(initialSidebar(1180))))).toBe(true);
  });
});
