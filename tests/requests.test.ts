import { describe, expect, it, vi } from 'vitest';
import type { AgentTarget, DeliveryAck } from '../src/api';
import type { FeedbackMessage } from '../src/inspection';
import { LOOK_AT_THE_PANE, MAX_REQUEST_HISTORY, Requests, agentName, requestKind, selectRequest } from '../src/requests';
import { protocolWords } from '../src/agent-targets';

const target: AgentTarget = { id: 'pi-1', label: 'Pi', projectRoot: '/repo', connected: true, busy: false };
const context = (id = 'one'): FeedbackMessage => ({ id, source: 'sidelit', intent: 'edit', document: { path: '/repo/doc.md', format: 'markdown' }, selection: { type: 'text', text: id }, instruction: 'Make it clearer.' });
const receipt = (id: string, status: DeliveryAck['status'] = 'accepted'): DeliveryAck => ({ id, status, delivery: status === 'received' ? 'queued' : status === 'failed' ? 'none' : 'consumed' });
function fixture() {
  const io = {
    sendFeedback: vi.fn(async (_target: string, message: FeedbackMessage) => receipt(message.id)),
    feedbackStatus: vi.fn(async (_target: string, id: string) => receipt(id, 'settled')),
    requestChanges: vi.fn(async (_id: string) => ({ files: [{ path: '/repo/doc.md', status: 'modified' as const }], incomplete: false })),
  };
  return { io, store: new Requests(io) };
}

