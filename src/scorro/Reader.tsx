import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type RefObject, type ReactNode } from "react";
import { resolveAnchors, SCORRO_LIMIT, type ScorroInput } from "@sidelit/scorro";
import { updatePage } from "@sidelit/scorro/reader";
import { loadDocument, proseDocument } from "@sidelit/scorro/loader";
import { Appearance, useReadingPreferences, readingStyle, type ReadingPreferences } from "./Appearance";
import { Questions } from "./Questions";
import type { ReadingMemory, QuestionLibrary, ReadingTarget } from "./memory";
import type { ReaderHistory } from "../reading";
import { capturePlace, followPlace, restorePlace, type ReturnPlace } from "./resume";
import { useBookmarks } from "./bookmarks";
import { ReadingTools, type ReadingWorkspace } from "../ReadingTools";
import { Contents, sectionAt } from "./Contents";
import { Icon } from "./Icon";
import { useTables } from "./Tables";
import { useFigures, type BundledFigure } from "./figures";
import type { LocalImage } from "../api";
import { CitationReturn, ReferencePanel, type Citation, type Reference } from "./Reference";
import { lineMatch } from "./line-match";
import { Find, showMatch } from "./Find";
import { mountPage, observePosition, prepareDestination, prepareReflow, type Place, type ReadingState } from "./surface";
import "@sidelit/scorro/page.css";
import "./reader.css";

export interface ReaderProps {
  input: ScorroInput;
  /** Saved snapshots of one read-only file may reuse their mounted blocks. */
  refreshable?: boolean;
  title: string;
  detail?: string;
  onClose?: () => void;
  onLink?: (href: string) => void;
  loadImage?: (reference: string) => Promise<LocalImage>;
  bundledFigure?: BundledFigure;
  tools?: ReactNode;
  workspace?: ReadingWorkspace;
  memory?: ReadingMemory;
  library?: QuestionLibrary;
  destination?: ReadingTarget;
  onReady?: (revision: string) => void;
  history?: ReaderHistory;
  occupied?: RefObject<boolean>;
}

type Panel = "settings" | "find" | "reference" | "margin";
type Visit = ReturnPlace & { citation?: Citation };

export function Reader(props: ReaderProps) {
  const preferences = useReadingPreferences();
  return <ConfiguredReader {...props} preferences={preferences} />;
}

export function ConfiguredReader({ preferences, ...props }: ReaderProps & { preferences: ReadingPreferences }) {
  const refreshable = !!props.refreshable && !props.workspace && !props.memory && !props.history &&
    !props.library && !props.destination && !props.loadImage && !props.bundledFigure;
  const key = JSON.stringify([props.input.id, refreshable ? null : props.input.revision]);
  return <ReadingSession key={key} {...props} refreshable={refreshable} preferences={preferences} />;
}

