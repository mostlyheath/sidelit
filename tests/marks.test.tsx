// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { Document } from '../src/documents';
import { MARKS, Mark, documentKind } from '../src/marks';
import { mostUrgent, requestKind, type SentRequest } from '../src/requests';
import { NOT_STARTED } from '../src/review';

const shell = readFileSync('src/style.css', 'utf8');
const snap = (text: string) => ({ text, hash: text, modified: 0 } as any);
const doc = (over: Partial<Document> = {}): Document => ({ path: '/a.md', format: 'markdown', text: 'a', disk: snap('a'), revision: 0, mode: 'rendered', saving: false, notice: '', ...over });
const request = (over: Partial<SentRequest> = {}) => ({ sending: false, checking: false, error: '', ...over } as SentRequest);
let root: Root | undefined;
afterEach(async () => { await act(async () => root?.unmount()); document.body.replaceChildren(); root = undefined; });

describe('document states', () => {
  it('gives each state one kind, the most pressing first', () => {
    expect(documentKind(doc())).toBeUndefined();
    expect(documentKind(doc({ text: 'b' }))).toBe('unsaved');
    expect(documentKind(doc({ review: snap('old') }))).toBe('review');
    expect(documentKind(doc({ text: 'b', review: snap('old') }))).toBe('unsaved');
    expect(documentKind(doc({ text: 'b', pending: { snapshot: snap('c'), error: null } }))).toBe('disk');
    expect(documentKind(doc({ pending: { snapshot: null, error: 'gone' } }))).toBe('unavailable');
    expect(documentKind(doc({ text: 'b', pending: { snapshot: snap('c'), error: null, conflict: true } }))).toBe('conflict');
  });
  it('keeps Conflict, Changed on disk and File unavailable apart', () => {
    const refused = { snapshot: snap('c'), error: null, conflict: true };
    // A failed read after a refused save is File unavailable, never Conflict.
    expect(documentKind(doc({ text: 'b', pending: { snapshot: null, error: 'gone', conflict: true } }))).toBe('unavailable');
    // The flag alone is not enough: the disk must still differ and the draft still have something to lose.
    expect(documentKind(doc({ text: 'b', pending: { ...refused, snapshot: snap('a') } }))).not.toBe('conflict');
    expect(documentKind(doc({ pending: refused }))).toBe('disk');
  });
});

describe('request states', () => {
  it('tells waiting, unread, read, failed, and uncertain apart', () => {
    expect(requestKind(request({ sending: true }))).toBe('waiting');
    expect(requestKind(request({ ack: { status: 'accepted' } as any }))).toBe('waiting');
    expect(requestKind(request({ ack: { status: 'settled' } as any }))).toBe('unread');
    expect(requestKind(request({ ack: { status: 'settled' } as any, seen: true }))).toBe('finished');
    expect(requestKind(request({ error: NOT_STARTED }))).toBe('failed');
    expect(requestKind(request({ error: 'Lost connection' }))).toBe('uncertain');
  });
  it('shows the most urgent state where several share a place', () => {
    expect(mostUrgent(['waiting', 'draft'])).toBe('waiting');
    expect(mostUrgent(['unread', 'waiting'])).toBe('unread');
    expect(mostUrgent(['finished', 'uncertain', 'unread'])).toBe('uncertain');
    expect(mostUrgent([])).toBeUndefined();
    expect(mostUrgent(['finished'])).toBeUndefined();
  });
  it('never says a finished turn succeeded', () => {
    for (const kind of ['unread', 'finished'] as const) expect(MARKS[kind].word + (MARKS[kind].detail ?? '')).not.toMatch(/success(?!ed\.)|done|complete/i);
    // Nothing about a finished turn may take the success color.
    expect(MARKS.unread.tone).toBe('muted'); expect(MARKS.finished.tone).toBe('muted');
    expect(Object.values(MARKS).filter(spec => spec.tone === 'mint')).toEqual([]);
    expect(MARKS.unread.word).toBe('Turn ended, not checked');
    expect(MARKS.finished.word).toBe('Turn ended, not checked');
    expect(MARKS.unread.detail).toMatch(/has not checked whether the request succeeded/);
    expect(MARKS.finished.detail).toMatch(/has not checked whether the request succeeded/);
    // The mark is the same for a turn of Pi's, of Claude Code's, or in a pane, so its hover text names none of them.
    expect(MARKS.finished.detail).toBe('The agent’s turn ended. Sidelit has not checked whether the request succeeded.');
    expect(MARKS.unread.detail).toBe('The agent’s turn ended. Sidelit has not checked whether the request succeeded. Not yet read.');
  });
});

