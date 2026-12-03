import { dirty, type Document } from "./documents";
import type { RequestKind } from "./requests";

// A state is a mark and a word, the same wherever it shows. Each is defined once here.
export type DocumentKind = "unsaved" | "disk" | "conflict" | "unavailable" | "review";
export type MarkKind = DocumentKind | RequestKind;

interface MarkSpec { word: string; tone: "sand" | "mint" | "coral" | "frost"; shape: "dot" | "hollow" | "diamond" | "running"; detail?: string }
export const MARKS: Record<MarkKind, MarkSpec> = {
  unsaved: { word: "Unsaved changes", tone: "sand", shape: "dot" },
  disk: { word: "Changed on disk", tone: "sand", shape: "hollow" },
  conflict: { word: "Conflict", tone: "sand", shape: "diamond" },
  unavailable: { word: "File unavailable", tone: "coral", shape: "diamond" },
  review: { word: "Changed since review", tone: "frost", shape: "dot" },
  draft: { word: "Unsent draft", tone: "sand", shape: "hollow" },
  waiting: { word: "Waiting for Pi", tone: "frost", shape: "running" },
  unread: { word: "Pi finished", tone: "mint", shape: "dot", detail: "Pi finished, not yet read. That does not mean the request succeeded." },
  finished: { word: "Pi finished", tone: "mint", shape: "hollow", detail: "Pi finished. That does not mean the request succeeded." },
  failed: { word: "Delivery failed", tone: "coral", shape: "dot" },
  uncertain: { word: "Delivery uncertain", tone: "coral", shape: "hollow" },
};

/** The state a document shows, most pressing first. Nothing when it has none. */
export function documentKind(doc: Document): DocumentKind | undefined {
  // A failed read is File unavailable, even after a refused save. Conflict needs a disk version
  // that is readable, differs from the baseline, and a draft that still has something to lose.
  if (doc.pending?.error) return "unavailable";
  if (doc.pending?.conflict && doc.pending.snapshot && doc.pending.snapshot.hash !== doc.disk.hash && dirty(doc)) return "conflict";
  if (doc.pending) return "disk";
  if (dirty(doc)) return "unsaved";
  if (doc.review && doc.review.text !== doc.text) return "review";
  return undefined;
}

export function Mark({ kind, word = false, large = false }: { kind: MarkKind; word?: boolean; large?: boolean }) {
  const spec = MARKS[kind];
  const cls = `mark mark-${spec.shape} mark-${spec.tone}${large ? " mark-large" : ""}`;
  const text = spec.detail ?? spec.word;
  if (word) return <span className="mark-line" data-state={kind} title={text}><span className={cls} aria-hidden="true" />{spec.word}</span>;
  return <span className={cls} data-state={kind} role="img" aria-label={text} title={text} />;
}
