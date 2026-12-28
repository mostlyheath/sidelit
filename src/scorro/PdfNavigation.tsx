import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import { destination } from "./PdfLinks";
import { stepTo } from "../roving";
import { Icon } from "./Icon";

const maxMatches = 1000;
export type Match = { page: number; start: number; end: number };
type Results = { matches: Match[]; done: boolean; partial: boolean; hasText: boolean };
const empty: Results = { matches: [], done: false, partial: false, hasText: false };

// Keep offsets in the original selectable UTF-16 text. PDF.js puts line ends
// in <br> elements, so virtual spaces between lines consume no offsets.
export function findRuns(runs: Iterable<{str: string; hasEOL: boolean}>, query: string, page: number, limit: number) {
  const matches: Match[] = [];
  const needle = query.toLowerCase().trim().replace(/\s+/g, " ");
  let text = "";
  const offsets: number[] = [];
  let index = 0;
  let space = false;
  let hasText = false;
  let partial = false;
  for (const { str, hasEOL } of runs) {
    if (text.length + str.length > 500_000) { partial = true; break; }
    if (str.trim()) hasText = true;
    for (const char of str) {
      if (/\s/.test(char)) {
        if (!space) { text += " "; offsets.push(index); space = true; }
      } else {
        space = false;
        const lower = char.toLowerCase();
        text += lower;
        for (let i = 0; i < lower.length; i++) offsets.push(index);
      }
      index += char.length;
    }
    if (hasEOL && !space) { text += " "; offsets.push(index); space = true; }
  }
  offsets.push(index);
  if (needle) {
    // Lowercasing expands İ to i + dot. Unicode case folding also equates σ and ς.
    const literal = new RegExp(needle.replace(/[.*+?^{}$()|[\]\\]/g, "\\$&"), "giu");
    while (matches.length < limit) {
      const match = literal.exec(text);
      if (!match) break;
      // A match ending inside an expansion still selects the entire source character.
      let end = literal.lastIndex;
      while (end < text.length && offsets[end] === offsets[end - 1]) end++;
      matches.push({ page, start: offsets[match.index], end: offsets[end] });
    }
  }
  return { matches, hasText, partial };
}

export function passageRange(text: Element, match: Pick<Match, "start" | "end">) {
  const range = document.createRange();
  const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
  let offset = 0;
  let started = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const end = offset + node.textContent!.length;
    if (!started && end > match.start) {
      range.setStart(node, match.start - offset);
      started = true;
    }
    if (started && end >= match.end) {
      range.setEnd(node, match.end - offset);
      return range;
    }
    offset = end;
  }
}

export function drawPassage(paper: Element, range: Range, className: string) {
  const bounds = paper.getBoundingClientRect();
  return Array.from(range.getClientRects()).filter(rect => rect.width && rect.height).map(rect => {
    const mark = document.createElement("div");
    mark.className = className;
    mark.style.cssText = "left:" + (rect.left - bounds.left) + "px;top:" + (rect.top - bounds.top) +
      "px;width:" + rect.width + "px;height:" + rect.height + "px";
    paper.append(mark);
    return mark;
  });
}

export function PdfHighlight({ frame, match }: { frame: RefObject<HTMLElement | null>; match: Match }) {
  useLayoutEffect(() => {
    const root = frame.current!;
    let layer: HTMLElement | null = null;
    let marks: HTMLElement[] = [];
    function show() {
      const paper = root.querySelector<HTMLElement>('.pdf-page[data-page="' + match.page + '"]');
      const text = paper?.querySelector<HTMLElement>(".pdf-text");
      if (!paper || !text || text === layer) return;
      const range = passageRange(text, match);
      if (!range) return;
      marks.forEach(mark => mark.remove());
      layer = text;
      marks = drawPassage(paper, range, "pdf-hit");
      marks[0]?.scrollIntoView({ block: paper.closest(".pdf-continuous") ? "nearest" : "center", inline: "nearest" });
    }
    // Text can finish after raster, and zoom and page turns replace the layer.
    const observer = new MutationObserver(show);
    observer.observe(root, { subtree: true, childList: true });
    show();
    return () => { observer.disconnect(); marks.forEach(mark => mark.remove()); };
  }, [frame, match]);
  return null;
}

