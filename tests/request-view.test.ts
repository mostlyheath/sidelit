import { describe, expect, it } from 'vitest';
import type { AgentTarget } from '../src/api';
import type { FeedbackMessage } from '../src/inspection';
import { requestHere, notesHeading, contextLines, noteStatus, notesSendLabel, sentLine, sessionChoice, sessionLine, sessionName, showProjectHeadings, TURN_ENDED } from '../src/request-view';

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
    expect(notesSendLabel(0, idle)).toBe('Send to Pi');
    expect(notesSendLabel(3, idle)).toBe('Send 3 to Pi');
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
});
