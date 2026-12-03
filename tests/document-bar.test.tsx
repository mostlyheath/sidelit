// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DocumentBar, { EmptyBar, pickKind, selectOnArrival, type BarKind } from '../src/DocumentBar';
import ConflictBar from '../src/ConflictBar';
import { changesBar } from '../src/ChangesBar';
import { findBar } from '../src/FindBar';
import { walkBar } from '../src/WalkBar';
import { MARKS } from '../src/marks';

let root: Root | undefined;
afterEach(async () => { await act(async () => root?.unmount()); document.body.replaceChildren(); root = undefined; });
async function mount(element: React.ReactElement) {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  await act(async () => root!.render(element));
  return host;
}
const noop = () => {};
const labels = (host: HTMLElement) => [...host.querySelectorAll('button')].map(b => b.textContent);
// What a person can use: a button that is off does not count.
const usable = (host: HTMLElement) => [...host.querySelectorAll('button')].filter(b => b.getAttribute('aria-disabled') !== 'true' && !b.disabled).map(b => b.textContent);
const change = (label: string) => ({ label, kind: 'changed' }) as any;

describe('the one bar', () => {
  it('has one Previous and one Next, whichever kind it shows', async () => {
    const parts = changesBar({ changes: [change('a'), change('b')], index: 0, source: 'disk', unmapped: false, canUndo: false, onGo: noop, onRevert: noop, onUndo: noop, onCompare: noop, onDone: noop });
    const host = await mount(<DocumentBar active={['changes', 'find']} selected="changes" onSelect={noop} {...parts} />);
    expect(labels(host).filter(l => l === 'Previous' || l === 'Next')).toEqual(['Previous', 'Next']);
    expect(host.querySelectorAll('section').length).toBe(1);
  });
  it('shows a switch only when more than one kind is active, and lets the person change it', async () => {
    const onSelect = vi.fn();
    const parts = findBar({ query: '', count: 0, index: 0, focus: 0, onQuery: noop, onStep: noop, onClose: noop });
    let host = await mount(<DocumentBar active={['find']} selected="find" onSelect={onSelect} {...parts} />);
    expect(host.querySelector('.doc-bar-switch')).toBeNull();
    await act(async () => root!.render(<DocumentBar active={['changes', 'find']} selected="find" onSelect={onSelect} {...parts} />));
    const [changes, find] = [...host.querySelectorAll<HTMLButtonElement>('.doc-bar-switch button')];
    expect([changes.textContent, changes.getAttribute('aria-pressed'), find.getAttribute('aria-pressed')]).toEqual(['Changes', 'false', 'true']);
    await act(async () => changes.click());
    expect(onSelect).toHaveBeenCalledWith('changes');
  });
  it('steps what is selected, and names it', async () => {
    const onStep = vi.fn();
    const parts = findBar({ query: 'x', count: 3, index: 0, focus: 0, onQuery: noop, onStep, onClose: noop });
    const host = await mount(<DocumentBar active={['find']} selected="find" onSelect={noop} {...parts} />);
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Next match"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Previous match"]')!.click());
    expect(onStep.mock.calls).toEqual([[1], [-1]]);
  });
  it('keeps every action the separate strips had', async () => {
    const changes = changesBar({ changes: [change('a'), change('b')], index: 0, source: 'request', unmapped: false, canUndo: false, onShowAll: noop, onGo: noop, onRevert: noop, onUndo: noop, onCompare: noop, onDone: noop });
    const find = findBar({ query: 'x', count: 2, index: 0, focus: 0, onQuery: noop, onStep: noop, onClose: noop });
    const walk = walkBar({ walk: { index: 1, stops: [{ path: '/a.md', note: 'Look here' }, { path: '/b.md', note: '' }, { path: '/c.md', note: '' }] } as any, onStep: noop, onDone: noop });
    const all = async (parts: any, kind: BarKind) => usable(await mount(<DocumentBar active={[kind]} selected={kind} onSelect={noop} {...parts} />));
    expect(await all(changes, 'changes')).toEqual(['Previous', 'Next', 'Revert this', 'Compare', 'All unreviewed', 'More', 'Mark reviewed']);
    await act(async () => root?.unmount());
    expect(await all(find, 'find')).toEqual(['Previous', 'Next', 'Close']);
    await act(async () => root?.unmount());
    expect(await all(walk, 'walk')).toEqual(['Previous', 'Next', 'Done']);
  });
  it('goes to a lone change, and is off only when there is none', async () => {
    const onGo = vi.fn();
    const one = changesBar({ changes: [change('a')], index: 0, source: 'disk', unmapped: false, canUndo: false, onGo, onRevert: noop, onUndo: noop, onCompare: noop, onDone: noop });
    const host = await mount(<DocumentBar active={['changes']} selected="changes" onSelect={noop} {...one} />);
    expect(usable(host).slice(0, 2)).toEqual(['Previous', 'Next']);
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Next change"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Previous change"]')!.click());
    expect(onGo.mock.calls).toEqual([[0], [0]]);
    expect(changesBar({ changes: [], index: 0, source: 'disk', unmapped: false, canUndo: false, onGo, onRevert: noop, onUndo: noop, onCompare: noop, onDone: noop }).step.nextWhy).toBeTruthy();
  });
  it('offers Undo revert in place of Revert this after a revert', async () => {
    const parts = changesBar({ changes: [change('a')], index: 0, source: 'disk', unmapped: false, canUndo: true, onGo: noop, onRevert: noop, onUndo: noop, onCompare: noop, onDone: noop });
    expect(labels(await mount(<DocumentBar active={['changes']} selected="changes" onSelect={noop} {...parts} />))).toContain('Undo revert');
  });
  it('picks a kind: the chosen one while active, else walkthrough, Changes, then Find', () => {
    expect(pickKind(['changes', 'find'], 'find')).toBe('find');
    expect(pickKind(['changes', 'find'], 'walk')).toBe('changes');
    expect(pickKind(['walk', 'changes'], undefined)).toBe('walk');
    expect(pickKind([], 'find')).toBeUndefined();
  });
  it('selects what just opened, but not Changes arriving beside something already showing', () => {
    expect(selectOnArrival(['changes'], ['changes', 'find'], 'changes')).toBe('find');
    expect(selectOnArrival(['find'], ['find', 'changes'], 'find')).toBe('find');
    expect(selectOnArrival([], ['changes'], undefined)).toBe('changes');
    expect(selectOnArrival(['changes', 'find'], ['changes'], 'find')).toBe('find');
  });
  it('keeps its space when empty, naming the document', async () => {
    const host = await mount(<EmptyBar name="notes.md" />);
    expect(host.querySelector('.doc-bar')!.textContent).toBe('notes.md');
  });
});

