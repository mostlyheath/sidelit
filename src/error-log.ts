// What the frontend sends to the error log, and the one place it is sent from. Failures only: never ordinary
// activity, and never a document's text on purpose. Rust caps every field, empties quotes, and writes the file.
import { api, type ErrorReport } from "./api";
import type { Document } from "./documents";
import { documents } from "./open-documents";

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
    .slice(0, MAX_FRAMES);
}

/** Every string an open document holds: its path, draft, disk text, and the versions it is compared with. */
export function documentStrings(docs: readonly Document[]): string[] {
  return docs.flatMap((d) => [d.path, d.text, d.disk.text, d.review?.text ?? "", d.pending?.snapshot?.text ?? ""]).filter(Boolean);
}

// A word of four letters or more that appears in an open document or its path is dropped, so an error that quotes
// the person's text without quote marks still does not carry it. This also drops ordinary words the document
// happens to use; the error's name and frames say where it failed.
export function scrub(text: string, sources: readonly string[]): string {
  return text.slice(0, MAX_MESSAGE * 2).replace(/[\p{L}\p{N}_]{4,}/gu, (word) => sources.some((s) => s.includes(word)) ? "…" : word).slice(0, MAX_MESSAGE);
}

export function report(error: unknown, part: string, docs: readonly Document[]): ErrorReport {
  const { name, message, stack } = described(error);
  const sources = documentStrings(docs);
  return { part: part.slice(0, 40), name: name.slice(0, 80), message: scrub(message, sources), frames: frames(stack, name, message) };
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
    const entry = report(error, part, documents.docs);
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
