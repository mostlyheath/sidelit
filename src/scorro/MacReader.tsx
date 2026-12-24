import { useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { loadDocument, previewDocument } from "@sidelit/scorro/loader";
import type { ScorroDocument, ScorroInput } from "@sidelit/scorro";
import { ReadingTools, type ReadingWorkspace } from "../ReadingTools";
import { Icon } from "./Icon";
import { macText } from "./mac-text";
import type { Preferences } from "./preferences";
import "@sidelit/scorro/page.css";
import "./reader.css";

// Serialize replacements, including cleanup during a pending native install.
// A session token also prevents a delayed frame or Find from affecting another tab.
let tail = Promise.resolve();
function send(session: string, op: string, args = {}, signal?: AbortSignal) {
  const task = tail.then(() => signal?.aborted ? 0 :
    invoke<number>("mac_reader", new TextEncoder().encode(JSON.stringify({ version: 1, session, op, ...args }))));
  tail = task.then(() => {}, () => {});
  return task;
}

export default function MacReader({ input, workspace, title, prefs, onReady, leave }: {
  input: ScorroInput; workspace: ReadingWorkspace; title: string; prefs: Preferences;
  onReady: (revision: string) => void; leave: () => void;
}) {
  const pane = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [stage, setStage] = useState("loading");
  const [search, setSearch] = useState(false);
  const [query, setQuery] = useState("");
  const [result, setResult] = useState("");
  const request = useRef<(query: string, direction: number) => void>(() => {});
  const { id, text, revision } = input;
  useLayoutEffect(() => {
    const element = pane.current!;
    const controller = new AbortController();
    const { signal } = controller;
    const session = crypto.randomUUID();
    let last = "", sequence = 0;
    const fail = () => {
      if (signal.aborted) return;
      controller.abort();
      void send(session, "close");
      setStage("failed");
    };
    const call = (op: string, data = {}) => send(session, op, data, signal);
    function position() {
      if (signal.aborted) return;
      const rect = element.getBoundingClientRect();
      const hidden = !rect.width || !rect.height || !innerWidth || !innerHeight ||
        element.closest("[inert]") || document.querySelector('dialog[open], [role="dialog"], .reading-actions') ||
        document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) !== element;
      const ratio = (n: number) => Math.max(0, Math.min(1, n));
      const box = hidden ? null : { x: ratio(rect.left / innerWidth), y: ratio(rect.top / innerHeight),
        w: ratio(rect.width / innerWidth), h: ratio(rect.height / innerHeight) };
      const key = JSON.stringify(box);
      if (key === last) return;
      last = key;
      void call(box ? "place" : "hide", box ?? {}).catch(fail);
    }
    const resize = new ResizeObserver(position);
    const overlays = new MutationObserver(position);
    const mount = call("mount");
    resize.observe(element);
    overlays.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["open", "inert", "class"] });
    window.addEventListener("resize", position);
    setStage("loading");
    const show = async (doc: ScorroDocument) => {
      if (signal.aborted) return;
      const body = macText(doc, prefs);
      await call("show", body);
      if (signal.aborted) return;
      last = "";
      position();
      setStage(doc.partial ? "preview" : body.text ? "ready" : "empty");
      if (!doc.partial) onReady(revision);
    };
    void mount.catch(fail);
    const source = { id, text, revision };
    const opening = previewDocument(source);
    if (opening) void show(opening).catch(fail);
    void loadDocument(source, signal, opening ? undefined : doc => void show(doc).catch(fail)).then(show).catch(fail);
    request.current = (value, direction) => {
      const n = ++sequence;
      setResult("");
      if (value) void call("find", { query: value, direction }).then(found => {
        if (!signal.aborted && n === sequence) setResult(found ? "Match" : "No matches");
      }).catch(fail);
    };
    return () => {
      controller.abort();
      resize.disconnect();
      overlays.disconnect();
      window.removeEventListener("resize", position);
      void send(session, "close");
    };
  }, [id, revision, text, prefs, onReady]);

  const find = () => { setSearch(true); field.current?.select(); };
  useLayoutEffect(() => {
    workspace.find.current = find;
    return () => { workspace.find.current = null; };
  }, [workspace.find]);
  useLayoutEffect(() => {
    if (stage === "ready" && search) request.current(query, 0);
  }, [query, search, stage]);
  const step = (d: number) => { if (stage === "ready") request.current(query, d); };
  return <div className="scorro scorro-reader mac-text" data-state={stage} data-paper={prefs.theme}
    onKeyDown={e => {
      if (e.key === "Escape") setSearch(false);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") { e.preventDefault(); find(); }
    }}>
    <header className="sc-top">
      <button title="Library" aria-label="Library" aria-expanded={workspace.sidebar} onClick={() => workspace.action("sidebar")}><Icon name="library" /></button>
      <button onClick={leave} title="Return to formatting, links and notes"><Icon name="back" />Full Reader</button>
      <span className="mac-title">{title} · Mac Text View</span>
      <button title="Find in document" aria-label="Find in document" onClick={find}><Icon name="find" /></button>
      <ReadingTools workspace={workspace} />
      {!workspace.tabbed && <button aria-label="Close document" onClick={workspace.close}><Icon name="close" /></button>}
    </header>
    {search && <div role="search" className="sc-find mac-find">
      <input aria-label="Find in document" type="text" ref={field} autoFocus value={query} maxLength={4096}
        onChange={e => setQuery(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) step(e.shiftKey ? -1 : 1); }} />
      <span role="status">{result}</span>
      <button aria-label="Previous match" onClick={() => step(-1)}><Icon name="up" /></button>
      <button aria-label="Next match" onClick={() => step(1)}><Icon name="down" /></button>
      <button aria-label="Close search" onClick={() => setSearch(false)}><Icon name="close" /></button>
    </div>}
    {stage !== "ready" && <span role="status" className="mac-notice">
      {stage === "failed" ? "Mac Text View couldn’t open this document. Return to Full Reader." :
        stage === "empty" ? "No text to show." : stage === "preview" ? "Preview · Preparing text…" : "Opening…"}
    </span>}
    <div ref={pane} className="mac-pane" style={{ maxWidth: (prefs.size ?? 20) * prefs.width + 34 }} />
  </div>;
}
