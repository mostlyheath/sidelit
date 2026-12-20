import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { prepareParser } from "@sidelit/scorro/loader";
import { Reader } from "../src/scorro/Reader";
import { Icon } from "../src/scorro/Icon";
import { Questions, HasQuestions } from "./Questions";
import sample from "./sample.md?raw";

function follow(href: string) {
  if (/^https?:\/\//i.test(href)) window.open(href, "_blank", "noopener,noreferrer");
  else window.alert("This local playground only opens web links. Choose the file directly to read it.");
}

function Playground() {
  const [document, setDocument] = useState({ title: "Mixture of Experts", text: sample, id: "sample" });
  const [message, setMessage] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const questions = useRef(false);
  const sequence = useRef(0);
  async function open(file: File) {
    const request = ++sequence.current;
    setMessage("");
    if (file.size > 16 * 1024 * 1024) { setMessage("Choose a Markdown file smaller than 16 MiB."); return; }
    try {
      // The chooser can stay open longer than the worker's idle timeout.
      prepareParser();
      const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
      if (request !== sequence.current) return;
      if (questions.current && !window.confirm("Switch files and discard your private questions and drafts?")) return;
      setDocument({ title: file.name, text, id: String(request) });
    } catch {
      if (request === sequence.current) setMessage("Couldn’t read this file. Choose a UTF-8 Markdown document.");
    }
  }
  return <>
    <input hidden type="file" ref={input} aria-label="Choose Markdown file" accept=".md,.markdown,.mdown,.txt,text/markdown,text/plain"
      onChange={e => {
        const file = e.target.files?.[0];
        if (file) void open(file);
        e.target.value = "";
      }} />
    <HasQuestions value={questions}>
      <Reader margin={Questions} input={{ id: document.id, revision: "1", text: document.text }} title={document.title} onLink={follow}
        tools={<button title="Open a local Markdown file" aria-label="Open local file" onClick={() => {
          prepareParser();
          input.current?.click();
        }}><Icon name="open" /></button>} />
    </HasQuestions>
    {message && <button role="alert" style={{ position: "absolute", bottom: 16, left: 16 }} onClick={() => setMessage("")}>{message} ×</button>}
  </>;
}

createRoot(document.getElementById("root")!).render(<Playground />);
