// @vitest-environment happy-dom
import RequestChanges from '../src/RequestChanges';
import { act } from 'react';
import type React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import RequestsPanel from '../src/RequestsPanel';
import { Requests } from '../src/requests';
import type { AgentTarget, DeliveryAck } from '../src/api';
import type { FeedbackMessage } from '../src/inspection';

vi.mock('../src/api', () => ({ api: { focusAgent: vi.fn(), paneFocus: vi.fn(), requestChanges: vi.fn() } }));
let root: Root | undefined;
afterEach(async () => { await act(async () => root?.unmount()); document.body.replaceChildren(); root = undefined; });
const target: AgentTarget = { id: 'pi', label: 'Original Pi', projectRoot: '/repo', connected: true, busy: false };
const context = (id: string, path = '/repo/one.md'): FeedbackMessage => ({ id, source: 'sidelit', intent: 'explain', document: { path, format: 'markdown' }, selection: { type: 'text', text: 'Captured ' + id }, instruction: 'Explain ' + id });
function fixture() {
  const io = {
    sendFeedback: vi.fn(async (_: string, message: FeedbackMessage): Promise<DeliveryAck> => ({ id: message.id, status: 'received', delivery: 'queued' })),
    feedbackStatus: vi.fn(async (_: string, id: string): Promise<DeliveryAck> => ({ id, status: 'settled', delivery: 'consumed' })),
    requestChanges: vi.fn(async () => ({ files: [{ path: '/repo/one.md', status: 'modified' as const }], incomplete: false })),
  };
  const store = new Requests(io), reveal = vi.fn(), open = vi.fn(), inspect = vi.fn();
  async function render(path?: string, url?: string, extra: Partial<React.ComponentProps<typeof RequestsPanel>> = {}) {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    if (!root) { const host = document.createElement('div'); document.body.append(host); root = createRoot(host); }
    await act(async () => root!.render(<RequestsPanel store={store} path={path} url={url} onReveal={reveal} onOpenChange={open} onInspect={inspect} onError={vi.fn()} onClear={vi.fn()} {...extra} />));
  }
  return { io, store, reveal, open, inspect, render };
}
describe('document Requests sidebar', () => {
  it('filters by exact file or page, newest first, with useful empty states', async () => {
    const { store, render } = fixture();
    for (const item of [context('first'), context('other', '/repo/two.md'), context('latest')]) await store.send(item, target, item);
    const page = { ...context('page'), document: { format: 'url' as const, url: 'http://localhost/page' } };
    await store.send(page, target, page);
    await render('/repo/one.md');
    expect([...document.querySelectorAll('summary strong')].map(node => node.textContent)).toEqual(['Explain', 'Explain']);
    expect([...document.querySelectorAll('.request-history-excerpt')].map(node => node.textContent)).toEqual(['Explain latest', 'Explain first']);
    await render('/repo/one.md', 'http://localhost/page');
    expect(document.querySelectorAll('li')).toHaveLength(1);
    expect(document.body.textContent).toContain('Explain page');
    await render('/repo/one.md', 'http://localhost/different-page');
    expect(document.body.textContent).toContain('No requests sent for this document yet.');
    await render();
    expect(document.body.textContent).toContain('Open a document to see its requests.');
    expect(document.querySelectorAll('.request-history button')).toHaveLength(0);
  });
  it('reveals the original capture, keeps cached changes, and never calls a finished turn success', async () => {
    const { store, render, reveal, open, io } = fixture();
    const item = context('first');
    await store.send(item, target, item); await store.check(item.id);
    await render('/repo/one.md');
    expect(document.querySelector('.request-history-status')!.textContent).toBe('Turn ended, not checked');
    expect(document.querySelector('.request-history-status .mark-line')!.getAttribute('title')).toMatch(/has not checked whether the request succeeded/);
    expect(document.body.textContent).not.toContain('Pi finished');
    expect(document.body.textContent).toContain('by Pi or anything else');
    await act(async () => [...document.querySelectorAll('button')].find(button => button.textContent === 'Reveal selection')!.click());
    expect(reveal).toHaveBeenCalledWith(item);
    await act(async () => document.querySelector<HTMLButtonElement>('.request-file')!.click());
    expect(open).toHaveBeenCalledWith('first', '/repo/one.md');
    await render('/repo/two.md'); await render('/repo/one.md');
    expect(io.requestChanges).toHaveBeenCalledOnce();
    expect(document.body.textContent).not.toContain('Retry delivery');
  });
  it('retains uncertain deliveries and checks receipts without sending again', async () => {
    const { store, io, render } = fixture();
    io.sendFeedback.mockRejectedValueOnce(Error('Receipt lost'));
    await store.send(context('lost'), target, context('lost'));
    await render('/repo/one.md');
    expect(document.body.textContent).toContain('Delivery uncertain');
    expect(document.body.textContent).toContain('Retry delivery');
    await act(async () => [...document.querySelectorAll('button')].find(button => button.textContent === 'Check receipt')!.click());
    expect(io.sendFeedback).toHaveBeenCalledOnce();
    expect(document.body.textContent).toContain('Turn ended, not checked');
    expect(document.body.textContent).not.toContain('Retry delivery');
  });
  it('counts an entry left open as read when Pi finishes while it is open', async () => {
    const { store, render, io } = fixture();
    io.feedbackStatus.mockImplementationOnce(async (_: string, id: string) => ({ id, status: 'accepted', delivery: 'queued' }) as any);
    const item = context('first');
    await store.send(item, target, item); await store.check(item.id);
    await render('/repo/one.md');
    const details = document.querySelector('details')!;
    await act(async () => { details.open = true; details.dispatchEvent(new Event('toggle')); });
    expect(store.snapshot()[0].seen).toBeFalsy();
    await act(async () => { await store.check(item.id); });
    expect(store.snapshot()[0].ack?.status).toBe('settled');
    expect(store.snapshot()[0].seen).toBe(true);
  });
  it('names the intent Change, not Edit', async () => {
    const { store, render } = fixture();
    const item = { ...context('first'), intent: 'edit' as const };
    await store.send(item, target, item);
    await render('/repo/one.md');
    expect(document.querySelector('summary strong')!.textContent).toBe('Change');
    expect(document.body.textContent).not.toMatch(/\bEdit\b/);
  });
  it('shows its note while mounted when it opened with one, tells the app once, and shows none when it opens without', async () => {
    const { render } = fixture();
    const noted = vi.fn();
    await render('/repo/one.md', undefined, { note: true, onNoted: noted });
    // Whose answers show under a request: Pi's, and Claude Code's through its hook; a pane's stay in the pane.
    expect(document.querySelector('.request-history-note')!.textContent).toBe('Requests sent for this document, kept on this Mac until you clear them. An answer to an Explain or Review shows under it when the turn ends: Pi’s, and Claude Code’s through its hook. An answer in a Rex pane stays in the pane.');
    expect(noted).toHaveBeenCalledOnce();
    await render('/repo/one.md', undefined, { note: false, onNoted: noted });
    expect(document.querySelector('.request-history-note')).not.toBeNull();
    await act(async () => root!.unmount()); root = undefined; document.body.replaceChildren();
    await render('/repo/one.md', undefined, { note: false, onNoted: noted });
    expect(document.querySelector('.request-history-note')).toBeNull();
  });
  it('puts the session in a row\'s details, with its Rex id only when Request Details is on', async () => {
    const { store, render } = fixture();
    const item = context('first');
    await store.send(item, { ...target, blockId: 'block:0123456789abcdef' }, item);
    await render('/repo/one.md');
    expect(document.querySelector('.request-history-detail .request-history-note')!.textContent).toBe('Original Pi');
    await render('/repo/one.md', undefined, { details: true });
    expect(document.querySelector('.request-history-detail .request-history-note')!.textContent).toBe('Original Pi · Rex 89abcdef');
  });
  it('tells two sessions with the same label apart in their details', async () => {
    const { store, render } = fixture();
    await store.send(context('first'), { ...target, id: 'a', blockId: 'block:aaaaaaaa11111111' }, context('first'));
    await store.send(context('second'), { ...target, id: 'b', blockId: 'block:bbbbbbbb22222222' }, context('second'));
    await render('/repo/one.md');
    expect([...document.querySelectorAll('.request-history-detail .request-history-note')].map(n => n.textContent).sort()).toEqual(['Original Pi · Rex 11111111', 'Original Pi · Rex 22222222']);
  });
  it('says the request text once, keeps the buttons plain, and gives a failure one state and one sentence', async () => {
    const { store, io, render } = fixture();
    io.sendFeedback.mockRejectedValueOnce(Error('Pi session disconnected'));
    await store.send(context('lost'), target, context('lost'));
    await render('/repo/one.md');
    const detail = document.querySelector('.request-history-detail')!;
    // The instruction is in the row; the quote is a different text and stays.
    expect(document.querySelectorAll('.request-history-instruction')).toHaveLength(0);
    expect(document.querySelector('.request-history-excerpt')!.textContent).toBe('Explain lost');
    expect(detail.textContent).not.toContain('Explain lost');
    expect(detail.textContent).toContain('Captured lost');
    for (const button of detail.querySelectorAll('button')) expect(button.className).toBe('quiet');
    // One state line, then what to do; the system's text is under Details, and nothing repeats the state.
    expect(document.querySelector('.request-history-status')!.textContent).toBe('Delivery uncertain');
    const error = document.querySelector('.request-history-detail .error .message-sentence')!.textContent!;
    expect(error).toBe('Check receipt, or retry. The message ID stays the same.');
    expect(error).not.toMatch(/uncertain|disconnected/i);
    expect(document.querySelector('.request-history-detail .error pre')!.textContent).toMatch(/Pi session disconnected/);
  });
  it("says a pane request's state in Rex's words, and types it again only after the box is ticked", async () => {
    const pane: AgentTarget = { id: 'pane-1', label: 'Claude Code', projectRoot: '/repo', connected: true, busy: false, route: 'pane', agent: 'claude', why: null, blockId: 'block:abc' };
    const paneSend = vi.fn(async (_: string, message: FeedbackMessage, _again: boolean): Promise<DeliveryAck> => ({ id: message.id, status: 'typed', delivery: 'pasted' }));
    paneSend.mockRejectedValueOnce('Rex did not answer the paste, so the request may be in the pane.');
    const io = {
      sendFeedback: vi.fn(), feedbackStatus: vi.fn(), requestChanges: vi.fn(),
      paneSend, paneStatus: vi.fn(async (_: string, id: string): Promise<DeliveryAck> => ({ id, status: 'started', delivery: 'pasted' })),
    };
    const store = new Requests(io);
    await store.send(context('p'), pane, context('p'));
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    await act(async () => root!.render(<RequestsPanel store={store} path="/repo/one.md" onReveal={vi.fn()} onOpenChange={vi.fn()} onInspect={vi.fn()} onError={vi.fn()} onClear={vi.fn()} />));
    const text = () => document.body.textContent ?? '';
    expect(text()).toContain('May be in the pane');
    expect(text()).not.toContain('Check receipt');
    expect(text()).not.toContain('Retry delivery');
    const button = () => [...document.querySelectorAll('button')].find(b => b.textContent === 'Type it again')!;
    expect(button().disabled).toBe(true);
    await act(async () => document.querySelector<HTMLInputElement>('.type-again input')!.click());
    await act(async () => button().click());
    expect(paneSend.mock.calls.map(call => call[2])).toEqual([false, true]);
    expect(text()).toContain('Typed into the pane');
    expect(text()).toContain('Answers appear in the pane.');
    expect(text()).not.toMatch(/Waiting for Pi|delivered|success/i);
    expect(io.sendFeedback).not.toHaveBeenCalled();
  });
  // SID-42: a request that went another way than Pi is never said in Pi's name.
  it.each([
    ['a Codex pane', { id: 'pane-1', label: 'Codex', projectRoot: '/repo', connected: true, busy: false, route: 'pane', agent: 'codex', why: null } as AgentTarget, 'Codex'],
    ['a Claude Code pane', { id: 'pane-2', label: 'Claude Code', projectRoot: '/repo', connected: true, busy: false, route: 'pane', agent: 'claude', why: null } as AgentTarget, 'Claude Code'],
    ['Claude Code through its hook', { id: 'claude-1', label: 'Claude Code', projectRoot: '/repo', connected: true, busy: false, route: 'claude', agent: 'claude', why: null, answers: true } as AgentTarget, 'Claude Code'],
  ])('never says Pi of a request whose turn ended in %s', async (_name, to, agent) => {
    const settled = async (_: string, id: string): Promise<DeliveryAck> => ({ id, status: 'settled', delivery: 'pasted' });
    const sent = async (_: string, message: FeedbackMessage): Promise<DeliveryAck> => ({ id: message.id, status: 'started', delivery: 'pasted' });
    const store = new Requests({
      sendFeedback: vi.fn(), feedbackStatus: vi.fn(),
      requestChanges: vi.fn(async () => ({ files: [{ path: '/repo/one.md', status: 'modified' as const }], incomplete: false })),
      paneSend: sent, paneStatus: settled, claudeSend: sent, claudeStatus: settled, claudeAnswer: vi.fn(async () => ({ state: 'none' as const })),
    });
    await store.send(context('p'), to, context('p')); await store.check('p');
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    await act(async () => root!.render(<RequestsPanel store={store} path="/repo/one.md" onReveal={vi.fn()} onOpenChange={vi.fn()} onInspect={vi.fn()} onError={vi.fn()} onClear={vi.fn()} />));
    expect(document.querySelector('.request-history-status')!.textContent).toBe('Turn ended, not checked');
    expect(document.querySelector('.request-changes p')!.textContent).toBe(`Changed during this request, by ${agent} or anything else:`);
    expect(document.querySelector('.request-history-status .mark-line')!.getAttribute('title')).toBe('The agent’s turn ended. Sidelit has not checked whether the request succeeded. Not yet read.');
    const said = [document.body.textContent, ...[...document.querySelectorAll('[title], [aria-label]')].flatMap(el => [el.getAttribute('title'), el.getAttribute('aria-label')])].join('\n');
    expect(said).not.toMatch(/\bPi\b/);
  });
});

describe('an empty change report', () => {
  it.each([
    ['here', undefined, 'No documents changed during this request. Only Markdown, HTML, and MDX documents are compared, not code or other files.'],
    ['on another machine', 'arthur', 'No documents open from arthur changed during this request. Only those are compared, not other files on arthur.'],
  ])('says what was compared %s, so code edits are not read as no change', async (_where, machine, words) => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    await act(async () => root!.render(<RequestChanges id="r" machine={machine} onOpen={vi.fn()} report={{ files: [], incomplete: false }} />));
    expect(document.querySelector('.request-changes')!.textContent).toBe(words);
  });
});
