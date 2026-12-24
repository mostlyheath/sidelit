import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { ReadingOrigin } from "./scorro/memory";
import Icon from "./Icon";

interface ReaderAction {
  label: string;
  run: () => void;
  pressed?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
}

export interface DocumentActions {
  pdf?: boolean;
  macText?: { enabled: boolean; set: (enabled: boolean) => void };
  pdfActions?: ReaderAction[];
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
export function ReadingTools({ workspace, actions = workspace.pdfActions, onOpen }: {
  workspace: DocumentActions;
  actions?: ReaderAction[];
  onOpen?: () => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const group = useRef<HTMLDivElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  const last = useRef(false);
  const items = () => group.current?.querySelectorAll<HTMLButtonElement>(".reading-actions button:enabled");
  useLayoutEffect(() => {
    if (!open) return;
    const buttons = items();
    buttons?.[last.current ? buttons.length - 1 : 0]?.focus();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!group.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open]);
  function run(action: string | (() => void)) {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
    if (typeof action === "string") workspace.action(action);
    else action();
  }
  function show(fromEnd: boolean) {
    last.current = fromEnd;
    onOpen?.();
    setOpen(true);
  }
  return <div className="reading-tools" ref={group}
    onBlur={e => { if (e.relatedTarget && !group.current?.contains(e.relatedTarget)) setOpen(false); }}
    onKeyDown={e => {
      if (e.nativeEvent.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "Escape" && open) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
        return;
      }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && !(open && (e.key === "Home" || e.key === "End"))) return;
      e.preventDefault();
      e.stopPropagation();
      const backwards = e.key === "ArrowUp" || e.key === "End";
      if (!open) { show(backwards); return; }
      const buttons = Array.from(items() ?? []);
      const current = buttons.indexOf(e.target as HTMLButtonElement);
      const edge = backwards ? buttons.length - 1 : 0;
      const next = (current + (backwards ? -1 : 1) + buttons.length) % buttons.length;
      buttons[current < 0 || e.key === "Home" || e.key === "End" ? edge : next]?.focus();
    }}>
    <button aria-label="Document actions" title="Document actions" ref={trigger}
      aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => open ? setOpen(false) : show(false)}>
      <svg width="21" height="21" viewBox="0 0 21 21" fill="currentColor" aria-hidden="true">
        {[4, 10.5, 17].map(x => <circle key={x} cx={x} cy="10.5" r="1.5" />)}
      </svg>
    </button>
    {open && <div id={id} className="reading-actions" role="group" aria-label="Document actions">
      <button onClick={() => run("open")}><Icon type="open" />Open document…</button>
      <button onClick={() => run("palette")}><Icon type="search" />Search commands</button>
      <hr />
      {!!actions?.length && <>
        {actions.map(action => <button key={action.label} aria-label={action.label} aria-pressed={action.pressed} disabled={action.disabled}
          onClick={() => run(action.run)}>{action.icon}{action.label}</button>)}
        <hr />
      </>}
      {workspace.macText && <button onClick={() => run(() => workspace.macText?.set(!workspace.macText.enabled))}>
        <Icon type="file" />{workspace.macText.enabled ? "Full Reader" : "Mac Text View"}
      </button>}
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
