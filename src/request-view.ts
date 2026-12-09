// What the request composer, the Requests tab, and Notes draw, decided from facts and the Show switches.
// Pure, so each rule has a test. Nothing here sends, saves, or changes what Pi receives (invariants 10, 15, 16).
import type { AgentTarget } from './api';
import type { FeedbackMessage } from './inspection';
import { requestKind, wantsAnswer, type RequestKind, type SentRequest } from './requests';

/** The one phrase for a turn Pi ended. Nothing in it reads as success (invariant 16). */
export const TURN_ENDED = 'Turn ended, not checked';
export const TURN_ENDED_DETAIL = 'Pi’s turn ended. Sidelit has not checked whether the request succeeded.';

const projectName = (root: string) => root.split('/').filter(Boolean).pop() ?? root;

/** A session's name. Its Rex id shows with Request Details on, or when two sessions would otherwise read the same. */
export function sessionName(target: AgentTarget, all: AgentTarget[], details: boolean): string {
  const twin = all.some(other => other.id !== target.id && other.label === target.label);
  return target.label + (target.blockId && (details || twin) ? ' · Rex ' + target.blockId.slice(-8) : '');
}

/** "to Pi · project", as the one line that stands for a lone session; it says when that session is busy. */
export function sessionLine(target: AgentTarget, all: AgentTarget[], details: boolean): string {
  const name = sessionName(target, all, details);
  const project = target.projectRoot ? projectName(target.projectRoot) : '';
  return 'to ' + name + (project && !name.includes(project) ? ' · ' + project : '') + (target.busy ? ' · busy' : '');
}

export type SessionChoice = { kind: 'line'; target: AgentTarget } | { kind: 'picker' } | { kind: 'none' };

/**
 * With one connected session and that one chosen, a line stands for it and opens the picker on request.
 * Several sessions, a choice that is gone, or a list still loading need the picker. None connected and no
 * choice made leaves the sentence about setup to say it.
 */
export function sessionChoice(targets: AgentTarget[], chosen: string, loading: boolean, asked: boolean): SessionChoice {
  if (loading || asked) return { kind: 'picker' };
  const connected = targets.filter(target => target.connected);
  if (connected.length === 1 && connected[0].id === chosen) return { kind: 'line', target: connected[0] };
  if (!connected.length && !chosen) return { kind: 'none' };
  return { kind: 'picker' };
}

export interface ContextLine { key: string; text: string }

/**
 * The technical lines about a selection: where the text probably is in the source, when it was captured, and
 * where the document is. They sit under Attached context, or stand in view with Request Details on.
 */
export function contextLines(context: FeedbackMessage, time: (iso: string) => string = iso => new Date(iso).toLocaleTimeString()): ContextLine[] {
  const lines: ContextLine[] = [];
  const where = context.document.path ?? context.document.url;
  if (where) lines.push({ key: 'path', text: where });
  if (context.selection.selector) lines.push({ key: 'selector', text: context.selection.selector });
  if (context.selection.sourceLine) lines.push({ key: 'match', text: `Possible source line ${context.selection.sourceLine} · inferred text match` });
  if (context.document.capturedAt) lines.push({ key: 'captured', text: 'Captured ' + time(context.document.capturedAt) });
  return lines;
}

/** Where an agent's answer is, said beside a sent request's state. Pi's own answer to an Explain or Review shows under
 * the request once its turn ends; until then, and for anything else, this says where to read it. */
export const ANSWERS_IN_PI = 'Answers appear in Pi.';
export const ANSWERS_IN_PANE = 'Answers appear in the pane. Rex cannot tie a turn there to this request.';
export const ANSWER_LATER = 'Pi’s answer will show here when its turn ends.';
/** Under an answer: whose words they are, that nothing checked them, how long they stay, and that it is not a conversation. */
export const ANSWER_NOTE = 'Pi’s words when its turn ended. Sidelit has not checked them, and keeps them only until it closes. To ask more, start a new request.';
export const ANSWER_CUT = 'Cut at 64 KiB. The whole answer is in Pi.';
export const ANSWER_STOPPED = 'Pi’s turn stopped before it finished. This is the last thing it said.';

type AnswerFacts = Pick<SentRequest, 'context' | 'target' | 'ack' | 'answer' | 'answering' | 'answerError'>;

/** The sentence beside the state, or none when the answer itself, or a line about it, shows under the request. */
export function answerLine(request: AnswerFacts): string | undefined {
  if (!request.ack) return undefined;
  if (request.target.route === 'pane') return ANSWERS_IN_PANE;
  if (!wantsAnswer(request)) return ANSWERS_IN_PI;
  if (request.ack.status !== 'settled') return request.target.answers ? ANSWER_LATER : ANSWERS_IN_PI;
  return undefined;
}

