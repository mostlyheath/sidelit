import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';

export interface MenuItem {
  label: string;
  onSelect: () => void;
  // Why the item is off. It stays focusable and says why on hover and to a screen reader.
  why?: string;
  title?: string;
  destructive?: boolean;
  // A second, smaller line under the label, so the explanation is in the menu and nothing outside it changes.
  note?: string;
}

type Place = { left: number; top?: number; bottom?: number };

// The popup both menus draw. Arrows, Home, and End move between its items; Escape closes it and gives focus back.
function Popup({ popup, id, label, items, place, close, context }: {
  popup: RefObject<HTMLDivElement | null>; id?: string; label: string; items: MenuItem[]; place: Place; close: (restore: boolean) => void; context?: boolean;
}) {
  const move = (event: React.KeyboardEvent) => {
    const buttons = [...popup.current!.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    const to = event.key === 'ArrowDown' ? (at + 1) % buttons.length : event.key === 'ArrowUp' ? (at - 1 + buttons.length) % buttons.length : event.key === 'Home' ? 0 : buttons.length - 1;
    event.preventDefault(); buttons[to]?.focus();
  };
  return <div ref={popup} id={id} className={context ? "menu-popup context-menu" : "menu-popup"} role="menu" aria-label={label} style={place}
    onKeyDown={event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); }
      else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) move(event);
    }}>
    {items.map(item => <button key={item.label} role="menuitem" className={item.destructive ? 'destructive' : undefined}
      aria-disabled={item.why ? true : undefined} title={item.why ?? item.title} aria-description={item.why ? undefined : item.title}
      data-note={item.note}
      onClick={() => { if (item.why) return; close(true); item.onSelect(); }}>{item.label}</button>)}
  </div>;
}

const focusItem = (popup: HTMLElement, which: 'first' | 'last') => {
  const buttons = popup.querySelectorAll<HTMLElement>('[role="menuitem"]');
  (which === 'last' ? buttons[buttons.length - 1] : buttons[0])?.focus();
};

// A small menu button. Enter, Space, or an arrow opens it and lands on the first item; arrows, Home, End,
// and Tab move inside; Escape closes it and returns focus. The popup is fixed to the window, so a panel
// that clips its own overflow cannot cut it off.
export default function Menu({ label = 'More', items, className }: { label?: string; items: MenuItem[]; className?: string }) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<Place>({ left: 0 });
  const wrap = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const first = useRef<'first' | 'last'>('first');
  const id = useId();
  const close = (restore: boolean) => { setOpen(false); if (restore) trigger.current?.focus(); };
  useLayoutEffect(() => {
    if (!open || !trigger.current || !popup.current) return;
    const at = trigger.current.getBoundingClientRect(), width = popup.current.offsetWidth, height = popup.current.offsetHeight;
    const left = Math.max(8, Math.min(innerWidth - width - 8, at.right - width));
    // Open upward when there is room, as from the foot of a panel; downward otherwise.
    setPlace(at.top - 8 >= height ? { left, bottom: innerHeight - at.top + 4 } : { left, top: at.bottom + 4 });
    focusItem(popup.current, first.current);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => { if (!wrap.current?.contains(event.target as Node) && !popup.current?.contains(event.target as Node)) setOpen(false); };
    // A resize closes the menu; focus that was on an item returns to the button, so Tab carries on from there.
    const away = () => { if (popup.current?.contains(document.activeElement)) trigger.current?.focus(); setOpen(false); };
    document.addEventListener('pointerdown', outside, true); addEventListener('resize', away);
    return () => { document.removeEventListener('pointerdown', outside, true); removeEventListener('resize', away); };
  }, [open]);
  return <span ref={wrap} className={'menu' + (className ? ' ' + className : '')}
    onBlur={event => { if (open && event.relatedTarget && !wrap.current?.contains(event.relatedTarget as Node) && !popup.current?.contains(event.relatedTarget as Node)) setOpen(false); }}>
    <button ref={trigger} className="menu-trigger" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => { first.current = 'first'; setOpen(value => !value); }}
      onKeyDown={event => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); first.current = event.key === 'ArrowUp' ? 'last' : 'first'; setOpen(true); }
        if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); close(true); }
      }}>{label}</button>
    {open && <Popup popup={popup} id={id} label={label} items={items} place={place} close={close} />}
  </span>;
}

/** Where a context menu opens: the pointer, or for a key, the foot of the row with `above` its top to flip to. */
export interface MenuPoint { x: number; y: number; above?: number }

/** What a right-click or Shift-F10 on `row` opens a context menu at. */
export function menuPoint(event: React.MouseEvent | React.KeyboardEvent, row: HTMLElement): MenuPoint {
  // A context menu from the keyboard comes with no pointer: open it at the row.
  if ('clientX' in event && (event.clientX || event.clientY)) return { x: event.clientX, y: event.clientY };
  const at = row.getBoundingClientRect();
  return { x: at.left + 16, y: at.bottom + 2, above: at.top - 2 };
}

// The same popup, opened at a point instead of from a button: a right-click or Shift-F10 on something. It lands on
// the first item; Escape, choosing an item, or a click outside closes it, and the first two give focus back to
// `from`. The caller renders it only while it is open.
export function ContextMenu({ label, items, at, from, onClose }: {
  label: string; items: MenuItem[]; at: MenuPoint; from?: HTMLElement | null; onClose: () => void;
}) {
  const popup = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<Place>({ left: at.x, top: at.y });
  const close = (restore: boolean) => { onClose(); if (restore && from?.isConnected) from.focus(); };
  const closeRef = useRef(close);
  closeRef.current = close;
  useLayoutEffect(() => {
    if (!popup.current) return;
    const width = popup.current.offsetWidth, height = popup.current.offsetHeight;
    const left = Math.max(8, Math.min(innerWidth - width - 8, at.x));
    // Below the point when there is room; above it (or the row) otherwise, and always inside the window.
    const top = at.y + height + 8 <= innerHeight ? at.y : (at.above ?? at.y) - height;
    setPlace({ left, top: Math.max(8, Math.min(innerHeight - height - 8, top)) });
    focusItem(popup.current, 'first');
  }, [at]);
  useEffect(() => {
    const outside = (event: Event) => { if (!popup.current?.contains(event.target as Node)) closeRef.current(false); };
    const away = () => closeRef.current(!!popup.current?.contains(document.activeElement));
    // Tab, or focus taken some other way, leaves the menu and closes it.
    const left = (event: FocusEvent) => { if (event.relatedTarget && !popup.current?.contains(event.relatedTarget as Node)) closeRef.current(false); };
    const box = popup.current;
    document.addEventListener('pointerdown', outside, true); addEventListener('resize', away); addEventListener('blur', away); box?.addEventListener('focusout', left);
    return () => { document.removeEventListener('pointerdown', outside, true); removeEventListener('resize', away); removeEventListener('blur', away); box?.removeEventListener('focusout', left); };
  }, []);
  return <Popup popup={popup} label={label} items={items} place={place} close={close} context />;
}
