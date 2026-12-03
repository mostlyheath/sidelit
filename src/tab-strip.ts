import { useEffect, type RefObject } from 'react';

// Keeps the active tab in view when it changes (a new file, the keyboard, a closed neighbour) and marks
// which edges of the strip are clipped, so CSS can fade them. No smooth scrolling: it would need a
// reduced-motion check, and the strip has no reason to animate.
export function useTabStrip(strip: RefObject<HTMLElement | null>, active: string | undefined, present: boolean, order = '') {
  // `order` changes when a tab opens or closes, so closing a neighbour of the active tab brings it back into view.
  useEffect(() => {
    strip.current?.querySelector<HTMLElement>('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [strip, active, present, order]);
  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    const mark = () => {
      el.dataset.clipStart = String(el.scrollLeft > 1);
      el.dataset.clipEnd = String(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
    };
    mark();
    el.addEventListener('scroll', mark, { passive: true }); addEventListener('resize', mark);
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(mark);
    observer?.observe(el); for (const child of el.children) observer?.observe(child);
    // A tab that opens later must be watched too: a mark added inside it can widen it.
    const mutations = typeof MutationObserver === 'undefined' ? undefined : new MutationObserver(() => { mark(); for (const child of el.children) observer?.observe(child); });
    mutations?.observe(el, { childList: true });
    return () => { el.removeEventListener('scroll', mark); removeEventListener('resize', mark); observer?.disconnect(); mutations?.disconnect(); };
  }, [strip, present]);
}
