import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentAnswer, AgentTarget, DeliveryAck } from '../src/api';
import type { FeedbackMessage } from '../src/inspection';
import { HISTORY_DELAY_MS, Requests, requestKind } from '../src/requests';
import { CLOSED_BEFORE_END, CLOSED_UNSURE, HISTORY_LEFT_ALONE, NO_SAVED_ANSWER, fromSaved, restoredLine, toSaved, type SavedRequest } from '../src/request-history';
import { requestTexts } from '../src/held';
import { answerStatus, sentLine } from '../src/request-view';

const claude: AgentTarget = { id: 'claude-1', label: 'Claude Code', projectRoot: '/repo', connected: true, busy: false, route: 'claude', agent: 'claude', machine: 'arthur' };
const pi: AgentTarget = { id: 'pi', label: 'Pi', projectRoot: '/repo', connected: true, busy: false, answers: true };
const message = (id: string, more: Partial<FeedbackMessage> = {}): FeedbackMessage => ({
  id, source: 'sidelit', intent: 'explain', document: { path: 'remote://arthur/repo/one.md', format: 'markdown', unsavedChanges: 'THE UNSAVED DRAFT TEXT' },
  selection: { type: 'text', text: 'The quoted passage', prefix: 'before ', suffix: ' after', selector: 'p:nth-of-type(2)', rect: { x: 1, y: 2, width: 3, height: 4 } },
  instruction: 'Explain this', ...more,
});
const ANSWER: AgentAnswer = { state: 'answered', text: 'THE AGENT SAID <b>this</b>\nand that', cut: true };
const saved = (id: string, more: Partial<SavedRequest> = {}): SavedRequest => ({
  id, intent: 'explain', instruction: 'Explain ' + id, quote: { type: 'text', text: 'Quote ' + id }, document: { path: '/repo/one.md', format: 'markdown', unsaved: false, changes: false },
  target: { label: 'Claude Code', route: 'claude', agent: 'claude' }, sent: 1_700_000_000_000, state: 'settled', ...more,
});

