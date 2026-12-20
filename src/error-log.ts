// What the frontend sends to the error log, and the one place it is sent from. Failures only: never ordinary
// activity, and never a document's text on purpose. Rust caps every field, empties quotes, and writes the file.
import { api, type ErrorReport } from "./api";
import type { Document } from "./documents";
import { documents } from "./open-documents";
import { heldNow } from "./held";
import { annotations } from "./annotations";

const MAX_MESSAGE = 300;
const MAX_FRAMES = 20;
const PER_TEN_SECONDS = 10;

/** The name and message of anything thrown or rejected. */
export function described(error: unknown): { name: string; message: string; stack?: string } {
  if (error instanceof Error) return { name: error.name || "Error", message: error.message, stack: error.stack };
  if (error === null || error === undefined) return { name: "Unknown", message: "" };
  return { name: typeof error, message: typeof error === "string" ? error : "" };
}

/** The lines of a stack that are frames: V8's `at name (url:1:2)` and WebKit's `name@url:1:2`. Not the message. */
export function frames(stack: string | undefined, name: string, message: string): string[] {
  if (!stack) return [];
  // V8 starts a stack with the message, which can run over several lines.
  const rest = message && stack.startsWith(`${name}: ${message}`) ? stack.slice(name.length + 2 + message.length) : stack;
  return rest.split("\n").map((line) => line.trim())
    .filter((line) => /^at\s\S/.test(line) || /^[\w$.<>]*@\S+:\d+:\d+$/.test(line))
    .slice(0, MAX_FRAMES)
    // A URL's query or fragment is not a code location, and can carry anything.
    .map((line) => line.replace(/[?#][^\s()]*?(?=:\d+:\d+\)?$)/, ""));
}

/** Every string an open document holds: its path, draft, disk text, and the versions it is compared with. */
export function documentStrings(docs: readonly Document[]): string[] {
  return docs.flatMap((d) => [d.path, d.text, d.disk.text, d.review?.text ?? "", d.pending?.snapshot?.text ?? ""]).filter(Boolean);
}

/** Everything else the person wrote that the window holds: an unsent request or note edit, saved notes, sent requests. */
export function heldStrings(): string[] {
  const { unsent, texts } = heldNow();
  return [...(unsent ? [unsent.instruction, unsent.quote] : []), ...texts, ...annotations.texts()].filter(Boolean);
}

/** The file names among the sources' paths, such as `tax.md` or `.ab.md`: the last part of a source that is a path
 * (`/…` or `remote://…`, one line), when it has an extension. A name is dropped from a message at any length, since
 * a short one is still the person's. Document text is not read for names. */
export function fileNames(sources: readonly string[]): string[] {
  const names = new Set<string>();
  for (const source of sources) {
    if (!/^(\/|remote:\/\/)/.test(source) || source.includes("\n") || source.length > 4096) continue;
    const name = source.slice(source.lastIndexOf("/") + 1);
    if (/.\.[^.]+$/u.test(name)) names.add(name);
  }
  // Longest first, so `tax.md.bak` goes whole before `tax.md` could match inside it.
  return [...names].sort((a, b) => b.length - a.length);
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Best effort: a document's file name, at any length, and a word of four letters or more that appears in an open
// document, its path, or the person's requests and notes are dropped, so an error that quotes their text without
// quote marks still does not carry it. Other shorter words stay. This also drops ordinary words the person happens
// to use; the frames say where it failed. The hard guarantees are Rust's: no quotes' contents, no paths, caps, home
// as `~`.
export function scrub(text: string, sources: readonly string[]): string {
  let out = text.slice(0, MAX_MESSAGE * 2);
  for (const name of fileNames(sources)) {
    // No lookbehind: an older WebKit cannot parse one, and this runs inside catch handlers.
    out = out.replace(new RegExp(`(^|[^\\p{L}\\p{N}_.-])${escaped(name)}(?![\\p{L}\\p{N}_])`, "gu"), "$1…");
  }
  return out.replace(/[\p{L}\p{N}_]{4,}/gu, (word) => sources.some((s) => s.includes(word)) ? "…" : word).slice(0, MAX_MESSAGE);
}

export function report(error: unknown, part: string, docs: readonly Document[], more: readonly string[] = []): ErrorReport {
  const { name, message, stack } = described(error);
  const sources = [...documentStrings(docs), ...more];
  return { part: part.slice(0, 40), name: scrub(name, sources).slice(0, 80), message: scrub(message, sources), frames: frames(stack, name, message) };
}

let recent: number[] = [];
let last = "";
let lastAt = 0;

/** Writes an error to the log. A burst past ten in ten seconds, or the same error again at once, is not sent. */
export function logError(error: unknown, part: string) {
  try {
    const now = Date.now();
    recent = recent.filter((at) => now - at < 10_000);
    if (recent.length >= PER_TEN_SECONDS) return;
    const entry = report(error, part, documents.docs, heldStrings());
    const key = `${entry.part}\n${entry.name}\n${entry.message}`;
    if (key === last && now - lastAt < 2000) return;
    recent.push(now);
    last = key;
    lastAt = now;
    void api.logError(entry).catch(() => {});
  } catch {
    // Logging must never be what fails.
  }
}

/** Errors no boundary catches go to the log. They do not show the error screen. */
export function watchWindow(target: Pick<Window, "addEventListener" | "removeEventListener"> = window) {
  const error = (event: ErrorEvent) => {
    // Browsers report this when a layout observer runs past one frame. It is not a failure, and it would fill the log.
    if (!event.error && /^ResizeObserver loop/.test(event.message)) return;
    logError(event.error ?? event.message, "window");
  };
  const rejection = (event: PromiseRejectionEvent) => logError(event.reason, "promise");
  target.addEventListener("error", error);
  target.addEventListener("unhandledrejection", rejection);
  return () => {
    target.removeEventListener("error", error);
    target.removeEventListener("unhandledrejection", rejection);
  };
}
