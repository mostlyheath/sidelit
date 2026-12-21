// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The whole app, mounted against a mocked backend. The editors and the composer are stubs that count how
// often they mount, so a refactor that gives one a new identity (or a new key) shows up as a second mount.
const stubs = globalThis as unknown as { __mounts: Record<string, number>; __events: Record<string, (event: { payload?: unknown }) => void>; __props: Record<string, any>; __source: boolean; __first: boolean };

vi.mock('@tauri-apps/api/event', () => ({
  listen: async (name: string, callback: (event: { payload?: unknown }) => void) => { stubs.__events[name] = callback; return () => {}; },
}));
vi.mock('../src/Rich', async () => {
  const { useEffect } = await import('react');
  return {
    default: (props: any) => { stubs.__props.rich = props; useEffect(() => { stubs.__mounts.rich++; return () => { stubs.__mounts.richGone++; }; }, []); return <div className="stub-rich" />; },
    disposeRich: () => {},
  };
});
vi.mock('../src/Source', async () => {
  const { useEffect } = await import('react');
  return {
    default: (props: any) => { stubs.__props.source = props; useEffect(() => { stubs.__mounts.source++; return () => { stubs.__mounts.sourceGone++; }; }, []); return <div className="stub-source" />; },
    disposeSource: () => {},
  };
});
// Typing into the composer is a real change of the request, so the toolbar's mark follows it.
vi.mock('../src/FeedbackComposer', async () => {
  const { useEffect } = await import('react');
  return {
    default: (props: any) => { stubs.__props.composer = props; useEffect(() => { stubs.__mounts.composer++; return () => { stubs.__mounts.composerGone++; }; }, []); return <button className="stub-type" onClick={() => props.onChange({ instruction: 'Please tighten this.' })}>type</button>; },
  };
});
vi.mock('../src/ReviewPanel', () => ({ default: () => null }));
// Counted, so a test can say when the app worked out the changes and the outline.
vi.mock('../src/changes', async (original) => { const real = await original<typeof import('../src/changes')>(); return { ...real, computeChanges: vi.fn(real.computeChanges), draftChanges: vi.fn(real.draftChanges) }; });
vi.mock('../src/headings', async (original) => { const real = await original<typeof import('../src/headings')>(); return { ...real, headings: vi.fn(real.headings) }; });
vi.mock('../src/api', () => {
  const calls: Record<string, unknown> = {
    recoveryStatus: { enabled: false, available: false, savedAt: 0, count: 0, dirty: 0 },
    open: { path: '/work/notes.md', parent: '/work', snapshot: { text: '# Notes\n\nSome words.\n\nStays the same.\n', hash: 'h1' } },
    list: [],
    gitStatus: { files: [], incomplete: false },
    loadReview: { version: 1, notes: [] },
    agentTargets: [],
    rexPreference: { active: true, enabled: true },
    remoteMachines: { rex: true, machines: [], ssh: [], shadowed: [] },
    remoteConnect: { machine: 'arthur', state: 'connected', version: '1.0.4' },
    remoteWaiting: [],
    checkUpdate: null,
    systemFonts: { version: 1, families: ["Georgia", "Menlo"], fixed: ["Menlo"] },
    loadBaseline: null,
  };
  // Replies a test can change, such as what a read of the file finds.
  (globalThis as any).__calls = calls;
  const made: Record<string, unknown> = {};
  const api = new Proxy(made, {
    get: (_, name: string) => made[name] ??= name === 'ready'
      ? vi.fn(async () => { const out = stubs.__first ? [{ path: '/work/notes.md', directory: false, source: stubs.__source, stops: [], append: false }] : []; stubs.__first = false; return out; })
      : vi.fn(async () => calls[name]),
  });
  return { api };
});

const store = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), clear: () => store.clear() });
let root: Root | undefined;
afterEach(async () => { await act(async () => root?.unmount()); document.body.replaceChildren(); root = undefined; localStorage.clear(); });
// The first import of the app reads and transforms every module it is made of, which on a busy machine took the
// first test past its time while the same test for the other editor took a tenth of it. It is done here, once, so
// each test is timed for what it mounts and does; `boot` resets the modules, and they load again from what was read.
beforeAll(async () => { await import('../src/App'); }, 120_000);

