import { useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { blockText, type ScorroHeading } from "@sidelit/scorro";
import { Icon } from "./Icon";
import type { ReadingState } from "./surface";
import "./contents.css";

interface Props extends ReadingState {
  id: string;
  current: number;
  bookmarks: readonly number[];
  marks?: ReactNode;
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

export function Contents({ id, doc, stage, current, bookmarks, marks, go }: Props) {
  const outline = useRef<HTMLDivElement>(null);
  const opened = useRef<Props["doc"]>(undefined);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const active = doc ? sectionAt(doc.headings, current) : -1;
  const ready = stage === "ready";

  // Only the location marker follows scroll. Keep the full keyboard-accessible list
  // intact without reconciling every heading and bookmark for each passing paragraph.
  useLayoutEffect(() => {
    const button = buttons.current[active];
    button?.setAttribute("aria-current", "location");
    // Reveal the current section on opening, then leave the reader free to
    // browse the outline independently of the page.
    if (ready && opened.current !== doc) {
      opened.current = doc;
      const list = outline.current;
      if (list && button && button.offsetTop + button.offsetHeight > list.clientHeight) {
        list.scrollTop = button.offsetTop - (list.clientHeight - button.offsetHeight) / 2;
      }
    }
    return () => button?.removeAttribute("aria-current");
  }, [doc, active, ready]);

  const sections = useMemo(() => {
    const parents: ScorroHeading[] = [];
    const digits = Math.max(2, String(doc?.headings.length ?? 0).length);
    return <div className="sc-outline" ref={outline}>
      {!ready && <p>{stage === "failed" ? "Contents unavailable" : "Indexing document…"}</p>}
      {ready && !doc?.headings.length && <p>No headings in this document.</p>}
      {doc?.headings.map((h, i) => {
        // Only indent actual ancestors, even when a report skips heading levels.
        while (parents.length && parents.at(-1)!.depth >= h.depth) parents.pop();
        const parent = parents.at(-1)?.title;
        const indent = Math.min(parents.length, 3) * 12;
        parents.push(h);
        return <button className="sc-item" key={h.id} disabled={!ready}
          ref={button => { buttons.current[i] = button; }}
          aria-description={`Section ${i + 1}${parent ? " in " + parent.slice(0, 84) : ""}`}
          style={{ paddingInlineStart: 10 + indent }}
          onClick={() => go(h.block)}>
          <span className="sc-number" aria-hidden="true">{String(i + 1).padStart(digits, "0")}</span>
          {h.title || "Untitled section"}
        </button>;
      })}
    </div>;
  }, [doc, stage, ready, go]);

  const saved = useMemo(() => doc && bookmarks.length > 0 &&
    <section aria-label="Bookmarks">
      <h3>Bookmarks</h3>
      {bookmarks.map(i => <button className="sc-item" key={i} disabled={!ready} onClick={() => go(i)}>
        <Icon name="bookmark" />{blockText(doc, i).slice(0, 84) || "Block " + (i + 1)}
      </button>)}
      <p>Bookmarks last until you change or close this document.</p>
    </section>, [doc, bookmarks, ready, go]);

  return <nav id={id} aria-label="Contents" className="sc-sidebar">
    <h2>Contents</h2>
    {sections}
    <div className="sc-saved">{saved}{marks}</div>
  </nav>;
}
