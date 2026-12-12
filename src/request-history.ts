import { isClipboard } from "./clipboard-page";
// What the Requests tab keeps across a restart (SID-45): the saved form of a sent request, and a request read back from
// it. Pure. Rust bounds the file again on write and on read (`history.rs`); nothing here is trusted for that.
import type { AgentAnswer, AgentTarget } from './api';
import type { DocumentFormat } from './formats';
import type { FeedbackMessage, SelectionType } from './inspection';
import type { RequestKind, SentRequest } from './requests';

/** How far a request got when it was saved. `waiting` and `uncertain` are told apart from `settled` so that a request
 * whose turn was still running when Sidelit closed says so, and so that nothing finished is shown as running. */
export type SavedState = 'settled' | 'waiting' | 'failed' | 'uncertain';

/** One request as kept on this Mac. Never the unsaved changes attached to it, only that they were; never a document
 * capture, a verdict, or a draft that was not sent. */
export interface SavedRequest {
  id: string;
  intent: 'explain' | 'review' | 'edit';
  instruction: string;
  quote: { type: SelectionType; text: string; prefix?: string; suffix?: string };
  document: { path?: string; url?: string; format: DocumentFormat | 'url'; unsaved: boolean; changes: boolean };
  target: { label: string; route?: 'pane' | 'claude'; agent?: 'claude' | 'codex' | 'other'; machine?: string };
  sent: number;
  state: SavedState;
  answer?: Pick<AgentAnswer, 'state' | 'text' | 'cut' | 'stopped'>;
}

/** What a request read back from the file knows of itself. Rust's memory of what it sent is gone, so nothing about it
 * is followed, asked, retried, or sent again. */
export interface Restored {
  // What a newer Sidelit wrote in the entry that this one does not know: kept, and written back.
  extra?: Record<string, unknown>;
  state: SavedState;
  // Unsaved changes went with it. Only the fact is kept.
  changes: boolean;
}

/** Under a request that was still going when Sidelit closed. */
export const CLOSED_BEFORE_END = 'Sidelit was closed before this turn ended, so it cannot follow it now. The answer, if any, is in the agent’s terminal.';
/** Under a request whose delivery or turn Sidelit could not tell when it closed. */
export const CLOSED_UNSURE = 'Sidelit was closed before it could tell whether this request arrived or how its turn ended. Anything the agent said is in its terminal.';
/** Under a request that ended with no answer kept: a Change, or an answer that was never read. */
export const NO_SAVED_ANSWER = 'Sidelit has no answer saved for this request. Anything the agent said is in its terminal.';
/** The one sentence when the file is from a newer Sidelit. */
export const HISTORY_LEFT_ALONE = 'The request history saved by a newer Sidelit was left alone: this version cannot read it, and saves no history beside it.';
/** The quiet line in the Requests tab, and what Clear History asks. */
export const HISTORY_KEPT = 'This history is kept on this Mac until you clear it, with the answers in it.';
export const CLEAR_TITLE = 'Clear the request history?';
export const CLEAR_DETAIL = 'This removes every request and answer listed in the Requests tab, and the file Sidelit keeps them in on this Mac. A request still waiting for its turn stays in the list until it ends, and is not kept. Nothing is changed in the agents or the documents.';
export const CLEAR_NOTHING = 'There is no request history to clear';

/** The state a request is saved in, from the one state the window draws. */
export function savedState(kind: RequestKind, acked: boolean): SavedState {
  if (kind === 'unread' || kind === 'finished') return 'settled';
  if (kind === 'failed') return 'failed';
  return kind === 'waiting' && acked ? 'waiting' : 'uncertain';
}

/** A request as it is kept, or nothing for one that is not a sent request. `kind` is `requestKind(request)`. A request
 * read back is kept as it was read. */
