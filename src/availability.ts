import { CLIPBOARD_ONLY } from "./clipboard-page";
// Why an action does not apply right now, from one place: the toolbar buttons, the Actions menu, and the
// native menu's disabled items all ask here, so they agree. An action that applies has no reason.
import { MAX_FONT_SIZE, MIN_FONT_SIZE, type Appearance } from "./appearance";
import { sizeReason } from "./fidelity";
import { BY_ID } from "./shortcuts";
import { switchOf, type Shown } from "./shown";
import { notOn, readOnlyOn } from "./remote-id";
import { NOT_TEXT, READ_ONLY_TEXT, STAGED_PLAN } from "./formats";
import { CLEAR_NOTHING } from "./request-history";

// What is in front of the document: a dialog, a request or Notes panel, or a quit or load in progress.
export interface Surface {
  dialog: boolean;
  panel: boolean;
  busy: boolean;
  // The dialog is Settings, which lists the preferences the View menu sets and the actions of its own sections
  // (Updates holds Check for Updates…): those stay live behind it, so the menu and the dialog change each other.
  settings?: boolean;
}

const PREFERENCE = /^(appearance-|theme-|font-|size-|show-)|^(full-width|notify|updates)$/;

/** True when an action must wait: the same answer for its key and its native menu item. */
export function surfaceBlocks(id: string, s: Surface): boolean {
  if (s.busy) return true;
  if (s.dialog && !(s.settings && PREFERENCE.test(id))) return true;
  return s.panel && !BY_ID.get(id)?.composing;
}

// Quit and the edit keys act in every state: Quit runs its own approvals, and Undo and Redo go to the focused field.
const ALWAYS_LIVE = new Set(["quit", "undo", "redo"]);

/** The native menu greys an item exactly when this is true. The palette uses it too, so the two cannot differ. */
export function idle(id: string, s: Surface): boolean {
  // Undo and Redo go to the focused field behind a dialog, but the handler ignores them while the window is busy.
  if (id === "undo" || id === "redo") return s.busy;
  return !ALWAYS_LIVE.has(id) && surfaceBlocks(id, s);
}

/** Why an idle action waits, in words, for the palette. Nothing when the native menu would leave it on. */
export function blockedReason(id: string, s: Surface): string | undefined {
  if (!idle(id, s)) return undefined;
  if (s.busy) return "Wait until Sidelit is ready";
  if (s.dialog) return "Close the dialog first";
  return "Close the request or Notes first";
}

/** Undo and Redo may reach the document only when no dialog or Notes panel is in front of it, whatever is focused there. */
export function historyReachable(s: Surface, notes: boolean): boolean {
  return !s.dialog && !notes;
}

export interface Facts {
  pdf?: boolean;
  doc: boolean;
  serverUrl: boolean;
  format?: string;
  // Why the page cannot be shown or edited rendered, from the fidelity gate.
  reason?: string;
  // The document's length in characters: past one limit Edit is off, past a larger one Read too (`sizeReason`).
  length?: number;
  // Edit is chosen already; its size limit applies only to choosing it.
  editing?: boolean;
  findable: boolean;
  findOpen: boolean;
  walk: boolean;
  // Matches Find has now, and where a walkthrough stands (0-based stop of that many). Left out: no limit is known.
  findCount?: number;
  walkAt?: { index: number; length: number };
  // The mode the page is in; with a gate reason in Source, switching to Read has nowhere to go.
  mode?: "rendered" | "source";
  changesShown: boolean;
  size: number;
  checkingUpdate: boolean;
  // Something to inspect, request about, or refresh: a document, a server page, or a request in hand.
  target: boolean;
  // Why Undo and Redo would act on nothing when run (see `historyTarget`). Left out where the native menu asks.
  historyReason?: string;
  canBack?: boolean;
  canForward?: boolean;
  // The machine the document on screen lives on, when it is on another machine. Nothing there can be written.
  remote?: string;
  clipboard?: boolean;
  stagedPlan?: boolean;
  readInScorro?: boolean;
  comparing?: boolean;
  // Why a request about it cannot go to Pi on that machine yet; nothing when one can.
  remoteRequest?: string;
  // How many requests the history holds, listed in the Requests tab.
  requests?: number;
  pairing?: boolean;
  selectionWhy?: string;
}

