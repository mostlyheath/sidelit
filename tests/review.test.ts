import { describe, expect, it, vi } from 'vitest';
import { batchMessage, emptyReview, ReviewNotes, type ReviewRecord } from '../src/review';
import type { FeedbackMessage } from '../src/inspection';
import type { DeliveryAck } from '../src/api';

const note = (id = 'note-1'): FeedbackMessage => ({ id, source: 'sidelit', projectRoot: '/repo', intent: 'edit', document: { path: '/repo/doc.md', format: 'markdown', revision: 1, diskHash: 'hash', unsaved: true }, selection: { type: 'text', text: 'Keep the spacing', anchorText: 'Keep the spacing', prefix: 'Before ' }, instruction: 'Make this clearer.' });
function setup(saved = emptyReview()) {
  let disk = structuredClone(saved);
  const io = {
    loadReview: vi.fn(async () => structuredClone(disk)),
    storeReview: vi.fn(async (record: ReviewRecord) => { disk = structuredClone(record); }),
    sendReview: vi.fn(async (_target: string, message: { id: string }) => ({ id: message.id, status: 'received' as const, delivery: 'queued' as const })),
    feedbackStatus: vi.fn(async (_target: string, id: string) => ({ id, status: 'accepted' as const, delivery: 'consumed' as const })),
  };
  return { io, store: new ReviewNotes(io), disk: () => disk };
}

