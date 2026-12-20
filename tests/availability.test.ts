import { describe, expect, it } from 'vitest';
import { DEFAULT_APPEARANCE } from '../src/appearance';
import { NATIVE, BY_ID } from '../src/shortcuts';
import { ONLY_MARKDOWN, OPEN_FIRST, TOO_LARGE_TO_PRINT, historyReachable, menuState, surfaceBlocks, why, type Facts } from '../src/availability';
import { NOT_TEXT } from '../src/formats';

describe('Export as HTML and Print', () => {
  const open: Facts = { doc: true, serverUrl: false, format: 'markdown', findable: true, findOpen: true, walk: true, changesShown: true, size: 16, checkingUpdate: false, target: true };
  it('are on for a Markdown page from Read, Edit, or Source, and on another machine', () => {
    for (const id of ['export-html', 'print']) {
      for (const mode of ['rendered', 'source'] as const) expect(why(id, { ...open, mode }), id).toBeUndefined();
      expect(why(id, { ...open, remote: 'arthur' }), id).toBeUndefined();
      expect(why(id, { ...open, length: 300 * 1024 }), id).toBeUndefined();
    }
  });
  it('say why they are off: nothing open, a server preview, HTML, MDX, code, a page Read will not draw, or one past the Read limit', () => {
    for (const id of ['export-html', 'print']) {
      expect(why(id, { ...open, doc: false })).toBe(OPEN_FIRST);
      expect(why(id, { ...open, format: 'html' })).toBe(ONLY_MARKDOWN);
      expect(why(id, { ...open, format: 'mdx' })).toBe(ONLY_MARKDOWN);
      expect(why(id, { ...open, format: 'text' })).toBe(NOT_TEXT);
      expect(why(id, { ...open, reason: 'Held back' })).toBe('Held back');
      expect(why(id, { ...open, length: 600 * 1024 })).toBe(TOO_LARGE_TO_PRINT);
      expect(why(id, { ...open, serverUrl: true })).toBeTruthy();
    }
  });
});

const open: Facts = { doc: true, serverUrl: false, format: 'markdown', findable: true, findOpen: true, walk: true, changesShown: true, size: 16, checkingUpdate: false, target: true };
const none = { dialog: false, panel: false, busy: false };

describe('Open Scorro Reader', () => {
  it('reads local and remote Markdown even beyond the editor limits', () => {
    const large = { ...open, mode: 'source' as const, length: 600 * 1024 };
    expect(why('scorro', large)).toBeUndefined();
    expect(why('mode-read', large)).toBeTruthy();
    expect(why('mode-edit', large)).toBeTruthy();
    expect(why('mode-read', { ...large, readInScorro: true })).toBeUndefined();
    expect(why('mode-read', { ...large, readInScorro: true, remote: 'arthur' })).toBeUndefined();
    expect(why('scorro', { ...open, remote: 'arthur' })).toBeUndefined();
    expect(why('scorro', { ...open, clipboard: true })).toBeUndefined();
    expect(why('scorro', { ...open, editing: true })).toBeUndefined();
    for (const unavailable of [
      { doc: false }, { format: 'mdx' }, { format: 'html' }, { format: 'text' }, { comparing: true },
      { stagedPlan: true }, { serverUrl: true },
    ]) expect(why('scorro', { ...open, ...unavailable })).toBeTruthy();
  });
});

describe('a draft stays saveable', () => {
  it('saves, and switches Read and Source by key, while a dev-server preview is showing', () => {
    const preview = { ...open, serverUrl: true };
    expect(why('save', preview)).toBeUndefined();
    expect(why('mode-toggle', preview)).toBeUndefined();
    expect(why('save', { ...open, doc: false })).toBe('Open a document first');
  });
});

