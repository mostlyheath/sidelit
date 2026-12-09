// @vitest-environment happy-dom
import { act, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { heirOf, stepTo, tabStep, treeStep, useRoving } from '../src/roving';
import { useTabStrip } from '../src/tab-strip';

// happy-dom keeps each observer's callback only through a WeakRef, so a garbage collection between a render and its
// mutation records silently ends the observation (forcing gc() made this file fail every time). A browser does not
// do that. Hold the target strongly here, so the tests below see the observer the hook is written for.
const RealWeakRef = globalThis.WeakRef;
beforeAll(() => { (globalThis as any).WeakRef = class { constructor(private target: unknown) {} deref() { return this.target; } }; });
afterAll(() => { globalThis.WeakRef = RealWeakRef; });

let root: Root | undefined;
afterEach(async () => { (document.activeElement as HTMLElement | null)?.blur(); await act(async () => root?.unmount()); document.body.replaceChildren(); root = undefined; });
const mount = async (node: React.ReactNode) => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  await act(async () => root!.render(node));
  return host;
};
const press = (el: Element, key: string, init: KeyboardEventInit = {}) => act(async () => { el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })); });
// The roving hook reacts to a MutationObserver, which happy-dom delivers on its own schedule: wait for the state, not a time.
const until = async (ok: () => boolean) => { for (let i = 0; i < 20 && !ok(); i++) await act(async () => { await new Promise(done => setTimeout(done, 10)); }); };
const stops = (host: ParentNode, selector: string) => [...host.querySelectorAll<HTMLElement>(selector)].filter(e => e.getAttribute('tabindex') === '0');

describe('stepTo', () => {
  it('moves one step, clamps at the ends, and jumps with Home and End', () => {
    expect(stepTo('ArrowDown', 0, 3, 'y')).toBe(1);
    expect(stepTo('ArrowDown', 2, 3, 'y')).toBe(2);
    expect(stepTo('ArrowUp', 0, 3, 'y')).toBe(0);
    expect(stepTo('Home', 2, 3, 'y')).toBe(0);
    expect(stepTo('End', 0, 3, 'x')).toBe(2);
    expect(stepTo('ArrowDown', 0, 3, 'x')).toBeUndefined();
    expect(stepTo('ArrowRight', 0, 0, 'x')).toBeUndefined();
  });
});

function Tabs({ paths, start = paths[0] }: { paths: string[]; start?: string }) {
  const [active, setActive] = useState(start);
  const ref = useRef<HTMLElement>(null);
  useTabStrip(ref, active, paths.length > 0, paths.join('\n'));
  useRoving(ref, '.tab > button:first-child', tabStep, '[aria-current="page"]', paths.length > 0);
  return <nav ref={ref} className="tabs">{paths.map(p => <div key={p} className={'tab' + (p === active ? ' active' : '')}>
    <button aria-current={p === active ? 'page' : undefined} onClick={() => setActive(p)}>{p}</button>
    <button className="tab-close" tabIndex={-1} aria-label={`Close ${p}`}>x</button>
  </div>)}</nav>;
}

