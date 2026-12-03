// @vitest-environment happy-dom
import { act, useEffect, useState, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import FeedbackComposer from '../src/FeedbackComposer';
import { Requests } from '../src/requests';
import { api } from '../src/api';
import { elementContext, feedbackSelection, sourceSelection, textContext, type FeedbackMessage } from '../src/inspection';
import { locateSelection } from '../src/selection-dom';
import SelectionActions from '../src/SelectionActions';

vi.mock('../src/api', () => ({ api: { feedbackStatus: vi.fn(), focusAgent: vi.fn(), requestChanges: vi.fn().mockResolvedValue(null) } }));
let root: Root | undefined;
afterEach(async () => { await act(async () => root?.unmount()); document.body.replaceChildren(); root = undefined; });
const context = (): FeedbackMessage => ({ id: 'request-1', source: 'sidelit', intent: 'explain', document: { path: '/repo/doc.md', format: 'markdown', revision: 0 }, selection: { type: 'text', text: 'Selected words' }, instruction: 'Explain this carefully.' });
async function mount(send = vi.fn().mockResolvedValue({ id: 'request-1', status: 'accepted', delivery: 'consumed' }), extra: Partial<ComponentProps<typeof FeedbackComposer>> = {}) {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  function Fixture() {
    const [draft, setDraft] = useState(context), [open, setOpen] = useState(true);
    const [requests] = useState(() => extra.requests ?? new Requests({ ...api, sendFeedback: send }));
    useEffect(() => { const timer = setInterval(requests.poll, 1500); return () => clearInterval(timer); }, [requests]);
    return <><button id="reopen" onClick={() => setOpen(true)}>Reopen</button><FeedbackComposer context={draft} open={open} targets={[{ id: 'pi', label: 'Pi', projectRoot: '/repo', connected: true, busy: false }]} targetId="pi" onTarget={() => {}} onChange={change => setDraft(value => ({ ...value, ...change }))} requests={requests} onClose={() => setOpen(false)} onDiscard={() => {}} loading={false} targetError="" onRefreshTargets={() => {}} stale={false} candidate={null} onReplace={() => {}} onReveal={() => {}} {...extra} /></>;
  }
  await act(async () => root!.render(<Fixture />)); return send;
}
describe('request words', () => {
  it('names the request actions Explain, Review, and Change, and sends the edit intent for Change', async () => {
    const onAction = vi.fn();
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    await act(async () => root!.render(<SelectionActions selection={{ type: 'text', text: 'x' } as any} onAction={onAction} />));
    const labels = [...host.querySelectorAll('button')].map(b => b.textContent);
    expect(labels).toEqual(['Explain', 'Review', 'Change']);
    await act(async () => host.querySelectorAll('button')[2].click());
    expect(onAction).toHaveBeenCalledWith('edit');
  });
  it('labels the composer intents the same way', async () => {
    await mount();
    expect([...document.querySelectorAll('[aria-label="Request intent"] button')].map(b => b.textContent)).toEqual(['Explain', 'Review', 'Change']);
    expect([...document.querySelectorAll('button')].some(b => b.textContent === 'Edit')).toBe(false);
  });
});
describe('composer foot', () => {
  it('holds Discard at the left, then More, Save as note, and Send to Pi last, with Copy as prompt under More', async () => {
    await mount(undefined, { onCollect: vi.fn() });
    const foot = document.querySelector('.feedback-footer')!;
    const controls = [...foot.querySelectorAll('button')].map(b => b.textContent);
    expect(controls).toEqual(['Discard', 'More', 'Save as note', 'Send to Pi']);
    expect(foot.querySelector('button.primary')!.textContent).toBe('Send to Pi');
    expect([...foot.querySelectorAll('button')].at(-1)!.textContent).toBe('Send to Pi');
    expect([...document.querySelectorAll('.feedback-panel button')].some(b => b.textContent === 'Copy as prompt')).toBe(false);
    await act(async () => [...foot.querySelectorAll('button')].find(b => b.textContent === 'More')!.click());
    expect(document.querySelector('[role="menuitem"]')!.textContent).toBe('Copy as prompt');
  });
  it('keeps Send to Pi last, on one row, in the footer rules', () => {
    const css = readFileSync('src/style.css', 'utf8');
    expect(css).toMatch(/\.feedback-footer \{[^}]*flex-wrap: nowrap/);
  });
});
describe('sending while sessions are listed', () => {
  it('is off, with the reason, while the list is refreshed, and Ctrl+Enter does nothing', async () => {
    const send = await mount(undefined, { loading: true });
    const sendButton = [...document.querySelectorAll<HTMLButtonElement>('.feedback-footer button')].find(b => b.textContent === 'Send to Pi')!;
    expect(sendButton.disabled).toBe(true);
    expect(sendButton.title).toMatch(/Looking for sessions/);
    await act(async () => document.querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true })));
    expect(send).not.toHaveBeenCalled();
  });
});
describe('request continuity', () => {
  it('keeps quick delivery independent of review storage and saves notes without sending', async () => {
    const collect = vi.fn().mockRejectedValue(Error('disk full'));
    const send = await mount(undefined, { onCollect: collect, collectionBusy: false });
    await act(async () => [...document.querySelectorAll('button')].find(b => b.textContent === 'Save as note')!.click());
    expect(collect).toHaveBeenCalledOnce(); expect(send).not.toHaveBeenCalled();
    expect(document.querySelector('textarea')!.value).toBe('Explain this carefully.');
    expect(document.body.textContent).toContain('disk full');
  });
  it('allows quick sending when review storage is unavailable', async () => {
    const send = await mount(undefined, { collectionBusy: true, onCollect: async () => {} });
    expect([...document.querySelectorAll('button')].find(b => b.textContent === 'Save as note')!.disabled).toBe(true);
    await act(async () => [...document.querySelectorAll('button')].find(b => b.textContent === 'Send to Pi')!.click());
    expect(send).toHaveBeenCalledOnce();
  });
  it('edits a saved note without exposing a second delivery path', async () => {
    const collect = vi.fn();
    const send = await mount(undefined, { savedNote: true, onCollect: collect });
    expect([...document.querySelectorAll('button')].some(b => b.textContent === 'Send to Pi')).toBe(false);
    await act(async () => document.querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true })));
    expect(send).not.toHaveBeenCalled();
    await act(async () => [...document.querySelectorAll('button')].find(b => b.textContent === 'Save note')!.click());
    expect(collect).toHaveBeenCalledOnce();
  });
  it('preserves a request while hidden, on repeated opening, and after Escape', async () => {
    await mount();
    const input = document.querySelector('textarea')!;
    await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(document.querySelector<HTMLElement>('.feedback-panel')!.hidden).toBe(true);
    await act(async () => document.querySelector<HTMLButtonElement>('#reopen')!.click());
    await act(async () => document.querySelector<HTMLButtonElement>('#reopen')!.click());
    expect(document.querySelector('textarea')!.value).toBe('Explain this carefully.');
    expect(document.activeElement).toBe(input);
  });
  it('sends answer-only intent with captured context and keeps delivery immutable', async () => {
    const send = await mount();
    const button = [...document.querySelectorAll('button')].find(b => b.textContent === 'Send to Pi')!;
    await act(async () => button.click());
    expect(send).toHaveBeenCalledWith('pi', expect.objectContaining({ id: 'request-1', intent: 'explain', instruction: expect.stringContaining('without editing files') }));
    expect(document.querySelector('textarea')!.readOnly).toBe(true);
    expect(document.body.textContent).toContain('Answers appear in Pi');
  });
  it('offers the same frozen retry when Pi never started the request', async () => {
    const { api } = await import('../src/api');
    vi.useFakeTimers();
    try {
      vi.mocked(api.feedbackStatus).mockResolvedValue({ id: 'request-1', status: 'failed', delivery: 'none' });
      const send = await mount(vi.fn().mockResolvedValue({ id: 'request-1', status: 'received', delivery: 'submitted' }));
      const button = (label: string) => [...document.querySelectorAll('button')].find(b => b.textContent === label);
      await act(async () => button('Send to Pi')!.click());
      expect(button('Sent')?.disabled).toBe(true);
      await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
      expect(document.querySelector('[role=alert]')?.textContent).toContain('did not start');
      expect(button('Retry delivery')?.disabled).toBe(false);
      await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
      expect(api.feedbackStatus).toHaveBeenCalledTimes(1);
      await act(async () => button('Retry delivery')!.click());
      expect(send).toHaveBeenCalledTimes(2);
      expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
    } finally { vi.useRealTimers(); }
  });
  it('lets the person refresh the session list after an attempt, without changing the frozen target or payload', async () => {
    const refresh = vi.fn();
    const send = await mount(vi.fn().mockResolvedValue({ id: 'request-1', status: 'received', delivery: 'submitted' }), { onRefreshTargets: refresh });
    const button = (label: string) => [...document.querySelectorAll('button')].find(b => b.textContent === label)!;
    await act(async () => button('Send to Pi').click());
    const sent = send.mock.calls[0];
    const select = document.querySelector<HTMLSelectElement>('.feedback-target select')!;
    expect(select.disabled).toBe(true);
    const reload = document.querySelector<HTMLButtonElement>('[aria-label="Refresh Pi sessions"]')!;
    expect(reload.disabled).toBe(false);
    await act(async () => reload.click());
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(select.value).toBe('pi'); expect(select.disabled).toBe(true);
    expect(send).toHaveBeenCalledTimes(1); expect(send.mock.calls[0]).toEqual(sent);
  });
  it('captures Source selections with their exact line', () => {
    const source = '# One\r\n\r\nTwo three\r\n';
    const from = source.indexOf('three');
    expect(sourceSelection(source, from, from + 5)).toMatchObject({ type: 'text', text: 'three', sourceLine: 3, locatorConfidence: 'exact', prefix: source.slice(0, from), truncated: false });
    expect(sourceSelection(source, 5, 7)).toBeUndefined();
    expect(sourceSelection('x'.repeat(2000), 0, 2000)).toMatchObject({ truncated: true });
    expect(sourceSelection('x'.repeat(2000), 0, 2000)!.text).toHaveLength(1200);
  });
  it('preserves whitespace, discloses truncation and strips geometry from wire context', () => {
    document.body.innerHTML = '<p>prefix <b>alpha\n  beta</b> suffix</p>';
    const root = document.querySelector('p')!, range = document.createRange(); range.selectNodeContents(root.querySelector('b')!);
    const selection = getSelection()!; selection.removeAllRanges(); selection.addRange(range);
    const captured = textContext(selection, undefined, root)!;
    expect(captured.text).toBe('alpha\n  beta'); expect(captured.prefix).toBe('prefix ');
    expect(locateSelection(root, captured)?.toString()).toBe(captured.text);
    expect(feedbackSelection({ ...captured, rect: { x: 1, y: 1, width: 2, height: 2 } }).rect).toBeUndefined();
    expect(feedbackSelection(captured).anchorText).toBeUndefined();
    expect(feedbackSelection({ type: 'text', text: 'x'.repeat(1400) }).truncated).toBe(true);
  });
  it('does not reattach repeated or deleted text to an arbitrary location', () => {
    document.body.innerHTML = '<article><p>A repeat Z</p><p>B repeat Y</p></article>';
    const root = document.querySelector('article')!;
    expect(locateSelection(root, { type: 'text', text: 'repeat' })).toBeNull();
    expect(locateSelection(root, { type: 'text', text: 'repeat', prefix: 'B ', suffix: ' Y' })?.toString()).toBe('repeat');
    expect(locateSelection(root, { type: 'text', text: 'missing' })).toBeNull();
    root.innerHTML = '<p>B repeat Y</p>';
    expect(locateSelection(root, { type: 'text', text: 'repeat', prefix: 'A ', suffix: ' Z' })).toBeNull();
  });
  it('does not retarget a positional element after another sibling is inserted', () => {
    document.body.innerHTML = '<article><p>First</p><p>Selected</p></article>';
    const root = document.querySelector('article')!, selected = root.lastElementChild!;
    const captured = elementContext(selected);
    expect(locateSelection(root, captured)).toBe(selected);
    root.insertAdjacentHTML('afterbegin', '<p>Inserted</p>');
    expect(locateSelection(root, captured)).toBeNull();
  });
  it('reattaches selections spanning rendered paragraph separators', () => {
    document.body.innerHTML = '<article><p>First paragraph</p><p>Second paragraph</p></article>';
    const root = document.querySelector('article')!, range = document.createRange();
    range.selectNodeContents(root);
    const selection = getSelection()!; selection.removeAllRanges(); selection.addRange(range);
    const stringify = vi.spyOn(selection, 'toString').mockReturnValue('First paragraph\n\nSecond paragraph');
    const captured = textContext(selection, undefined, root)!;
    expect(captured.text).toContain('\n\n');
    expect(locateSelection(root, captured)?.toString()).toBe('First paragraphSecond paragraph');
    stringify.mockRestore();
  });
});

