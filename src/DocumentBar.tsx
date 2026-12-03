import type { ReactNode } from "react";
import Btn from "./Btn";

// One bar above the document. Changes, a walkthrough and Find share it, with one Previous and one Next
// that step whichever the switch at the left names. The bar's height is the same when it is empty.
export type BarKind = "changes" | "walk" | "find";
export const BAR_NAMES: Record<BarKind, string> = { changes: "Changes", walk: "Walkthrough", find: "Find" };

export interface Step {
  /** What one step moves between: change, stop, match. */
  noun: string;
  /** The key that steps it, for hover text. */
  keys: string;
  prevWhy?: string;
  nextWhy?: string;
  onPrev: () => void;
  onNext: () => void;
}

/** The selected kind: the first of those active that the person chose, otherwise the one that opened last. */
export function pickKind(active: BarKind[], chosen: BarKind | undefined): BarKind | undefined {
  if (chosen && active.includes(chosen)) return chosen;
  return (["walk", "changes", "find"] as BarKind[]).find(kind => active.includes(kind));
}

/** Which kind to select when `now` differs from `before`: a kind that just appeared, unless it is Changes arriving beside another. */
export function selectOnArrival(before: BarKind[], now: BarKind[], selected: BarKind | undefined): BarKind | undefined {
  const arrived = now.filter(kind => !before.includes(kind));
  const next = arrived.filter(kind => kind !== "changes" || !before.length).at(-1);
  return next ?? selected;
}

export default function DocumentBar({ active, selected, onSelect, step, body, actions }: {
  active: BarKind[]; selected: BarKind; onSelect: (kind: BarKind) => void; step: Step; body: ReactNode; actions?: ReactNode;
}) {
  return <section className={`doc-bar ${selected}-bar`} aria-label={`${BAR_NAMES[selected]} bar`} role={selected === "find" ? "search" : undefined}>
    {active.length > 1 && <div className="doc-bar-switch" role="group" aria-label="Bar shows">
      {active.map(kind => <button key={kind} aria-pressed={kind === selected} onClick={() => onSelect(kind)}>{BAR_NAMES[kind]}</button>)}
    </div>}
    <div className="doc-bar-body">{body}</div>
    <div className="doc-bar-step">
      <Btn why={step.prevWhy} aria-label={`Previous ${step.noun}`} title={step.prevWhy ?? `Previous ${step.noun} (⇧${step.keys})`} onClick={step.onPrev}>Previous</Btn>
      <Btn why={step.nextWhy} aria-label={`Next ${step.noun}`} title={step.nextWhy ?? `Next ${step.noun} (${step.keys})`} onClick={step.onNext}>Next</Btn>
    </div>
    {actions && <div className="doc-bar-actions">{actions}</div>}
  </section>;
}

/** The bar with nothing to show. It keeps the space, so a notice arriving moves no text, and says whose page this is. */
export function EmptyBar({ name }: { name: string }) {
  return <div className="doc-bar doc-bar-empty" aria-hidden="true"><span className="doc-bar-name">{name}</span></div>;
}
