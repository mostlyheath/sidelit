import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { ScorroAnchor } from "@sidelit/scorro";
import type { ReadingNote } from "./memory";
import { blocksOf } from "./surface";
import type { useMarks } from "./marks";

interface Group {
  top: number;
  left: number;
  width: number;
  notes: ReadingNote[];
  answer: boolean;
}

interface Props {
  article: HTMLElement;
  notes: ReadingNote[];
  marks: ReturnType<typeof useMarks>["marks"];
  show: (notes: ReadingNote[]) => void;
}

export function MarginMarks({ article, notes, marks, show }: Props) {
  const pane = article.parentElement!;
  const [groups, setGroups] = useState<Group[]>([]);
  useLayoutEffect(() => {
    // Keep controls outside the article so they cannot become selected text.
    // Only measure marked blocks near the viewport. Querying every range
    // across a large report would force layout of deferred sections.
    const blocks = blocksOf(article);
    type Pin = { target: Range | Element; note: ReadingNote; answer: boolean };
    const pins = new Map<Element, Pin[]>();
    function add(anchor: ScorroAnchor, note: ReadingNote) {
      const mark = marks.get(anchor);
      if (!mark) return;
      const el = blocks[mark.block];
      const list = pins.get(el) ?? [];
      list.push({ target: mark.ranges[0] ?? mark.formulas[0] ?? el, note, answer: anchor === note.answer });
      pins.set(el, list);
    }
    for (const note of notes) {
      add(note.passage, note);
      if (note.answer) add(note.answer, note);
    }
    if (!pins.size) { setGroups([]); return; }
    let frame = 0;
    const visible = new Set<Element>();
    function layout() {
      frame = 0;
      const view = pane.getBoundingClientRect();
      const edge = article.getBoundingClientRect().right - view.left;
      const width = Math.min(44, Math.floor(pane.clientWidth - edge));
      const left = edge + Math.min(5, pane.clientWidth - edge - width);
      const near = [...visible].flatMap(el => pins.get(el)!.map(pin => {
        const line = pin.target.getClientRects()[0];
        const center = line ? line.top + Math.min(line.height, 34) / 2 : el.getBoundingClientRect().top;
        return { ...pin, top: Math.round(center - view.top + pane.scrollTop - 22) };
      })).sort((a, b) => a.top - b.top);
      const next: Group[] = [];
      for (const { note, answer, top } of near) {
        const prev = next.at(-1);
        if (prev && top - prev.top < 44) {
          if (!prev.notes.includes(note)) prev.notes.push(note);
        } else next.push({ left, width, top, notes: [note], answer });
      }
      setGroups(width >= 16 ? next : []);
    }
    function schedule() { if (!frame) frame = requestAnimationFrame(layout); }
    const visibility = new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) {
        if (isIntersecting) visible.add(target);
        else visible.delete(target);
      }
      schedule();
    }, { root: pane, rootMargin: "100px 0px" });
    for (const el of pins.keys()) visibility.observe(el);
    const size = new ResizeObserver(schedule);
    size.observe(article);
    size.observe(pane);
    return () => {
      visibility.disconnect();
      size.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [article, marks, notes, pane]);

  return createPortal(groups.map(({ top, left, width, notes, answer }) => {
    const first = notes[0];
    const many = notes.length > 1;
    const resolved = !!(first.answer || first.linkedAnswer);
    const kind = many ? notes.length + " notes" : answer ? "linked answer" : first.kind;
    return <button key={JSON.stringify([first.id, answer])} className="sc-pin"
      style={{ top, left, width }} data-resolved={!many && resolved || undefined}
      aria-label={"Open " + kind + " in margin"} aria-description={first.text} title={first.text}
      onClick={() => show(notes)}>
      <span aria-hidden="true">{many ? notes.length : first.kind === "thought" ? "✎" : resolved ? "✓" : "?"}</span>
    </button>;
  }), pane);
}
