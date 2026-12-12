import { useEffect } from "react";
import { BY_ID, commandFor, matches } from "./shortcuts";
import { surfaceBlocks, why as whyOff, type Facts, type Surface } from "./availability";
import type { SelectionContext } from "./inspection";

const MACHINE_KEY = BY_ID.get("machines")!.keys[0];

// Every key is a row of the shortcut table, run through `actionRef` like a menu click. Re-bound after
// each render so it reads the same state the render did.
export function useKeyHandler(s: {
  actionRef: { current: (action: string) => void };
  surface: Surface;
  facts: Facts;
  // A dialog is open: the key handler leaves Escape to it.
  dialogOpen: boolean;
  reviewOpen: boolean;
  feedbackOpen: boolean;
  reviewAttachmentId: string | undefined;
  inspect: boolean;
  selection: SelectionContext | null;
  findOpen: boolean;
  findable: boolean;
  cancelEvidence?: () => void;
  closeNotes: () => void;
  dismissFeedback: () => void;
  closeFind: () => void;
  // Opens the machine switcher's menu; only while the switcher is drawn, so with one Mac the key is left alone.
  machineMenu?: () => void;
}) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      // A key that confirms or moves within an input method's candidates is not a command.
      if (e.isComposing || e.keyCode === 229) return;
      // The machine key has no menu item (shortcuts.ts), so it is not among the commands below.
      if (s.machineMenu && !s.dialogOpen && matches(MACHINE_KEY, e)) {
        e.preventDefault();
        e.stopPropagation();
        s.machineMenu();
        return;
      }
      const command = commandFor(e);
      // Undo and Redo go to the active editor, not to WebKit's undo manager.
      if (command?.id === "undo" || command?.id === "redo") {
        e.preventDefault();
        e.stopPropagation();
        s.actionRef.current(command.id);
        return;
      }
      // An open menu takes its own Escape: it closes and gives focus back, and the panel stays.
      if (e.key === "Escape" && !s.dialogOpen && !(e.target as Element | null)?.closest?.('.menu-popup, .menu-trigger[aria-expanded="true"]')) {
        if (s.reviewOpen) { e.preventDefault(); s.closeNotes(); return; }
        if (s.cancelEvidence && !s.feedbackOpen) { e.preventDefault(); s.cancelEvidence(); return; }
        if (s.feedbackOpen || s.reviewAttachmentId || s.inspect || s.selection) { e.preventDefault(); s.dismissFeedback(); return; }
        if (s.findOpen && s.findable) { e.preventDefault(); s.closeFind(); return; }
      }
      // Every other key is a row of the shortcut table; the menu item runs the same action.
      if (!command || surfaceBlocks(command.id, s.surface)) return;
      // A key that does not apply here is left to the editor (Find in Source, ⌘G in a preview).
      if (command.soft && whyOff(command.id, s.facts)) return;
      e.preventDefault();
      e.stopPropagation();
      s.actionRef.current(command.id);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  });
}
