import { isClipboard } from "./clipboard-page";
import { useMemo, useRef, useState } from "react";
import type { Document } from "./documents";
import type { SelectionContext } from "./inspection";
import { isRemote } from "./remote-id";
import { captureLines, markdownLines, matchEvidence, type Excerpt, type Match } from "./evidence";

interface Claim {
  id: number;
  report: string;
  quote: SelectionContext;
}
interface Pair extends Claim {
  excerpt: Excerpt;
  folded: boolean;
  closed?: number;
}

export interface Drawing extends Pair, Match {
  remove(): void;
  fold(): void;
  again?: () => void;
  reveal(): boolean;
}

function match(pair: Pair, doc?: Document): Match {
  if (pair.closed) return { state: "Closed", line: pair.closed };
  const pending = doc?.pending;
  if (!pending) return matchEvidence(pair.excerpt, doc?.text);
  return matchEvidence(pair.excerpt, pending.error ? null : pending.snapshot?.text ?? null);
}

function selectedLines(doc: Document, selection: SelectionContext) {
  if (doc.pending) return "Resolve the change on disk first.";
  const lines = doc.mode === "source" && selection.sourceLine && selection.sourceEndLine
    ? [selection.sourceLine, selection.sourceEndLine] as const
    : markdownLines(doc.text, selection);
  if (!lines) return "Select these lines in Source.";
  return captureLines(doc.path, doc.text, lines[0], lines[1]) ?? "Select up to 64 KiB of lines.";
}

// Kept apart from Documents: nothing that saves a document, makes a request or restores a session sees a pair.
export function useEvidence(docs: Document[], doc: Document | undefined, selection: SelectionContext | null,
  clear: () => void, back: (path: string) => void) {
  const [pairs, setPairs] = useState<Pair[]>([]);
  const [pending, setPending] = useState<Claim>();
  const next = useRef(0), reveal = useRef<number | undefined>(undefined);
  const [from, setFrom] = useState<Pick<Document, "path" | "revision" | "mode">>();
  const capture = (selected: SelectionContext | null) => {
    setFrom(selected && doc && !isRemote(doc.path) && !isClipboard(doc.path)
      ? { path: doc.path, revision: doc.revision, mode: doc.mode } : undefined);
  };
  const current = doc && selection?.type === "text" && from?.path === doc.path
    && from.revision === doc.revision && from.mode === doc.mode;
  const lines = useMemo(() => pending && current && doc && selection && doc.path !== pending.report
    && (doc.format === "markdown" || doc.format === "text") ? selectedLines(doc, selection) : undefined,
    [pending, current, doc, selection]);
  function why() {
    if (!current) return "Select a passage first";
    if (!pending) return selection?.truncated || !selection?.anchorText ? "Select a shorter passage" : undefined;
    if (doc?.path === pending.report) return "Select lines in another open tab";
    return typeof lines === "string" ? lines : undefined;
  }
  const reason = why();
  const cancel = () => { setPending(undefined); clear(); };
  const run = () => {
    if (!doc || !selection || !current || reason) return;
    if (!pending) {
      setPending({ id: ++next.current, report: doc.path, quote: selection });
      clear();
    } else if (lines && typeof lines !== "string" && docs.some(d => d.path === pending.report)) {
      const pair = { ...pending, excerpt: lines, folded: false };
      setPairs(old => [...old.filter(p => p.id !== pending.id), pair]);
      reveal.current = pair.id;
      cancel();
      back(pair.report);
    }
  };
  const close = (file: Document) => {
    setFrom(old => old?.path === file.path ? undefined : old);
    setPending(old => old?.report === file.path ? undefined : old);
    setPairs(old => old.filter(p => p.report !== file.path).map(p =>
      p.excerpt.path === file.path && !p.closed ? { ...p, closed: match(p, file).line } : p));
  };
  const drawings = useMemo(() => {
    const here = pairs.filter(p => p.report === doc?.path);
    if (!here.length) return;
    return here.map((p): Drawing => ({
      ...p, ...match(p, p.closed ? undefined : docs.find(d => d.path === p.excerpt.path)),
      remove() {
        setPairs(old => old.filter(item => item.id !== p.id));
        setPending(old => old?.id === p.id ? undefined : old);
      },
      fold() { setPairs(old => old.map(item => item.id === p.id ? { ...item, folded: !item.folded } : item)); },
      again: pending ? undefined : () => { setPending({ id: p.id, report: p.report, quote: p.quote }); clear(); },
      reveal() {
        if (reveal.current !== p.id) return false;
        reveal.current = undefined;
        return true;
      },
    }));
  }, [pairs, docs, doc, pending, clear]);
  const texts = useMemo(() => {
    const words = (c: Claim) => [c.report, c.quote.text, c.quote.anchorText, c.quote.prefix, c.quote.suffix, c.quote.surrounding];
    return [...pairs.flatMap(p => [...words(p), p.excerpt.path, p.excerpt.text]), ...(pending ? words(pending) : [])]
      .filter((s): s is string => !!s);
  }, [pairs, pending]);
  return { capture, close, drawings, texts, reason, run, cancel: pending ? cancel : undefined };
}

export function EvidenceBar({ cancel }: { cancel: () => void }) {
  return <div className="doc-bar evidence-bar">
    <span className="doc-bar-body" role="status">Select the lines that support this, in another open tab.</span>
    <button onClick={cancel}>Cancel</button>
  </div>;
}
