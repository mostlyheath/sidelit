import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { SCORRO_LIMIT } from "@sidelit/scorro";
import { prepareParser } from "@sidelit/scorro/loader";
import PdfTrial, { usePdfPreparation } from "../src/PdfTrial";
import { ConfiguredReader } from "../src/scorro/Reader";
import { useReadingPreferences, type ReadingPreferences } from "../src/scorro/Appearance";
import { windowStore } from "../src/storage";
import { Icon } from "../src/scorro/Icon";
import waves from "../samples/Aliasing.md?raw";
import plot from "../samples/assets/aliasing.svg?raw";
import experts from "./sample.md?raw";
import "./playground.css";

const samples = [
  { id: "waves", title: "Two waves, one recording", text: waves },
  { id: "experts", title: "Why tokens travel", text: experts },
];
const figure = {
  reference: "assets/aliasing.svg",
  image: { size: [900, 364] as [number, number],
    url: "data:image/svg+xml;base64," + btoa(String.fromCharCode(...new TextEncoder().encode(plot))) },
};

function follow(href: string) {
  if (/^https?:\/\//i.test(href)) window.open(href, "_blank", "noopener,noreferrer");
  else window.alert("Choose the file directly to read it. Only web links can open here.");
}

// Embedded readers follow the docs palette until the reader chooses a style.
// Never write preferences or replace the document in response to a site theme change.
function usePlaygroundPreferences(): ReadingPreferences {
  const [prefs, apply, ...rest] = useReadingPreferences();
  const frame = window.frameElement;
  const [followSite, setFollowSite] = useState(() => {
    if (!frame?.hasAttribute("data-theme")) return false;
    try { return !windowStore.getItem("scorroAppearance"); } catch { return true; }
  });
  const [dark, setDark] = useState(() => frame?.getAttribute("data-theme") === "deep");
  useEffect(() => {
    if (!followSite || !frame) return;
    const root = document.documentElement;
    const palette = ["page", "copy", "muted", "accent", "line", "light"];
    const sync = () => {
      setDark(frame.getAttribute("data-theme") === "deep");
      const style = getComputedStyle(frame);
      for (const key of palette) root.style.setProperty("--docs-" + key, style.getPropertyValue("--" + key));
      root.classList.add("pg-embedded");
    };
    const observer = new MutationObserver(sync);
    observer.observe(frame, { attributes: true, attributeFilter: ["data-theme"] });
    sync();
    return () => {
      observer.disconnect();
      root.classList.remove("pg-embedded");
      for (const key of palette) root.style.removeProperty("--docs-" + key);
    };
  }, [followSite, frame]);
  if (!followSite) return [prefs, apply, ...rest];
  return [{ ...prefs, serif: false, theme: dark ? "deep" : "paper" }, next => {
    setFollowSite(false);
    apply(next);
  }, ...rest];
}

function Playground() {
  const preferences = usePlaygroundPreferences();
  const [doc, setDoc] = useState(() => samples.find(s => s.id === new URLSearchParams(location.search).get("sample")) ?? samples[0]);
  const [message, setMessage] = useState("");
  const [pdf, setPdf] = useState<File>();
  const pdfPreparation = usePdfPreparation();
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const about = useRef<HTMLDialogElement>(null);
  const occupied = useRef(false);
  const sequence = useRef(0);
  function replace(next: typeof doc) {
    ++sequence.current;
    if (occupied.current && !window.confirm("Switch files and discard your bookmarks, highlights, notes and drafts?")) return;
    setMessage("");
    setDoc(next);
  }
  async function open(files: FileList) {
    const request = ++sequence.current;
    setMessage("");
    if (files.length !== 1) return setMessage("Choose one Markdown file or PDF at a time.");
    const file = files[0];
    if (/\.pdf$/i.test(file.name) || file.type === "application/pdf") return setPdf(file);
    if (file.size > 16 * 1024 * 1024) return setMessage("Choose a Markdown file under 16 MiB.");
    try {
      prepareParser();
      const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
      if (request !== sequence.current) return;
      if (text.includes("\0")) throw new Error();
      if (text.length > SCORRO_LIMIT) return setMessage("Choose a shorter document. Scorro supports up to 4,194,304 UTF-16 code units.");
      replace({ title: file.name, text, id: String(request) });
    } catch {
      if (request === sequence.current) setMessage("Couldn’t read this file. Choose a UTF-8 Markdown document.");
    }
  }
  useEffect(() => {
    const over = (e: DragEvent) => {
      e.preventDefault();
      if (pdf || !e.dataTransfer?.types.includes("Files")) return;
      setDragging(true);
      const items = e.dataTransfer.items;
      if (items.length === 1 && items[0].kind === "file" && items[0].type === "application/pdf") {
        pdfPreparation.prepare();
      } else pdfPreparation.cancel();
    };
    const leave = (e: DragEvent) => { if (!e.relatedTarget) { setDragging(false); pdfPreparation.cancel(); } };
    const drop = (e: DragEvent) => {
      e.preventDefault();
      setDragging(false);
      if (!pdf && e.dataTransfer?.files.length) {
        about.current?.close();
        const files = e.dataTransfer.files;
        if (files.length !== 1 || files[0].type !== "application/pdf") pdfPreparation.cancel();
        void open(files);
      } else pdfPreparation.cancel();
    };
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, [pdf, pdfPreparation]);
  const choose = () => { prepareParser(); input.current?.click(); };
  return <>
    <input hidden type="file" ref={input} aria-label="Choose Markdown file" accept=".pdf,application/pdf,.md,.markdown,.mdown,.txt,text/markdown,text/plain"
      onChange={e => {
        if (e.target.files?.length) void open(e.target.files);
        e.target.value = "";
      }} />
    <ConfiguredReader preferences={preferences} occupied={occupied} input={{ id: doc.id, revision: "1", text: doc.text }} title={doc.title} onLink={follow}
      bundledFigure={doc === samples[0] ? figure : undefined}
      tools={<>
        <button className="pg-brand" aria-label="About Scorro and sample documents" aria-haspopup="dialog"
          title="About Scorro and sample documents" onClick={() => about.current?.showModal()}>
          <svg width="26" height="22" viewBox="0 0 26 22" aria-hidden="true">
            <path d="M2 11Q7 -6 13 11T24 11M2 11Q7 28 13 11T24 11" fill="none" stroke="currentColor" strokeWidth="2"/>
          </svg><span>Scorro</span>
        </button>
        <button className="pg-open" title="Open or drop a Markdown file or PDF" aria-label="Open local file" onClick={choose}>
          <Icon name="open" /><span>Open Markdown or PDF</span>
        </button>
        <dialog ref={about} className="pg-info" aria-labelledby="pg-heading" onKeyDown={e => e.stopPropagation()} onClick={e => {
          if (e.target === about.current) about.current.close();
        }}>
          <section>
            <button className="pg-close" aria-label="Close about" onClick={() => about.current?.close()}><Icon name="close" /></button>
            <h2 id="pg-heading">Scorro</h2>
            <p>The reading engine inside <a href="https://github.com/mostlyheath/sidelit">Sidelit</a>. Try a sample, or drop a Markdown file or PDF anywhere.</p>
            <p>Your file stays on this device. Marks and notes last until you switch documents or close or refresh this page.</p>
            <button className="pg-choice" onClick={() => { about.current?.close(); choose(); }}>Open a local file</button>
            {samples.map(sample => <button key={sample.id} className="pg-choice" aria-current={sample === doc || undefined}
              onClick={() => { about.current?.close(); if (sample !== doc) replace(sample); }}>{sample.title}</button>)}
          </section>
        </dialog>
      </>} />
    {pdf && <PdfTrial preparation={pdfPreparation} file={pdf} onClose={() => setPdf(undefined)} />}
    {dragging && <div role="status" className="pg-drop">Drop a Markdown file or PDF to read it here</div>}
    {message && <button role="alert" className="pg-alert" onClick={() => setMessage("")}>{message} ×</button>}
  </>;
}

createRoot(document.getElementById("root")!).render(<Playground />);