describe('session request history', () => {
  it('starts fresh for every intent after sending, but protects unsent drafts and saved note edits', () => {
    const old = context();
    for (const intent of ['edit', 'explain', 'review'] as const) {
      const next = { ...context('two'), intent, instruction: '' };
      expect(selectRequest(old, next, true)).toEqual({ feedback: next, candidate: null });
      expect(selectRequest(old, next, false)).toEqual({ feedback: old, candidate: next });
      expect(selectRequest(null, next, false)).toEqual({ feedback: next, candidate: null });
    }
    expect(selectRequest(old, { ...old, id: 'two' }, false)).toEqual({ feedback: old, candidate: null });
    expect(selectRequest(old, { ...old, document: { ...old.document, path: '/other.md' } }, false).candidate).not.toBeNull();
  });
  it('keeps tracking an earlier request while another request is composed and sent', async () => {
    const { io, store } = fixture();
    await store.send(context(), target, context());
    const next = selectRequest(context(), context('two'), true).feedback;
    await store.send(next, target, next);
    await store.check('one');
    expect(store.snapshot().map(item => [item.context.id, item.ack?.status])).toEqual([['two', 'accepted'], ['one', 'settled']]);
    expect(io.requestChanges).toHaveBeenCalledWith('one');
    expect(store.snapshot()[1].report?.files[0].path).toBe('/repo/doc.md');
    store.poll();
    await vi.waitFor(() => expect(store.snapshot()[0].ack?.status).toBe('settled'));
    expect(io.feedbackStatus).toHaveBeenCalledTimes(2);
    expect(new Requests(io).snapshot()).toEqual([]);
  });
  it('freezes the ID, target, and payload before awaiting delivery and never duplicates a concurrent send', async () => {
    const { io, store } = fixture();
    let finish!: (ack: DeliveryAck) => void;
    io.sendFeedback.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const original = context(), message = { ...context(), instruction: 'Wire instructions' };
    const sent = store.send(original, target, message);
    expect(store.snapshot()[0].sending).toBe(true);
    original.instruction = 'Changed'; message.instruction = 'Changed';
    await store.send(context(), { ...target, id: 'another-pi' }, context());
    expect(io.sendFeedback).toHaveBeenCalledOnce();
    finish(receipt('one')); await sent;
    expect(store.snapshot()[0].context.instruction).toBe('Make it clearer.');
    expect(store.snapshot()[0].message.instruction).toBe('Wire instructions');
    expect(store.snapshot()[0].target.id).toBe('pi-1');
  });
  it('refuses a session known to be disconnected before recording or freezing anything', async () => {
    const { io, store } = fixture();
    await expect(store.send(context(), { ...target, connected: false }, context())).rejects.toThrow(/not connected/);
    expect(store.snapshot()).toEqual([]);
    expect(io.sendFeedback).not.toHaveBeenCalled();
    // A retry is held to the session as it is now, and its frozen copy is left alone.
    io.sendFeedback.mockRejectedValueOnce(Error('Lost connection'));
    await store.send(context(), target, context());
    await expect(store.send(context(), { ...target, connected: false }, context())).rejects.toThrow(/not connected/);
    expect(io.sendFeedback).toHaveBeenCalledTimes(1);
    expect(store.snapshot()[0].target.connected).toBe(true);
  });
  it('keeps uncertain deliveries and retries the exact same payload and target', async () => {
    const { io, store } = fixture();
    io.sendFeedback.mockRejectedValueOnce(Error('Lost connection'));
    await store.send(context(), target, { ...context(), instruction: 'Original wire payload' });
    expect(store.snapshot()[0].ack).toBeUndefined();
    expect(requestKind(store.snapshot()[0])).toBe('uncertain');
    await store.send(context(), { ...target, id: 'wrong-pi' }, { ...context(), instruction: 'Wrong payload' });
    expect(io.sendFeedback.mock.calls[1]).toEqual(io.sendFeedback.mock.calls[0]);
  });
  it('checks a lost receipt without resending, and stops retries after acceptance', async () => {
    const { io, store } = fixture();
    io.sendFeedback.mockRejectedValueOnce(Error('Lost receipt'));
    await store.send(context(), target, context());
    await store.check('one');
    await store.send(context(), target, context());
    expect(io.sendFeedback).toHaveBeenCalledOnce();
    expect(store.snapshot()[0].ack?.status).toBe('settled');
  });
  it('allows a frozen retry when Pi reports that the request never started', async () => {
    const { io, store } = fixture();
    io.feedbackStatus.mockResolvedValueOnce(receipt('one', 'failed'));
    await store.send(context(), target, context());
    await store.check('one');
    expect(store.snapshot()[0].error).toContain('Pi did not start');
    expect(store.snapshot()[0].ack).toBeUndefined();
    store.poll();
    expect(io.feedbackStatus).toHaveBeenCalledOnce();
    await store.send(context(), target, context());
    expect(io.sendFeedback.mock.calls[1]).toEqual(io.sendFeedback.mock.calls[0]);
  });
  it('preserves acceptance through status errors and rejects acknowledgments for other requests', async () => {
    const { io, store } = fixture();
    await store.send(context(), target, context());
    io.feedbackStatus.mockRejectedValueOnce(Error('Pi closed'));
    await store.check('one');
    expect(store.snapshot()[0].ack?.status).toBe('accepted');
    io.feedbackStatus.mockResolvedValueOnce(receipt('wrong', 'settled'));
    await store.check('one');
    expect(store.snapshot()[0].errorDetails).toContain('different request');
    expect(store.snapshot()[0].error).toContain('Check receipt');
    expect(io.requestChanges).not.toHaveBeenCalled();
  });
  it('does not lose delivery status when an older change comparison is unavailable', async () => {
    const { io, store } = fixture();
    io.requestChanges.mockRejectedValueOnce(Error('Snapshot expired'));
    await store.send(context(), target, context());
    await store.check('one');
    expect(store.snapshot()[0]).toMatchObject({ ack: { status: 'settled' }, report: null, error: '' });
  });
  it('bounds history without evicting pending or uncertain deliveries', async () => {
    const { store } = fixture();
    for (let i = 0; i < MAX_REQUEST_HISTORY; i++) await store.send(context(String(i)), target, context(String(i)));
    // Said of whichever agents hold them: the history may be full of requests to any of them.
    await expect(store.send(context('overflow'), target, context('overflow'))).rejects.toThrow('Request history is full of pending deliveries. Wait for one to finish before sending more.');
    await store.check('1');
    await store.send(context('overflow'), target, context('overflow'));
    expect(store.snapshot()).toHaveLength(MAX_REQUEST_HISTORY);
    expect(store.snapshot().some(item => item.context.id === '0')).toBe(true);
    expect(store.snapshot().some(item => item.context.id === '1')).toBe(false);
  });
});