export const OPEN_FIRST = "Open a document first";
/** Export as HTML and Print take the page as Read draws it, so only a Markdown page Read can draw. */
export const ONLY_MARKDOWN = "Only a Markdown page exports or prints. HTML and MDX pages are their own.";
export const TOO_LARGE_TO_PRINT = "Read draws up to 512 KiB, so this page cannot be exported or printed.";
const SERVER = "Close the server preview first";

const tooLarge = (f: Pick<Facts, "format" | "length">, action: "read" | "edit") =>
  f.format === "markdown" && f.length !== undefined ? sizeReason(f.length, action) : undefined;

export function editReason(f: Pick<Facts, "format" | "reason" | "length">): string | undefined {
  if (f.format === "text") return READ_ONLY_TEXT;
  return f.format !== "markdown" ? "HTML and MDX pages have no rendered editing. Use Source." : f.reason ?? tooLarge(f, "edit");
}

/** What is off for a code or other text file, which is shown only in Source and never written, and why. */
function textWhy(id: string): string | undefined {
  switch (id) {
    case "save":
    case "mode-edit":
      return READ_ONLY_TEXT;
    case "mode-read":
    case "mode-toggle":
      return "Only Markdown opens in Read";
    case "save-as":
    case "links":
    case "inspect":
    case "request":
    case "export-html":
    case "print":
      return NOT_TEXT;
    default:
      return undefined;
  }
}

/** What is off for a document on another machine, and why. Save As stays: it keeps a copy on this Mac. A request
 * goes to Pi on that machine once a session there can take it. */
function remoteWhy(id: string, machine: string, request: string | undefined): string | undefined {
  switch (id) {
    case "save":
    case "mode-edit":
      return readOnlyOn(machine);
    case "show-me":
    case "use-evidence":
    case "compare":
    case "links":
      return notOn(machine);
    case "inspect":
    case "request":
      return request;
    default:
      return undefined;
  }
}

const OFF_FOR_CLIPBOARD = new Set([
  "save", "save-as", "mode-edit", "export-html", "print", "inspect", "request", "notes",
  "show-me", "use-evidence", "compare", "links", "refresh",
]);