export interface FindControls { focus: () => void; step: (delta: number) => void }
export function PdfFind({ doc, controls, select, close, count }: {
  doc: PDFDocumentProxy; controls: RefObject<FindControls | null>;
  select: (match?: Match) => void; close: () => void; count?: (n: number) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const [results, setResults] = useState(empty);
  const { matches, done, partial, hasText } = results;
  const size = matches.length;
  function step(delta: number) {
    if (!size) return;
    const next = (index + delta + size) % size;
    setIndex(next);
    select({ ...matches[next] });
  }
  useLayoutEffect(() => {
    controls.current = { focus: () => input.current?.select(), step };
    return () => { controls.current = null; };
  });
  useEffect(() => { count?.(size); }, [count, size]);
  useEffect(() => {
    if (!query.trim()) return;
    let cancelled = false;
    async function search() {
      const found: Match[] = [];
      let partial = false;
      let hasText = false;
      for (let page = 1; page <= doc.numPages; page++) {
        if (cancelled) return;
        try {
          const source = await doc.getPage(page);
          if (cancelled) return;
          const content = await source.getTextContent();
          if (cancelled) return;
          const result = findRuns(content.items.filter(item => "str" in item), query, page, maxMatches - found.length);
          if (!found.length && result.matches.length) select(result.matches[0]);
          found.push(...result.matches);
          hasText ||= result.hasText;
          partial ||= result.partial;
          if (found.length >= maxMatches) break;
          if (result.matches.length) setResults({ matches: found.slice(), done: false, partial, hasText });
        } catch { partial = true; }
      }
      if (!cancelled) setResults({ matches: found, done: true, partial, hasText });
    }
    const timer = window.setTimeout(search, 180);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [doc, query, select]);
  const label = !query.trim() ? "" : size ? (index + 1) + " of " + size + (size === maxMatches ? "+" : "") :
    !done ? "Searching…" : !hasText && !partial ? "No searchable text" : "No matches";
  return <div className="pdf-find" role="search" aria-label="Find in PDF">
    <input ref={input} autoFocus aria-label="Find in PDF" placeholder="Find in PDF" value={query} maxLength={256}
      spellCheck={false} autoComplete="off" onChange={e => {
        setQuery(e.currentTarget.value); setIndex(0); setResults(empty); select();
      }} onKeyDown={e => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
      }} />
    <span role="status">{label}{partial ? " · Partial results" : ""}</span>
    <button aria-label="Previous match" title="Previous match" disabled={!size} onClick={() => step(-1)}><Icon name="up" /></button>
    <button aria-label="Next match" title="Next match" disabled={!size} onClick={() => step(1)}><Icon name="down" /></button>
    <button aria-label="Close Find" title="Close Find" onClick={close}><Icon name="close" /></button>
  </div>;
}

type Section = Awaited<ReturnType<PDFDocumentProxy["getOutline"]>>[number];
export function PdfContents({ doc, go, close }: { doc: PDFDocumentProxy; go: (page: number) => void; close: () => void }) {
  const [items, setItems] = useState<{ title: string; depth: number; dest: Section["dest"] }[]>();
  const [message, setMessage] = useState("");
  const sequence = useRef(0);
  useEffect(() => {
    let active = true;
    void doc.getOutline().then(outline => {
      if (!active) return;
      const list: NonNullable<typeof items> = [];
      function add(sections: Section[], depth: number) {
        for (const item of sections) {
          if (list.length === 1000) { setMessage("Showing the first 1,000 headings."); break; }
          const title = item.title.trim().slice(0, 250) || "Untitled section";
          // Accept internal destinations only. No links, file actions or scripts.
          list.push({ title, depth, dest: item.url || item.unsafeUrl ? null : item.dest });
          if (depth < 12 && item.items?.length) add(item.items, depth + 1);
        }
      }
      add(outline ?? [], 0);
      setItems(list);
    }).catch(() => { if (active) setMessage("Couldn’t load the outline."); });
    return () => { active = false; sequence.current++; };
  }, [doc]);
  async function visit(dest: Section["dest"]) {
    const ticket = ++sequence.current;
    try {
      const target = dest && await destination(doc, dest);
      if (ticket !== sequence.current) return;
      if (target) {
        go(target.page);
        close();
        return;
      }
    } catch { /* An invalid destination leaves this page visible. */ }
    if (ticket === sequence.current) setMessage("Couldn’t find that section.");
  }
  return <nav className="pdf-contents" aria-label="PDF outline" onKeyDown={event => {
    const buttons = Array.from(event.currentTarget.querySelectorAll("button:enabled"));
    const next = stepTo(event.key, buttons.indexOf(event.target as Element), buttons.length, "y");
    if (next !== undefined) {
      event.preventDefault();
      (buttons[next] as HTMLButtonElement).focus();
    }
  }}>
    <div>Contents<button autoFocus aria-label="Close contents" onClick={close}><Icon name="close" /></button></div>
    {message && <p role="status">{message}</p>}
    {!items && !message && <p role="status">Loading outline…</p>}
    {items?.length === 0 && <p>This PDF has no outline.</p>}
    {items?.map(({title, depth, dest}, i) =>
      <button key={i} disabled={!dest} style={{ paddingInlineStart: 12 + Math.min(depth, 5) * 14 }}
        onClick={() => void visit(dest)}>{title}</button>)}
  </nav>;
}
