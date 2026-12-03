import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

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

// A small menu button. Enter, Space, or an arrow opens it and lands on the first item; arrows, Home, End,
// and Tab move inside; Escape closes it and returns focus. The popup is fixed to the window, so a panel
// that clips its own overflow cannot cut it off.
export default function Menu({ label = 'More', items, className }: { label?: string; items: MenuItem[]; className?: string }) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<{ left: number; top?: number; bottom?: number }>({ left: 0 });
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
    const buttons = popup.current.querySelectorAll<HTMLElement>('[role="menuitem"]');
    (first.current === 'last' ? buttons[buttons.length - 1] : buttons[0])?.focus();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => { if (!wrap.current?.contains(event.target as Node) && !popup.current?.contains(event.target as Node)) setOpen(false); };
    // A resize closes the menu; focus that was on an item returns to the button, so Tab carries on from there.
    const away = () => { if (popup.current?.contains(document.activeElement)) trigger.current?.focus(); setOpen(false); };
    document.addEventListener('pointerdown', outside, true); addEventListener('resize', away);
    return () => { document.removeEventListener('pointerdown', outside, true); removeEventListener('resize', away); };
  }, [open]);
  const move = (event: React.KeyboardEvent) => {
    const buttons = [...popup.current!.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    const to = event.key === 'ArrowDown' ? (at + 1) % buttons.length : event.key === 'ArrowUp' ? (at - 1 + buttons.length) % buttons.length : event.key === 'Home' ? 0 : buttons.length - 1;
    event.preventDefault(); buttons[to]?.focus();
  };
  return <span ref={wrap} className={'menu' + (className ? ' ' + className : '')}
    onBlur={event => { if (open && event.relatedTarget && !wrap.current?.contains(event.relatedTarget as Node) && !popup.current?.contains(event.relatedTarget as Node)) setOpen(false); }}>
    <button ref={trigger} className="menu-trigger" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => { first.current = 'first'; setOpen(value => !value); }}
      onKeyDown={event => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); first.current = event.key === 'ArrowUp' ? 'last' : 'first'; setOpen(true); }
        if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); close(true); }
      }}>{label}</button>
    {open && <div ref={popup} id={id} className="menu-popup" role="menu" aria-label={label} style={place}
      onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); }
        else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) move(event);
      }}>
      {items.map(item => <button key={item.label} role="menuitem" className={item.destructive ? 'destructive' : undefined}
        aria-disabled={item.why ? true : undefined} title={item.why ?? item.title} aria-description={item.why ? undefined : item.title}
        data-note={item.note}
        onClick={() => { if (item.why) return; close(true); item.onSelect(); }}>{item.label}</button>)}
    </div>}
  </span>;
}
