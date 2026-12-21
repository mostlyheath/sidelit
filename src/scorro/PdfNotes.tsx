import { useEffect, useLayoutEffect, useReducer, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import type { ScorroAnchor } from "@sidelit/scorro";
import type { AnnotationFile } from "../annotations";
import type { Annotations, ReadingNote } from "./memory";
import { Icon } from "./Icon";
import { drawPassage, passageRange } from "./PdfNavigation";

// The text layer is a per-page UTF-16 stream. Never search the whole paper for
// the same words, even if a different file takes the original path.
function anchor(id: string, revision: string, page: number, text?: string, start = 0, end = 0): ScorroAnchor {
  const quote = text === undefined ? "Page " + page : text.slice(start, end);
  end = start + quote.length;
  return {
    version: 1, id, revision, kind: text === undefined ? "pdf-page" : "pdf-text", path: [],
    quote, source: quote, repeated: !!text && text.indexOf(quote) !== text.lastIndexOf(quote),
    match: { block: page - 1, start, end }, ranges: [{ start, end }],
    before: text?.slice(Math.max(0, start - 64), start).replace(/^[\uDC00-\uDFFF]/, "") ?? "",
    after: text?.slice(end, end + 64).replace(/[\uD800-\uDBFF]$/, "") ?? "",
  };
}

function capture(root: HTMLElement, id: string, revision: string) {
  const selection = document.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return;
  const range = selection.getRangeAt(0);
  const node = range.commonAncestorContainer;
  const layer = (node instanceof Element ? node : node.parentElement)?.closest(".pdf-text");
  if (!layer || !root.contains(layer)) return;
  const page = Number(layer.closest<HTMLElement>(".pdf-page")?.dataset.page);
  const quote = range.toString();
  if (!page || !quote.trim() || quote.length > 4096 || /^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(quote)) return;
  const prefix = document.createRange();
  prefix.selectNodeContents(layer);
  prefix.setEnd(range.startContainer, range.startOffset);
  const start = prefix.toString().length;
  const end = start + quote.length;
  const text = layer.textContent ?? "";
  if (end > 4 * 1024 * 1024 || text.slice(start, end) !== quote) return;
  const rect = range.getBoundingClientRect();
  const bounds = root.getBoundingClientRect();
  const top = rect.top - bounds.top;
  return {
    passage: anchor(id, revision, page, text, start, end), layer,
    x: rect.left - bounds.left + rect.width / 2,
    y: Math.max(4, Math.min(bounds.height - 60, top > 62 ? top - 58 : rect.bottom - bounds.top + 6)),
  };
}

function same(a: ScorroAnchor, b: ScorroAnchor) {
  return a.revision === b.revision && a.match.block === b.match.block && a.kind === b.kind &&
    a.match.start === b.match.start && a.quote === b.quote;
}

type Frame = RefObject<HTMLElement | null>;
function useMarks(frame: Frame, revision: string, highlights: ScorroAnchor[], notes: ReadingNote[], target?: ScorroAnchor) {
  const pending = useRef<ScorroAnchor>(undefined);
  useLayoutEffect(() => { pending.current = target; }, [target]);
  useLayoutEffect(() => {
    if (!highlights.length && !notes.length) return;
    const root = frame.current!;
    const pages = new Map<number, ScorroAnchor[]>();
    for (const a of [...highlights, ...notes.map(note => note.passage)]) {
      if (a.kind !== "pdf-text" || a.revision !== revision) continue;
      const page = a.match.block + 1;
      const list = pages.get(page) ?? [];
      if (!list.some(item => same(item, a))) list.push(a);
      pages.set(page, list);
    }
    // Only retain the current page layers. A zoom can replace the text
    // without changing the page, and a cached layer can be reinserted.
    const painted = new WeakMap<Element, Element>();
    function draw() {
      for (const paper of root.querySelectorAll<HTMLElement>(".pdf-page")) {
        const list = pages.get(Number(paper.dataset.page));
        const text = paper.querySelector(".pdf-text");
        if (!list || !text || (painted.get(paper) === text && paper.querySelector(".pdf-mark"))) continue;
        const content = text.textContent ?? "";
        const ranges = list.map(a => {
          const { start, end } = a.match;
          if (content.slice(start, end) !== a.quote || !content.slice(0, start).endsWith(a.before) ||
              !content.slice(end).startsWith(a.after)) return;
          return passageRange(text, a.match);
        });
        paper.querySelectorAll(".pdf-mark").forEach(el => el.remove());
        if (ranges.every(Boolean)) painted.set(paper, text);
        ranges.forEach((range, i) => {
          if (!range) return;
          const marks = drawPassage(paper, range, "pdf-mark");
          if (pending.current && same(pending.current, list[i]) && marks.length) {
            pending.current = undefined;
            marks[0].scrollIntoView({ block: "center", inline: "nearest" });
          }
        });
      }
    }
    const observer = new MutationObserver(records => {
      if (records.some(r => Array.from(r.addedNodes).some(node => !(node instanceof Element && node.matches(".pdf-mark, .pdf-hit"))))) draw();
    });
    observer.observe(root, { childList: true, subtree: true });
    draw();
    return () => { observer.disconnect(); root.querySelectorAll(".pdf-mark").forEach(el => el.remove()); };
  }, [frame, revision, highlights, notes, target]);
}

const empty: Annotations = { highlights: [], notes: [] };
type Draft = ReadingNote & { editing?: string };

export function PdfNotes({ frame, openNotes, revision, page, open, show, close, go }: {
  frame: Frame; openNotes: () => AnnotationFile; revision: string; page: number; open: boolean;
  show: () => void; close: () => void; go: (page: number) => void;
}) {
  const [file] = useState(openNotes);
  const { status, memory, reason } = useSyncExternalStore(file.subscribe, file.snapshot);
  const [, redraw] = useReducer(n => n + 1, 0);
  const [selection, select] = useState<ReturnType<typeof capture>>();
  const [target, setTarget] = useState<ScorroAnchor>();
  const [discard, setDiscard] = useState<number>();
  const [remove, setRemove] = useState<ReadingNote>();
  const [cancel, setCancel] = useState<Draft>();
  const field = useRef<HTMLTextAreaElement>(null);
  const { highlights, notes } = memory ?? empty;
  const draft: Draft | undefined = memory?.draft;
  const bookmarks = memory?.bookmarks ?? [];
  const count = highlights.length + notes.length + bookmarks.length;
  const full = count + Number(!!draft) >= 512;
  const bookmark = bookmarks.find(b => b.passage.revision === revision && b.passage.match.block === page - 1);
  const enabled = !!memory?.update && !!revision;
  useMarks(frame, revision, highlights, notes, target);
  useEffect(() => {
    if (!enabled || !memory) return;
    const root = frame.current!;
    const change = () => select(capture(root, memory.id, revision));
    const clear = () => select(undefined);
    document.addEventListener("selectionchange", change);
    root.addEventListener("scroll", clear, true);
    change();
    return () => {
      document.removeEventListener("selectionchange", change);
      root.removeEventListener("scroll", clear, true);
    };
  }, [frame, enabled, memory, revision]);
  useLayoutEffect(() => {
    if (open && draft) field.current?.focus();
    if (!open) { setRemove(undefined); setDiscard(undefined); setCancel(undefined); }
  }, [open, draft?.id]);
  function update(values: Partial<Annotations>) {
    memory?.update?.({ highlights, notes, draft, ...values });
    redraw();
  }
  function jump(a: ScorroAnchor) {
    go(a.match.block + 1);
    setTarget({ ...a });
    close();
  }
  function mark(note: boolean) {
    if (!selection || !selection.layer.isConnected || !enabled) return;
    const { passage } = selection;
    select(undefined);
    document.getSelection()?.removeAllRanges();
    if (note) {
      if (!draft && !full) update({ draft: { kind: "thought", id: crypto.randomUUID(), passage, text: "" } });
      show();
    } else if (!full && !highlights.some(a => same(a, passage))) update({ highlights: [...highlights, passage] });
  }
  function save(item: Draft) {
    const { editing, ...note } = item;
    update({ draft: undefined, notes: editing ? notes.map(n => n.id === editing ? { ...n, text: item.text } : n) : [...notes, note] });
  }
  const items = !open ? [] : [
    ...bookmarks.map(b => ({ passage: b.passage, label: "Bookmark", clear: () => {
      memory?.saveBookmarks?.(bookmarks.filter(item => item !== b)); redraw();
    }, note: undefined })),
    ...highlights.map(a => ({ passage: a, label: "Highlight", clear: () => update({ highlights: highlights.filter(item => item !== a) }), note: undefined })),
    ...notes.map(note => ({ passage: note.passage, label: "Note", clear: () => setRemove(note), note })),
  ].sort((a, b) => a.passage.match.block - b.passage.match.block || a.passage.match.start - b.passage.match.start);
  return <>
    {selection && enabled && !open && <div className="pdf-selection" role="group" aria-label="Selected PDF text"
      style={{ left: "clamp(min(140px, 50%), " + selection.x + "px, max(50%, 100% - 140px))", top: selection.y }} onMouseDown={event => event.preventDefault()}>
      <button disabled={full} onClick={() => mark(false)}>Highlight</button>
      <button onClick={() => mark(true)}>{draft ? "Resume note" : full ? "View notes" : "Add note"}</button>
      {memory?.temporary && <small>This tab only</small>}
    </div>}
    {status === "failed" && !open && <button className="pdf-warning" onClick={show}>Notes unsaved · Review</button>}
    {open && <aside className="pdf-contents pdf-notes" aria-label="PDF notes">
      <div>Highlights and notes<button autoFocus={!draft} aria-label="Close notes" onClick={close}><Icon name="close" /></button></div>
      {status === "loading" ? <p role="status">Loading notes…</p> :
        status === "newer" ? <p role="alert">These notes need a newer version of Sidelit.</p> :
        status === "unavailable" ? <p role="alert">Couldn’t load notes. <button onClick={file.retry}>Retry</button></p> :
        !enabled ? <p role="status">Couldn’t verify this PDF. Notes are unavailable.</p> : <>
        {status === "failed" && <section role="alert">Couldn’t save notes. {reason}
          <button onClick={file.retry}>Retry</button>
          {discard === file.revision ? <button onClick={() => file.discard(discard)}>Confirm discard</button> :
            <button onClick={() => setDiscard(file.revision)}>Discard unsaved changes</button>}
        </section>}
        <small>{memory?.temporary ? "This tab only. Closing it clears your marks." : "Private on this device"}</small>
        {full && <p role="status">Remove a mark to make room for another.</p>}
        {draft && <section>
          <small>Page {draft.passage.match.block + 1}{draft.passage.revision !== revision && " · Earlier version"}</small>
          <blockquote>{draft.passage.quote}</blockquote>
          <textarea ref={field} aria-label="Private note" rows={4} maxLength={2048} value={draft.text}
            onChange={event => update({ draft: { ...draft, text: event.target.value } })} />
          <button disabled={!draft.text.trim()} onClick={() => save(draft)}>Save note</button>
          {draft.text.trim() && cancel !== draft ? <button onClick={() => setCancel(draft)}>Discard draft</button> :
            <button onClick={() => update({ draft: undefined })}>{cancel === draft ? "Confirm discard draft" : "Cancel"}</button>}
        </section>}
        <button disabled={full && !bookmark} onClick={() => {
          memory!.saveBookmarks?.(bookmark ? bookmarks.filter(b => b !== bookmark) :
            [...bookmarks, { passage: anchor(memory!.id, revision, page), offset: 0 }]);
          redraw();
        }}><Icon name="bookmark" />{bookmark ? "Remove bookmark" : "Bookmark page " + page}</button>
        {!items.length && !draft && <p>Select text on a page to highlight it or add a note.</p>}
        {items.map(({ passage, label, clear, note }, i) => <section key={i}>
          <button className="pdf-excerpt" disabled={passage.revision !== revision} onClick={() => jump(passage)}>
            <small>{label} · Page {passage.match.block + 1}{passage.revision !== revision && " · Earlier version"}</small>
            {passage.kind === "pdf-text" && <blockquote>{passage.quote}</blockquote>}
            {note && <span>{note.text}</span>}
          </button>
          {note && !draft && <button disabled={full} onClick={() => {
            const edit: Draft = { ...note, id: crypto.randomUUID(), editing: note.id };
            update({ draft: edit });
          }}>Edit note</button>}
          {note && remove === note ? <>
            <button disabled={draft?.editing === note.id} onClick={() => { update({ notes: notes.filter(n => n !== note) }); setRemove(undefined); }}>Confirm deletion</button>
            <button onClick={() => setRemove(undefined)}>Cancel</button>
          </> : <button disabled={!!note && draft?.editing === note.id} onClick={clear}>Remove {label.toLowerCase()}</button>}
        </section>)}
      </>}
    </aside>}
  </>;
}