describe('a key and a native menu item pass the same check', () => {
  const ids = NATIVE.map(c => c.id).filter(id => id !== 'quit' && id !== 'undo' && id !== 'redo');
  it('waits for every menu action while a dialog is open or the window is busy', () => {
    for (const id of ids) {
      expect(surfaceBlocks(id, { ...none, dialog: true }), id).toBe(true);
      expect(surfaceBlocks(id, { ...none, busy: true }), id).toBe(true);
      expect(surfaceBlocks(id, none), id).toBe(false);
    }
  });
  it('while the composer or Notes is open, lets through only the actions that serve it', () => {
    const panel = { ...none, panel: true };
    for (const id of ids) expect(surfaceBlocks(id, panel), id).toBe(!BY_ID.get(id)!.composing);
    expect(surfaceBlocks('stop-next', panel)).toBe(true);
    expect(surfaceBlocks('change-next', panel)).toBe(true);
    // Saving moves the disk baseline under the request's unsaved-changes attachment, and Close Tab closes the document under it: both wait.
    for (const id of ['save', 'save-as', 'close']) { expect(BY_ID.get(id)!.composing, id).toBeFalsy(); expect(surfaceBlocks(id, panel), id).toBe(true); }
    expect(surfaceBlocks('new', panel)).toBe(true);
    expect(surfaceBlocks('sidebar', panel)).toBe(false);
    expect(surfaceBlocks('inspect', panel)).toBe(false);
  });
});

describe('the native menu shows what a key would do', () => {
  const choices = { appearance: DEFAULT_APPEARANCE, font: 'plex', sidebar: true, editing: false, inspecting: false, fullWidth: false };
  const ids = NATIVE.map(c => c.id);
  it('greys exactly the items a key would ignore, except Quit, Undo, and Redo', () => {
    const panel = { ...none, panel: true };
    const off = menuState(ids, open, choices, panel).disabled;
    for (const id of ids) {
      if (['quit', 'undo', 'redo'].includes(id)) expect(off, id).not.toContain(id);
      else expect(off.includes(id), id).toBe(surfaceBlocks(id, panel) || !!why(id, open));
    }
    for (const id of ['save', 'save-as', 'close']) expect(off, id).toContain(id);
    expect(off).toContain('new');
  });
  it('greys the document items while a dialog is open', () => {
    const off = menuState(ids, open, choices, { ...none, dialog: true }).disabled;
    expect(off).toContain('save'); expect(off).not.toContain('quit');
  });
});

describe('Undo and Redo', () => {
  it('are greyed in the native menu while the window is busy, and only then', () => {
    const choices = { appearance: DEFAULT_APPEARANCE, font: 'plex', sidebar: true, editing: false, inspecting: false, fullWidth: false };
    const ids = ['undo', 'redo', 'quit'];
    expect(menuState(ids, open, choices, { ...none, busy: true }).disabled).toEqual(['undo', 'redo']);
    expect(menuState(ids, open, choices, { ...none, dialog: true }).disabled).toEqual([]);
    expect(menuState(ids, open, choices, none).disabled).toEqual([]);
  });
  it('never reach the document behind a dialog or Notes', () => {
    expect(historyReachable(none, false)).toBe(true);
    expect(historyReachable({ ...none, dialog: true }, false)).toBe(false);
    expect(historyReachable({ ...none, panel: true }, true)).toBe(false);
  });
});

describe('an action that would do nothing says so', () => {
  it('turns Find Next and Previous off with fewer than two matches', () => {
    for (const id of ['find-next', 'find-prev']) {
      expect(why(id, { ...open, findCount: 0 }), id).toBe('No other match to go to');
      expect(why(id, { ...open, findCount: 1 }), id).toBe('No other match to go to');
      expect(why(id, { ...open, findCount: 2 }), id).toBeUndefined();
    }
  });
  it('turns the walkthrough off at its ends', () => {
    expect(why('stop-next', { ...open, walkAt: { index: 2, length: 3 } })).toBe('This is the last stop');
    expect(why('stop-prev', { ...open, walkAt: { index: 2, length: 3 } })).toBeUndefined();
    expect(why('stop-prev', { ...open, walkAt: { index: 0, length: 3 } })).toBe('This is the first stop');
    expect(why('stop-next', { ...open, walkAt: { index: 0, length: 3 } })).toBeUndefined();
  });
  it('turns Switch Between Read and Source off where the fidelity gate keeps the page in Source', () => {
    const gate = 'This page has syntax the rich editor would lose.';
    expect(why('mode-toggle', { ...open, mode: 'source', reason: gate })).toBe(gate);
    expect(why('mode-toggle', { ...open, mode: 'rendered', reason: gate })).toBeUndefined();
    expect(why('mode-toggle', { ...open, mode: 'source' })).toBeUndefined();
    expect(why('mode-toggle', { ...open, format: 'html', mode: 'source', reason: gate })).toBeUndefined();
  });
});
