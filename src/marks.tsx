import { dirty, type Document } from "./documents";
import type { RequestKind } from "./requests";
import { TURN_ENDED, TURN_ENDED_DETAIL } from "./request-view";

// A state is a mark and a word, the same wherever it shows. Each is defined once here.
export type DocumentKind = "unsaved" | "disk" | "conflict" | "unavailable" | "review";
export type MarkKind = DocumentKind | RequestKind | "arrival";

interface MarkSpec { word: string; tone: "sand" | "mint" | "coral" | "frost" | "muted"; shape: "dot" | "hollow" | "diamond" | "running"; detail?: string }
export const MARKS: Record<MarkKind, MarkSpec> = {
  arrival: { word: "New arrival", tone: "frost", shape: "hollow" },
  unsaved: { word: "Unsaved changes", tone: "sand", shape: "dot" },
  disk: { word: "Changed on disk", tone: "sand", shape: "hollow" },
  conflict: { word: "Conflict", tone: "sand", shape: "diamond" },
  unavailable: { word: "File unavailable", tone: "coral", shape: "diamond" },
  review: { word: "Changed since review", tone: "frost", shape: "dot" },
  draft: { word: "Unsent draft", tone: "sand", shape: "hollow" },
  waiting: { word: "Waiting for Pi", tone: "frost", shape: "running" },
  unread: { word: TURN_ENDED, tone: "muted", shape: "dot", detail: TURN_ENDED_DETAIL + " Not yet read." },
  finished: { word: TURN_ENDED, tone: "muted", shape: "hollow", detail: TURN_ENDED_DETAIL },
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

/** A wait: the running mark and a word, as a row. The one waiting line for panes, lists, and bars. */
export function Waiting({ word, live = true }: { word: string; live?: boolean }) {
  const spec = MARKS.waiting;
  return <span className="waiting" role={live ? "status" : undefined}><span className={`mark mark-${spec.shape} mark-${spec.tone}`} aria-hidden="true" />{word}</span>;
}

export function Mark({ kind, word = false, large = false, text: said }: { kind: MarkKind; word?: boolean; large?: boolean; text?: string }) {
  const spec = MARKS[kind];
  const cls = `mark mark-${spec.shape} mark-${spec.tone}${large ? " mark-large" : ""}`;
  const text = spec.detail ?? said ?? spec.word;
  if (word) return <span className="mark-line" data-state={kind} title={text}><span className={cls} aria-hidden="true" />{said ?? spec.word}</span>;
  return <span className={cls} data-state={kind} role="img" aria-label={text} title={text} />;
}
