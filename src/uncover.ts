import type { SelectionRect } from "./inspection";

export const SCROLL_BY = "sidelit:scroll-by";
const GAP = 12;

/**
 * How far to scroll the document down so a passage is not under a panel floating over it: enough to clear the
 * panel's top edge, never so much that the passage's own top leaves the pane. Zero when it is already clear.
 */
export function scrollToClear(passage: SelectionRect, panel: DOMRect | SelectionRect, pane: { top: number }): number {
  const left = "left" in panel ? panel.left : panel.x, top = "top" in panel ? panel.top : panel.y;
  const right = left + panel.width, bottom = top + panel.height;
  const covered = passage.x < right && passage.x + passage.width > left && passage.y + passage.height > top && passage.y < bottom;
  if (!covered) return 0;
  const need = passage.y + passage.height - (top - GAP);
  return Math.max(0, Math.min(need, passage.y - pane.top - GAP));
}

/**
 * Scroll the rich editor or Source, whichever holds the passage, so the panel stops covering it. A passage in a
 * preview frame belongs to another document, and is left alone.
 */
export function uncoverPassage(passage: SelectionRect, panel: DOMRect) {
  const x = passage.x + passage.width / 2, y = passage.y + passage.height / 2;
  const pane = Array.from(document.querySelectorAll<HTMLElement>(".rich-editor, .source-editor")).find(el => {
    const r = el.getBoundingClientRect();
    return el.offsetParent && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  });
  if (!pane) return;
  const dy = scrollToClear(passage, panel, { top: pane.getBoundingClientRect().top });
  if (dy <= 0) return;
  if (pane.classList.contains("rich-editor")) pane.scrollTop += dy;
  else window.dispatchEvent(new CustomEvent(SCROLL_BY, { detail: dy }));
}