describe('a request about a document on another machine', () => {
  const there: AgentTarget = { id: 'pi-there', label: 'Pi', projectRoot: 'remote://arthur/home/me', connected: true, busy: false, machine: 'arthur' };
  const remote = (id = 'r1'): FeedbackMessage => ({ ...context(id), document: { path: 'remote://arthur/home/me/doc.md', format: 'markdown', unsaved: false } });
  function remoteFixture() {
    const { io } = fixture();
    const more = {
      ...io,
      remoteSend: vi.fn(async (_machine: string, _session: string, message: FeedbackMessage) => receipt(message.id, 'received')),
      remoteFeedbackStatus: vi.fn(async (_machine: string, _session: string, id: string) => receipt(id, 'settled')),
      remoteRequestChanges: vi.fn(async (_id: string) => ({ files: [{ path: 'remote://arthur/home/me/doc.md', status: 'modified' as const }], incomplete: false })),
    };
    return { io: more, store: new Requests(more) };
  }

  it('goes to the session on that machine, never through this Mac, and comes back with the same three receipts', async () => {
    const { io, store } = remoteFixture();
    await store.send(remote(), there, remote());
    expect(io.remoteSend).toHaveBeenCalledWith('arthur', 'pi-there', remote());
    expect(io.sendFeedback).not.toHaveBeenCalled();
    expect(requestKind(store.snapshot()[0])).toBe('waiting');
    io.remoteFeedbackStatus.mockResolvedValueOnce(receipt('r1', 'accepted'));
    await store.check('r1');
    expect(store.snapshot()[0].ack?.status).toBe('accepted');
    await store.check('r1');
    expect(io.remoteFeedbackStatus).toHaveBeenCalledWith('arthur', 'pi-there', 'r1');
    expect(io.feedbackStatus).not.toHaveBeenCalled();
    // Pi's turn ended: not success. What changed is asked of that machine.
    expect(requestKind(store.snapshot()[0])).toBe('unread');
    expect(io.remoteRequestChanges).toHaveBeenCalledWith('r1');
    expect(io.requestChanges).not.toHaveBeenCalled();
    expect(store.snapshot()[0].report?.files[0].path).toBe('remote://arthur/home/me/doc.md');
  });

  it('is uncertain when the connection ends during delivery, and Retry sends the same ID and payload', async () => {
    const { io, store } = remoteFixture();
    io.remoteSend.mockRejectedValueOnce("The connection to the Sidelit host on arthur ended before Pi's receipt came back, so the request may have reached Pi.");
    const message = { ...remote(), instruction: 'Explain the selected material.\n\nWhy?' };
    await store.send(remote(), there, message);
    expect(requestKind(store.snapshot()[0])).toBe('uncertain');
    await store.send(remote(), there, { ...message, instruction: 'something else' });
    expect(io.remoteSend).toHaveBeenCalledTimes(2);
    expect(io.remoteSend.mock.calls[1]).toEqual(['arthur', 'pi-there', message]);
    expect(store.snapshot()[0].ack?.status).toBe('received');
  });

  it("drops an attempt the session's extension refused, and says to update it on that machine", async () => {
    const { io, store } = remoteFixture();
    io.remoteSend.mockRejectedValueOnce('The Pi extension in this session is older than this Sidelit can use, so nothing was sent. Update it with sidelit-host setup on arthur, then run /reload in Pi.');
    await expect(store.send(remote(), there, remote())).rejects.toMatchObject({ next: 'Update it with sidelit-host setup on arthur, then run /reload in Pi.' });
    expect(store.snapshot()).toEqual([]);
  });

  it("says to update the host on that machine, not Sidelit here, when the extension there is newer than the host", async () => {
    const { io, store } = remoteFixture();
    io.remoteSend.mockRejectedValueOnce('The Pi extension in this session is newer than the Sidelit host on arthur can use, so nothing was sent. Run the install line on arthur again, then sidelit-host stop there; Sidelit starts the new host when it reconnects.');
    await expect(store.send(remote(), there, remote())).rejects.toMatchObject({ next: 'Run the install line on arthur again, then sidelit-host stop there; Sidelit starts the new host when it reconnects.' });
    expect(store.snapshot()).toEqual([]);
    expect(protocolWords('newer', 'arthur').next).not.toMatch(/Check for Updates/);
  });

  it('cannot go anywhere from a window that has no way to reach another machine', async () => {
    const { io, store } = fixture();
    await store.send(remote(), there, remote());
    expect(io.sendFeedback).not.toHaveBeenCalled();
    expect(store.snapshot()[0].error).toBeTruthy();
    expect(JSON.stringify(store.snapshot()[0])).toMatch(/cannot reach Pi on another machine/);
  });
});

