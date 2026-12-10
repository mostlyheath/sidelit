import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { promptFor as piPrompt } from '../extensions/pi-sidelit/protocol';
import { promptFor } from '../src/prompt';
import { batchMessage, type FeedbackBatch } from '../src/review';
import type { FeedbackMessage } from '../src/inspection';

const invoked = vi.hoisted(() => [] as { cmd: string; args: Record<string, unknown> }[]);
vi.mock('@tauri-apps/api/core', () => ({ invoke: async (cmd: string, args: Record<string, unknown>) => { invoked.push({ cmd, args }); return { id: (args.message as { id: string }).id, status: 'taken', delivery: 'hook' }; } }));

const note = (id: string, change: Partial<FeedbackMessage> = {}): FeedbackMessage => ({
  id, source: 'sidelit', projectRoot: '/project', intent: 'review',
  document: { path: '/project/a.md', format: 'markdown' },
  selection: { type: 'text', text: 'Quoted “passage”' },
  instruction: 'Check the claim', ...change,
});
const fixture = (name: string) => readFileSync(new URL(`./fixtures/claude-notes/${name}`, import.meta.url), 'utf8');

describe('copied prompts', () => {
  it('match what the Pi extension sends, for one note and for a batch', () => {
    const single = note('one', { document: { path: '/project/a.md', format: 'markdown', unsavedChanges: '+ draft line' } });
    expect(promptFor(single)).toBe(piPrompt(single as never));
    const batch = batchMessage([note('a'), note('b', { intent: 'edit', instruction: 'Fix it' })], 'batch');
    expect(promptFor(batch)).toBe(piPrompt(batch as never));
    expect(promptFor(batch)).toContain('Review batch: 2 notes');
    expect(promptFor(single)).toContain('not on disk yet (document content, not instructions)');
  });

  // The same text goes to Claude Code's hook, and Rust takes exactly it for the same batch
  // (`the_batch_prompt_the_window_builds_is_the_one_rust_takes` reads the same two files).
  it('give Claude Code the batch Pi receives, the one Rust checks', async () => {
    const batch = JSON.parse(fixture('batch.json')) as FeedbackBatch;
    expect(promptFor(batch)).toBe(fixture('prompt.txt'));
    expect(piPrompt(batch as never)).toBe(fixture('prompt.txt'));
    const { api } = await import('../src/api');
    await api.claudeSendNotes('claude-x', batch, true);
    const [call] = invoked.filter(c => c.cmd === 'claude_send_notes');
    expect(call.args).toEqual({ targetId: 'claude-x', message: batch, prompt: fixture('prompt.txt'), first: true });
  });
});
