import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { FORMAT_KEY, STORAGE_FORMAT, storageNewer, windowStore } from '../src/storage';
import { readShown, SHOWN_KEY, writeShown, allShown } from '../src/shown';
import { emptyReview, NOTES_LEFT_ALONE, ReviewNotes } from '../src/review';
import { diagnosticsText } from '../src/diagnostics';
import { Baselines } from '../src/baselines';
import { Documents } from '../src/documents';
import { targetBlocked } from '../src/agent-targets';
import { Requests } from '../src/requests';
import type { AgentTarget } from '../src/api';

// What 0.12 kept in the window's storage, written by its own code in the commit that added tests/fixtures/compat.
const saved: Record<string, string> = JSON.parse(readFileSync('tests/fixtures/compat/0.12/local-storage.json', 'utf8'));

class Memory {
  m = new Map<string, string>();
  getItem(key: string) { return this.m.get(key) ?? null; }
  setItem(key: string, value: string) { this.m.set(key, value); }
  removeItem(key: string) { this.m.delete(key); }
  clear() { this.m.clear(); }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  get length() { return this.m.size; }
}
let memory: Memory;
beforeEach(() => { memory = new Memory(); vi.stubGlobal('localStorage', memory); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("the window's storage", () => {
  it('reads what 0.12 kept, which names no format, and names its format with the first write', () => {
    for (const [key, value] of Object.entries(saved)) memory.setItem(key, value);
    expect(storageNewer()).toBeUndefined();
    for (const [key, value] of Object.entries(saved)) expect(windowStore.getItem(key), key).toBe(value);
    expect(readShown()).toEqual(JSON.parse(saved[SHOWN_KEY]));
    windowStore.setItem('fontSize', '18');
    expect(memory.getItem(FORMAT_KEY)).toBe(String(STORAGE_FORMAT));
    expect(memory.getItem('fontSize')).toBe('18');
  });

  it("neither reads nor writes a newer Sidelit's preferences", () => {
    for (const [key, value] of Object.entries(saved)) memory.setItem(key, value);
    memory.setItem(FORMAT_KEY, String(STORAGE_FORMAT + 1));
    const before = new Map(memory.m);
    expect(storageNewer()).toBe(STORAGE_FORMAT + 1);
    expect(windowStore.getItem('themePreference')).toBeNull();
    windowStore.setItem('themePreference', 'dark');
    writeShown(allShown(true));
    expect(memory.m).toEqual(before);
  });

  it('keeps Show switches it does not know when it writes its own', () => {
    memory.setItem(SHOWN_KEY, JSON.stringify({ 'status-bar': false, 'a-later-switch': true }));
    writeShown({ ...readShown(), 'status-bar': true });
    expect(JSON.parse(memory.getItem(SHOWN_KEY)!)).toMatchObject({ 'status-bar': true, 'a-later-switch': true });
  });
});

describe('saved data from a newer Sidelit', () => {
  it('shows no notes, saves none, and deletes none', async () => {
    const io = {
      loadReview: vi.fn(async () => ({ ...emptyReview(), newer: 2 })),
      storeReview: vi.fn(async () => {}),
      sendReview: vi.fn(), feedbackStatus: vi.fn(),
    };
    const store = new ReviewNotes(io as any);
    await store.load();
    expect(store.snapshot()).toMatchObject({ ready: true, newer: 2, record: { notes: [] } });
    await expect(store.clear()).rejects.toThrow(NOTES_LEFT_ALONE);
    expect(io.storeReview).not.toHaveBeenCalled();
  });

  it('leaves marks alone and says so once for the document', async () => {
    const disk = { text: '# Now\n', hash: 'h' };
    const documents = new Documents({ read: async () => disk, save: async () => { throw Error('unused'); } });
    const store = { loadBaseline: vi.fn(async () => ({ newer: 2 })), storeBaseline: vi.fn(async () => {}) };
    const leftAlone = vi.fn();
    const baselines = new Baselines(documents, store, () => {}, leftAlone);
    documents.subscribe(() => baselines.sync());
    documents.open({ path: '/repo/doc.md', parent: '/repo', snapshot: disk });
    await vi.waitFor(() => expect(leftAlone).toHaveBeenCalledWith('/repo/doc.md'));
    documents.edit('/repo/doc.md', '# Later\n');
    await new Promise(resolve => setTimeout(resolve));
    expect(leftAlone).toHaveBeenCalledTimes(1);
  });

  it('says in Copy Diagnostics what was left alone, without a path', () => {
    const text = diagnosticsText({ version: '0.13.0', buildId: 'b', desktopTest: false, os: 'linux', osVersion: null, arch: 'x86_64', pi: null, skill: null, rex: false, newer: { notes: 2, recovery: 3, marks: 1 } },
      { theme: 'system', resolved: 'stillwater-deep', font: 'plex', size: 16, fullWidth: false, shown: allShown(false), open: 0, unsaved: 0, formats: {}, storageNewer: 2 });
    expect(text).toContain('Left alone, saved by a newer Sidelit: notes (format 2), recovery data (format 3), marks for 1 document, window preferences (format 2)');
    expect(text).not.toContain('/');
  });
});

describe("a session whose extension this app cannot use", () => {
  const target = (protocolProblem: AgentTarget['protocolProblem']): AgentTarget => ({ id: 'pi:1', label: 'Pi', projectRoot: '/repo', busy: false, connected: true, protocolProblem });

  it('is not sent to, and the window says which side to update', async () => {
    expect(targetBlocked('pi:1', target('older'))).toContain('older than this Sidelit');
    expect(targetBlocked('pi:1', target('newer'))).toContain('newer than this Sidelit');
    expect(targetBlocked('pi:1', target(null))).toBeUndefined();
    const transport = { sendFeedback: vi.fn(), feedbackStatus: vi.fn() };
    const requests = new Requests(transport as any);
    const message = { id: 'm1', source: 'sidelit', projectRoot: '/repo', intent: 'explain', document: { path: '/repo/doc.md', format: 'markdown', revision: 1, diskHash: 'h', unsaved: false }, selection: { type: 'text', text: 'x' }, instruction: '' } as any;
    await expect(requests.send(message, target('older'), message)).rejects.toThrow('nothing was sent');
    expect(transport.sendFeedback).not.toHaveBeenCalled();
    // Nothing became a delivery attempt.
    expect(requests.snapshot()).toEqual([]);
  });
});
