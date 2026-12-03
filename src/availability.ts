// Why an action does not apply right now, from one place: the toolbar buttons, the Actions menu, and the
// native menu's disabled items all ask here, so they agree. An action that applies has no reason.
import { MAX_FONT_SIZE, MIN_FONT_SIZE } from "./appearance";
import { BY_ID } from "./shortcuts";

// What is in front of the document: a dialog, a request or Notes panel, or a quit or load in progress.
export interface Surface {
  dialog: boolean;
  panel: boolean;
  busy: boolean;
}

/** True when an action must wait: the same answer for its key and its native menu item. */
export function surfaceBlocks(id: string, s: Surface): boolean {
  if (s.dialog || s.busy) return true;
  return s.panel && !BY_ID.get(id)?.composing;
}

// Quit and the edit keys act in every state: Quit runs its own approvals, and Undo and Redo go to the focused field.
const ALWAYS_LIVE = new Set(["quit", "undo", "redo"]);

/** Undo and Redo may reach the document only when no dialog or Notes panel is in front of it, whatever is focused there. */
export function historyReachable(s: Surface, notes: boolean): boolean {
  return !s.dialog && !notes;
}

export interface Facts {
  doc: boolean;
  serverUrl: boolean;
  format?: string;
  // Why the page cannot be shown or edited rendered, from the fidelity gate.
  reason?: string;
  findable: boolean;
  findOpen: boolean;
  walk: boolean;
  changesShown: boolean;
  size: number;
  checkingUpdate: boolean;
  // Something to inspect, request about, or refresh: a document, a server page, or a request in hand.
  target: boolean;
}

export const OPEN_FIRST = "Open a document first";
const SERVER = "Close the server preview first";

export function editReason(f: Pick<Facts, "format" | "reason">): string | undefined {
  return f.format !== "markdown" ? "HTML and MDX pages have no rendered editing. Use Source." : f.reason;
}

export function why(id: string, f: Facts): string | undefined {
  const document = !f.doc ? OPEN_FIRST : f.serverUrl ? SERVER : undefined;
  switch (id) {
    // A draft stays saveable, and the key that switches Read and Source stays as it was, behind a server preview.
    case "save":
    case "mode-toggle":
      return f.doc ? undefined : OPEN_FIRST;
    case "mode-source":
      return document;
    case "save-as":
    case "close":
      return f.doc ? undefined : OPEN_FIRST;
    case "compare":
    case "links":
      return document;
    case "mode-read":
      return document ?? f.reason;
    case "mode-edit":
      return document ?? editReason(f);
    case "find":
      return f.findable ? undefined : "Find is for a rendered Markdown page. Source has its own.";
    case "find-next":
    case "find-prev":
      return f.findable && f.findOpen ? undefined : "Open Find first";
    case "change-next":
    case "change-prev":
      return f.changesShown ? undefined : "There are no changes to step through";
    case "stop-next":
    case "stop-prev":
      return f.walk ? undefined : "There is no walkthrough";
    case "inspect":
    case "request":
    case "refresh":
      return f.target ? undefined : OPEN_FIRST;
    case "size-up":
      return f.size >= MAX_FONT_SIZE ? `The largest size is ${MAX_FONT_SIZE}px` : undefined;
    case "size-down":
      return f.size <= MIN_FONT_SIZE ? `The smallest size is ${MIN_FONT_SIZE}px` : undefined;
    case "updates":
      return f.checkingUpdate ? "Already checking" : undefined;
    default:
      return undefined;
  }
}

export interface Choices {
  theme: string;
  font: string;
  sidebar: boolean;
  mode?: "rendered" | "source";
  editing: boolean;
  inspecting: boolean;
  // The reading-width cap is off.
  fullWidth: boolean;
}

export interface NativeState {
  checked: string[];
  disabled: string[];
}

/** What the native menu shows: which items are off and which carry a check mark. */
export function menuState(ids: string[], f: Facts, now: Choices, surface?: Surface): NativeState {
  const checked = [`theme-${now.theme}`, `font-${now.font}`];
  if (now.sidebar) checked.push("sidebar");
  if (now.inspecting) checked.push("inspect");
  if (now.fullWidth) checked.push("full-width");
  if (f.doc && !f.serverUrl && now.mode) {
    checked.push(now.mode === "source" ? "mode-source" : now.editing ? "mode-edit" : "mode-read");
  }
  // Undo and Redo go to the focused field behind a dialog, but the handler ignores them while the window is busy.
  const idle = (id: string) => surface && (id === "undo" || id === "redo" ? surface.busy : !ALWAYS_LIVE.has(id) && surfaceBlocks(id, surface));
  return { checked, disabled: ids.filter((id) => why(id, f) || idle(id)) };
}