describe('a request to an agent in a Rex pane', () => {
  const pane: AgentTarget = { id: 'pane-1', label: 'Claude Code', projectRoot: '/repo', connected: true, busy: false, route: 'pane', agent: 'claude', why: null };
  const NOT_IDLE = 'It is working on a turn, so nothing was typed. Wait for it to finish.';
  function panes() {
    const io = {
      sendFeedback: vi.fn(async (_t: string, message: FeedbackMessage) => receipt(message.id)),
      feedbackStatus: vi.fn(async (_t: string, id: string) => receipt(id, 'settled')),
      requestChanges: vi.fn(async () => ({ files: [], incomplete: false })),
      paneSend: vi.fn(async (_t: string, message: FeedbackMessage, _again: boolean): Promise<DeliveryAck> => ({ id: message.id, status: 'typed', delivery: 'pasted' })),
      paneStatus: vi.fn(async (_t: string, id: string): Promise<DeliveryAck> => ({ id, status: 'started', delivery: 'pasted' })),
    };
    return { io, store: new Requests(io) };
  }
  it("goes through paneSend, never Pi's bridge, and is followed through paneStatus", async () => {
    const { io, store } = panes();
    await store.send(context(), pane, context());
    expect(io.paneSend).toHaveBeenCalledWith('pane-1', expect.objectContaining({ id: 'one' }), false);
    expect(io.sendFeedback).not.toHaveBeenCalled();
    expect(store.snapshot()[0].ack?.status).toBe('typed');
    await store.check('one');
    expect(io.paneStatus).toHaveBeenCalledWith('pane-1', 'one');
    expect(store.snapshot()[0].ack?.status).toBe('started');
    expect(io.feedbackStatus).not.toHaveBeenCalled();
  });
  // SID-42: Pi's name is not said of a request that went to a pane.
  it('is named for the agent Rex says runs in the pane, never Pi', async () => {
    expect(agentName(pane)).toBe('Claude Code');
    expect(agentName({ ...pane, agent: 'codex' })).toBe('Codex');
    expect(agentName({ ...pane, agent: 'other' })).toBe('the agent');
    expect(agentName(target)).toBe('Pi');
    const { io, store } = panes();
    await expect(store.send(context(), { ...pane, connected: false }, context())).rejects.toThrow('That pane cannot take a request.');
    io.paneSend.mockResolvedValueOnce({ id: 'another', status: 'typed', delivery: 'pasted' });
    await store.send(context(), pane, context());
    expect(JSON.stringify(store.snapshot())).not.toMatch(/\bPi\b/);
  });
  it('says so, without Pi\'s name, in a window with no way to a pane or to Claude Code', async () => {
    const { store } = fixture();
    await store.send(context(), pane, context());
    await store.send(context('two'), { ...pane, id: 'claude-1', route: 'claude' }, context('two'));
    const said = store.snapshot().map(item => `${item.error} ${item.errorDetails ?? ''}`);
    expect(said.join('\n')).not.toMatch(/\bPi\b/);
    expect(said[1]).toContain('This Sidelit cannot send a request that way.');
    expect(said[0]).toContain('This Sidelit cannot send a request that way.');
  });
  it('is refused before anything is recorded when the list said the pane is not ready', async () => {
    const { io, store } = panes();
    await expect(store.send(context(), { ...pane, why: NOT_IDLE }, context())).rejects.toThrow(/working on a turn/);
    expect(io.paneSend).not.toHaveBeenCalled();
    expect(store.snapshot()).toEqual([]);
  });
  it('leaves no attempt when Rust typed nothing, so it can be sent again plainly', async () => {
    const { io, store } = panes();
    io.paneSend.mockRejectedValueOnce(NOT_IDLE);
    await expect(store.send(context(), pane, context())).rejects.toThrow(/nothing was typed/);
    expect(store.snapshot()).toEqual([]);
    await store.send(context(), pane, context());
    expect(io.paneSend).toHaveBeenLastCalledWith('pane-1', expect.anything(), false);
  });
  it("is uncertain when it may be in the pane, and is typed again only with the person's word", async () => {
    const { io, store } = panes();
    io.paneSend.mockRejectedValueOnce('Rex did not answer, so the request may be in the pane.');
    await store.send(context(), pane, context());
    const [request] = store.snapshot();
    expect(requestKind(request)).toBe('uncertain');
    expect(request.error).toBe(LOOK_AT_THE_PANE);
    await store.send(context(), pane, context());
    expect(io.paneSend).toHaveBeenCalledOnce();
    await store.send(context(), pane, context(), true);
    expect(io.paneSend.mock.calls.map(call => call[2])).toEqual([false, true]);
    expect(io.paneSend.mock.calls[1][1]).toEqual(io.paneSend.mock.calls[0][1]);
  });
  it('keeps the original uncertainty when a busy pane refuses Type it again', async () => {
    const { io, store } = panes();
    io.paneSend.mockRejectedValueOnce('Rex did not answer.').mockRejectedValueOnce(NOT_IDLE);
    await store.send(context(), pane, context());
    await store.send(context(), pane, context(), true);
    expect(requestKind(store.snapshot()[0])).toBe('uncertain');
    expect(store.snapshot()[0]).toMatchObject({ error: LOOK_AT_THE_PANE, errorDetails: NOT_IDLE });
  });
  it('keeps polling and lets Check the pane settle a request after a read error', async () => {
    const { io, store } = panes();
    await store.send(context(), pane, context());
    io.paneStatus.mockRejectedValueOnce("Sidelit could not read the pane's status now. Check again.");
    await store.check('one');
    expect(store.snapshot()[0].lost).toBeUndefined();
    store.poll();
    await vi.waitFor(() => expect(store.snapshot()[0].ack?.status).toBe('started'));
    io.paneStatus.mockResolvedValueOnce({ id: 'one', status: 'settled', delivery: 'pasted' });
    await store.check('one');
    expect(store.snapshot()[0].ack?.status).toBe('settled');
  });
  it('stops following, without claiming more, when the pane changed after it was typed', async () => {
    const { io, store } = panes();
    await store.send(context(), pane, context());
    io.paneStatus.mockRejectedValueOnce('The program in that pane changed.');
    await store.check('one');
    expect(store.snapshot()[0].lost).toMatch(/changed/);
    expect(store.snapshot()[0].ack?.status).toBe('typed');
    store.poll();
    expect(io.paneStatus).toHaveBeenCalledOnce();
  });
});

