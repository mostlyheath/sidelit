import type { AgentTarget, DeliveryAck, RequestReport } from './api';
import { hasContent, type FeedbackMessage } from './inspection';
import { NOT_STARTED } from './review';
import { Problem, deliveryError, rawText } from './messages';
import { protocolWords, refusedForProtocol } from './agent-targets';

export const MAX_REQUEST_HISTORY = 100;
export interface SentRequest {
  context: FeedbackMessage;
  message: FeedbackMessage;
  target: AgentTarget;
  sentAt: number;
  sending: boolean;
  checking: boolean;
  ack?: DeliveryAck;
  error: string;
  // The system's text behind `error`, for the Details disclosure.
  errorDetails?: string;
  report?: RequestReport | null;
  // Pi's finish has been looked at: the composer was open on it, or its entry was opened.
  seen?: boolean;
}
interface RequestTransport {
  sendFeedback(target: string, message: FeedbackMessage): Promise<DeliveryAck>;
  feedbackStatus(target: string, id: string): Promise<DeliveryAck>;
  requestChanges(id: string): Promise<RequestReport | null>;
  // A session on another machine, through the Sidelit host there. A request goes the way its target was listed.
  remoteSend?(machine: string, session: string, message: FeedbackMessage): Promise<DeliveryAck>;
  remoteFeedbackStatus?(machine: string, session: string, id: string): Promise<DeliveryAck>;
  remoteRequestChanges?(id: string): Promise<RequestReport | null>;
}
const NO_ROUTE = 'This Sidelit cannot reach Pi on another machine.';

// What a request is, as one state. Pi finishing a turn is not success, so no state says it.
export type RequestKind = 'draft' | 'waiting' | 'unread' | 'finished' | 'failed' | 'uncertain';
export const requestKind = (request: SentRequest): RequestKind => request.sending ? 'waiting'
  : request.error ? (request.error === NOT_STARTED ? 'failed' : 'uncertain')
  : request.ack?.status === 'settled' ? (request.seen ? 'finished' : 'unread')
  : request.ack ? 'waiting' : 'uncertain';
// A request Pi finished and the person has read needs nothing more, so it has no place in the toolbar.
const URGENCY: RequestKind[] = ['failed', 'uncertain', 'unread', 'waiting', 'draft'];
/** The one state to show where several requests share a place, such as the toolbar. */
export const mostUrgent = (kinds: RequestKind[]): RequestKind | undefined => URGENCY.find(kind => kinds.includes(kind));

/** What the Request button shows: the request it opens, if that one needs attention. */
export const buttonMark = (inHand: SentRequest | undefined, unsent: boolean): RequestKind | undefined =>
  mostUrgent(inHand ? [requestKind(inHand)] : unsent ? ['draft'] : []);

// Hiding a request with nothing in it drops it; one with content is kept (invariant 15).
export const dropsWhenHidden = (message: FeedbackMessage | null, state: { open: boolean; attempted: boolean; editingNote: boolean }) =>
  !!message && !state.open && !state.attempted && !state.editingNote && !hasContent(message);

export function selectRequest(current: FeedbackMessage | null, next: FeedbackMessage, attempted: boolean) {
  if (!current || attempted) return { feedback: next, candidate: null };
  const changed = next.document.path !== current.document.path || next.document.url !== current.document.url
    || JSON.stringify(next.selection) !== JSON.stringify(current.selection);
  return { feedback: current, candidate: changed && next.selection.type !== 'document' ? next : null };
}

