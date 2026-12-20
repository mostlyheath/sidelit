// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

// The whole app on a mocked backend, as in app-mount.test.tsx. A part is made to fail by mocking its module, so
// nothing in src/ carries a way to throw on demand.
// One word for each place the person's text lives, so the filter test fails if any one source is missed.
const SENTINEL = 'Quokka7Zephyr';
const SELECTED = 'Wombat3Nimbus';
const ASKED = 'Numbat5Gossamer';
const PATH = `/Users/someone/${SENTINEL}/notes.md`;
const stubs = globalThis as unknown as {
  __mounts: Record<string, number>; __events: Record<string, (event: { payload?: unknown }) => void>; __props: Record<string, any>;
  __first: boolean; __fail: '' | 'rich' | 'sidebar' | 'app' | 'notes'; __save: 'saved' | 'conflict'; __reset: () => void;
  __recovery: boolean; __storeFails: boolean; __storeGate?: Promise<void>; __copyGate?: Promise<void>; __crash?: Error;
};

vi.mock('@tauri-apps/api/event', () => ({
  listen: async (name: string, callback: (event: { payload?: unknown }) => void) => { stubs.__events[name] = callback; return () => {}; },
}));
vi.mock('../src/Rich', async () => {
  const { useEffect } = await import('react');
  return {
    default: (props: any) => {
      stubs.__props.rich = props;
      useEffect(() => { stubs.__mounts.rich++; return () => { stubs.__mounts.richGone++; }; }, []);
      if (stubs.__fail === 'rich') throw new Error(`Could not draw "${SENTINEL}" near ${SENTINEL} draft`);
      return <div className="stub-rich" />;
    },
    disposeRich: () => {},
  };
});
vi.mock('../src/Source', () => ({ default: () => <div className="stub-source" />, disposeSource: () => {} }));
vi.mock('../src/FeedbackComposer', () => ({
  default: (props: any) => <button className="stub-type" onClick={() => props.onChange({ instruction: `Please rewrite ${ASKED}` })}>type</button>,
}));
vi.mock('../src/ReviewPanel', () => ({ default: () => { if (stubs.__fail === 'notes') throw new Error('Notes broke'); return null; } }));
vi.mock('../src/Sidebar', async (original) => {
  const real = await original<typeof import('../src/Sidebar')>();
  return { ...real, default: (props: any) => { if (stubs.__fail === 'sidebar') throw new TypeError(`Sidebar row ${SENTINEL}`); return real.default(props); } };
});
// App calls this in its own render, so a failure here is a failure of App itself.
vi.mock('../src/save-state', async (original) => {
  const real = await original<typeof import('../src/save-state')>();
  return { ...real, saveState: (...args: Parameters<typeof real.saveState>) => {
    if (stubs.__fail === 'app') throw stubs.__crash ?? new Error(`Cannot measure “${SENTINEL}” in ${PATH}: ${SENTINEL} draft`);
    return real.saveState(...args);
  } };
});
vi.mock('../src/api', () => {
  const opened = { path: PATH, parent: PATH.replace(/\/notes\.md$/, ''), snapshot: { text: `# ${SENTINEL}\n`, hash: 'h1' } };
  let disk = opened.snapshot;
  const calls: Record<string, (...args: any[]) => unknown> = {
    recoveryStatus: () => ({ enabled: stubs.__recovery, available: false, savedAt: 0, count: 0, dirty: 0 }),
    storeSession: async () => { await stubs.__storeGate; if (stubs.__storeFails) throw new Error('disk full'); },
    open: () => opened,
    read: () => disk,
    save: (_path: string, expected: string, text: string) => {
      if (stubs.__save === 'conflict' || expected !== disk.hash) return { kind: 'conflict', snapshot: { text: 'changed elsewhere', hash: 'h9' }, error: null };
      disk = { text, hash: 'h2' };
      return { kind: 'saved', snapshot: disk };
    },
    copy: async () => {
      await stubs.__copyGate;
      return { path: '/Users/someone/elsewhere/notes-copy.md', parent: '/Users/someone/elsewhere', snapshot: { text: '', hash: 'x' } };
    },
    list: (path: string) => path === opened.parent
      ? [{ path: PATH, name: 'notes.md', directory: false }, { path: `${opened.parent}/other.md`, name: 'other.md', directory: false }] : [],
    gitStatus: () => ({ files: [], incomplete: false }),
    loadReview: () => ({ version: 1, notes: [] }),
    agentTargets: () => [],
    checkUpdate: () => null,
    loadBaseline: () => null,
    ready: () => { const out = stubs.__first ? [{ path: PATH, directory: false, source: false, stops: [], append: false }] : []; stubs.__first = false; return out; },
    // What Rust would return: its build, and the log as the frontend sent it.
    diagnostics: () => ({
      version: '0.10.3', buildId: 'abc1234', desktopTest: false, os: 'macos', osVersion: '15.1', arch: 'aarch64',
      pi: { installed: true, current: true }, skill: { installed: false, current: false }, rex: true,
      log: { path: '~/Library/Application Support/app.sidelit.desktop/logs/sidelit.log', entries: made.logError.mock.calls.map((call: any[]) => JSON.stringify(call[0])) },
    }),
  };
  const made: Record<string, any> = {};
  // The mocked module outlives vi.resetModules, so each boot starts it over.
  stubs.__reset = () => { disk = opened.snapshot; for (const fn of Object.values(made)) fn.mockClear(); };
  const api = new Proxy(made, { get: (_, name: string) => name === 'then' ? undefined : made[name] ??= vi.fn(async (...args: any[]) => calls[name]?.(...args)) });
  return { api };
});