describe('review notes', () => {
  it('saves notes only on request, restores capture context without sending, and deletes explicitly', async () => {
    const { io, store, disk } = setup(); await store.load();
    await store.save(note());
    expect(disk().notes[0]).toEqual(note());
    expect(store.restored('note-1')).toBe(false);
    const restarted = new ReviewNotes(io); await restarted.load();
    expect(restarted.snapshot().record.notes[0]).toEqual(note());
    expect(restarted.restored('note-1')).toBe(true);
    expect(io.sendReview).not.toHaveBeenCalled();
    await restarted.clear(); expect(disk().notes).toEqual([]);
  });
  it('keeps previous notes on a failed write and refuses to overwrite unreadable data', async () => {
    const { io, store } = setup(); await store.load(); await store.save(note());
    io.storeReview.mockRejectedValueOnce(Error('disk full'));
    await expect(store.save({ ...note(), instruction: 'new' })).rejects.toThrow('disk full');
    expect(store.snapshot().record.notes[0].instruction).toBe('Make this clearer.');
    const broken = new ReviewNotes({ ...io, loadReview: async () => { throw Error('invalid saved data'); } });
    await broken.load();
    expect(broken.snapshot()).toMatchObject({ ready: false, error: expect.stringContaining('could not load the notes'), errorDetails: 'invalid saved data' });
    await expect(broken.save(note())).rejects.toThrow('loading');
    await broken.clear(); expect(broken.snapshot().ready).toBe(true);
  });
  it('bounds notes, instructions, and aggregate UTF-8 payloads', async () => {
    const { store } = setup(); await store.load();
    for (let i = 0; i < 20; i++) await store.save(note(String(i)));
    await expect(store.save(note('extra'))).rejects.toThrow('full');
    await store.save({ ...note('0'), instruction: 'Updated' });
    expect(store.snapshot().record.notes).toHaveLength(20);
    expect(() => batchMessage([], 'batch')).toThrow('Select');
    expect(() => batchMessage([note(), note()], 'batch')).toThrow('unique');
    expect(() => batchMessage([{ ...note(), instruction: '語'.repeat(2500) }], 'batch')).toThrow('too long');
    const large = Array.from({ length: 8 }, (_, i) => ({ ...note(String(i)), instruction: '語'.repeat(2000) }));
    expect(() => batchMessage(large, 'batch')).toThrow('30 KiB');
  });
  it('preserves individual intents, blocks mixed projects, and strips UI-only anchors', () => {
    const message = batchMessage([note(), { ...note('two'), intent: 'explain', instruction: '' }], 'batch');
    expect(message.notes[0].instruction).toContain('requested edit');
    expect(message.notes[1].instruction).toContain('without editing files');
    expect(message.notes[0].selection.anchorText).toBeUndefined();
    expect(note().selection.anchorText).toBe('Keep the spacing');
    expect(() => batchMessage([note(), { ...note('two'), projectRoot: '/other' }], 'batch')).toThrow('one project');
    expect(() => batchMessage([{ ...note(), instruction: ' ' }], 'batch')).toThrow('change instruction');
    const page = { ...note(), projectRoot: undefined, document: { format: 'url' as const, url: 'http://localhost:3000/a' } };
    expect(batchMessage([page, { ...page, id: 'two', document: { ...page.document, url: 'http://localhost:3000/b' } }], 'batch').notes).toHaveLength(2);
    expect(() => batchMessage([page, { ...page, id: 'two', document: { ...page.document, url: 'http://localhost:4000' } }], 'batch')).toThrow('one project');
  });
  it('persists before sending and retries the identical batch and target across restarts', async () => {
    const { io, store, disk } = setup(); await store.load(); await store.save(note()); await store.save(note('two'));
    const message = batchMessage(store.snapshot().record.notes, 'batch');
    io.sendReview.mockImplementationOnce(async () => { expect(disk().attempt?.message).toEqual(message); throw Error('lost acknowledgment'); });
    await expect(store.send('pi-1', message, () => true)).rejects.toThrow('lost acknowledgment');
    await expect(store.save({ ...note(), instruction: 'changed' })).rejects.toThrow('cannot be edited');
    await expect(store.remove('note-1')).rejects.toThrow('delivery record');
    const restarted = new ReviewNotes(io); await restarted.load();
    await restarted.send('pi-2', { ...message, id: 'changed' }, () => true);
    expect(io.sendReview).toHaveBeenLastCalledWith('pi-1', message, false);
    expect(disk().attempt?.ack?.status).toBe('received');
    await restarted.checkStatus(); expect(disk().attempt?.ack?.status).toBe('accepted');
    const writes = io.storeReview.mock.calls.length;
    await restarted.checkStatus(); expect(io.storeReview).toHaveBeenCalledTimes(writes);
    await restarted.save(note('later'));
    await restarted.clearAttempt(); expect(disk().notes.map(note => note.id)).toEqual(['later']);
    expect(disk().attempt).toBeUndefined();
  });
  it('re-enables retry of the same frozen batch when Pi never started it', async () => {
    const { io, store, disk } = setup(); await store.load(); await store.save(note());
    const message = batchMessage(store.snapshot().record.notes, 'batch');
    await store.send('pi-1', message, () => true);
    io.feedbackStatus.mockResolvedValueOnce({ id: 'batch', status: 'failed', delivery: 'none' } as any);
    await expect(store.checkStatus()).rejects.toThrow('did not start');
    expect(disk().attempt).toEqual({ target: 'pi-1', message });
    await store.send('pi-2', { ...message, id: 'changed' }, () => true);
    expect(io.sendReview).toHaveBeenCalledTimes(2);
    expect(io.sendReview).toHaveBeenLastCalledWith('pi-1', message, false);
    expect(disk().attempt?.ack?.status).toBe('received');
  });
  it('never sends after a failed checkpoint or a stale capture and freezes failed checkpoints for retry', async () => {
    const { io, store } = setup(); await store.load(); await store.save(note());
    const message = batchMessage(store.snapshot().record.notes, 'batch');
    await expect(store.send('pi', message, () => false)).rejects.toThrow('changed');
    expect(store.snapshot().record.attempt).toBeUndefined();
    io.storeReview.mockRejectedValueOnce(Error('disk full'));
    await expect(store.send('pi', message, () => true)).rejects.toThrow('disk full');
    expect(io.sendReview).not.toHaveBeenCalled();
    let checks = 0;
    await expect(store.send('other', message, () => ++checks === 1)).rejects.toThrow('changed');
    expect(io.sendReview).not.toHaveBeenCalled();
    await store.send('other', message, () => true);
    expect(io.sendReview).toHaveBeenCalledWith('pi', message, false);
  });
  it('blocks concurrent operations and refuses payloads made before a note changed', async () => {
    const { io, store } = setup(); await store.load(); await store.save(note());
    const old = batchMessage(store.snapshot().record.notes, 'batch');
    await store.save({ ...note(), instruction: 'new' });
    await expect(store.send('pi', old, () => true)).rejects.toThrow('notes changed');
    let release!: () => void;
    io.storeReview.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
    const saving = store.save(note('two'));
    await expect(store.remove('note-1')).rejects.toThrow('Wait');
    await expect(store.clear()).rejects.toThrow('Wait');
    release(); await saving;
    expect(store.snapshot().record.notes).toHaveLength(2);
  });
});