describe('a conflict takes the bar, in the marks\' words', () => {
  for (const kind of ['conflict', 'disk', 'unavailable'] as const) {
    it(`says ${MARKS[kind].word} and leads with Compare as the one primary`, async () => {
      const host = await mount(<ConflictBar kind={kind} error={kind === 'unavailable' ? 'No such file' : null} comparing={false} canCompare={kind !== 'unavailable'} onCompare={noop} onReload={noop} onCopy={noop} />);
      expect(host.querySelector('.mark-line')!.textContent).toBe(MARKS[kind].word);
      expect([...host.querySelectorAll('button.primary')].map(b => b.textContent)).toEqual(['Compare']);
      expect(labels(host).filter(l => l !== 'Details')).toEqual(['Compare', 'Reload from Disk', 'Save Copy']);
    });
  }
  it('puts the system text under Details and says Back to draft while comparing', async () => {
    const host = await mount(<ConflictBar kind="unavailable" error="No such file" comparing canCompare onCompare={noop} onReload={noop} onCopy={noop} />);
    expect(host.querySelector('details summary')!.textContent).toBe('Details');
    expect(host.querySelector('details p')!.textContent).toBe('No such file');
    expect(host.querySelector('button.primary')).toBeNull();
    expect(labels(host)).toContain('Back to draft');
  });
});
