import { describe, expect, it } from 'vitest';
import { NATIVE, BY_ID } from '../src/shortcuts';
import { surfaceBlocks, why, type Facts } from '../src/availability';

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
    expect(surfaceBlocks('save', panel)).toBe(true);
    expect(surfaceBlocks('sidebar', panel)).toBe(false);
    expect(surfaceBlocks('inspect', panel)).toBe(false);
  });
});
