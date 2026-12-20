import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { findMatches, SCORRO_QUERY_LIMIT, type ScorroDocument } from "@sidelit/scorro";
import { Icon } from "./Icon";
import { blocksOf, prepareDestination } from "./surface";

interface Props {
  doc: ScorroDocument;
  page: RefObject<HTMLElement | null>;
  remember: () => void;
  close: () => void;
}

// Where text runs differ from the Markdown (math, lists, footnotes), mark the whole block.
function paintMatch(element: HTMLElement, start: number, end: number, needle: string) {
  if (typeof Highlight === "undefined" || !CSS.highlights ||
    element.textContent?.slice(start, end).toLowerCase() !== needle.toLowerCase()) return;
  const nodes = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const range = new Range();
  let offset = 0;
  while (nodes.nextNode()) {
    const text = nodes.currentNode as Text;
    const next = offset + text.length;
    if (start >= offset && start < next) range.setStart(text, start - offset);
    if (end <= next) {
      range.setEnd(text, end - offset);
      const highlight = new Highlight(range);
      CSS.highlights.set("scorro-found", highlight);
      return { range, dispose: () => {
        if (CSS.highlights.get("scorro-found") === highlight) CSS.highlights.delete("scorro-found");
      } };
    }
    offset = next;
  }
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
    const mark = paintMatch(element, match.start, match.end, query.trim());
    if (!mark) element.classList.add("sc-found");
    // A Find session is one detour, including edits to the query and repeated Next.
    if (!advanced.current) remember();
    prepareDestination(page.current!, match.block);
    advanced.current = true;
    const view = page.current!.parentElement!;
    const box = (mark?.range ?? element).getBoundingClientRect();
    view.scrollTop += box.top - view.getBoundingClientRect().top - Math.min(140, view.clientHeight / 3);
    return () => { mark?.dispose(); element.classList.remove("sc-found"); };
  }, [matches, index, query, page, remember]);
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
