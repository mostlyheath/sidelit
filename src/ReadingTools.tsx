import { useEffect, useRef, useState, type RefObject } from "react";
import type { ReadingOrigin } from "./scorro/memory";
import Icon from "./Icon";

export interface DocumentActions {
  pdf?: boolean;
  readWhy?: string;
  editor?: boolean;
  editWhy?: string;
  canSave?: boolean;
  canSaveAs?: boolean;
  action: (id: string) => void;
}

export interface ReadingWorkspace extends DocumentActions {
  sidebar: boolean;
  tabbed: boolean;
  path: string;
  origin: RefObject<(() => ReadingOrigin) | null>;
  back?: () => void;
  find: RefObject<(() => void) | null>;
  close: () => void;
}

/** The document owns the menu. Keyboard and menu actions still pass through the
 * window's availability checks and the same draft and close transactions. */
export function ReadingTools({ workspace }: { workspace: DocumentActions }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const group = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!group.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open]);
  function run(id: string) {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
    workspace.action(id);
  }
  return <div className="reading-tools" ref={group}
    onBlur={e => { if (e.relatedTarget && !group.current?.contains(e.relatedTarget)) setOpen(false); }}
    onKeyDown={e => {
      if (e.key !== "Escape" || !open) return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    }}>
    <button aria-label="Document actions" title="Document actions" ref={trigger}
      aria-expanded={open} onClick={() => setOpen(!open)}>
      <svg width="21" height="21" viewBox="0 0 21 21" fill="currentColor" aria-hidden="true">
        {[4, 10.5, 17].map(x => <circle key={x} cx={x} cy="10.5" r="1.5" />)}
      </svg>
    </button>
    {open && <div className="reading-actions" role="group" aria-label="Document actions">
      <button onClick={() => run("open")}><Icon type="open" />Open document…</button>
      <button onClick={() => run("palette")}><Icon type="search" />Search commands</button>
      <hr />
      {!workspace.pdf && <>
        {workspace.editor && <button disabled={!!workspace.readWhy} title={workspace.readWhy} onClick={() => run("mode-read")}><Icon type="file" />Read</button>}
        <button disabled={!!workspace.editWhy} title={workspace.editWhy} onClick={() => run("mode-edit")}><Icon type="edit" />Edit</button>
        <button onClick={() => run("mode-source")}><Icon type="server" />Source</button>
        {workspace.canSave && <button onClick={() => run("save")}><Icon type="file" />Save</button>}
        {workspace.canSaveAs && <button onClick={() => run("save-as")}><Icon type="file" />Save As…</button>}
        <hr />
      </>}
      <button onClick={() => run("settings")}><Icon type="settings" />Settings…</button>
    </div>}
  </div>;
}
