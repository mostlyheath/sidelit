// The bars that arrive and go, from the document down. They sit at the bottom edge of the document pane, in the
// layout, so the top of the document never moves when one arrives. The footer is last. Pure, so the order is tested.
export type BarSlot = "conflict" | "review" | "document" | "footer";

export interface BarFacts {
  /** A file differs from the draft: Conflict, Changed on disk, or File unavailable. */
  conflict: boolean;
  /** A review an agent is waiting for, or how one just ended. */
  review: boolean;
  /** Changes, a walkthrough, or Find. */
  document: boolean;
  /** The status footer. */
  footer: boolean;
}

const ORDER: BarSlot[] = ["conflict", "review", "document", "footer"];

/** The bars to draw, top to bottom. */
export function barStack(facts: BarFacts): BarSlot[] {
  return ORDER.filter(slot => facts[slot]);
}
