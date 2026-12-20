import { useLayoutEffect, useMemo, useRef } from "react";
import { blockText, type ScorroHeading } from "@sidelit/scorro";
import type { ReadingState } from "./surface";

interface Props extends ReadingState {
  id: string;
  current: number;
  bookmarks: readonly number[];
  go: (block: number) => void;
}

// Headings are in source order. The first block may precede the first heading.
function sectionAt(headings: readonly ScorroHeading[], block: number) {
  let start = 0, end = headings.length;
  while (start < end) {
    const mid = (start + end) >>> 1;
    if (headings[mid].block <= block) start = mid + 1;
    else end = mid;
  }
  return start - 1;
}

export function Contents({ id, doc, stage, current, bookmarks, go }: Props) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const active = doc ? sectionAt(doc.headings, current) : -1;
  const ready = stage === "ready";

  // Only the location marker follows scroll. Keep the full keyboard-accessible list
  // intact without reconciling every heading and bookmark for each passing paragraph.
  useLayoutEffect(() => {
    const button = buttons.current[active];
    button?.setAttribute("aria-current", "location");
    return () => button?.removeAttribute("aria-current");
  }, [doc, active]);

  return useMemo(() => <nav id={id} aria-label="Contents" className="sc-sidebar">
    <h2>Contents</h2>
    {!ready && <p>{stage === "failed" ? "Contents unavailable" : "Indexing document…"}</p>}
    {ready && !doc?.headings.length && <p>No headings in this document.</p>}
    {doc?.headings.map((h, i) => <button className="sc-item" key={h.id} disabled={!ready}
      ref={button => { buttons.current[i] = button; }}
      style={{ paddingInlineStart: 12 + Math.min(h.depth - 1, 3) * 12 }}
      onClick={() => go(h.block)}>
      {h.title || "Untitled section"}</button>)}
    {doc && bookmarks.length > 0 && <><h3>Bookmarks</h3>
      {bookmarks.map(i => <button className="sc-item" key={i} onClick={() => go(i)}>
        {blockText(doc, i).slice(0, 84) || "Block " + (i + 1)}</button>)}
      <p>Bookmarks last until you close this reader.</p></>}
  </nav>, [id, doc, stage, ready, bookmarks, go]);
}
