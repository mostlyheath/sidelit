// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DocumentBar from '../src/DocumentBar';
import { changesBar } from '../src/ChangesBar';
import { findBar } from '../src/FindBar';
import { walkBar } from '../src/WalkBar';

const shell = readFileSync('src/style.css', 'utf8');
let root: Root | undefined;
afterEach(async () => { await act(async () => root?.unmount()); document.body.replaceChildren(); root = undefined; });
async function mount(element: React.ReactElement) {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  await act(async () => root!.render(element));
  return host;
}
const noop = vi.fn();
const bar = (kind: 'changes' | 'walk' | 'find', parts: { body: React.ReactNode; actions?: React.ReactNode; step: any }, active: any[] = [kind]) =>
  <DocumentBar active={active} selected={kind} onSelect={noop} step={parts.step} body={parts.body} actions={parts.actions} />;
// A control that is off stays focusable, and says why in its hover text and to a screen reader.
function off(host: HTMLElement) {
  const buttons = [...host.querySelectorAll<HTMLButtonElement>('button[aria-disabled="true"]')];
  expect(host.querySelectorAll('button:disabled').length, 'a control that is off is not natively disabled').toBe(0);
  for (const b of buttons) {
    expect(b.title, b.textContent ?? '').not.toBe('');
    expect(document.getElementById(b.getAttribute('aria-describedby') ?? '')?.textContent, b.textContent ?? '').toBe(b.title);
  }
  return buttons;
}

describe('control kinds', () => {
  it('gives the Changes bar one primary, Mark reviewed, and says why a control is off', async () => {
    const host = await mount(bar('changes', changesBar({ changes: [], index: 0, source: 'disk', unmapped: false, canUndo: false, onGo: noop, onRevert: noop, onUndo: noop, onCompare: noop, onDone: noop })));
    const primary = [...host.querySelectorAll('button.primary')];
    expect(primary.map(b => b.textContent)).toEqual(['Mark reviewed']);
    expect(off(host).length, 'the controls the empty bar turns off').toBeGreaterThan(0);
  });
  it('uses the shared input class in Find and names why Previous and Next are off', async () => {
    const host = await mount(bar('find', findBar({ query: 'x', count: 1, index: 0, focus: 0, onQuery: noop, onStep: noop, onClose: noop })));
    expect(host.querySelector('input')!.classList.contains('field')).toBe(true);
    expect(host.querySelector('button.primary')).toBeNull();
    expect(off(host).length, 'Previous and Next are off for one match').toBe(2);
  });
  it('names why a walkthrough step is off', async () => {
    const host = await mount(bar('walk', walkBar({ walk: { index: 0, stops: [{ path: '/a.md', note: '' }] } as any, onStep: noop, onDone: noop })));
    expect(off(host).length, 'both step buttons are off on a one-stop walkthrough').toBe(2);
  });
});

describe('a control that is off', () => {
  it('can be focused and does nothing when activated', async () => {
    const onStep = vi.fn();
    const host = await mount(bar('walk', walkBar({ walk: { index: 0, stops: [{ path: '/a.md', note: '' }] } as any, onStep, onDone: noop })));
    const [previous] = off(host);
    previous.focus();
    expect(document.activeElement).toBe(previous);
    await act(async () => previous.click());
    expect(onStep).not.toHaveBeenCalled();
  });
});

describe('the stylesheet', () => {
  it('keeps the three button kinds with their opacities', () => {
    expect(shell).toMatch(/\.primary,\s*\.primary:hover:not\(:disabled, \[aria-disabled=\"true\"\]\) \{\s*background: var\(--strong\);\s*color: var\(--paper\);/);
    expect(shell).toMatch(/\.primary:hover:not\(:disabled, \[aria-disabled=\"true\"\]\) \{\s*opacity: 0\.88;/);
    expect(shell).toMatch(/\.primary:active:not\(:disabled, \[aria-disabled=\"true\"\]\) \{\s*opacity: 0\.7;/);
    expect(shell).toMatch(/button:active:not\(:disabled, \[aria-disabled=\"true\"\]\) \{\s*opacity: 0\.6;/);
    expect(shell).toMatch(/\.destructive,\s*\.destructive:hover:not\(:disabled, \[aria-disabled=\"true\"\]\) \{\s*color: var\(--error\);/);
  });
  it('draws the focus ring 1px outside the control, on the ground for a primary button, and inside rows at a scrolling edge', () => {
    expect(shell).toMatch(/\[tabindex\]:focus-visible \{\s*outline: 1\.5px solid var\(--accent\);\s*outline-offset: 1px;/);
    expect(shell).not.toMatch(/\.primary:focus-visible/);
    expect(shell).toMatch(/\.tree-row:focus-visible,[^{]*\.quick-results button:focus-visible,[^{]*\.statusbar button:focus-visible,[^{]*\.review-list :focus-visible \{\s*outline-offset: -1\.5px;/);
  });
  it('has no accent fill role left and takes corners and sizes from tokens', () => {
    expect(shell).not.toMatch(/--(on-)?action(-hover)?\b/);
    expect(shell).toMatch(/--radius-chip: 6px;[\s\S]*--radius-control: 7px;[\s\S]*--radius-surface: 12px;/);
    expect(shell).toMatch(/--text-small: 11px;[\s\S]*--text-label: 12px;[\s\S]*--text-row: 13\.5px;/);
    // Only the welcome page's own type, the document, and token definitions set a pixel size.
    const literal = [...shell.matchAll(/^\s*(?:[^{}\n]*\{\s*)?font-size:\s*([\d.]+px)/gm)].map(m => m[1]);
    expect(literal.sort()).toEqual(['15px']);
  });
  it('sets the interface font from a variable the document does not share', () => {
    expect(shell).toMatch(/:root\[data-interface-font="system"\] \{\s*--font-ui: var\(--font-system\);/);
    expect(shell).toMatch(/--font-ui: var\(--font-prose\);/);
    expect(shell).toMatch(/\.milkdown \.ProseMirror \{[^}]*font-size: var\(--document-font-size\)/);
  });
});
