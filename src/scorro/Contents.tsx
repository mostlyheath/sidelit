import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import type { ScorroHeading } from "@sidelit/scorro";
import { Icon } from "./Icon";
import { stepTo } from "../roving";
import type { BookmarkLocation } from "./bookmarks";
import type { ReadingBookmark } from "./memory";
import type { Place, ReadingState } from "./surface";
import "./contents.css";

interface Props extends ReadingState {
  id: string;
  current: number;
  bookmarks: readonly BookmarkLocation[];
  removeBookmark: (item: ReadingBookmark) => void;
  goBookmark: (spot: Place) => void;
  lifetime: "tab" | "page" | "saved";
  marks?: ReactNode;
  go: (block: number) => void;
}

// Headings are in source order. The first block may precede the first heading.
export function sectionAt(headings: readonly ScorroHeading[], block: number) {
  let start = 0, end = headings.length;
  while (start < end) {
    const mid = (start + end) >>> 1;
    if (headings[mid].block <= block) start = mid + 1;
    else end = mid;
  }
  return start - 1;
}

export function Contents({ id, doc, stage, navigable, current, bookmarks, removeBookmark, goBookmark, lifetime, marks, go }: Props) {
  const outline = useRef<HTMLDivElement>(null);
  const opened = useRef<Props["doc"]>(undefined);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const active = doc ? sectionAt(doc.headings, current) : -1;
  const ready = navigable || stage === "ready";
  const failed = stage === "failed";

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
      if (list && button) {
        const row = button.getBoundingClientRect(), view = list.getBoundingClientRect();
        if (row.bottom > view.bottom) list.scrollTop += row.top - view.top - (view.height - row.height) / 2;
      }
    }
    return () => button?.removeAttribute("aria-current");
  }, [doc, active, ready]);

  const sections = useMemo(() => {
    const parents: ScorroHeading[] = [];
    const digits = Math.max(2, String(doc?.headings.length ?? 0).length);
    const items = doc?.headings.map((h, i) => {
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
    }) ?? [];
    const groups = [];
    for (let i = 0; i < items.length; i += 32) {
      const rows = items.slice(i, i + 32);
      groups.push(<div key={i} className="sc-sections" style={{ containIntrinsicBlockSize: "auto " + rows.length * 44 + "px" }}>
        {rows}
      </div>);
    }
    return <div className="sc-outline" ref={outline} onKeyDown={e => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.nativeEvent.isComposing) return;
      const index = buttons.current.indexOf(e.target as HTMLButtonElement);
      if (index < 0) return;
      const to = stepTo(e.key, index, doc?.headings.length ?? 0, "y");
      if (to === undefined) return;
      e.preventDefault();
      e.stopPropagation();
      buttons.current[to]?.focus();
    }}>
      {!ready && <p>{failed ? "Contents unavailable" : "Indexing document…"}</p>}
      {ready && !doc?.headings.length && <p>No headings in this document.</p>}
      {groups}
    </div>;
  }, [doc, failed, ready, go]);

  // Give the opening frame to the visible rows. Leaving distant buttons
  // skipped indefinitely makes native Find lay out the entire outline.
  useEffect(() => {
    const groups = outline.current?.querySelectorAll<HTMLElement>(".sc-sections") ?? [];
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    if (!ready || groups.length < 2 || (memory !== undefined && memory <= 4) ||
        !matchMedia("(min-width: 760px) and (pointer: fine)").matches) return;
    let index = 0;
    function draw() {
      const limit = Math.min(index + 2, groups.length);
      while (index < limit) groups[index++].style.contentVisibility = "visible";
      if (index < groups.length) frame = requestAnimationFrame(draw);
    }
    let frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [sections, ready]);

  const saved = useMemo(() => doc && bookmarks.length > 0 &&
    <section aria-label="Bookmarks">
      <h3>Bookmarks</h3>
      {bookmarks.map(({ item, spot }, i) => {
        const { quote, path, kind, before, after } = item.passage;
        const heading = path.at(kind === "heading" ? -2 : -1);
        // A long-block excerpt may start inside a word. Keep the underlying
        // evidence intact, including the full quote when a bookmark is lost.
        const excerpt = before && spot && !/\s$/.test(before) ? quote.replace(/^\S{1,28}\s+/, "") : quote;
        return <div className="sc-bookmark" key={i}>
          <button className="sc-item" disabled={!ready || !spot} title={quote}
            aria-label={spot ? "Go to bookmark “" + quote + "”" : "Needs review, “" + quote + "”"}
            aria-description={heading} onClick={() => spot && goBookmark(spot)}>
            <Icon name="bookmark" />
            <span>
              {!spot ? <small>Needs review</small> : heading && <small>{heading}</small>}
              <span>{before && "…"}{excerpt}{after && "…"}</span>
            </span>
          </button>
          <button aria-label={"Remove bookmark “" + quote + "”"} title="Remove bookmark"
            disabled={!ready} onClick={e => {
              const row = e.currentTarget.parentElement!;
              // With index keys the next bookmark inherits this button.
              if (!row.nextElementSibling) {
                const focus = row.previousElementSibling?.querySelector<HTMLButtonElement>("button:last-child") ??
                  row.closest("nav")?.querySelector<HTMLHeadingElement>("h2");
                focus?.focus();
              }
              removeBookmark(item);
            }}><Icon name="close" /></button>
        </div>;
      })}
      {lifetime === "page" && <p>Bookmarks last until you switch files or close this page.</p>}
      {lifetime === "tab" && <p>Bookmarks last until you close the document tab.</p>}
    </section>, [doc, bookmarks, ready, goBookmark, removeBookmark, lifetime]);

  return <nav id={id} aria-label="Contents" className="sc-sidebar">
    <h2 tabIndex={-1}>Contents</h2>
    {sections}
    <div className="sc-saved">{saved}{marks}</div>
  </nav>;
}