export function why(id: string, f: Facts): string | undefined {
  if (f.stagedPlan && (id === "save" || id === "mode-edit")) return STAGED_PLAN;
  const document = !f.doc ? OPEN_FIRST : f.serverUrl ? SERVER : undefined;
  if (f.clipboard && (!f.serverUrl || id === "save" || id === "save-as") && OFF_FOR_CLIPBOARD.has(id)) return CLIPBOARD_ONLY;
  if (f.doc && !f.serverUrl && f.remote) {
    // No request goes about a code or text file there, whatever Pi session could take one.
    const off = f.format === "text" && (id === "request" || id === "inspect") ? NOT_TEXT : remoteWhy(id, f.remote, f.remoteRequest);
    if (off) return off;
  }
  // Save and Save As act on the document even behind a server preview.
  if (f.doc && f.format === "text" && (!f.serverUrl || id === "save" || id === "save-as")) {
    const off = textWhy(id);
    if (off) return off;
  }
  switch (id) {
    // A draft stays saveable, and the key that switches Read and Source stays as it was, behind a server preview.
    case "save":
      return f.doc ? undefined : OPEN_FIRST;
    case "show-me":
      if (document) return document;
      if (f.pairing) return "Finish choosing evidence first";
      if (!f.findable || f.editing) return "Select a passage in Markdown in Read";
      return f.selectionWhy;
    case "use-evidence":
      if (document) return document;
      if (!f.pairing) return "Choose Show me first";
      if (f.format !== "text" && f.format !== "markdown") return "Choose Markdown, code or text";
      return f.selectionWhy;
    case "mode-toggle":
      if (!f.doc) return OPEN_FIRST;
      return f.mode === "source" && f.format === "markdown" && !f.serverUrl && !f.readInScorro ? f.reason ?? tooLarge(f, "read") : undefined;
    case "mode-source":
      return document;
    case "close":
      return f.pdf || f.doc ? undefined : OPEN_FIRST;
    case "save-as":
      return f.doc ? undefined : OPEN_FIRST;
    case "compare":
    case "links":
      return document;
    case "mode-read":
      return document ?? (f.readInScorro ? undefined : f.reason ?? tooLarge(f, "read"));
    case "scorro":
      if (document) return document;
      if (f.format !== "markdown" || f.stagedPlan) return "Open a Markdown document first";
      if (f.comparing) return "Close the comparison first";
      return undefined;
    case "export-html":
    case "print":
      if (document) return document;
      if (f.format !== "markdown") return ONLY_MARKDOWN;
      return f.reason ?? (tooLarge(f, "read") && TOO_LARGE_TO_PRINT);
    case "mode-edit":
      return document ?? (f.editing && f.mode === "rendered" ? undefined : editReason(f));
    case "find":
      return f.findable ? undefined : "Find is for a rendered Markdown page. Source has its own.";
    case "find-next":
    case "find-prev":
      if (!(f.findable && f.findOpen)) return "Open Find first";
      return f.findCount !== undefined && f.findCount < 2 ? "No other match to go to" : undefined;
    case "change-next":
    case "change-prev":
      return f.changesShown ? undefined : "There are no changes to step through";
    case "stop-next":
    case "stop-prev": {
      if (!f.walk) return "There is no walkthrough";
      const at = f.walkAt;
      if (!at) return undefined;
      if (id === "stop-next") return at.index >= at.length - 1 ? "This is the last stop" : undefined;
      return at.index <= 0 ? "This is the first stop" : undefined;
    }
    case "inspect":
    case "request":
    case "refresh":
      return f.target ? undefined : OPEN_FIRST;
    case "size-up":
      return f.size >= MAX_FONT_SIZE ? `The largest size is ${MAX_FONT_SIZE}px` : undefined;
    case "size-down":
      return f.size <= MIN_FONT_SIZE ? `The smallest size is ${MIN_FONT_SIZE}px` : undefined;
    case "back": return f.canBack ? undefined : "Nothing to go back to";
    case "forward": return f.canForward ? undefined : "Nothing to go forward to";
    case "undo":
    case "redo":
      return f.historyReason;
    case "clear-history":
      return f.requests ? undefined : CLEAR_NOTHING;
    case "updates":
      return f.checkingUpdate ? "Already checking" : undefined;
    default:
      return undefined;
  }
}

export interface Choices {
  appearance: Appearance;
  font: string | undefined; // A named interface family has no menu item.
  sidebar: boolean;
  mode?: "rendered" | "source";
  editing: boolean;
  inspecting: boolean;
  // The reading-width cap is off.
  fullWidth: boolean;
  // A notification when a document arrives while the window is not focused.
  notify?: boolean;
  // The Show switches that are on.
  shown?: Shown;
}

export interface NativeState {
  checked: string[];
  disabled: string[];
}

/** What the native menu shows: which items are off and which carry a check mark. */
export function menuState(ids: string[], f: Facts, now: Choices, surface?: Surface): NativeState {
  const { mode, light, dark } = now.appearance;
  const checked = [`appearance-${mode}`, `theme-${light}`, `theme-${dark}`];
  if (now.font) checked.push(`font-${now.font}`);
  if (now.sidebar) checked.push("sidebar");
  if (now.inspecting) checked.push("inspect");
  if (now.fullWidth) checked.push("full-width");
  if (now.notify) checked.push("notify");
  for (const id of ids) { const name = switchOf(id); if (name && now.shown?.[name]) checked.push(id); }
  if (f.doc && !f.serverUrl && now.mode) {
    checked.push(now.mode === "source" ? "mode-source" : now.editing ? "mode-edit" : "mode-read");
  }
  // Undo and Redo go to the focused field behind a dialog, but the handler ignores them while the window is busy.
  return { checked, disabled: ids.filter((id) => why(id, f) || (surface && idle(id, surface))) };
}

