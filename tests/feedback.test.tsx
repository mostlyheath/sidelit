// @vitest-environment happy-dom
import { act, useEffect, useState, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import FeedbackComposer from '../src/FeedbackComposer';
import { AWAY_TICKS, Requests } from '../src/requests';
import { Unfollowed } from '../src/messages';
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
    const [draft, setDraft] = useState(context), [open, setOpen] = useState(true), [gone, setGone] = useState(false);
    (globalThis as any).dropSession = () => setGone(true);
    const [requests] = useState(() => extra.requests ?? new Requests({ ...api, sendFeedback: send }));
    useEffect(() => { const timer = setInterval(requests.poll, 1500); return () => clearInterval(timer); }, [requests]);
    return <><button id="reopen" onClick={() => setOpen(true)}>Reopen</button><FeedbackComposer context={draft} open={open} targets={gone ? [] : [{ id: 'pi', label: 'Pi', projectRoot: '/repo', connected: true, busy: false }]} targetId="pi" onTarget={() => {}} onChange={change => setDraft(value => ({ ...value, ...change }))} requests={requests} onClose={() => setOpen(false)} onDiscard={() => {}} loading={false} targetError="" onRefreshTargets={() => {}} stale={false} candidate={null} onReplace={() => {}} onReveal={() => {}} {...extra} /></>;
  }
  await act(async () => root!.render(<Fixture />)); return send;
}
describe('a document on another machine', () => {
  const there = (): FeedbackMessage => ({ ...context(), document: { path: 'remote://arthur/home/me/notes.md', format: 'markdown', revision: 0 } });
  const NEWER = 'once you have run sidelit-host setup --claude-requests there.';
  const OLDER = 'Claude Code in any terminal on arthur needs a newer Sidelit host there. Run the install line there again, then sidelit-host stop there; Sidelit starts the new host when it reconnects.';
  it('with no session there names setup --claude-requests only when its host knows the command', async () => {
    await mount(undefined, { context: there(), targets: [], targetId: '' });
    const words = document.querySelector('.feedback-status')!.textContent!;
    expect(words).toContain('No Pi session on arthur');
    expect(words).toContain(NEWER);
    expect(words).not.toContain('needs a newer Sidelit host');
  });
  it('with no session there and a host from before requests to Claude Code says to install the newer host, then stop the old one', async () => {
    await mount(undefined, { context: there(), targets: [], targetId: '', claudeHostOlder: true });
    const words = document.querySelector('.feedback-status')!.textContent!;
    expect(words).toContain('No Pi session on arthur');
    expect(words).toContain(OLDER);
    expect(words).not.toContain('--claude-requests');
  });
  it('says its machine cannot be asked once looks have failed for a while, and nothing of the request not being taken', async () => {
    const claude = { id: 'claude-1', label: 'Claude Code', projectRoot: 'remote://arthur/home/me', connected: true, busy: false, route: 'claude' as const, agent: 'claude' as const, why: null, answers: true, machine: 'arthur' };
    const later = new Unfollowed('Rex does not list a machine named arthur now.', true);
    const requests = new Requests({ ...api, sendFeedback: vi.fn(), remoteClaudeSend: vi.fn(async () => ({ id: 'request-1', status: 'taken' as const, delivery: 'hook' as const })), remoteClaudeStatus: vi.fn().mockRejectedValue(later) });
    await mount(undefined, { context: there(), targets: [claude], targetId: 'claude-1', requests });
    await act(async () => { await requests.send(there(), claude, there()); });
    const notice = () => [...document.querySelectorAll('.feedback-notice')].map(p => p.textContent);
    expect(notice()).toEqual([]);
    for (let i = 0; i <= AWAY_TICKS; i++) await act(async () => { requests.poll(); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(notice()).toEqual(['Sidelit cannot ask arthur about this request now. It will ask again when arthur is back.']);
    expect(document.querySelector('.feedback-state')!.textContent).toContain('took it');
    expect(document.querySelector('.feedback-panel')?.textContent ?? document.body.textContent).not.toMatch(/nothing was sent|not sent|not taken/i);
  });
});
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
// Opens More and chooses an item, as a person does.
const fromMore = async (label: string) => {
  await act(async () => [...document.querySelectorAll<HTMLElement>('.feedback-footer button')].find(b => b.textContent === 'More')!.click());
  await act(async () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(b => b.textContent === label)!.click());
};
describe('composer foot', () => {
  it('holds Discard at the left, then More, and Send to Pi last, with Copy as prompt and Save as note under More', async () => {
    await mount(undefined, { onCollect: vi.fn() });
    const foot = document.querySelector('.feedback-footer')!;
    const controls = [...foot.querySelectorAll('button')].map(b => b.textContent);
    expect(controls).toEqual(['Discard', 'More', 'Send to Pi']);
    expect(foot.querySelector('button.primary')!.textContent).toBe('Send to Pi');
    expect(foot.querySelector('button')!.className).toBe('quiet');
    expect(foot.querySelector('.destructive')).toBeNull();
    expect([...document.querySelectorAll('.feedback-panel button')].some(b => b.textContent === 'Copy as prompt' || b.textContent === 'Save as note')).toBe(false);
    await act(async () => [...foot.querySelectorAll('button')].find(b => b.textContent === 'More')!.click());
    expect([...document.querySelectorAll('[role="menuitem"]')].map(b => b.textContent)).toEqual(['Copy as prompt', 'Save as note']);
  });
  it('offers Save as note only where a note can be saved', async () => {
    await mount();
    await act(async () => [...document.querySelectorAll<HTMLElement>('.feedback-footer button')].find(b => b.textContent === 'More')!.click());
    expect([...document.querySelectorAll('[role="menuitem"]')].map(b => b.textContent)).toEqual(['Copy as prompt']);
  });
  it('has the footer rule that keeps its buttons on one row (the order is checked in the test above)', () => {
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
  it('saves a note without sending', async () => {
    const collect = vi.fn().mockResolvedValue(undefined);
    const send = await mount(undefined, { onCollect: collect, collectionBusy: false });
    await fromMore('Save as note');
    expect(collect).toHaveBeenCalledOnce(); expect(collect).toHaveBeenCalledWith(false);
    expect(send).not.toHaveBeenCalled();
  });
  it('keeps the request and shows the error when saving a note fails, and sends nothing', async () => {
    const collect = vi.fn().mockRejectedValue(Error('disk full'));
    const send = await mount(undefined, { onCollect: collect, collectionBusy: false });
    await fromMore('Save as note');
    expect(collect).toHaveBeenCalledOnce(); expect(send).not.toHaveBeenCalled();
    expect(document.querySelector('textarea')!.value).toBe('Explain this carefully.');
    expect(document.body.textContent).toContain('disk full');
  });
  it('allows quick sending when review storage is unavailable', async () => {
    const send = await mount(undefined, { collectionBusy: true, onCollect: async () => {} });
    await act(async () => [...document.querySelectorAll<HTMLElement>('.feedback-footer button')].find(b => b.textContent === 'More')!.click());
    const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(b => b.textContent === 'Save as note')!;
    expect(item.getAttribute('aria-disabled')).toBe('true'); expect(item.title).toBe('Notes are still loading or saving');
    await act(async () => item.click());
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
    expect(send).toHaveBeenCalledWith('pi', expect.objectContaining({ id: 'request-1', intent: 'explain', instruction: expect.stringContaining('without editing files'), selection: { type: 'text', text: 'Selected words' }, document: expect.objectContaining({ path: '/repo/doc.md' }) }));
    expect(document.querySelector('textarea')).toBeNull();
    expect(document.querySelector('.feedback-sent-instruction')!.textContent).toBe('Explain this carefully.');
    expect(document.querySelector<HTMLElement>('.feedback-sent-instruction')!.tabIndex).toBe(0);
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
      expect(button('Sent')).toBeUndefined();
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
  it('has no picker once sent, sends once, and offers Refresh while delivery is unconfirmed', async () => {
    const refresh = vi.fn();
    const send = vi.fn().mockRejectedValue(Error('Receipt lost'));
    await mount(send, { onRefreshTargets: refresh });
    const button = (label: string) => [...document.querySelectorAll('button')].find(b => b.textContent === label)!;
    await act(async () => button('Send to Pi').click());
    expect(document.querySelector('.feedback-target select')).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
    // The session still reads as connected from the last list, yet Refresh is there: a retry must not depend on a stale list.
    const reload = document.querySelector<HTMLButtonElement>('[aria-label="Refresh sessions"]')!;
    expect(reload.disabled).toBe(false);
    await act(async () => reload.click());
    expect(refresh).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('keeps Refresh reachable after a failed attempt when its session is no longer connected, and Retry stays off', async () => {
    const refresh = vi.fn();
    const send = vi.fn().mockRejectedValue(Error('Receipt lost'));
    await mount(send, { onRefreshTargets: refresh });
    const button = (label: string) => [...document.querySelectorAll('button')].find(b => b.textContent === label)!;
    await act(async () => button('Send to Pi').click());
    await act(async () => (globalThis as any).dropSession());
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Refresh sessions"]')!.click());
    expect(refresh).toHaveBeenCalledOnce();
    expect(button('Retry delivery').disabled).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('offers Refresh beside the setup sentence when no session is connected', async () => {
    const refresh = vi.fn();
    await mount(undefined, { targets: [], targetId: '', onRefreshTargets: refresh });
    expect(document.querySelector('.feedback-status')!.textContent).toBe('No agent session running in a folder that holds this document can take the request. Tools → Set Up Agents… shows what can be connected.');
    // No agent is named where none is chosen, and no route: someone who uses only Claude Code is not sent to Pi's setup.
    expect(document.querySelector('.feedback-panel')!.textContent).not.toMatch(/\bPi\b|Claude Code|Codex|hook|doctor/);
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Refresh sessions"]')!.click());
    expect(refresh).toHaveBeenCalledOnce();
  });
  it('offers Set Up Agents beside that sentence, as the notice about an older extension does', async () => {
    const setUp = vi.fn();
    await mount(undefined, { targets: [], targetId: '', onSetUpAgents: setUp });
    const status = document.querySelector('.feedback-status')!;
    expect(status.textContent).toBe('No agent session running in a folder that holds this document can take the request. Tools → Set Up Agents… shows what can be connected. Set Up Agents…');
    await act(async () => status.querySelector('button')!.click());
    expect(setUp).toHaveBeenCalledOnce();
  });
  it('offers Refresh when the first lookup failed, so the picker and the setup sentence are both absent', async () => {
    const refresh = vi.fn();
    await mount(undefined, { targets: [], targetId: '', targetError: 'Rex did not answer', onRefreshTargets: refresh });
    expect(document.body.textContent).not.toContain('No agent session');
    expect(document.querySelector('.feedback-target select')).toBeNull();
    expect(document.querySelectorAll('[aria-label="Refresh sessions"]')).toHaveLength(1);
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Refresh sessions"]')!.click());
    expect(refresh).toHaveBeenCalledOnce();
  });
  it('drops Refresh once Pi has received the request', async () => {
    await mount(vi.fn().mockResolvedValue({ id: 'request-1', status: 'received', delivery: 'submitted' }));
    await act(async () => [...document.querySelectorAll('button')].find(b => b.textContent === 'Send to Pi')!.click());
    expect(document.querySelector('[aria-label="Refresh sessions"]')).toBeNull();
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
  it('names the file of a passage only when the request is not about the document on screen', async () => {
    await mount(undefined, { here: false });
    expect(document.querySelector('.feedback-document')!.textContent).toBe('doc.md');
    await act(async () => root!.unmount()); document.body.replaceChildren();
    await mount(undefined, { here: true });
    expect(document.querySelector('.feedback-document')).toBeNull();
  });
  it('puts what Save as note does in its menu item, and changes nothing outside the menu while it is focused', async () => {
    await mount(undefined, { onCollect: vi.fn() });
    expect(document.body.textContent).not.toContain('It sends nothing.');
    await act(async () => [...document.querySelectorAll<HTMLElement>('.feedback-footer button')].find(b => b.textContent === 'More')!.click());
    const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(b => b.textContent === 'Save as note')!;
    expect(item.title).toBe('Save as note keeps this on this computer until you remove it. It sends nothing.');
    expect(item.getAttribute('aria-description')).toBe(item.title);
    expect(item.dataset.note).toBe('Kept on this computer. Nothing is sent.');
    const outside = () => document.querySelector('.feedback-panel')!.cloneNode(true) as HTMLElement;
    const strip = (el: HTMLElement) => { el.querySelector('.menu-popup')?.remove(); return el.innerHTML; };
    const before = strip(outside());
    await act(async () => { item.focus(); });
    expect(strip(outside())).toBe(before);
    await act(async () => { item.blur(); });
    expect(strip(outside())).toBe(before);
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
    expect(host.querySelector('.feedback-context span')!.textContent).toBe('Whole document');
    expect(host.querySelector('.feedback-document')).toBeNull();
  });
});

describe('the session control', () => {
  const button = (text: string) => [...document.querySelectorAll('button')].find(b => b.textContent === text);
  it('is one line for one connected session, which opens the picker with Refresh in it', async () => {
    await mount();
    expect(document.querySelector('.feedback-target select')).toBeNull();
    expect(document.querySelector('[aria-label="Refresh sessions"]')).toBeNull();
    const line = document.querySelector<HTMLButtonElement>('.feedback-session-line')!;
    expect(line.textContent).toBe('to Pi · repo');
    await act(async () => line.click());
    expect(document.querySelector('.feedback-session-line')).toBeNull();
    expect(document.querySelector('.feedback-target select')).not.toBeNull();
    expect(document.querySelector('[aria-label="Refresh sessions"]')).not.toBeNull();
    expect(document.activeElement).toBe(document.querySelector('.feedback-target select'));
  });
  it('is the picker for several sessions', async () => {
    const two = [{ id: 'a', label: 'A', projectRoot: '/repo', connected: true, busy: false }, { id: 'b', label: 'B', projectRoot: '/repo', connected: true, busy: false }];
    await mount(undefined, { targets: two, targetId: 'a' });
    expect(document.querySelector('.feedback-session-line')).toBeNull();
    expect(document.querySelector('.feedback-target select')).not.toBeNull();
  });
  // SID-42: the picker and Send name an agent only once one is chosen, whatever is listed.
  const pis = [{ id: 'a', label: 'Pi', projectRoot: '/repo', connected: true, busy: false }, { id: 'b', label: 'Pi', projectRoot: '/repo/site', connected: true, busy: false }];
  it('is labelled To with only Pi sessions listed, and neither it nor Refresh is named for Pi', async () => {
    await mount(undefined, { targets: pis, targetId: '' });
    const label = document.querySelector('.feedback-target')!;
    expect(label.querySelector('span')!.textContent).toBe('To');
    expect(label.querySelector('select')!.getAttribute('aria-label')).toBeNull();
    expect(document.querySelector<HTMLButtonElement>('.feedback-target-row button')!.getAttribute('aria-label')).toBe('Refresh sessions');
    expect([...document.querySelectorAll('.feedback-panel [aria-label], .feedback-panel [title]')].map(el => `${el.getAttribute('aria-label') ?? ''} ${el.getAttribute('title') ?? ''}`).join('\n')).not.toMatch(/\bPi\b/);
  });
  it('reads Send with nothing chosen, and names the destination once one is', async () => {
    const pane = { id: 'p', label: 'Codex', projectRoot: '/repo', connected: true, busy: false, route: 'pane' as const, agent: 'codex' as const, why: null };
    const claude = { id: 'c', label: 'Claude Code', projectRoot: '/repo', connected: true, busy: false, route: 'claude' as const, agent: 'claude' as const, why: null, answers: true };
    const primary = () => document.querySelector<HTMLButtonElement>('.feedback-footer button.primary')!;
    await mount(undefined, { targets: [...pis, pane, claude], targetId: '' });
    expect(primary().textContent).toBe('Send');
    expect(primary().disabled).toBe(true);
    expect(primary().title).toBe('Choose a connected session first');
    for (const [id, words] of [['a', 'Send to Pi'], ['p', 'Send to Codex'], ['c', 'Send to Claude Code']]) {
      await act(async () => root!.unmount()); document.body.replaceChildren();
      await mount(undefined, { targets: [...pis, pane, claude], targetId: id });
      expect(primary().textContent).toBe(words);
    }
  });
  it('says the agent, not Pi, in what it says before a destination is chosen', async () => {
    await mount(undefined, { targets: pis, targetId: '', context: { ...context(), intent: 'review', instruction: '' }, draft: { text: '+ one', bytes: 5 }, onCollect: vi.fn() });
    expect(document.querySelector('.feedback-draft')!.textContent).toBe('Include my unsaved changes, so the agent can see them. They are not on disk, so an edit from the agent can conflict with your draft.');
    expect(document.querySelector('textarea')!.placeholder).toBe('What should the agent look for? (optional)');
    await act(async () => root!.unmount()); document.body.replaceChildren();
    await mount(undefined, { targets: pis, targetId: '', draft: { text: 'x', bytes: 13 * 1024 } });
    expect([...document.querySelectorAll('.feedback-notice')].map(p => p.textContent)).toContain('Your unsaved changes are over 12 KiB, too large to attach. The agent will only see the file on disk. Save first if it needs them.');
  });
  it('is a line of text, with no picker, once the request is sent', async () => {
    await mount();
    await act(async () => button('Send to Pi')!.click());
    expect(document.querySelector('.feedback-target select')).toBeNull();
    expect(document.querySelector('.feedback-session')!.textContent).toBe('to Pi · repo');
  });
});

describe('Request Details', () => {
  const withContext = (): FeedbackMessage => ({ ...context(), document: { path: '/repo/doc.md', format: 'markdown', revision: 0, capturedAt: '2026-12-03T10:00:00Z' }, selection: { type: 'text', text: 'Selected words', sourceLine: 4 } });
  const mountWith = async (details: boolean) => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    const requests = new Requests({ ...api } as any);
    await act(async () => root!.render(<FeedbackComposer {...({ context: withContext(), open: true, targets: [], targetId: '', onTarget: vi.fn(), onChange: vi.fn(), requests, onClose: vi.fn(), onDiscard: vi.fn(), loading: false, targetError: '', onRefreshTargets: vi.fn(), stale: false, candidate: null, onReplace: vi.fn(), onReveal: vi.fn(), details } as any)} />));
  };
  it('keeps the match, the capture time, and the path under Attached context while it is off', async () => {
    await mountWith(false);
    expect(document.querySelector('.feedback-lines')).toBeNull();
    const attached = document.querySelector('.feedback-context details')!.textContent!;
    expect(attached).toContain('/repo/doc.md'); expect(attached).toContain('inferred text match'); expect(attached).toContain('Captured');
    expect(document.querySelector('.feedback-context')!.textContent).not.toContain('Whole document');
    expect([...document.querySelectorAll('button')].some(b => b.textContent === 'Reveal selection')).toBe(true);
  });
  it('stands them in view while it is on, and says each once', async () => {
    await mountWith(true);
    const standing = document.querySelector('.feedback-lines')!.textContent!;
    expect(standing).toContain('/repo/doc.md'); expect(standing).toContain('inferred text match'); expect(standing).toContain('Captured');
    const attached = document.querySelector('.feedback-context details')!.textContent!;
    expect(attached).not.toContain('/repo/doc.md'); expect(attached).not.toContain('inferred text match');
    expect(attached).toContain('Selected words');
  });
});

describe('a sent request', () => {
  const button = (text: string) => [...document.querySelectorAll('button')].find(b => b.textContent === text);
  it('is its text and its state, with no greyed controls, and says a settled turn was not checked', async () => {
    const { api } = await import('../src/api');
    vi.mocked(api.feedbackStatus).mockResolvedValue({ id: 'request-1', status: 'settled', delivery: 'consumed' });
    vi.mocked(api.requestChanges).mockResolvedValueOnce({ files: [{ path: '/repo/doc.md', status: 'modified' }], incomplete: false });
    await mount(vi.fn().mockResolvedValue({ id: 'request-1', status: 'settled', delivery: 'consumed' }));
    await act(async () => button('Send to Pi')!.click());
    expect(document.querySelector('[role="group"][aria-label="Request intent"]')).toBeNull();
    expect(document.querySelector('.feedback-kind')!.textContent).toBe('Explain');
    expect(document.querySelector('textarea')).toBeNull();
    expect(document.querySelector('.feedback-sent-instruction')!.textContent).toBe('Explain this carefully.');
    expect([...document.querySelectorAll('.feedback-panel button')].filter(b => (b as HTMLButtonElement).disabled)).toEqual([]);
    expect(document.querySelector('.feedback-state')!.textContent).toContain('Turn ended, not checked');
    expect(document.body.textContent).not.toMatch(/Pi finished|succeeded/);
    expect(document.body.textContent).toContain('by Pi or anything else');
    expect(button('New request')).toBeDefined();
  });
  it('moves focus to its state when the controls it replaces go', async () => {
    await mount();
    const send = button('Send to Pi')!; send.focus();
    await act(async () => send.click());
    expect(document.activeElement).toBe(document.querySelector('.feedback-state'));
  });
  it('gives the sent text the text box\'s room by CSS rule only (the size itself was measured in a browser, not here)', () => {
    const css = readFileSync('src/style.css', 'utf8');
    expect(css).toMatch(/\.feedback-sent-instruction \{[^}]*height: 70px[^}]*overflow: auto/);
    expect(css).toMatch(/\.feedback-panel textarea \{[^}]*min-height: 70px/);
  });
});

describe('a sent request, later states', () => {
  const button = (text: string) => [...document.querySelectorAll('button')].find(b => b.textContent === text);
  it('says where answers appear only once Pi has the request, not beside a failed or unconfirmed delivery', async () => {
    await mount(vi.fn().mockRejectedValue(Error('Receipt lost')));
    await act(async () => button('Send to Pi')!.click());
    expect(document.querySelector('.feedback-state')!.textContent).toBe('Delivery uncertain');
    expect(document.body.textContent).not.toContain('Answers appear in Pi');
  });
  it('keeps the sent text\'s height through a retry, taken once from the text box', async () => {
    const send = vi.fn().mockRejectedValueOnce(Error('Receipt lost')).mockResolvedValue({ id: 'request-1', status: 'accepted', delivery: 'consumed' });
    await mount(send);
    const box = document.querySelector<HTMLTextAreaElement>('textarea')!;
    Object.defineProperty(box, 'offsetHeight', { configurable: true, value: 123 });
    await act(async () => button('Send to Pi')!.click());
    expect(document.querySelector<HTMLElement>('.feedback-sent-instruction')!.style.height).toBe('123px');
    await act(async () => button('Retry delivery')!.click());
    expect(send).toHaveBeenCalledTimes(2);
    expect(document.querySelector<HTMLElement>('.feedback-sent-instruction')!.style.height).toBe('123px');
  });
  it('keeps Refresh after Pi acknowledges while a session lookup error still shows', async () => {
    const refresh = vi.fn();
    await mount(undefined, { onRefreshTargets: refresh, targetError: 'Rex did not answer' });
    await act(async () => button('Send to Pi')!.click());
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Refresh sessions"]')!.click());
    expect(refresh).toHaveBeenCalledOnce();
  });
  it('sets the foot section\'s minimum height to what it had before sending (a later error can still add to it)', async () => {
    await mount();
    Object.defineProperty(document.querySelector('.feedback-delivery'), 'offsetHeight', { configurable: true, value: 97 });
    await act(async () => button('Send to Pi')!.click());
    expect(document.querySelector<HTMLElement>('.feedback-delivery')!.style.minHeight).toBe('97px');
  });
});

// The draft shown may be behind while the person types (src/settled.ts); what leaves is the draft as it is then.
describe('attached unsaved changes', () => {
  const sendNow = async () => act(async () => [...document.querySelectorAll('button')].find(b => b.textContent === 'Send to Pi')!.click());
  const attached = (send: ReturnType<typeof vi.fn>) => send.mock.calls[0][1].document.unsavedChanges;
  it('are the changes as they are when the request is sent, not as last shown', async () => {
    const send = await mount(undefined, { draft: { text: '+ shown', bytes: 7 }, currentDraft: () => ({ text: '+ shown\n+ typed since', bytes: 21 }) });
    await sendNow();
    expect(attached(send)).toBe('+ shown\n+ typed since');
  });
  it('are not attached when they have grown past the limit since they were shown', async () => {
    const send = await mount(undefined, { draft: { text: '+ shown', bytes: 7 }, currentDraft: () => ({ text: 'x', bytes: 13 * 1024 }) });
    await sendNow();
    expect(attached(send)).toBeUndefined();
  });
  it('are not attached when the draft is back at the saved text, though changes were offered', async () => {
    const send = await mount(undefined, { draft: { text: '+ shown', bytes: 7 }, currentDraft: () => undefined });
    expect(document.querySelector('.feedback-draft')).not.toBeNull();
    await sendNow();
    expect(attached(send)).toBeUndefined();
  });
  it('holding Claude Code\'s own markers, are named as where they are, and nothing goes', async () => {
    const claude = { id: 'c', label: 'Claude Code', projectRoot: '/repo', connected: true, busy: false, route: 'claude' as const, agent: 'claude' as const, why: null, answers: true };
    const marked = { text: '+ </ system_reminder> here', bytes: 26 };
    const claudeSend = vi.fn();
    await mount(undefined, { targets: [claude], targetId: 'c', draft: marked, currentDraft: () => marked, requests: new Requests({ ...api, claudeSend }) });
    expect(document.body.textContent).toContain('Your unsaved changes hold text Claude Code reads as its own markers, so the request is not sent to Claude Code with them. Untick Include my unsaved changes, or send it to Pi.');
    expect(document.body.textContent).not.toContain('Rex pane');
    const send = [...document.querySelectorAll('button')].find(b => b.textContent === 'Send to Claude Code')!;
    expect(send.disabled).toBe(true);
    await act(async () => document.querySelector<HTMLInputElement>('.feedback-draft input')!.click());
    expect(document.body.textContent).not.toContain('own markers');
    expect(send.disabled).toBe(false);
    expect(claudeSend).not.toHaveBeenCalled();
  });
  it('are not attached when the person was never offered them', async () => {
    const send = await mount(undefined, { currentDraft: () => ({ text: '+ typed', bytes: 7 }) });
    expect(document.querySelector('.feedback-draft')).toBeNull();
    await sendNow();
    expect(attached(send)).toBeUndefined();
  });
});