const store = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), clear: () => store.clear() });
const clipboard = { writeText: vi.fn(async (_: string) => {}) };
Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
const reload = vi.fn();
let root: Root | undefined;
let unwatch = () => {};
afterEach(async () => { unwatch(); await act(async () => root?.unmount()); document.body.replaceChildren(); root = undefined; localStorage.clear(); vi.restoreAllMocks(); });
// The first import of the app reads and transforms every module it is made of: done here, once, not in the first
// test's time (tests/app-mount.test.tsx).
beforeAll(async () => { await import('../src/App'); }, 120_000);

const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
async function boot() {
  store.set('openMarkdownInScorro', 'false');
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  stubs.__mounts = { rich: 0, richGone: 0 };
  stubs.__events = {};
  stubs.__props = {};
  stubs.__first = true;
  stubs.__fail = '';
  stubs.__save = 'saved';
  stubs.__recovery = false;
  stubs.__storeFails = false;
  stubs.__copyGate = undefined;
  stubs.__storeGate = undefined;
  stubs.__crash = undefined;
  clipboard.writeText.mockClear();
  reload.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.resetModules();
  stubs.__reset?.();
  vi.spyOn(window.location, 'reload').mockImplementation(reload);
  const { default: App } = await import('../src/App');
  const { Recoverable } = await import('../src/ErrorScreen');
  // As main.tsx does.
  unwatch = (await import('../src/error-log')).watchWindow();
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<Recoverable><App /></Recoverable>));
  await settle();
  const { api } = await import('../src/api');
  return api as any;
}
const run = async (action: string) => { await act(async () => stubs.__events['menu-action']({ payload: action })); await settle(); };
const click = async (target: string | Element) => {
  await act(async () => { (typeof target === 'string' ? document.querySelector(target) as HTMLElement : target as HTMLElement).click(); });
  await settle();
};
const button = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === text) as HTMLButtonElement;
const edit = async (text: string) => { await act(async () => stubs.__props.rich.onChange(text)); await settle(); };
const DRAFT = `# ${SENTINEL}\n\nA ${SENTINEL} draft.\n`;
// Make App render again without changing anything a document holds.
const redraw = () => run('show-status-bar');

