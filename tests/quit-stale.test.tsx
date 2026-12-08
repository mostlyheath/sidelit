// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

const settle = async () => {
  for (let i = 0; i < 6; i++) await act(async () => { await (vi.isFakeTimers() ? vi.advanceTimersByTimeAsync(0) : new Promise((resolve) => setTimeout(resolve, 0))); });
};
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

const sidebarShown = () => !!document.querySelector('aside.sidebar');


// Quit waits for pending baseline writes. A document that changes during that wait must stop Quit (and Install &
// Restart): the approval was for the document as it stood before. Invariant 11.
describe('Quit and restart while a baseline write is pending', () => {
  const OPENED = '# Notes\n\nSome words.\n\nStays the same.\n';
  const DISK = '# Notes\n\nOther words.\n\nStays the same.\n';
  const LATER = '# Notes\n\nOther words again.\n\nStays the same.\n';
  let release: () => void = () => {};
  const fromDisk = async (text: string) => {
    (globalThis as any).__calls.read = { text, hash: `h-${[...text].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) >>> 0, 7)}` };
    await act(async () => stubs.__events['disk-changed']({}));
    await settle();
  };
  const pending = async () => {
    await boot(false);
    (globalThis as any).__calls.checkUpdate = { version: '9.9.9' };
    await act(async () => { void stubs.__events['menu-action']({ payload: 'updates' }); });
    await settle();
    const { api } = await import('../src/api') as any;
    const held = new Promise<void>((resolve) => { release = resolve; });
    for (const name of ['storeBaseline', 'quit', 'installUpdate']) api[name].mockReset();
    api.storeBaseline.mockImplementation(() => held);
    // Another program changed the clean document, so the version opened becomes its saved baseline, and the write waits.
    await fromDisk(DISK);
    expect(api.storeBaseline).toHaveBeenCalledTimes(1);
    return { api };
  };
  const start = async (how: 'quit' | 'restart') => {
    if (how === 'quit') await act(async () => { void stubs.__events['menu-action']({ payload: 'quit' }); });
    else await act(async () => { ([...document.querySelectorAll('button')].find((el) => el.textContent === 'Install & Restart') as HTMLElement).click(); });
    await settle();
  };
  const finish = async () => { await act(async () => release()); await settle(); };
  afterEach(() => { delete (globalThis as any).__calls?.read; });

  it.each(['quit', 'restart'] as const)('goes ahead on %s when nothing changed (the control)', async (how) => {
    const { api } = await pending();
    await start(how);
    expect(api.quit).not.toHaveBeenCalled();
    await finish();
    expect(how === 'quit' ? api.quit : api.installUpdate).toHaveBeenCalledTimes(1);
  });

  it.each(['quit', 'restart'] as const)('stops %s when another program changes the document during the wait', async (how) => {
    const { api } = await pending();
    await start(how);
    await fromDisk(LATER);
    await finish();
    expect(document.body.textContent).toContain('The session changed during Quit. Try again.');
    expect(api.quit).not.toHaveBeenCalled();
    expect(api.installUpdate).not.toHaveBeenCalled();
  });

  it.each(['quit', 'restart'] as const)('stops %s when the draft is edited during the wait', async (how) => {
    const { api } = await pending();
    await start(how);
    await act(async () => { stubs.__props.rich.onChange(DISK + '\nTyped during the wait.\n'); });
    await finish();
    expect(document.body.textContent).toContain('The session changed during Quit. Try again.');
    expect(api.quit).not.toHaveBeenCalled();
    expect(api.installUpdate).not.toHaveBeenCalled();
    expect(stubs.__props.rich.text).toContain('Typed during the wait.');
  });
});
