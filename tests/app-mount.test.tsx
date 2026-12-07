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
    default: (props: any) => { useEffect(() => { stubs.__mounts.composer++; return () => { stubs.__mounts.composerGone++; }; }, []); return <button className="stub-type" onClick={() => props.onChange({ instruction: 'Please tighten this.' })}>type</button>; },
  };
});
vi.mock('../src/ReviewPanel', () => ({ default: () => null }));
vi.mock('../src/api', () => {
  const calls: Record<string, unknown> = {
    recoveryStatus: { enabled: false, available: false, savedAt: 0, count: 0, dirty: 0 },
    open: { path: '/work/notes.md', parent: '/work', snapshot: { text: '# Notes\n\nSome words.\n', hash: 'h1' } },
    list: [],
    gitStatus: { files: [], incomplete: false },
    loadReview: { version: 1, notes: [] },
    agentTargets: [],
    checkUpdate: null,
    loadBaseline: null,
  };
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