/** What shows under a settled Explain or Review in place of an answer, and whether the person may ask again. */
export function answerStatus(request: AnswerFacts): { text: string; again: boolean } | undefined {
  if (!request.ack || request.ack.status !== 'settled' || !wantsAnswer(request)) return undefined;
  if (request.answering && request.answer?.state !== 'answered') return { text: 'Getting Pi’s answer…', again: false };
  if (request.answerError) return { text: `Sidelit could not get Pi’s answer: ${request.answerError.replace(/\.?$/, '.')} Anything Pi said is in Pi.`, again: true };
  switch (request.answer?.state) {
    case undefined: return undefined;
    case 'answered': return undefined;
    case 'waiting': return { text: 'Pi’s answer is not ready yet.', again: true };
    case 'none': return { text: 'Pi left no answer for Sidelit to show. Anything it said is in Pi.', again: false };
    case 'older': return { text: ANSWERS_IN_PI, again: false };
    case 'hostOlder': return { text: `The Sidelit host on ${request.target.machine ?? 'that machine'} is older than this needs to bring Pi’s answer here, so answers appear in Pi there. Run the install line there again.`, again: false };
  }
}

export interface SentLine { kind: RequestKind; text: string }

/** A sent request's state as one phrase. A turn that ended says it was not checked; nothing says it worked. */
export function sentLine(request: Pick<SentRequest, 'sending' | 'ack' | 'error' | 'seen' | 'lost'> & { target?: Pick<AgentTarget, 'route'> }): SentLine {
  const kind = requestKind(request as SentRequest);
  if (request.sending) return { kind, text: 'Sending…' };
  const ack = request.ack;
  if (kind === 'unread' || kind === 'finished') return { kind, text: TURN_ENDED };
  // A pane says only what Rex can confirm: the text was typed, a turn started, or the pane asks something. None of
  // these is tied to the request.
  if (request.target?.route === 'pane') {
    if (ack && request.lost) return { kind, text: 'Typed into the pane, no longer followed' };
    if (kind === 'waiting' && ack) return { kind, text: ack.status === 'started' ? 'A turn started in the pane' : ack.status === 'waiting' ? 'The pane is asking you something' : 'Typed into the pane' };
    if (kind === 'failed') return { kind, text: 'Not typed' };
    if (kind === 'uncertain') return { kind, text: 'May be in the pane' };
  }
  if (kind === 'waiting' && ack) return { kind, text: ack.status === 'received' ? (ack.delivery === 'queued' ? 'Queued for Pi’s next turn' : 'Received, waiting for Pi to accept') : 'Pi is working on it' };
  if (kind === 'waiting') return { kind, text: 'Waiting for Pi' };
  return { kind, text: kind === 'failed' ? 'Delivery failed' : 'Delivery uncertain' };
}

/** The Send button for Notes: the count is in it. */
export function notesSendLabel(count: number, state: { busy: boolean; attempted: boolean; delivered: boolean }): string {
  if (state.busy) return 'Working…';
  if (state.delivered) return 'Sent';
  if (state.attempted) return 'Retry batch';
  return count > 0 ? `Send ${count} to Pi` : 'Send to Pi';
}

/** A heading names the project only when notes come from more than one, so it is never the only way to tell them apart. */
export const showProjectHeadings = (groups: ReadonlyArray<readonly [string, unknown]>) => groups.length > 1;

/** The text of a Notes row's state. A turn that ended says it was not checked. */
export function noteStatus(locked: boolean, ack: { status: string } | undefined): string {
  if (!locked) return 'Unsent';
  if (!ack) return 'Delivery unconfirmed';
  return ack.status === 'received' ? 'Received' : ack.status === 'settled' ? TURN_ENDED : 'Accepted';
}

/** The request's document is the one on screen: the same server page, or the same open file. Nothing open is never "here". */
export function requestHere(request: { path?: string; url?: string }, open: { path?: string; serverUrl?: string }): boolean {
  if (open.serverUrl) return !!request.url && request.url === open.serverUrl;
  return !!open.path && request.path === open.path;
}

/** Notes show their limit only when the list is within five of it. */
export const NOTES_LIMIT_NEAR = 5;
export const notesHeading = (count: number, limit: number): string => limit - count <= NOTES_LIMIT_NEAR ? `${count}/${limit}` : String(count);
