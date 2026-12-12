// What a person is told when something fails or something happened. An error is a plain sentence and
// what to do next, with the system's own text kept under Details. A notice is something that happened,
// not something that failed. Say only what Sidelit knows: a known failure gets its own sentence, and
// anything else gets a general one and the system's text, never a guess at the cause.

/** A failure Sidelit words itself. Its message is already a plain sentence, so it has no Details. */
export class Problem extends Error {
  constructor(message: string, readonly next?: string) { super(message); }
}

/**
 * A refusal from Rust that says, as a value of its own, whether anything could have reached the session (claude.rs,
 * `Refusal`). Its message is Rust's sentence for the person; the window decides by the values, never by the words.
 */
export class Refused extends Problem {
  constructor(message: string, readonly nothingSent: boolean, readonly forgotten = false) { super(message); }
}
/** A rejected command's value as a `Refused` when Rust sent one, otherwise as it came. */
export function asRefused(raw: unknown): unknown {
  const value = raw as { why?: unknown; nothingSent?: unknown; forgotten?: unknown } | null;
  return value && typeof value === 'object' && typeof value.why === 'string' && typeof value.nothingSent === 'boolean'
    ? new Refused(value.why, value.nothingSent, value.forgotten === true) : raw;
}
/** Why a request on another machine cannot be followed (remote_claude_status). `later`: the host could not be asked just
 * now and says nothing about the request, so it is asked again; otherwise it can no longer be followed. */
export class Unfollowed extends Problem {
  constructor(message: string, readonly later: boolean) { super(message); }
}
export function asUnfollowed(raw: unknown): unknown {
  const value = raw as { why?: unknown; later?: unknown } | null;
  return value && typeof value === 'object' && typeof value.why === 'string' && typeof value.later === 'boolean'
    ? new Unfollowed(value.why, value.later) : raw;
}

export interface Message {
  tone: "error" | "notice";
  text: string;
  next?: string;
  /** The system's text, when there is some. Always shown under Details. */
  details?: string;
}

const KNOWN: { test: RegExp; text: string; next: string }[] = [
  { test: /permission denied|os error 13|operation not permitted/i, text: "Sidelit is not allowed to use that file or folder.", next: "Check its permissions, or choose another location." },
  { test: /read-only file system|os error 30/i, text: "That location is read-only.", next: "Choose another location." },
  { test: /no space left|os error 28/i, text: "The disk is full.", next: "Free some space, then try again." },
  { test: /already exists|os error 17/i, text: "A file with that name already exists.", next: "Choose a different name." },
  { test: /no such file|os error 2\b|not found/i, text: "That file or folder could not be found.", next: "It may have been moved or deleted. Open it again, or choose another." },
  { test: /has not been authorized/i, text: "Sidelit has not been given access to that location.", next: "Use Open File or Open Folder to choose it." },
  { test: /exceeds 16 MiB|larger than 16 MiB/i, text: "That document is larger than Sidelit opens (16 MiB).", next: "Open a smaller file." },
  { test: /not utf-8|only utf-8/i, text: "Sidelit opens only UTF-8 text.", next: "Convert the file to UTF-8, then open it again." },
  { test: /document is not open/i, text: "That document is no longer open in Sidelit.", next: "Open it again." },
  { test: /not in a git repository/i, text: "This document is not in a Git repository.", next: "Compare with Commit needs one." },
  { test: /no commit, branch, or tag/i, text: "Git has no commit, branch, or tag by that name.", next: "Check the name and try again." },
  { test: /different project/i, text: "That Pi session belongs to a different project.", next: "Choose a session for this project." },
  { test: /pi session disconnected|no longer connected|could not reach pi|did not acknowledge/i, text: "Sidelit could not reach that Pi session.", next: "Check that Pi is still running, then choose the session again." },
  // Only what agents.rs says of a Pi session: Rex failing at anything else is not about Pi.
  { test: /rex could not focus that session|not associated with rex|could not open rex/i, text: "Rex could not show that Pi session.", next: "It may have closed. Choose the session again." },
  { test: /rex could not show that pane/i, text: "Rex could not show that pane.", next: "It may have closed. Refresh the list." },
  { test: /unsafe pi bridge/i, text: "Sidelit would not use Pi's connection because its permissions are unsafe.", next: "Restart Pi, then try again." },
  { test: /update operation is already running/i, text: "An update is already in progress.", next: "Wait for it to finish." },
  { test: /the update changed/i, text: "The update changed while Sidelit was getting it.", next: "Check for updates again." },
  { test: /notes exceed 512 kib/i, text: "The notes are too large to save.", next: "Remove some notes. The earlier notes were kept." },
];

