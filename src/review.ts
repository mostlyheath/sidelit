import type { DeliveryAck } from './api';
import { feedbackSelection, INTENT_LABEL, type FeedbackMessage } from './inspection';
import { Problem, errorPair } from './messages';
import { refusedForProtocol } from './agent-targets';

export const MAX_REVIEW_NOTES = 20;
export const MAX_BATCH_BYTES = 30 * 1024;
export const intentInstruction = (intent: FeedbackMessage['intent']) => intent === 'explain'
  ? 'Explain the selected material. Answer in Pi without editing files.'
  : intent === 'review' ? 'Review the selected material. Report findings and suggestions in Pi without editing files.'
  : 'Make the requested edit. Re-read the current source before changing it and keep the change scoped to this request.';
// Said where the notes would show, when the saved notes are a newer Sidelit's. Rust refuses the same writes.
export const NOTES_LEFT_ALONE = 'Notes saved by a newer Sidelit were left alone: this version cannot read them, and saves no notes beside them.';
export const NOT_STARTED = 'Pi did not start this request. Check its model and login in Pi, then retry. The message stays the same.';
export interface FeedbackBatch { id: string; source: 'sidelit'; projectRoot?: string; notes: FeedbackMessage[] }
export interface ReviewRecord {
  version: 1;
  notes: FeedbackMessage[];
  attempt?: { target: string; message: FeedbackBatch; ack?: DeliveryAck };
}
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
  send(target: string, message: FeedbackBatch, approve: () => boolean) {
    return this.run(async () => {
      if (!approve()) throw new Problem('The document changed. Review the captured version before sending.');
      const created = !this.state.record.attempt;
      if (!this.state.record.attempt) {
        const current = this.state.record.notes.filter(note => message.notes.some(sent => sent.id === note.id));
        if (JSON.stringify(batchMessage(current, message.id)) !== JSON.stringify(message)) throw new Problem('The notes changed. Review the payload again.');
        if (!target) throw new Problem('Choose a Pi session.');
        this.update({ record: { ...this.state.record, attempt: { target, message: structuredClone(message) } } });
      }
      const attempt = this.state.record.attempt!;
      if (attempt.ack) return;
      // Keep failed writes frozen too; retries must persist the same attempt before sending.
      await this.commit(this.state.record);
      if (!approve()) throw new Problem('The document changed. Review the captured version before retrying.');
      let ack;
      try { ack = await this.io.sendReview(attempt.target, attempt.message, created); }
      catch (error) {
        // Nothing reached a session whose extension this app cannot use, so a batch first sent now is not an attempt.
        // Rust took the saved attempt back before refusing; the window does the same.
        if (created && refusedForProtocol(error)) {
          const { attempt: _attempt, ...record } = this.state.record;
          this.update({ record });
        }
        throw error;
      }
      if (ack.id !== attempt.message.id) throw new Problem('Pi acknowledged a different batch.');
      await this.commit({ ...this.state.record, attempt: { ...attempt, ack } });
    });
  }
  checkStatus() {
    return this.run(async () => {
      const { attempt } = this.state.record;
      if (!attempt) return;
      const ack = await this.io.feedbackStatus(attempt.target, attempt.message.id);
      if (ack.id !== attempt.message.id) throw new Problem('Pi acknowledged a different batch.');
      if (ack.status === 'failed') {
        // Keep the frozen target and payload; dropping the receipt re-enables retry.
        const { ack: _ack, ...kept } = attempt;
        await this.commit({ ...this.state.record, attempt: kept });
        throw new Problem(NOT_STARTED);
      }
      if (attempt.ack?.status === ack.status && attempt.ack?.delivery === ack.delivery) return;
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
