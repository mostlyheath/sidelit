import type { FeedbackMessage } from "./inspection";

// What the error screen needs from App's state, which goes with App when it fails. App writes this from an effect
// after each commit, never from render, so it holds what was last on screen. Nothing here goes to disk or the log.

/** A request not yet sent, or an edit to a saved note not yet saved. */
export interface Unsent {
  kind: "request" | "note";
  id: string;
  instruction: string;
  quote: string;
}

export interface Held {
  unsent?: Unsent;
  workspace: string;
  active: string;
  // Startup finished: a session offered for restore was restored or declined, so a checkpoint may replace it.
  initialized: boolean;
  // The words of saved notes, sent requests, and Pi's answers to them, which the error log's filter must also drop.
  texts: string[];
}

let held: Held = { workspace: "", active: "", initialized: false, texts: [] };

export const heldNow = () => held;
export function hold(next: Held) { held = next; }

/** The person's text of a request or note, for the filter. */
export const messageTexts = (messages: readonly FeedbackMessage[]) =>
  messages.flatMap((m) => [m.instruction, m.selection.text, m.selection.anchorText ?? "", m.selection.prefix ?? "", m.selection.suffix ?? ""]).filter(Boolean);

/** What the history holds of the person's and the agent's words, for the filter: each request's text, and each answer.
 * A request read back from the file kept across a restart is among them as one just sent is. */
export const requestTexts = (history: readonly { context: FeedbackMessage; answer?: { text?: string } }[]) =>
  [...messageTexts(history.map((item) => item.context)), ...history.flatMap((item) => (item.answer?.text ? [item.answer.text] : []))];

/** The text Copy its text puts on the clipboard: the instruction, then the quote under it. */
export const unsentText = (unsent: Unsent) =>
  [unsent.instruction.trim(), unsent.quote.trim() ? unsent.quote.trim().split("\n").map((line) => `> ${line}`).join("\n") : ""].filter(Boolean).join("\n\n");