describe('marks', () => {
  it('draws every state from one component, with a word', async () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    await act(async () => root!.render(<>{(Object.keys(MARKS) as (keyof typeof MARKS)[]).map(kind => <Mark key={kind} kind={kind} word />)}</>));
    const lines = [...host.querySelectorAll('.mark-line')];
    expect(lines.map(line => line.textContent)).toEqual(Object.values(MARKS).map(spec => spec.word));
    expect(host.querySelectorAll('.mark-running').length).toBe(1);
    await act(async () => root!.render(<Mark kind="waiting" />));
    expect(host.querySelector('[role=img]')!.getAttribute('aria-label')).toBe('Waiting for Pi');
  });
  it('turns the running ring once in 0.9 seconds and holds it still under Reduce Motion', () => {
    expect(shell).toMatch(/\.mark-running \{[^}]*border-top-color: transparent;[^}]*animation: mark-turn 0\.9s linear infinite;/);
    expect(shell).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.mark-running \{ animation: none; \}/);
  });
  it('moves nothing else but Copy\'s word, once, for 0.2 seconds at most, and not under Reduce Motion', () => {
    // Stillwater for apps, rule 6: motion answers an action of the person, lasts 200 ms at most, and is skipped under Reduce Motion.
    const moving = [...shell.matchAll(/animation: (?!none)([^;]+);/g)].map(match => match[1]);
    expect(moving).toEqual(['mark-turn 0.9s linear infinite', 'copied-in 0.18s ease-out', 'copied-in 0.18s ease-out']);
    expect(shell).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.milkdown \.milkdown-code-block \.tools-button-group > \.copy-button\[data-copied\]::after, button\[data-copied\]:not\(\.copy-button\) \{ animation: none; \}/);
    // The sixth is the Blinking caret switch stopping the drawn caret's blink (SID-109), which moves nothing.
    expect([...shell.matchAll(/animation:/g)].length).toBe(6);
    expect([...shell.matchAll(/@keyframes/g)].length).toBe(2);
  });
  it('keeps the request button one width by reserving its mark slot', () => {
    expect(shell).toMatch(/\.mark-slot \{[^}]*width: 9px;/);
    expect(readFileSync('src/Toolbar.tsx', 'utf8')).toMatch(/<span>Request<\/span><span className="mark-slot">/);
  });
  it('keeps the selection tint, and draws changed words, matches and the current match apart', () => {
    expect(shell).toMatch(/::selection \{\s*background: var\(--selected\)/);
    expect(shell).toMatch(/\.sidelit-change-text \{ text-decoration: underline dotted/);
    expect(shell).not.toMatch(/\.sidelit-change-text \{[^}]*background/);
    expect(shell).toMatch(/\.sidelit-find \{ outline: 1\.5px solid/);
    expect(shell).not.toMatch(/\.sidelit-find \{[^}]*background/);
    expect(shell).toMatch(/\.sidelit-find\.active \{ background: var\(--accent\)/);
  });
  it('gives selected rows a fill and no edge, tabs and pressed segments the same fill and no line, and non-current change bars the secondary tone', () => {
    expect(shell).toMatch(/button\.tree-row\.selected \{[^}]*background: var\(--row-selected\)/);
    expect(shell).not.toMatch(/inset [1-9]px 0 0/);
    expect(shell).not.toMatch(/border-left: [2-9]px/);
    expect(shell).not.toMatch(/inset 0 -\d+px 0/);
    expect(shell).toMatch(/\.tab\.active \{[^}]*background: var\(--row-selected\)/);
    expect(shell).toMatch(/\.mode-switch \[aria-pressed="true"\],[^{]*\{[^}]*background: var\(--row-selected\)/);
    expect(shell).toMatch(/\.tool-active \{[^}]*background: var\(--row-selected\)/);
    expect(shell).toMatch(/\.feedback-heading \[aria-pressed="true"\] \{[^}]*background: var\(--row-selected\)/);
    expect(shell).toMatch(/\.doc-bar-switch button\[aria-pressed="true"\] \{[^}]*background: var\(--row-selected\)/);
    expect(shell).toMatch(/\.sidelit-change::before \{[^}]*background: var\(--muted\)/);
    expect(shell).toMatch(/\.source-change-bar \{ background: var\(--muted\)/);
  });
});
