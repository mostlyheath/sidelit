import type { ReactNode } from "react";
import Btn from "./Btn";
import { hint } from "./shortcuts";

// One bar below the document, above the footer. Changes, a walkthrough and Find share it, with one Previous and one Next
// that step whichever the switch at the left names. It is absent when none is active.
export type BarKind = "changes" | "walk" | "find";
export const BAR_NAMES: Record<BarKind, string> = { changes: "Changes", walk: "Walkthrough", find: "Find" };

export interface Step {
  /** What one step moves between: change, stop, match. */
  noun: string;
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
  const command = step.noun === "match" ? "find" : step.noun;
  return <section className={`doc-bar ${selected}-bar`} aria-label={`${BAR_NAMES[selected]} bar`} role={selected === "find" ? "search" : undefined}>
    {active.length > 1 && <div className="doc-bar-switch" role="group" aria-label="Bar shows">
      {active.map(kind => <button key={kind} aria-pressed={kind === selected} onClick={() => onSelect(kind)}>{BAR_NAMES[kind]}</button>)}
    </div>}
    <div className="doc-bar-body">{body}</div>
    <div className="doc-bar-step" role="group" aria-label={`Previous and next ${step.noun}`}>
      <Btn why={step.prevWhy} aria-label={`Previous ${step.noun}`} title={step.prevWhy ?? `Previous ${step.noun}${hint(command + "-prev")}`} onClick={step.onPrev}><span aria-hidden="true">↑</span></Btn>
      <Btn why={step.nextWhy} aria-label={`Next ${step.noun}`} title={step.nextWhy ?? `Next ${step.noun}${hint(command + "-next")}`} onClick={step.onNext}><span aria-hidden="true">↓</span></Btn>
    </div>
    {actions && <div className="doc-bar-actions">{actions}</div>}
  </section>;
}
