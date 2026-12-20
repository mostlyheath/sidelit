// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

// The whole app on a mocked backend with one document from another machine, as an agent there hands it over. The
// editors are stubs that count their mounts, as in app-mount.test.tsx.
const ID = 'remote://arthur/home/me/report.md';
const TEXT = '# Report\n\nFirst finding.\n';
const stubs = globalThis as unknown as { __mounts: Record<string, number>; __events: Record<string, (event: { payload?: unknown }) => void>; __props: Record<string, any>; __source: boolean; __first: boolean; __remoteText: string };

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
vi.mock('../src/FeedbackComposer', () => ({ default: () => null }));
vi.mock('../src/ReviewPanel', () => ({ default: () => null }));
vi.mock('../src/api', () => {
  const hash = (text: string) => 'h:' + text;
  const calls: Record<string, (...args: any[]) => unknown> = {
    recoveryStatus: () => ({ enabled: true, available: false, savedAt: 0, count: 0, dirty: 0 }),
    gitStatus: () => ({ files: [], incomplete: false }),
    loadReview: () => ({ version: 1, notes: [] }),
    agentTargets: () => [],
    // No Pi session on arthur: a request stays off.
    remoteAgentTargets: () => [], remoteClaudeTargets: () => [],
    // Nor an agent in a Rex pane there.
    paneTargets: () => [],
    checkUpdate: () => null,
    remoteStatus: () => [{ machine: 'arthur', state: 'connected', version: '0.12.0' }],
    remoteOpen: (id: string) => ({ path: id, parent: 'remote://arthur/home/me', snapshot: { text: stubs.__remoteText, hash: hash(stubs.__remoteText) } }),
    remoteRead: (_id: string, ifHash?: string) => hash(stubs.__remoteText) === ifHash ? null : { text: stubs.__remoteText, hash: hash(stubs.__remoteText) },
  };
  const made: Record<string, unknown> = {};
  const api = new Proxy(made, {
    get: (_, name: string) => made[name] ??= name === 'ready'
      ? vi.fn(async () => { const out = stubs.__first ? [{ path: ID, directory: false, source: stubs.__source, stops: [], append: false, machine: 'arthur' }] : []; stubs.__first = false; return out; })
      : vi.fn(async (...args: any[]) => calls[name]?.(...args)),
  });
  return { api };
});

const store = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), clear: () => store.clear() });
let root: Root | undefined;
afterEach(async () => { await act(async () => root?.unmount()); document.body.replaceChildren(); root = undefined; localStorage.clear(); });
// The first import of the app reads and transforms every module it is made of: done here, once, not in the first
// test's time (tests/app-mount.test.tsx).
beforeAll(async () => { await import('../src/App'); }, 120_000);

const settle = async () => {
  for (let i = 0; i < 8; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
};
async function boot(source: boolean) {
  // This suite exercises the mounted editors behind the reader.
  store.set('openMarkdownInScorro', 'false');
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  stubs.__mounts = { rich: 0, richGone: 0, source: 0, sourceGone: 0 };
  stubs.__events = {};
  stubs.__props = {};
  stubs.__source = source;
  stubs.__first = true;
  stubs.__remoteText = TEXT;
  vi.resetModules();
  const { default: App } = await import('../src/App');
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<App />));
  await settle();
  // Wrapped: the proxy answers every name, `then` too, so awaiting it would never settle.
  return { api: (await import('../src/api')).api as any };
}
const run = async (action: string) => { await act(async () => stubs.__events['menu-action']({ payload: action })); await settle(); };
const emit = async (event: string, payload: unknown) => { await act(async () => stubs.__events[event]({ payload })); await settle(); };
const footer = () => document.querySelector('footer.statusbar')?.textContent ?? '';
/** Every call any local command got with a remote identity in its arguments. */
const localCallsWithRemote = (api: any) => Object.entries(api as Record<string, any>)
  // The pane commands take either kind of path; panes.rs keeps them apart by the identity.
  .filter(([name]) => !name.startsWith('remote') && !name.startsWith('pane'))
  .flatMap(([name, fn]) => (fn.mock?.calls ?? []).filter((args: unknown[]) => JSON.stringify(args).includes('remote://')).map(() => name));

describe.each([
  ['the rich editor', false, 'rich', '.stub-rich'],
  ['the Source editor', true, 'source', '.stub-source'],
] as const)('a document on another machine in %s', (_, source, which, selector) => {
  it('opens read only, says where it lives, and is not remounted by appearance, a change there, or a drop', async () => {
    const { api } = await boot(source);
    expect(document.querySelector(selector)).not.toBeNull();
    expect(stubs.__mounts[which]).toBe(1);
    const tab = document.querySelector('.tab.active > button')!;
    expect(tab.textContent).toContain('report.md');
    expect(tab.textContent).toContain('on arthur');
    expect(footer()).toContain('On arthur · read only');
    if (source) expect(stubs.__props.source.readOnly).toBe(true);
    else expect(stubs.__props.rich.editable).toBe(false);
    expect(api.remoteWatch).toHaveBeenCalledWith(ID, 'h:' + TEXT);

    await run('appearance-light');
    await run('size-up');
    await run('font-system');
    await run('full-width');
    await run('sidebar');

    // The text changes there: the page follows it and marks the change, in the same editor.
    stubs.__remoteText = TEXT + '\nSecond finding.\n';
    await emit('remote-changed', { id: ID });
    expect(stubs.__props[which].text).toBe(stubs.__remoteText);
    expect(document.querySelector('.changes-summary')?.textContent).toContain('1 change');
    // Mark reviewed works; Revert this is not offered.
    expect([...document.querySelectorAll('button')].some((b) => b.textContent === 'Revert this')).toBe(false);

    // The link drops: the page stays, and the footer says what it shows.
    await emit('remote-state', { machine: 'arthur', state: 'notConnected', reason: 'The connection to the Sidelit host closed.' });
    expect(footer()).toContain('Not connected to arthur. Showing what Sidelit last read.');
    expect(stubs.__props[which].text).toBe(stubs.__remoteText);
    await emit('remote-state', { machine: 'arthur', state: 'connected', version: '0.12.0' });
    expect(footer()).toContain('On arthur · read only');

    expect(stubs.__mounts[which]).toBe(1);
    expect(stubs.__mounts[which + 'Gone']).toBe(0);
    // The draft never changed, nothing was saved, and no local command was asked about it.
    expect(api.save).not.toHaveBeenCalled();
    expect(localCallsWithRemote(api)).toEqual([]);
    const checkpoints = (api.storeSession as any).mock.calls.map(([session]: any[]) => session.documents.length);
    expect(checkpoints.every((n: number) => n === 0)).toBe(true);
  });

  it('refuses Edit, Save, and requests by key and menu as well as hiding them', async () => {
    const { api } = await boot(source);
    await run('mode-edit');
    await run('save');
    await run('request');
    await run('inspect');
    await run('compare');
    await run('links');
    if (!source) expect(stubs.__props.rich.editable).toBe(false);
    expect(api.save).not.toHaveBeenCalled();
    expect(api.gitReferences).not.toHaveBeenCalled();
    expect(api.agentTargets).not.toHaveBeenCalled();
    expect(document.querySelector('dialog')).toBeNull();
    expect(document.querySelector('header.toolbar')?.textContent).not.toMatch(/Request|Inspect/);
    expect(localCallsWithRemote(api)).toEqual([]);
  });
});
