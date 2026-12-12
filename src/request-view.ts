// What the request composer, the Requests tab, and Notes draw, decided from facts and the Show switches.
// Pure, so each rule has a test. Nothing here sends, saves, or changes what Pi receives (invariants 10, 15, 16).
import type { AgentTarget } from './api';
import type { FeedbackMessage } from './inspection';
import { agentName, requestKind, wantsAnswer, type RequestKind, type SentRequest } from './requests';
import { paneWhy } from './agent-targets';
import { THEN_STOP } from './remote-id';

/** The one phrase for a turn that ended, whichever agent's. Nothing in it reads as success (invariant 16). */
export const TURN_ENDED = 'Turn ended, not checked';
export const TURN_ENDED_DETAIL = 'The agent’s turn ended. Sidelit has not checked whether the request succeeded.';

const projectName = (root: string) => root.split('/').filter(Boolean).pop() ?? root;

/** A session's name. Its Rex id shows with Request Details on, or when two sessions would otherwise read the same. */
export function sessionName(target: AgentTarget, all: AgentTarget[], details: boolean): string {
  const twin = all.some(other => other.id !== target.id && other.label === target.label);
  return target.label + (target.blockId && (details || twin) ? ' · Rex ' + target.blockId.slice(-8) : '');
}

/** Local time, with the day for earlier turns and requests. */
export const localTime = (at: number) => {
  const time = new Date(at);
  const today = time.toDateString() === new Date().toDateString();
  return today ? time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : time.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

/** Turn.at is the start, even after Stop. An open turn may have been interrupted without a hook event. */
function localHook(target: AgentTarget, project?: string) {
  const root = target.projectRoot;
  const prefix = project && project.replace(/\/$/, '') + '/';
  const folder = prefix && root.startsWith(prefix) ? root.slice(prefix.length) : projectName(root);
  const when = target.turnStartedAt && localTime(target.turnStartedAt * 1000);
  const name = target.label === 'Claude Code' ? 'Claude Code hook' : target.label + ' · hook';
  const parts = [name];
  if (root !== project && folder) parts.push(folder);
  if (target.busy) parts.push(when ? 'turn open since ' + when : 'turn open');
  else {
    if (when) parts.push('last turn started ' + when);
    if (target.why || target.protocolProblem) parts.push('not ready');
    else if (!when) parts.push('ready');
  }
  return parts.join(' · ');
}

/** Both pickers use the same words. Compare the finished rows, since different times can read as the same minute. */
export function sessionOptions(all: AgentTarget[], details: boolean, project?: string, notes = false) {
  const rows = all.map(target => {
    const name = sessionName(target, all, details);
    const on = target.machine ? ' on ' + target.machine : '';
    const status = target.busy ? ' · working' : target.why ? ' · not ready' : '';
    let text: string;
    if (target.route === 'claude' && !target.machine && target.connected) text = localHook(target, project);
    else if (target.route === 'claude') text = name + on + ' · Claude Code hook' + status;
    else if (target.route === 'pane') text = name + on + ' · Rex pane' + (target.agent === 'other' ? ' · cannot type here' : status);
    else text = name + (notes ? ' · ' + target.projectRoot : '') + (!target.connected ? ' · setup needed' : target.busy ? ' · busy' : '');
    const title = [target.projectRoot, target.why && paneWhy(target.why)].filter(Boolean).join('\n');
    return { target, text, title };
  });
  return rows.map(row => {
    const twins = rows.filter(other => other.text === row.text && other.target.id !== row.target.id);
    if (!twins.length) return row;
    let length = 4;
    while (twins.some(other => other.target.id.slice(-length) === row.target.id.slice(-length))) length++;
    return { ...row, text: row.text + ' · ' + row.target.id.slice(-length) };
  });
}

/** One line for a lone session. */
export function sessionLine(target: AgentTarget, all: AgentTarget[], details: boolean, projectRoot?: string): string {
  if (target.route === 'claude' && !target.machine) return 'to ' + localHook(target, projectRoot);
  return sessionAddress(target, all, details);
}

/** After a send the picker’s turn and readiness describe the previous turn. Keep just the destination. */
export function sessionAddress(target: AgentTarget, all: AgentTarget[], details: boolean): string {
  const name = sessionName(target, all, details);
  const project = target.projectRoot ? projectName(target.projectRoot) : '';
  return 'to ' + name + (target.route === 'claude' && target.machine ? ` on ${target.machine}` : '') + (project && !name.includes(project) ? ' · ' + project : '') + (target.busy ? ' · busy' : '');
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

/** Nothing listed can take a request about a document on this Mac, or the notes chosen. Neither names an agent or a
 * route (invariant 24: with Claude Code requests off, nothing here speaks of its hook); Set Up Agents shows what can
 * be connected, and is offered as a button beside the sentence. */
export const NO_SESSION_HERE = 'No agent session running in a folder that holds this document can take the request. Tools → Set Up Agents… shows what can be connected.';
export const NO_SESSION_FOR_NOTES = 'No agent session running in a folder that holds every note’s document can take them. Tools → Set Up Agents… shows what can be connected.';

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

/** The Requests tab's first line, the first time it opens: what it lists, and whose answers show under a request. */
export const REQUESTS_NOTE = 'Requests sent for this document, kept on this Mac until you clear them. An answer to an Explain or Review shows under it when the turn ends: Pi’s, and Claude Code’s through its hook. An answer in a Rex pane stays in the pane.';

/** Where an agent's answer is, said beside a sent request's state. Pi's own answer to an Explain or Review shows under
 * the request once its turn ends; until then, and for anything else, this says where to read it. */
export const ANSWERS_IN_PI = 'Answers appear in Pi.';
export const ANSWERS_IN_PANE = 'Answers appear in the pane. Rex cannot tie a turn there to this request.';
export const ANSWER_LATER = 'Pi’s answer will show here when its turn ends.';
/** Under an answer: whose words they are, that nothing checked them, how long they stay, and that it is not a conversation. */
export const ANSWER_NOTE = 'Pi’s words when its turn ended. Sidelit has not checked them, and keeps them on this Mac until you clear the history. To ask more, start a new request.';
export const ANSWER_CUT = 'Cut at 64 KiB. The whole answer is in Pi.';
export const ANSWER_STOPPED = 'Pi’s turn stopped before it finished. This is the last thing it said.';
/** Claude Code's words, as for Pi's: whose they are, unchecked, kept on this Mac until the history is cleared, and not a conversation. */
export const CLAUDE_ANSWER_NOTE = 'Claude Code’s words when its turn ended. Sidelit has not checked them, and keeps them on this Mac until you clear the history. To ask more, start a new request.';
export const CLAUDE_ANSWER_CUT = 'Cut at 64 KiB. The whole answer is in Claude Code.';
// Rust flags no Claude Code answer as stopped today; were it to, the words would not be Pi's.
export const CLAUDE_ANSWER_STOPPED = 'Claude Code’s turn stopped before it finished. This is the last thing it said.';
export const ANSWERS_IN_CLAUDE = 'Answers appear in Claude Code.';
export const CLAUDE_ANSWER_LATER = 'Claude Code’s answer will show here when its turn ends.';
/** The notes under an answer, in the words for whoever gave it. */
export const answerNotes = (target: Pick<AgentTarget, 'route'>) => target.route === 'claude'
  ? { note: CLAUDE_ANSWER_NOTE, cut: CLAUDE_ANSWER_CUT, stopped: CLAUDE_ANSWER_STOPPED }
  : { note: ANSWER_NOTE, cut: ANSWER_CUT, stopped: ANSWER_STOPPED };

type AnswerFacts = Pick<SentRequest, 'context' | 'target' | 'ack' | 'answer' | 'answering' | 'answerError'>;

/** The sentence beside the state, or none when the answer itself, or a line about it, shows under the request. */
export function answerLine(request: AnswerFacts): string | undefined {
  if (!request.ack) return undefined;
  if (request.target.route === 'pane') return ANSWERS_IN_PANE;
  const claude = request.target.route === 'claude';
  if (!wantsAnswer(request)) return claude ? ANSWERS_IN_CLAUDE : ANSWERS_IN_PI;
  if (request.ack.status !== 'settled') return request.target.answers ? (claude ? CLAUDE_ANSWER_LATER : ANSWER_LATER) : claude ? ANSWERS_IN_CLAUDE : ANSWERS_IN_PI;
  return undefined;
}

/** What shows under a settled Explain or Review in place of an answer, and whether the person may ask again. */
export function answerStatus(request: AnswerFacts): { text: string; again: boolean } | undefined {
  if (!request.ack || request.ack.status !== 'settled' || !wantsAnswer(request)) return undefined;
  const name = agentName(request.target);
  // Where anything it said can still be read.
  const there = request.target.route === 'claude' ? 'Anything it said is in its terminal.' : 'Anything Pi said is in Pi.';
  if (request.answering && request.answer?.state !== 'answered') return { text: `Getting ${name}’s answer…`, again: false };
  if (request.answerError) return { text: `Sidelit could not get ${name}’s answer: ${request.answerError.replace(/\.?$/, '.')} ${there}`, again: true };
  switch (request.answer?.state) {
    case undefined: return undefined;
    case 'answered': return undefined;
    case 'waiting': return { text: `${name}’s answer is not ready yet.`, again: true };
    case 'none': return request.target.route === 'claude'
      ? { text: 'Claude Code ended its turn with no words for Sidelit to show. Anything it did is in its terminal.', again: false }
      : { text: 'Pi left no answer for Sidelit to show. Anything it said is in Pi.', again: false };
    case 'joined': return { text: `Claude Code took this request into a turn that was already running, so its answer is not this request’s alone. ${there}`, again: false };
    case 'failed': return { text: `Claude Code’s turn ended on an error. ${there}`, again: false };
    case 'interrupted': return { text: `Claude Code’s turn was stopped, or another began, before it said it ended. ${there}`, again: false };
    // Said without a reason: the hook may have ended, or a hand-over between its waiters may have failed.
    case 'gone': return { text: 'Claude Code’s hook no longer holds this answer; it is in the terminal.', again: false };
    case 'older': return { text: ANSWERS_IN_PI, again: false };
    case 'hostOlder': return { text: `The Sidelit host on ${request.target.machine ?? 'that machine'} is older than this needs to bring Pi’s answer here, so answers appear in Pi there. Run the install line there again, ${THEN_STOP}`, again: false };
  }
}

export interface SentLine { kind: RequestKind; text: string }

/** A sent request's state as one phrase. A turn that ended says it was not checked; nothing says it worked. */
export function sentLine(request: Pick<SentRequest, 'sending' | 'ack' | 'error' | 'seen' | 'lost' | 'restored'> & { target?: Pick<AgentTarget, 'route'> }): SentLine {
  const kind = requestKind(request as SentRequest);
  // Read back after a restart: only how far it had got when Sidelit closed.
  if (request.restored) return { kind, text: kind === 'finished' ? TURN_ENDED : kind === 'failed' ? 'Delivery failed' : 'Closed before it ended' };
  if (request.sending) return { kind, text: 'Sending…' };
  const ack = request.ack;
  if (kind === 'unread' || kind === 'finished') return { kind, text: TURN_ENDED };
  // A pane says only what Rex can confirm: the text was typed, a turn started, or the pane asks something. None of
  // these is tied to the request.
  // Claude Code says only what its hooks showed: the hook took it, a turn started with it, or that turn ended.
  if (request.target?.route === 'claude') {
    if (ack && request.lost) return { kind, text: 'Taken by Claude Code’s hook, no longer followed' };
    if (kind === 'waiting' && ack) return { kind, text: ack.status === 'started' ? 'Claude Code started a turn with it' : 'Claude Code’s hook took it' };
    if (kind === 'failed') return { kind, text: 'Not sent' };
    if (kind === 'uncertain') return { kind, text: 'May have reached Claude Code' };
  }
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

/** The Send button for Notes: the count is in it, and who it goes to once a destination is chosen. */
export function notesSendLabel(count: number, state: { busy: boolean; attempted: boolean; delivered: boolean }, agent?: 'Pi' | 'Claude Code'): string {
  if (state.busy) return 'Working…';
  if (state.delivered) return 'Sent';
  if (state.attempted) return 'Retry batch';
  const to = agent ? ` to ${agent}` : '';
  return count > 0 ? `Send ${count}${to}` : `Send${to}`;
}

/** What Notes says of a batch sent to Claude Code through its hook: only what the hooks showed, never that it worked,
 * and that a batch has no answer of its own in Sidelit. */
export function claudeNotesLine(ack: { status: string } | undefined, lost?: string): string {
  if (!ack) return lost
    ? `May have reached Claude Code. Sidelit can no longer check it: ${lost.replace(/\.?$/, '.')} The batch is not sent again; look in Claude Code’s terminal.`
    : 'May have reached Claude Code. Check the receipt; the batch is not sent again.';
  const said = ack.status === 'settled' ? TURN_ENDED + '.' : ack.status === 'started' ? 'Claude Code started a turn with it.' : 'Claude Code’s hook took the batch.';
  const followed = lost ? ` Sidelit can no longer follow it: ${lost.replace(/\.?$/, '.')}` : '';
  return `${said}${followed} Anything it said is in its terminal.`;
}

/** A heading names the project only when notes come from more than one, so it is never the only way to tell them apart. */
export const showProjectHeadings = (groups: ReadonlyArray<readonly [string, unknown]>) => groups.length > 1;

/** The text of a Notes row's state. A turn that ended says it was not checked. */
export function noteStatus(locked: boolean, ack: { status: string } | undefined): string {
  if (!locked) return 'Unsent';
  if (!ack) return 'Delivery unconfirmed';
  // Claude Code's hook: taken, a turn started with it, or that turn ended.
  if (ack.status === 'taken') return 'Taken by the hook';
  if (ack.status === 'started') return 'Turn started';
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