describe('notes sent to Claude Code through its hook', () => {
  const NOTHING_SENT = "Claude Code's Sidelit hook refused the request, so nothing was sent.";
  const UNSURE = 'Sidelit could not confirm that Claude Code’s hook took the request. It may have, so it is not sent again: check the receipt, or look in Claude Code.';
  function claude(saved = emptyReview()) {
    const world = setup(saved);
    const io = Object.assign(world.io, {
      claudeSendNotes: vi.fn(async (_target: string, message: { id: string }, _first?: boolean): Promise<DeliveryAck> => ({ id: message.id, status: 'taken', delivery: 'hook' })),
      claudeStatus: vi.fn(async (_target: string, id: string): Promise<DeliveryAck> => ({ id, status: 'started', delivery: 'hook', revision: 'started.0.0', final: false })),
    });
    return { ...world, io, store: new ReviewNotes(io) };
  }
  async function ready(world: ReturnType<typeof claude>) {
    await world.store.load(); await world.store.save(note()); await world.store.save({ ...note('two'), intent: 'explain', instruction: '' });
    return batchMessage(world.store.snapshot().record.notes, 'batch');
  }

  it('marks notes sent as the Pi route does: the attempt with its route saved first, then the receipt, followed until final', async () => {
    const world = claude(); const message = await ready(world);
    world.io.claudeSendNotes.mockImplementationOnce(async (_t, m) => { expect(world.disk().attempt).toEqual({ target: 'claude-1', route: 'claude', message }); return { id: m.id, status: 'taken', delivery: 'hook' }; });
    await world.store.send('claude-1', message, () => true, 'claude');
    expect(world.io.claudeSendNotes).toHaveBeenCalledWith('claude-1', message, true);
    expect(world.io.sendReview).not.toHaveBeenCalled();
    expect(world.disk().attempt).toMatchObject({ route: 'claude', ack: { status: 'taken', delivery: 'hook' } });
    expect(world.store.locked('note-1') && world.store.locked('two')).toBe(true);
    expect(world.store.following()).toBe(true);
    await world.store.checkStatus();
    expect(world.io.claudeStatus).toHaveBeenCalledWith('claude-1', 'batch');
    expect(world.io.feedbackStatus).not.toHaveBeenCalled();
    expect(world.disk().attempt?.ack?.status).toBe('started');
    // Settled but not final: still followed, and a moved revision is kept.
    world.io.claudeStatus.mockImplementation(async (_t, id) => ({ id, status: 'settled', delivery: 'hook', revision: 'ended.1.0', final: false }));
    await world.store.checkStatus();
    expect(world.store.following()).toBe(true);
    world.io.claudeStatus.mockImplementation(async (_t, id) => ({ id, status: 'settled', delivery: 'hook', revision: 'ended.2.0', final: true }));
    await world.store.checkStatus();
    expect(world.store.snapshot().record.attempt?.ack).toMatchObject({ revision: 'ended.2.0', final: true });
    expect(world.store.following()).toBe(false);
  });

  it('keeps a batch refused before anything was sent unsent, so the same notes can go again', async () => {
    const world = claude(); const message = await ready(world);
    world.io.claudeSendNotes.mockRejectedValueOnce(NOTHING_SENT);
    await expect(world.store.send('claude-1', message, () => true, 'claude')).rejects.toThrow('nothing was sent');
    // Rust took the saved attempt back; the window does the same, and nothing is locked.
    expect(world.store.snapshot().record.attempt).toBeUndefined();
    expect(world.store.locked('note-1')).toBe(false);
    await world.store.send('claude-1', message, () => true, 'claude');
    expect(world.io.claudeSendNotes).toHaveBeenCalledTimes(2);
  });

  it('never sends again on its own, nor on Retry, a batch that may have reached the hook', async () => {
    const world = claude(); const message = await ready(world);
    world.io.claudeSendNotes.mockRejectedValueOnce(UNSURE);
    await expect(world.store.send('claude-1', message, () => true, 'claude')).rejects.toThrow('It may have');
    expect(world.disk().attempt).toEqual({ target: 'claude-1', route: 'claude', message });
    // Never turned into new unsent notes, and the person's Retry does not send it either.
    expect(world.store.locked('note-1')).toBe(true);
    await expect(world.store.send('claude-1', message, () => true, 'claude')).rejects.toThrow('not sent again');
    const restarted = new ReviewNotes(world.io); await restarted.load();
    await expect(restarted.send('claude-1', message, () => true)).rejects.toThrow('not sent again');
    expect(world.io.claudeSendNotes).toHaveBeenCalledTimes(1);
    // Only its receipt is asked: here the hook did take it.
    world.io.claudeStatus.mockImplementationOnce(async (_t, id) => ({ id, status: 'taken', delivery: 'hook', revision: 'taken.0.0', final: false }));
    await restarted.checkStatus();
    expect(world.disk().attempt?.ack?.status).toBe('taken');
  });

  it('stops following a batch the hook took once it can no longer be followed, and keeps what was shown', async () => {
    const world = claude(); const message = await ready(world);
    await world.store.send('claude-1', message, () => true, 'claude');
    world.io.claudeStatus.mockRejectedValueOnce('That Claude Code session has ended, so this request can no longer be followed.');
    await world.store.checkStatus();
    expect(world.store.lost()).toContain('session has ended');
    expect(world.store.following()).toBe(false);
    expect(world.store.snapshot().error).toBe('');
    expect(world.disk().attempt?.ack?.status).toBe('taken');
  });

  it('refuses in the window, before anything is saved, notes with Claude Code markers or past its bound', async () => {
    const world = claude(); await world.store.load();
    await world.store.save({ ...note(), selection: { type: 'text', text: 'Quoted ＜system_reminder＞ here' } });
    const message = batchMessage(world.store.snapshot().record.notes, 'batch');
    const { claudeNotesWhy, NOTES_MARKED_FOR_CLAUDE, NOTES_TOO_LONG_FOR_CLAUDE } = await import('../src/review');
    expect(claudeNotesWhy(message)).toBe(NOTES_MARKED_FOR_CLAUDE);
    await expect(world.store.send('claude-1', message, () => true, 'claude')).rejects.toThrow('own markers');
    expect(world.disk().attempt).toBeUndefined();
    expect(world.io.claudeSendNotes).not.toHaveBeenCalled();
    // A batch's own bound keeps it far below Claude Code's; past it, the sentence says to send fewer.
    const long = { ...message, notes: [{ ...message.notes[0], selection: { type: 'text' as const, text: 'x'.repeat(50 * 1024) } }] };
    expect(claudeNotesWhy(long)).toBe(NOTES_TOO_LONG_FOR_CLAUDE);
    expect(NOTES_TOO_LONG_FOR_CLAUDE).toContain('Send fewer notes at once');
    // Pi takes the same notes as before.
    expect(claudeNotesWhy(batchMessage([note()], 'b'))).toBeUndefined();
  });
});

