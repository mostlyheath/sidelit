import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type RefObject, type ReactNode } from "react";
import { blockText, SCORRO_LIMIT, type ScorroInput } from "@sidelit/scorro";
import { Appearance, useReadingPreferences, readingStyle, type Preferences } from "./Appearance";
import { Questions } from "./Questions";
import type { ReadingMemory } from "./memory";
import { Contents } from "./Contents";
import { Icon } from "./Icon";
import { Find } from "./Find";
import { mountPage, observePosition, place, prepareDestination, reveal, type Place, type ReadingState } from "./surface";
import "@sidelit/scorro/page.css";
import "./reader.css";

export interface ReaderProps {
  input: ScorroInput;
  title: string;
  onClose?: () => void;
  onLink?: (href: string) => void;
  tools?: ReactNode;
  memory?: ReadingMemory;
  occupied?: RefObject<boolean>;
}

type Panel = "settings" | "find" | "reference" | "margin";
interface Reference { href: string; label: string; block?: number }

export function Reader(props: ReaderProps) {
  // Keep the reader's typography across files, but never reuse a different revision's locations.
  const [prefs, setPrefs, notice] = useReadingPreferences();
  return <ReadingSession key={JSON.stringify([props.input.id, props.input.revision])} {...props}
    prefs={prefs} setPrefs={setPrefs} notice={notice} />;
}

