import { CLIPBOARD_ONLY, isClipboard } from "./clipboard-page";
import type { AgentAnswer, AgentTarget, DeliveryAck, RequestReport } from './api';
import { hasContent, type FeedbackMessage } from './inspection';
import { NOT_STARTED } from './review';
import { Problem, Unfollowed, deliveryError, rawText } from './messages';
import { paneWhy, protocolWords, refusedForProtocol } from './agent-targets';
import { HISTORY_LEFT_ALONE, fromSaved, toSaved, type Restored, type SavedRequest } from './request-history';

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
  // The turn's end has been looked at: the composer was open on it, or its entry was opened.
  seen?: boolean;
  // A request typed into a pane whose turn can no longer be followed, with why: its program changed or the pane closed.
  lost?: string;
  // Its machine could not be asked for a while (`AWAY_TICKS`): it is asked less often and the window says so, until
  // one look succeeds. Nothing about the request itself changed.
  away?: boolean;
  // Pi's answer to an Explain or Review: asked for once when its turn ended, again only when the person asks. Untrusted
  // text, kept here only, with the history; it is never saved, checkpointed, noted, or logged.
  answer?: AgentAnswer;
  answering?: boolean;
  // Why asking failed, in Rust's words; never the answer's text.
  answerError?: string;
  // Read back from the file kept across a restart. Rust remembers nothing of what it sent then, so such a request is
  // never followed, asked about, retried, or sent again, and has no What changed.
  restored?: Restored;
  // Cleared by the person while its turn was still going: it stays in the list until it ends, and is not kept.
  forgotten?: boolean;
}
interface RequestTransport {
  sendFeedback(target: string, message: FeedbackMessage): Promise<DeliveryAck>;
  feedbackStatus(target: string, id: string): Promise<DeliveryAck>;
  requestChanges(id: string, revision?: string): Promise<RequestReport | null>;
  // A session on another machine, through the Sidelit host there. A request goes the way its target was listed.
  remoteSend?(machine: string, session: string, message: FeedbackMessage): Promise<DeliveryAck>;
  remoteFeedbackStatus?(machine: string, session: string, id: string): Promise<DeliveryAck>;
  remoteRequestChanges?(id: string, revision?: string): Promise<RequestReport | null>;
  // An agent in a Rex pane, by typing (panes.rs). `again`: the person knows it may already be there.
  paneSend?(target: string, message: FeedbackMessage, again: boolean): Promise<DeliveryAck>;
  paneStatus?(target: string, id: string): Promise<DeliveryAck>;
  // A Claude Code session on this Mac, through its Sidelit hook (claude.rs). Nothing is typed.
  claudeSend?(target: string, message: FeedbackMessage): Promise<DeliveryAck>;
  claudeStatus?(target: string, id: string): Promise<DeliveryAck>;
  claudeAnswer?(target: string, id: string): Promise<AgentAnswer>;
  // A Claude Code session on another machine, through its host and the hook there; a `claude` target with a machine.
  remoteClaudeSend?(machine: string, target: string, message: FeedbackMessage): Promise<DeliveryAck>;
  remoteClaudeStatus?(machine: string, target: string, id: string): Promise<DeliveryAck>;
  remoteClaudeAnswer?(machine: string, target: string, id: string): Promise<AgentAnswer>;
  // Pi's answer, from a session here or through the host on its machine. A pane has none.
  agentAnswer?(target: string, id: string): Promise<AgentAnswer>;
  remoteAnswer?(machine: string, session: string, id: string): Promise<AgentAnswer>;
  // The history kept on this Mac (history.rs). A file from a newer Sidelit comes back empty with `newer`.
  loadHistory?(): Promise<{ entries: SavedRequest[]; newer?: number }>;
  storeHistory?(entries: SavedRequest[]): Promise<void>;
  clearHistory?(): Promise<void>;
}
const NO_ROUTE = 'This Sidelit cannot reach Pi on another machine.';
// A pane or a Claude Code session, from a window with no way to it.
const NO_WAY = 'This Sidelit cannot send a request that way.';
/** Rust's refusals before anything was typed into a pane end with these words (panes.rs, NOTHING_TYPED). */
export const nothingTyped = (error: unknown) => /so nothing was typed/.test(rawText(error));
/** Rust's refusals before anything went to a Claude Code session end with these words (claude.rs, NOTHING_SENT). */
export const nothingSent = (error: unknown) => /so nothing was sent/.test(rawText(error));
/** Who a request went to, by name, in what the window says about it: Pi, Claude Code through its hook, or the agent
 * Rex says runs in a pane. Never Pi for a request that went another way. */
