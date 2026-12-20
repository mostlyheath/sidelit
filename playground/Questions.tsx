import { createContext, useContext, useEffect, useState, type RefObject } from "react";
import type { ScorroAnchor } from "@sidelit/scorro";
import { selectionAnchor } from "@sidelit/scorro/render";
import { Icon } from "../src/scorro/Icon";
import type { MarginProps } from "../src/scorro/Reader";
import { blocksOf } from "../src/scorro/surface";
import "./questions.css";

export const HasQuestions = createContext<RefObject<boolean> | null>(null);

interface Question {
  passage: ScorroAnchor;
  text: string;
  answer?: ScorroAnchor;
}

function Quote({ passage }: { passage: ScorroAnchor }) {
  return <blockquote>
    <small>{passage.path.at(-1)}</small>
    {passage.quote}
  </blockquote>;
}

// This experiment has no persistence. Keep the draft separate from the current
// selection so dismissing the sheet or selecting another sentence can't retarget it.
export function Questions({ doc, article, visible, open, toggle, go }: MarginProps) {
  // These live ranges only refine navigation within the mounted revision. The
  // corresponding Scorro anchors are the evidence we could take to a later one.
  const [ranges] = useState(() => new WeakMap<ScorroAnchor, Range>());
  const [questions, setQuestions] = useState<Question[]>([]);
  const [selected, setSelected] = useState(false);
  const [mode, setMode] = useState<"ask" | "answer" | "list" | "unsupported">("list");
  const [draft, setDraft] = useState<Question>();
  const [evidence, setEvidence] = useState<ScorroAnchor>();
  const [recent, setRecent] = useState<Question>();
  const pending = questions.filter(q => !q.answer);
  const session = useContext(HasQuestions);
  const occupied = !!(draft || questions.length);

  useEffect(() => {
    function update() {
      const sel = document.getSelection();
      setSelected(!!sel && !sel.isCollapsed && article.contains(sel.anchorNode) && article.contains(sel.focusNode));
    }
    update();
    document.addEventListener("selectionchange", update);
    return () => document.removeEventListener("selectionchange", update);
  }, [article]);

  useEffect(() => {
    if (!occupied || !session) return;
    session.current = true;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener("beforeunload", warn);
    return () => { session.current = false; window.removeEventListener("beforeunload", warn); };
  }, [occupied, session]);

  useEffect(() => {
    const blocks = new Set<Element>();
    const underline = typeof Highlight !== "undefined" && CSS.highlights ? new Highlight() : undefined;
    for (const { passage, answer } of questions) {
      for (const anchor of [passage, answer]) {
        if (!anchor) continue;
        const block = blocksOf(article)[anchor.match.block];
        block.classList.add("question-mark");
        blocks.add(block);
        const range = ranges.get(anchor);
        if (range) underline?.add(range);
      }
    }
    if (underline) CSS.highlights.set("trial-questions", underline);
    return () => {
      if (underline && CSS.highlights.get("trial-questions") === underline) CSS.highlights.delete("trial-questions");
      for (const block of blocks) block.classList.remove("question-mark");
    };
  }, [article, questions, ranges]);

  function visit(passage: ScorroAnchor) {
    go(passage.match.block);
    const range = ranges.get(passage);
    if (!range || range.collapsed || !article.contains(range.commonAncestorContainer)) return;
    const view = article.parentElement!;
    const top = range.getBoundingClientRect().top - view.getBoundingClientRect().top;
    view.scrollTop += top - Math.min(120, view.clientHeight / 4);
  }

  function begin(action: "ask" | "answer") {
    const node = document.getSelection()?.anchorNode;
    const group = (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>(".sc-batch");
    const passage = selectionAnchor(group?.parentElement === article ? group : article, doc);
    if (passage) ranges.set(passage, document.getSelection()!.getRangeAt(0).cloneRange());
    if (passage && action === "ask") setDraft({ text: "", passage });
    if (action === "answer") setEvidence(passage);
    setMode(passage ? action : "unsupported");
    setRecent(undefined);
    toggle();
    if (passage) document.getSelection()?.removeAllRanges();
  }
  function answer(question: Question, passage?: ScorroAnchor) {
    const next = { ...question, answer: passage };
    setQuestions(items => items.map(q => q === question ? next : q));
    setRecent(passage ? next : undefined);
    setEvidence(undefined);
    if (passage) toggle();
  }
  if (!visible) return null;
  if (!open) return <>
    {selected && !draft && <div className="question-actions" onPointerDown={event => event.preventDefault()}>
      <button onClick={() => begin("ask")}>Question</button>
      {!!pending.length && <button onClick={() => begin("answer")}>This answers…</button>}
    </div>}
    {occupied && (!selected || draft) && <div className="question-summary">
      {recent && !selected && <><span role="status">Answered</span>
        <button onClick={() => answer(recent)}>Undo</button></>}
      <button onClick={() => { setMode(draft ? "ask" : "list"); setRecent(undefined); toggle(); }}>
        {draft ? "Resume question" : "Questions · " + questions.length}
      </button>
    </div>}
  </>;
  const title = { ask: "Question", answer: "This answers…", list: "Questions", unsupported: "Select a passage" }[mode];
  return <section className="sc-panel question-sheet" aria-label={title}>
    <header>{title}<button aria-label="Close questions" autoFocus={mode !== "ask"} onClick={toggle}><Icon name="close" /></button></header>
    {mode === "unsupported" && <p>Choose text within one paragraph or a single formula. Some complex selections can’t be attached yet.</p>}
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
        <small>{q.passage.path.at(-1)}</small>{q.text}
      </button>)}
    </>}
    {mode === "list" && questions.map((q, index) => <div className="question-entry" key={index}>
      <small>{q.answer ? "Answered" : "Open"}</small>
      <strong>{q.text}</strong>
      <Quote passage={q.passage} />
      {q.answer && <Quote passage={q.answer} />}
      <div className="question-row">
        <button onClick={() => visit(q.passage)}>Go to question</button>
        {q.answer && <>
          <button onClick={() => visit(q.answer!)}>Go to answer</button>
          <button onClick={() => answer(q)}>Reopen</button>
        </>}
      </div>
    </div>)}
    <footer>Private trial · Questions disappear when you switch files or close this page.</footer>
  </section>;
}
