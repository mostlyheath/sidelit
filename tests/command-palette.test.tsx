// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CommandPalette from '../src/CommandPalette';
import { SHOW_EVERYTHING, SHOW_LESS, buildEntries, filterEntries, paletteLabel } from '../src/command-list';
import { NATIVE } from '../src/shortcuts';
import { allShown } from '../src/shown';

let root: Root | undefined;
afterEach(async () => { await act(async () => root?.unmount()); document.body.replaceChildren(); root = undefined; });

const none = () => undefined;
async function mount(why: (id: string) => string | undefined = none, shown = allShown(false), onRun = vi.fn(), onClose = vi.fn()) {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  HTMLDialogElement.prototype.showModal ||= function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close ||= function () { this.removeAttribute('open'); };
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  await act(async () => root!.render(<CommandPalette entries={buildEntries(why, shown)} run={onRun} close={onClose} />));
  return { host, onRun, onClose };
}
const input = () => document.querySelector('input')!;
async function type(text: string) {
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(input(), text);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const press = (key: string, more: KeyboardEventInit = {}) => act(async () => { input().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more })); });
const rows = () => [...document.querySelectorAll('[role=option]')];
const names = () => rows().map(r => r.querySelector('.palette-label')!.textContent);

describe('the palette list', () => {
  it('has every menu action but itself, with the switches as Show or Hide and the two that set them all', () => {
    const list = buildEntries(none, allShown(false));
    const ids = list.map(e => e.id);
    for (const c of NATIVE) if (c.id !== 'palette' && !c.id.startsWith('show-')) expect(ids, c.id).toContain(c.id);
    expect(ids).not.toContain('palette');
    expect(list.find(e => e.id === 'show-status-bar')!.label).toBe('Show Status Bar');
    expect(buildEntries(none, allShown(true)).find(e => e.id === 'show-toolbar-notes')!.label).toBe('Hide Toolbar: Notes');
    expect(ids).toEqual(expect.arrayContaining([SHOW_EVERYTHING, SHOW_LESS]));
  });
  it('names a submenu row with its menu', () => {
    expect(paletteLabel('Stillwater Deep', 'View → Appearance → Dark Theme')).toBe('Dark Theme: Stillwater Deep');
    expect(paletteLabel('Save', 'File')).toBe('Save');
    const labels = buildEntries(none, allShown(false)).map(e => e.label);
    expect(labels).toEqual(expect.arrayContaining(['Appearance: System', 'Light Theme: Fold Light', 'Dark Theme: Stillwater', 'Dark Theme: Fold Dark', 'Text Size: Increase', 'Interface Font: System']));
  });
  it('filters by words in any order in the label or the menu, ignoring case', () => {
    const list = buildEntries(none, allShown(false));
    const out = (q: string) => filterEntries(list, q).map(e => e.label);
    expect(out('DEEP theme')).toEqual(['Dark Theme: Stillwater Deep']);
    expect(out('view  theme').length).toBe(5);
    expect(out('files search')).toContain('Search in Files…');
    expect(out('zzzz')).toEqual([]);
    expect(out('   ').length).toBe(list.length);
    expect(out('hide')).toEqual([]);
  });
  it('lists Show Everything off when all is shown, and Show Less off when nothing is', () => {
    const find = (shown: ReturnType<typeof allShown>, id: string) => buildEntries(none, shown).find(e => e.id === id)!;
    expect(find(allShown(false), SHOW_LESS).off).toBeTruthy();
    expect(find(allShown(false), SHOW_EVERYTHING).off).toBeUndefined();
    expect(find(allShown(true), SHOW_EVERYTHING).off).toBeTruthy();
  });
});