/** The system's text for a rejected promise or a thrown value, without its `Error:` prefix. */
/** `panes.rs`'s word for a pane whose status Rex did not give this once: try again, nothing is lost. */
export const PANE_STATUS_UNREAD = "Sidelit could not read the pane's status now. Check again.";

export const rawText = (raw: unknown): string =>
  (raw instanceof Error ? raw.message : String(raw)).replace(/^[A-Za-z]*Error: /, "").trim();

/**
 * The part of the system's text that says what went wrong. Rust prefixes an I/O failure with the path it
 * was using ("/dir/name.md: No such file or directory (os error 2)"), and a folder called "Permission
 * Denied" must not decide the cause, so a text that leads with a path is read after its last ": ".
 */
export function causeOf(text: string): string {
  if (!/^(\/|~\/|[A-Za-z]:[\\/])/.test(text)) return text;
  const at = text.lastIndexOf(': ');
  return at < 0 ? text : text.slice(at + 2);
}

/**
 * `doing` finishes "Sidelit could not …" for a failure it has no sentence for, such as "save the copy".
 * The system's text is under Details for everything except a Problem, which already is a sentence.
 */
export function explainError(raw: unknown, doing?: string): Message {
  if (raw instanceof Problem) return { tone: "error", text: raw.message, next: raw.next };
  const text = rawText(raw);
  const cause = causeOf(text);
  const known = KNOWN.find(item => item.test.test(cause));
  if (known) return { tone: "error", text: known.text, next: known.next, details: text };
  return {
    tone: "error",
    text: doing ? `Sidelit could not ${doing}.` : "Something went wrong.",
    next: "Try again. If it keeps happening, the system's text is under Details.",
    details: text || undefined,
  };
}

/** Something that happened, not something that failed. */
export const notice = (text: string, next?: string): Message => ({ tone: "notice", text, next });

/** A message with the order it arrived in, so one can be dismissed by id. */
export type Queued = Message & { id: number };

/** Dismissing one leaves the others; the index stays on the same place or the nearest one. */
export function dismissAt(queue: Queued[], id: number, at: number): { queue: Queued[]; at: number } {
  const next = queue.filter(item => item.id !== id);
  return { queue: next, at: Math.max(0, Math.min(at, next.length - 1)) };
}

/**
 * What a request shows under its state line when delivery failed in a way that may or may not have reached Pi: one
 * plain sentence of what to do (`todo`), with Sidelit's account of the failure and the system's text under Details.
 */
export function deliveryError(raw: unknown, todo: string, doing: string): { text: string; details?: string } {
  const message = explainError(raw, doing);
  const reload = /invalid feedback/i.test(rawText(raw)) ? " Run /reload in Pi, in case it has an older Sidelit extension." : "";
  const cause = message.details && message.details !== message.text ? `${message.text}\n${message.details}` : message.text;
  return { text: `${todo}${reload}`, details: cause };
}

/** A message as one line of text: the sentence, then what to do next. */
export const sentence = (message: Pick<Message, "text" | "next">) => message.next ? `${message.text} ${message.next}` : message.text;

/** An error as the pair a store keeps: a sentence, and the system's text for Details. */
export function errorPair(raw: unknown, doing: string): { error: string; errorDetails?: string } {
  const message = explainError(raw, doing);
  return { error: sentence(message), errorDetails: message.details };
}