const settle = async () => {
  for (let i = 0; i < 6; i++) await act(async () => { await (vi.isFakeTimers() ? vi.advanceTimersByTimeAsync(0) : new Promise((resolve) => setTimeout(resolve, 0))); });
};
async function boot(source: boolean) {
  // These tests exercise the editor mounts after the user opts out of direct reading.
  store.set('openMarkdownInScorro', 'false');
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  stubs.__mounts = { rich: 0, richGone: 0, source: 0, sourceGone: 0, composer: 0, composerGone: 0 };
  stubs.__events = {};
  stubs.__props = {};
  stubs.__source = source;
  stubs.__first = true;
  vi.resetModules();
  const { default: App } = await import('../src/App');
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<App />));
  await settle();
}
const run = async (action: string) => { await act(async () => stubs.__events['menu-action']({ payload: action })); await settle(); };
const click = async (selector: string) => { await act(async () => { (document.querySelector(selector) as HTMLElement).click(); }); await settle(); };
const sidebarShown = () => !!document.querySelector('aside.sidebar');

describe.each([
  ['the rich editor', false, 'rich', '.stub-rich'],
  ['the Source editor', true, 'source', '.stub-source'],
] as const)('%s', (_, source, which, selector) => {
  const mounted = () => stubs.__mounts[which];
  const gone = () => stubs.__mounts[which + 'Gone'];
  const opened = async () => {
    await boot(source);
    expect(document.querySelector(selector), 'the document opened in its editor').not.toBeNull();
    expect(mounted()).toBe(1);
  };

  it('follows the system without a preference write or a new editor', async () => {
    store.set('themePreference', 'system');
    const writes = vi.spyOn(localStorage, 'setItem');
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const match = vi.spyOn(window, 'matchMedia').mockReturnValue(media);
    try {
      await opened();
      const text = stubs.__props[which].text;
      for (const matches of [true, false]) {
        await act(async () => { media.dispatchEvent(Object.assign(new Event('change'), { matches })); });
        expect(document.documentElement.dataset.theme).toBe(matches ? 'stillwater-deep' : 'stillwater-light');
      }
      expect(stubs.__props[which].text).toBe(text);
      expect(writes.mock.calls.filter(([key]) => ['appearance', 'themePreference'].includes(key))).toEqual([]);
      expect(mounted()).toBe(1);
      expect(gone()).toBe(0);
    } finally {
      match.mockRestore();
      writes.mockRestore();
    }
  });

  it('is not remounted by a theme or font size change', async () => {
    await opened();
    const before = document.documentElement.style.getPropertyValue('--document-font-size');
    // Native menu events can arrive in one render. Neither may undo the other.
    await act(async () => {
      stubs.__events['menu-action']({ payload: 'appearance-light' });
      stubs.__events['menu-action']({ payload: 'theme-light' });
    });
    await settle();
    expect(document.documentElement.dataset.theme).toBe('light');
    const theme = document.documentElement.dataset.theme;
    await run('theme-dark');
    expect(document.documentElement.dataset.theme).toBe(theme);
    await run('appearance-dark');
    expect(document.documentElement.dataset.theme).not.toBe(theme);
    // The native window takes the theme's frame color, for the title bar.
    const { api } = await import('../src/api');
    const { themeRoles } = await import('../src/themes');
    expect(api.rememberFrame).toHaveBeenCalledWith('light', themeRoles('light').chrome, themeRoles('dark').chrome);
    expect(api.rememberFrame).toHaveBeenLastCalledWith('dark', themeRoles('light').chrome, themeRoles('dark').chrome);
    const frame = (api.setFrameColor as any).mock.calls.map((call: string[]) => call[0]);
    expect(frame.at(-1)).toBe(themeRoles(document.documentElement.dataset.theme as any).chrome);
    expect(frame).toContain(themeRoles(theme as any).chrome);
    await run('size-up');
    expect(document.documentElement.style.getPropertyValue('--document-font-size')).not.toBe(before);
    await run('size-reset');
    await run('full-width');
    expect(mounted()).toBe(1);
    expect(gone()).toBe(0);
    if (source) expect(stubs.__props.source.theme).toBe(document.documentElement.dataset.theme);
  });

  it('is not remounted by a change made in the Settings dialog', async () => {
    await opened();
    await run('settings');
    expect(document.querySelector('dialog.settings-dialog'), 'Settings is open').not.toBeNull();
    // Settings is a window of four sections (SID-109); choosing one is focusing its tab.
    const tab = (name: string) => [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((b) => b.textContent === name)!;
    const choose = async (name: string) => { await act(async () => { tab(name).focus(); }); await settle(); };
    await choose('Appearance');
    const before = document.documentElement.style.getPropertyValue('--document-font-size');
    const themes = document.querySelectorAll<HTMLSelectElement>('.settings-panel.open select');
    expect(themes).toHaveLength(2);
    for (const [index, value] of ['light', 'stillwater'].entries()) await act(async () => {
      themes[index].value = value;
      themes[index].dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(document.documentElement.dataset.theme).toBe('stillwater');
    await act(async () => { [...document.querySelectorAll<HTMLElement>('.settings-segment')].find(b => b.textContent === 'Light')!.click(); });
    expect(document.documentElement.dataset.theme).toBe('light');
    await choose('Fonts');
    await click('button[aria-label="Increase text size"]');
    expect(document.documentElement.style.getPropertyValue('--document-font-size')).not.toBe(before);
    const selects = document.querySelectorAll<HTMLSelectElement>('.settings-panel.open select');
    expect(selects).toHaveLength(3);
    for (const select of selects) await act(async () => {
      select.value = 'system';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle();
    expect(document.documentElement.style.getPropertyValue('--font-ui')).toBe('var(--font-system)');
    expect(document.documentElement.style.getPropertyValue('--font-prose')).toBe('var(--font-system)');
    if (source) expect(stubs.__props.source.fontFamily).toContain('ui-monospace');
    await choose('Appearance');
    await act(async () => { [...document.querySelectorAll<HTMLElement>('.settings-segment')].find((b) => b.textContent === 'Full width')!.click(); }); await settle();
    expect(document.documentElement.dataset.readingWidth).toBe('full');
    await act(async () => { document.querySelectorAll<HTMLElement>('.settings-check').forEach((label) => { if (label.textContent === 'Status Bar') label.querySelector<HTMLInputElement>('input')!.click(); }); }); await settle();
    expect(JSON.parse(store.get('shown')!)['status-bar']).toBe(true);
    // The Blinking caret switch (SID-109): only the root's attribute changes; no editor is remounted.
    await act(async () => { document.querySelectorAll<HTMLElement>('.settings-check').forEach((label) => { if (label.textContent === 'Blinking caret') label.querySelector<HTMLInputElement>('input')!.click(); }); }); await settle();
    expect(document.documentElement.dataset.caretBlink).toBe('solid');
    expect(store.get('caretBlink')).toBe('false');
    await act(async () => { document.querySelectorAll<HTMLElement>('.settings-check').forEach((label) => { if (label.textContent === 'Blinking caret') label.querySelector<HTMLInputElement>('input')!.click(); }); }); await settle();
    expect(document.documentElement.dataset.caretBlink).toBe('blink');
    expect(store.get('caretBlink')).toBe('true');
    // The menu changes the same value while the dialog is open.
    await run('theme-stillwater-light');
    expect(document.documentElement.dataset.theme).toBe('stillwater-light');
    expect(themes[0].value).toBe('stillwater-light');
    expect(themes[1].value).toBe('stillwater');
    expect(mounted()).toBe(1);
    expect(gone()).toBe(0);
  });

  it('checks saved families once and applies a replacement without changing the editor', async () => {
    const missing = JSON.stringify({ v: 1, choice: { family: 'Gone' } });
    store.set('uiFont', missing);
    store.set('readingFont', JSON.stringify({ v: 1, choice: { family: 'Georgia' } }));
    store.set('codeFont', JSON.stringify({ v: 1, choice: { family: 'Menlo' } }));
    const { api } = await import('../src/api');
    vi.mocked(api.systemFonts).mockClear();
    await opened();
    // Asked for after startup's own requests, not during them.
    await vi.waitFor(() => expect(api.systemFonts).toHaveBeenCalledTimes(1), { timeout: 3000 });
    await settle();
    const style = document.documentElement.style;
    expect(style.getPropertyValue('--font-ui')).toBe('var(--font-plex)');
    expect(style.getPropertyValue('--font-prose')).toContain('"Georgia"');
    expect(style.getPropertyValue('--font-mono')).toContain('"Menlo"');
    if (source) expect(stubs.__props.source.fontFamily).toBe(style.getPropertyValue('--font-mono'));
    await run('settings');
    await act(async () => { document.querySelector<HTMLElement>('[id$="-tab-fonts"]')!.focus(); });
    await settle();
    const panel = document.querySelector('.settings-panel.open')!;
    expect(panel.textContent).toContain("Gone is not installed, so Sidelit's font is used.");
    expect(store.get('uiFont')).toBe(missing);
    const font = (name: string) => {
      const label = [...panel.querySelectorAll('label')].find(item => item.textContent === name)!;
      return document.getElementById(label.htmlFor) as HTMLSelectElement;
    };
    const ui = font('Interface font'), reading = font('Editor font'), code = font('Code font');
    expect([ui.value, reading.value, code.value]).toEqual(['family:Gone', 'family:Georgia', 'family:Menlo']);
    expect([...code.options].map(option => option.text)).toEqual(['Sidelit (Inconsolata)', 'System (SF Mono)', 'Menlo']);
    await act(async () => {
      ui.value = 'family:Georgia';
      ui.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(panel.textContent).not.toContain('Gone');
    expect(style.getPropertyValue('--font-ui')).toContain('"Georgia"');
    expect(JSON.parse(store.get('uiFont')!)).toEqual({ v: 1, choice: { family: 'Georgia' } });
    expect(api.systemFonts).toHaveBeenCalledTimes(1);
    expect(mounted()).toBe(1);
    expect(gone()).toBe(0);
  });

  it('is not remounted by opening or closing the sidebar', async () => {
    await opened();
    const start = sidebarShown();
    await click('button[aria-label="Toggle sidebar"]');
    expect(sidebarShown()).toBe(!start);
    await click('button[aria-label="Toggle sidebar"]');
    expect(sidebarShown()).toBe(start);
    await run('sidebar');
    expect(sidebarShown()).toBe(!start);
    await run('sidebar');
    expect(mounted()).toBe(1);
    expect(gone()).toBe(0);
  });

  it('is not remounted by a row\'s menu in the sidebar, and nor is the tree', async () => {
    const calls = (globalThis as any).__calls;
    calls.list = [{ path: '/work/notes.md', name: 'notes.md', directory: false }];
    try {
      await opened();
      if (!sidebarShown()) await run('sidebar');
      const row = document.querySelector('aside.sidebar .tree-row') as HTMLElement;
      expect(row?.textContent).toContain('notes.md');
      await act(async () => { row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 80 })); });
      await settle();
      const item = document.querySelector('.context-menu [role="menuitem"]') as HTMLElement;
      expect(item?.textContent).toBe('Reveal in Finder');
      await act(async () => { item.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
      await settle();
      expect(document.querySelector('.context-menu')).toBeNull();
      expect(row.isConnected, 'the same row, so the tree was not remounted').toBe(true);
      expect(document.activeElement).toBe(row);
      expect(mounted()).toBe(1);
      expect(gone()).toBe(0);
    } finally {
      calls.list = [];
    }
  });

  it('is not remounted by the machine switcher, a tint, or what the sidebar shows', async () => {
    store.set('remoteMachines', JSON.stringify(['arthur']));
    await opened();
    await click('.machine-control');
    await click('.machine-menu [role="radio"]:last-child');
    await click('.machine-menu .machine-item:nth-child(2) .machine-row');
    await click('.machine-control');
    await click('.machine-menu .machine-swatch[data-tint="teal"]');
    expect(document.querySelector('.machine-control .machine-glyph')?.getAttribute('data-tint')).toBe('teal');
    await click('.machine-menu .machine-item:first-child .machine-row');
    expect(mounted()).toBe(1);
    expect(gone()).toBe(0);
  });

  it('is not remounted by a change in the toolbar, and nor is the composer', async () => {
    await opened();
    const request = () => document.querySelector('button[aria-label^="Request"]') as HTMLElement;
    expect(request().dataset.state).toBe('none');
    await click('button[aria-label^="Request"]');
    expect(request().getAttribute('aria-expanded')).toBe('true');
    expect(stubs.__mounts.composer).toBe(1);
    await click('.stub-type');
    // The mark on the button moved from none to the unsent draft's.
    expect(request().dataset.state).not.toBe('none');
    await click('button[aria-label="Toggle sidebar"]');
    await run('appearance-light');
    await run('theme-light');
    expect(mounted()).toBe(1);
    expect(gone()).toBe(0);
    expect(stubs.__mounts.composer).toBe(1);
    expect(stubs.__mounts.composerGone).toBe(0);
  });
});

// Change detection and the outline read the whole document, which is too slow for a keystroke in a large one.
// They wait for typing to pause; an action works them out again if they are behind. The pause is timed with fake
// timers, so a slow machine cannot let it pass between a keystroke and the check that nothing ran yet.
describe('work on the whole document while typing', () => {
  const OPENED = '# Notes\n\nSome words.\n\nStays the same.\n';
  const DISK = '# Notes\n\nOther words.\n\nStays the same.\n';
  let SETTLE_MS = 0;
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] }); });
  afterEach(() => { vi.useRealTimers(); delete (globalThis as any).__calls.read; });
  const pause = async () => { await act(async () => { await vi.advanceTimersByTimeAsync(SETTLE_MS + 100); }); await settle(); };
  const type = async (text: string) => { await act(async () => { stubs.__props.rich.onChange(text); }); };
  const status = () => document.querySelector('.changes-summary')?.textContent ?? '';
  const sidebar = () => document.querySelector('aside.sidebar')?.textContent ?? '';
  const button = (name: string) => [...document.querySelectorAll('button')].find((el) => el.textContent === name);
  const press = async (name: string) => {
    const found = button(name);
    expect(found, name).toBeTruthy();
    await act(async () => found!.click());
    await settle();
  };
  const counted = async () => {
    const changes = await import('../src/changes'), outline = await import('../src/headings');
    return { changes: (changes.computeChanges as any).mock.calls.length, outline: (outline.headings as any).mock.calls.length, draft: (changes.draftChanges as any).mock.calls.length };
  };
  const fromDisk = async (text: string) => {
    (globalThis as any).__calls.read = { text, hash: `h-${[...text].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) >>> 0, 7)}` };
    await act(async () => stubs.__events['disk-changed']({}));
    await settle();
    expect(stubs.__props.rich.text).toBe(text);
  };
  // A clean document that another program changed: its paragraph is marked against what was opened.
  const changed = async () => {
    await boot(false);
    ({ SETTLE_MS } = await import('../src/settled'));
    await fromDisk(DISK);
    expect(status()).toContain('1 change since you last reviewed');
  };
  // A document whose reviewed version is `base`, changed on disk to `next`.
  const reviewed = async (base: string, next: string) => {
    await changed();
    await fromDisk(base);
    await press('Mark reviewed');
    expect(status()).toBe('');
    await fromDisk(next);
  };
  const outlineShown = async () => {
    if (!document.querySelector('aside.sidebar')) await click('button[aria-label="Toggle sidebar"]');
    await press('Outline');
  };
  const paragraphs = (count: number) => DISK + Array.from({ length: count }, (_, i) => `\nNew paragraph ${i}.\n`).join('');

  it('does no change detection or outline work in the keystroke, and does it once after a pause', async () => {
    await changed();
    await outlineShown();
    const before = await counted();
    for (let i = 1; i <= 5; i++) {
      await type(paragraphs(i) + '\n## Typed\n');
      expect(await counted(), `after keystroke ${i}`).toEqual(before);
    }
    // The count and the outline lag while the person types.
    expect(status()).toContain('1 change');
    expect(sidebar()).not.toContain('Typed');
    await act(async () => { await vi.advanceTimersByTimeAsync(SETTLE_MS - 1); });
    expect(await counted()).toEqual(before);
    await pause();
    const after = await counted();
    expect(after.changes).toBe(before.changes + 1);
    expect(after.outline).toBe(before.outline + 1);
    expect(status()).toContain('2 changes since you last reviewed');
    expect(sidebar()).toContain('Typed');
    expect(stubs.__mounts.rich).toBe(1);
    expect(stubs.__mounts.richGone).toBe(0);
  });

  it('does not say the changes cannot be marked while the marks are only behind the typing', async () => {
    await changed();
    await type(paragraphs(1));
    // The editor has one more block than the marks it was last given, and says they do not fit.
    await act(async () => stubs.__props.rich.onChangesUnmapped(true));
    expect(document.body.textContent).not.toContain('can’t be marked');
    await pause();
    // Once the marks are current, the editor's word stands.
    expect(document.body.textContent).toContain('can’t be marked');
  });

  it('shows the marks at once for a change that is not typing', async () => {
    await changed();
    const before = await counted();
    (globalThis as any).__calls.read = { text: OPENED, hash: 'h1' };
    await act(async () => stubs.__events['disk-changed']({}));
    // Back to the version that was reviewed: no changes, without waiting for a pause.
    expect((await counted()).changes).toBe(before.changes + 1);
    expect(status()).toBe('');
  });

  it('does not take text another program wrote for typing, even text that was typed before', async () => {
    await changed();
    await outlineShown();
    // Typed away from the saved text and back, so the draft is clean and its text is what was typed.
    await type(DISK + '\n## Typed\n');
    await type(DISK);
    await pause();
    // Another program writes something else, then the text that was typed. Neither waits for a pause.
    await fromDisk(DISK + '\n## Theirs\n');
    expect(sidebar()).toContain('Theirs');
    await fromDisk(DISK);
    expect(sidebar()).not.toContain('Theirs');
  });

  it('does not show an old outline when the outline is shown again', async () => {
    await changed();
    await outlineShown();
    expect(sidebar()).toContain('Notes');
    await press('Files');
    await type(DISK.replace('# Notes', '# Renamed'));
    await pause();
    await press('Outline');
    expect(sidebar()).toContain('Renamed');
  });

  it('steps through the changes as they are now, not as last drawn', async () => {
    await changed();
    await type(paragraphs(1));
    expect(status()).toContain('1 change');
    await run('change-next');
    // Stepping worked them out again: the second change is only in the text just typed.
    expect(status()).toContain('2 changes');
    expect(status()).toContain('2: New paragraph 0.');
    expect(stubs.__props.rich.changes.changes).toHaveLength(2);
  });

  describe('with three changes, the second selected', () => {
    const BASE = '# Notes\n\nAlpha.\n\n## One\n\nBeta.\n\n## Two\n\nGamma.\n';
    const NEXT = '# Notes\n\nAlpha two.\n\n## One\n\nBeta two.\n\n## Two\n\nGamma two.\n';
    const second = async () => {
      await reviewed(BASE, NEXT);
      expect(status()).toContain('3 changes');
      await run('change-next');
      expect(status()).toContain('2: Beta two.');
    };
    it('steps on from the selected change when typing has removed one before it', async () => {
      await second();
      await type(NEXT.replace('Alpha two.', 'Alpha.'));
      await run('change-next');
      expect(status()).toContain('2 changes');
      expect(status()).toContain('2: Gamma two.');
    });
    it('steps on from its place when typing has removed the selected change', async () => {
      await second();
      await type(NEXT.replace('Beta two.', 'Beta.'));
      await run('change-next');
      expect(status()).toContain('2: Gamma two.');
    });
  });

  it('reverts the passage the bar showed, and only in the draft, when the changes are as shown', async () => {
    await changed();
    // Typing that changes no passage the bar lists.
    await type(DISK.replace('Stays the same.', 'Stays the same.  '));
    await press('Revert this');
    expect(stubs.__props.rich.text).toBe(OPENED.replace('Stays the same.', 'Stays the same.  '));
    const { api } = await import('../src/api');
    expect((api.save as any).mock.calls).toEqual([]);
  });

  it('reverts after a pause in typing elsewhere', async () => {
    await changed();
    await type(paragraphs(1));
    await pause();
    expect(status()).toContain('1: Other words.');
    await press('Revert this');
    expect(stubs.__props.rich.text).toBe(OPENED + '\nNew paragraph 0.\n');
  });

  it('reverts nothing when typing has changed the list the bar showed, and shows the list as it is', async () => {
    await changed();
    await type(paragraphs(1));
    expect(status()).toContain('1 change');
    await press('Revert this');
    expect(stubs.__props.rich.text).toBe(paragraphs(1));
    expect(status()).toContain('2 changes');
    // Now that the bar shows them, the next press reverts the one it shows.
    await press('Revert this');
    expect(stubs.__props.rich.text).toBe(OPENED + '\nNew paragraph 0.\n');
  });

  it('reverts nothing when typing has changed the passage the bar showed', async () => {
    await changed();
    const retyped = DISK.replace('Other words.', 'Other words, retyped.');
    await type(retyped);
    expect(status()).toContain('1: Other words.');
    await press('Revert this');
    expect(stubs.__props.rich.text).toBe(retyped);
    expect(status()).toContain('1: Other words, retyped.');
  });

  it('never reverts a passage like the one shown in another place', async () => {
    // Two passages changed the same way, the first selected; the person puts the first back by hand.
    const BASE = '# Notes\n\nOld\n\n## Between\n\nOld\n';
    await reviewed(BASE, BASE.replaceAll('Old', 'New'));
    expect(status()).toContain('2 changes');
    expect(status()).toContain('1: New');
    const restored = '# Notes\n\nOld\n\n## Between\n\nNew\n';
    await type(restored);
    await press('Revert this');
    // The change left looks the same as the one shown, but it is the second passage: nothing is reverted.
    expect(stubs.__props.rich.text).toBe(restored);
    expect(status()).toContain('1 change');
    await press('Revert this');
    expect(stubs.__props.rich.text).toBe(BASE);
  });

  it('marks reviewed only the changes the bar showed', async () => {
    await changed();
    await type(paragraphs(2));
    expect(status()).toContain('1 change');
    await press('Mark reviewed');
    // The list changed while typing: nothing is marked, and the bar shows what there is now.
    expect(status()).toContain('2 changes');
    await press('Mark reviewed');
    expect(status()).toBe('');
    await pause();
    expect(status()).toBe('');
    expect(stubs.__props.rich.text).toBe(paragraphs(2));
  });

  it('goes to the heading clicked in the outline as it is now', async () => {
    await changed();
    await outlineShown();
    const row = button('Notes')!;
    expect(row).toBeTruthy();
    // A heading typed above it, not yet in the outline drawn.
    await type('# Added\n\n' + DISK);
    expect(sidebar()).not.toContain('Added');
    await act(async () => row.click());
    await settle();
    expect(stubs.__props.rich.jump.heading).toEqual({ index: 1, line: 3 });
    // A heading typed away is gone: a click on its row goes nowhere.
    const before = stubs.__props.rich.jump;
    const gone = button('Notes')!;
    await type(DISK.replace('# Notes', '# Other'));
    await act(async () => gone.click());
    await settle();
    expect(stubs.__props.rich.jump).toBe(before);
  });

  it('attaches the unsaved changes as they are when the request leaves', async () => {
    await boot(false);
    ({ SETTLE_MS } = await import('../src/settled'));
    await click('button[aria-label^="Request"]');
    await type(OPENED + '\nFirst draft.\n');
    await pause();
    expect(stubs.__props.composer.draft.text).toContain('First draft.');
    const before = await counted();
    await type(OPENED + '\nFirst draft.\n\nTyped just now.\n');
    expect((await counted()).draft).toBe(before.draft);
    expect(stubs.__props.composer.draft.text).not.toContain('Typed just now.');
    expect(stubs.__props.composer.currentDraft().text).toContain('Typed just now.');
    await act(async () => stubs.__props.composer.onCollect(true));
    await settle();
    const { api } = await import('../src/api');
    const saved = (api.storeReview as any).mock.calls.at(-1)[0];
    expect(saved.notes.at(-1).document.unsavedChanges).toContain('Typed just now.');
  });
});

// The menu leaves Switch Between Read and Source on behind a server preview; it must still switch the document.
it('switches the document behind a server preview to Read', async () => {
  await boot(true);
  // The preview frame would load the server's page; there is none.
  (window as any).happyDOM.settings.disableIframePageLoading = true;
  expect(document.querySelector('.stub-source')).not.toBeNull();
  await run('server');
  const open = [...document.querySelectorAll('button')].find((el) => el.textContent === 'Open preview')!;
  await act(async () => open.click());
  await settle();
  await run('mode-toggle');
  await click('.server-close');
  expect(document.querySelector('.stub-rich')).not.toBeNull();
});

// Over the size limit for Edit a document opens in Source, Read draws it on request, and Edit stays off.
// Read parses a document of 300 KiB, which takes seconds on a loaded machine.
describe('a document over the size limit for Edit', { timeout: 30_000 }, () => {
  const LARGE = '# Large\n\n' + 'A paragraph of words.\n\n'.repeat(14_000);
  const calls = () => (globalThis as any).__calls;
  let SETTLE_MS = 0;
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] }); });
  afterEach(() => { vi.useRealTimers(); delete calls()?.read; if (calls()) calls().open = { path: '/work/notes.md', parent: '/work', snapshot: { text: '# Notes\n\nSome words.\n\nStays the same.\n', hash: 'h1' } }; });
  const pause = async () => { await act(async () => { await vi.advanceTimersByTimeAsync(SETTLE_MS + 100); }); await settle(); };
  const modeButton = (name: string) => [...document.querySelectorAll('.mode-switch button')].find((el) => el.textContent === name) as HTMLElement;
  const status = () => document.querySelector('.changes-summary')?.textContent ?? '';
  const sidebar = () => document.querySelector('aside.sidebar')?.textContent ?? '';
  const opened = async (text = LARGE) => {
    // The mocked backend's replies exist once its module is first imported.
    await import('../src/api');
    calls().open = { path: '/work/notes.md', parent: '/work', snapshot: { text, hash: 'big' } };
    await boot(false);
    ({ SETTLE_MS } = await import('../src/settled'));
  };
  const fromDisk = async (text: string, hash: string) => {
    calls().read = { text, hash };
    await act(async () => stubs.__events['disk-changed']({}));
    await settle();
  };
  const fidelity = () => import('../src/fidelity');

  it('opens in Source, draws Read on request, and keeps Edit off with its reason', async () => {
    await opened();
    const { TOO_LARGE_TO_EDIT } = await fidelity();
    expect(document.querySelector('.stub-source')).not.toBeNull();
    expect(modeButton('Read').getAttribute('aria-disabled')).toBeNull();
    expect(modeButton('Edit').getAttribute('aria-disabled')).toBe('true');
    expect(modeButton('Edit').title).toBe(TOO_LARGE_TO_EDIT);
    await run('mode-edit');
    await click('.mode-switch button[aria-disabled="true"]');
    expect(document.querySelector('.stub-source')).not.toBeNull();
    await act(async () => modeButton('Read').click());
    await settle();
    expect(document.querySelector('.stub-rich')).not.toBeNull();
    expect(stubs.__props.rich).toMatchObject({ text: LARGE, editable: false });
    expect(modeButton('Read').getAttribute('aria-pressed')).toBe('true');
    await run('mode-edit');
    expect(stubs.__props.rich.editable).toBe(false);
    expect(modeButton('Edit').title).toBe(TOO_LARGE_TO_EDIT);
    // Appearance changes do not remount the editor (invariant 10).
    await run('appearance-light');
    await run('theme-light');
    await run('size-up');
    expect(stubs.__mounts.rich).toBe(1);
    expect(stubs.__mounts.richGone).toBe(0);
    await run('mode-toggle');
    expect(stubs.__props.source.text).toBe(LARGE);
    const { api } = await import('../src/api');
    expect((api.save as any).mock.calls).toEqual([]);
  });

  it('keeps a dirty draft through Source, Read, and Source', async () => {
    await opened();
    const typed = LARGE + 'Typed in Source.\n';
    await act(async () => stubs.__props.source.onChange(typed));
    await run('mode-read');
    expect(stubs.__props.rich).toMatchObject({ text: typed, editable: false });
    await run('mode-source');
    expect(stubs.__props.source.text).toBe(typed);
    expect(document.querySelector('[aria-label="Save"], .save-button')).not.toBeNull();
  });

  it('marks changes and the outline by lines in Source, with no Markdown parse', async () => {
    await opened();
    const parse = vi.spyOn((await fidelity()).parser, 'parse');
    const changed = LARGE.replace('# Large', '# Larger');
    await fromDisk(changed, 'h2');
    expect(status()).toContain('1 change');
    if (!document.querySelector('aside.sidebar')) await click('button[aria-label="Toggle sidebar"]');
    const outline = [...document.querySelectorAll('button')].find((el) => el.textContent === 'Outline')!;
    await act(async () => outline.click());
    await settle();
    expect(sidebar()).toContain('Larger');
    // Near the other change: lines between two changes far apart are past the comparison's bound, and are one change.
    await act(async () => stubs.__props.source.onChange(changed.replace('words.\n\nA', 'words.\n\n## Typed\n\nA')));
    await pause();
    expect(status()).toContain('2 changes');
    expect(sidebar()).toContain('Typed');
    expect(parse).not.toHaveBeenCalled();
    const { computeChanges } = await import('../src/changes');
    expect((computeChanges as any).mock.calls.at(-1)[2]).toBe('lines');
    // Read draws marks on its blocks, so it parses, once, when it is chosen.
    await run('mode-read');
    expect((computeChanges as any).mock.calls.at(-1)[2]).toBe('markdown');
    expect(stubs.__props.rich.changes.changes.length).toBeGreaterThan(0);
    parse.mockRestore();
  });

  // A rich edit can lengthen the whole text (it pads tables): one keystroke must not end editing.
  it('keeps editing a page that grows past the limit for Edit, which applies to choosing Edit', async () => {
    const { TOO_LARGE_TO_EDIT } = await fidelity();
    await opened('# Small\n\nText.\n');
    await run('mode-edit');
    expect(stubs.__props.rich.editable).toBe(true);
    await fromDisk(LARGE, 'h3');
    expect(stubs.__props.rich).toMatchObject({ text: LARGE, editable: true });
    expect(modeButton('Edit').getAttribute('aria-pressed')).toBe('true');
    expect(modeButton('Edit').getAttribute('aria-disabled')).toBeNull();
    // Once out of Edit, the limit applies again.
    await run('mode-read');
    expect(stubs.__props.rich.editable).toBe(false);
    expect(modeButton('Edit').title).toBe(TOO_LARGE_TO_EDIT);
    await run('mode-edit');
    expect(stubs.__props.rich.editable).toBe(false);
  });

  it('goes to Source when the page shown rendered grows past the limit for Read', async () => {
    const { READ_LIMIT } = await fidelity();
    await opened('# Small\n\nText.\n');
    await run('mode-edit');
    const pasted = '# Small\n\n' + 'Pasted text. '.repeat(READ_LIMIT / 12);
    await act(async () => stubs.__props.rich.onChange(pasted));
    await settle();
    expect(document.querySelector('.stub-source')).not.toBeNull();
    expect(stubs.__props.source.text).toBe(pasted);
    expect(modeButton('Source').getAttribute('aria-pressed')).toBe('true');
  });

  it('says why Read leaves a large document in Source when the fidelity gate keeps it there', async () => {
    await opened(LARGE + '```js title=a\nx\n```\n');
    await run('mode-read');
    expect(document.querySelector('.stub-source')).not.toBeNull();
    expect(document.querySelector('.messages')?.textContent).toContain('Code metadata is preserved in Source mode.');
  });

  it('keeps Read off as well past the limit for Read', async () => {
    const { READ_LIMIT, TOO_LARGE_TO_READ } = await fidelity();
    await opened('x'.repeat(READ_LIMIT + 1));
    expect(modeButton('Read').title).toBe(TOO_LARGE_TO_READ);
    expect(modeButton('Edit').title).toBe(TOO_LARGE_TO_READ);
    await run('mode-read');
    await run('mode-toggle');
    expect(document.querySelector('.stub-source')).not.toBeNull();
  });
});
