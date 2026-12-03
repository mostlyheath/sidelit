import type { Mode } from "./documents";

// Rich editing starts only from a click on Edit in that document. Choosing Edit while
// the document is in Source asks for the rendered view, and the fidelity gate may refuse;
// the request must not outlive that answer and start editing in another tab.
export class EditEntry {
  private path: string | null = null;
  arm(path: string) { this.path = path; }
  disarm() { this.path = null; }
  /** Whether to edit now that `path` is shown in `mode`. Always disarms. */
  consume(path: string | undefined, mode: Mode | undefined) {
    const edit = this.path === path && path !== undefined && mode === "rendered";
    this.path = null;
    return edit;
  }
}

/** Edit leaves a disk-conflict comparison open, since Save Merged lives in it; other choices close any comparison. */
export const closesComparison = (choice: "read" | "edit" | "source", comparison?: "conflict" | "review") => !(choice === "edit" && comparison === "conflict");

/** Read from Source asks for the rendered view. When the fidelity gate keeps the file in Source, nothing changed and a comparison stays open. */
export const readApplies = (modeAfter: Mode | undefined) => modeAfter === "rendered";

/** What the switch shows as selected. A comparison is a diff of source text, so it reads as Source, except a conflict comparison being edited, which Edit keeps open. */
export function shownChoice(mode: Mode | undefined, editing: boolean, comparison?: "conflict" | "review"): "read" | "edit" | "source" {
  if (comparison && !(comparison === "conflict" && mode === "rendered" && editing)) return "source";
  return mode === "source" ? "source" : editing ? "edit" : "read";
}