describe('standing help and small words', () => {
  const button = (text: string) => [...document.querySelectorAll('button')].find(b => b.textContent === text)!;
  it('names Hide Hide, in its accessible name and its hover text', async () => {
    await mount();
    const hide = button('Hide');
    expect(hide.getAttribute('aria-label')).toBeNull();
    expect(hide.title).toBe('Hide');
  });
  it('shows what Save as note does beside the button only while it is hovered or focused, and not otherwise', async () => {
    await mount(undefined, { onCollect: vi.fn() });
    const hint = () => document.body.textContent!.includes('It does not send to Pi.');
    expect(hint()).toBe(false);
    expect(button('Save as note').title).toContain('does not send to Pi');
    await act(async () => { button('Save as note').dispatchEvent(new FocusEvent('focusin', { bubbles: true })); });
    expect(hint()).toBe(true);
    await act(async () => { button('Save as note').dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
    expect(hint()).toBe(false);
  });
  it('titles a whole-document request with the document name', async () => {
    const whole = { ...context(), selection: { type: 'document', text: '' } as any };
    await mount(undefined, {});
    await act(async () => root!.unmount());
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    const requests = new Requests({ ...api } as any);
    await act(async () => root!.render(<FeedbackComposer {...({ context: whole, open: true, targets: [], targetId: '', onTarget: vi.fn(), onChange: vi.fn(), requests, onClose: vi.fn(), onDiscard: vi.fn(), loading: false, targetError: '', onRefreshTargets: vi.fn(), stale: false, candidate: null, onReplace: vi.fn(), onReveal: vi.fn() } as any)} />));
    expect(host.querySelector('.feedback-context strong')!.textContent).toBe('doc.md');
    expect(host.querySelector('.feedback-document')!.textContent).toBe('Whole document');
  });
});