// Delivery outlives the composer, so a new selection cannot lose an earlier receipt.
export class Requests {
  private state: SentRequest[] = [];
  private listeners = new Set<() => void>();
  constructor(private io: RequestTransport) {}
  snapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish() { this.listeners.forEach(fn => fn()); }
  private update(id: string, change: Partial<SentRequest>) {
    this.state = this.state.map(item => item.context.id === id ? { ...item, ...change } : item);
    this.publish();
  }
  // Where a request goes: a session on this Mac, or one on another machine through its host. Never the other way.
  private deliver(target: AgentTarget, message: FeedbackMessage) {
    if (!target.machine) return this.io.sendFeedback(target.id, message);
    return this.io.remoteSend ? this.io.remoteSend(target.machine, target.id, message) : Promise.reject(new Problem(NO_ROUTE));
  }
  private receipt(target: AgentTarget, id: string) {
    if (!target.machine) return this.io.feedbackStatus(target.id, id);
    return this.io.remoteFeedbackStatus ? this.io.remoteFeedbackStatus(target.machine, target.id, id) : Promise.reject(new Problem(NO_ROUTE));
  }
  private changes(target: AgentTarget, id: string) {
    if (!target.machine) return this.io.requestChanges(id);
    return this.io.remoteRequestChanges ? this.io.remoteRequestChanges(id) : Promise.resolve(null);
  }
  private async acknowledge(id: string, ack: DeliveryAck, target: AgentTarget) {
    if (ack.id !== id) throw new Problem('Pi acknowledged a different request.');
    if (ack.status === 'failed') { this.update(id, { ack: undefined, error: NOT_STARTED, errorDetails: undefined }); return; }
    // Capture the first comparison when Pi settles, not when history is opened later.
    const report = ack.status === 'settled' ? await this.changes(target, id).catch(() => null) : undefined;
    this.update(id, { ack, error: '', errorDetails: undefined, report });
  }
  markSeen(id: string) {
    const request = this.state.find(item => item.context.id === id);
    if (request && request.ack?.status === 'settled' && !request.seen) this.update(id, { seen: true });
  }
  async send(context: FeedbackMessage, target: AgentTarget, message: FeedbackMessage) {
    // Refused before anything is recorded or frozen. A retry is checked against the session as it is now.
    if (!target.connected) throw new Problem('That Pi session is not connected.', 'Refresh the list and choose a connected session.');
    if (target.protocolProblem) { const words = protocolWords(target.protocolProblem, target.machine); throw new Problem(words.text + '.', words.next); }
    let request = this.state.find(item => item.context.id === context.id);
    if (request?.sending || request?.checking || request?.ack) return;
    const created = !request;
    if (!request) {
      if (this.state.length >= MAX_REQUEST_HISTORY) {
        const oldest = this.state.reduce((found, item, index) => item.ack?.status === 'settled' && !item.checking && !item.sending ? index : found, -1);
        if (oldest < 0) throw new Problem('Request history is full of pending deliveries. Wait for Pi to finish before sending more.');
        this.state = this.state.filter((_, index) => index !== oldest);
      }
      request = { context: structuredClone(context), message: structuredClone(message), target: { ...target }, sentAt: Date.now(), sending: false, checking: false, error: '' };
      this.state = [request, ...this.state];
    }
    const id = request.context.id;
    this.update(id, { sending: true, error: '', errorDetails: undefined });
    try { await this.acknowledge(id, await this.deliver(request.target, request.message), request.target); }
    catch (error) {
      // The session's extension changed since the list was made: nothing reached it, so a new request is not kept as
      // an attempt.
      if (created && refusedForProtocol(error)) {
        this.state = this.state.filter(item => item.context.id !== id);
        this.publish();
        const words = protocolWords(/older/.test(rawText(error)) ? 'older' : 'newer', request.target.machine);
        throw new Problem(words.text + '.', words.next);
      }
      const failure = deliveryError(error, 'Check receipt, or retry. The message ID stays the same.', 'send the request to Pi');
      this.update(id, { error: failure.text, errorDetails: failure.details });
    }
    finally { this.update(id, { sending: false }); }
  }
  async check(id: string) {
    const request = this.state.find(item => item.context.id === id);
    if (!request || request.sending || request.checking || request.ack?.status === 'settled') return;
    this.update(id, { checking: true });
    try { await this.acknowledge(id, await this.receipt(request.target, id), request.target); }
    catch (error) {
      const failure = deliveryError(error, 'The receipt could not be checked, and the request may already be in Pi. Try Check receipt again.', 'check the receipt');
      this.update(id, { error: failure.text, errorDetails: failure.details });
    }
    finally { this.update(id, { checking: false }); }
  }
  poll = () => {
    for (const request of this.state) {
      if (request.ack && request.ack.status !== 'settled') void this.check(request.context.id);
    }
  };
}
