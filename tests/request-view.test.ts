import { describe, expect, it } from 'vitest';
import type { AgentTarget, DeliveryAck } from '../src/api';
import { LOOK_AT_THE_PANE } from '../src/requests';
import type { FeedbackMessage } from '../src/inspection';
import { claudeNotesLine, requestHere, notesHeading, contextLines, noteStatus, notesSendLabel, sentLine, sessionAddress, sessionChoice, sessionLine, sessionName, sessionOptions, showProjectHeadings, TURN_ENDED, answerLine, answerNotes, answerStatus, ANSWER_CUT, ANSWER_LATER, ANSWER_NOTE, ANSWERS_IN_PANE, ANSWERS_IN_PI } from '../src/request-view';

const target = (id: string, extra: Partial<AgentTarget> = {}): AgentTarget => ({ id, label: 'Pi', projectRoot: '/work/sidelit', connected: true, busy: false, ...extra });
const message = (extra: Partial<FeedbackMessage['document']> = {}, selection: Partial<FeedbackMessage['selection']> = {}): FeedbackMessage => ({
  id: 'r', source: 'sidelit', intent: 'edit', instruction: '', document: { path: '/work/sidelit/doc.md', format: 'markdown', revision: 0, ...extra }, selection: { type: 'text', text: 'x', ...selection } });

describe('which session control shows', () => {
  it('is a line for one connected session that is chosen', () => {
    const one = target('a');
    expect(sessionChoice([one], 'a', false, false)).toEqual({ kind: 'line', target: one });
  });
  it('is the picker for several sessions, a choice not made, or a choice that is gone', () => {
    expect(sessionChoice([target('a'), target('b')], 'a', false, false)).toEqual({ kind: 'picker' });
    expect(sessionChoice([target('a')], '', false, false)).toEqual({ kind: 'picker' });
    expect(sessionChoice([], 'a', false, false)).toEqual({ kind: 'picker' });
    expect(sessionChoice([target('a', { connected: false })], 'a', false, false)).toEqual({ kind: 'picker' });
  });
  it('is the picker while the list loads and once the person asked for it', () => {
    expect(sessionChoice([target('a')], 'a', true, false)).toEqual({ kind: 'picker' });
    expect(sessionChoice([target('a')], 'a', false, true)).toEqual({ kind: 'picker' });
  });
  it('is nothing when no session is connected and none was chosen', () => {
    expect(sessionChoice([], '', false, false)).toEqual({ kind: 'none' });
    expect(sessionChoice([target('a', { connected: false })], '', false, false)).toEqual({ kind: 'none' });
  });
});

describe('session names', () => {
  it('reads "to Pi · project", without repeating a project the label already holds', () => {
    expect(sessionLine(target('a'), [target('a')], false)).toBe('to Pi · sidelit');
    expect(sessionLine(target('a', { label: 'pi · sidelit' }), [], false)).toBe('to pi · sidelit');
  });
  it('says when the one session is busy', () => {
    expect(sessionLine(target('a', { busy: true }), [], false)).toBe('to Pi · sidelit · busy');
  });
  it('shows the relative folder and local start time in both pickers and on the one-session line', () => {
    const at = new Date(2023, 5, 21, 21, 14);
    const when = at.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    const hook = target('claude-1', { label: 'Claude Code', route: 'claude', turnStartedAt: at.getTime() / 1000, projectRoot: '/work/site/docs/api' });
    const text = 'Claude Code hook · docs/api · last turn started ' + when;
    for (const notes of [true, false]) {
      expect(sessionOptions([hook], false, '/work/site', notes)[0]).toEqual({ target: hook, text, title: hook.projectRoot });
    }
    expect(sessionLine(hook, [hook], false, '/work/site')).toBe('to ' + text);
    expect(sessionAddress(hook, [hook], false)).toBe('to Claude Code · api');
    const open = { ...hook, busy: true, why: 'It may be working, so nothing was sent.' };
    expect(sessionOptions([open], false, hook.projectRoot)[0]).toMatchObject({
      text: 'Claude Code hook · turn open since ' + when, title: hook.projectRoot + '\nIt may be working.',
    });
  });
  it('adds just enough of the id to separate rows that still read alike, including the same minute', () => {
    const a = target('hook-a1234', { label: 'Claude Code', route: 'claude', turnStartedAt: 1700000000 });
    const b = { ...a, id: 'hook-b1234', turnStartedAt: 1700000001 };
    const c = { ...a, id: 'hook-c1234', projectRoot: '/work/sidelit/docs' };
    const rows = sessionOptions([a, b, c], false, a.projectRoot);
    expect(rows[0].text).toMatch(/ · a1234$/);
    expect(rows[1].text).toMatch(/ · b1234$/);
    expect(rows[2].text).not.toContain('1234');
    expect(sessionOptions([target('aaaa'), target('bbbb')], false).map(row => row.text)).toEqual(['Pi · aaaa', 'Pi · bbbb']);
  });
  it('shows the Rex id with Request Details on, or when two sessions share a label', () => {
    const a = target('a', { blockId: 'block:00000000abcdef12' }), b = target('b', { blockId: 'block:00000000fedcba98' });
    expect(sessionName(a, [a], false)).toBe('Pi');
    expect(sessionName(a, [a], true)).toBe('Pi · Rex abcdef12');
    expect(sessionName(a, [a, b], false)).toBe('Pi · Rex abcdef12');
    expect(sessionName(a, [a, { ...b, label: 'Other' }], false)).toBe('Pi');
  });
});