export const agentName = (target: Pick<AgentTarget, 'route' | 'agent'> | undefined) => target?.route === 'claude' ? 'Claude Code'
  : target?.route !== 'pane' ? 'Pi'
  : target.agent === 'claude' ? 'Claude Code' : target.agent === 'codex' ? 'Codex' : 'the agent';
/** What to do when a request may already be in a pane: look before typing it again. */
export const LOOK_AT_THE_PANE = 'Look at the pane: the request may already be in its input, or sent. Type it again only if it is not there.';

// What a request is, as one state. An agent finishing a turn is not success, so no state says it.
export type RequestKind = 'draft' | 'waiting' | 'unread' | 'finished' | 'failed' | 'uncertain';
export const requestKind = (request: SentRequest): RequestKind => request.restored ? (request.restored.state === 'settled' ? 'finished' : request.restored.state === 'failed' ? 'failed' : 'uncertain')
  : request.sending ? 'waiting'
  : request.error ? (request.error === NOT_STARTED || nothingTyped(request.error) || nothingSent(request.error) ? 'failed' : 'uncertain')
  : request.ack?.status === 'settled' ? (request.seen ? 'finished' : 'unread')
  : request.lost ? 'uncertain'
  : request.ack ? 'waiting' : 'uncertain';
// A request whose turn ended and the person has read needs nothing more, so it has no place in the toolbar.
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

/** A Claude Code request whose turn ended may still change: another `Stop` hook can block that end and the turn go
 * on, or its end be recorded late. It is followed until Rust says it is final. */
export const stillOpen = (request: SentRequest) => request.target.route === 'claude' && request.ack?.status === 'settled'
  && request.ack.final === false && !request.lost && !request.sending && !request.checking;

/** Only an Explain or Review sent to Pi or to Claude Code's hook has an answer to show: a Change's result is the files it
 * changed, and Rex cannot tie a turn in a pane to a request. */
export const wantsAnswer = (request: Pick<SentRequest, 'context' | 'target'>) =>
  request.target.route !== 'pane' && (request.context.intent === 'explain' || request.context.intent === 'review');

/** How many ticks of looks that could not reach a request's machine, in a row, before it is asked at the slow pace
 * and the window says its machine cannot be asked: 13 ticks of 1.5 s, about 20 seconds. */
export const AWAY_TICKS = 13;

// Delivery outlives the composer, so a new selection cannot lose an earlier receipt.
// A change is written after this pause, so typing, and the follow loop's ticks, do not each write.
export const HISTORY_DELAY_MS = 2000;

export class Requests {
  private state: SentRequest[] = [];
  private listeners = new Set<() => void>();
  constructor(private io: RequestTransport) {}
  /** Where a failed write is reported and a left-alone file said, set by the window. */
  tell: { report: (error: unknown, doing?: string) => void; say: (text: string) => void } = { report: () => {}, say: () => {} };
  snapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish() { this.listeners.forEach(fn => fn()); this.schedule(); }