describe('the tab strip is one Tab stop', () => {
  it('puts the stop on the open tab and takes the close buttons out of the Tab order', async () => {
    const host = await mount(<Tabs paths={['a', 'b', 'c']} start="b" />);
    const labels = [...host.querySelectorAll<HTMLElement>('.tab > button:first-child')];
    expect(labels.map(l => l.getAttribute('tabindex'))).toEqual(['-1', '0', '-1']);
    expect([...host.querySelectorAll('.tab-close')].every(c => c.getAttribute('tabindex') === '-1')).toBe(true);
  });
  it('moves with Left, Right, Home, and End, and opens with Enter or Space (a button click)', async () => {
    Element.prototype.scrollIntoView = vi.fn();
    const host = await mount(<Tabs paths={['a', 'b', 'c', 'd']} />);
    const labels = () => [...host.querySelectorAll<HTMLElement>('.tab > button:first-child')];
    labels()[0].focus();
    await press(document.activeElement!, 'ArrowRight'); expect(document.activeElement).toBe(labels()[1]);
    expect(stops(host, '.tab > button:first-child')).toEqual([labels()[1]]);
    await press(document.activeElement!, 'End'); expect(document.activeElement).toBe(labels()[3]);
    await press(document.activeElement!, 'ArrowRight'); expect(document.activeElement).toBe(labels()[3]);
    await press(document.activeElement!, 'Home'); expect(document.activeElement).toBe(labels()[0]);
    // Moving focus does not open anything; the open tab is still the first.
    expect(labels()[0].getAttribute('aria-current')).toBe('page');
    await press(document.activeElement!, 'ArrowRight');
    await act(async () => (document.activeElement as HTMLElement).click());
    expect(labels()[1].getAttribute('aria-current')).toBe('page');
  });
  it('leaves keys with a modifier alone, so the shortcut table keeps them', async () => {
    const host = await mount(<Tabs paths={['a', 'b']} />);
    const labels = [...host.querySelectorAll<HTMLElement>('.tab > button:first-child')];
    labels[0].focus();
    const event = new KeyboardEvent('keydown', { key: 'ArrowRight', metaKey: true, ctrlKey: true, bubbles: true, cancelable: true });
    await act(async () => { labels[0].dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(false); expect(document.activeElement).toBe(labels[0]);
  });
  it('scrolls the tab that keyboard focus lands on into view, as a new active tab does', async () => {
    const calls: string[] = [];
    Element.prototype.scrollIntoView = function (this: HTMLElement, options?: unknown) { calls.push(`${this.className}:${JSON.stringify(options)}`); };
    const host = await mount(<Tabs paths={['a', 'b', 'c']} />);
    calls.length = 0;
    const labels = [...host.querySelectorAll<HTMLElement>('.tab > button:first-child')];
    labels[0].focus();
    await press(labels[0], 'ArrowRight');
    expect(calls.at(-1)).toBe('tab:{"block":"nearest","inline":"nearest"}');
  });
  it('keeps exactly one stop when a tab opens or closes', async () => {
    const host = await mount(<Tabs paths={['a', 'b']} />);
    // The stops are set when the observer reports the new rows, a moment after the render.
    const settle = () => act(async () => { await new Promise(done => setTimeout(done, 10)); });
    const one = () => stops(host, '.tab > button:first-child').length === 1;
    await act(async () => root!.render(<Tabs paths={['a', 'b', 'c']} />)); await until(one);
    expect(one()).toBe(true);
    await act(async () => root!.render(<Tabs paths={['b', 'c']} start="a" />)); await until(one);
    expect(one()).toBe(true);
  });
});

describe('focus when the focused item goes away', () => {
  it('still hands focus on after an arrow key moved it, so the old tab\'s blur cannot erase the new focus', async () => {
    Element.prototype.scrollIntoView = vi.fn();
    const host = await mount(<Tabs paths={['a', 'b', 'c']} />);
    const labels = () => [...host.querySelectorAll<HTMLElement>('.tab > button:first-child')];
    labels()[0].focus();
    await press(document.activeElement!, 'ArrowRight');
    expect(document.activeElement).toBe(labels()[1]);
    await act(async () => { await new Promise(done => setTimeout(done, 0)); });
    // The focused tab is removed with no blur of its own; the one after it takes focus.
    await act(async () => root!.render(<Tabs paths={['a', 'c']} />));
    await until(() => document.activeElement === labels()[1]);
    expect(document.activeElement?.textContent).toBe('c');
  });
  // The DOM wiring rides on a MutationObserver, which happy-dom delivers unreliably; the rule is tested on its own.
  it('goes to the neighbor that takes its place, or the one before when the last item went', () => {
    expect(heirOf(['a', 'b', 'c'], ['a', 'c'], 'b')).toBe('c');
    expect(heirOf(['a', 'b', 'c'], ['a', 'b'], 'c')).toBe('b');
    expect(heirOf(['a', 'b'], ['b'], 'a')).toBe('b');
  });
  it('has nowhere to go when the list is empty, and tolerates an item it never saw', () => {
    expect(heirOf(['a'], [], 'a')).toBeUndefined();
    expect(heirOf(['a', 'b'], ['a', 'b'], 'zz')).toBe('a');
  });
});

function Tree() {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const ref = useRef<HTMLElement>(null);
  useRoving(ref, '.tree-row', treeStep, '[aria-current="page"], .selected', true);
  const toggle = (p: string) => setOpen(old => { const n = new Set(old); if (n.has(p)) n.delete(p); else n.add(p); return n; });
  return <aside ref={ref}><ul>
    <li><button className="tree-row" aria-expanded={open.has('docs')} onClick={() => toggle('docs')}>docs</button>
      {open.has('docs') && <ul>
        <li><button className="tree-row" aria-expanded={open.has('docs/deep')} onClick={() => toggle('docs/deep')}>deep</button>
          {open.has('docs/deep') && <ul><li><button className="tree-row">leaf.md</button></li></ul>}</li>
        <li><button className="tree-row">plan.md</button></li>
      </ul>}</li>
    <li><button className="tree-row" aria-current="page">Welcome.md</button></li>
  </ul></aside>;
}

describe('the file tree is one Tab stop', () => {
  const rows = (host: ParentNode) => [...host.querySelectorAll<HTMLElement>('.tree-row')];
  const names = (host: ParentNode) => rows(host).map(r => r.textContent);
  it('lands on the open file, and has no other stop', async () => {
    const host = await mount(<Tree />);
    expect(stops(host, '.tree-row').map(r => r.textContent)).toEqual(['Welcome.md']);
  });
  it('goes down and up through the visible rows, with Home and End', async () => {
    const host = await mount(<Tree />);
    rows(host)[0].focus();
    await press(document.activeElement!, 'ArrowDown'); expect(document.activeElement?.textContent).toBe('Welcome.md');
    await press(document.activeElement!, 'ArrowUp'); expect(document.activeElement?.textContent).toBe('docs');
    await press(document.activeElement!, 'End'); expect(document.activeElement?.textContent).toBe('Welcome.md');
    await press(document.activeElement!, 'Home'); expect(document.activeElement?.textContent).toBe('docs');
    expect(stops(host, '.tree-row').length).toBe(1);
  });
  it('opens a folder with Right, steps into it with a second Right, and closes it or goes to its parent with Left', async () => {
    const host = await mount(<Tree />);
    rows(host)[0].focus();
    await press(document.activeElement!, 'ArrowRight');
    expect(names(host)).toEqual(['docs', 'deep', 'plan.md', 'Welcome.md']);
    expect(document.activeElement?.textContent).toBe('docs');
    await press(document.activeElement!, 'ArrowRight'); expect(document.activeElement?.textContent).toBe('deep');
    await press(document.activeElement!, 'ArrowRight');
    expect(names(host)).toEqual(['docs', 'deep', 'leaf.md', 'plan.md', 'Welcome.md']);
    await press(document.activeElement!, 'ArrowRight'); expect(document.activeElement?.textContent).toBe('leaf.md');
    // A file has nothing to open; Left goes to the folder it is in, then Left closes that folder.
    await press(document.activeElement!, 'ArrowRight'); expect(document.activeElement?.textContent).toBe('leaf.md');
    await press(document.activeElement!, 'ArrowLeft'); expect(document.activeElement?.textContent).toBe('deep');
    await press(document.activeElement!, 'ArrowLeft'); expect(names(host)).toEqual(['docs', 'deep', 'plan.md', 'Welcome.md']);
    await press(document.activeElement!, 'ArrowLeft'); expect(document.activeElement?.textContent).toBe('docs');
    await press(document.activeElement!, 'ArrowLeft'); expect(names(host)).toEqual(['docs', 'Welcome.md']);
    expect(stops(host, '.tree-row').length).toBe(1);
  });
  it('keeps one stop when rows load later', async () => {
    const host = await mount(<Tree />);
    rows(host)[0].focus();
    await press(document.activeElement!, 'ArrowRight');
    await act(async () => { await new Promise(done => setTimeout(done, 10)); });
    expect(stops(host, '.tree-row').map(r => r.textContent)).toEqual(['docs']);
  });
});

function Split({ hide }: { hide: boolean }) {
  const ref = useRef<HTMLElement>(null);
  useRoving(ref, '.tree-row', treeStep, '[aria-current="page"], .selected', true);
  return <aside ref={ref}>
    <ul><li><button className="tree-row">waiting.md</button></li><li><button className="tree-row">open.md</button></li></ul>
    <div hidden={hide}><ul><li><button className="tree-row selected" aria-current="page">local.md</button></li></ul></div>
  </aside>;
}

describe('rows in a hidden part of the list', () => {
  it('are never items: the stop and the arrows stay on what is shown, and come back when it is shown again', async () => {
    const host = await mount(<Split hide={true} />);
    await until(() => stops(host, '.tree-row').length === 1);
    expect(stops(host, '.tree-row').map(r => r.textContent)).toEqual(['waiting.md']);
    const first = host.querySelector<HTMLElement>('.tree-row')!;
    first.focus();
    await press(first, 'End');
    expect(document.activeElement?.textContent).toBe('open.md');
    await press(document.activeElement!, 'ArrowDown');
    expect(document.activeElement?.textContent).toBe('open.md');
    // Shown again, its row is an item once more: End reaches it.
    await act(async () => root!.render(<Split hide={false} />));
    await press(document.activeElement!, 'End');
    expect(document.activeElement?.textContent).toBe('local.md');
    expect(stops(host, '.tree-row').map(r => r.textContent)).toEqual(['local.md']);
  });
});

describe('focus stays visible', () => {
  it('gives a focused row, tab, and list stop the shared accent ring', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync('src/style.css', 'utf8');
    expect(css).toMatch(/button:focus-visible,[^{]*\[tabindex\]:focus-visible \{\s*outline: 1\.5px solid var\(--accent\);\s*outline-offset: 1px/);
    // A tree row touches the scrolling sidebar's edge, so its ring is inset to not be cut off.
    expect(css).toMatch(/\.tree-row:focus-visible,[^{]*\{\s*outline-offset: -1\.5px/);
  });
});
