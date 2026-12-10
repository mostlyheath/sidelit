import { describe, expect, it, vi } from 'vitest';

// A spy for every command: the guards in api.ts must refuse a wrong identity before any of them is invoked.
const invoked = vi.hoisted(() => [] as { cmd: string; args: unknown }[]);
const replies = vi.hoisted(() => ({ status: undefined as unknown }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async (cmd: string, args: unknown) => { invoked.push({ cmd, args }); if (cmd === 'remote_claude_status' && replies.status) throw replies.status; return null; }) }));

import { api, type AgentTarget, type DeliveryAck } from '../src/api';
import type { FeedbackMessage } from '../src/inspection';
import { Requests, requestKind } from '../src/requests';
import { Unfollowed } from '../src/messages';
import { claudeThere, noPiOn } from '../src/remote-id';

const ID = 'remote://arthur/home/me/notes.md';
const target: AgentTarget = { id: 'claude-1', label: 'Claude Code', projectRoot: 'remote://arthur/home/me', connected: true, busy: false, route: 'claude', agent: 'claude', why: null, answers: true, machine: 'arthur' };
const here: AgentTarget = { ...target, id: 'claude-2', projectRoot: '/repo', machine: undefined };
const message = (path: string, id = 'one', more: object = {}): FeedbackMessage => ({ id, source: 'sidelit', intent: 'explain', document: { path, format: 'markdown', revision: 1, diskHash: 'h', unsaved: false, capturedAt: 't' },
  selection: { type: 'text', text: 'x' }, instruction: 'Why?', ...more }) as FeedbackMessage;
const ack = (id: string, status: DeliveryAck['status'], revision?: string, final?: boolean): DeliveryAck => ({ id, status, delivery: 'hook', ...(revision ? { revision } : {}), ...(final === undefined ? {} : { final }) });
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe('the commands for Claude Code on another machine', () => {
  it('take only a document there, and the local ones only a document here', async () => {
    invoked.length = 0;
    for (const call of [api.remoteClaudeTargets('/home/me/notes.md'), api.remoteClaudeSend('arthur', 'claude-1', message('/home/me/notes.md')),
      api.remoteClaudeSend('arthur', 'claude-1', message(ID, 'one', { projectRoot: '/home/me' })),
      api.remoteClaudeSend('arthur', 'claude-1', { ...message(ID), document: { ...message(ID).document, unsavedChanges: 'draft' } })]) await expect(call).rejects.toThrow(/Not a document on another machine/);
    for (const call of [api.claudeTargets(ID), api.claudeTargets(undefined, 'remote://arthur/home/me'), api.claudeSend('claude-1', message(ID)), api.claudeNoteTargets([ID]), api.sendFeedback('s', message(ID))]) await expect(call).rejects.toThrow(/another machine/);
    expect(invoked).toEqual([]);
  });

  it('send the prompt with the document named by its path there, and no selection geometry', async () => {
    invoked.length = 0;
    await api.remoteClaudeSend('arthur', 'claude-1', message(ID));
    const [call] = invoked;
    expect(call.cmd).toBe('remote_claude_send');
    const args = call.args as { machine: string; targetId: string; message: FeedbackMessage; prompt: string };
    expect(Object.keys(args).sort()).toEqual(['machine', 'message', 'prompt', 'targetId']);
    expect(args.message.document.path).toBe(ID);
    expect(args.prompt).toContain('/home/me/notes.md');
    expect(args.prompt).not.toContain('remote://');
  });

  it('turn a status the host could not give into a typed error', async () => {
    replies.status = { why: 'The host did not answer in time.', later: true };
    await expect(api.remoteClaudeStatus('arthur', 'claude-1', 'one')).rejects.toMatchObject({ later: true, message: 'The host did not answer in time.' });
    replies.status = { why: 'The session ended.', later: false };
    const error = await api.remoteClaudeStatus('arthur', 'claude-1', 'one').catch(raw => raw);
    expect(error).toBeInstanceOf(Unfollowed);
    expect(error.later).toBe(false);
    replies.status = 'plain text';
    await expect(api.remoteClaudeStatus('arthur', 'claude-1', 'one')).rejects.toBe('plain text');
    replies.status = undefined;
  });
});

