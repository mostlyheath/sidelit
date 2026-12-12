import { api } from "./api";
import type { Document } from "./documents";
import { explainError, sentence } from "./messages";

// Reviews an agent is waiting for, and the person's notes on them: held here, outside App, so the error screen can end
// them, and in memory only. Never in Notes, a checkpoint, a baseline, the error log, or Copy Diagnostics. Rust issued
// each id, assembles the verdict's text from these notes, and enforces every bound; the bounds here only say so early.

export const UNVERIFIED = "Sidelit cannot verify which version was handed over, so Approve is unavailable.";
const CHANGED = "The document changed after it was handed over, so it cannot be approved. Send it back with notes, or ask the agent to hand it over again.";
type Shown = Pick<Document, "path" | "disk" | "text" | "pending">;

export const MAX_NOTES = 100;
export const MAX_NOTE_CHARS = 2000;
// Fixed refusals from verdicts.rs before any delivery attempt.
const REFUSED = new Set([
  CHANGED,
  "This review is too long to send. Shorten or remove some notes, then send it again.",
  `A review holds at most ${MAX_NOTES} notes.`,
  `A note holds at most ${MAX_NOTE_CHARS} characters.`,
  "Send back with notes needs at least one note.",
]);

export type Verdict = "approved" | "changes";
/** Why a review ended without a verdict sent from here: Rust's words, then the person's. */
export type Ended = "withdrawn" | "lost" | "replaced" | "answered" | "dismissed" | "closed";

export interface VerdictNote {
  id: string;
  /** The passage as it was captured; empty for a note on the whole document. It never follows later edits. */
  quote: string;
  note: string;
}

export interface WaitingReview {
  id: string;
  /** The document's identity: a path here, or `remote://MACHINE/PATH`. */
  path: string;
  /** Who waits, as the agent named itself. */
  from: string | null;
  machine: string | null;
  notes: VerdictNote[];
  state: "waiting" | "sending" | "sent" | "failed" | "ended";
  sent?: Verdict;
  ended?: Ended;
  error?: string;
  /** A send was tried: it may have reached the command, so its notes never move to another review. */
  tried?: boolean;
}

/** The review request the queue carries, as cli.rs's `Waiting`. */
export interface ReviewTag {
  id: string;
  from?: string | null;
}

export const VERDICT_WORDS: Record<Verdict, string> = { approved: "Approved", changes: "Sent back with notes" };

/** Who waits, and where: "Claude Code on arthur", "An agent". */
export function waiter(review: Pick<WaitingReview, "from" | "machine">) {
  const who = review.from?.trim() || "An agent";
  return review.machine ? `${who} on ${review.machine}` : who;
}

/** What the bar says. */
export function barWords(review: WaitingReview): string {
  const who = waiter(review);
  switch (review.state) {
    case "waiting": return review.error ?? `${who} is waiting for your review.${review.machine ? ` ${UNVERIFIED}` : ""}`;
    case "sending": return `Sending your verdict to ${who}…`;
    case "failed": return `The verdict was not sent. ${review.error ?? ""}`.trim();
    case "sent": return review.sent === "approved" ? `Approved. ${who} has your verdict.` : `Sent back with ${notesWord(review.notes.length)}. ${who} has your verdict.`;
    case "ended":
      switch (review.ended) {
        case "withdrawn": return `${who} stopped waiting. No verdict was sent.`;
        case "lost": return `The connection to ${review.machine ?? "the machine"} was lost, so ${who} is no longer waiting. No verdict was sent.`;
        case "replaced": return `${who} handed this document over again. That newer review is the one waiting.`;
        case "answered": return `The verdict was given from another Sidelit connected to ${review.machine ?? "that machine"}. Nothing was sent from here.`;
        default: return `Dismissed. ${who} gets no verdict and asks in its own terminal.`;
      }
  }
}

export const notesWord = (n: number) => `${n} ${n === 1 ? "note" : "notes"}`;

/** Why Send back with notes is off, or undefined when it is on. */
export function sendBackWhy(review: WaitingReview): string | undefined {
  if (review.state !== "waiting" && review.state !== "failed") return "The verdict was given";
  if (!review.notes.some((n) => n.note.trim())) return "Write a note first";
  if (review.notes.some((n) => !n.note.trim())) return "A note is empty: write it or remove it";
  if (review.notes.length > MAX_NOTES) return `At most ${MAX_NOTES} notes`;
  if (review.notes.some((n) => [...n.note].length > MAX_NOTE_CHARS)) return `A note is longer than ${MAX_NOTE_CHARS} characters`;
  return undefined;
}

/** Whether the person still has something to answer: a review waiting, or one whose send failed. */
export const open = (review: WaitingReview) => review.state === "waiting" || review.state === "failed";

let next = 0;
const noteId = () => `n${++next}`;

export class Verdicts {
  private list: WaitingReview[] = [];
  private listeners = new Set<() => void>();
  constructor(private backend = { send: api.verdictSend, dismiss: api.verdictDismiss }) {}

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.list;
  private set(list: WaitingReview[]) { this.list = list; this.listeners.forEach((l) => l()); }
  private update(id: string, change: (r: WaitingReview) => WaitingReview) {
    this.set(this.list.map((r) => (r.id === id ? change(r) : r)));
  }
  get = (id: string) => this.list.find((r) => r.id === id);
  /** The review of a document: one at most, since a newer one replaces it. */
  forDocument = (path: string) => this.list.find((r) => r.path === path);
  /** Every review the person has yet to answer. */
  waiting = () => this.list.filter(open);

