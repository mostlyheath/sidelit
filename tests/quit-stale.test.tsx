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
    checkUpdate: null,
    loadBaseline: null,
    // Replies a test sets before the app starts, such as a session to restore.
    ...(globalThis as any).__preset,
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
// The first import of the app reads and transforms every module it is made of: done here, once, not in the first
// test's time (tests/app-mount.test.tsx).
beforeAll(async () => { await import('../src/App'); }, 120_000);

const settle = async () => {
  for (let i = 0; i < 6; i++) await act(async () => { await (vi.isFakeTimers() ? vi.advanceTimersByTimeAsync(0) : new Promise((resolve) => setTimeout(resolve, 0))); });
};
async function boot(source: boolean) {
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

describe('the last wait before Close and Quit', () => {
  it.each(['close', 'quit'])('keeps a draft edited while %s dismisses a review', async how => {
    HTMLDialogElement.prototype.showModal ||= function () { this.setAttribute('open', ''); };
    await boot(false);
    const { api } = await import('../src/api') as any;
    const { verdicts } = await import('../src/verdicts');
    const { documents } = await import('../src/open-documents');
    const path = '/work/notes.md';
    let release!: () => void;
    api.quit.mockClear();
    api.verdictDismiss.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
    await act(async () => verdicts.arrive({ id: 'waiting' }, path, null));
    await run(how);
    const answer = how === 'close' ? 'Close Without Verdict' : 'Quit Without Verdict';
    await act(async () => [...document.querySelectorAll('button')].find(el => el.textContent === answer)!.click());
    expect(release).toBeDefined();
    await act(async () => { stubs.__props.rich.onChange('A late edit'); });
    await act(async () => release());
    await settle();
    expect(documents.get(path)?.text).toBe('A late edit');
    expect(api.quit).not.toHaveBeenCalled();
  });
});

// Install & Restart asks about drafts, then downloads and installs, which can take a while. What was approved must
// still hold after the install and before the restart (SID-96).
describe('Install & Restart while the update downloads and installs', () => {
  const OPENED = '# Notes\n\nSome words.\n\nStays the same.\n';
  let release: () => void = () => {};
  const installing = async () => {
    await boot(false);
    (globalThis as any).__calls.checkUpdate = { version: '9.9.9' };
    await act(async () => { void stubs.__events['menu-action']({ payload: 'updates' }); });
    await settle();
    const { api } = await import('../src/api') as any;
    const held = new Promise<void>((resolve) => { release = resolve; });
    for (const name of ['quit', 'installUpdate', 'restartAfterUpdate']) api[name].mockReset();
    api.installUpdate.mockImplementation(() => held);
    await act(async () => { ([...document.querySelectorAll('button')].find((el) => el.textContent === 'Install & Restart') as HTMLElement).click(); });
    await settle();
    expect(api.installUpdate).toHaveBeenCalledTimes(1);
    return { api };
  };
  const finish = async () => { await act(async () => release()); await settle(); };
  afterEach(() => { delete (globalThis as any).__calls?.read; });

  it('restarts when nothing changed (the control)', async () => {
    const { api } = await installing();
    await finish();
    expect(api.restartAfterUpdate).toHaveBeenCalledTimes(1);
  });

  it.each(['waiting', 'sending'])('stops when a new review is %s after installation', async state => {
    const { api } = await installing();
    const { verdicts } = await import('../src/verdicts');
    const { documents } = await import('../src/open-documents');
    const path = '/work/notes.md';
    await act(async () => verdicts.arrive({ id: 'new' }, path, null));
    if (state === 'sending') {
      api.verdictSend.mockImplementationOnce(() => new Promise(() => {}));
      await act(async () => { void verdicts.send('new', 'approved', documents.get(path)); });
    }
    await finish();
    expect(verdicts.get('new')?.state).toBe(state);
    expect(api.restartAfterUpdate).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('did not restart');
  });

  it('stops when disk changes during the last reading place write', async () => {
    const { api } = await import('../src/api') as any;
    api.loadReading.mockResolvedValueOnce({ entries: [{ path: '/work/notes.md', updated: 1 }] });
    await installing();
    let written!: () => void;
    api.storeReading.mockImplementationOnce(() => new Promise<void>(resolve => { written = resolve; }));
    await finish();
    expect(written).toBeDefined();
    api.read.mockResolvedValueOnce({ text: 'New disk text', hash: 'h2' });
    await act(async () => stubs.__events['disk-changed']({}));
    await settle();
    expect(stubs.__props.rich.text).toBe('New disk text');
    await act(async () => written());
    await settle();
    expect(api.restartAfterUpdate).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('did not restart');
  });

  it('stops before the restart, and says the update is installed, when the draft is edited during the install', async () => {
    const { api } = await installing();
    await act(async () => { stubs.__props.rich.onChange(OPENED + '\nTyped while it installed.\n'); });
    await finish();
    expect(api.restartAfterUpdate).not.toHaveBeenCalled();
    expect(api.quit).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Sidelit 9.9.9 is installed and applies the next time Sidelit opens.');
    expect(document.body.textContent).toContain('so Sidelit did not restart');
    expect(stubs.__props.rich.text).toContain('Typed while it installed.');
  });

  it('stops before the restart when another program changes the document during the install', async () => {
    const { api } = await installing();
    const text = '# Notes\n\nOther words.\n\nStays the same.\n';
    (globalThis as any).__calls.read = { text, hash: 'h-other' };
    await act(async () => stubs.__events['disk-changed']({}));
    await settle();
    await finish();
    expect(api.restartAfterUpdate).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('did not restart');
  });
});

// Quit while the window is still restoring a session: the restored drafts are asked about, as at any other time (SID-96).
describe('Quit during startup restore', () => {
  const DISK = '# Notes\n\nSome words.\n\nStays the same.\n';
  const DRAFT = DISK + '\nA draft from before the crash.\n';
  let release: (value: unknown) => void = () => {};
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal ||= function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
    (globalThis as any).__preset = {
      recoveryStatus: { enabled: true, available: true, savedAt: 1, count: 1, dirty: 1 },
      restoreSession: { documents: [{ path: '/work/notes.md', text: DRAFT, disk: { text: DISK, hash: 'h1' }, mode: 'source' }], workspace: null, active: '/work/notes.md' },
      read: { text: DISK, hash: 'h1' },
    };
  });
  const DEFAULTS = { recoveryStatus: { enabled: false, available: false, savedAt: 0, count: 0, dirty: 0 }, restoreSession: undefined, read: undefined };
  // Whether or not the mocked module is made again for each boot, its replies are these until the test ends.
  const preset = async () => { await import('../src/api'); Object.assign((globalThis as any).__calls, (globalThis as any).__preset); };
  afterEach(() => { delete (globalThis as any).__preset; Object.assign((globalThis as any).__calls, DEFAULTS); });
  const button = (name: string) => [...document.querySelectorAll('button')].find((el) => el.textContent === name) as HTMLElement | undefined;
  const restoring = async () => {
    await preset();
    await boot(true);
    const { api } = await import('../src/api') as any;
    api.quit.mockReset();
    // Restoring reads each document again from disk; held, so startup has not finished.
    api.read.mockImplementation(() => new Promise((resolve) => { release = resolve; }));
    await act(async () => button('Restore session')!.click());
    await settle();
    expect(api.read).toHaveBeenCalled();
    return { api };
  };

  it.each(['cancel', 'timeout'])('leaves the session alone on Quit before native restore approval (%s)', async how => {
    await preset();
    await boot(true);
    const { api } = await import('../src/api') as any;
    api.quit.mockClear();
    api.storeSession.mockClear();
    api.restoreSession.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    await act(async () => button('Restore session')!.click());
    expect(api.restoreSession).toHaveBeenCalled();
    vi.useFakeTimers();
    try {
      await run('quit');
      if (how === 'cancel') await act(async () => release(null));
      else await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
      expect(api.quit).toHaveBeenCalledOnce();
      expect(api.storeSession).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it('keeps a restored request in the session when the disk read outlasts the Quit timeout', async () => {
    const session = (globalThis as any).__preset.restoreSession;
    session.documents[0].text = DISK;
    session.unsent = { kind: 'request', message: { id: 'request-1', source: 'sidelit', document: { path: '/work/notes.md', format: 'markdown', revision: 1 }, selection: { type: 'text', text: 'Some words.' }, instruction: 'Half writ', intent: 'edit' } };
    const { api } = await restoring();
    vi.useFakeTimers();
    try {
      await run('quit');
      await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
      // Never asked about, since it is not back in the composer yet: it stays in the final checkpoint.
      expect(api.storeSession).toHaveBeenCalled();
      expect(api.storeSession.mock.calls.at(-1)[0].unsent?.message.id).toBe('request-1');
    } finally { vi.useRealTimers(); }
  });

  it('waits for the restore, then asks about the restored draft', async () => {
    const { api } = await restoring();
    await act(async () => { void stubs.__events['menu-action']({ payload: 'quit' }); });
    await settle();
    expect(api.quit).not.toHaveBeenCalled();
    await act(async () => release({ text: DISK, hash: 'h1' }));
    await settle();
    expect(document.body.textContent).toContain('Save changes to notes.md?');
    expect(api.quit).not.toHaveBeenCalled();
    await act(async () => button('Cancel')!.click());
    await settle();
    expect(api.quit).not.toHaveBeenCalled();
  });

  it('asks without waiting for ever when the restore does not finish', async () => {
    const { api } = await restoring();
    api.storeSession.mockClear();
    vi.useFakeTimers();
    try {
      await act(async () => { void stubs.__events['menu-action']({ payload: 'quit' }); });
      await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
      expect(document.body.textContent).toContain('Save changes to notes.md?');
      expect(api.quit).not.toHaveBeenCalled();
      await act(async () => button('Discard')!.click());
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      expect(api.quit).toHaveBeenCalledTimes(1);
      // The final checkpoint replaces the saved session without the discarded draft, so it does not come back.
      const last = api.storeSession.mock.calls.at(-1)?.[0];
      expect(last).toBeDefined();
      expect(last.documents).toEqual([]);
    } finally { vi.useRealTimers(); }
  });

  it('brings back a restored request at once, though Notes has not loaded, and Quit asks about it', async () => {
    (globalThis as any).__preset.restoreSession = {
      ...(globalThis as any).__preset.restoreSession,
      unsent: { kind: 'request', message: { id: 'request-1', source: 'sidelit', document: { path: '/work/notes.md', format: 'markdown', revision: 1 }, selection: { type: 'text', text: 'Some words.' }, instruction: 'Half writ', intent: 'edit' } },
    };
    const { api } = await restoring();
    api.loadReview.mockImplementation(() => new Promise(() => {}));
    await act(async () => release({ text: DISK, hash: 'h1' }));
    await settle();
    expect(stubs.__props.composer?.context?.instruction ?? stubs.__props.composer?.message?.instruction).toBe('Half writ');
    await act(async () => { void stubs.__events['menu-action']({ payload: 'quit' }); });
    await settle();
    expect(document.body.textContent).toContain('Save this unsent request before quitting?');
    expect(api.quit).not.toHaveBeenCalled();
  });

  it('quits at once when nothing was restored yet: the saved session stays on disk', async () => {
    await preset();
    await boot(true);
    const { api } = await import('../src/api') as any;
    api.quit.mockReset();
    api.storeSession.mockClear();
    expect(button('Restore session')).toBeDefined();
    await act(async () => { void stubs.__events['menu-action']({ payload: 'quit' }); });
    await settle();
    expect(api.quit).toHaveBeenCalledTimes(1);
    expect(api.storeSession).not.toHaveBeenCalled();
  });
});
