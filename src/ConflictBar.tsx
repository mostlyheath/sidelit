import Btn from "./Btn";
import { Mark, type DocumentKind } from "./marks";

// The one thing that waits for the person. It takes the bar's place, and its word is the mark's word.
const SENTENCE: Partial<Record<DocumentKind, string>> = {
  conflict: "A save was refused because the file on disk differs from the version you started from. Your draft is safe. Compare the two, reload the disk version, or save a copy.",
  disk: "The file changed on disk. Your draft is safe. Compare the versions or save a copy before reloading.",
  unavailable: "Sidelit could not read the file at the last check. Your draft is safe. Save Copy keeps it somewhere else.",
};

export default function ConflictBar({ kind, error, comparing, canCompare, onCompare, onReload, onCopy }: {
  kind: DocumentKind; error: string | null; comparing: boolean; canCompare: boolean;
  onCompare: () => void; onReload: () => void; onCopy: () => void;
}) {
  return <section className="doc-bar conflict" aria-label="The file differs from your draft" data-state={kind}>
    <div className="doc-bar-body conflict-text" role="status">
      <Mark kind={kind} word large />
      <p>{SENTENCE[kind]}</p>
      {error && <details className="conflict-details"><summary>Details</summary><p>{error}</p></details>}
    </div>
    <div className="doc-bar-actions conflict-actions">
      <Btn className={comparing ? undefined : "primary"}
        why={canCompare || comparing ? undefined : "The disk version could not be read, so there is nothing to compare"} onClick={onCompare}>{comparing ? "Back to draft" : "Compare"}</Btn>
      <button onClick={onReload}>Reload from Disk</button>
      <button onClick={onCopy}>Save Copy</button>
    </div>
  </section>;
}