describe('the palette dialog', () => {
  it('opens on its field, as a combobox over a listbox, with label, menu, and key on each row', async () => {
    await mount();
    expect(document.activeElement).toBe(input());
    expect(input().getAttribute('role')).toBe('combobox');
    expect(document.querySelector('[role=listbox]')).not.toBeNull();
    const save = rows().find(r => r.textContent!.includes('Save As'))!;
    expect(save.textContent).toContain('File');
    expect(save.querySelector('kbd')!.textContent).toBe('⇧⌘S');
  });
  it('filters as you type and runs the highlighted row with Return', async () => {
    const { onRun } = await mount();
    await type('full width');
    expect(names()).toEqual(['Full Width']);
    await press('Enter');
    expect(onRun).toHaveBeenCalledWith('full-width');
  });
  it('moves with the arrow keys and clamps at the ends', async () => {
    const { onRun } = await mount();
    await type('appearance');
    await press('ArrowDown'); await press('ArrowDown');
    expect(rows()[2].getAttribute('aria-selected')).toBe('true');
    expect(input().getAttribute('aria-activedescendant')).toBe(rows()[2].id);
    await press('ArrowUp'); await press('ArrowUp'); await press('ArrowUp');
    expect(rows()[0].getAttribute('aria-selected')).toBe('true');
    await press('Enter');
    expect(onRun).toHaveBeenCalledWith('appearance-system');
  });
  it('lists an action that is off, dimmed, with its reason, and does nothing when chosen', async () => {
    const { onRun } = await mount(id => id === 'compare' ? 'Open a document first' : undefined);
    await type('compare');
    const row = rows()[0];
    expect(row.getAttribute('aria-disabled')).toBe('true');
    expect(row.textContent).toContain('Open a document first');
    await press('Enter');
    await act(async () => (row as HTMLElement).click());
    expect(onRun).not.toHaveBeenCalled();
  });
  it('runs a switch by its table id', async () => {
    const { onRun } = await mount();
    await type('status bar');
    expect(names()).toEqual(['Show Status Bar']);
    await press('Enter');
    expect(onRun).toHaveBeenCalledWith('show-status-bar');
  });
  it('says so when nothing matches, and runs nothing', async () => {
    const { onRun } = await mount();
    await type('qqq');
    expect(rows().length).toBe(0);
    expect(document.querySelector('[role=status]')!.textContent).toBe('No matching commands.');
    await press('Enter');
    expect(onRun).not.toHaveBeenCalled();
  });
  it('ignores keys while an input method is composing', async () => {
    const { onRun, onClose } = await mount();
    await type('full width');
    await press('Enter', { isComposing: true });
    await press('Enter', { keyCode: 229 });
    await press('Escape', { isComposing: true });
    expect(onRun).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    await press('Enter');
    expect(onRun).toHaveBeenCalledTimes(1);
  });
  it('closes on Escape and on the key that opened it, and puts focus back where it was, through the parent\'s state', async () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    HTMLDialogElement.prototype.showModal ||= function () { this.setAttribute('open', ''); };
    HTMLDialogElement.prototype.close ||= function () { this.removeAttribute('open'); };
    const editor = document.createElement('textarea'); document.body.append(editor); editor.focus();
    let open!: () => void;
    function Parent() {
      const [shown, setShown] = useState(true);
      open = () => setShown(true);
      return shown ? <CommandPalette entries={buildEntries(none, allShown(false))} run={() => {}} close={() => setShown(false)} /> : null;
    }
    const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    await act(async () => root!.render(<Parent />));
    expect(document.activeElement).toBe(input());
    await press('Escape');
    expect(document.querySelector('dialog')).toBeNull();
    expect(document.activeElement).toBe(editor);
    await act(async () => open());
    expect(document.querySelector('dialog')).not.toBeNull();
    await press('k', { metaKey: true });
    expect(document.querySelector('dialog')).toBeNull();
    expect(document.activeElement).toBe(editor);
  });
});

describe('the palette names itself once', () => {
  it('shows the placeholder only; the title and the label are for assistive technology', async () => {
    await mount();
    expect(document.querySelector('h2')!.className).toContain('visually-hidden');
    expect(document.querySelector('label')!.className).toContain('visually-hidden');
    expect(input().placeholder).toMatch(/command/i);
  });
});
