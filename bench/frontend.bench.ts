// @vitest-environment happy-dom
// `pnpm bench`: the frontend's pure work on a generated 256 KiB Markdown document. Prints medians and the fastest
// runs; the budgets and recorded numbers are in docs/performance.md. Nothing here fails on time:
// tests/performance.test.ts holds the budgets, loosely.
import { afterAll, expect, it } from "vitest";
import { computeChanges, draftChanges } from "../src/changes";
import { changesBar } from "../src/ChangesBar";
import { sourceReason } from "../src/fidelity";
import { headings } from "../src/headings";
import { documentLinks, linkProblems, localLink } from "../src/links";
import { stepIndex } from "../src/stepping";
import { KIB, heavyRewrite, htmlDocument, markdownDocument, oneLineEdit, spreadEdits } from "./document";
import { measure, table, type Timing } from "./timing";

const text = markdownDocument();
const rows: { measure: string; timing: Timing; budget?: number }[] = [];
const record = (name: string, run: () => unknown, budget: number, runs = 9) => rows.push({ measure: name, timing: measure(run, runs, 2), budget });
// The app keeps parsed trees for the last few texts and a baseline's blocks (src/fidelity.ts, src/changes.ts), as a
// person's next keystroke never repeats a text. Each run here gets a text of its own: the same document with a
// different number of trailing blank lines, which changes no block.
const fresh = (text: string, count = 8) => { let turn = 0; return () => text + "\n".repeat(++turn % count + 1); };

afterAll(() => {
  process.stdout.write(`\n${text.length} characters, ${text.split("\n").length} lines\n\n${table(rows)}\n\n`);
});

it("change detection", () => {
  const edited = oneLineEdit(text), rewritten = heavyRewrite(text);
  expect(computeChanges(text, edited, "markdown").changes).toHaveLength(1);
  const typed = fresh(edited), base = fresh(text), again = fresh(rewritten);
  // Typing compares each new draft with a baseline whose blocks are kept.
  record("Changes after typing pauses, one-line edit", () => computeChanges(text, typed(), "markdown"), 100);
  // Opening a document with a saved baseline, or an external change, brings a baseline not seen before.
  record("Changes against a new baseline, one-line edit", () => computeChanges(base(), typed(), "markdown"), 250);
  record("Changes against a new baseline, heavily rewritten", () => computeChanges(base(), again(), "markdown"), 250);
  record("Unsaved-changes text for a request, one-line edit", () => draftChanges(text, typed(), "markdown"), 100);
});

it("the outline", () => {
  expect(headings(text, "markdown").length).toBeGreaterThan(50);
  const typed = fresh(text);
  record("Outline", () => headings(typed(), "markdown"), 100);
  const html = htmlDocument(500, 60);
  record(`Outline of an HTML page, 500 headings (${Math.round(html.length / 1024)} KiB)`, () => headings(html, "html"), 100);
});

// Over the size limit for Edit, Source reads lines for the marks and the outline (`readAs` in src/documents.ts).
it("documents in Source over the size limit for Edit", () => {
  const mib = markdownDocument(1024 * KIB, 1024);
  const parsed = fresh(mib);
  record("Outline, 1 MiB, parsed (what Source would cost without lines)", () => headings(parsed(), "markdown"), 100, 3);
  const outline = fresh(mib);
  record("Outline, 1 MiB, by lines", () => headings(outline(), "lines"), 100);
  for (const size of [1024, 8192]) {
    const big = size === 1024 ? mib : markdownDocument(size * KIB, size);
    const typed = fresh(oneLineEdit(big));
    expect(computeChanges(big, oneLineEdit(big), "lines").changes).toHaveLength(1);
    record(`Changes after typing pauses by lines, ${size / 1024} MiB`, () => computeChanges(big, typed(), "lines"), 100);
  }
});

it("stepping through 200 changes", () => {
  const changes = computeChanges(text, spreadEdits(text, 200), "markdown").changes;
  expect(changes).toHaveLength(200);
  const noop = () => {};
  record("Step through 200 changes (all 200 steps)", () => {
    let index = 0;
    for (let i = 0; i < 200; i++) {
      index = stepIndex(index, 1, changes.length, 1)!;
      changesBar({ changes, index, source: "disk", unmapped: false, canUndo: false, onGo: noop, onRevert: noop, onUndo: noop, onCompare: noop, onDone: noop });
    }
  }, 16, 15);
});

it("the fidelity gate", () => {
  expect(sourceReason(text)).toBeUndefined();
  const opened = fresh(text);
  record("Fidelity gate", () => sourceReason(opened()), 100);
});

it("Check Links", () => {
  const targets = [{ reference: "docs/guide.md#use", status: "document" as const, text: "# Guide\n\n## Use\n" }];
  const opened = fresh(text);
  const check = () => {
    const own = opened();
    const links = documentLinks(own, "markdown").filter((link) => localLink(link.reference));
    return linkProblems(links, { text: own, format: "markdown" }, targets);
  };
  expect(check().length).toBeGreaterThan(0);
  record("Check Links (its own work, not the file lookups)", check, 1000);
});
