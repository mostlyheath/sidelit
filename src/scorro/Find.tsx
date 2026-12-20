import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { findMatches, SCORRO_QUERY_LIMIT, type ScorroDocument } from "@sidelit/scorro";
import { Icon } from "./Icon";
import { passageParts } from "./passage";
import { blocksOf, prepareDestination, scrollToMatch } from "./surface";

interface Props {
  doc: ScorroDocument;
  page: RefObject<HTMLElement | null>;
  remember: () => void;
  close: () => void;
}

function paintMatch(ranges: Range[]) {
  if (!ranges.length || typeof Highlight === "undefined" || !CSS.highlights) return;
  const highlight = new Highlight(...ranges);
  CSS.highlights.set("scorro-found", highlight);
  return () => {
    if (CSS.highlights.get("scorro-found") === highlight) CSS.highlights.delete("scorro-found");
  };
}

export function Find({ doc, page, remember, close }: Props) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const { matches, truncated, tooLong } = useMemo(() => findMatches(doc, query), [doc, query]);
  const count = matches.length;
  const advanced = useRef(false);
  function step(delta: number) {
    if (count) setIndex((index + count + delta) % count);
  }
  useLayoutEffect(() => {
    const match = matches[index];
    const element = match && blocksOf(page.current!)[match.block] as HTMLElement | undefined;
    if (!element) return;
    const { ranges, formulas } = passageParts(doc, match, element);
    const mark = paintMatch(ranges);
    for (const formula of formulas) formula.classList.add("sc-found");
    if (!mark && !formulas.length) element.classList.add("sc-found");
    // A Find session is one detour, including edits to the query and repeated Next.
    if (!advanced.current) remember();
    prepareDestination(page.current!, match.block);
    advanced.current = true;
    const view = page.current!.parentElement!;
    scrollToMatch(view, formulas[0] ?? element, ranges[0]);
    return () => {
      mark?.();
      element.classList.remove("sc-found");
      for (const formula of formulas) formula.classList.remove("sc-found");
    };
  }, [doc, matches, index, page, remember]);
  return <section role="search" className="sc-panel sc-find">
    <input aria-label="Find in document" aria-invalid={tooLong} placeholder="Find in document" autoFocus type="text" value={query}
      onChange={e => { setQuery(e.currentTarget.value); setIndex(0); }}
      onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); step(e.shiftKey ? -1 : 1); } }} />
    <span role="status">{tooLong ? `Too long (max ${SCORRO_QUERY_LIMIT})` :
      query && (count ? (index + 1) + " / " + count + (truncated ? "+" : "") : "No matches")}</span>
    <button aria-label="Previous match" disabled={!count} onClick={() => step(-1)}><Icon name="up" /></button>
    <button aria-label="Next match" disabled={!count} onClick={() => step(1)}><Icon name="down" /></button>
    <button aria-label="Close search" onClick={close}><Icon name="close" /></button>
  </section>;
}
