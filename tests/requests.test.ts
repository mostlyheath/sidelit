import { describe, expect, it, vi } from 'vitest';
import type { AgentTarget, DeliveryAck } from '../src/api';
import type { FeedbackMessage } from '../src/inspection';
import { MAX_REQUEST_HISTORY, Requests, requestKind, selectRequest } from '../src/requests';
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
    await expect(store.send(context('overflow'), target, context('overflow'))).rejects.toThrow('pending deliveries');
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
    io.remoteSend.mockRejectedValueOnce('The Pi extension in this session is newer than the Sidelit host on arthur can use, so nothing was sent. Run the install line on arthur again.');
    await expect(store.send(remote(), there, remote())).rejects.toMatchObject({ next: 'Run the install line on arthur again.' });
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