  /** A review arrived. It replaces any earlier one of the same document, whose command Rust already gave no verdict;
   * notes written there carry over, since they are about the same document. Rust says the old one was replaced before
   * the new one arrives, so those carry too; never one whose verdict was tried, which may have reached its command. */
  arrive(tag: ReviewTag, path: string, machine: string | null) {
    if (this.get(tag.id)) return;
    const notes = this.list
      .filter((r) => r.path === path && !r.tried && (r.state === "waiting" || (r.state === "ended" && r.ended === "replaced")))
      .flatMap((r) => r.notes);
    this.set([...this.list.filter((r) => r.path !== path), { id: tag.id, path, from: tag.from ?? null, machine, notes, state: "waiting" }]);
  }
  /** Rust says it ended: the agent stopped waiting, the link was lost, or a newer review replaced it. */
  ended(id: string, why: Ended) {
    if (this.get(id)?.state === "sent") return;
    this.update(id, (r) => ({ ...r, state: "ended", ended: why }));
  }
  /** Takes the bar away once the person has seen how it ended. */
  forget(id: string) { this.set(this.list.filter((r) => r.id !== id)); }

  addNote(id: string, quote: string): string | undefined {
    const review = this.get(id);
    if (!review || !open(review)) return;
    const note = { id: noteId(), quote, note: "" };
    this.update(id, (r) => ({ ...r, notes: [...r.notes, note] }));
    return note.id;
  }
  editNote(id: string, noteId: string, text: string) {
    if (!open(this.get(id) ?? ({ state: "ended" } as WaitingReview))) return;
    this.update(id, (r) => ({ ...r, notes: r.notes.map((n) => (n.id === noteId ? { ...n, note: text } : n)) }));
  }
  removeNote(id: string, noteId: string) {
    if (!open(this.get(id) ?? ({ state: "ended" } as WaitingReview))) return;
    this.update(id, (r) => ({ ...r, notes: r.notes.filter((n) => n.id !== noteId) }));
  }

  /** Sends the one verdict. A failure stays on the bar, and only the person's click tries again. */
  async send(id: string, verdict: Verdict, shown?: Shown) {
    const review = this.get(id);
    if (!review || !open(review)) return;
    if (verdict === "changes" && sendBackWhy(review)) return;
    if (verdict === "approved") {
      const reason = review.machine ? UNVERIFIED
        : !shown || shown.path !== review.path ? CHANGED
        : shown.pending?.error ? "The file could not be read. Read it again before approving."
        : shown.pending ? "A newer version is waiting. Read it again before approving."
        : shown.text !== shown.disk.text ? "You have unsaved changes. Read the saved version again before approving."
        : undefined;
      if (reason) {
        this.update(id, r => ({ ...r, state: "waiting", error: reason }));
        return;
      }
    }
    const notes = verdict === "changes" ? review.notes.map(({ quote, note }) => ({ quote, note })) : [];
    this.update(id, (r) => ({ ...r, state: "sending", error: undefined, tried: true }));
    try {
      // For approval the text shown is exactly the snapshot whose hash Rust supplied.
      if (verdict === "approved") await this.backend.send(id, verdict, notes, shown!.disk.hash);
      else await this.backend.send(id, verdict, notes);
      this.update(id, (r) => ({ ...r, state: "sent", sent: verdict }));
    } catch (e) {
      if (typeof e === "string" && REFUSED.has(e)) {
        // Refused before delivery. No attempt was made, and no retry runs on its own.
        this.update(id, r => r.state === "sending" ? { ...r, state: "waiting", error: e, tried: review.tried } : r);
        return;
      }
      // Rust says so when the agent is no longer waiting; the bar then says it, not a retry.
      const text = sentence(explainError(e, "send the verdict"));
      const gone = this.get(id)?.state === "ended";
      if (!gone) this.update(id, (r) => ({ ...r, state: "failed", error: text }));
    }
  }
  /** No verdict: the person dismissed it, or closed its tab, or the window is going. */
  async dismiss(id: string, why: "dismissed" | "closed" | "quit") {
    const review = this.get(id);
    if (!review || !open(review)) return;
    this.update(id, (r) => ({ ...r, state: "ended", ended: why === "dismissed" ? "dismissed" : "closed" }));
    await this.backend.dismiss(id, why).catch(() => {});
    if (why !== "dismissed") this.forget(id);
  }
  /** Ends every review still waiting, as Quit, Reload, and an update do once the person agreed. */
  async endAll(why: "closed" | "quit") {
    await Promise.all(this.waiting().map((r) => this.dismiss(r.id, why)));
  }
  /** The person's words and the quoted passages, which the error log's filter must drop. */
  texts = () => this.list.flatMap((r) => r.notes.flatMap((n) => [n.quote, n.note])).filter(Boolean);
}

export const verdicts = new Verdicts();
