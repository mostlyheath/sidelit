import { CLIPBOARD_ONLY, isClipboard } from "./clipboard-page";
import type { DeliveryAck } from './api';
import { feedbackSelection, INTENT_LABEL, type FeedbackMessage } from './inspection';
import { Problem, Refused, errorPair, rawText } from './messages';
import { hasClaudeMarkers, refusedForProtocol } from './agent-targets';
import { promptFor } from './prompt';

export const MAX_REVIEW_NOTES = 20;
export const MAX_BATCH_BYTES = 30 * 1024;
export const intentInstruction = (intent: FeedbackMessage['intent']) => intent === 'explain'
  ? 'Explain the selected material. Answer without editing files.'
  : intent === 'review' ? 'Review the selected material. Report findings and suggestions without editing files.'
  : 'Make the requested edit. Re-read the current source before changing it and keep the change scoped to this request.';
// Said where the notes would show, when the saved notes are a newer Sidelit's. Rust refuses the same writes.
export const NOTES_LEFT_ALONE = 'Notes saved by a newer Sidelit were left alone: this version cannot read them, and saves no notes beside them.';
export const NOT_STARTED = 'Pi did not start this request. Check its model and login in Pi, then retry. The message stays the same.';
export interface FeedbackBatch { id: string; source: 'sidelit'; projectRoot?: string; notes: FeedbackMessage[] }
export interface ReviewRecord {
  /** Rust writes 2 while the delivery record holds what an older Sidelit refuses (a batch to Claude Code, or a turn
   * that ended), 1 otherwise; it reads both. */
  version: number;
  notes: FeedbackMessage[];
  /** `route: 'claude'` for a batch sent to a Claude Code session through its hook; none for Pi. */
  attempt?: { target: string; route?: 'claude'; message: FeedbackBatch; ack?: DeliveryAck };
}
/** Claude Code's bound for what its hook hands over, refused and never cut (claude_link.rs, `MAX_PROMPT`). */
export const CLAUDE_MAX_PROMPT = 48 * 1024;
// Said before anything is sent, in the window's words; Rust and the hook refuse the same with their own.
export const NOTES_TOO_LONG_FOR_CLAUDE = 'These notes together are longer than Sidelit sends to Claude Code (48 KiB). Send fewer notes at once, or send them to Pi';
export const NOTES_MARKED_FOR_CLAUDE = 'A note holds text Claude Code reads as its own markers, so these notes are not sent to Claude Code. Leave that note out, or send the notes to Pi';
/** Why a batch cannot go to Claude Code, decided from the prompt Pi would receive for it, as the hook and Rust read it:
 * control characters left out before it is measured. */