function fixture(file: SavedRequest[] = [], more: Record<string, unknown> = {}) {
  const io = {
    sendFeedback: vi.fn(async (_: string, m: FeedbackMessage): Promise<DeliveryAck> => ({ id: m.id, status: 'received', delivery: 'queued' })),
    feedbackStatus: vi.fn(async (_: string, id: string): Promise<DeliveryAck> => ({ id, status: 'settled', delivery: 'consumed' })),
    requestChanges: vi.fn(async () => ({ files: [], incomplete: false })),
    agentAnswer: vi.fn(async (): Promise<AgentAnswer> => ANSWER),
    claudeSend: vi.fn(), claudeStatus: vi.fn(), claudeAnswer: vi.fn(),
    remoteClaudeSend: vi.fn(async (_m: string, _t: string, m: FeedbackMessage): Promise<DeliveryAck> => ({ id: m.id, status: 'settled', delivery: 'hook', revision: 'r1', final: true })),
    remoteClaudeStatus: vi.fn(async (_m: string, _t: string, id: string): Promise<DeliveryAck> => ({ id, status: 'settled', delivery: 'hook', revision: 'r2', final: true })),
    remoteClaudeAnswer: vi.fn(async (): Promise<AgentAnswer> => ANSWER),
    loadHistory: vi.fn(async () => ({ entries: file })),
    storeHistory: vi.fn(async (_: SavedRequest[]) => {}),
    clearHistory: vi.fn(async () => {}),
    ...more,
  };
  const store = new Requests(io as never);
  const tell = { report: vi.fn(), say: vi.fn() };
  store.tell = tell;
  return { io, store, tell };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('what a request keeps across a restart', () => {
  it('holds what the tab shows, and never the unsaved changes, the capture, or the page position', async () => {
    const { io, store } = fixture();
    await store.load();
    await store.send(message('a'), claude, message('a'));
    await vi.waitFor(() => expect(store.snapshot()[0].answer?.state).toBe('answered'));
    await store.flush();
    const [entries] = io.storeHistory.mock.calls.at(-1)!;
    expect(entries).toHaveLength(1);
    const [entry] = entries;
    expect(entry).toMatchObject({
      id: 'a', intent: 'explain', instruction: 'Explain this', quote: { type: 'text', text: 'The quoted passage', prefix: 'before ', suffix: ' after' },
      document: { path: 'remote://arthur/repo/one.md', format: 'markdown', unsaved: false, changes: true },
      target: { label: 'Claude Code', route: 'claude', agent: 'claude', machine: 'arthur' }, state: 'settled',
      answer: { state: 'answered', text: ANSWER.text, cut: true },
    });
    const text = JSON.stringify(entries);
    for (const gone of ['THE UNSAVED DRAFT TEXT', 'p:nth-of-type', 'rect', 'claude-1', 'diskHash', 'revision']) expect(text).not.toContain(gone);
  });

  it('is saved as it is read back, and a request that was waiting says it was closed', () => {
    for (const state of ['settled', 'waiting', 'failed', 'uncertain'] as const) {
      const entry = saved('x', { state, answer: state === 'settled' ? { state: 'answered', text: 'T', stopped: true } : undefined, document: { path: '/repo/one.md', format: 'markdown', unsaved: true, changes: true } });
      const request = fromSaved(entry);
      expect(toSaved(request, requestKind(request))).toEqual(entry);
    }
    expect(restoredLine(fromSaved(saved('w', { state: 'waiting' })))).toBe(CLOSED_BEFORE_END);
    expect(restoredLine(fromSaved(saved('u', { state: 'uncertain' })))).toBe(CLOSED_UNSURE);
    expect(restoredLine(fromSaved(saved('n', { state: 'settled' })))).toBe(NO_SAVED_ANSWER);
    expect(restoredLine(fromSaved(saved('f', { state: 'failed' })))).toBeUndefined();
    expect(restoredLine(fromSaved(saved('e', { state: 'settled', intent: 'edit' })))).toBeUndefined();
    expect(restoredLine(fromSaved(saved('a', { state: 'settled', answer: { state: 'answered', text: 'T' } })))).toBeUndefined();
  });

  it('does not keep an answer that was still on its way', async () => {
    const { io, store } = fixture();
    await store.load();
    io.remoteClaudeSend.mockImplementation(async (_m, _t, m) => ({ id: m.id, status: 'started', delivery: 'hook' }));
    await store.send(message('a'), claude, message('a'));
    const request = store.snapshot()[0];
    expect(toSaved({ ...request, answer: { state: 'waiting' } }, requestKind(request))?.answer).toBeUndefined();
    expect(toSaved(request, requestKind(request))?.state).toBe('waiting');
  });
});

describe('a request read back from the file', () => {
  it('is marked as from before the restart, and says where it stood', async () => {
    const { store } = fixture([saved('done', { answer: { state: 'answered', text: 'Kept words', cut: true } }), saved('going', { state: 'waiting' }), saved('lost', { state: 'uncertain' }), saved('no', { state: 'failed' })]);
    await store.load();
    const [done, going, lost, no] = store.snapshot();
    expect(done.restored).toEqual({ state: 'settled', changes: false });
    expect(sentLine(done).text).toBe('Turn ended, not checked');
    expect(requestKind(done)).toBe('finished');
    expect(sentLine(going).text).toBe('Closed before it ended');
    expect(restoredLine(going)).toBe(CLOSED_BEFORE_END);
    expect(requestKind(lost)).toBe('uncertain');
    expect(sentLine(no).text).toBe('Delivery failed');
    // The answer is the one that was kept, to be drawn as it is now.
    expect(done.answer).toEqual({ state: 'answered', text: 'Kept words', cut: true });
    expect(answerStatus(done)).toBeUndefined();
  });

  it('is never followed, asked about, checked, retried, or sent again', async () => {
    const { io, store } = fixture([saved('going', { state: 'waiting' }), saved('done'), saved('pi', { target: { label: 'Pi' } })]);
    await store.load();
    for (let tick = 0; tick < 6; tick++) store.poll();
    for (const request of store.snapshot()) {
      await store.check(request.context.id);
      await store.answer(request.context.id);
      await store.answer(request.context.id, true);
      await store.send(request.context, { ...pi, id: 'pi' }, request.message);
      await store.send(request.context, claude, request.message);
    }
    for (const call of [io.sendFeedback, io.feedbackStatus, io.requestChanges, io.agentAnswer, io.claudeSend, io.claudeStatus, io.claudeAnswer, io.remoteClaudeSend, io.remoteClaudeStatus, io.remoteClaudeAnswer]) expect(call).not.toHaveBeenCalled();
    expect(store.snapshot().every(item => !item.ack || item.ack.final)).toBe(true);
  });

  it('keeps the requests sent while it was read in front, and drops the oldest past a hundred', async () => {
    let release!: () => void;
    const { store } = fixture(Array.from({ length: 100 }, (_, n) => saved('old-' + n)), { loadHistory: () => new Promise(resolve => { release = () => resolve({ entries: Array.from({ length: 100 }, (_, n) => saved('old-' + n)) }); }) });
    const loading = store.load();
    await store.send(message('new'), claude, message('new'));
    release();
    await loading;
    const ids = store.snapshot().map(item => item.context.id);
    expect(ids).toHaveLength(100);
    expect(ids[0]).toBe('new');
    expect(ids.at(-1)).toBe('old-98');
  });

  it('is among what the log filter drops, as one just sent is', async () => {
    const { store } = fixture([saved('k', { instruction: 'MY WORDS', quote: { type: 'text', text: 'MY QUOTE', prefix: 'MY LEAD', suffix: 'MY TAIL' }, answer: { state: 'answered', text: 'THE AGENT WORDS' } })]);
    await store.load();
    expect(requestTexts(store.snapshot())).toEqual(expect.arrayContaining(['MY WORDS', 'MY QUOTE', 'MY LEAD', 'MY TAIL', 'THE AGENT WORDS']));
  });
});

describe('when the history is written', () => {
  it('waits for a pause, and writes nothing for a change that is not the history', async () => {
    const { io, store } = fixture();
    await store.load();
    expect(io.storeHistory).not.toHaveBeenCalled();
    await store.send(message('a'), claude, message('a'));
    await vi.advanceTimersByTimeAsync(HISTORY_DELAY_MS - 100);
    expect(io.storeHistory).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    // Written once for the send, its turn ending, and its answer arriving, however many changes it took.
    await vi.waitFor(() => expect(store.snapshot()[0].answer?.state).toBe('answered'));
    await vi.advanceTimersByTimeAsync(HISTORY_DELAY_MS * 2);
    const written = io.storeHistory.mock.calls.length;
    expect(written).toBeLessThanOrEqual(2);
    expect(io.storeHistory.mock.calls.at(-1)![0][0]).toMatchObject({ state: 'settled', answer: { state: 'answered' } });
    // The follow loop's ticks change what is drawn, not what is kept.
    for (let tick = 0; tick < 12; tick++) { store.poll(); await vi.advanceTimersByTimeAsync(1500); }
    expect(io.storeHistory.mock.calls.length).toBe(written);
  });

  it('does not write what was just read, and does not write before it was read', async () => {
    const { io, store } = fixture([saved('a')]);
    store.markSeen('nothing');
    await vi.advanceTimersByTimeAsync(HISTORY_DELAY_MS * 3);
    expect(io.storeHistory).not.toHaveBeenCalled();
    await store.load();
    await store.flush();
    await vi.advanceTimersByTimeAsync(HISTORY_DELAY_MS * 3);
    expect(io.storeHistory).not.toHaveBeenCalled();
  });

  it('writes nothing beside a file it could not read, and says so', async () => {
    const { io, store, tell } = fixture([], { loadHistory: vi.fn(async () => { throw 'Cannot read the request history: it could not be opened. The saved file was not changed.'; }) });
    await store.load();
    expect(tell.report).toHaveBeenCalledOnce();
    await store.send(message('a'), claude, message('a'));
    await store.flush();
    await vi.advanceTimersByTimeAsync(HISTORY_DELAY_MS * 3);
    expect(io.storeHistory).not.toHaveBeenCalled();
  });

  it('leaves a newer Sidelit’s file alone, and says so in one sentence', async () => {
    const { io, store, tell } = fixture([], { loadHistory: vi.fn(async () => ({ entries: [], newer: 2 })) });
    await store.load();
    expect(store.newer).toBe(2);
    expect(tell.say).toHaveBeenCalledExactlyOnceWith(HISTORY_LEFT_ALONE);
    await store.send(message('a'), claude, message('a'));
    await store.flush();
    expect(io.storeHistory).not.toHaveBeenCalled();
  });

  it('says a failed write once, tries again with the next change, and says it again at Quit', async () => {
    const { io, store, tell } = fixture();
    await store.load();
    io.storeHistory.mockRejectedValue('No space left');
    await store.send(message('a'), claude, message('a'));
    await vi.advanceTimersByTimeAsync(HISTORY_DELAY_MS + 10);
    await vi.waitFor(() => expect(store.snapshot()[0].answer?.state).toBe('answered'));
    await vi.advanceTimersByTimeAsync(HISTORY_DELAY_MS * 3);
    expect(tell.report).toHaveBeenCalledTimes(1);
    expect(tell.report.mock.calls[0][1]).toBe('save the request history');
    // Quit does not wait on it: the failure is said and the flush ends.
    await expect(store.flush()).rejects.toBe('No space left');
    expect(tell.report).toHaveBeenCalledTimes(2);
    io.storeHistory.mockResolvedValue(undefined);
    await store.flush();
    expect(io.storeHistory.mock.calls.at(-1)![0]).toHaveLength(1);
  });
});

describe('what is kept and what is not', () => {
  it('keeps nothing of a request until its delivery has an outcome', async () => {
    let release!: (ack: DeliveryAck) => void;
    const { io, store } = fixture([], { remoteClaudeSend: vi.fn(() => new Promise<DeliveryAck>(resolve => { release = resolve; })) });
    await store.load();
    const sending = store.send(message('slow'), claude, message('slow'));
    await vi.advanceTimersByTimeAsync(HISTORY_DELAY_MS * 3);
    expect(io.storeHistory).not.toHaveBeenCalled();
    release({ id: 'slow', status: 'taken', delivery: 'hook' });
    await sending;
    await store.flush();
    expect(io.storeHistory.mock.calls.at(-1)![0][0]).toMatchObject({ id: 'slow', state: 'waiting' });
  });

  it('gives up its oldest read-back entry to a new request when the list is full of them', async () => {
    const { store } = fixture(Array.from({ length: 100 }, (_, n) => saved('old-' + n, { state: 'waiting' })));
    await store.load();
    await store.send(message('new'), claude, message('new'));
    const ids = store.snapshot().map(item => item.context.id);
    expect(ids).toHaveLength(100);
    expect(ids[0]).toBe('new');
    expect(ids).not.toContain('old-99');
  });

  it('writes back what a newer Sidelit added to an entry, which this one does not know', async () => {
    const { io, store } = fixture([{ ...saved('a'), later: { n: 1 } } as SavedRequest]);
    await store.load();
    await store.send(message('b'), claude, message('b'));
    await store.flush();
    const written = io.storeHistory.mock.calls.at(-1)![0] as unknown as Record<string, unknown>[];
    expect(written.find(entry => entry.id === 'a')).toMatchObject({ later: { n: 1 } });
  });

  it('can clear a history it could not read, and writes nothing beside it until then', async () => {
    const { io, store } = fixture([], { loadHistory: vi.fn(async () => { throw 'Cannot read the request history: it could not be opened. The saved file was not changed.'; }) });
    await store.load();
    expect(store.broken).toBe(true);
    await store.clear();
    expect(io.clearHistory).toHaveBeenCalledOnce();
    expect(store.broken).toBe(false);
    await store.send(message('a'), claude, message('a'));
    await store.flush();
    expect(io.storeHistory).toHaveBeenCalled();
  });
});

describe('Clear History', () => {
  it('removes the entries and the file, but not a request still waiting for its turn', async () => {
    const { io, store } = fixture([saved('old'), saved('going', { state: 'waiting' })]);
    await store.load();
    io.remoteClaudeSend.mockImplementation(async (_m, _t, m) => ({ id: m.id, status: 'started', delivery: 'hook' }));
    await store.send(message('live'), claude, message('live'));
    await store.send(message('pi-live'), { ...pi }, message('pi-live'));
    await store.clear();
    expect(io.clearHistory).toHaveBeenCalledOnce();
    // The ones a turn is still running for stay in the list, and are not kept; the rest, restored or sent, go.
    expect(store.snapshot().map(item => item.context.id)).toEqual(['pi-live', 'live']);
    await store.flush();
    await vi.advanceTimersByTimeAsync(HISTORY_DELAY_MS * 3);
    expect(io.storeHistory).not.toHaveBeenCalled();
    // Their turns ending does not bring them back.
    io.remoteClaudeStatus.mockImplementation(async (_m, _t, id) => ({ id, status: 'settled', delivery: 'hook', revision: 'r', final: true }));
    await store.check('live');
    await vi.advanceTimersByTimeAsync(HISTORY_DELAY_MS * 3);
    await store.flush();
    expect(io.storeHistory).not.toHaveBeenCalled();
    // A new request is kept as usual.
    await store.send(message('after'), claude, message('after'));
    await store.flush();
    expect(io.storeHistory.mock.calls.at(-1)![0].map((entry: SavedRequest) => entry.id)).toEqual(['after']);
  });

  it('keeps the request the composer holds in the list, so it does not read as unsent', async () => {
    const { store } = fixture([saved('old')]);
    await store.load();
    await store.send(message('open'), claude, message('open'));
    await store.clear('open');
    expect(store.snapshot().map(item => item.context.id)).toEqual(['open']);
    expect(store.snapshot()[0].forgotten).toBe(true);
  });

  it('removes nothing when the file could not be removed', async () => {
    const { io, store } = fixture([saved('old')]);
    await store.load();
    io.clearHistory.mockRejectedValue('The request history saved by a newer Sidelit was left alone');
    await expect(store.clear()).rejects.toMatch(/left alone/);
    expect(store.snapshot()).toHaveLength(1);
  });

  it('leaves the history empty and the file gone', async () => {
    const { io, store } = fixture([saved('old')]);
    await store.load();
    await store.clear();
    expect(store.snapshot()).toEqual([]);
    await vi.advanceTimersByTimeAsync(HISTORY_DELAY_MS * 3);
    await store.flush();
    expect(io.storeHistory).not.toHaveBeenCalled();
  });
});
