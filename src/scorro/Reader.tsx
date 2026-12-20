import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { blockText, SCORRO_LIMIT, type ScorroDocument, type ScorroInput } from "@sidelit/scorro";
import { Appearance, defaults, readingStyle, type Preferences } from "./Appearance";
import { Contents } from "./Contents";
import { Icon } from "./Icon";
import { Find } from "./Find";
import { mountPage, place, prepareDestination, reveal, type Place, type ReadingState } from "./surface";
import "@sidelit/scorro/page.css";
import "./reader.css";

export interface ReaderProps {
  input: ScorroInput;
  title: string;
  onClose?: () => void;
  onLink?: (href: string) => void;
  tools?: ReactNode;
  margin?: ComponentType<MarginProps>;
}

export interface MarginProps {
  doc: ScorroDocument;
  article: HTMLElement;
  visible: boolean;
  open: boolean;
  toggle: () => void;
  go: (block: number) => void;
}

type Panel = "settings" | "find" | "reference" | "margin";
interface Reference { href: string; label: string; block?: number }

export function Reader(props: ReaderProps) {
  // Keep the reader's typography across files, but never reuse a different revision's locations.
  const [prefs, setPrefs] = useState(defaults);
  return <ReadingSession key={JSON.stringify([props.input.id, props.input.revision])} {...props}
    prefs={prefs} setPrefs={setPrefs} />;
}

function ReadingSession({ input, title, onClose, onLink, tools, margin: Margin, prefs, setPrefs }: ReaderProps & {
  prefs: Preferences;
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
  const [bookmarks, setBookmarks] = useState<number[]>([]);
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
  const { id, revision, text } = input;
  useLayoutEffect(() => { view.current?.focus({ preventScroll: true }); }, []);
  useLayoutEffect(() => {
    if (text.length > SCORRO_LIMIT) {
      setReading({ stage: "failed", error: "This file exceeds Scorro’s trial limit of 4,194,304 UTF-16 code units." });
      return;
    }
    return mountPage(page.current!, view.current!, { id, revision, text }, setReading, (href, label, block) => {
      setRef({ href, label, block });
      setPanel("reference");
    });
  }, [id, revision, text]);
  useEffect(() => {
    const el = view.current!;
    const article = page.current!;
    let previous: { place: Place; top: number; height: number; width: number; count: number } | undefined;
    let frame = 0;
    function update() {
      frame = 0;
      const width = el.clientWidth;
      const height = el.scrollHeight;
      const count = article.childElementCount;
      // ResizeObserver fires after layout. Reuse the previous frame's passage only if
      // the reader hasn't scrolled or followed a link in the meantime.
      if (previous && count === previous.count && (width !== previous.width || height !== previous.height) &&
        el.scrollTop === Math.min(previous.top, height - el.clientHeight)) {
        reveal(el, article, previous.place);
      }
      const spot = capture();
      previous = { place: spot, top: el.scrollTop, height, width, count };
      setCurrent(spot.block);
      const fraction = el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight);
      if (progress.current) progress.current.style.transform = "scaleX(" + Math.min(1, Math.max(0, fraction)) + ")";
    }
    function schedule() { if (!frame) frame = requestAnimationFrame(update); }
    const observer = new ResizeObserver(schedule);
    observer.observe(article);
    observer.observe(el);
    el.addEventListener("scroll", schedule);
    schedule();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      el.removeEventListener("scroll", schedule);
    };
  }, [capture]);

  function show(next: Panel) {
    if (compact) setSidebar(false);
    setPanel(panel === next ? undefined : next);
  }
  function closePanel() {
    setPanel(undefined);
    (focus ? view : panel === "settings" ? settings : panel === "find" ? search : view).current?.focus({ preventScroll: true });
  }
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
    setBookmarks(marked ? bookmarks.filter(i => i !== current) : [...bookmarks, current].sort((a, b) => a - b));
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
      <div className="sc-title" title={title}>{title}</div>
      <button ref={search} title="Find in document" aria-label="Find in document" disabled={!ready}
        aria-expanded={panel === "find"} onClick={() => show("find")}><Icon name="find" /></button>
      <button className="sc-aa" ref={settings} title="Reading settings" aria-label="Reading settings"
        aria-expanded={panel === "settings"} onClick={() => show("settings")}>Aa</button>
      <button title={action} aria-label={action} disabled={!ready || !doc?.root.children.length}
        aria-pressed={marked} onClick={bookmark}><Icon name="bookmark" /></button>
      <button title="Focus mode" aria-label="Focus mode" onClick={toggleFocus}><Icon name="focus" /></button>
      {onClose && <button title="Close reader" aria-label="Close reader" onClick={onClose}><Icon name="close" /></button>}
      <div ref={progress} className="sc-progress" />
    </header>
    <div className="sc-main">
      {sidebar && <Contents id={sidebarId} doc={doc} stage={stage} current={current} bookmarks={bookmarks} go={go} />}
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
      {Margin && ready && doc && page.current && <Margin doc={doc} article={page.current} go={go}
        visible={!focus && (!panel || panel === "margin") && !(compact && sidebar)}
        open={panel === "margin"} toggle={() => panel === "margin" ? closePanel() : show("margin")} />}
      {panel === "find" && ready && doc && <Find doc={doc} page={page} remember={remember} close={closePanel} />}
      {panel === "settings" && <section className="sc-panel sc-settings" aria-label="Reading settings">
        <header>Reading settings<button autoFocus aria-label="Close settings" onClick={closePanel}><Icon name="close" /></button></header>
        <Appearance prefs={prefs} compact={smallPage} apply={change} />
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
