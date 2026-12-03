// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ChangesBar from '../src/ChangesBar';
import FindBar from '../src/FindBar';
import WalkBar from '../src/WalkBar';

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

describe('control kinds', () => {
  it('gives the Changes bar one primary, Mark reviewed, and says why a control is off', async () => {
    const host = await mount(<ChangesBar changes={[]} index={0} source="disk" unmapped={false} canUndo={false} onGo={noop} onRevert={noop} onUndo={noop} onCompare={noop} onDone={noop} />);
    const primary = [...host.querySelectorAll('button.primary')];
    expect(primary.map(b => b.textContent)).toEqual(['Mark reviewed']);
    const off = [...host.querySelectorAll<HTMLButtonElement>('button:disabled')];
    expect(off.length, 'the controls the empty bar turns off').toBeGreaterThan(0);
    for (const b of off) expect(b.title, b.textContent ?? '').not.toBe('');
  });
  it('uses the shared input class in Find and names why Previous and Next are off', async () => {
    const host = await mount(<FindBar query="x" count={1} index={0} focus={0} onQuery={noop} onStep={noop} onClose={noop} />);
    expect(host.querySelector('input')!.classList.contains('field')).toBe(true);
    expect(host.querySelector('button.primary')).toBeNull();
    const off = [...host.querySelectorAll<HTMLButtonElement>('button:disabled')];
    expect(off.map(b => b.textContent).length, 'Previous and Next are off for one match').toBe(2);
    for (const b of off) expect(b.title).not.toBe('');
  });
  it('names why a walkthrough step is off', async () => {
    const host = await mount(<WalkBar walk={{ index: 0, stops: [{ path: '/a.md', note: '' }] } as any} onStep={noop} onDone={noop} />);
    const off = [...host.querySelectorAll<HTMLButtonElement>('button:disabled')];
    expect(off.length, 'both step buttons are off on a one-stop walkthrough').toBe(2);
    for (const b of off) expect(b.title).not.toBe('');
  });
});

describe('the stylesheet', () => {
  it('keeps the three button kinds with their opacities', () => {
    expect(shell).toMatch(/\.primary,\s*\.primary:hover:not\(:disabled\) \{\s*background: var\(--strong\);\s*color: var\(--paper\);/);
    expect(shell).toMatch(/\.primary:hover:not\(:disabled\) \{\s*opacity: 0\.88;/);
    expect(shell).toMatch(/\.primary:active:not\(:disabled\) \{\s*opacity: 0\.7;/);
    expect(shell).toMatch(/button:active:not\(:disabled\) \{\s*opacity: 0\.6;/);
    expect(shell).toMatch(/\.destructive,\s*\.destructive:hover:not\(:disabled\) \{\s*color: var\(--error\);/);
  });
  it('draws the primary focus ring outside its fill and keeps disabled file actions faint', () => {
    expect(shell).toMatch(/\.primary:focus-visible \{\s*outline-offset: 2px;/);
    expect(shell).toMatch(/\.file-actions button:disabled,[^{]*\{\s*color: var\(--faint\)/);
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
