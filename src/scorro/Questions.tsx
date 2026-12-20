import { memo, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { ScorroAnchor, ScorroDocument } from "@sidelit/scorro";
import { selectionAnchor } from "@sidelit/scorro/render";
import { Icon } from "./Icon";
import { useMarks } from "./marks";
import type { Question, ReadingMemory } from "./memory";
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

// Keep the draft separate from the current selection. Dismissing the sheet or
// selecting another sentence must never retarget an unfinished question.
export const Questions = memo(function Questions({ doc, article, visible, open, toggle, go, memory, session, host, summaryHost }: Props) {
  const [questions, setQuestions] = useState<Question[]>(() => memory?.questions ?? []);
  const [highlights, setHighlights] = useState<ScorroAnchor[]>(() => memory?.highlights ?? []);
  const [selected, setSelected] = useState(false);
  const [mode, setMode] = useState<"ask" | "answer" | "list" | "unsupported">("list");
  const [draft, setDraft] = useState<Question | undefined>(() => memory?.draft);
  const [evidence, setEvidence] = useState<ScorroAnchor>();
  const actions = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const [recent, setRecent] = useState<{ message: string; undo: () => void }>();
  useEffect(() => {
    if (!recent) return;
    const timer = window.setTimeout(() => setRecent(undefined), 6000);
    return () => window.clearTimeout(timer);
  }, [recent]);
  const marks = useMarks(doc, article, highlights, questions);
  const pending = questions.filter(q => !q.answer);
  const occupied = !!(draft || questions.length || highlights.length);
  const lifetime = memory ? "Kept until you close this document tab." : "Kept until you switch files or close this page.";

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
    if (memory) Object.assign(memory, { questions, highlights, draft });
  }, [memory, questions, highlights, draft]);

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

  function begin(action: "ask" | "answer" | "highlight") {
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
        setRecent({ message: memory ? "Highlighted for this tab" : "Highlighted for this page", undo: () => setHighlights(highlights) });
      }
      return;
    }
    if (action === "ask") setDraft({ text: "", passage });
    else setEvidence(passage);
    setMode(action);
    toggle();
  }
  function answer(question: Question, passage?: ScorroAnchor) {
    const next = { ...question, answer: passage };
    setQuestions(items => items.map(q => q === question ? next : q));
    setRecent(passage ? { message: "Answered", undo: () => setQuestions(questions) } : undefined);
    setEvidence(undefined);
    if (passage) toggle();
  }

  function removeHighlight(h: ScorroAnchor) {
    setHighlights(highlights.filter(item => item !== h));
    setRecent({ message: "Highlight removed", undo: () => setHighlights(highlights) });
  }
  const saved = host && (highlights.length || questions.length) ? createPortal(<section aria-label="Saved passages">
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
    {questions.length > 0 && <>
      <h3>Questions</h3>
      {questions.map((q, i) => <div className="sc-excerpt" key={i}>
        <button disabled={!marks.has(q.passage)} onClick={() => visit(q.passage)}>
          <small>{!marks.has(q.passage) ? "Check original passage" : q.answer ? "Answered" : "Open question"}</small>
          <span>{q.text}</span>
        </button>
      </div>)}
    </>}
    <p>{lifetime}</p>
  </section>, host) : null;

  const label = draft ? "Resume question" : "Questions · " + questions.length;
  const summary = summaryHost && (draft || questions.length > 0) && createPortal(
    <button aria-label={label} title={label} aria-expanded={open}
      onClick={() => { setMode(draft ? "ask" : "list"); setRecent(undefined); toggle(); }}>
      <i aria-hidden="true">?</i><span>{label}</span>
    </button>, summaryHost);
  if (!visible) return saved;
  if (!open) return <>
    {saved}
    {!selected && summary}
    {selected && <div ref={actions} className="question-actions" onPointerDown={event => event.preventDefault()}>
      <button onClick={() => begin("highlight")}><i aria-hidden="true" />Highlight</button>
      {draft ? <button onClick={() => { setMode("ask"); toggle(); }}>Resume question</button> :
        <button onClick={() => begin("ask")}>Question</button>}
      {!!pending.length && <button onClick={() => begin("answer")}>This answers…</button>}
    </div>}
    {!selected && recent && <div className="question-summary">
      <span role="status">{recent.message}</span>
      <button onClick={() => { recent.undo(); setRecent(undefined); }}>Undo</button>
    </div>}
  </>;
  const title = { ask: "Question", answer: "This answers…", list: "Questions", unsupported: "Select a passage" }[mode];
  const single = mode === "list" && questions.length === 1;
  const answered = single && !!questions[0].answer;
  return <>{saved}{summary}<section ref={sheet} className="sc-panel question-sheet" aria-label={title} data-answered={answered || undefined}>
    <header>{single ? answered ? "Answered" : "Open question" : title}
      <button aria-label="Close questions" autoFocus={mode !== "ask"} onClick={toggle}><Icon name="close" /></button>
    </header>
    {mode === "unsupported" && <p>Choose a shorter passage within one paragraph or a single formula. Some complex selections can’t be attached yet.</p>}
    {mode === "ask" && draft && <form onSubmit={e => {
      e.preventDefault();
      if (!draft.text.trim()) return;
      setQuestions(items => [...items, { ...draft, text: draft.text.trim() }]);
      setDraft(undefined);
      toggle();
    }}>
      <Quote passage={draft.passage} />
      <textarea autoFocus aria-label="Your question" placeholder="What do you want to understand?" rows={3} maxLength={2048}
        value={draft.text} onChange={e => setDraft({ ...draft, text: e.currentTarget.value })} />
      <div className="question-row">
        <button onClick={() => { setDraft(undefined); toggle(); }} type="button">Discard draft</button>
        <button className="primary" disabled={!draft.text.trim()}>Keep question</button>
      </div>
    </form>}
    {mode === "answer" && evidence && <>
      <Quote passage={evidence} />
      {pending.map((q, index) => <button key={index} className="question-choice" onClick={() => answer(q, evidence)}>
        <small>{q.passage.path.at(-1) || "Open question"}</small>{q.text}
      </button>)}
    </>}
    {mode === "list" && questions.map((q, index) => <div className="question-entry" key={index}>
      {!single && <small>{q.answer ? "Answered" : "Open question"}</small>}
      <Quote passage={q.passage} />
      <strong>{q.text}</strong>
      {q.answer && (marks.has(q.answer) ?
        <button className="question-choice" aria-label="Go to answer" onClick={() => visit(q.answer!)}>
          <small>{q.answer.path.at(-1) || "Go to answer"} ↗</small>{q.answer.quote}
        </button> : <Quote passage={q.answer} />)}
      <div className="question-row">
        {marks.has(q.passage) ? <button onClick={() => visit(q.passage)}>Go to question</button> : <span>Question passage changed</span>}
        {q.answer && <>
          {!marks.has(q.answer) && <span>Answer passage changed</span>}
          <button onClick={() => answer(q)}>Reopen</button>
        </>}
        <button onClick={() => {
          setQuestions(questions.filter(item => item !== q));
          setRecent({ message: "Question removed", undo: () => setQuestions(questions) });
          toggle();
        }}>Remove</button>
      </div>
    </div>)}
    <footer>{lifetime}</footer>
  </section></>;
});