function ReadingSession({ input, title, onClose, onLink, tools, memory, occupied, prefs, setPrefs, notice }: ReaderProps & {
  prefs: Preferences;
  notice?: string;
  setPrefs: (prefs: Preferences) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLElement>(null);
  const progress = useRef<HTMLDivElement>(null);
  const settings = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLButtonElement>(null);
  const contents = useRef<HTMLButtonElement>(null);
  const sidebarId = useId();
  const [reading, setReading] = useState<ReadingState>({ stage: "loading" });
  const { stage, doc } = reading;
  const ready = stage === "ready";
  const [sidebar, setSidebar] = useState(false);
  const [width, setWidth] = useState(0);
  const [smallPage, setSmallPage] = useState(false);
  const [focus, setFocus] = useState(false);
  const [panel, setPanel] = useState<Panel>();
  const [ref, setRef] = useState<Reference>();
  const [summaryHost, setSummaryHost] = useState<HTMLDivElement | null>(null);
  const [marksHost, setMarksHost] = useState<HTMLDivElement | null>(null);
  const { id, revision, text } = input;
  const [position] = useState(() => memory?.position?.revision === revision ? memory.position :
    { revision, place: { block: 0, fraction: 0 }, bookmarks: [] as number[] });
  const [bookmarks, setBookmarks] = useState(position.bookmarks);
  const [current, setCurrent] = useState(0);
  const [past, setPast] = useState<Place[]>([]);
  const [future, setFuture] = useState<Place[]>([]);
  const beforeReflow = useRef<Place | null>(null);
  const compact = width < 680;
  const marked = bookmarks.includes(current);

  const capture = useCallback(() => place(view.current!, page.current!), []);
  const remember = useCallback((direction: "back" | "forward" | "jump" = "jump") => {
    const from = capture();
    if (direction === "back") {
      setPast(p => p.slice(0, -1));
      setFuture(f => [...f, from]);
    } else {
      setPast(p => [...p.slice(-49), from]);
      setFuture(f => direction === "jump" ? [] : f.slice(0, -1));
    }
  }, [capture]);
  const jump = useCallback((to: Place, direction: "back" | "forward" | "jump" = "jump") => {
    remember(direction);
    prepareDestination(page.current!, to.block);
    reveal(view.current!, page.current!, to);
    if (direction !== "jump") {
      setPanel(undefined);
      view.current?.focus({ preventScroll: true });
    }
  }, [remember]);
  const go = useCallback((block: number) => {
    if (compact) setSidebar(false);
    setPanel(undefined);
    jump({ block, fraction: 0 });
    view.current?.focus({ preventScroll: true });
  }, [compact, jump]);

  const change = (next: Preferences) => {
    beforeReflow.current = capture();
    setPrefs(next);
  };
  const toggleSidebar = () => {
    beforeReflow.current = capture();
    setSidebar(!sidebar);
    setPanel(undefined);
  };
  useLayoutEffect(() => {
    if (beforeReflow.current) reveal(view.current!, page.current!, beforeReflow.current);
    beforeReflow.current = null;
  }, [sidebar, prefs, focus, width]);
  useLayoutEffect(() => {
    const el = root.current!;
    const pane = view.current!;
    const measure = () => {
      setWidth(el.clientWidth);
      setSmallPage(pane.clientWidth < 560);
    };
    const observer = new ResizeObserver(measure);
    measure();
    observer.observe(el);
    observer.observe(pane);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => { view.current?.focus({ preventScroll: true }); }, []);
  useLayoutEffect(() => {
    if (text.length > SCORRO_LIMIT) {
      setReading({ stage: "failed", error: "This file exceeds Scorro’s trial limit of 4,194,304 UTF-16 code units." });
      return;
    }
    const pane = view.current!;
    const article = page.current!;
    return mountPage(article, pane, { id, revision, text }, state => {
      if (state.stage === "ready" && memory) {
        memory.position = position;
        // The reader may already have scrolled the streamed preview.
        if (pane.scrollTop < 1 && (position.place.block || position.place.fraction)) {
          prepareDestination(article, position.place.block);
          reveal(pane, article, position.place);
        }
      }
      setReading(state);
    }, (href, label, block) => {
      setRef({ href, label, block });
      setPanel("reference");
    });
  }, [id, revision, text, memory, position]);
  useEffect(() => observePosition(view.current!, page.current!, (spot, fraction) => {
    if (ready) position.place = spot;
    setCurrent(spot.block);
    if (progress.current) progress.current.style.transform = "scaleX(" + fraction + ")";
  }), [ready, position]);

  function show(next: Panel) {
    if (compact) setSidebar(false);
    setPanel(panel === next ? undefined : next);
  }
  function closePanel() {
    setPanel(undefined);
    (focus ? view : panel === "settings" ? settings : panel === "find" ? search : view).current?.focus({ preventScroll: true });
  }
  const toggleMargin = useCallback(() => {
    if (compact) setSidebar(false);
    if (panel === "margin") view.current?.focus({ preventScroll: true });
    setPanel(panel === "margin" ? undefined : "margin");
  }, [compact, panel]);
  function toggleFocus() {
    beforeReflow.current = capture();
    setPanel(undefined);
    setSidebar(false);
    setFocus(!focus);
    view.current?.focus({ preventScroll: true });
  }
  function closeLayer() {
    if (panel) closePanel();
    else if (sidebar) { toggleSidebar(); contents.current?.focus(); }
    else if (focus) toggleFocus();
    else onClose?.();
  }
  function bookmark() {
    position.bookmarks = marked ? bookmarks.filter(i => i !== current) : [...bookmarks, current].sort((a, b) => a - b);
    setBookmarks(position.bookmarks);
  }
  const reference = ref?.block === undefined || !doc ? "" : blockText(doc, ref.block);
  const action = marked ? "Remove bookmark" : "Bookmark this passage";

  return <div className="scorro scorro-reader" ref={root} data-paper={prefs.theme} style={readingStyle(prefs)}
    data-state={stage} data-focus={focus || undefined} data-compact={compact || undefined}
    onKeyDown={e => {
      if (e.defaultPrevented || e.nativeEvent.isComposing) return;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeLayer(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f" && ready) {
        e.preventDefault();
        e.stopPropagation();
        if (compact) setSidebar(false);
        setPanel("find");
        root.current?.querySelector<HTMLInputElement>(".sc-find input")?.select();
      }
    }}>
    <header className="sc-top">
      <button ref={contents} title="Contents" aria-label="Contents" aria-controls={sidebarId} aria-expanded={sidebar}
        onClick={toggleSidebar}><Icon name="contents" /></button>
      {tools}
      {past.length > 0 && <button title="Back" aria-label="Back" onClick={() => jump(past.at(-1)!, "back")}><Icon name="back" /></button>}
      {future.length > 0 && <button title="Forward" aria-label="Forward" onClick={() => jump(future.at(-1)!, "forward")}><Icon name="forward" /></button>}
      <div className="sc-questions" ref={setSummaryHost} />
      <div className="sc-title" title={title}>{title}</div>
      <button ref={search} title="Find in document" aria-label="Find in document" disabled={!ready}
        aria-expanded={panel === "find"} onClick={() => show("find")}><Icon name="find" /></button>
      <button className="sc-aa" ref={settings} title="Reading settings" aria-label="Reading settings"
        aria-expanded={panel === "settings"} onClick={() => show("settings")}>Aa</button>
      <button title={action} aria-label={action} disabled={!ready || !doc?.root.children.length}
        aria-pressed={marked} onClick={bookmark}><Icon name="bookmark" /></button>
      <button title="Focus mode" aria-label="Focus mode" onClick={toggleFocus}><Icon name="focus" /></button>
      {onClose && <button title="Close reader" aria-label="Close reader" onClick={onClose}><Icon name="close" /></button>}
      <div ref={progress} hidden={!prefs.progress} className="sc-progress" />
    </header>
    <div className="sc-main">
      {sidebar && <Contents id={sidebarId} doc={doc} stage={stage} current={current} bookmarks={bookmarks} go={go}
        marks={<div ref={setMarksHost} />} />}
      <div className="sc-scroll" ref={view} tabIndex={0} role="region" aria-label="Reading pane"
        onClick={e => {
          if ((e.target as Element).closest("a, button, summary, input") || !window.getSelection()?.isCollapsed) return;
          if (panel) closePanel();
          else if (compact && sidebar) toggleSidebar();
          else if (focus) toggleFocus();
        }}>
        <article aria-label={title} ref={page} className="scorro-page" />
        {stage === "failed" && <p role="alert" className="sc-message">{reading.error}</p>}
        {ready && !doc?.root.children.length && <p className="sc-message">This document is empty.</p>}
      </div>
      {!ready && stage !== "failed" && <div className="sc-load" role="status">
        {stage === "loading" ? "Opening…" : stage === "preview" ? "Preview · Indexing full document…" : "Drawing remaining passages…"}
      </div>}
      {focus && <button className="sc-restore" aria-label="Exit focus mode" onClick={toggleFocus}><Icon name="close" /></button>}
      {ready && doc && page.current && (!memory || memory.update) && <Questions memory={memory} session={occupied} host={marksHost} summaryHost={summaryHost}
        doc={doc} article={page.current} go={go}
        visible={!focus && (!panel || panel === "margin") && !(compact && sidebar)}
        open={panel === "margin"} toggle={toggleMargin} />}
      {panel === "find" && ready && doc && <Find doc={doc} page={page} remember={remember} close={closePanel} />}
      {panel === "settings" && <section className="sc-panel sc-settings" aria-label="Reading settings">
        <header>Reading settings<button autoFocus aria-label="Close settings" onClick={closePanel}><Icon name="close" /></button></header>
        <Appearance notice={notice} prefs={prefs} compact={smallPage} apply={change} />
      </section>}
      {panel === "reference" && ref && <section className="sc-panel sc-cite" aria-label="Reference">
        <header>Reference<button autoFocus aria-label="Close reference" onClick={closePanel}><Icon name="close" /></button></header>
        {ref.href.startsWith("#") ? ref.block === undefined ? <p>{ready ? "Section unavailable" : "Still indexing this document"}</p> :
          <><p>{reference.slice(0, 500)}{reference.length > 500 && "…"}</p>
          <button className="sc-follow" disabled={!ready} onClick={() => go(ref.block!)}>Go to passage</button></> :
          <><strong>{ref.label}</strong><p>{ref.href}</p>{onLink &&
            <button className="sc-follow" onClick={() => { closePanel(); onLink(ref.href); }}>Open link ↗</button>}</>}
      </section>}
    </div>
  </div>;
}
