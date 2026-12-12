import type { Document } from "./documents";
import { frontmatter, parseMarkdown, READ_LIMIT } from "./fidelity";
import type { Anchor } from "./reading";

// MDX shows both panes together.
export interface Spot { path: string; page?: Anchor; source?: Anchor }
const same = (a?: Anchor, b?: Anchor) => a?.block === b?.block && a?.offset === b?.offset;
interface Step { from?: Spot; to?: Spot }

// Keep the two ends of each jump. Between jumps the reader can scroll or even
// switch tabs, so the next departure need not be the last arrival.
export class Back {
  private past: Step[] = [];
  private future: Step[] = [];

  get canBack() { return this.past.some(step => step.from); }
  get canForward() { return this.future.some(step => step.to); }

  push(from: Spot, to: Spot) {
    if (from.path === to.path && same(from.page, to.page) && same(from.source, to.source)) return;
    this.future = [];
    this.past.push({ from, to });
    if (this.past.length > 50) this.past.shift();
  }

  back() {
    if (!this.canBack) return;
    while (this.past.length) {
      const step = this.past.pop()!;
      this.future.push(step);
      if (step.from) return step.from;
    }
  }

  forward() {
    if (!this.canForward) return;
    while (this.future.length) {
      const step = this.future.pop()!;
      this.past.push(step);
      if (step.to) return step.to;
    }
  }

  drop(path: string) {
    const keep = (step: Step) => {
      if (step.from?.path === path) delete step.from;
      if (step.to?.path === path) delete step.to;
      return step.from || step.to;
    };
    this.past = this.past.filter(keep);
    this.future = this.future.filter(keep);
  }
}

// Changing views is not a jump. If the reader did so, use the same Markdown
// block in the current editor instead of replacing that editor.
export function inView(spot: Spot, doc: Pick<Document, "format" | "mode" | "text">): Spot {
  const source = doc.mode === "source";
  if ((source ? spot.source : spot.page) || doc.format !== "markdown" || doc.text.length > READ_LIMIT) return spot;
  const { prefix, body } = frontmatter(doc.text);
  const first = prefix.split("\n").length - 1;
  const lines = parseMarkdown(body).children.filter(node => node.type !== "definition")
    .map(node => first + (node.position?.start.line ?? 1) - 1);
  const at = source ? spot.page : spot.source;
  if (!at) return spot;
  if (source) {
    const line = lines[at.block] ?? 0;
    return { ...spot, source: { block: line, offset: at.offset } };
  }
  let block = 0;
  while (lines[block + 1] <= at.block) block++;
  return { ...spot, page: { block, offset: at.offset } };
}
