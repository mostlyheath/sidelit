import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { findMatches, validMatch, SCORRO_QUERY_LIMIT, type ScorroDocument, type ScorroMatch } from "@sidelit/scorro";
import { Icon } from "./Icon";
import { passageParts } from "./passage";
import { blocksOf, prepareDestination, scrollToMatch } from "./surface";

interface Props {
  doc?: ScorroDocument;
  page: RefObject<HTMLElement | null>;
  remember: () => void;
  close: () => void;
}

const painted = new WeakMap<HTMLElement, Highlight>();

function paintMatch(element: HTMLElement, ranges: Range[]) {
  if (!ranges.length || typeof Highlight === "undefined" || !CSS.highlights) return;
  const highlight = new Highlight(...ranges);
  painted.set(element, highlight);
  element.classList.add("sc-find-range");
  CSS.highlights.set("scorro-found", highlight);
  return () => {
    // A temporary passage reveal can expire after a new Find in this block.
    if (painted.get(element) === highlight) {
      painted.delete(element);
      element.classList.remove("sc-find-range");
    }
    if (CSS.highlights.get("scorro-found") === highlight) CSS.highlights.delete("scorro-found");
  };
}

export function showMatch(doc: ScorroDocument, page: HTMLElement, match: ScorroMatch) {
  if (!validMatch(doc, match)) return () => {};
  prepareDestination(page, match.block);
  const element = blocksOf(page)[match.block] as HTMLElement;
  const { ranges, formulas } = passageParts(doc, match, element);
  const mark = paintMatch(element, ranges);
  for (const formula of formulas) formula.classList.add("sc-found");
  if (!mark && !formulas.length) element.classList.add("sc-found");
  scrollToMatch(page.parentElement!, formulas[0] ?? element, ranges[0]);
  return () => {
    mark?.();
    element.classList.remove("sc-found");
    for (const formula of formulas) formula.classList.remove("sc-found");
  };
}

export function Find({ doc, page, remember, close }: Props) {
  const [query, setQuery] = useState("");
  const [selected, setIndex] = useState(0);
  const { matches, truncated, tooLong } = useMemo(() => doc ? findMatches(doc, query) : { matches: [], truncated: false }, [doc, query]);
  const count = matches.length;
  const index = Math.min(selected, Math.max(0, count - 1));
  useLayoutEffect(() => {
    if (doc && selected !== index) setIndex(index);
  }, [doc, selected, index]);
  const advanced = useRef(false);
  function step(delta: number) {
    if (count) setIndex((index + count + delta) % count);
  }
  useLayoutEffect(() => {
    const match = matches[index];
    if (!doc || !match) return;
    // A Find session is one detour, including edits to the query and repeated Next.
    if (!advanced.current) remember();
    advanced.current = true;
    return showMatch(doc, page.current!, match);
  }, [doc, matches, index, page, remember]);
  return <section role="search" className="sc-panel sc-find">
    <input aria-label="Find in document" aria-invalid={tooLong} placeholder="Find in document" autoFocus type="text" value={query}
      onChange={e => { setQuery(e.currentTarget.value); setIndex(0); }}
      onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); step(e.shiftKey ? -1 : 1); } }} />
    <span role="status">{!doc ? "Indexing…" : tooLong ? `Too long (max ${SCORRO_QUERY_LIMIT})` :
      query && (count ? (index + 1) + " / " + count + (truncated ? "+" : "") : "No matches")}</span>
    <button aria-label="Previous match" disabled={!count} onClick={() => step(-1)}><Icon name="up" /></button>
    <button aria-label="Next match" disabled={!count} onClick={() => step(1)}><Icon name="down" /></button>
    <button aria-label="Close search" onClick={close}><Icon name="close" /></button>
  </section>;
}