function ReadingSession({ input, refreshable, title, detail, onClose, onLink, loadImage, bundledFigure, tools, workspace, memory, library, destination, onReady, history, occupied, preferences }: ReaderProps & {
  preferences: ReadingPreferences;
}) {
  const [prefs, setPrefs, notice, beforeTypeChange, layoutOwner] = preferences;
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
  const complete = stage === "ready";
  const navigable = complete || !!reading.navigable;
  const canFind = stage !== "failed";
  const [sidebar, setSidebar] = useState(false);
  const [width, setWidth] = useState(0);
  const [smallPage, setSmallPage] = useState(false);
  const [focus, setFocus] = useState(false);
  const target = destination ?? library?.target;
  const [panel, setPanel] = useState<Panel | undefined>(target?.noteId && memory?.notes.some(q => q.id === target.noteId) ? "margin" : undefined);
  const [ref, setRef] = useState<Reference>();
  const [summaryHost, setSummaryHost] = useState<HTMLDivElement | null>(null);
  const [marksHost, setMarksHost] = useState<HTMLDivElement | null>(null);
  const { id, revision, text } = input;
  const label = detail ? title + " · " + detail : title;
  const resume = useRef(prefs.resume);
  useLayoutEffect(() => { resume.current = prefs.resume; }, [prefs.resume]);
  const [missing, setMissing] = useState(false);
  useEffect(() => { if (complete && doc?.input.revision === revision) onReady?.(revision); }, [complete, doc, revision, onReady]);
  useLayoutEffect(() => {
    if (!navigable || !doc || !target) return;
    if (target.noteId && !memory?.notes.some(q => q.id === target.noteId)) setMissing(true);
    if (!target.passage) return;
    const [result] = resolveAnchors(doc, [target.passage]);
    if (!("match" in result)) { setMissing(true); return; }
    const clear = showMatch(doc, page.current!, result.match);
    const timer = setTimeout(clear, 6000);
    return () => { clearTimeout(timer); clear(); };
  }, [navigable, doc, target, memory]);
  useEffect(() => {
    if (!missing) return;
    const timer = setTimeout(() => setMissing(false), 6500);
    return () => clearTimeout(timer);
  }, [missing]);
  const [sourceOnly, setSourceOnly] = useState(false);
  useLayoutEffect(() => {
    if (!navigable || !doc || !target) return;
    if (target.restore) {
      if (target.restore.revision !== revision) { setMissing(true); return; }
      prepareDestination(page.current!, target.restore.place.block);
      restorePlace(view.current!, page.current!, doc, target.restore.place);
    }
    if (!target.search) return;
    const hit = lineMatch(doc, target.search);
    if (!hit) { setSourceOnly(true); return; }
    const clear = showMatch(doc, page.current!, hit);
    const timer = setTimeout(clear, 5000);
    return () => { clearTimeout(timer); clear(); };
  }, [navigable, doc, revision, target]);
  const [current, setCurrent] = useState(0);
  const section = workspace?.tabbed && doc ? doc.headings[sectionAt(doc.headings, current)]?.title : undefined;
  const [past, setPast] = useState<Visit[]>([]);
  const [future, setFuture] = useState<Visit[]>([]);
  const beforeReflow = useRef<ReturnPlace | null>(null);
  const compact = width < 680;
  const twoRows = workspace && width > 0 && width <= 520;
  const { bookmarks, marked, toggle, remove, notice: bookmarkNotice } = useBookmarks(navigable ? doc : undefined, current, memory);

  useFigures(complete ? doc : undefined, complete ? page.current : null, loadImage, bundledFigure);
  useTables(complete ? page.current : null, doc);

  const capture = useCallback(() => capturePlace(view.current!, page.current!, navigable ? doc : undefined), [doc, navigable]);
  const originRef = workspace?.origin;
  const path = workspace?.path;
  useLayoutEffect(() => {
    if (!originRef || !path || !navigable) return;
    originRef.current = () => ({ path, revision, place: capture() });
    return () => { originRef.current = null; };
  }, [originRef, navigable, path, revision, capture]);
  const remember = useCallback((direction: "back" | "forward" | "jump" = "jump", citation?: Citation) => {
    const from = { ...capture(), citation };
    if (direction === "back") {
      setPast(p => p.slice(0, -1));
      setFuture(f => [...f, from]);
    } else {
      setPast(p => [...p.slice(-49), from]);
      setFuture(f => direction === "jump" ? [] : f.slice(0, -1));
    }
  }, [capture]);
  const jump = useCallback((to: Visit, direction: "back" | "forward" | "jump" = "jump") => {
    const pane = view.current!;
    const citation = to.citation;
    // Carry the source through Back and Forward, but don't tie a later
    // detour to an old link if the reader has moved on.
    const origin = citation?.origin;
    let next = citation;
    if (origin && citation && direction !== "back") {
      const position = (origin.getBoundingClientRect().top - pane.getBoundingClientRect().top) / pane.clientHeight;
      next = position >= 0 && position <= 1 ? { ...citation, position } : undefined;
    }
    remember(direction, next);
    prepareDestination(page.current!, to.block);
    restorePlace(view.current!, page.current!, doc, to);
    if (direction !== "jump") setPanel(undefined);
    if (direction === "back" && citation && origin && page.current?.contains(origin)) {
      pane.scrollTop += origin.getBoundingClientRect().top - pane.getBoundingClientRect().top - pane.clientHeight * citation.position;
      origin.focus({ preventScroll: true });
    } else if (direction !== "jump" || citation) pane.focus({ preventScroll: true });
  }, [doc, remember]);
  const goBookmark = useCallback((spot: Place) => {
    if (compact) setSidebar(false);
    setPanel(undefined);
    jump(spot);
    view.current?.focus({ preventScroll: true });
  }, [compact, jump]);
  const go = useCallback((block: number) => goBookmark({ block, fraction: 0 }), [goBookmark]);
  const pickPassage = useCallback(() => {
    if (sidebar) beforeReflow.current = capture();
    setSidebar(false);
    setPanel(undefined);
    view.current?.focus({ preventScroll: true });
  }, [capture, sidebar]);

  // Capture the passage before either Settings or Aa changes the page layout.
  useLayoutEffect(() => {
    if (!navigable) return;
    beforeTypeChange.current = () => {
      beforeReflow.current = capture();
      prepareReflow(page.current!, beforeReflow.current.block);
    };
    return () => { beforeTypeChange.current = null; };
  }, [beforeTypeChange, capture, navigable]);
  const toggleSidebar = () => {
    beforeReflow.current = capture();
    if (!sidebar && workspace?.sidebar) workspace.action("sidebar");
    setSidebar(!sidebar);
    setPanel(undefined);
  };
  useLayoutEffect(() => {
    if (!sidebar) return;
    const nav = document.getElementById(sidebarId);
    const heading = nav?.querySelector<HTMLElement>('[aria-current="location"]') ??
      nav?.querySelector<HTMLElement>(".sc-item:enabled") ?? nav?.querySelector("h2");
    heading?.focus({ preventScroll: true });
  }, [sidebar, sidebarId]);
  useLayoutEffect(() => {
    if (beforeReflow.current) restorePlace(view.current!, page.current!, doc, beforeReflow.current);
    beforeReflow.current = null;
  }, [sidebar, prefs, focus, width, doc]);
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
  const mounted = useRef<ReadingState["doc"]>(undefined);
  const release = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => () => {
    release.current?.();
    release.current = undefined;
    mounted.current = undefined;
  }, []);
  useLayoutEffect(() => {
    const pane = view.current!;
    const article = page.current!;
    function publish(state: ReadingState) {
      mounted.current = state.stage === "ready" ? state.doc : undefined;
      if (refreshable && (state.stage === "ready" || state.stage === "loading")) {
        // History and references contain positions and elements from the old revision.
        setPast([]);
        setFuture([]);
        setRef(undefined);
        setPanel(panel => panel === "reference" || panel === "margin" ? undefined : panel);
      }
      setReading(state);
    }
    function open() {
      release.current?.();
      release.current = undefined;
      if (text.length > SCORRO_LIMIT) {
        publish({ stage: "failed", error: "This file is too large for Reading View. Open Source to read it." });
        return;
      }
      if (refreshable) {
        pane.scrollTop = 0;
        setCurrent(0);
        publish({ stage: "loading" });
      }
      let interrupted = false;
      let stop: (() => void) | undefined;
      // Replacing a preview can deliver a scroll notification at the origin.
      // A real movement, even one followed by Home, wins over restoration.
      const interrupt = () => { if (pane.scrollTop !== 0) interrupted = true; };
      pane.addEventListener("scroll", interrupt);
      const source = { id, revision, text };
      const prose = import.meta.env.SIDELIT_PLATFORM === "embedded" ? proseDocument(source) : undefined;
      const unmount = mountPage(article, pane, prose ?? source, state => {
        // Only desktop panes that already defer wrapping can afford some
        // real line layout. Keep large individual blocks and dense files lazy.
        if (import.meta.env.SIDELIT_PLATFORM === "darwin" && state.stage === "drawing" &&
            state.doc && state.doc.root.children.length <= 16384 && article.querySelector(".sc-unread") &&
            state.doc.root.children.every(({ position }) => position?.start.offset !== undefined &&
              position.end.offset !== undefined && position.end.offset - position.start.offset <= 8192)) {
          article.classList.add("sc-partial-layout");
        }
        if (state.stage === "failed") {
          stop?.();
          stop = undefined;
        }
        if (!stop && (state.stage === "ready" || state.navigable) && state.doc && history) {
          pane.removeEventListener("scroll", interrupt);
          const selection = window.getSelection();
          if (selection && !selection.isCollapsed && article.contains(selection.anchorNode)) interrupted = true;
          stop = followPlace(pane, article, state.doc, history, () => resume.current, interrupted || !!target, () => setMissing(true));
        }
        publish(state);
      }, (href, label, block, origin) => {
        setRef({ href, label, block, origin });
        setPanel("reference");
      }, layoutOwner);
      release.current = () => {
        pane.removeEventListener("scroll", interrupt);
        stop?.();
        article.classList.remove("sc-partial-layout");
        unmount();
      };
    }
    const previous = mounted.current;
    if (!refreshable || !previous || text.length > SCORRO_LIMIT) return open();
    const patch = updatePage(article, pane, previous, { id, revision, text });
    if (!patch) return open();
    if (!("apply" in patch)) return publish({ stage: "ready", doc: patch });
    const controller = new AbortController();
    void loadDocument(patch.source, controller.signal).then(fragment => {
      if (controller.signal.aborted || mounted.current !== previous) return;
      const next = patch.apply(fragment);
      if (next) publish({ stage: "ready", doc: next });
      else open();
    }).catch(() => { if (!controller.signal.aborted) open(); });
    return () => controller.abort();
  }, [id, revision, text, refreshable, history, target, layoutOwner]);
  useEffect(() => observePosition(view.current!, page.current!, (spot, fraction) => {
    setCurrent(spot.block);
    if (progress.current) progress.current.style.transform = "scaleX(" + fraction + ")";
  }), [navigable]);

  // Only a floating Library can cover another control. Keep a docked one open.
  const closeLibrary = workspace?.sidebar ? workspace.action : undefined;
  const clearOverlays = useCallback(() => {
    if (compact) setSidebar(false);
    if (window.innerWidth <= 720) closeLibrary?.("sidebar");
  }, [compact, closeLibrary]);
  function show(next: Panel) {
    clearOverlays();
    setPanel(panel === next ? undefined : next);
  }
  function closePanel() {
    setPanel(undefined);
    if (panel === "reference" && ref?.origin.isConnected) {
      ref.origin.focus({ preventScroll: true });
      return;
    }
    (focus ? view : panel === "settings" ? settings : panel === "find" ? search : view).current?.focus({ preventScroll: true });
  }
  const toggleMargin = useCallback(() => {
    clearOverlays();
    if (panel === "margin") view.current?.focus({ preventScroll: true });
    setPanel(panel === "margin" ? undefined : "margin");
  }, [clearOverlays, panel]);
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
    else if (workspace?.sidebar) workspace.action("sidebar");
    else onClose?.();
  }
  const findCommand = workspace?.find;
  useLayoutEffect(() => {
    if (!findCommand || !canFind) return;
    findCommand.current = () => {
      clearOverlays();
      setFocus(false);
      setPanel("find");
      root.current?.querySelector<HTMLInputElement>(".sc-find input")?.select();
    };
    return () => { findCommand.current = null; };
  }, [findCommand, canFind, clearOverlays]);
  const last = past.at(-1);
  const action = marked ? "Remove bookmark" : "Bookmark this passage";
  const bookmark = {
    label: action, icon: <Icon name="bookmark" />, pressed: marked, run: () => toggle(capture()),
    disabled: !navigable || !doc?.root.children.length || !!memory && !memory.saveBookmarks,
  };
  const focusAction = { label: "Focus mode", icon: <Icon name="focus" />, run: toggleFocus };
  const runningTitle = <div className="sc-title" title={label}>
    <span>{workspace?.tabbed ? section : title}</span>{!workspace?.tabbed && detail && <><span className="sc-divider"> · </span><span className="sc-detail">{detail}</span></>}
  </div>;
  const closeButton = workspace && !workspace.tabbed &&
    <button title="Close document" aria-label="Close document" onClick={workspace.close}><Icon name="close" /></button>;

  return <div className="scorro scorro-reader" ref={root} data-paper={prefs.theme} style={readingStyle(prefs)}
    data-state={stage} data-focus={focus || undefined} data-compact={compact || undefined} data-margins={prefs.margins}
    onKeyDown={e => {
      if (e.defaultPrevented || e.nativeEvent.isComposing) return;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeLayer(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f" && canFind) {
        e.preventDefault();
        e.stopPropagation();
        clearOverlays();
        setPanel("find");
        root.current?.querySelector<HTMLInputElement>(".sc-find input")?.select();
      }
    }}>
    <header className="sc-top" data-stacked={twoRows || undefined}>
      {workspace && <button title="Library" aria-label="Library" aria-expanded={workspace.sidebar}
        onClick={() => {
          beforeReflow.current = capture();
          setPanel(undefined);
          setSidebar(false);
          workspace.action("sidebar");
        }}><Icon name="library" /></button>}
      {twoRows && <>{runningTitle}{closeButton}<div className="sc-row-break" /></>}
      <button ref={contents} title="Contents" aria-label="Contents" aria-controls={sidebarId} aria-expanded={sidebar}
        onClick={toggleSidebar}><Icon name="contents" /></button>
      {tools}
      {!past.length && workspace?.back && <button title="Back to previous passage" aria-label="Back" onClick={workspace.back}><Icon name="back" /></button>}
      {past.length > 0 && <button title="Back" aria-label="Back" onClick={() => jump(past.at(-1)!, "back")}><Icon name="back" /></button>}
      {future.length > 0 && <button title="Forward" aria-label="Forward" onClick={() => jump(future.at(-1)!, "forward")}><Icon name="forward" /></button>}
      <div className="sc-questions" ref={setSummaryHost} />
      {!twoRows && runningTitle}
      <button ref={search} title="Find in document" aria-label="Find in document" disabled={!canFind}
        aria-expanded={panel === "find"} onClick={() => show("find")}><Icon name="find" /></button>
      <button className="sc-aa" ref={settings} title="Reading settings" aria-label="Reading settings"
        aria-expanded={panel === "settings"} onClick={() => show("settings")}>Aa</button>
      {(!workspace || !compact) && <>
        <button title={action} aria-label={action} disabled={bookmark.disabled}
          aria-pressed={marked} onClick={bookmark.run}>{bookmark.icon}</button>
        <button title="Focus mode" aria-label="Focus mode" onClick={toggleFocus}>{focusAction.icon}</button>
      </>}
      {workspace && <>
        <ReadingTools workspace={workspace} actions={compact ? [bookmark, focusAction] : undefined}
          onOpen={() => { clearOverlays(); setPanel(undefined); }} />
        {!twoRows && closeButton}
      </>}
      {onClose && <button title="Close reader" aria-label="Close reader" onClick={onClose}><Icon name="close" /></button>}
      <div ref={progress} hidden={!prefs.progress} className="sc-progress" />
    </header>
    <div className="sc-main">
      {sidebar && <Contents id={sidebarId} doc={doc} stage={stage} navigable={navigable} current={current} bookmarks={bookmarks} go={go}
        lifetime={memory?.temporary ? "tab" : memory?.saveBookmarks ? "saved" : "page"} removeBookmark={remove} goBookmark={goBookmark}
        marks={<div ref={setMarksHost} />} />}
      <div className="sc-scroll" ref={view} tabIndex={0} role="region" aria-label="Reading pane"
        onClick={e => {
          if ((e.target as Element).closest("a, button, summary, input") || !window.getSelection()?.isCollapsed) return;
          if (panel) closePanel();
          else if (compact && sidebar) toggleSidebar();
          else if (focus) toggleFocus();
        }}>
        <article aria-label={label} ref={page} className="scorro-page" />
        {stage === "failed" && <p role="alert" className="sc-message">{reading.error}
          {workspace && <button onClick={() => workspace.action("mode-source")}>Open Source</button>}
        </p>}
        {navigable && !doc?.root.children.length && <p className="sc-message">This document is empty.</p>}
      </div>
      {!complete && stage !== "failed" && <div className="sc-load" role="status">
        {stage === "loading" ? "Opening…" : stage === "preview" ? "Preview · Indexing full document…" : "Drawing remaining passages…"}
      </div>}
      {sourceOnly && !focus && workspace && <div className="sc-load sc-return-notice sc-source-only" role="status">
        Match unavailable in Reading View.
        <button onClick={() => workspace.action("mode-source")}>Open Source at line {target?.search?.line}</button>
        <button aria-label="Dismiss search notice" onClick={() => setSourceOnly(false)}><Icon name="close" /></button>
      </div>}
      {focus && <button className="sc-restore" aria-label="Exit focus mode" onClick={toggleFocus}><Icon name="close" /></button>}
      {!focus && (bookmarkNotice || missing) && <div className="sc-load sc-return-notice" role="status">
        {bookmarkNotice ?? (target ? "The saved passage couldn’t be verified in this document." : "This document changed. Your last passage couldn’t be located.")}
      </div>}
      {complete && doc && page.current && (!memory || memory.update) && <Questions key={doc.input.revision} library={library} memory={memory} session={occupied} host={marksHost} summaryHost={summaryHost}
        hasBookmarks={bookmarks.length > 0} onPickPassage={pickPassage} margins={prefs.margins}
        doc={doc} article={page.current} go={go}
        visible={!focus && (!panel || panel === "margin") && !(compact && sidebar)}
        open={panel === "margin"} toggle={toggleMargin} />}
      {panel === "find" && canFind && <Find doc={navigable ? doc : undefined} page={page} remember={remember} close={closePanel} />}
      {panel === "settings" && <section className="sc-panel sc-settings" aria-label="Reading settings">
        <header>Reading settings<button autoFocus aria-label="Close settings" onClick={closePanel}><Icon name="close" /></button></header>
        <Appearance notice={notice} prefs={prefs} compact={smallPage} apply={setPrefs} history={!!history} />
      </section>}
      {panel === "reference" && ref && page.current && <ReferencePanel link={ref} doc={doc} ready={navigable}
        page={page.current} close={closePanel} open={onLink} go={target => {
          setPanel(undefined);
          jump({ block: target, fraction: 0, citation: { target, origin: ref.origin, position: 0 } });
        }} />}
      {last?.citation && page.current && <CitationReturn page={page.current} citation={last.citation}
        back={() => jump(last, "back")} />}
    </div>
  </div>;
}
