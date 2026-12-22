import { useLayoutEffect, useMemo } from "react";
import { resolveAnchors, type ScorroAnchor, type ScorroDocument, type ScorroMatch } from "@sidelit/scorro";
import { blocksOf } from "./surface";
import { passageParts } from "./passage";
import type { ReadingNote } from "./memory";

export function useMarks(doc: ScorroDocument, article: HTMLElement, highlights: ScorroAnchor[], notes: ReadingNote[], draft?: ScorroAnchor) {
  const resolved = useMemo(() => {
    const anchors = [...highlights];
    for (const q of notes) {
      anchors.push(q.passage);
      if (q.answer) anchors.push(q.answer);
    }
    if (draft) anchors.push(draft);
    const resolutions = resolveAnchors(doc, anchors);
    const blocks = blocksOf(article);
    const located = new Map<ScorroAnchor, ReturnType<typeof passageParts> & ScorroMatch>();
    const candidates = new Map<ScorroAnchor, ScorroMatch>();
    anchors.forEach((anchor, i) => {
      const result = resolutions[i];
      // A modified or ambiguous passage still belongs in Contents, never on a guessed block.
      if (result.status === "modified") candidates.set(anchor, result.candidate);
      // The draft can be repaired but should not paint the page until kept.
      if (anchor === draft) return;
      if (!("match" in result)) return;
      const { match } = result;
      const element = blocks[match.block];
      if (element instanceof HTMLElement)
        located.set(anchor, { ...match, ...passageParts(doc, match, element) });
    });
    return { marks: located, candidates, draftLocated: !!draft && "match" in resolutions.at(-1)! };
  }, [article, doc, highlights, notes, draft]);

  const { marks } = resolved;
  useLayoutEffect(() => {
    if (!marks.size) return;
    const highlighted = new Set(highlights);
    const blocks = blocksOf(article);
    const canPaint = typeof Highlight !== "undefined" && CSS.highlights;
    const fill = canPaint ? new Highlight() : undefined;
    const underline = canPaint ? new Highlight() : undefined;
    const cleanup: (() => void)[] = [];
    function decorate(element: Element, name: string) {
      element.classList.add(name);
      cleanup.push(() => element.classList.remove(name));
    }
    for (const [anchor, { block, ranges, formulas }] of marks) {
      const isHighlight = highlighted.has(anchor);
      const paint = isHighlight ? fill : underline;
      for (const range of ranges) paint?.add(range);
      if (isHighlight && paint && ranges.length) decorate(blocks[block], "sc-highlight-range");
      for (const formula of formulas) decorate(formula, "sc-marked-formula");
      if (!isHighlight || !paint || !(ranges.length || formulas.length)) decorate(blocks[block], "question-mark");
    }
    function register(key: string, paint?: Highlight) {
      if (!paint?.size) return;
      CSS.highlights.set(key, paint);
      cleanup.push(() => { if (CSS.highlights.get(key) === paint) CSS.highlights.delete(key); });
    }
    register("scorro-highlights", fill);
    register("scorro-notes", underline);
    return () => cleanup.forEach(remove => remove());
  }, [article, highlights, marks]);
  return resolved;
}