describe('context lines', () => {
  it('lists the path, the selector, the source match, and the capture time, only for what exists', () => {
    const lines = contextLines(message({ capturedAt: '2026-12-03T10:00:00Z' }, { selector: 'main > p', sourceLine: 7 }), () => '10:00');
    expect(lines).toEqual([
      { key: 'path', text: '/work/sidelit/doc.md' }, { key: 'selector', text: 'main > p' },
      { key: 'match', text: 'Possible source line 7 · inferred text match' }, { key: 'captured', text: 'Captured 10:00' },
    ]);
    expect(contextLines(message()).map(line => line.key)).toEqual(['path']);
  });
});

describe('a sent request\'s state', () => {
  const base = { sending: false, error: '', seen: false };
  it('says a turn that ended was not checked, and never says it worked', () => {
    for (const seen of [false, true]) {
      const line = sentLine({ ...base, seen, ack: { id: 'r', status: 'settled', delivery: 'consumed' } });
      expect(line.text).toBe(TURN_ENDED);
      expect(line.text).not.toMatch(/success|done|complete|finished/i);
    }
  });
  it('names each stage before the turn ends', () => {
    const at = (status: 'received' | 'accepted', delivery: 'queued' | 'submitted' | 'consumed') => sentLine({ ...base, ack: { id: 'r', status, delivery } }).text;
    expect(at('received', 'queued')).toBe('Queued for Pi’s next turn');
    expect(at('received', 'submitted')).toBe('Received, waiting for Pi to accept');
    expect(at('accepted', 'consumed')).toBe('Pi is working on it');
    expect(sentLine({ ...base, sending: true }).text).toBe('Sending…');
  });
  it('says a failed or unconfirmed delivery plainly', () => {
    expect(sentLine({ ...base, error: 'Pi did not start this request. Check its model and login in Pi, then retry. The message stays the same.' }).text).toBe('Delivery failed');
    expect(sentLine({ ...base, error: 'Receipt lost' }).text).toBe('Delivery uncertain');
  });
});

describe('Notes words', () => {
  it('puts the count in the Send button', () => {
    const idle = { busy: false, attempted: false, delivered: false };
    // No agent is named until a destination is chosen.
    expect(notesSendLabel(0, idle)).toBe('Send');
    expect(notesSendLabel(3, idle)).toBe('Send 3');
    expect(notesSendLabel(0, idle, 'Pi')).toBe('Send to Pi');
    expect(notesSendLabel(3, idle, 'Pi')).toBe('Send 3 to Pi');
    expect(notesSendLabel(3, idle, 'Claude Code')).toBe('Send 3 to Claude Code');
    expect(notesSendLabel(3, { ...idle, attempted: true })).toBe('Retry batch');
    expect(notesSendLabel(3, { ...idle, attempted: true, delivered: true })).toBe('Sent');
    expect(notesSendLabel(3, { ...idle, busy: true })).toBe('Working…');
  });
  it('names the projects only when there is more than one', () => {
    expect(showProjectHeadings([['/a', []]])).toBe(false);
    expect(showProjectHeadings([['/a', []], ['/b', []]])).toBe(true);
  });
  it('words a row\'s state, and a turn that ended says it was not checked', () => {
    expect(noteStatus(false, undefined)).toBe('Unsent');
    expect(noteStatus(true, undefined)).toBe('Delivery unconfirmed');
    expect(noteStatus(true, { status: 'received' })).toBe('Received');
    expect(noteStatus(true, { status: 'accepted' })).toBe('Accepted');
    expect(noteStatus(true, { status: 'settled' })).toBe(TURN_ENDED);
    // Claude Code's hook: only what the hooks showed.
    expect(noteStatus(true, { status: 'taken' })).toBe('Taken by the hook');
    expect(noteStatus(true, { status: 'started' })).toBe('Turn started');
  });
  it('says of a batch to Claude Code only what its hooks showed, and that it has no answer here', () => {
    expect(notesSendLabel(2, { busy: false, attempted: false, delivered: false }, 'Claude Code')).toBe('Send 2 to Claude Code');
    expect(claudeNotesLine({ status: 'taken' })).toBe('Claude Code’s hook took the batch. Anything it said is in its terminal.');
    expect(claudeNotesLine({ status: 'started' })).toBe('Claude Code started a turn with it. Anything it said is in its terminal.');
    expect(claudeNotesLine({ status: 'settled' })).toBe(`${TURN_ENDED}. Anything it said is in its terminal.`);
    expect(claudeNotesLine(undefined)).toContain('not sent again');
    expect(claudeNotesLine({ status: 'taken' }, 'That Claude Code session has ended')).toContain('Sidelit can no longer follow it: That Claude Code session has ended.');
    for (const status of ['taken', 'started', 'settled']) expect(claudeNotesLine({ status })).not.toMatch(/success|succeeded|delivered|complete|answer/i);
  });
});