describe('exported review notes', () => {
  it('writes a readable Markdown summary without changing the notes', async () => {
    const { notesMarkdown } = await import('../src/review');
    const notes = [
      { id: 'a', source: 'sidelit' as const, projectRoot: '/p', intent: 'review' as const, document: { path: '/p/docs/a.md', format: 'markdown' as const, unsaved: true }, selection: { type: 'text' as const, text: 'First line\nSecond line' }, instruction: 'Is this right?' },
      { id: 'b', source: 'sidelit' as const, projectRoot: '/p', document: { path: '/p/b.html', format: 'html' as const }, selection: { type: 'element' as const, text: '', selector: 'nav.top' }, instruction: '' },
    ];
    const before = JSON.stringify(notes);
    const text = notesMarkdown(notes, new Date('2026-11-10T12:00:00Z'));
    expect(text).toContain('Exported from Sidelit on 2026-11-10 · 2 notes');
    expect(text).toContain('## 1. Review · a.md');
    expect(text).toContain('> First line\n> Second line');
    expect(text).toContain('(from an unsaved draft)');
    expect(text).toContain('## 2. Change · b.html');
    expect(text).toContain('Element `nav.top`');
    expect(text).toContain('_No additional instruction_');
    expect(JSON.stringify(notes)).toBe(before);
  });
});
