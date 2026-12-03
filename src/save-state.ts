import { dirty, type Document } from "./documents";

export interface SaveState {
  label: string;
  kind: "primary" | "standard" | "plain";
  title: string;
}

// The Save button says only what Sidelit knows. "Saved" needs a draft that
// matches the last disk version Sidelit read and nothing pending against it.
export function saveState(doc: Document, merging: boolean): SaveState {
  if (doc.saving) return { label: "Saving…", kind: "plain", title: "Saving. Wait for it to finish." };
  if (merging) return { label: "Save Merged", kind: "primary", title: "⌘S" };
  const savable = dirty(doc);
  if (doc.pending?.error) {
    return { label: "Save", kind: "standard", title: savable ? "The file was unavailable at the last check. ⌘S tries to save" : "The file was unavailable at the last check, so Sidelit cannot say it is saved (⌘S)" };
  }
  if (doc.pending) return { label: "Save", kind: "standard", title: "The file changed on disk. Saving will stop on the conflict (⌘S)" };
  if (!savable) return { label: "Saved", kind: "plain", title: "Nothing to save (⌘S)" };
  return { label: "Save", kind: "primary", title: "⌘S" };
}
