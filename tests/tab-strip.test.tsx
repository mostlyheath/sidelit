// @vitest-environment happy-dom
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useTabStrip } from '../src/tab-strip';

let root: Root | undefined;
afterEach(async () => { await act(async () => root?.unmount()); document.body.replaceChildren(); root = undefined; });
function Strip({ paths, active }: { paths: string[]; active: string }) {
  const ref = useRef<HTMLElement>(null);
  useTabStrip(ref, active, paths.length > 0, paths.join('\n'));
  return <nav ref={ref} className="tabs">{paths.map(p => <div key={p} className={'tab' + (p === active ? ' active' : '')} data-path={p} />)}</nav>;
}
describe('tab strip', () => {
  it('scrolls the active tab into view, nearest and without smooth scrolling, whenever it changes', async () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const calls: Array<[string, unknown]> = [];
    Element.prototype.scrollIntoView = function (this: HTMLElement, options?: unknown) { calls.push([this.dataset.path!, options]); };
    const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    const render = (paths: string[], active: string) => act(async () => root!.render(<Strip paths={paths} active={active} />));
    await render(['a', 'b', 'c'], 'a');
    await render(['a', 'b', 'c'], 'c');
    await render(['a', 'b'], 'b');
    expect(calls.map(c => c[0])).toEqual(['a', 'c', 'b']);
    for (const [, options] of calls) expect(options).toEqual({ block: 'nearest', inline: 'nearest' });
  });
  it('does not scroll when only the label of the strip re-renders', async () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const scroll = vi.fn(); Element.prototype.scrollIntoView = scroll;
    const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    await act(async () => root!.render(<Strip paths={['a', 'b']} active="a" />));
    await act(async () => root!.render(<Strip paths={['a', 'b']} active="a" />));
    expect(scroll).toHaveBeenCalledTimes(1);
  });
  it('brings the active tab back into view when a neighbour closes', async () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const calls: string[] = [];
    Element.prototype.scrollIntoView = function (this: HTMLElement) { calls.push(this.dataset.path!); };
    const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    await act(async () => root!.render(<Strip paths={['a', 'b', 'c']} active="c" />));
    await act(async () => root!.render(<Strip paths={['a', 'c']} active="c" />));
    expect(calls).toEqual(['c', 'c']);
  });
  it('watches a tab that opens after the strip mounted', async () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    Element.prototype.scrollIntoView = () => {};
    const watched: string[] = [];
    const original = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class { observe(el: HTMLElement) { watched.push(el.dataset.path ?? 'strip'); } disconnect() {} unobserve() {} } as any;
    try {
      const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
      await act(async () => root!.render(<Strip paths={['a']} active="a" />));
      await act(async () => root!.render(<Strip paths={['a', 'b']} active="b" />));
      // The mutation observer reports later, and on a busy machine not within one timer turn.
      await vi.waitFor(() => expect(watched).toContain('b'), { timeout: 10_000 });
    } finally { globalThis.ResizeObserver = original; }
  // Longer than the wait above: the default 5 s ended the test before that wait could.
  }, 15_000);
  it('fades a clipped edge', () => {
    const css = readFileSync('src/style.css', 'utf8');
    expect(css).toMatch(/\.tabs\[data-clip-start="true"\]\s*\{\s*mask-image/);
    expect(css).toMatch(/\.tabs\[data-clip-end="true"\]\s*\{\s*mask-image/);
  });
});