// What Undo and Redo act on: one answer for the palette's state and for the code that runs them.
export interface HistoryFacts {
  doc: boolean;
  serverUrl: boolean;
  format?: string;
  mode?: "rendered" | "source";
  editing: boolean;
  comparison?: "conflict" | "review";
  notes: boolean;
  dialog: boolean;
  remote?: string;
  clipboard?: boolean;
}

export type HistoryTarget = { kind: "field" } | { kind: "document" } | { kind: "none"; reason: string };

const TEXT_INPUTS = new Set(["text", "search", "url", "tel", "email", "password", "number"]);

const DOCUMENT_EDITORS = ".monaco-editor .inputarea, .ProseMirror, .ProseMirror *";

/** Any input, textarea, or contenteditable that is not one of the document's own editors (Monaco, the rich editor).
 * Undo and Redo stay with such an element, as before, and never reach the document. */
function ownsHistory(el: Element | null | undefined): boolean {
  if (!el || el.matches?.(DOCUMENT_EDITORS)) return false;
  const tag = el.tagName?.toLowerCase();
  if (tag === "textarea" || tag === "input") return true;
  const editable = el.getAttribute?.("contenteditable");
  return editable !== null && editable !== undefined && editable !== "false";
}

/** A field the browser edits itself: an enabled, writable text input or textarea, or a plain contenteditable. */
export function isEditableField(el: Element | null | undefined): boolean {
  if (!ownsHistory(el)) return false;
  const tag = el!.tagName.toLowerCase();
  if (tag === "textarea") { const t = el as HTMLTextAreaElement; return !t.readOnly && !t.disabled; }
  if (tag === "input") { const i = el as HTMLInputElement; return TEXT_INPUTS.has((i.getAttribute("type") ?? "text").toLowerCase()) && !i.readOnly && !i.disabled; }
  return true;
}

export function historyTarget(focused: Element | null | undefined, h: HistoryFacts): HistoryTarget {
  if (isEditableField(focused)) return { kind: "field" };
  // Focus in a field that cannot be edited: Undo stays there and does nothing. It never reaches the document.
  if (ownsHistory(focused)) {
    const locked = (focused as HTMLInputElement).readOnly || (focused as HTMLInputElement).disabled;
    return { kind: "none", reason: locked ? "This field is read only" : "Nothing to undo here" };
  }
  if (!h.doc) return { kind: "none", reason: OPEN_FIRST };
  if (!historyReachable({ dialog: h.dialog, panel: false, busy: false }, h.notes)) return { kind: "none", reason: h.notes ? "Close Notes first" : "Close the dialog first" };
  // The disk pane of a conflict comparison is read only: Source's history callback leaves it alone.
  if (focused?.closest?.(".monaco-diff-editor .editor.original")) return { kind: "none", reason: "The disk pane is read only" };
  if (h.comparison === "review") return { kind: "none", reason: "A comparison is read only" };
  if (h.comparison === "conflict") return { kind: "document" };
  if (h.serverUrl) return { kind: "none", reason: SERVER };
  if (h.clipboard) return { kind: "none", reason: CLIPBOARD_ONLY };
  if (h.remote) return { kind: "none", reason: readOnlyOn(h.remote) };
  if (h.format === "text") return { kind: "none", reason: READ_ONLY_TEXT };
  if (h.mode === "source" || (h.mode === "rendered" && h.format === "mdx")) return { kind: "document" };
  // Read mode's history callback returns without editing; an HTML page has no editor.
  if (h.mode === "rendered" && h.format === "markdown") return h.editing ? { kind: "document" } : { kind: "none", reason: "Nothing to undo while reading. Use Edit or Source." };
  return { kind: "none", reason: "This page has no editor history" };
}
