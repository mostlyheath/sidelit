import type { Change } from "./changes";
import Btn from "./Btn";
import type { Step } from "./DocumentBar";
import Menu, { type MenuItem } from "./Menu";

/** The excerpt as text: no list marker, heading marks, quote mark, or emphasis marks. A label only; what counts as a change is decided elsewhere. */
export function plainLabel(label: string): string {
  return label
    .replace(/^\s*(?:>\s*)*/, "")
    .replace(/^(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, "")
    .replace(/^#{1,6}\s+/, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|~~|[*`])/g, "")
    .replace(/(^|[\s(])_+|_+(?=$|[\s).,;:!?])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

interface Props {
  changes: Change[]; index: number; source: "disk" | "commit" | "request" | undefined; label?: string; unmapped: boolean; canUndo: boolean; onShowAll?: () => void;
  onGo: (index: number) => void; onRevert: () => void; onUndo: () => void; onCompare: () => void; onDone: () => void;
}

/** Changes, as the body and actions of the shared bar, and the steps its Previous and Next take. */
export function changesBar({ changes, index, source, label, unmapped, canUndo, onShowAll, onGo, onRevert, onUndo, onCompare, onDone }: Props) {
  const current = changes[index];
  // A lone change is still somewhere to go to: an HTML page opens in Source at it.
  const only = changes.length < 1 ? "There is no change to go to" : undefined;
  const step: Step = {
    noun: "change", keys: "F8", prevWhy: only, nextWhy: only,
    onPrev: () => onGo((index - 1 + changes.length) % changes.length),
    onNext: () => onGo((index + 1) % changes.length),
  };
  const body = <span className="changes-summary" role="status">
    <strong>{changes.length} {changes.length === 1 ? "change" : "changes"}</strong> {source === "request" ? "during this request" : `since ${source === "commit" ? label ?? "the last commit" : "you last reviewed"}`}
    {current && <span className="changes-current" title={plainLabel(current.label)}> · {index + 1}: {current.kind === "removed" ? "removed " : ""}{plainLabel(current.label) || "blank lines"}</span>}
    {unmapped && <span> · These can’t be marked in this view. Use Compare or Source.</span>}
  </span>;
  const revertWhy = current ? undefined : "There is no change to revert";
  const revertTitle = "Put this passage back in your draft. Nothing is written until you save.";
  // At narrow widths the three secondary actions fold under More, so the bar keeps one row.
  const items: MenuItem[] = [
    canUndo ? { label: "Undo revert", onSelect: onUndo } : { label: "Revert this", onSelect: onRevert, why: revertWhy, title: revertTitle },
    { label: "Compare", onSelect: onCompare },
    ...(onShowAll ? [{ label: "All unreviewed", onSelect: onShowAll, title: "Also mark what changed before this request" }] : []),
  ];
  const actions = <>
    <span className="bar-wide">
      {canUndo
        ? <button onClick={onUndo}>Undo revert</button>
        : <Btn why={revertWhy} title={revertTitle} onClick={onRevert}>Revert this</Btn>}
      <button onClick={onCompare}>Compare</button>
      {onShowAll && <button title="Also mark what changed before this request" onClick={onShowAll}>All unreviewed</button>}
    </span>
    <Menu className="bar-narrow" items={items} />
    <button className="primary" onClick={onDone}>Mark reviewed</button>
  </>;
  return { body, actions, step };
}
