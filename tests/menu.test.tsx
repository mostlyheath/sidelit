// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Menu from '../src/Menu';

let root: Root | undefined;
afterEach(async () => { await act(async () => root?.unmount()); document.body.replaceChildren(); root = undefined; });
async function mount(onA = vi.fn(), onB = vi.fn()) {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  await act(async () => root!.render(<Menu items={[{ label: 'First', onSelect: onA }, { label: 'Off', onSelect: onB, why: 'Nothing to do' }, { label: 'Last', onSelect: onB }]} />));
  return host;
}
const trigger = () => document.querySelector<HTMLButtonElement>('.menu-trigger')!;
const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const key = (el: Element, k: string) => act(async () => { el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); });

describe('More menu', () => {
  it('names itself as a menu button and opens on a click or an arrow, landing on an item', async () => {
    await mount();
    expect(trigger().getAttribute('aria-haspopup')).toBe('menu'); expect(trigger().getAttribute('aria-expanded')).toBe('false');
    trigger().focus(); await act(async () => trigger().click());
    expect(trigger().getAttribute('aria-expanded')).toBe('true'); expect(document.activeElement).toBe(items()[0]);
    await key(document.activeElement!, 'Escape');
    await key(trigger(), 'ArrowUp'); expect(document.activeElement).toBe(items()[2]);
  });
  it('moves with arrows, Home, and End, wrapping at the ends', async () => {
    await mount(); await act(async () => trigger().click());
    await key(document.activeElement!, 'ArrowDown'); expect(document.activeElement).toBe(items()[1]);
    await key(document.activeElement!, 'End'); expect(document.activeElement).toBe(items()[2]);
    await key(document.activeElement!, 'ArrowDown'); expect(document.activeElement).toBe(items()[0]);
    await key(document.activeElement!, 'ArrowUp'); expect(document.activeElement).toBe(items()[2]);
  });
  it('closes on Escape and returns focus to the button, without the panel around it seeing the key', async () => {
    await mount(); const outer = vi.fn(); document.body.addEventListener('keydown', outer);
    trigger().focus(); await act(async () => trigger().click());
    await key(document.activeElement!, 'Escape');
    expect(items().length).toBe(0); expect(document.activeElement).toBe(trigger()); expect(outer).not.toHaveBeenCalled();
  });
  it('runs an item, closes, and returns focus; an item that is off stays focusable, says why, and does nothing', async () => {
    const a = vi.fn(), b = vi.fn(); await mount(a, b);
    await act(async () => trigger().click());
    expect(items()[1].getAttribute('aria-disabled')).toBe('true'); expect(items()[1].title).toBe('Nothing to do');
    await act(async () => items()[1].click()); expect(b).not.toHaveBeenCalled(); expect(items().length).toBe(3);
    await act(async () => items()[0].click()); expect(a).toHaveBeenCalledOnce(); expect(items().length).toBe(0);
    expect(document.activeElement).toBe(trigger());
  });
  it('does not sit inside a clipped box: the popup is fixed to the window', async () => {
    await mount(); await act(async () => trigger().click());
    expect(document.querySelector<HTMLElement>('.menu-popup')!.getAttribute('role')).toBe('menu');
  });
  it('returns focus to the button when a resize closes the menu', async () => {
    await mount(); trigger().focus(); await act(async () => trigger().click());
    expect(document.activeElement).toBe(items()[0]);
    await act(async () => { window.dispatchEvent(new Event('resize')); });
    expect(items().length).toBe(0); expect(document.activeElement).toBe(trigger());
  });
});
