import { describe, expect, it } from 'vitest';
import { NATIVE, BY_ID } from '../src/shortcuts';
import { historyReachable, menuState, surfaceBlocks, why, type Facts } from '../src/availability';

const open: Facts = { doc: true, serverUrl: false, format: 'markdown', findable: true, findOpen: true, walk: true, changesShown: true, size: 16, checkingUpdate: false, target: true };
const none = { dialog: false, panel: false, busy: false };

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
  const choices = { theme: 'system', font: 'plex', sidebar: true, editing: false, inspecting: false, fullWidth: false };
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
    const choices = { theme: 'system', font: 'plex', sidebar: true, editing: false, inspecting: false, fullWidth: false };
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
