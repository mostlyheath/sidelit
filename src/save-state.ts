import { BY_ID, glyphs } from "./shortcuts";
import { dirty, type Document } from "./documents";

const saveKey = glyphs(BY_ID.get("save")!.keys[0]);

export interface SaveState {
  label: string;
  kind: "primary" | "standard" | "plain";
  title: string;
}

// The Save button says only what Sidelit knows. "Saved" needs a draft that
// matches the last disk version Sidelit read and nothing pending against it.
export function saveState(doc: Document, merging: boolean): SaveState {
  if (doc.saving) return { label: "Saving…", kind: "plain", title: "Saving. Wait for it to finish." };
  if (merging) return { label: "Save Merged", kind: "primary", title: saveKey };
  const savable = dirty(doc);
  if (doc.pending?.error) {
    return { label: "Save", kind: "standard", title: savable ? `The file was unavailable at the last check. ${saveKey} tries to save` : `The file was unavailable at the last check, so Sidelit cannot say it is saved (${saveKey})` };
  }
  // A disk version identical to the baseline blocks nothing.
  if (doc.pending && doc.pending.snapshot?.hash !== doc.disk.hash) {
    return { label: "Save", kind: "standard", title: savable
      ? `The file changed on disk. Saving checks the disk again and stops if it still differs (${saveKey})`
      : `The file changed on disk and your draft has no edits, so there is nothing to save. Reload to read it (${saveKey})` };
  }
  if (!savable) return { label: "Saved", kind: "plain", title: `Nothing to save (${saveKey})` };
  return { label: "Save", kind: "primary", title: saveKey };
}
