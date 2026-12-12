import { describe, expect, it } from 'vitest';
import { DEFAULT_APPEARANCE } from '../src/appearance';
import { SHOWN_KEY, SWITCHES, allShown, parseShown, readShown, serializeShown, switchId, switchOf, writeShown } from '../src/shown';
import { menuState, type Facts } from '../src/availability';
import { BY_ID } from '../src/shortcuts';

const memory = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } }; };

describe('the Show switches', () => {
  it('are six, all off when nothing is saved', () => {
    expect(SWITCHES.map(s => s.label)).toEqual(['Status Bar', 'Request Details', 'Toolbar: Open File', 'Toolbar: Dev Server', 'Toolbar: Inspect', 'Toolbar: Notes']);
    expect(parseShown(null)).toEqual(allShown(false));
    expect(Object.values(readShown(memory()))).toEqual([false, false, false, false, false, false]);
  });
  it('read malformed or foreign data as all off', () => {
    for (const bad of ['', '{', 'null', '[]', '42', '"status-bar"', 'true', '{"status-bar":"true"}', '{"status-bar":1}', 'x'.repeat(5000)]) expect(parseShown(bad), bad.slice(0, 20)).toEqual(allShown(false));
  });
  it('ignore unknown keys and keep the known ones', () => {
    expect(parseShown('{"status-bar":true,"nonsense":true,"toolbar-notes":false}')).toEqual({ ...allShown(false), 'status-bar': true });
  });
  it('round trip through storage', () => {
    const store = memory();
    const on = { ...allShown(false), 'toolbar-inspect': true, 'request-details': true };
    writeShown(on, store);
    expect(store.m.get(SHOWN_KEY)).toBe(serializeShown(on));
    expect(readShown(store)).toEqual(on);
  });
  it('survive a store that throws', () => {
    const broken = { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); } };
    expect(readShown(broken)).toEqual(allShown(false));
    expect(() => writeShown(allShown(true), broken)).not.toThrow();
  });
  it('have a table row each, found again by id, that works behind a panel', () => {
    for (const s of SWITCHES) {
      expect(BY_ID.get(switchId(s.name))).toMatchObject({ label: s.label, menu: 'View → Show', keys: [], composing: true });
      expect(switchOf(switchId(s.name))).toBe(s.name);
    }
    expect(switchOf('sidebar')).toBeUndefined();
  });
  it('get a check mark in the native menu while on', () => {
    const facts: Facts = { doc: true, serverUrl: false, format: 'markdown', findable: true, findOpen: false, walk: false, changesShown: false, size: 16, checkingUpdate: false, target: true };
    const ids = SWITCHES.map(s => switchId(s.name));
    const now = { appearance: DEFAULT_APPEARANCE, font: 'plex', sidebar: false, editing: false, inspecting: false, fullWidth: false };
    expect(menuState(ids, facts, now).checked).toEqual(['appearance-dark', 'theme-stillwater-light', 'theme-stillwater-deep', 'font-plex']);
    expect(menuState(ids, facts, { ...now, shown: { ...allShown(false), 'status-bar': true } }).checked).toContain('show-status-bar');
  });
});
