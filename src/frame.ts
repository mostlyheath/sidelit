// What the frame (toolbar, status bar, sidebar tabs) shows, decided from facts and the Show switches.
// Pure, so each rule has a test. Nothing here reaches an editor or a document (safety invariant 10).
import type { DocumentKind } from "./marks";
import { blockedReason, type Surface } from "./availability";
import type { Shown } from "./shown";

export interface ToolbarFacts {
  doc: boolean;
  serverUrl: boolean;
  // A request is in hand with no document open (an element picked on a page).
  request: boolean;
  format?: string;
  // Inspection is on, so its button stays to turn it off.
  inspecting: boolean;
  notes: number;
  notesError: boolean;
  notesOpen: boolean;
  // The Save button's label, or nothing when there is no document.
  saveLabel?: string;
  // The document is on another machine: nothing there can be asked of Pi or inspected.
  remote?: boolean;
  clipboard?: boolean;
}

export interface ToolbarItems {
  openFile: boolean;
  devServer: boolean;
  inspect: boolean;
  request: boolean;
  notes: boolean;
  save: boolean;
}

export const SAVED = "Saved";

/** An HTML or MDX page, or a server page, has elements to pick; Markdown has text to select. */
export const hasElements = (f: Pick<ToolbarFacts, "doc" | "serverUrl" | "format">) => f.serverUrl || (f.doc && (f.format === "html" || f.format === "mdx"));

export function toolbarItems(f: ToolbarFacts, shown: Shown): ToolbarItems {
  const open = f.doc || f.serverUrl || f.request;
  // Nothing on another machine, or in a code or other text file, can be asked of Pi or inspected.
  const clipboard = f.clipboard && !f.serverUrl;
  const remote = f.doc && !f.serverUrl && (!!f.remote || f.format === "text");
  return {
    openFile: shown["toolbar-open-file"],
    devServer: shown["toolbar-dev-server"],
    inspect: !clipboard && open && !remote && (shown["toolbar-inspect"] || hasElements(f) || f.inspecting),
    // A request in hand about another document is still reached from here.
    request: !clipboard && (remote ? f.request : open),
    // A failed notes store or an open panel is something to reach, whatever the count.
    notes: f.notesOpen || (!clipboard && (shown["toolbar-notes"] || f.notes > 0 || f.notesError)),
    // Saved leaves the toolbar; Saving, Save, and Save Merged stay while there is something to do.
    save: !clipboard && f.doc && !f.serverUrl && !!f.saveLabel && f.saveLabel !== SAVED,
  };
}

/** Why the Save button is held: the same answer the key and the menu item give, or the save under way. */
export function saveWhy(saving: boolean, savingTitle: string | undefined, surface: Surface): string | undefined {
  return saving ? savingTitle : blockedReason("save", surface);
}

export interface StatusFacts {
  doc: boolean;
  serverUrl: boolean;
  // The document's state mark, when it has one.
  kind?: DocumentKind;
  // A short note about the last change to the text, such as "Updated from disk".
  notice: string;
  update: boolean;
  // Documents handed over from another machine are waiting: said here even with no document open, as an update is.
  waiting?: boolean;
  // Something setup installed is from an older Sidelit: said with or without a document open, as an update is.
  setup?: boolean;
  // Recovery is on without the person having chosen it, said once: with or without a document open.
  recovery?: boolean;
  notes: number;
  crlf: boolean;
  // The document is on another machine: the footer always says which, and whether Sidelit is connected to it.
  remote?: boolean;
  clipboard?: boolean;
}

export interface StatusBar {
  visible: boolean;
  path: boolean;
  // The mark's word, or "All changes saved" when the switch is on and there is nothing to say.
  state: "mark" | "saved" | "server" | "notice" | "none";
  encoding: boolean;
}

// Unsaved, changed on disk, and a conflict are already said by the Save button, the tab's mark, and the bar under
// the tabs. The footer repeats none of them unless its switch is on. Reviewing is the changes bar's to say.
const SAID_ELSEWHERE: ReadonlySet<DocumentKind> = new Set(["unsaved", "disk", "conflict", "review"]);

/** The footer is absent on a normal day, and typing never brings it. A switch brings back the path, the save state, and line endings. */
export function statusBar(f: StatusFacts, shown: Shown): StatusBar {
  const on = shown["status-bar"];
  const file = f.doc && !f.serverUrl && !f.clipboard;
  const mark = file && !!f.kind && f.kind !== "review" && (on || !SAID_ELSEWHERE.has(f.kind));
  // A finished save is the Save button leaving, not a notice.
  const notice = file && !!f.notice && f.notice !== "Saved";
  const crlf = file && f.crlf;
  const visible = on || f.update || !!f.waiting || !!f.setup || !!f.recovery || f.notes > 0 || mark || notice || crlf || (file && !!f.remote);
  const state = f.serverUrl ? (on ? "server" : "none") : !file ? "none" : mark ? "mark" : notice ? "notice" : on ? "saved" : "none";
  return { visible: visible && (f.doc || f.serverUrl || f.update || !!f.waiting || !!f.setup || !!f.recovery), path: on && (file || f.serverUrl), state, encoding: file && (on || crlf) };
}