  // The history kept on this Mac (SID-45). Nothing is written until the file has been read, and never when it could not
  // be: a file that is unreadable or a newer Sidelit's stays as it is.
  private ready = false;
  private kept = '';
  private timer?: ReturnType<typeof setTimeout>;
  private writing: Promise<void> = Promise.resolve();
  private failing = false;
  private newerFormat?: number;
  private unreadable = false;
  /** The file could not be read, so nothing is written beside it; Clear History can still remove it. */
  get broken() { return this.unreadable; }
  /** The format of a history saved by a newer Sidelit and left alone, if there is one. */
  get newer() { return this.newerFormat; }
  // A request is kept once its delivery has an outcome: before that it may not have left the window, and is no more
  // than a draft. One the person cleared while it was going is never kept.
  private saved() {
    return this.state.flatMap(item => item.forgotten || (item.sending && !item.ack && !item.error) ? [] : toSaved(item, requestKind(item)) ?? []);
  }
  private schedule() {
    if (!this.ready || this.timer) return;
    this.timer = setTimeout(() => { this.timer = undefined; void this.write().catch(() => {}); }, HISTORY_DELAY_MS);
  }
  private write(): Promise<void> {
    const run = this.writing.then(async () => {
      if (!this.ready || !this.io.storeHistory) return;
      const entries = this.saved();
      const text = JSON.stringify(entries);
      if (text === this.kept) return;
      try { await this.io.storeHistory(entries); this.kept = text; this.failing = false; }
      catch (error) {
        // Said once; it is tried again on the next change, and again at Quit.
        if (!this.failing) { this.failing = true; this.tell.report(error, 'save the request history'); }
        throw error;
      }
    });
    this.writing = run.catch(() => {});
    return run;
  }
  /** Reads the history kept on this Mac, once at startup. What it holds is shown as from before the restart. */
  async load() {
    if (!this.io.loadHistory || this.ready) return;
    try {
      const { entries, newer } = await this.io.loadHistory();
      if (newer) { this.newerFormat = newer; this.tell.say(HISTORY_LEFT_ALONE); this.publish(); return; }
      const sent = new Set(this.state.map(item => item.context.id));
      const restored = entries.filter(entry => !isClipboard(entry.document.path) && !sent.has(entry.id)).map(fromSaved);
      // Requests sent while it was read come first, and what is past the bound is the oldest.
      const before = this.state.length;
      this.state = [...this.state, ...restored].slice(0, MAX_REQUEST_HISTORY);
      this.ready = true;
      // What the file holds is not written again; anything sent meanwhile is.
      this.kept = before ? '' : JSON.stringify(this.saved());
      this.publish();
    }
    catch (error) { this.unreadable = true; this.tell.report(error, 'read the request history'); this.publish(); }
  }
  /** Writes what is waiting to be written, before Quit or an update restarts. A failed write is said and rejects. */
  flush() {
    if (this.timer) { clearTimeout(this.timer); this.timer = undefined; }
    this.failing = false;
    return this.write();
  }
  /** The person's Clear History: removes the requests and answers listed, and the file. A request whose turn is still
   * going stays in the list, since it is being followed, and so does the one the composer holds (`keep`), which would
   * otherwise read as unsent; neither is kept. Nothing is removed when the file could not be. */
  async clear(keep?: string) {
    if (!this.io.clearHistory) return;
    if (this.timer) { clearTimeout(this.timer); this.timer = undefined; }
    const io = this.io.clearHistory.bind(this.io);
    const done = this.writing.then(() => io());
    this.writing = done.catch(() => {});
    await done;
    const going = (item: SentRequest) => !item.restored && (item.sending || item.checking || (!!item.ack && item.ack.status !== 'settled' && !item.lost) || stillOpen(item));
    this.state = this.state.filter(item => going(item) || item.context.id === keep).map(item => ({ ...item, forgotten: true }));
    // The file is gone, so it is read and written again even if it could not be before.
    this.ready = true;
    this.unreadable = false;
    this.kept = '[]';
    this.publish();
  }
  private update(id: string, change: Partial<SentRequest>) {
    this.state = this.state.map(item => item.context.id === id ? { ...item, ...change } : item);
    this.publish();
  }
  // Where a request goes: a session on this Mac, or one on another machine through its host. Never the other way.
  private deliver(target: AgentTarget, message: FeedbackMessage, again: boolean) {
    if (target.route === 'pane') return this.io.paneSend ? this.io.paneSend(target.id, message, again) : Promise.reject(new Problem(NO_WAY));
    if (target.route === 'claude' && target.machine) return this.io.remoteClaudeSend ? this.io.remoteClaudeSend(target.machine, target.id, message) : Promise.reject(new Problem(NO_WAY));
    if (target.route === 'claude') return this.io.claudeSend ? this.io.claudeSend(target.id, message) : Promise.reject(new Problem(NO_WAY));
    if (!target.machine) return this.io.sendFeedback(target.id, message);
    return this.io.remoteSend ? this.io.remoteSend(target.machine, target.id, message) : Promise.reject(new Problem(NO_ROUTE));
  }
  private receipt(target: AgentTarget, id: string) {
    if (target.route === 'pane') return this.io.paneStatus ? this.io.paneStatus(target.id, id) : Promise.reject(new Problem(NO_WAY));
    if (target.route === 'claude' && target.machine) return this.io.remoteClaudeStatus ? this.io.remoteClaudeStatus(target.machine, target.id, id) : Promise.reject(new Problem(NO_WAY));
    if (target.route === 'claude') return this.io.claudeStatus ? this.io.claudeStatus(target.id, id) : Promise.reject(new Problem(NO_WAY));
    if (!target.machine) return this.io.feedbackStatus(target.id, id);
    return this.io.remoteFeedbackStatus ? this.io.remoteFeedbackStatus(target.machine, target.id, id) : Promise.reject(new Problem(NO_ROUTE));
  }
  private asked(target: AgentTarget, id: string) {
    if (target.route === 'claude' && target.machine) return this.io.remoteClaudeAnswer ? this.io.remoteClaudeAnswer(target.machine, target.id, id) : Promise.reject(new Problem(NO_WAY));
    if (target.route === 'claude') return this.io.claudeAnswer ? this.io.claudeAnswer(target.id, id) : Promise.reject(new Problem(NO_WAY));
    if (!target.machine) return this.io.agentAnswer ? this.io.agentAnswer(target.id, id) : Promise.reject(new Problem(NO_ROUTE));
    return this.io.remoteAnswer ? this.io.remoteAnswer(target.machine, target.id, id) : Promise.reject(new Problem(NO_ROUTE));
  }
  private changes(target: AgentTarget, id: string, revision?: string) {
    const args: [string, string?] = target.route === 'claude' ? [id, revision] : [id];
    if (!target.machine) return this.io.requestChanges(...args);
    return this.io.remoteRequestChanges ? this.io.remoteRequestChanges(...args) : Promise.resolve(null);
  }
  private async acknowledge(id: string, ack: DeliveryAck, target: AgentTarget) {
    if (ack.id !== id) throw new Problem(target.route === 'pane' ? 'The receipt was for a different request.' : `${agentName(target)} acknowledged a different request.`);
    if (ack.status === 'failed') { this.update(id, { ack: undefined, error: NOT_STARTED, errorDetails: undefined }); return; }
    const before = this.state.find(item => item.context.id === id)?.ack;
    // A Claude Code request whose turn already ended: only a moved revision says more happened in that turn.
    const again = before?.status === 'settled' && ack.status === 'settled';
    if (again && before.revision === ack.revision) {
      if (before.final !== ack.final) this.update(id, { ack });
      return;
    }
    // Capture the comparison when the turn ends, not when history is opened later; for Claude Code, again when the
    // same turn ended again.
    const report = ack.status === 'settled' ? await this.changes(target, id, ack.revision).catch(() => null) : undefined;
    this.update(id, { ack, error: '', errorDetails: undefined, report });
    // Asked for once, when the turn ends; again only when Claude Code's hook says that same turn ended again, or on
    // the person's word.
    if (ack.status === 'settled') void this.answer(id, again);
  }
  /** Asks for Pi's answer to a settled Explain or Review. An answer once given is not asked for again, unless `again`:
   * Claude Code's hook said the same turn ended again, so the one shown is replaced by the run's last message. */
  async answer(id: string, again = false) {
    const request = this.state.find(item => item.context.id === id);
    if (!request || request.restored || request.ack?.status !== 'settled' || !wantsAnswer(request)) return;
    // The turn ended again, or the person asked again, while an answer was on its way: that one may be the older
    // message, so it is asked for once more when it returns.
    if (request.answering) { if (again) this.askAgain.add(id); return; }
    if (!again && request.answer?.state === 'answered') return;
    this.update(id, { answering: true, answerError: undefined });
    try { this.update(id, { answer: await this.asked(request.target, id) }); }
    catch (error) { this.update(id, { answerError: rawText(error) }); }
    finally { this.update(id, { answering: false }); }
    if (this.askAgain.delete(id)) await this.answer(id, true);
  }
  private askAgain = new Set<string>();
  // The tick on which a run of looks that could not reach a request's machine began, by request.
  private unasked = new Map<string, number>();
  private missed(id: string) {
    const since = this.unasked.get(id) ?? this.ticks;
    this.unasked.set(id, since);
    if (this.ticks - since >= AWAY_TICKS && !this.state.find(item => item.context.id === id)?.away) this.update(id, { away: true });
  }
  private reached(id: string) {
    this.unasked.delete(id);
    if (this.state.find(item => item.context.id === id)?.away) this.update(id, { away: undefined });
  }
  markSeen(id: string) {
    const request = this.state.find(item => item.context.id === id);
    if (request && request.ack?.status === 'settled' && !request.seen) this.update(id, { seen: true });
  }
  /** `again` only from the person's own word that a request which may be in its pane should be typed again. */
  async send(context: FeedbackMessage, target: AgentTarget, message: FeedbackMessage, again = false) {
    if (isClipboard(context.document.path) || isClipboard(message.document.path)) throw new Problem(CLIPBOARD_ONLY);
    // Refused before anything is recorded or frozen. A retry is checked against the session as it is now.
    if (!target.connected) throw new Problem(target.route === 'pane' ? 'That pane cannot take a request.' : `That ${agentName(target)} session is not connected.`, 'Refresh the list and choose a connected session.');
    if (target.protocolProblem) { const words = protocolWords(target.protocolProblem, target.machine); throw new Problem(words.text + '.', words.next); }
    if ((target.route === 'pane' || target.route === 'claude') && target.why) throw new Problem(paneWhy(target.why), 'Refresh the list when it is ready.');
    let request = this.state.find(item => item.context.id === context.id);
    if (request?.sending || request?.checking || request?.ack || request?.restored) return;
    if (request?.target.route === 'claude' && requestKind(request) !== 'failed') return;
    const mayBeThere = request?.target.route === 'pane' && request.error === LOOK_AT_THE_PANE;
    if (mayBeThere && !again) return;
    const created = !request;
    if (!request) {
      if (this.state.length >= MAX_REQUEST_HISTORY) {
        // A request read back has no turn to wait for, so it goes first, like a settled one.
        const oldest = this.state.reduce((found, item, index) => item.restored || (item.ack?.status === 'settled' && !item.checking && !item.sending) ? index : found, -1);
        if (oldest < 0) throw new Problem('Request history is full of pending deliveries. Wait for one to finish before sending more.');
        this.state = this.state.filter((_, index) => index !== oldest);
      }
      request = { context: structuredClone(context), message: structuredClone(message), target: { ...target }, sentAt: Date.now(), sending: false, checking: false, error: '' };
      this.state = [request, ...this.state];
    }
    const id = request.context.id;
    this.update(id, { sending: true, error: '', errorDetails: undefined });
    try { await this.acknowledge(id, await this.deliver(request.target, request.message, again), request.target); }
    catch (error) {
      // Nothing reached the pane: a new request stays unsent, to send again once the pane is ready.
      if (created && request.target.route === 'pane' && nothingTyped(error)) {
        this.state = this.state.filter(item => item.context.id !== id);
        this.publish();
        throw new Problem(rawText(error));
      }
      // Nothing reached the session: a new request stays unsent, to send again once a turn there ends.
      if (request.target.route === 'claude') {
        if (created && nothingSent(error)) {
          this.state = this.state.filter(item => item.context.id !== id);
          this.publish();
          throw new Problem(rawText(error));
        }
        const refused = nothingSent(error);
        const failure = deliveryError(error, 'Check receipt. The request is not sent again.', 'send the request to Claude Code');
        this.update(id, { error: refused ? rawText(error) : failure.text, errorDetails: refused ? undefined : failure.details });
        return;
      }
      if (request.target.route === 'pane') {
        // A refusal to type again says nothing about the first paste.
        const refused = !mayBeThere && nothingTyped(error);
        this.update(id, { error: refused ? rawText(error) : LOOK_AT_THE_PANE, errorDetails: refused ? undefined : rawText(error) });
        return;
      }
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
    if (!request || request.restored || request.sending || request.checking || (request.ack?.status === 'settled' && !stillOpen(request))) return;
    const open = stillOpen(request);
    // Rust keeps no record of a request that may or may not be in a pane, so there is nothing to ask about it.
    if (request.target.route === 'pane' && (!request.ack || request.lost)) return;
    this.update(id, { checking: true });
    try {
      const receipt = await this.receipt(request.target, id);
      this.reached(id);
      await this.acknowledge(id, receipt, request.target);
    }
    catch (error) {
      // The host could not be asked just now, which says nothing about the request: it is asked again on a later
      // tick, less often once that has gone on for a while.
      if (error instanceof Unfollowed && error.later) { this.missed(id); return; }
      this.reached(id);
      // A Claude Code request whose turn ended stays as it was shown; it is only no longer followed.
      if (open && request.ack) { this.update(id, { ack: { ...request.ack, final: true } }); return; }
      // Typed into a pane for certain; only following its turn failed, as when its program changed.
      if (request.target.route === 'pane' && request.ack) {
        const why = rawText(error);
        if (why !== "Sidelit could not read the pane's status now. Check again.") this.update(id, { lost: why });
        return;
      }
      // Taken by Claude Code's hook for certain; only following its turn failed, as when the session ended.
      if (request.target.route === 'claude' && request.ack) { this.update(id, { lost: rawText(error) }); return; }
      const failure = deliveryError(error, `The receipt could not be checked, and the request may already be in ${agentName(request.target)}. Try Check receipt again.`, 'check the receipt');
      this.update(id, { error: failure.text, errorDetails: failure.details });
    }
    finally { this.update(id, { checking: false }); }
  }
  private ticks = 0;
  poll = () => {
    // Each look at a request on another machine is a round trip through its host: once its turn ended, or while its
    // machine cannot be asked, every 4th tick (6 s).
    const slow = this.ticks++ % 4 !== 0;
    for (const request of this.state) {
      if (request.restored) continue;
      if (!((request.ack && request.ack.status !== 'settled' && !request.lost) || stillOpen(request))) continue;
      if (slow && request.target.machine && (stillOpen(request) || request.away)) continue;
      void this.check(request.context.id);
    }
  };
}
