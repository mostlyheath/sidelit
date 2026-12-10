// @vitest-environment happy-dom
// The budgets in docs/performance.md, held without being flaky. Timing on a shared machine is noisy, so a test here
// fails only when twice the input takes far more than twice the time (the fastest of a few runs each), or on a miss
// of several times a budget that is met today. A small miss never fails. `pnpm bench` records the numbers.
import { describe, expect, it } from 'vitest';
import { computeChanges } from '../src/changes';
import { changesBar } from '../src/ChangesBar';
import { sourceReason } from '../src/fidelity';
import { headings } from '../src/headings';
import { documentLinks, linkProblems } from '../src/links';
import { stepIndex } from '../src/stepping';
import { KIB, htmlDocument, markdownDocument, oneLineEdit, spreadEdits } from '../bench/document';
import { fastest } from '../bench/timing';

// Linear work takes four times as long on four times the input; quadratic work takes sixteen. Eight allows for noise.
const SCALING = 8;
// A budget met today fails only when missed by this much.
const WIDE = 5;

const small = markdownDocument(16 * KIB), large = markdownDocument(64 * KIB);
// Parsed trees are kept for the last few texts (src/fidelity.ts), so each run gets a text of its own: the same
// document with a different number of trailing blank lines, which changes no block.
const fresh = (text: string) => { let turn = 0; return () => text + '\n'.repeat(++turn % 4 + 1); };
// The two sizes take turns, so other work on the machine slows both alike; the fastest run of each is compared.
const scaling = (run: (text: () => string) => unknown, a = small, b = large) => {
  const one = fresh(a), other = fresh(b);
  let least = Infinity, most = Infinity;
  // Seven turns: with three, a busy runner put a linear outline past the bound on every try.
  for (let turn = 0; turn < 7; turn++) {
    least = Math.min(least, fastest(() => run(one), 1));
    most = Math.min(most, fastest(() => run(other), 1));
  }
  return most / least;
};

// Other test files run beside this one; a quadratic regression fails every try, a busy moment only one.
describe('scaling', { retry: 2, timeout: 30_000 }, () => {
  it('the outline of a Markdown document', () => {
    expect(scaling((text) => headings(text(), 'markdown'))).toBeLessThan(SCALING);
  });
  it('the outline of an HTML page, whose lines were once counted from the start for every heading (both under the 500-heading limit)', () => {
    expect(scaling((page) => headings(page(), 'html'), htmlDocument(120, 250), htmlDocument(480, 250))).toBeLessThan(SCALING);
  });
  it('change detection after typing pauses, against a kept baseline', () => {
    const edited = new Map([small, large].map((text) => [text, fresh(oneLineEdit(text))]));
    expect(scaling((text) => { const base = text().trimEnd() + '\n'; return computeChanges(base, edited.get(base)!(), 'markdown'); })).toBeLessThan(SCALING);
  });
  it('the fidelity gate', () => {
    expect(scaling((text) => sourceReason(text()))).toBeLessThan(SCALING);
  });
  it('Check Links', () => {
    expect(scaling((text) => { const own = text(); return linkProblems(documentLinks(own, 'markdown'), { text: own, format: 'markdown' }, []); })).toBeLessThan(SCALING);
  });
});

describe('budgets met today', { timeout: 30_000 }, () => {
  it('stepping through 200 changes takes well under a frame a step', () => {
    const text = markdownDocument(256 * KIB);
    const changes = computeChanges(text, spreadEdits(text, 200), 'markdown').changes;
    expect(changes).toHaveLength(200);
    const noop = () => {};
    const all = fastest(() => {
      let index = 0;
      for (let i = 0; i < 200; i++) {
        index = stepIndex(index, 1, changes.length, 1)!;
        changesBar({ changes, index, source: 'disk', unmapped: false, canUndo: false, onGo: noop, onRevert: noop, onUndo: noop, onCompare: noop, onDone: noop });
      }
    });
    expect(all / 200).toBeLessThan(16 * WIDE);
  });
  it('the outline of an HTML page with 500 headings', () => {
    const page = htmlDocument(500, 60);
    expect(fastest(() => headings(page, 'html'), 3)).toBeLessThan(100 * WIDE);
  });
});
