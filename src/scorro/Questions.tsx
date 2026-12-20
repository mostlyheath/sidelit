import { memo, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { ScorroAnchor, ScorroDocument } from "@sidelit/scorro";
import { selectionAnchor } from "@sidelit/scorro/render";
import { Icon } from "./Icon";
import { useMarks } from "./marks";
import { ParagraphAction } from "./ParagraphAction";
import type { ReadingNote, ReadingMemory } from "./memory";
import "./questions.css";

interface Props {
  doc: ScorroDocument;
  article: HTMLElement;
  visible: boolean;
  open: boolean;
  toggle: () => void;
  go: (block: number) => void;
  memory?: ReadingMemory;
  session?: RefObject<boolean>;
  host: HTMLElement | null;
  summaryHost: HTMLElement | null;
}

function Excerpt({ quote, formula }: { quote: string; formula?: HTMLElement }) {
  const host = useRef<HTMLSpanElement>(null);
  // Reuse only the sanitized layout. Copying the wrapper would also copy
  // selection state, block identity and the original page's scroll behavior.
  const glyphs = formula?.dataset.tex === quote ? formula.firstElementChild : null;
  useLayoutEffect(() => {
    if (glyphs) host.current!.replaceChildren(glyphs.cloneNode(true));
  }, [glyphs]);
  return glyphs ? <span key="math" ref={host} role="math" aria-label={quote} /> : <span key="text">{quote}</span>;
}

function Quote({ passage }: { passage: ScorroAnchor }) {
  return <blockquote>
    {passage.path.length > 0 && <small>{passage.path.at(-1)}</small>}
    {passage.quote}
  </blockquote>;
}

function ClearAnnotations({ onClear }: { onClear: () => void }) {
  const [confirm, setConfirm] = useState(false);
  return <div className="sc-clear-marks">
    {confirm ? <>
      <p>Delete all highlights, notes, answers and drafts for this document on this Mac?</p>
      <button autoFocus onClick={() => setConfirm(false)}>Cancel</button>
      <button onClick={onClear}>Delete all</button>
    </> : <button onClick={() => setConfirm(true)}>Clear annotations…</button>}
  </div>;
}

// Keep the draft separate from the current selection. Dismissing the sheet or
// selecting another sentence must never retarget an unfinished question.
export const Questions = memo(function Questions({ doc, article, visible, open, toggle, go, memory, session, host, summaryHost }: Props) {
  const [notes, setNotes] = useState<ReadingNote[]>(() => memory?.notes ?? []);
  const [highlights, setHighlights] = useState<ScorroAnchor[]>(() => memory?.highlights ?? []);
  const [selected, setSelected] = useState(false);
  const [mode, setMode] = useState<"ask" | "answer" | "list" | "unsupported">("list");
  const [draft, setDraft] = useState<ReadingNote | undefined>(() => memory?.draft);
  const [evidence, setEvidence] = useState<ScorroAnchor>();
  const actions = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const [recent, setRecent] = useState<{ message: string; undo: () => void }>();
  useEffect(() => {
    if (!recent) return;
    const timer = window.setTimeout(() => setRecent(undefined), 6000);
    return () => window.clearTimeout(timer);
  }, [recent]);
  const marks = useMarks(doc, article, highlights, notes);
  const pending = notes.filter(q => q.kind === "question" && !q.answer);
  const localId = useRef(0);
  const collection = notes.some(q => q.kind === "thought")
    ? notes.some(q => q.kind === "question") ? "Notes" : "Thoughts"
    : "Questions";
  const resume = draft?.kind === "thought" ? "Resume thought" : "Resume question";
  function noteStatus(q: ReadingNote) {
    if (!marks.has(q.passage) || (q.answer && !marks.has(q.answer))) return "Needs review";
    return q.kind === "thought" ? "Thought" : q.answer ? "Answered" : "Open question";
  }
  const occupied = !!(draft || notes.length || highlights.length);
  const lifetime = memory ? "Private to this Mac. Changes and drafts save automatically." : "Kept until you switch files or close this page.";

  // Dock beside the text only when the actual margin can hold a legible card.
  useLayoutEffect(() => {
    const card = sheet.current;
    if (!card) return;
    const pane = article.parentElement!;
    const observer = new ResizeObserver(() => {
      const margin = Math.floor((pane.clientWidth - article.offsetWidth) / 2) - 32;
      card.style.width = margin >= 260 ? Math.min(316, margin) + "px" : "";
      card.style.bottom = margin >= 260 ? "auto" : "";
      card.style.top = margin >= 260 ? "18%" : "";
    });
    observer.observe(article);
    observer.observe(pane);
    return () => observer.disconnect();
  }, [open, visible, article]);

  useLayoutEffect(() => {
    memory?.update?.({ notes, highlights, draft });
  }, [memory, notes, highlights, draft]);

  useEffect(() => {
    function update() {
      const sel = document.getSelection();
      setSelected(!!sel && !sel.isCollapsed && article.contains(sel.anchorNode) && article.contains(sel.focusNode));
    }
    update();
    document.addEventListener("selectionchange", update);
    return () => document.removeEventListener("selectionchange", update);
  }, [article]);

  // Anchor the desktop actions to a single selected block. Never measure a
  // selection spanning a long report, which could force offscreen layout.
  useLayoutEffect(() => {
    const bar = actions.current;
    if (!bar) return;
    const pane = article.parentElement!;
    const position = () => {
      const selection = document.getSelection();
      const range = selection?.rangeCount === 1 && selection.getRangeAt(0);
      const parent = range && range.commonAncestorContainer;
      const block = parent && (parent instanceof Element ? parent : parent.parentElement)?.closest("[data-block]");
      const host = bar.offsetParent;
      if (!range || !block || !article.contains(block) || !host || host.clientWidth < 680) {
        bar.style.removeProperty("inset");
        return;
      }
      const rect = range.getBoundingClientRect();
      const bounds = host.getBoundingClientRect();
      const half = bar.offsetWidth / 2;
      const x = Math.max(half + 8, Math.min(bounds.width - half - 8, rect.left + rect.width / 2 - bounds.left));
      const above = rect.top - bounds.top - bar.offsetHeight - 10;
      const y = above > 8 ? above : rect.bottom - bounds.top + 10;
      bar.style.inset = Math.max(8, Math.min(bounds.height - bar.offsetHeight - 8, y)) + "px auto auto " + x + "px";
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(pane);
    document.addEventListener("selectionchange", position);
    pane.addEventListener("scroll", position);
    return () => {
      observer.disconnect();
      document.removeEventListener("selectionchange", position);
      pane.removeEventListener("scroll", position);
    };
  }, [selected, article, open, visible]);

  useEffect(() => {
    if (!occupied || !session) return;
    session.current = true;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener("beforeunload", warn);
    return () => { session.current = false; window.removeEventListener("beforeunload", warn); };
  }, [occupied, session]);

  function visit(passage: ScorroAnchor) {
    const mark = marks.get(passage);
    if (!mark) return;
    go(mark.block);
    const target = mark.ranges[0] ?? mark.formulas[0];
    if (!target) return;
    const view = article.parentElement!;
    const top = target.getBoundingClientRect().top - view.getBoundingClientRect().top;
    view.scrollTop += top - Math.min(120, view.clientHeight / 4);
  }

  function begin(action: ReadingNote["kind"] | "answer" | "highlight") {
    const passage = selectionAnchor(article, doc);
    setRecent(undefined);
    if (!passage) {
      setMode("unsupported");
      toggle();
      return;
    }
    document.getSelection()?.removeAllRanges();
    if (action === "highlight") {
      const { block, start, end } = passage.match;
      const same = highlights.find(h => {
        const match = marks.get(h);
        return match?.block === block && match.start === start && match.end === end && h.quote === passage.quote;
      });
      if (!same) {
        setHighlights([...highlights, passage]);
        setRecent({ message: memory ? "Highlighted" : "Highlighted for this page", undo: () => setHighlights(highlights) });
      }
      return;
    }
    if (action === "answer") {
      setEvidence(passage);
      setMode("answer");
    } else {
      const id = memory ? crypto.randomUUID() : String(++localId.current);
      setDraft({ id, kind: action, text: "", passage });
      setMode("ask");
    }
    toggle();
  }
  function answer(question: ReadingNote, passage?: ScorroAnchor) {
    const next = { ...question, answer: passage };
    setNotes(items => items.map(q => q === question ? next : q));
    setRecent(passage ? { message: "Answered", undo: () => setNotes(notes) } : undefined);
    setEvidence(undefined);
    if (passage) toggle();
  }

  function removeHighlight(h: ScorroAnchor) {
    setHighlights(highlights.filter(item => item !== h));
    setRecent({ message: "Highlight removed", undo: () => setHighlights(highlights) });
  }
  const saved = host && occupied ? createPortal(<section aria-label="Saved passages">
    {highlights.length > 0 && <>
      <h3>Highlights</h3>
      {highlights.map((h, i) => <div className="sc-excerpt" key={i}>
        <button disabled={!marks.has(h)} onClick={() => visit(h)}>
          {!marks.has(h) && <small>Check original passage</small>}
          <Excerpt quote={h.quote} formula={marks.get(h)?.formulas[0]} />
        </button>
        <button aria-label="Remove highlight" title="Remove highlight"
          onClick={() => removeHighlight(h)}><Icon name="close" /></button>
      </div>)}
    </>}
    {notes.length > 0 && <>
      <h3>{collection}</h3>
      {notes.map(q => <div className="sc-excerpt" key={q.id}>
        <button disabled={!marks.has(q.passage)} onClick={() => visit(q.passage)}>
          <small>{noteStatus(q)}</small>
          <span>{q.text}</span>
        </button>
      </div>)}
    </>}
    {draft && <p>Unfinished {draft.kind}</p>}
    <p>{lifetime}</p>
    {memory && !open && <ClearAnnotations onClear={() => {
      setNotes([]);
      setHighlights([]);
      setDraft(undefined);
      setRecent(undefined);
      setEvidence(undefined);
    }} key={JSON.stringify([notes.length, highlights.length, draft?.id])} />}
  </section>, host) : null;

  const label = draft ? resume : collection + " · " + notes.length;
  const summary = summaryHost && (draft || notes.length > 0) && createPortal(
    <button aria-label={label} title={label} aria-expanded={open}
      onClick={() => { setMode(draft ? "ask" : "list"); setRecent(undefined); toggle(); }}>
      <i aria-hidden="true">{collection === "Thoughts" || draft?.kind === "thought" ? "✎" : "?"}</i><span>{label}</span>
    </button>, summaryHost);
  if (!visible) return saved;
  if (!open) return <>
    {saved}
    <ParagraphAction article={article} />
    {!selected && summary}
    {selected && <div ref={actions} className="question-actions" onPointerDown={event => event.preventDefault()}>
      <button onClick={() => begin("highlight")}><i aria-hidden="true" />Highlight</button>
      {draft ? <button onClick={() => { setMode("ask"); toggle(); }}>{resume}</button> : <>
        <button onClick={() => begin("question")}>Question</button>
        <button onClick={() => begin("thought")}>Thought</button>
      </>}
      {!!pending.length && <button onClick={() => begin("answer")}>This answers…</button>}
    </div>}
    {!selected && recent && <div className="question-summary">
      <span role="status">{recent.message}</span>
      <button onClick={() => { recent.undo(); setRecent(undefined); }}>Undo</button>
    </div>}
  </>;
  const thought = draft?.kind === "thought";
  const title = { ask: thought ? "Thought" : "Question", answer: "This answers…", list: collection, unsupported: "Select a passage" }[mode];
  const single = mode === "list" && notes.length === 1;
  const answered = single && noteStatus(notes[0]) === "Answered";
  return <>{saved}{summary}<section ref={sheet} className="sc-panel question-sheet" aria-label={title} data-answered={answered || undefined}
    data-thought={(mode === "ask" && thought || single && notes[0].kind === "thought") || undefined}>
    <header>{single ? noteStatus(notes[0]) : title}
      <button aria-label={"Close " + collection.toLowerCase()} autoFocus={mode !== "ask"} onClick={toggle}><Icon name="close" /></button>
    </header>
    {mode === "unsupported" && <p>Choose a shorter passage within one paragraph or a single formula. Some complex selections can’t be attached yet.</p>}
    {mode === "ask" && draft && <form onSubmit={e => {
      e.preventDefault();
      if (!draft.text.trim()) return;
      setNotes(items => [...items, { ...draft, text: draft.text.trim() }]);
      setDraft(undefined);
      toggle();
    }}>
      <Quote passage={draft.passage} />
      <textarea autoFocus aria-label={"Your " + draft.kind}
        placeholder={thought ? "What stands out here?" : "What do you want to understand?"} rows={3} maxLength={2048}
        value={draft.text} onChange={e => setDraft({ ...draft, text: e.currentTarget.value })} />
      <div className="question-row">
        <button onClick={() => { setDraft(undefined); toggle(); }} type="button">Discard draft</button>
        <button className="primary" disabled={!draft.text.trim()}>Keep {draft.kind}</button>
      </div>
    </form>}
    {mode === "answer" && evidence && <>
      <Quote passage={evidence} />
      {pending.map(q => <button key={q.id} className="question-choice" onClick={() => answer(q, evidence)}>
        <small>{q.passage.path.at(-1) || "Open question"}</small>{q.text}
      </button>)}
    </>}
    {mode === "list" && notes.map(q => <div className="question-entry" key={q.id}>
      {!single && <small>{noteStatus(q)}</small>}
      <Quote passage={q.passage} />
      <strong>{q.text}</strong>
      {q.answer && (marks.has(q.answer) ?
        <button className="question-choice" aria-label="Go to answer" onClick={() => visit(q.answer!)}>
          <small>{q.answer.path.at(-1) || "Go to answer"} ↗</small>{q.answer.quote}
        </button> : <Quote passage={q.answer} />)}
      <div className="question-row">
        {marks.has(q.passage) ? <button onClick={() => visit(q.passage)}>Go to {q.kind}</button> : <span>Original passage changed</span>}
        {q.answer && <>
          {!marks.has(q.answer) && <span>Answer passage changed</span>}
          <button onClick={() => answer(q)}>Reopen</button>
        </>}
        <button onClick={() => {
          setNotes(notes.filter(item => item !== q));
          setRecent({ message: q.kind === "thought" ? "Thought removed" : "Question removed", undo: () => setNotes(notes) });
          toggle();
        }}>Remove</button>
      </div>
    </div>)}
    <footer>{lifetime}</footer>
  </section></>;
});