describe('a request is on screen', () => {
  it('is for the same open file or the same server page, and never when nothing is open', () => {
    expect(requestHere({ path: '/a.md' }, { path: '/a.md' })).toBe(true);
    expect(requestHere({ path: '/a.md' }, { path: '/b.md' })).toBe(false);
    expect(requestHere({ url: 'http://x/p' }, { serverUrl: 'http://x/p' })).toBe(true);
    expect(requestHere({ url: 'http://x/p' }, { serverUrl: 'http://x/q' })).toBe(false);
    // The server page closed and nothing is open: undefined is not equal to undefined.
    expect(requestHere({ url: 'http://x/p' }, {})).toBe(false);
    expect(requestHere({}, {})).toBe(false);
    // A file request while a server page is open is not here.
    expect(requestHere({ path: '/a.md' }, { path: '/a.md', serverUrl: 'http://x/p' })).toBe(false);
  });
});

describe('the notes heading', () => {
  it('shows the limit only within five of it', () => {
    expect(notesHeading(3, 20)).toBe('3');
    expect(notesHeading(14, 20)).toBe('14');
    expect(notesHeading(15, 20)).toBe('15/20');
    expect(notesHeading(20, 20)).toBe('20/20');
  });
  it('says for a pane only what Rex shows: typed, a turn started, a question, a turn ended', () => {
    const pane = { sending: false, error: '', seen: false, target: { route: 'pane' as const } };
    const at = (status: DeliveryAck['status']) => sentLine({ ...pane, ack: { id: 'r', status, delivery: 'pasted' } }).text;
    expect(at('typed')).toBe('Typed into the pane');
    expect(at('started')).toBe('A turn started in the pane');
    expect(at('waiting')).toBe('The pane is asking you something');
    expect(at('settled')).toBe(TURN_ENDED);
    expect(sentLine({ ...pane, error: 'It is working on a turn, so nothing was typed. Wait for it to finish.' })).toEqual({ kind: 'failed', text: 'Not typed' });
    expect(sentLine({ ...pane, error: LOOK_AT_THE_PANE })).toEqual({ kind: 'uncertain', text: 'May be in the pane' });
    expect(sentLine({ ...pane, lost: 'The pane closed.', ack: { id: 'r', status: 'typed', delivery: 'pasted' } }).text).toBe('Typed into the pane, no longer followed');
    for (const status of ['typed', 'started', 'waiting', 'settled'] as const) expect(at(status)).not.toMatch(/success|done|complete|finished|received|delivered/i);
  });
});