describe('a part that fails alone', () => {
  it('shows a message in place of the document view, keeps the draft, and Save still works', async () => {
    const api = await boot();
    await edit(DRAFT);
    stubs.__fail = 'rich';
    await redraw();
    const contained = document.querySelector('.contained')!;
    expect(contained.textContent).toContain('The document view stopped working. Your draft is kept, and Save still works.');
    expect(document.querySelector('nav.tabs')).not.toBeNull();
    expect(document.querySelector('.error-screen')).toBeNull();
    await run('save');
    expect(api.save).toHaveBeenCalledWith(PATH, 'h1', DRAFT);
    stubs.__fail = '';
    await click(button('Try again'));
    expect(document.querySelector('.stub-rich')).not.toBeNull();
    expect(api.logError).toHaveBeenCalledWith(expect.objectContaining({ part: 'the document view', name: 'Error' }));
  });

  it('leaves a healthy editor mounted when the sidebar fails', async () => {
    await boot();
    stubs.__fail = 'sidebar';
    // The sidebar opens with the document's folder; draw it again so it fails.
    if (!document.querySelector('aside.sidebar')) await click('button[aria-label="Toggle sidebar"]');
    await redraw();
    expect(document.querySelector('.contained')?.textContent).toContain('The sidebar stopped working.');
    expect(document.querySelector('.stub-rich')).not.toBeNull();
    expect(stubs.__mounts.rich).toBe(1);
    expect(stubs.__mounts.richGone).toBe(0);
  });

  it('gives the tree its keys back when the sidebar is tried again', async () => {
    await boot();
    if (!document.querySelector('aside.sidebar')) await click('button[aria-label="Toggle sidebar"]');
    stubs.__fail = 'sidebar';
    await redraw();
    stubs.__fail = '';
    await click(button('Try again'));
    const rows = [...document.querySelectorAll<HTMLElement>('aside.sidebar .tree-row')];
    expect(rows.length).toBeGreaterThan(1);
    expect(rows.filter((row) => row.getAttribute('tabindex') === '0')).toHaveLength(1);
    rows[0].focus();
    await act(async () => { rows[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); });
    expect(document.activeElement).toBe(rows[1]);
  });

  it("shows a failed Notes only while Notes is open, in the panel's own box", async () => {
    await boot();
    stubs.__fail = 'notes';
    await redraw();
    expect(document.querySelector('.contained-panel')).toBeNull();
    expect(document.body.textContent).not.toContain('Notes stopped working');
    await run('notes');
    const panel = document.querySelector('.review-panel.contained-panel')!;
    expect(panel.textContent).toContain('Notes stopped working. Saved notes are kept.');
    expect(panel.closest('.panel-slot')).not.toBeNull();
  });
});

