// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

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
    checkUpdate: null,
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

const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
async function boot(source: boolean) {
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

  it('is not remounted by a theme or font size change', async () => {
    await opened();
    const before = document.documentElement.style.getPropertyValue('--document-font-size');
    await run('theme-light');
    expect(document.documentElement.dataset.theme).not.toBe('');
    const theme = document.documentElement.dataset.theme;
    await run('theme-dark');
    expect(document.documentElement.dataset.theme).not.toBe(theme);
    // The native window takes the theme's frame color, for the title bar.
    const { api } = await import('../src/api');
    const { themeRoles } = await import('../src/themes');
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
    await run('theme-light');
    expect(mounted()).toBe(1);
    expect(gone()).toBe(0);
    expect(stubs.__mounts.composer).toBe(1);
    expect(stubs.__mounts.composerGone).toBe(0);
  });
});

// Change detection and the outline read the whole document, which is too slow for a keystroke in a large one.
// They wait for typing to pause; an action works them out again if they are behind.
describe('work on the whole document while typing', () => {
  const OPENED = '# Notes\n\nSome words.\n\nStays the same.\n';
  const DISK = '# Notes\n\nOther words.\n\nStays the same.\n';
  let SETTLE_MS = 0;
  const pause = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, SETTLE_MS + 100)); }); await settle(); };
  const type = async (text: string) => { await act(async () => { stubs.__props.rich.onChange(text); }); };
  const status = () => document.querySelector('.changes-summary')?.textContent ?? '';
  const press = async (name: string) => {
    const found = [...document.querySelectorAll('button')].find((el) => el.textContent === name);
    expect(found, name).toBeTruthy();
    await act(async () => found!.click());
    await settle();
  };
  const counted = async () => {
    const changes = await import('../src/changes'), outline = await import('../src/headings');
    return { changes: (changes.computeChanges as any).mock.calls.length, outline: (outline.headings as any).mock.calls.length, draft: (changes.draftChanges as any).mock.calls.length };
  };
  // A clean document that another program changed: its paragraph is marked against what was opened.
  const changed = async () => {
    await boot(false);
    ({ SETTLE_MS } = await import('../src/settled'));
    (globalThis as any).__calls.read = { text: DISK, hash: 'h2' };
    await act(async () => stubs.__events['disk-changed']({}));
    await settle();
    expect(stubs.__props.rich.text).toBe(DISK);
    expect(status()).toContain('1 change since you last reviewed');
  };
  afterEach(() => { delete (globalThis as any).__calls.read; });
  const paragraphs = (count: number) => DISK + Array.from({ length: count }, (_, i) => `\nNew paragraph ${i}.\n`).join('');

  it('does no change detection or outline work in the keystroke, and does it once after a pause', async () => {
    await changed();
    if (!document.querySelector('aside.sidebar')) await click('button[aria-label="Toggle sidebar"]');
    await press('Outline');
    const before = await counted();
    for (let i = 1; i <= 5; i++) {
      await type(paragraphs(i) + '\n## Typed\n');
      expect(await counted(), `after keystroke ${i}`).toEqual(before);
    }
    // The count and the outline lag while the person types.
    expect(status()).toContain('1 change');
    expect(document.querySelector('aside.sidebar')!.textContent).not.toContain('Typed');
    await pause();
    const after = await counted();
    expect(after.changes).toBe(before.changes + 1);
    expect(after.outline).toBe(before.outline + 1);
    expect(status()).toContain('2 changes since you last reviewed');
    expect(document.querySelector('aside.sidebar')!.textContent).toContain('Typed');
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

  it('reverts the passage the bar showed, found in the current text, and only in the draft', async () => {
    await changed();
    await type(paragraphs(1));
    expect(status()).toContain('1 change');
    await press('Revert this');
    expect(stubs.__props.rich.text).toBe(OPENED + '\nNew paragraph 0.\n');
    const { api } = await import('../src/api');
    expect((api.save as any).mock.calls).toEqual([]);
  });

  it('reverts nothing when typing has since changed the passage the bar showed', async () => {
    await changed();
    const retyped = DISK.replace('Other words.', 'Other words, retyped.');
    await type(retyped);
    expect(status()).toContain('1: Other words.');
    await press('Revert this');
    expect(stubs.__props.rich.text).toBe(retyped);
    expect(status()).toContain('1: Other words, retyped.');
  });

  it('marks reviewed while typing, and the marks do not come back after the pause', async () => {
    await changed();
    await type(paragraphs(2));
    await press('Mark reviewed');
    expect(status()).toBe('');
    await pause();
    expect(status()).toBe('');
    expect(stubs.__props.rich.text).toBe(paragraphs(2));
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
