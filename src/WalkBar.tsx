import type { Walk } from "./walk";
import Btn from "./Btn";

export default function WalkBar({ walk, onStep, onDone }: { walk: Walk; onStep: (delta: number) => void; onDone: () => void }) {
  const stop = walk.stops[walk.index];
  return <section className="changes-banner walk-bar" aria-label="Walkthrough from your agent">
    <div className="walk-stop" role="status">
      <span className="walk-place"><strong>Stop {walk.index + 1} of {walk.stops.length}</strong> · {stop.path.split("/").pop()}</span>
      {stop.note && <p>{stop.note}</p>}
    </div>
    <Btn why={walk.index === 0 ? "This is the first stop" : undefined} title="Previous stop (⇧F9)" onClick={() => onStep(-1)}>Previous</Btn>
    <Btn why={walk.index === walk.stops.length - 1 ? "This is the last stop" : undefined} title="Next stop (F9)" onClick={() => onStep(1)}>Next</Btn>
    <button onClick={onDone}>Done</button>
  </section>;
}