describe('the error screen when App fails', () => {
  const crash = async (recovery = false) => {
    const api = await boot();
    stubs.__recovery = recovery;
    await edit(DRAFT);
    stubs.__fail = 'app';
    await redraw();
    expect(document.querySelector('.error-screen')).not.toBeNull();
    return api;
  };

  it('says what happened, lists the unsaved document, and shows the error under Details without a stack', async () => {
    await crash();
    expect(document.querySelector('h1')!.textContent).toBe('Sidelit ran into an error and cannot go on in this window.');
    const rows = [...document.querySelectorAll('.error-screen-documents li')];
    expect(rows).toHaveLength(1);
    expect(rows[0].querySelector('.error-screen-name')!.textContent).toBe('notes.md');
    const details = document.querySelector('.error-screen details pre')!.textContent!;
    expect(details).toMatch(/^Error: Cannot measure/);
    expect(details).not.toMatch(/\n\s+at /);
  });

  it('saves a draft through the same checked save, and says so', async () => {
    const api = await crash();
    api.save.mockClear();
    await click(button('Save'));
    expect(api.save).toHaveBeenCalledWith(PATH, 'h1', DRAFT);
    expect(document.querySelector('.error-screen-note')!.textContent).toBe('Saved.');
    expect(button('Save')).toBeUndefined();
  });

  it('does not overwrite a file that changed on disk', async () => {
    const api = await crash();
    stubs.__save = 'conflict';
    await click(button('Save'));
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.error-screen-note')!.textContent).toMatch(/^Not saved: the file on disk changed/);
    expect(button('Save')).toBeDefined();
  });

  it('saves a copy through the native save dialog and leaves the original alone', async () => {
    const api = await crash();
    await click(button('Save a copy…'));
    expect(api.copy).toHaveBeenCalledWith(PATH, DRAFT);
    expect(api.save).not.toHaveBeenCalled();
    expect(document.querySelector('.error-screen-note')!.textContent).toBe('A copy was saved as notes-copy.md. The draft here is still unsaved.');
  });

  it('asks before Reload Window discards drafts, and reloads at once when nothing is unsaved', async () => {
    await crash();
    await click(button('Reload Window'));
    expect(reload).not.toHaveBeenCalled();
    expect(document.querySelector('.error-screen-confirm')!.textContent).toContain('Discard unsaved changes to 1 document and reload the window?');
    await click(button('Cancel'));
    expect(document.querySelector('.error-screen-confirm')).toBeNull();
    await click(button('Reload Window'));
    await click(button('Discard and Reload'));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('asks again when a draft was saved after the question', async () => {
    await crash();
    await click(button('Reload Window'));
    await click(button('Save'));
    await click(button('Discard and Reload'));
    expect(reload).not.toHaveBeenCalled();
    expect(document.querySelector('.error-screen-status')!.textContent).toBe('What is unsaved changed. Try again.');
    await click(button('Reload Window'));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('answers Quit with the same question, and leaves only Quit and Copy Diagnostics on in the menu', async () => {
    const api = await crash();
    const menu = api.setMenuState.mock.calls.at(-1)[0];
    expect(menu.disabled).toContain('save');
    expect(menu.disabled).not.toContain('quit');
    expect(menu.disabled).not.toContain('diagnostics');
    await act(async () => stubs.__events['request-quit']({}));
    await settle();
    expect(api.quit).not.toHaveBeenCalled();
    await click(button('Discard and Quit'));
    expect(api.quit).toHaveBeenCalledTimes(1);
  });

  it('keeps failed private annotations through a crash until Retry succeeds or discard is explicit', async () => {
    const api = await crash();
    const { annotations } = await import('../src/annotations');
    const { heldStrings } = await import('../src/error-log');
    api.loadAnnotations.mockResolvedValue({ id: 'author', token: null, data: null });
    api.storeAnnotations.mockRejectedValueOnce('private cause').mockRejectedValueOnce('private cause');
    const file = annotations.open(PATH);
    await settle();
    const { createAnchor, parseDocument } = await import('@sidelit/scorro');
    const passage = createAnchor(parseDocument({ id: 'author', revision: '1', text: 'Private quote' }),
      { block: 0, start: 0, end: 7 })!;
    file.snapshot().memory!.update!({ highlights: [], notes: [{ kind: 'question', id: 'q1', text: ASKED, passage }] });
    await settle();
    expect(heldStrings()).toContain(ASKED);
    await click(button('Save'));
    await click(button('Reload Window'));
    expect(reload).not.toHaveBeenCalled();
    expect(document.querySelector('.error-screen-status')!.textContent).toContain('annotations');
    await click(button('Reload Window'));
    expect(document.querySelector('.error-screen-confirm')!.textContent).toContain('unsaved reading annotations');
    await click(button('Cancel'));
    api.storeAnnotations.mockResolvedValueOnce('saved');
    await click(button('Retry saving annotations'));
    await click(button('Reload Window'));
    expect(reload).toHaveBeenCalledTimes(1);
    annotations.forget(PATH);
    expect(heldStrings()).not.toContain(ASKED);
  });

  it('lists a draft that became unsaved after the failure, with its Save', async () => {
    await boot();
    stubs.__fail = 'app';
    await redraw();
    expect(document.querySelector('.error-screen p')!.textContent).toBe('Nothing was unsaved. Reload the window to go on.');
    const { documents } = await import('../src/open-documents');
    await act(async () => documents.edit(PATH, DRAFT));
    expect(document.querySelector('.error-screen-documents .error-screen-name')!.textContent).toBe('notes.md');
    expect(button('Save')).toBeDefined();
  });

  it('keeps an unsent request: its own row, Copy its text, and the same question before Reload', async () => {
    const api = await boot();
    await act(async () => stubs.__props.rich.onTextSelection({ type: 'text', text: `${SELECTED} line`, rect: { top: 0, left: 0, width: 10, height: 10 } }));
    await settle();
    await click('button[aria-label^="Request"]');
    await click('.stub-type');
    stubs.__fail = 'app';
    await redraw();
    expect(document.querySelector('.error-screen p')!.textContent).not.toContain('Nothing was unsaved');
    const row = document.querySelector('.error-screen-unsent')!;
    expect(row.textContent).toContain('A request you had not sent');
    await click(button('Copy its text'));
    expect(api.copyText).toHaveBeenLastCalledWith(`Please rewrite ${ASKED}\n\n> ${SELECTED} line`);
    expect(row.textContent).toContain('Copied.');
    await click(button('Reload Window'));
    expect(reload).not.toHaveBeenCalled();
    expect(document.querySelector('.error-screen-confirm')!.textContent).toContain('Discard a request you had not sent and reload the window?');
    await click(button('Discard and Reload'));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('writes a final checkpoint without the discarded drafts before it reloads', async () => {
    const api = await crash(true);
    await click(button('Reload Window'));
    expect(document.querySelector('.error-screen-confirm')!.textContent).not.toContain('Recovery may still offer');
    api.storeSession.mockClear();
    await click(button('Discard and Reload'));
    expect(api.storeSession).toHaveBeenCalledTimes(1);
    expect(api.storeSession.mock.calls[0][0].documents).toEqual([]);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('stays when the final checkpoint fails, says so once, and goes on the next time', async () => {
    const api = await crash(true);
    stubs.__storeFails = true;
    await click(button('Reload Window'));
    await click(button('Discard and Reload'));
    expect(reload).not.toHaveBeenCalled();
    expect(document.querySelector('.error-screen-status')!.textContent).toBe('Sidelit could not write the recovery checkpoint. Choose Reload Window again to go on without it.');
    await click(button('Reload Window'));
    expect(document.querySelector('.error-screen-confirm')!.textContent).toContain('Recovery may still offer its last checkpoint of them.');
    api.storeSession.mockClear();
    await click(button('Discard and Reload'));
    expect(api.storeSession).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload on a question about a draft that changed while its checkpoint was being written', async () => {
    const api = await crash(true);
    let finish = () => {};
    stubs.__storeGate = new Promise<void>((resolve) => { finish = resolve; });
    await click(button('Reload Window'));
    await click(button('Discard and Reload'));
    const { documents } = await import('../src/open-documents');
    await act(async () => documents.edit(PATH, DRAFT + ' More.'));
    await act(async () => finish());
    await settle();
    expect(reload).not.toHaveBeenCalled();
    expect(api.quit).not.toHaveBeenCalled();
    expect(document.querySelector('.error-screen-status')!.textContent).toBe('What is unsaved changed. Try again.');
  });

  it('keeps a draft changed while Reload Window dismisses a review', async () => {
    const api = await crash();
    const { verdicts } = await import('../src/verdicts');
    const { documents } = await import('../src/open-documents');
    let finish!: () => void;
    api.verdictDismiss.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    verdicts.arrive({ id: 'waiting' }, PATH, null);
    await click(button('Reload Window'));
    await click(button('Discard and Reload'));
    expect(finish).toBeDefined();
    await act(async () => documents.edit(PATH, DRAFT + ' More.'));
    await act(async () => finish());
    await settle();
    expect(reload).not.toHaveBeenCalled();
    expect(document.querySelector('.error-screen-status')!.textContent).toBe('What is unsaved changed. Try again.');
  });

  it('refuses to leave while the save dialog is open, from the button, the menu, and a window close', async () => {
    const api = await crash();
    let finish = () => {};
    stubs.__copyGate = new Promise<void>((resolve) => { finish = resolve; });
    await click(button('Save a copy…'));
    await act(async () => stubs.__events['request-quit']({}));
    await run('quit');
    expect(document.querySelector('.error-screen-confirm')).toBeNull();
    expect(document.querySelector('.error-screen-status')!.textContent).toBe('Finish the save dialog first.');
    expect(api.quit).not.toHaveBeenCalled();
    await act(async () => finish());
    await settle();
    await click(button('Reload Window'));
    expect(document.querySelector('.error-screen-confirm')).not.toBeNull();
  });
});

describe('Copy Diagnostics and the log', () => {
  it('hold no document text, draft, path, selection, or request text, before and after App fails', async () => {
    const api = await boot();
    await edit(DRAFT);
    // A selection and a request about it, both with the sentinel.
    await act(async () => stubs.__props.rich.onTextSelection({ type: 'text', text: `${SELECTED} line`, rect: { top: 0, left: 0, width: 10, height: 10 } }));
    await settle();
    await click('button[aria-label^="Request"]');
    await click('.stub-type');
    // From the menu while App is up.
    await run('diagnostics');
    expect(document.querySelector('.messages')!.textContent).toContain('Diagnostics copied.');
    // Errors that reach the window are logged and do not show the error screen. Each carries one source, in its
    // message and its name.
    const carrying = (word: string, step: number) => Object.assign(new RangeError(`Bad ${word} at step ${step}`), { name: `${word}.Failure` });
    for (const [step, word] of [SENTINEL, SELECTED, ASKED].entries()) {
      await act(async () => { window.dispatchEvent(new ErrorEvent('error', { error: carrying(word, step), message: word })); });
    }
    await act(async () => { const event = new Event('unhandledrejection') as any; event.reason = `${SENTINEL} rejected`; window.dispatchEvent(event); });
    expect(document.querySelector('.error-screen')).toBeNull();
    stubs.__crash = Object.assign(new Error(`Cannot measure “${SENTINEL}” in ${PATH}: ${SENTINEL} ${SELECTED} ${ASKED}`), { name: `${SELECTED}.${ASKED}` });
    stubs.__fail = 'app';
    await redraw();
    await click(button('Copy Diagnostics'));
    expect(document.querySelector('.error-screen-status')!.textContent).toBe('Diagnostics copied.');
    // Through Rust's pasteboard, which needs no click.
    const copies = api.copyText.mock.calls.map((call: string[]) => call[0]);
    expect(copies).toHaveLength(2);
    expect(clipboard.writeText).not.toHaveBeenCalled();
    const logged = JSON.stringify(api.logError.mock.calls);
    expect(api.logError.mock.calls.map((call: any[]) => call[0].part)).toEqual(expect.arrayContaining(['window', 'promise', 'app']));
    expect(api.logError.mock.calls.filter((call: any[]) => call[0].part === 'window')).toHaveLength(3);
    for (const text of [...copies, logged]) {
      for (const word of [SENTINEL, SELECTED, ASKED]) expect(text).not.toContain(word);
      expect(text).not.toContain('notes.md');
      expect(text).not.toContain('/Users/someone');
    }
    const text = copies[1];
    expect(text).toContain('Version: 0.10.3 (build abc1234)');
    expect(text).toContain('Documents: 1 open, 1 unsaved (markdown 1)');
    expect(text).toContain('Log: ~/Library/Application Support/app.sidelit.desktop/logs/sidelit.log');
  });

  it('falls back to the page clipboard when the native copy is not there', async () => {
    const api = await boot();
    api.copyText.mockRejectedValueOnce('Copying from Rust is only available on macOS');
    await run('diagnostics');
    expect(clipboard.writeText).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.messages')!.textContent).toContain('Diagnostics copied.');
  });
});