describe("where Pi's answer is said to be", () => {
  const ack = (status: DeliveryAck['status']): DeliveryAck => ({ id: 'r', status, delivery: 'consumed' });
  const sent = (intent: FeedbackMessage['intent'], extra: Partial<AgentTarget> = {}) => ({ context: { ...message(), intent }, target: target('a', extra) });
  it('is beside the state until the turn ends, and for a Change or a pane always', () => {
    expect(answerLine({ ...sent('explain', { answers: true }) })).toBeUndefined();
    expect(answerLine({ ...sent('explain', { answers: true }), ack: ack('accepted') })).toBe(ANSWER_LATER);
    // An extension from before answers: what it always said.
    expect(answerLine({ ...sent('review'), ack: ack('accepted') })).toBe(ANSWERS_IN_PI);
    expect(answerLine({ ...sent('edit', { answers: true }), ack: ack('settled') })).toBe(ANSWERS_IN_PI);
    expect(answerLine({ ...sent('explain', { route: 'pane' }), ack: ack('settled') })).toBe(ANSWERS_IN_PANE);
    // Once the turn ends, what shows is under the request.
    expect(answerLine({ ...sent('explain', { answers: true }), ack: ack('settled') })).toBeUndefined();
  });
  it('says plainly why there is none, and offers to ask again only when asking again could help', () => {
    const settled = { ...sent('explain', { answers: true }), ack: ack('settled') };
    expect(answerStatus({ ...sent('explain'), ack: ack('accepted') })).toBeUndefined();
    expect(answerStatus({ ...settled, answer: { state: 'answered', text: 'x' } })).toBeUndefined();
    expect(answerStatus({ ...settled, answering: true })).toEqual({ text: 'Getting Pi’s answer…', again: false });
    expect(answerStatus({ ...settled, answer: { state: 'waiting' } })).toMatchObject({ again: true });
    expect(answerStatus({ ...settled, answer: { state: 'none' } })).toMatchObject({ text: expect.stringContaining('is in Pi'), again: false });
    expect(answerStatus({ ...settled, answer: { state: 'older' } })).toEqual({ text: ANSWERS_IN_PI, again: false });
    expect(answerStatus({ ...sent('explain', { machine: 'arthur' }), ack: ack('settled'), answer: { state: 'hostOlder' } })?.text).toMatch(/^The Sidelit host on arthur is older/);
    expect(answerStatus({ ...settled, answerError: 'That Pi session is no longer connected' })).toEqual({ text: 'Sidelit could not get Pi’s answer: That Pi session is no longer connected. Anything Pi said is in Pi.', again: true });
    // Nothing here calls the answer right, and nothing asks for a reply.
    for (const words of [ANSWER_NOTE, ANSWER_CUT, ANSWER_LATER]) expect(words).not.toMatch(/success|correct|verified|reply to|answer back/i);
    expect(ANSWER_NOTE).toMatch(/not checked/);
    expect(ANSWER_NOTE).toMatch(/new request/);
  });
});

describe('what a request to Claude Code through its hook says', () => {
  const claude = target('claude-1', { label: 'Claude Code', route: 'claude', agent: 'claude', why: null, answers: true });
  const explain: FeedbackMessage = { ...message(), intent: 'explain' };
  const ack = (status: DeliveryAck['status']): DeliveryAck => ({ id: 'r', status, delivery: 'hook' });
  const base = { sending: false, error: '', target: claude };
  it('says only what its hooks showed, and never that it worked', () => {
    expect(sentLine({ ...base, ack: ack('taken') }).text).toBe('Claude Code’s hook took it');
    expect(sentLine({ ...base, ack: ack('started') }).text).toBe('Claude Code started a turn with it');
    expect(sentLine({ ...base, ack: ack('settled') }).text).toBe(TURN_ENDED);
    expect(sentLine({ ...base, ack: ack('started'), lost: 'That Claude Code session has ended.' }).text).toBe('Taken by Claude Code’s hook, no longer followed');
    expect(sentLine({ ...base, error: 'It started a turn, so nothing was sent.' }).text).toBe('Not sent');
    expect(sentLine({ ...base, error: 'Sidelit could not confirm that the hook took it.' }).text).toBe('May have reached Claude Code');
  });
  it('names Claude Code for the answer and says what became of a turn with none', () => {
    const settled = { context: explain, target: claude, ack: ack('settled') };
    expect(answerLine({ ...settled, ack: ack('started') })).toBe('Claude Code’s answer will show here when its turn ends.');
    expect(answerLine({ ...settled, context: message() , ack: ack('started') })).toBe('Answers appear in Claude Code.');
    // SID-42: a hook that gives no answers (an older one on another machine) keeps them in Claude Code, not in Pi.
    expect(answerLine({ ...settled, target: { ...claude, answers: false }, ack: ack('started') })).toBe('Answers appear in Claude Code.');
    expect(answerStatus({ ...settled, answering: true })?.text).toBe('Getting Claude Code’s answer…');
    for (const [state, words] of [['none', /no words/], ['joined', /already running/], ['failed', /on an error/], ['interrupted', /stopped, or another began/], ['gone', /^Claude Code’s hook no longer holds this answer; it is in the terminal\.$/]] as const) {
      const said = answerStatus({ ...settled, answer: { state } });
      expect(said?.text, state).toMatch(words);
      expect(said?.again, state).toBe(false);
      expect(said?.text, state).not.toMatch(/\bPi\b/);
    }
    expect(answerStatus({ ...settled, answer: { state: 'waiting' } })).toEqual({ text: 'Claude Code’s answer is not ready yet.', again: true });
    // None of the lines under its answer is Pi's.
    expect(Object.values(answerNotes(claude)).join(' ')).not.toMatch(/\bPi\b/);
    expect(answerNotes(claude).stopped).toBe('Claude Code’s turn stopped before it finished. This is the last thing it said.');
    expect(answerNotes(target('pi')).stopped).toBe('Pi’s turn stopped before it finished. This is the last thing it said.');
  });
});