describe("Pi's answer to a sent request", () => {
  const explain = (id = 'ask', intent: FeedbackMessage['intent'] = 'explain'): FeedbackMessage => ({ ...context(id), intent, instruction: '' });
  const settle = async (store: Requests, id: string) => {
    await store.check(id);
    await vi.waitFor(() => expect(store.snapshot().find(r => r.context.id === id)?.answering).toBeFalsy());
  };
  it('asks once when the turn ends, keeps the text in memory, and again only when the person asks', async () => {
    const { io, store } = fixture();
    const answers = [{ state: 'waiting' as const }, { state: 'answered' as const, text: 'It means this.', cut: false }];
    const agentAnswer = vi.fn(async () => answers.shift()!);
    Object.assign(io, { agentAnswer });
    await store.send(explain(), { ...target, answers: true }, explain());
    // Not before the turn ends.
    expect(agentAnswer).not.toHaveBeenCalled();
    await settle(store, 'ask');
    expect(agentAnswer).toHaveBeenCalledTimes(1);
    expect(agentAnswer).toHaveBeenCalledWith('pi-1', 'ask');
    expect(store.snapshot()[0].answer).toEqual({ state: 'waiting' });
    store.poll();
    await store.check('ask');
    expect(agentAnswer).toHaveBeenCalledTimes(1);
    // The person asks again.
    await store.answer('ask');
    expect(store.snapshot()[0].answer).toEqual({ state: 'answered', text: 'It means this.', cut: false });
    // An answer once given is not asked for again.
    await store.answer('ask');
    expect(agentAnswer).toHaveBeenCalledTimes(2);
  });
  it('never asks for a Change, a pane, or a request whose turn has not ended', async () => {
    const { io, store } = fixture();
    const agentAnswer = vi.fn(async () => ({ state: 'none' as const }));
    const paneSend = vi.fn(async (_t: string, message: FeedbackMessage) => ({ id: message.id, status: 'typed' as const, delivery: 'pasted' as const }));
    const paneStatus = vi.fn(async (_t: string, id: string) => receipt(id, 'settled'));
    Object.assign(io, { agentAnswer, paneSend, paneStatus });
    await store.send(explain('change', 'edit'), target, explain('change', 'edit'));
    await settle(store, 'change');
    await store.send(explain('pane'), { ...target, id: 'pane-1', route: 'pane', agent: 'claude' }, explain('pane'));
    await settle(store, 'pane');
    io.feedbackStatus.mockImplementation(async (_target: string, id: string) => receipt(id, 'accepted'));
    await store.send(explain('open'), target, explain('open'));
    await store.check('open');
    for (const id of ['change', 'pane', 'open']) await store.answer(id);
    expect(agentAnswer).not.toHaveBeenCalled();
    expect(store.snapshot().every(request => request.answer === undefined)).toBe(true);
  });
  it('asks a session on another machine through its host, and keeps a failure as words, not text', async () => {
    const { io, store } = fixture();
    const remoteFeedbackStatus = vi.fn(async (_m: string, _s: string, id: string) => receipt(id, 'settled'));
    const remoteSend = vi.fn(async (_m: string, _s: string, message: FeedbackMessage) => receipt(message.id));
    const remoteRequestChanges = vi.fn(async () => null);
    const remoteAnswer = vi.fn().mockRejectedValueOnce(new Error('That Pi session is no longer running on arthur.')).mockResolvedValueOnce({ state: 'hostOlder' });
    const agentAnswer = vi.fn();
    Object.assign(io, { remoteSend, remoteFeedbackStatus, remoteRequestChanges, remoteAnswer, agentAnswer });
    const there = { ...target, id: 'there', machine: 'arthur' };
    await store.send(explain('far', 'review'), there, explain('far', 'review'));
    await settle(store, 'far');
    expect(remoteAnswer).toHaveBeenCalledWith('arthur', 'there', 'far');
    expect(agentAnswer).not.toHaveBeenCalled();
    expect(store.snapshot()[0].answer).toBeUndefined();
    expect(store.snapshot()[0].answerError).toContain('no longer running');
    await store.answer('far');
    expect(store.snapshot()[0].answer).toEqual({ state: 'hostOlder' });
    expect(store.snapshot()[0].answerError).toBeUndefined();
  });
});

