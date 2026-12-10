import { describe, expect, it, vi } from 'vitest';
import { batchMessage, emptyReview, FORGOTTEN, ReviewNotes, STILL_RECORDED, type ReviewRecord } from '../src/review';
import { Refused } from '../src/messages';
import { claudeNotesLine } from '../src/request-view';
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
  // Rust says whether anything was sent as a value; the words are the person's and decide nothing.
  const NOTHING_SENT = new Refused("Claude Code's Sidelit hook refused the request, so nothing was sent.", true);
  const LEFT_ALONE = new Refused('That Claude Code session’s Sidelit files are not private files of yours, so they are left alone and nothing was sent.', true);
  const UNSURE = new Refused('Sidelit could not confirm that Claude Code’s hook took the request. It may have, so it is not sent again: check the receipt, or look in Claude Code.', false);
  function claude(saved = emptyReview()) {
    const world = setup(saved);
    const io = Object.assign(world.io, {
      claudeSendNotes: vi.fn(async (_target: string, message: { id: string }, _first?: boolean): Promise<DeliveryAck> => ({ id: message.id, status: 'taken', delivery: 'hook' })),
      claudeNotesStatus: vi.fn(async (_target: string, id: string): Promise<DeliveryAck> => ({ id, status: 'started', delivery: 'hook', revision: 'started.0.0', final: false })),
      // As Rust: only it takes a saved record back, keeping the notes.
      claudeNotesUnsent: vi.fn(async (id: string) => { const { attempt, ...rest } = world.disk(); if (attempt?.message.id === id) await world.io.storeReview(rest); }),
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
    expect(world.io.claudeNotesStatus).toHaveBeenCalledWith('claude-1', 'batch');
    expect(world.io.feedbackStatus).not.toHaveBeenCalled();
    expect(world.disk().attempt?.ack?.status).toBe('started');
    // Settled but not final: still followed, and a moved revision is kept.
    world.io.claudeNotesStatus.mockImplementation(async (_t, id) => ({ id, status: 'settled', delivery: 'hook', revision: 'ended.1.0', final: false }));
    await world.store.checkStatus();
    expect(world.store.following()).toBe(true);
    world.io.claudeNotesStatus.mockImplementation(async (_t, id) => ({ id, status: 'settled', delivery: 'hook', revision: 'ended.2.0', final: true }));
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

  it('goes by Rust’s value, not its words: a refusal worded another way still leaves the notes unsent, and the same words without the value do not', async () => {
    const world = claude(); const message = await ready(world);
    world.io.claudeSendNotes.mockRejectedValueOnce(LEFT_ALONE);
    await expect(world.store.send('claude-1', message, () => true, 'claude')).rejects.toThrow('left alone');
    expect(world.store.snapshot().record.attempt).toBeUndefined();
    // A bare sentence, as from a failure Rust did not word: it proves nothing, so the batch stays an attempt.
    world.io.claudeSendNotes.mockRejectedValueOnce('The request failed, so nothing was sent.');
    await expect(world.store.send('claude-1', message, () => true, 'claude')).rejects.toThrow();
    expect(world.store.locked('note-1')).toBe(true);
  });

  it('takes back a batch it saved and then never handed to Rust: the save failed, or a document changed before the send', async () => {
    // The save failed: nothing is on disk, nothing was asked, and the notes are unsent.
    const failed = claude(); const first = await ready(failed);
    failed.io.storeReview.mockRejectedValueOnce(Error('No space left on device (os error 28)'));
    await expect(failed.store.send('claude-1', first, () => true, 'claude')).rejects.toThrow('No space left');
    expect(failed.io.claudeSendNotes).not.toHaveBeenCalled();
    expect(failed.store.snapshot().record.attempt).toBeUndefined();
    expect(failed.store.locked('note-1')).toBe(false);
    await failed.store.send('claude-1', first, () => true, 'claude');
    expect(failed.io.claudeSendNotes).toHaveBeenCalledTimes(1);

    // A document changed while the record was saved: Rust takes the saved record back, and a restart finds none.
    const changed = claude(); const second = await ready(changed);
    let asked = 0;
    await expect(changed.store.send('claude-1', second, () => ++asked === 1, 'claude')).rejects.toThrow('The document changed');
    expect(changed.io.claudeSendNotes).not.toHaveBeenCalled();
    expect(changed.io.claudeNotesUnsent).toHaveBeenCalledWith('batch');
    expect(changed.store.locked('note-1')).toBe(false);
    expect(changed.disk().attempt).toBeUndefined();
    expect(changed.disk().notes).toHaveLength(2);
    const restarted = new ReviewNotes(changed.io); await restarted.load();
    expect(restarted.snapshot().record.attempt).toBeUndefined();

    // Rust cannot show it was never sent: the record stays, and Notes says nothing was sent but it is still marked.
    const kept = claude(); const third = await ready(kept);
    kept.io.claudeNotesUnsent.mockRejectedValueOnce('Sidelit cannot show that these notes were never sent, so their delivery record stays.');
    asked = 0;
    await expect(kept.store.send('claude-1', third, () => ++asked === 1, 'claude')).rejects.toThrow(STILL_RECORDED);
    expect(kept.store.locked('note-1')).toBe(true);
    expect(kept.disk().attempt).toBeDefined();

    // A save that failed after the record reached the file: Rust cannot take it back, the file still holds it, so it stays.
    const half = claude(); const fifth = await ready(half);
    half.io.storeReview.mockImplementationOnce(async (record: ReviewRecord) => { await half.io.storeReview(record); throw Error('Input/output error (os error 5)'); });
    half.io.claudeNotesUnsent.mockRejectedValueOnce('Sidelit cannot show that these notes were never sent, so their delivery record stays.');
    await expect(half.store.send('claude-1', fifth, () => true, 'claude')).rejects.toThrow(STILL_RECORDED);
    expect(half.io.claudeSendNotes).not.toHaveBeenCalled();
    expect(half.store.locked('note-1')).toBe(true);
    expect(half.disk().attempt).toBeDefined();

    // Pi's batch is as before: it stays a frozen attempt that Retry sends.
    const pi = claude(); const fourth = await ready(pi);
    asked = 0;
    await expect(pi.store.send('pi-1', fourth, () => ++asked === 1)).rejects.toThrow('The document changed');
    expect(pi.store.locked('note-1')).toBe(true);
    expect(pi.io.claudeNotesUnsent).not.toHaveBeenCalled();
  });

  it('never sends again on its own, nor on Retry, a batch that may have reached the hook', async () => {
    const world = claude(); const message = await ready(world);
    world.io.claudeSendNotes.mockRejectedValueOnce(UNSURE);
    await expect(world.store.send('claude-1', message, () => true, 'claude')).rejects.toThrow('It may have');
    // Rust's own sentence, never the general one that says to try again.
    expect(world.store.snapshot().error).toBe(UNSURE.message);
    expect(world.store.snapshot().error).not.toMatch(/try again/i);
    expect(world.disk().attempt).toEqual({ target: 'claude-1', route: 'claude', message });
    // Never turned into new unsent notes, and the person's Retry does not send it either.
    expect(world.store.locked('note-1')).toBe(true);
    await expect(world.store.send('claude-1', message, () => true, 'claude')).rejects.toThrow('not sent again');
    const restarted = new ReviewNotes(world.io); await restarted.load();
    await expect(restarted.send('claude-1', message, () => true)).rejects.toThrow('not sent again');
    expect(world.io.claudeSendNotes).toHaveBeenCalledTimes(1);
    // Only its receipt is asked: here the hook did take it.
    world.io.claudeNotesStatus.mockImplementationOnce(async (_t, id) => ({ id, status: 'taken', delivery: 'hook', revision: 'taken.0.0', final: false }));
    await restarted.checkStatus();
    expect(world.disk().attempt?.ack?.status).toBe('taken');
  });

  it('stops following a batch the hook took once it can no longer be followed, and keeps what was shown', async () => {
    const world = claude(); const message = await ready(world);
    await world.store.send('claude-1', message, () => true, 'claude');
    world.io.claudeNotesStatus.mockRejectedValueOnce('That Claude Code session has ended, so this request can no longer be followed.');
    await world.store.checkStatus();
    expect(world.store.lost()).toContain('session has ended');
    expect(world.store.following()).toBe(false);
    expect(world.store.snapshot().error).toBe('');
    expect(world.disk().attempt?.ack?.status).toBe('taken');
  });

  it('checks an uncertain batch: unsent again only on Rust’s proof, and never said not to have reached the session otherwise', async () => {
    const world = claude(); const message = await ready(world);
    world.io.claudeSendNotes.mockRejectedValueOnce(UNSURE);
    await expect(world.store.send('claude-1', message, () => true, 'claude')).rejects.toThrow();
    // Not proven: Rust's sentence is shown, and the batch stays an attempt.
    world.io.claudeNotesStatus.mockRejectedValueOnce(new Refused('Sidelit cannot tell whether Claude Code’s hook took this request. It is not sent again: look in Claude Code.', false));
    await expect(world.store.checkStatus()).rejects.toThrow('cannot tell');
    expect(world.store.snapshot().error).not.toMatch(/try again|did not reach/i);
    expect(world.store.locked('note-1')).toBe(true);
    // Proven by the hook it went to: Rust took the record back (as the stand-in does here), and the notes can go again.
    world.io.claudeNotesStatus.mockImplementationOnce(async (_t, id) => { await world.io.claudeNotesUnsent(id); throw new Refused('Claude Code’s Sidelit hook did not take this request, so nothing was sent.', true); });
    await expect(world.store.checkStatus()).rejects.toThrow('The notes can be sent again');
    expect(world.store.locked('note-1')).toBe(false);
    expect(world.disk().attempt).toBeUndefined();
    await world.store.send('claude-1', batchMessage(world.store.snapshot().record.notes, 'batch-2'), () => true, 'claude');
    expect(world.io.claudeSendNotes).toHaveBeenCalledTimes(2);
    // A batch the hook took is never taken back, whatever a later answer says.
    world.io.claudeNotesStatus.mockRejectedValueOnce(new Refused('Claude Code’s Sidelit hook did not take this request, so nothing was sent.', true));
    await world.store.checkStatus();
    expect(world.store.locked('note-1')).toBe(true);
    expect(world.disk().attempt?.ack?.status).toBe('taken');
  });

  it('says, after a restart, that Sidelit no longer has its record of the batch, never that the batch did not go', async () => {
    const NO_RECORD = new Refused('No request with that ID went to that Claude Code session from here.', false, true);
    // The hook took it before the restart.
    const taken = claude(); const message = await ready(taken);
    await taken.store.send('claude-1', message, () => true, 'claude');
    const after = new ReviewNotes(taken.io); await after.load();
    taken.io.claudeNotesStatus.mockRejectedValueOnce(NO_RECORD);
    await after.checkStatus();
    expect(after.snapshot().error).toBe('');
    expect(after.lost()).toBe(FORGOTTEN);
    expect(after.following()).toBe(false);
    const line = claudeNotesLine(after.snapshot().record.attempt?.ack, after.lost());
    expect(line).toBe('Claude Code’s hook took the batch. Sidelit can no longer follow it: Sidelit no longer has its record of sending it, which it keeps only while it runs. Anything it said is in its terminal.');
    // It was uncertain before the restart: it cannot be checked, and stays an attempt.
    const unsure = claude(); const second = await ready(unsure);
    unsure.io.claudeSendNotes.mockRejectedValueOnce(UNSURE);
    await expect(unsure.store.send('claude-1', second, () => true, 'claude')).rejects.toThrow();
    const later = new ReviewNotes(unsure.io); await later.load();
    unsure.io.claudeNotesStatus.mockRejectedValueOnce(NO_RECORD);
    await later.checkStatus();
    expect(later.snapshot().error).toBe('');
    expect(later.locked('note-1')).toBe(true);
    const unchecked = claudeNotesLine(undefined, later.lost());
    expect(unchecked).toBe('May have reached Claude Code. Sidelit can no longer check it: Sidelit no longer has its record of sending it, which it keeps only while it runs. The batch is not sent again; look in Claude Code’s terminal.');
    for (const said of [line, unchecked]) expect(said).not.toMatch(/No request with that ID|did not reach|did not go/);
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
