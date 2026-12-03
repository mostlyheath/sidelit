import type { Walk } from "./walk";
import type { Step } from "./DocumentBar";

/** A walkthrough, as the body and actions of the shared bar, and the steps its Previous and Next take. */
export function walkBar({ walk, onStep, onDone }: { walk: Walk; onStep: (delta: number) => void; onDone: () => void }) {
  const stop = walk.stops[walk.index];
  const step: Step = {
    noun: "stop", keys: "F9",
    prevWhy: walk.index === 0 ? "This is the first stop" : undefined,
    nextWhy: walk.index === walk.stops.length - 1 ? "This is the last stop" : undefined,
    onPrev: () => onStep(-1), onNext: () => onStep(1),
  };
  const body = <div className="walk-stop" role="status">
    <span className="walk-place"><strong>Stop {walk.index + 1} of {walk.stops.length}</strong> · {stop.path.split("/").pop()}</span>
    {stop.note && <p title={stop.note} tabIndex={0}>{stop.note}</p>}
  </div>;
  return { body, actions: <button onClick={onDone}>Done</button>, step };
}
