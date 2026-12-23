import { memo, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { createAnchor, type ScorroAnchor, type ScorroDocument } from "@sidelit/scorro";
import { selectionAnchor } from "@sidelit/scorro/render";
import { Icon } from "./Icon";
import { useMarks } from "./marks";
import { ParagraphAction } from "./ParagraphAction";
import { MarginMarks } from "./MarginMarks";
import type { QuestionLibrary, ReadingNote, ReadingMemory } from "./memory";
import { blocksOf, prepareDestination, scrollToMatch } from "./surface";
import "./questions.css";

interface Props {
  doc: ScorroDocument;
  article: HTMLElement;
  visible: boolean;
  open: boolean;
  toggle: () => void;
  onPickPassage: () => void;
  go: (block: number) => void;
  memory?: ReadingMemory;
  library?: QuestionLibrary;
  hasBookmarks?: boolean;
  margins: boolean;
  session?: RefObject<boolean>;
  host: HTMLElement | null;
  summaryHost: HTMLElement | null;
}

interface Repair {
  original: ScorroAnchor;
  note?: ReadingNote;
  draft?: boolean;
  kind: ReadingNote["kind"] | "answer" | "highlight";
  replacement?: ScorroAnchor;
  suggestion?: boolean;
  picking?: boolean;
  invalid?: boolean;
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

function Quote({ passage, compare }: { passage: ScorroAnchor; compare?: boolean }) {
  // Two passages can have identical wording. Show the saved location and
  // neighboring words on both sides so the reader can tell copies apart.
  const location = compare ? [...passage.path, "Passage " + (passage.match.block + 1)].join(" · ") : passage.path.at(-1);
  return <blockquote>
    {location && <small>{location}</small>}
    {compare && (passage.before || passage.after) ?
      <>{passage.before}<mark>{passage.quote}</mark>{passage.after}</> : passage.quote}
  </blockquote>;
}

function OtherQuestions({ questions, linking, onLink }: {
  questions: QuestionLibrary["questions"];
  linking: boolean;
  onLink: (path: string, id: string) => void;
}) {
  if (!questions.length) return null;
  const name = (path: string) => path.slice(path.lastIndexOf("/") + 1);
  // Only show the folder when two documents would otherwise look identical.
  const paths = new Map<string, string | null>();
  for (const { path } of questions) {
    const label = name(path);
    if (!paths.has(label)) paths.set(label, path);
    else if (paths.get(label) !== path) paths.set(label, null);
  }
  return <div className="sc-other-questions">
    <h3>Other documents</h3>
    {questions.map(q => <button key={JSON.stringify([q.path, q.id])} className="question-choice"
      disabled={linking} onClick={() => onLink(q.path, q.id)}>
      <small>{paths.get(name(q.path)) ? name(q.path) : q.path}</small>{q.text}
    </button>)}
  </div>;
}

function ClearAnnotations({ onClear }: { onClear: () => void }) {
  const [confirm, setConfirm] = useState(false);
  return <div className="sc-clear-marks">
    {confirm ? <>
      <p>Delete all highlights, notes, answers and drafts for this document on this Mac? Bookmarks stay.</p>
      <button autoFocus onClick={() => setConfirm(false)}>Cancel</button>
      <button onClick={onClear}>Delete all</button>
    </> : <button onClick={() => setConfirm(true)}>Clear annotations…</button>}
  </div>;
}

// Keep the draft separate from the current selection. Dismissing the sheet or
// selecting another sentence must never retarget an unfinished question.
export const Questions = memo(function Questions({ doc, article, visible, open, toggle, onPickPassage, go, memory, library, hasBookmarks, margins, session, host, summaryHost }: Props) {
  const [notes, setNotes] = useState<ReadingNote[]>(() => memory?.notes ?? []);
  const [highlights, setHighlights] = useState<ScorroAnchor[]>(() => memory?.highlights ?? []);
  const [selected, setSelected] = useState(false);
  const selectedRange = useRef<Range | null>(null);
  useEffect(() => { if (selected) library?.prepare(); }, [selected, library]);
  const initialQuestion = useRef(library?.target?.noteId);
  const [group, setGroup] = useState<string[] | undefined>(() => {
    const id = initialQuestion.current;
    return id && notes.some(q => q.id === id) ? [id] : undefined;
  });
  const [mode, setMode] = useState<"ask" | "answer" | "list" | "unsupported" | Repair>("list");
  const repair = typeof mode === "object" ? mode : undefined;
  const [draft, setDraft] = useState<ReadingNote | undefined>(() => memory?.draft);
  const [evidence, setEvidence] = useState<ScorroAnchor>();
  const [linkState, setLinkState] = useState<"idle" | "linking" | "failed">("idle");
  const linking = linkState === "linking";
  const actions = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const [recent, setRecent] = useState<{ message: string; undo?: () => void | Promise<boolean>; reopened?: ReadingNote }>();
  useEffect(() => {
    if (!recent) return;
    const timer = window.setTimeout(() => setRecent(undefined), 6000);
    return () => window.clearTimeout(timer);
  }, [recent]);
  const { marks, candidates, draftLocated } = useMarks(doc, article, highlights, notes, draft?.passage);
  const pending = notes.filter(q => q.kind === "question" && !q.answer && !q.linkedAnswer);
  const localId = useRef(0);
  const collection = notes.some(q => q.kind === "thought")
    ? notes.some(q => q.kind === "question") ? "Notes" : "Thoughts"
    : "Questions";
  const resume = draft?.kind === "thought" ? "Resume thought" : "Resume question";
  function noteStatus(q: ReadingNote) {
    if (!marks.has(q.passage) || (q.answer && !marks.has(q.answer))) return "Needs review";
    return q.kind === "thought" ? "Thought" : q.answer || q.linkedAnswer ? "Answered" : "Open question";
  }
  const occupied = !!(draft || notes.length || highlights.length);
  const lifetime = memory?.temporary ? "Kept on this Mac until you close the document tab." :
    memory ? "Private to this Mac. Changes and drafts save automatically." : "Kept until you switch files or close this page.";

  // Normal navigation dismisses the margin. On arrival from the reading list
  // keep the note open, even when the original passage now needs review.
  useLayoutEffect(() => {
    if (!initialQuestion.current || !sheet.current) return;
    const question = notes.find(q => q.id === initialQuestion.current);
    initialQuestion.current = undefined;
    if (!question) return;
    sheet.current.querySelector<HTMLElement>(".question-entry strong")?.focus({ preventScroll: true });
    const mark = marks.get(question.passage);
    if (!mark) return;
    prepareDestination(article, mark.block);
    scrollToMatch(article.parentElement!, mark.formulas[0] ?? blocksOf(article)[mark.block], mark.ranges[0]);
  }, [article, marks, notes, open, visible]);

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
      const inside = !!sel && !sel.isCollapsed && article.contains(sel.anchorNode) && article.contains(sel.focusNode);
      selectedRange.current = inside && sel.rangeCount === 1 ? sel.getRangeAt(0).cloneRange() : null;
      setSelected(inside);
    }
    update();
    document.addEventListener("selectionchange", update);
    return () => document.removeEventListener("selectionchange", update);
  }, [article]);

  // WebKit clears the text selection on keyboard focus, including Tab
  // between actions. Restore it only while entering this selection's bar.
  function keepSelection() {
    const sel = document.getSelection();
    const range = selectedRange.current;
    if (sel?.isCollapsed && range && !range.collapsed && article.contains(range.commonAncestorContainer)) {
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }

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
  }, [selected, article, open, visible, repair?.picking]);

  useEffect(() => {
    if ((!occupied && !hasBookmarks) || !session) return;
    session.current = true;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener("beforeunload", warn);
    return () => { session.current = false; window.removeEventListener("beforeunload", warn); };
  }, [occupied, hasBookmarks, session]);

  useLayoutEffect(() => {
    if (!repair) return;
    // Never resume a hidden retargeting action after another tool or dismissal.
    const current = repair.draft ? repair.note === draft :
      repair.note ? notes.includes(repair.note) : highlights.includes(repair.original);
    if (!current || !visible || (!open && !repair.picking)) { setMode("list"); return; }
    if (!repair.picking) {
      const card = sheet.current;
      if (card) {
        card.scrollTop = 0;
        card.querySelector<HTMLButtonElement>("header button")?.focus({ preventScroll: true });
      }
      return;
    }
    const pane = article.parentElement!;
    const main = pane.parentElement!;
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
      event.preventDefault();
      document.getSelection()?.removeAllRanges();
      setMode("list");
      pane.focus({ preventScroll: true });
    }
    main.addEventListener("keydown", escape, true);
    return () => main.removeEventListener("keydown", escape, true);
  }, [article, repair, open, visible, notes, highlights, draft]);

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

  function highlighted(passage: ScorroAnchor) {
    const { block, start, end } = passage.match;
    return highlights.some(h => {
      const match = marks.get(h);
      return match?.block === block && match.start === start && match.end === end && h.quote === passage.quote;
    });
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
      if (!highlighted(passage)) {
        setHighlights([...highlights, passage]);
        setRecent({ message: memory?.temporary ? "Highlighted for this tab" : memory ? "Highlighted" : "Highlighted for this page", undo: () => setHighlights(highlights) });
      }
      return;
    }
    if (action === "answer") {
      setLinkState("idle");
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
    const next = { ...question, answer: passage, linkedAnswer: undefined };
    setNotes(items => items.map(q => q === question ? next : q));
    setRecent({
      message: passage ? "Answered" : "Question reopened",
      reopened: passage ? undefined : next,
      undo: () => setNotes(items => items.map(q => q === next ? question : q)),
    });
    setEvidence(undefined);
    if (passage) toggle();
  }

  async function linkAnswer(path: string, id: string) {
    if (!library || !evidence || linking) return;
    const card = sheet.current;
    setLinkState("linking");
    const undo = await library.link(path, id, evidence).catch(() => false as const);
    setLinkState(undo ? "idle" : "failed");
    // Keep Undo available after dismissal without disturbing a newer action.
    if (sheet.current !== card) {
      if (!sheet.current) setRecent(current => current ?? (undo ?
        { message: "Answer linked", undo } : { message: "Couldn’t link this answer." }));
      return;
    }
    if (!undo) {
      if (card) card.scrollTop = 0;
      return;
    }
    setRecent({ message: "Answer linked", undo });
    setEvidence(undefined);
    toggle();
  }

  async function undoRecent() {
    setRecent(undefined);
    const result = recent?.undo?.();
    if (result && !await result.catch(() => false)) {
      setRecent(current => current ?? { message: "Couldn’t undo. Check the original question." });
    }
  }

  function removeHighlight(h: ScorroAnchor) {
    setHighlights(highlights.filter(item => item !== h));
    setRecent({ message: "Highlight removed", undo: () => setHighlights(highlights) });
  }

  function repairButton(original: ScorroAnchor, note?: ReadingNote) {
    const isDraft = !!note && note === draft;
    if (isDraft ? draftLocated : marks.has(original)) return;
    const kind = !note ? "highlight" : original === note.answer ? "answer" : note.kind;
    return <button type="button" className="sc-reattach" onClick={() => {
      // Only materialize a possible match on request. It remains unmarked
      // until the reader has compared the two passages and confirmed.
      const candidate = candidates.get(original);
      const replacement = candidate && createAnchor(doc, candidate);
      setMode({ original, note, kind, replacement, suggestion: !!replacement, draft: isDraft });
      setRecent(undefined);
      document.getSelection()?.removeAllRanges();
      if (!open) toggle();
    }}>Reattach {isDraft ? "draft" : kind}…</button>;
  }

  function compare(target: Repair) {
    const replacement = selectionAnchor(article, doc);
    document.getSelection()?.removeAllRanges();
    if (!replacement) {
      setMode({ ...target, invalid: true });
      article.parentElement?.focus({ preventScroll: true });
      return;
    }
    setMode({ ...target, replacement, picking: false, suggestion: false, invalid: false });
    toggle();
  }

  function reattach({ replacement, note, kind, original, draft: isDraft }: Repair) {
    if (!replacement || replacement.id !== doc.input.id || replacement.revision !== doc.input.revision) return;
    if (isDraft) {
      if (!draft || draft !== note || draft.passage !== original) return;
      setDraft({ ...draft, passage: replacement });
      setRecent({ message: "Draft reattached", undo: () => setDraft(current =>
        current?.passage === replacement ? { ...current, passage: original } : current) });
    } else if (note) {
      const key = kind === "answer" ? "answer" : "passage";
      if (!notes.includes(note) || note[key] !== original) return;
      setNotes(notes.map(q => q === note ? { ...q, [key]: replacement } : q));
      setRecent({ message: kind === "answer" ? "Answer reattached" : "Note reattached", undo: () => setNotes(notes) });
    } else {
      if (!highlights.includes(original) || highlighted(replacement)) return;
      setHighlights(highlights.map(h => h === original ? replacement : h));
      setRecent({ message: "Highlight reattached", undo: () => setHighlights(highlights) });
    }
    setMode("list");
    toggle();
  }

  const saved = host && occupied ? createPortal(<section aria-label="Saved passages">
    {highlights.length > 0 && <>
      <h3>Highlights</h3>
      {highlights.map((h, i) => <div key={i}><div className="sc-excerpt">
        <button disabled={!marks.has(h)} onClick={() => visit(h)}>
          {!marks.has(h) && <small>Check original passage</small>}
          <Excerpt quote={h.quote} formula={marks.get(h)?.formulas[0]} />
        </button>
        <button aria-label="Remove highlight" title="Remove highlight"
          onClick={() => removeHighlight(h)}><Icon name="close" /></button>
      </div>{repairButton(h)}</div>)}
    </>}
    {notes.length > 0 && <>
      <h3>{collection}</h3>
      {notes.map(q => <div key={q.id}><div className="sc-excerpt">
        <button disabled={!marks.has(q.passage)} onClick={() => visit(q.passage)}>
          <small>{noteStatus(q)}</small>
          <span>{q.text}</span>
        </button>
      </div>{repairButton(q.passage, q)}{q.answer && repairButton(q.answer, q)}</div>)}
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
      onClick={() => { setGroup(undefined); setMode(draft ? "ask" : "list"); setRecent(undefined); toggle(); }}>
      <i aria-hidden="true">{collection === "Thoughts" || draft?.kind === "thought" ? "✎" : "?"}</i><span>{label}</span>
    </button>, summaryHost);
  // Removing the gutter button makes the reading pane the last child.
  // That sibling change can make WebKit revisit the whole article.
  if (!visible) return <>{saved}<ParagraphAction article={article} disabled /></>;
  if (repair?.picking) return <>
    {saved}
    <ParagraphAction article={article} />
    <div key={selected ? "compare" : "pick"} className={selected ? "question-actions" : "question-summary sc-pick"} ref={selected ? actions : undefined}
      onPointerDown={event => event.preventDefault()}>
      {selected ? <button onClick={() => compare(repair)}>Compare passages</button> :
        <span role="status">{repair.invalid ? "Select text within one paragraph or a single formula." :
          "Select a new passage for this " + repair.kind + "."}</span>}
      <button onClick={() => {
        document.getSelection()?.removeAllRanges();
        setMode("list");
        article.parentElement?.focus({ preventScroll: true });
      }}>Cancel</button>
    </div>
  </>;
  if (!open) return <>
    {saved}
    <ParagraphAction article={article} />
    {margins && !selected && notes.length > 0 && <MarginMarks article={article} marks={marks} notes={notes}
      show={items => {
        setGroup(items.map(item => item.id));
        setMode("list");
        setRecent(undefined);
        toggle();
      }} />}
    {!selected && summary}
    {selected && <div ref={actions} className="question-actions" onFocus={keepSelection} onPointerDown={event => event.preventDefault()}>
      <button onClick={() => begin("highlight")}><i aria-hidden="true" />Highlight</button>
      {draft ? <button onClick={() => { setMode("ask"); setRecent(undefined); toggle(); }}>{resume}</button> : <>
        <button onClick={() => begin("question")}>Question</button>
        <button onClick={() => begin("thought")}>Thought</button>
      </>}
      {(pending.length > 0 || !!library?.questions.length) && <button disabled={linking} onClick={() => begin("answer")}>This answers…</button>}
    </div>}
    {!selected && recent && <div className="question-summary">
      <span role="status">{recent.message}</span>
      {recent.undo && <button onClick={undoRecent}>Undo</button>}
    </div>}
  </>;
  const thought = draft?.kind === "thought";
  const title = typeof mode === "object" ? "Reattach " + (mode.draft ? "draft" : mode.kind) :
    { ask: thought ? "Thought" : "Question", answer: "This answers…", list: collection, unsupported: "Select a passage" }[mode];
  const duplicate = repair?.kind === "highlight" && repair.replacement && highlighted(repair.replacement);
  const shown = group ? notes.filter(q => group.includes(q.id)) : notes;
  const single = mode === "list" && shown.length === 1 ? shown[0] : undefined;
  const answered = single && noteStatus(single) === "Answered";
  return <>{saved}{summary}<section ref={sheet} className="sc-panel question-sheet" aria-label={title} data-answered={answered || undefined}
    data-thought={(mode === "ask" && thought || single?.kind === "thought" || repair?.kind === "thought") || undefined}>
    <header>{single ? noteStatus(single) : title}
      <button aria-label={repair ? "Cancel reattachment" : "Close " + collection.toLowerCase()} autoFocus={mode !== "ask"} onClick={toggle}><Icon name="close" /></button>
    </header>
    {repair && <div className="question-entry sc-review">
      {repair.note && <strong>{repair.note.text}</strong>}
      <small>Original passage</small>
      <Quote passage={repair.original} compare />
      {repair.replacement ? <>
        <small>{repair.suggestion ? "Possible match" : "Your selection"}</small>
        <Quote passage={repair.replacement} compare />
        {duplicate && <p>This passage is already highlighted.</p>}
      </> : <p>Choose where this {repair.kind} belongs in the updated document.</p>}
      <div className="question-row">
        <button onClick={() => {
          document.getSelection()?.removeAllRanges();
          setMode({ ...repair, picking: true });
          onPickPassage();
        }}>{repair.replacement ? "Choose another" : "Choose passage"}</button>
        {repair.replacement && <button className="primary" disabled={duplicate} onClick={() => reattach(repair)}>
          Reattach {repair.draft ? "draft" : repair.kind}
        </button>}
      </div>
    </div>}
    {mode === "unsupported" && <p>Choose a shorter passage within one paragraph or a single formula. Some complex selections can’t be attached yet.</p>}
    {mode === "ask" && draft && <form onSubmit={e => {
      e.preventDefault();
      if (!draft.text.trim()) return;
      setNotes(items => [...items, { ...draft, text: draft.text.trim() }]);
      setDraft(undefined);
      toggle();
    }}>
      <Quote passage={draft.passage} />
      {!draftLocated && <div className="question-row"><span>Needs review</span>{repairButton(draft.passage, draft)}</div>}
      <textarea autoFocus aria-label={"Your " + draft.kind}
        placeholder={thought ? "What stands out here?" : "What do you want to understand?"} rows={3} maxLength={2048}
        value={draft.text} onChange={e => setDraft({ ...draft, text: e.currentTarget.value })} />
      <div className="question-row">
        <button onClick={() => { setDraft(undefined); toggle(); }} type="button">Discard draft</button>
        <button className="primary" disabled={!draft.text.trim()}>Keep {draft.kind}</button>
      </div>
    </form>}
    {mode === "answer" && evidence && <>
      {linkState === "failed" && <p role="alert">Couldn’t link this answer. Check that the question is still open.</p>}
      {linking && <p role="status">Linking answer…</p>}
      <Quote passage={evidence} />
      {pending.map(q => <button key={q.id} className="question-choice" disabled={linking} onClick={() => answer(q, evidence)}>
        <small>{q.passage.path.at(-1) || "Open question"}</small>{q.text}
      </button>)}
      {library && <OtherQuestions questions={library.questions} linking={linking} onLink={linkAnswer} />}
    </>}
    {mode === "list" && shown.map(q => <div className="question-entry" key={q.id}>
      {!single && <small>{noteStatus(q)}</small>}
      <Quote passage={q.passage} />
      <strong tabIndex={-1}>{q.text}</strong>
      {q.answer && (marks.has(q.answer) ?
        <button className="question-choice" aria-label="Go to answer" onClick={() => visit(q.answer!)}>
          <small>{q.answer.path.at(-1) || "Go to answer"} ↗</small>{q.answer.quote}
        </button> : <Quote passage={q.answer} />)}
      {q.linkedAnswer && (library ?
        <button className="question-choice" aria-label="Go to linked answer" onClick={() => library.visit(q.linkedAnswer!, q.id)}>
          <small>Go to linked answer ↗</small>{q.linkedAnswer.quote}
        </button> : <Quote passage={q.linkedAnswer} />)}
      <div className="question-row">
        {marks.has(q.passage) ? <button onClick={() => visit(q.passage)}>Go to {q.kind}</button> : repairButton(q.passage, q)}
        {q.answer && repairButton(q.answer, q)}
        {(q.answer || q.linkedAnswer) && <button onClick={() => answer(q)}>Reopen</button>}
        {recent?.reopened === q && <button onClick={undoRecent}>Undo</button>}
        <button onClick={() => {
          setNotes(notes.filter(item => item !== q));
          setRecent({ message: q.kind === "thought" ? "Thought removed" : "Question removed", undo: () => setNotes(notes) });
          toggle();
        }}>Remove</button>
      </div>
    </div>)}
    {mode === "list" && shown.length < notes.length && <button className="sc-all-notes" onClick={() => {
      setGroup(undefined);
      if (sheet.current) sheet.current.scrollTop = 0;
      sheet.current?.querySelector<HTMLButtonElement>("header button")?.focus({ preventScroll: true });
    }}>All notes · {notes.length}</button>}
    <footer>{lifetime}</footer>
  </section></>;
});