export function claudeNotesWhy(message: FeedbackBatch): string | undefined {
  const prompt = promptFor(message);
  if (hasClaudeMarkers(prompt)) return NOTES_MARKED_FOR_CLAUDE;
  // eslint-disable-next-line no-control-regex
  if (new TextEncoder().encode(prompt.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')).length > CLAUDE_MAX_PROMPT) return NOTES_TOO_LONG_FOR_CLAUDE;
  return undefined;
}
export const MAY_HAVE_REACHED_CLAUDE = 'These notes may have reached Claude Code’s hook, so they are not sent again. Check the receipt, or look in Claude Code.';
/** Whether Rust says, as a value of its own, that nothing went to the Claude Code session (claude.rs, `Refusal`).
 * Never decided by a sentence's words; anything else may have reached it. */
const nothingSent = (error: unknown) => error instanceof Refused && error.nothingSent;
const NO_CLAUDE = () => Promise.reject(new Refused('This Sidelit cannot reach Claude Code.', true));
// The batch this send made was never handed to Rust, yet its saved delivery record could not be taken back.
export const STILL_RECORDED = 'Nothing was sent, but Sidelit could not take back the delivery record it had saved, so these notes stay marked as attempted.';
// Why a batch to Claude Code can be neither followed nor checked: Rust keeps what it sent in memory only, so not
// across a restart, and only its last 100 sends.
export const FORGOTTEN = 'Sidelit no longer has its record of sending it, which it keeps only while it runs.';
/** Who a batch went to, by name. */
export const notesAgent = (route: 'claude' | undefined) => route === 'claude' ? 'Claude Code' : 'Pi';
export const emptyReview = (): ReviewRecord => ({ version: 1, notes: [] });
export function reviewScope(note: FeedbackMessage) {
  return note.projectRoot ? 'project:' + note.projectRoot : note.document.url ? 'page:' + new URL(note.document.url).origin : '';
}
export function batchMessage(notes: FeedbackMessage[], id: string): FeedbackBatch {
  if (!notes.length || notes.length > MAX_REVIEW_NOTES) throw new Problem('Select 1–20 notes.');
  if (new Set([id, ...notes.map(note => note.id)]).size !== notes.length + 1) throw new Problem('Notes need unique IDs.');
  const scope = reviewScope(notes[0]);
  if (!scope || notes.some(note => reviewScope(note) !== scope)) throw new Problem('Select notes from one project or live-page origin. Send other projects separately.');
  const message: FeedbackBatch = { id, source: 'sidelit', projectRoot: notes[0].projectRoot, notes: notes.map(note => {
    if ((note.intent ?? 'edit') === 'edit' && !note.instruction.trim()) throw new Problem('Each Change note needs a change instruction.');
    if (new TextEncoder().encode(note.instruction).length > 7400) throw new Problem('A note instruction is too long. Shorten it before sending.');
    return { ...note, selection: feedbackSelection(note.selection), instruction: `${intentInstruction(note.intent)}\n\n${note.instruction.trim()}`.trim() };
  }) };
  if (new TextEncoder().encode(JSON.stringify(message)).length > MAX_BATCH_BYTES) throw new Problem('This batch exceeds 30 KiB. Select fewer notes or shorten their instructions.');
  return message;
}
interface ReviewTransport {
  /** `newer` is the format of notes from a newer Sidelit, which were not read. */
  loadReview(): Promise<ReviewRecord & { newer?: number }>;
  storeReview(record: ReviewRecord): Promise<void>;
  sendReview(target: string, message: FeedbackBatch, first?: boolean): Promise<DeliveryAck>;
  feedbackStatus(target: string, id: string): Promise<DeliveryAck>;
  // A Claude Code session on this Mac, through its Sidelit hook (claude.rs). Nothing is typed.
  claudeSendNotes?(target: string, message: FeedbackBatch, first?: boolean): Promise<DeliveryAck>;
  claudeNotesStatus?(target: string, id: string): Promise<DeliveryAck>;
  claudeNotesUnsent?(id: string): Promise<void>;
}

export class ReviewNotes {
  private state: { record: ReviewRecord; ready: boolean; busy: boolean; error: string; errorDetails?: string; newer?: number } = { record: emptyReview(), ready: false, busy: false, error: '' };
  private listeners = new Set<() => void>();
  private restoredIds = new Set<string>();
  restored(id: string) { return this.restoredIds.has(id); }
  constructor(private io: ReviewTransport) {}
  snapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private update(change: Partial<typeof this.state>) { this.state = { ...this.state, ...change }; this.listeners.forEach(fn => fn()); }
  async load() {
    if (this.state.ready || this.state.busy) return;
    this.update({ busy: true, error: '', errorDetails: undefined });
    try {
      const { newer, ...record } = await this.io.loadReview();
      // In-memory revisions cannot prove identity across app restarts.
      this.restoredIds = new Set(record.notes.map(note => note.id));
      this.update({ record, ready: true, newer });
    }
    catch (error) { this.update(errorPair(error, 'load the notes')); }
    finally { this.update({ busy: false }); }
  }
  private async commit(record: ReviewRecord) {
    await this.io.storeReview(record);
    this.update({ record });
  }
  private async run(action: () => Promise<void>) {
    if (!this.state.ready || this.state.busy) throw new Problem('Wait for review notes to finish loading or saving.');
    if (this.state.newer) throw new Problem(NOTES_LEFT_ALONE);
    this.update({ busy: true, error: '', errorDetails: undefined });
    try { await action(); }
    catch (error) { this.update(errorPair(error, 'finish that step')); throw error; }
    finally { this.update({ busy: false }); }
  }
  locked(id: string) { return !!this.state.record.attempt?.message.notes.some(note => note.id === id); }
  save(note: FeedbackMessage) {
    return this.run(async () => {
      if (isClipboard(note.document.path)) throw new Problem(CLIPBOARD_ONLY);
      if (this.locked(note.id)) throw new Problem('A delivery attempt cannot be edited.');
      const { record } = this.state, exists = record.notes.some(item => item.id === note.id);
      if (!exists && record.notes.length >= MAX_REVIEW_NOTES) throw new Problem('The review list is full (20 notes). Remove notes before adding more.');
      if (new TextEncoder().encode(note.instruction).length > 7400) throw new Problem('The instruction is too long. Shorten it before saving.');
      await this.commit({ ...record, notes: exists ? record.notes.map(item => item.id === note.id ? structuredClone(note) : item) : [...record.notes, structuredClone(note)] });
    });
  }
  remove(id: string) {
    return this.run(async () => {
      if (this.locked(id)) throw new Problem('Remove the delivery record to remove its notes.');
      await this.commit({ ...this.state.record, notes: this.state.record.notes.filter(note => note.id !== id) });
    });
  }
  /** `route: 'claude'` sends the batch to a Claude Code session through its hook; the route of an attempt already saved
   * is the attempt's own. */
  send(target: string, message: FeedbackBatch, approve: () => boolean, route?: 'claude') {
    return this.run(async () => {
      if (!approve()) throw new Problem('The document changed. Review the captured version before sending.');
      const created = !this.state.record.attempt;
      if (!this.state.record.attempt) {
        const current = this.state.record.notes.filter(note => message.notes.some(sent => sent.id === note.id));
        if (JSON.stringify(batchMessage(current, message.id)) !== JSON.stringify(message)) throw new Problem('The notes changed. Review the payload again.');
        if (!target) throw new Problem('Choose a session.');
        // Refused before anything is saved or sent; the hook and Rust refuse the same.
        const why = route === 'claude' ? claudeNotesWhy(message) : undefined;
        if (why) throw new Problem(why + '.');
        this.update({ record: { ...this.state.record, attempt: { target, ...(route ? { route } : {}), message: structuredClone(message) } } });
      }
      const attempt = this.state.record.attempt!;
      if (attempt.ack) return;
      // A batch that may have reached Claude Code's hook is never sent again: Rust and the hook refuse it too.
      if (!created && attempt.route === 'claude') throw new Problem(MAY_HAVE_REACHED_CLAUDE);
      const claude = attempt.route === 'claude';
      // Keep failed writes frozen too; retries must persist the same attempt before sending.
      try {
        await this.commit(this.state.record);
        if (!approve()) throw new Problem('The document changed. Review the captured version before retrying.');
      }
      catch (error) {
        // Pi's batch stays frozen and can be retried. One for Claude Code could never be sent again, and this one was
        // never handed to Rust, so it is no attempt: Rust takes its saved record back, if it can show that.
        if (created && claude) await this.neverAsked(attempt.message.id);
        throw error;
      }
      let ack;
      try {
        ack = claude
          ? await (this.io.claudeSendNotes ?? NO_CLAUDE)(attempt.target, attempt.message, created)
          : await this.io.sendReview(attempt.target, attempt.message, created);
      }
      catch (error) {
        // Nothing reached a session whose extension this app cannot use, or Claude Code's hook, so a batch first sent
        // now is not an attempt. Rust took the saved attempt back before refusing (for Claude Code it says nothing
        // was sent only once the record is gone); the window does the same.
        if (created && (claude ? nothingSent(error) : refusedForProtocol(error))) {
          this.dropAttempt();
          throw new Problem(rawText(error));
        }
        // Otherwise it may have reached the session: the batch stays an attempt. For Claude Code it is only checked
        // from now on, never sent again, so Rust's own sentence is shown, never one that says to try again.
        throw claude ? new Problem(rawText(error)) : error;
      }
      if (ack.id !== attempt.message.id) throw new Problem(`${notesAgent(attempt.route)} acknowledged a different batch.`);
      await this.commit({ ...this.state.record, attempt: { ...attempt, ack } });
    });
  }
  private dropAttempt() {
    const { attempt: _attempt, ...record } = this.state.record;
    this.update({ record });
  }
  /** A batch for Claude Code that this send made and never handed to Rust. Only Rust takes a saved record back. When
   * it cannot, what the file holds decides: a save that failed may still have written the record, and then the notes
   * stay attempted and Notes says so; with no record there, there is nothing to take back. */
  private async neverAsked(id: string) {
    try {
      if (!this.io.claudeNotesUnsent) throw new Problem(STILL_RECORDED);
      await this.io.claudeNotesUnsent(id);
    }
    catch {
      let held = true;
      try { held = (await this.io.loadReview()).attempt?.message.id === id; } catch { /* not known: it stays */ }
      if (held) throw new Problem(STILL_RECORDED);
    }
    this.dropAttempt();
  }
  /** Why a Claude Code batch taken by its hook can no longer be followed (its session ended, or Sidelit no longer
   * keeps its record of it, as after a restart). Memory only: the receipt shown stays as it was. */
  lost(): string | undefined { return this.lostWhy?.id === this.state.record.attempt?.message.id ? this.lostWhy?.why : undefined; }
  private lostWhy?: { id: string; why: string };
  /** Whether the receipt still moves: Pi's until its turn ended, Claude Code's until Rust says it is final. */
  following(): boolean {
    const { attempt } = this.state.record;
    if (!attempt?.ack || this.lost()) return false;
    if (attempt.ack.status !== 'settled') return true;
    return attempt.route === 'claude' && attempt.ack.final === false;
  }
  checkStatus() {
    return this.run(async () => {
      const { attempt } = this.state.record;
      if (!attempt) return;
      const claude = attempt.route === 'claude';
      let ack;
      try {
        ack = claude
          ? await (this.io.claudeNotesStatus ?? (() => Promise.reject(new Problem('This Sidelit cannot reach Claude Code.'))))(attempt.target, attempt.message.id)
          : await this.io.feedbackStatus(attempt.target, attempt.message.id);
      }
      catch (error) {
        if (!claude) throw error;
        const refused = error instanceof Refused ? error : undefined;
        // Proven: the hook the batch went to took nothing. Rust says so only once it has removed the saved record;
        // the notes are unsent again.
        if (refused?.nothingSent && !attempt.ack) {
          this.dropAttempt();
          throw new Problem(`${refused.message} The notes can be sent again.`);
        }
        // Rust no longer keeps its record of the batch (it keeps none across a restart): it can be neither followed
        // nor checked.
        // Taken by the hook for certain, or not known: said once, and never as not having reached the session.
        if (refused?.forgotten || attempt.ack) {
          this.lostWhy = { id: attempt.message.id, why: refused?.forgotten ? FORGOTTEN : rawText(error) };
          this.update({});
          return;
        }
        // Rust's own sentence, never one that says to try again.
        throw new Problem(rawText(error));
      }
      if (ack.id !== attempt.message.id) throw new Problem(`${notesAgent(attempt.route)} acknowledged a different batch.`);
      if (ack.status === 'failed') {
        // Keep the frozen target and payload; dropping the receipt re-enables retry.
        const { ack: _ack, ...kept } = attempt;
        await this.commit({ ...this.state.record, attempt: kept });
        throw new Problem(NOT_STARTED);
      }
      const before = attempt.ack;
      if (before?.status === ack.status && before?.delivery === ack.delivery && before?.revision === ack.revision && before?.final === ack.final) return;
      await this.commit({ ...this.state.record, attempt: { ...attempt, ack } });
    });
  }
  clearAttempt() {
    return this.run(async () => {
      const { record } = this.state;
      const sent = new Set(record.attempt?.message.notes.map(note => note.id));
      const { attempt: _attempt, ...rest } = record;
      await this.commit({ ...rest, notes: record.notes.filter(note => !sent.has(note.id)) });
    });
  }
  async clear() {
    if (this.state.busy) throw new Problem('Wait for review notes to finish saving.');
    if (this.state.newer) throw new Problem(NOTES_LEFT_ALONE);
    this.update({ busy: true, error: '', errorDetails: undefined });
    try { await this.commit(emptyReview()); this.update({ ready: true }); }
    catch (error) { this.update(errorPair(error, 'save the notes')); throw error; }
    finally { this.update({ busy: false }); }
  }
}

const quoted = (text: string) => text.trim().split(/\r?\n/).map(line => `> ${line}`.trimEnd()).join('\n');
// A readable copy of saved notes, to keep or share; it is not a delivery and changes nothing.
export function notesMarkdown(notes: FeedbackMessage[], exportedAt = new Date()) {
  const sections = notes.map((note, i) => {
    const where = note.document.path ?? note.document.url ?? 'Document';
    const selection = note.selection.type === 'element'
      ? `Element \`${(note.selection.selector ?? note.selection.tag ?? 'element').replaceAll('`', "'")}\``
      : note.selection.type === 'document' ? 'Whole document' : 'Selected text';
    const lines = [`## ${i + 1}. ${INTENT_LABEL[note.intent ?? 'edit']} · ${where.split('/').pop()}`, '', `- Document: \`${where.replaceAll('`', "'")}\``, `- ${selection}${note.document.unsaved ? ' (from an unsaved draft)' : ''}`];
    if (note.selection.text.trim()) lines.push('', quoted(note.selection.text));
    lines.push('', note.instruction.trim() || '_No additional instruction_');
    return lines.join('\n');
  });
  return [`# Notes`, '', `Exported from Sidelit on ${exportedAt.toISOString().slice(0, 10)} · ${notes.length} ${notes.length === 1 ? 'note' : 'notes'}`, '', ...sections.flatMap(section => [section, ''])].join('\n');
}
