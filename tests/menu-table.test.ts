import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_APPEARANCE, INTERFACE_FONTS, THEMES } from '../src/appearance';
import { BY_ID, COMMANDS, FRAME_KEYS, HANDLED, NATIVE, accelerator, commandFor, glyphs, matches, words } from '../src/shortcuts';
import { SWITCHES, switchId } from '../src/shown';
import { blockedReason, menuState, surfaceBlocks, why, type Facts } from '../src/availability';
import { EDIT_LIMIT, READ_LIMIT, TOO_LARGE_TO_EDIT, TOO_LARGE_TO_READ } from '../src/fidelity';

const rust = readFileSync('src-tauri/src/menu.rs', 'utf8');
// `item("id", "Label", Some("Accel"))` and `check(...)` rows of the Rust table.
const native = [...rust.matchAll(/\b(item|check)\(\s*"([^"]+)",\s*"([^"]+)",\s*(None|Some\("([^"]+)"\))\s*,?\s*\)/g)]
  .map(m => ({ id: m[2], label: m[3], accel: m[5]?.replace(/\\\\/g, '\\'), check: m[1] === 'check' }));

describe('the native menu and the shortcut table are one list', () => {
  it('has every menu item in the table, with the same label and the same first key', () => {
    expect(native.length).toBeGreaterThan(40);
    for (const item of native) {
      const command = BY_ID.get(item.id);
      expect(command, `${item.id} is in the table`).toBeDefined();
      expect(command!.label).toBe(item.label);
      expect(command!.keys[0] ? accelerator(command!.keys[0]) : undefined, item.id).toBe(item.accel);
    }
  });
  it('has no table row with a menu that the Rust menu lacks', () => {
    expect(NATIVE.map(c => c.id).sort()).toEqual(native.map(n => n.id).sort());
  });
  it('checks the same items the window can mark', () => {
    const checks = native.filter(n => n.check).map(n => n.id).sort();
    expect(checks).toEqual(['full-width', 'inspect', 'notify', ...SWITCHES.map(w => switchId(w.name)), 'mode-edit', 'mode-read', 'mode-source', 'sidebar', ...THEMES.map(t => `theme-${t}`), 'appearance-dark', 'appearance-light', 'appearance-system', ...INTERFACE_FONTS.map(f => `font-${f}`)].sort());
  });
  it('gives no two actions the same key', () => {
    const seen = new Map<string, string>();
    for (const command of COMMANDS) for (const key of command.keys) {
      const k = words(key) + (command.where ?? '');
      expect(seen.get(k), `${k} is on ${command.id} and ${seen.get(k)}`).toBeUndefined();
      seen.set(k, command.id);
    }
  });
});

describe('keys', () => {
  const press = (key: string, mods: Partial<Record<'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey', boolean>> = {}) => ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods });
  it('gives Search in Files Command-Shift-F and moves the request to Command-Shift-A', () => {
    expect(commandFor(press('F', { metaKey: true, shiftKey: true }))?.id).toBe('search');
    expect(commandFor(press('f', { ctrlKey: true, shiftKey: true }))?.id).toBe('search');
    expect(commandFor(press('A', { metaKey: true, shiftKey: true }))?.id).toBe('request');
    expect(commandFor(press('f', { metaKey: true }))?.id).toBe('find');
  });
  it('steps with F8 and F9 and with a second binding that needs Command and Control together', () => {
    expect(commandFor(press('F8'))?.id).toBe('change-next');
    expect(commandFor(press('F8', { shiftKey: true }))?.id).toBe('change-prev');
    expect(commandFor(press('ArrowDown', { metaKey: true, ctrlKey: true }))?.id).toBe('change-next');
    expect(commandFor(press('ArrowUp', { metaKey: true, ctrlKey: true }))?.id).toBe('change-prev');
    expect(commandFor(press('ArrowRight', { metaKey: true, ctrlKey: true }))?.id).toBe('forward');
    expect(commandFor(press('ArrowLeft', { metaKey: true, ctrlKey: true }))?.id).toBe('back');
    expect(commandFor(press('ArrowRight', { metaKey: true, ctrlKey: true, altKey: true }))?.id).toBe('stop-next');
    expect(commandFor(press('ArrowLeft', { metaKey: true, ctrlKey: true, altKey: true }))?.id).toBe('stop-prev');
    // A bare arrow, or Command alone, is an editor's.
    expect(commandFor(press('ArrowDown'))).toBeUndefined();
    expect(commandFor(press('ArrowDown', { metaKey: true }))).toBeUndefined();
  });
  it('keeps the size keys, with or without Shift on the plus', () => {
    expect(commandFor(press('=', { metaKey: true }))?.id).toBe('size-up');
    expect(commandFor(press('+', { metaKey: true, shiftKey: true }))?.id).toBe('size-up');
    expect(commandFor(press('-', { ctrlKey: true }))?.id).toBe('size-down');
    expect(commandFor(press('0', { metaKey: true }))?.id).toBe('size-reset');
  });
  it('resolves Command-K and Ctrl-K to the palette, held by a dialog but not by a panel', () => {
    // Only the table lookup is tested here. App.tsx's capture-phase handler is not mounted by any test.
    expect(commandFor(press('k', { metaKey: true }))?.id).toBe('palette');
    expect(commandFor(press('K', { ctrlKey: true }))?.id).toBe('palette');
    expect(commandFor(press('k', { metaKey: true, shiftKey: true }))).toBeUndefined();
    expect(surfaceBlocks('palette', { dialog: false, panel: true, busy: false })).toBe(false);
    expect(surfaceBlocks('palette', { dialog: true, panel: false, busy: false })).toBe(true);
    expect(blockedReason('save', { dialog: false, panel: true, busy: false })).toMatch(/request or Notes/);
    expect(blockedReason('save', { dialog: false, panel: false, busy: false })).toBeUndefined();
  });
  it('passes a reason for Undo and Redo through only when one is given (the native menu gives none)', () => {
    expect(why('undo', facts({ historyReason: 'Close Notes first' }))).toBe('Close Notes first');
    expect(why('redo', facts({ historyReason: 'Close Notes first' }))).toBe('Close Notes first');
    expect(why('undo', facts())).toBeUndefined();
  });
  it('gives the palette the same why-and-surface availability as the native menu for every item, before the palette adds historyReason', () => {
    const ids = NATIVE.map(c => c.id);
    const all: Facts[] = [facts(), facts({ doc: false, target: false, findable: false }), facts({ serverUrl: true }), facts({ format: 'html' }), facts({ size: 28 }), facts({ checkingUpdate: true })];
    const surfaces = [false, true].flatMap(dialog => [false, true].flatMap(panel => [false, true].map(busy => ({ dialog, panel, busy }))));
    for (const f of all) for (const surface of surfaces) {
      const native = new Set(menuState(ids, f, { appearance: DEFAULT_APPEARANCE, font: 'plex', sidebar: false, editing: false, inspecting: false, fullWidth: false }, surface).disabled);
      for (const id of ids) {
        // The palette's one extra: `historyReason`, which is left out here, as the native menu cannot know where focus is.
        const palette = !!(why(id, f) || blockedReason(id, surface));
        expect(palette, `${id} ${JSON.stringify(surface)}`).toBe(native.has(id));
      }
    }
    // Quit runs its own approvals, so a panel never holds it.
    expect(blockedReason('quit', { dialog: false, panel: true, busy: false })).toBeUndefined();
  });
  it('does not take a key an editor owns', () => {
    expect(commandFor(press('b', { metaKey: true }))).toBeUndefined();
    expect(commandFor(press('Enter', { metaKey: true }))).toBeUndefined();
    expect(commandFor(press('f', { metaKey: true, altKey: true }))).toBeUndefined();
  });
  it('writes a key as the menu and the guide do', () => {
    expect(glyphs(BY_ID.get('search')!.keys[0])).toBe('⇧⌘F');
    expect(words(BY_ID.get('search')!.keys[0])).toBe('Cmd/Ctrl+Shift+F');
    expect(words(BY_ID.get('forward')!.keys[0])).toBe('Cmd+Ctrl+Right');
    expect(matches(BY_ID.get('mode-toggle')!.keys[0], press('\\', { metaKey: true }))).toBe(true);
  });
  it('lets a preview frame pass up exactly the letters the bridge sends', () => {
    expect(Object.keys(FRAME_KEYS).sort()).toEqual(['a', 'e', 'f', 'i', 'k', 'r']);
    const bridge = readFileSync('extensions/preview-bridge/sidelit.js', 'utf8');
    const sent = /\[((?:'[a-z]', ?)*'[a-z]')\]\.includes\(event\.key\.toLowerCase\(\)\)/.exec(bridge)!;
    expect(sent[1].replace(/['\s]/g, '').split(',').sort()).toEqual(Object.keys(FRAME_KEYS).sort());
  });
  it('writes every keyed action into the shortcuts page with its key, and every menu item by its label', () => {
    const guide = readFileSync('docs/shortcuts.md', 'utf8');
    for (const command of HANDLED.concat(COMMANDS.filter(c => !c.menu))) {
      for (const key of command.keys) expect(guide, `${command.id}: ${words(key)}`).toContain(words(key));
    }
    for (const command of NATIVE) expect(guide, command.id).toContain(command.label);
  });
});

const facts = (more: Partial<Facts> = {}): Facts => ({ doc: true, serverUrl: false, format: 'markdown', findable: true, findOpen: false, walk: false, changesShown: false, size: 16, checkingUpdate: false, target: true, ...more });
describe('Settings', () => {
  it('is in the Sidelit menu with Command-comma, and the key is its own', () => {
    expect(BY_ID.get('settings')).toMatchObject({ label: 'Settings…', menu: 'Sidelit' });
    expect(words(BY_ID.get('settings')!.keys[0])).toBe('Cmd/Ctrl+,');
    expect(commandFor({ key: ',', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false })?.id).toBe('settings');
  });
  it('keeps the preferences it lists live behind it, and everything else waiting', () => {
    const open = { dialog: true, panel: false, busy: false, settings: true };
    for (const id of ['theme-light', 'appearance-system', 'appearance-light', 'appearance-dark', 'font-system', 'size-up', 'size-reset', 'full-width', 'notify', ...SWITCHES.map(s => switchId(s.name))]) expect(surfaceBlocks(id, open), id).toBe(false);
    for (const id of ['session', 'save', 'new', 'settings', 'agents', 'sidebar']) expect(surfaceBlocks(id, open), id).toBe(true);
    // Another dialog keeps them waiting, and so does a busy window.
    expect(surfaceBlocks('theme-light', { ...open, settings: false })).toBe(true);
    expect(surfaceBlocks('theme-light', { ...open, busy: true })).toBe(true);
  });
});

describe('which menu items apply', () => {
  it('turns off what needs a document when there is none, with the toolbar\'s own words', () => {
    const none = facts({ doc: false, target: false, findable: false });
    for (const id of ['save', 'save-as', 'close', 'compare', 'links', 'mode-read', 'mode-edit', 'mode-source', 'mode-toggle', 'inspect', 'request', 'refresh', 'find']) expect(why(id, none), id).toBeTruthy();
    expect(why('compare', none)).toBe('Open a document first');
    expect(why('search', none)).toBeUndefined();
    expect(why('new', none)).toBeUndefined();
  });
  it('turns Edit off for HTML and for a page the fidelity gate holds in Source', () => {
    expect(why('mode-edit', facts({ format: 'html' }))).toMatch(/no rendered editing/);
    expect(why('mode-edit', facts({ reason: 'Unsupported frontmatter.' }))).toBe('Unsupported frontmatter.');
    expect(why('mode-read', facts({ reason: 'Unsupported frontmatter.' }))).toBe('Unsupported frontmatter.');
    expect(why('mode-edit', facts())).toBeUndefined();
  });
  it('turns Edit off past the size limit for Edit, and Read too past the one for Read, in one sentence', () => {
    const editing = facts({ length: EDIT_LIMIT + 1, mode: 'source' }), reading = facts({ length: READ_LIMIT + 1, mode: 'source' });
    expect(why('mode-edit', editing)).toBe(TOO_LARGE_TO_EDIT);
    expect(why('mode-read', editing)).toBeUndefined();
    expect(why('mode-toggle', editing)).toBeUndefined();
    for (const id of ['mode-read', 'mode-edit', 'mode-toggle']) expect(why(id, reading), id).toBe(TOO_LARGE_TO_READ);
    // The fidelity gate's own reason comes first; HTML has no size limit.
    expect(why('mode-edit', facts({ length: EDIT_LIMIT + 1, reason: 'A byte-order mark is preserved in Source mode.' }))).toContain('byte-order');
    expect(why('mode-read', facts({ length: READ_LIMIT + 1, format: 'html' }))).toBeUndefined();
    expect(why('mode-edit', facts({ length: EDIT_LIMIT }))).toBeUndefined();
    // The limit is for choosing Edit: a page already in Edit stays there as it grows.
    expect(why('mode-edit', facts({ length: EDIT_LIMIT + 1, mode: 'rendered', editing: true }))).toBeUndefined();
    expect(why('mode-edit', facts({ length: EDIT_LIMIT + 1, mode: 'rendered', editing: false }))).toBe(TOO_LARGE_TO_EDIT);
    for (const reason of [TOO_LARGE_TO_EDIT, TOO_LARGE_TO_READ]) expect(reason.match(/[.!?](\s|$)/g)).toHaveLength(1);
    // The native menu greys out the same items.
    expect(menuState(['mode-read', 'mode-edit'], editing, { appearance: DEFAULT_APPEARANCE, font: 'plex', sidebar: false, editing: false, inspecting: false, fullWidth: false }).disabled).toEqual(['mode-edit']);
  });
  it('turns the tools off beside a server preview, and stepping off when there is nothing to step', () => {
    expect(why('links', facts({ serverUrl: true }))).toBe('Close the server preview first');
    expect(why('change-next', facts())).toBeTruthy();
    expect(why('change-next', facts({ changesShown: true }))).toBeUndefined();
    expect(why('stop-prev', facts())).toBeTruthy();
    expect(why('stop-prev', facts({ walk: true }))).toBeUndefined();
    expect(why('find-next', facts())).toBeTruthy();
    expect(why('find-next', facts({ findOpen: true }))).toBeUndefined();
  });
  it('keeps Full Width in View, always available, and checked only while the cap is off', () => {
    expect(BY_ID.get('full-width')).toMatchObject({ label: 'Full Width', menu: 'View', keys: [] });
    expect(why('full-width', facts({ doc: false, target: false }))).toBeUndefined();
    const ids = NATIVE.map(c => c.id);
    const now = { appearance: DEFAULT_APPEARANCE, font: 'plex', sidebar: true, mode: 'rendered' as const, editing: false, inspecting: false, fullWidth: false };
    expect(menuState(ids, facts(), now).checked).not.toContain('full-width');
    expect(menuState(ids, facts(), { ...now, fullWidth: true }).checked).toContain('full-width');
  });
  it('keeps the notification switch in the Sidelit menu, always available, and checked while it is on', () => {
    expect(BY_ID.get('notify')).toMatchObject({ label: 'Notify When a Document Arrives', menu: 'Sidelit', keys: [], composing: true });
    expect(why('notify', facts({ doc: false, target: false }))).toBeUndefined();
    const ids = NATIVE.map(c => c.id);
    const now = { appearance: DEFAULT_APPEARANCE, font: 'plex', sidebar: true, mode: 'rendered' as const, editing: false, inspecting: false, fullWidth: false };
    expect(menuState(ids, facts(), now).checked).not.toContain('notify');
    expect(menuState(ids, facts(), { ...now, notify: false }).checked).not.toContain('notify');
    expect(menuState(ids, facts(), { ...now, notify: true }).checked).toContain('notify');
    expect(menuState(ids, facts(), { ...now, notify: true }, { dialog: false, panel: true, busy: false }).disabled).not.toContain('notify');
  });
  it('stops the size items at the ends', () => {
    expect(why('size-up', facts({ size: 28 }))).toMatch(/largest/);
    expect(why('size-down', facts({ size: 12 }))).toMatch(/smallest/);
    expect(why('size-down', facts())).toBeUndefined();
  });
  it('checks the current theme, font, sidebar, and mode, and follows a change', () => {
    const ids = NATIVE.map(c => c.id);
    const now = { appearance: DEFAULT_APPEARANCE, font: 'plex', sidebar: true, mode: 'rendered' as const, editing: false, inspecting: false, fullWidth: false };
    expect(menuState(ids, facts(), now).checked.sort()).toEqual(['appearance-dark', 'font-plex', 'mode-read', 'sidebar', 'theme-stillwater-deep', 'theme-stillwater-light']);
    const later = menuState(ids, facts(), { ...now, appearance: { mode: 'system', light: 'light', dark: 'stillwater' }, font: 'system', sidebar: false, mode: 'source', inspecting: true, fullWidth: true });
    expect(later.checked.sort()).toEqual(['appearance-system', 'font-system', 'full-width', 'inspect', 'mode-source', 'theme-light', 'theme-stillwater']);
    expect(menuState(ids, facts(), { ...now, editing: true }).checked).toContain('mode-edit');
    // No mark on a mode when there is no document, or a server page is showing.
    expect(menuState(ids, facts({ doc: false }), now).checked.some(id => id.startsWith('mode-'))).toBe(false);
    expect(menuState(ids, facts({ serverUrl: true }), now).checked.some(id => id.startsWith('mode-'))).toBe(false);
  });
});