export function toSaved(request: SentRequest, kind: RequestKind): SavedRequest | undefined {
  const { context, target, answer } = request;
  const { selection } = context, intent = context.intent ?? 'edit';
  if (isClipboard(context.document.path) || !(request.sentAt > 0)) return undefined;
  const saved: SavedRequest = {
    ...request.restored?.extra,
    id: context.id,
    intent,
    instruction: context.instruction,
    quote: { type: selection.type, text: selection.text, ...(selection.prefix ? { prefix: selection.prefix } : {}), ...(selection.suffix ? { suffix: selection.suffix } : {}) },
    document: {
      ...(context.document.path ? { path: context.document.path } : {}),
      ...(context.document.url ? { url: context.document.url } : {}),
      format: context.document.format,
      unsaved: !!context.document.unsaved,
      changes: request.restored ? request.restored.changes : !!request.message.document.unsavedChanges,
    },
    target: { label: target.label, ...(target.route ? { route: target.route } : {}), ...(target.agent ? { agent: target.agent } : {}), ...(target.machine ? { machine: target.machine } : {}) },
    sent: request.sentAt,
    state: request.restored ? request.restored.state : savedState(kind, !!request.ack),
  };
  // An answer still on its way has nothing to keep; one not given keeps how it ended, never text.
  if (answer && answer.state !== 'waiting') {
    saved.answer = { state: answer.state, ...(answer.state === 'answered' ? { text: answer.text ?? '' } : {}), ...(answer.cut ? { cut: true } : {}), ...(answer.stopped ? { stopped: true } : {}) };
  }
  return saved;
}

/** A saved request as the window holds it. It has no session to be reached through (`connected` is false, its id is
 * none), no receipt to check, and nothing Rust remembers sending. A settled one is shown as read and final. */
export function fromSaved(entry: SavedRequest): SentRequest {
  const { id, intent, instruction, quote, document, target: who, sent, state, answer: kept, ...extra } = entry;
  const saved = { id, intent, instruction, quote, document, target: who, sent, state, answer: kept };
  const message: FeedbackMessage = {
    id: saved.id,
    source: 'sidelit',
    document: { ...(saved.document.path ? { path: saved.document.path } : {}), ...(saved.document.url ? { url: saved.document.url } : {}), format: saved.document.format, ...(saved.document.unsaved ? { unsaved: true } : {}) },
    selection: { type: saved.quote.type, text: saved.quote.text, ...(saved.quote.prefix ? { prefix: saved.quote.prefix } : {}), ...(saved.quote.suffix ? { suffix: saved.quote.suffix } : {}) },
    instruction: saved.instruction,
    intent: saved.intent,
  };
  const target: AgentTarget = {
    id: '', label: saved.target.label, projectRoot: '', busy: false, connected: false,
    ...(saved.target.route ? { route: saved.target.route } : {}), ...(saved.target.agent ? { agent: saved.target.agent } : {}), ...(saved.target.machine ? { machine: saved.target.machine } : {}),
  };
  const settled = saved.state === 'settled';
  const answer = saved.answer && saved.answer.state !== 'waiting' ? saved.answer : undefined;
  return {
    context: message,
    message: structuredClone(message),
    target,
    sentAt: saved.sent,
    sending: false,
    checking: false,
    error: '',
    restored: { state: saved.state, changes: saved.document.changes, ...(Object.keys(extra).length ? { extra } : {}) },
    // A turn that ended is final: nothing follows it, so it asks no more.
    ...(settled ? { ack: { id: saved.id, status: 'settled' as const, delivery: saved.target.route === 'claude' ? 'hook' as const : 'none' as const, final: true }, seen: true } : {}),
    ...(answer ? { answer: { state: answer.state, ...(answer.text !== undefined ? { text: answer.text } : {}), ...(answer.cut ? { cut: true } : {}), ...(answer.stopped ? { stopped: true } : {}) } } : {}),
  };
}

/** The sentence under a restored request, or none: that it was closed before its turn ended, or that no answer was kept. */
export function restoredLine(request: Pick<SentRequest, 'restored' | 'context' | 'target' | 'answer'>): string | undefined {
  const restored = request.restored;
  if (!restored) return undefined;
  if (restored.state === 'waiting') return CLOSED_BEFORE_END;
  if (restored.state === 'uncertain') return CLOSED_UNSURE;
  const answers = request.target.route !== 'pane' && (request.context.intent === 'explain' || request.context.intent === 'review');
  return restored.state === 'settled' && answers && !request.answer ? NO_SAVED_ANSWER : undefined;
}