describe('a request to a Claude Code session through its Sidelit hook', () => {
  const claude: AgentTarget = { id: 'claude-1', label: 'Claude Code', projectRoot: '/repo', connected: true, busy: false, route: 'claude', agent: 'claude', why: null, answers: true };
  const WORKING = 'It started a turn and has not said it ended. Send when a turn in it ends, so nothing was sent.';
  const explain = (id = 'one'): FeedbackMessage => ({ ...context(id), intent: 'explain' });
  function hooked() {
    const io = {
      sendFeedback: vi.fn(async (_t: string, message: FeedbackMessage) => receipt(message.id)),
      feedbackStatus: vi.fn(async (_t: string, id: string) => receipt(id, 'settled')),
      requestChanges: vi.fn(async () => ({ files: [], incomplete: false })),
      paneSend: vi.fn(async (_t: string, message: FeedbackMessage): Promise<DeliveryAck> => ({ id: message.id, status: 'typed', delivery: 'pasted' })),
      agentAnswer: vi.fn(async () => ({ state: 'none' as const })),
      claudeSend: vi.fn(async (_t: string, message: FeedbackMessage): Promise<DeliveryAck> => ({ id: message.id, status: 'taken', delivery: 'hook' })),
      claudeStatus: vi.fn(async (_t: string, id: string): Promise<DeliveryAck> => ({ id, status: 'started', delivery: 'hook' })),
      claudeAnswer: vi.fn(async () => ({ state: 'answered' as const, text: 'It is a heading.', cut: false })),
    };
    return { io, store: new Requests(io) };
  }
  it('refreshes What changed only when the same Claude Code turn ends again', async () => {
    const { io, store } = hooked();
    await store.send(explain(), claude, explain());
    for (const revision of ['ended.1', 'ended.1', 'ended.2']) {
      io.claudeStatus.mockResolvedValueOnce({ id: 'one', status: 'settled', delivery: 'hook', revision, final: false });
      await store.check('one');
    }
    expect(io.requestChanges.mock.calls).toEqual([['one', 'ended.1'], ['one', 'ended.2']]);
  });
  it('goes only through the hook, is followed by its receipts, and its answer is asked of Claude Code', async () => {
    const { io, store } = hooked();
    await store.send(explain(), claude, explain());
    expect(io.claudeSend).toHaveBeenCalledWith('claude-1', expect.objectContaining({ id: 'one' }));
    for (const other of [io.sendFeedback, io.paneSend]) expect(other).not.toHaveBeenCalled();
    expect(store.snapshot()[0].ack?.status).toBe('taken');
    await store.check('one');
    expect(store.snapshot()[0].ack?.status).toBe('started');
    io.claudeStatus.mockResolvedValueOnce({ id: 'one', status: 'settled', delivery: 'hook' });
    await store.check('one');
    await vi.waitFor(() => expect(store.snapshot()[0].answer?.state).toBe('answered'));
    expect(io.claudeAnswer).toHaveBeenCalledWith('claude-1', 'one');
    expect(io.agentAnswer).not.toHaveBeenCalled();
  });
  it('is refused before anything is recorded while a turn runs, and a refusal leaves it unsent', async () => {
    const { io, store } = hooked();
    await expect(store.send(explain(), { ...claude, why: WORKING, busy: true }, explain())).rejects.toThrow(/started a turn/);
    expect(io.claudeSend).not.toHaveBeenCalled();
    io.claudeSend.mockRejectedValueOnce(WORKING);
    await expect(store.send(explain(), claude, explain())).rejects.toThrow(/nothing was sent/);
    expect(store.snapshot()).toEqual([]);
    await store.send(explain(), claude, explain());
    expect(store.snapshot()[0].ack?.status).toBe('taken');
  });
  it('is uncertain when the hook may have taken it', async () => {
    const { io, store } = hooked();
    io.claudeSend.mockRejectedValueOnce("Sidelit could not confirm that Claude Code's hook took the request.");
    await store.send(explain(), claude, explain());
    expect(requestKind(store.snapshot()[0])).toBe('uncertain');
    io.claudeSend.mockRejectedValueOnce(WORKING);
    await store.send(explain(), claude, explain());
    expect(io.claudeSend).toHaveBeenCalledOnce();
    expect(requestKind(store.snapshot()[0])).toBe('uncertain');
    // SID-42: a receipt that cannot be checked says where the request may be, which is not Pi.
    io.claudeStatus.mockRejectedValueOnce('The hook did not answer.');
    await store.check('one');
    expect(store.snapshot()[0].error).toBe('The receipt could not be checked, and the request may already be in Claude Code. Try Check receipt again.');
    expect(`${store.snapshot()[0].error} ${store.snapshot()[0].errorDetails}`).not.toMatch(/\bPi\b/);
  });
  it('a session that ended is said, and following the request stops', async () => {
    const { io, store } = hooked();
    await store.send(explain(), claude, explain());
    io.claudeStatus.mockRejectedValueOnce('That Claude Code session has ended, so this request can no longer be followed.');
    await store.check('one');
    expect(store.snapshot()[0].lost).toMatch(/has ended/);
    store.poll();
    expect(io.claudeStatus).toHaveBeenCalledTimes(1);
  });
  it('a Change has no answer to ask for', async () => {
    const { io, store } = hooked();
    await store.send(context(), claude, context());
    io.claudeStatus.mockResolvedValueOnce({ id: 'one', status: 'settled', delivery: 'hook' });
    await store.check('one');
    expect(io.claudeAnswer).not.toHaveBeenCalled();
  });
});