describe('a request to Claude Code on another machine', () => {
  function world() {
    const io = {
      sendFeedback: vi.fn(async (_t: string, m: FeedbackMessage) => ack(m.id, 'received')),
      feedbackStatus: vi.fn(async (_t: string, id: string) => ack(id, 'settled')),
      requestChanges: vi.fn(async () => ({ files: [], incomplete: false })),
      remoteSend: vi.fn(async (_m: string, _t: string, m: FeedbackMessage) => ack(m.id, 'received')),
      remoteFeedbackStatus: vi.fn(async (_m: string, _t: string, id: string) => ack(id, 'settled')),
      remoteRequestChanges: vi.fn(async () => ({ files: [], incomplete: false })),
      claudeSend: vi.fn(async (_t: string, m: FeedbackMessage) => ack(m.id, 'taken')),
      claudeStatus: vi.fn(async (_t: string, id: string) => ack(id, 'started', 'started.0', false)),
      claudeAnswer: vi.fn(async () => ({ state: 'none' as const })),
      remoteClaudeSend: vi.fn(async (_m: string, _t: string, m: FeedbackMessage) => ack(m.id, 'taken')),
      remoteClaudeStatus: vi.fn(async (_m: string, _t: string, id: string): Promise<DeliveryAck> => ack(id, 'started', 'started.0', false)),
      remoteClaudeAnswer: vi.fn(async () => ({ state: 'answered' as const, text: 'It is a heading.', cut: false })),
    };
    return { io, store: new Requests(io) };
  }
  const others = (io: ReturnType<typeof world>['io'], except: string[]) => Object.entries(io).filter(([name]) => !except.includes(name)).map(([, fn]) => fn);

  it('goes through the remote commands only, and a local one never does', async () => {
    const { io, store } = world();
    await store.send(message(ID), target, message(ID));
    expect(io.remoteClaudeSend).toHaveBeenCalledWith('arthur', 'claude-1', expect.objectContaining({ id: 'one' }));
    await store.check('one');
    expect(io.remoteClaudeStatus).toHaveBeenCalledWith('arthur', 'claude-1', 'one');
    expect(store.snapshot()[0].ack?.status).toBe('started');
    for (const fn of others(io, ['remoteClaudeSend', 'remoteClaudeStatus', 'remoteClaudeAnswer'])) expect(fn).not.toHaveBeenCalled();

    await store.send(message('/repo/doc.md', 'two'), here, message('/repo/doc.md', 'two'));
    await store.check('two');
    expect(io.claudeSend).toHaveBeenCalledWith('claude-2', expect.objectContaining({ id: 'two' }));
    expect(io.claudeStatus).toHaveBeenCalledWith('claude-2', 'two');
    expect(io.remoteClaudeSend).toHaveBeenCalledTimes(1);
    expect(io.remoteClaudeStatus).toHaveBeenCalledTimes(1);
  });

  it('asks what changed on that machine, and its answer of the remote command', async () => {
    const { io, store } = world();
    await store.send(message(ID), target, message(ID));
    io.remoteClaudeStatus.mockResolvedValueOnce(ack('one', 'settled', 'ended.1', true));
    await store.check('one');
    await vi.waitFor(() => expect(store.snapshot()[0].answer?.state).toBe('answered'));
    expect(io.remoteClaudeAnswer).toHaveBeenCalledWith('arthur', 'claude-1', 'one');
    expect(io.remoteRequestChanges).toHaveBeenCalledWith('one');
    expect(io.requestChanges).not.toHaveBeenCalled();
    expect(io.claudeAnswer).not.toHaveBeenCalled();
  });

  it('a refusal before anything reached the session leaves it unsent, and one that may have reached it is uncertain', async () => {
    const { io, store } = world();
    io.remoteClaudeSend.mockRejectedValueOnce('Claude Code is working on a turn, so nothing was sent.');
    await expect(store.send(message(ID), target, message(ID))).rejects.toThrow(/nothing was sent/);
    expect(store.snapshot()).toEqual([]);
    io.remoteClaudeSend.mockRejectedValueOnce('The connection to the host on arthur ended before it answered.');
    await store.send(message(ID), target, message(ID));
    expect(requestKind(store.snapshot()[0])).toBe('uncertain');
    expect(io.remoteClaudeSend).toHaveBeenCalledTimes(2);
  });

  it('keeps what it shows when the host could not be asked just now, and asks again', async () => {
    const { io, store } = world();
    await store.send(message(ID), target, message(ID));
    io.remoteClaudeStatus.mockRejectedValueOnce(new Unfollowed('The host on arthur did not answer in time.', true));
    await store.check('one');
    const [request] = store.snapshot();
    expect(request.lost).toBeUndefined();
    expect(request.error).toBe('');
    expect(request.ack?.status).toBe('taken');
    store.poll();
    await flush();
    expect(io.remoteClaudeStatus).toHaveBeenCalledTimes(2);
    expect(store.snapshot()[0].ack?.status).toBe('started');
  });

  it('is no longer followed when the host says it cannot be, and a settled one then counts as final', async () => {
    const { io, store } = world();
    await store.send(message(ID), target, message(ID));
    io.remoteClaudeStatus.mockRejectedValueOnce(new Unfollowed('That session has ended.', false));
    await store.check('one');
    expect(store.snapshot()[0].lost).toBe('That session has ended.');

    await store.send(message(ID, 'two'), target, message(ID, 'two'));
    io.remoteClaudeStatus.mockResolvedValueOnce(ack('two', 'settled', 'ended.1', false));
    await store.check('two');
    io.remoteClaudeStatus.mockRejectedValueOnce(new Unfollowed('The host no longer has its record.', false));
    await store.check('two');
    const settled = store.snapshot().find(r => r.context.id === 'two')!;
    expect(settled.ack).toMatchObject({ status: 'settled', final: true });
    expect(settled.lost).toBeUndefined();
  });

  describe('once its turn ended and it is not final', () => {
    async function open(target_: AgentTarget, path: string) {
      const w = world();
      await w.store.send(message(path), target_, message(path));
      const status = target_.machine ? w.io.remoteClaudeStatus : w.io.claudeStatus;
      status.mockResolvedValue(ack('one', 'settled', 'ended.1', false));
      await w.store.check('one');
      status.mockClear();
      return { ...w, status };
    }
    const polls = async (store: Requests, count: number) => { for (let i = 0; i < count; i++) { store.poll(); await flush(); } };

    it('is asked of another machine only every 4th tick, and of this Mac every tick', async () => {
      const there = await open(target, ID);
      await polls(there.store, 8);
      expect(there.status).toHaveBeenCalledTimes(2);
      const local = await open(here, '/repo/doc.md');
      await polls(local.store, 8);
      expect(local.status).toHaveBeenCalledTimes(8);
    });

    it('is not asked slowly while its turn is still running', async () => {
      const { io, store } = world();
      await store.send(message(ID), target, message(ID));
      await polls(store, 4);
      expect(io.remoteClaudeStatus).toHaveBeenCalledTimes(4);
    });

    it('asks for the answer again only when the revision moves, and stops at final', async () => {
      const { io, store, status } = await open(target, ID);
      await vi.waitFor(() => expect(io.remoteClaudeAnswer).toHaveBeenCalledTimes(1));
      await polls(store, 8);
      expect(io.remoteClaudeAnswer).toHaveBeenCalledTimes(1);
      status.mockResolvedValue(ack('one', 'settled', 'ended.2', false));
      await polls(store, 4);
      await vi.waitFor(() => expect(io.remoteClaudeAnswer).toHaveBeenCalledTimes(2));
      status.mockResolvedValue(ack('one', 'settled', 'ended.2', true));
      await polls(store, 4);
      expect(store.snapshot()[0].ack?.final).toBe(true);
      status.mockClear();
      await polls(store, 8);
      expect(status).not.toHaveBeenCalled();
      expect(io.remoteClaudeAnswer).toHaveBeenCalledTimes(2);
    });
  });
});

describe('the empty picker for a document on another machine', () => {
  it('says Pi, a Rex pane, and then Claude Code on that machine, once setup there has asked for it', () => {
    expect(claudeThere('arthur')).toBe('Claude Code running on arthur in a folder that holds it can take it too, in any terminal, once you have run sidelit-host setup --claude-requests there.');
    expect(noPiOn('arthur')).toContain('No Pi session on arthur');
  });
});

describe('Notes', () => {
  it('offer no Claude Code session on another machine: only the local listing, which refuses a remote identity', async () => {
    const { readFileSync } = await import('node:fs');
    for (const file of ['src/ReviewPanel.tsx', 'src/review.ts']) expect(readFileSync(file, 'utf8'), file).not.toMatch(/remoteClaude/);
    expect(readFileSync('src/api.ts', 'utf8')).not.toMatch(/remote_claude_(note|send_notes)/);
    invoked.length = 0;
    await expect(api.claudeNoteTargets([ID])).rejects.toThrow(/another machine/);
    await expect(api.claudeSendNotes('claude-1', { id: 'b', notes: [message(ID)] } as never)).rejects.toThrow(/another machine/);
    expect(invoked).toEqual([]);
  });
});
