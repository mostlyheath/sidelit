import { useEffect, type RefObject } from "react";

// A list that is one Tab stop: one item has tabindex 0, the rest -1, and the arrow keys move between them.
// The stop is the item that last had focus, else the selected one, else the first. Items come and go as
// folders load and tabs open, so a MutationObserver keeps the stops right instead of the components knowing.

/** Where an arrow key goes in a flat list: the index to focus, or undefined when the key is not ours. */
export function stepTo(key: string, at: number, count: number, axis: "x" | "y"): number | undefined {
  if (!count) return undefined;
  const [back, forward] = axis === "x" ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key === back) return Math.max(0, at - 1);
  if (key === forward) return Math.min(count - 1, at + 1);
  return undefined;
}

type Step = (key: string, items: HTMLElement[], at: number) => HTMLElement | undefined;

/** The file tree: Up and Down through the visible rows, Right opens a folder or goes into it, Left closes it or goes to its parent. */
export const treeStep: Step = (key, rows, at) => {
  const row = rows[at];
  if (key === "ArrowRight" || key === "ArrowLeft") {
    const expanded = row.getAttribute("aria-expanded");
    if (key === "ArrowRight") {
      if (expanded === "false") { row.click(); return row; }
      if (expanded === "true") return rows[at + 1]?.closest("li")?.parentElement?.closest("li") === row.closest("li") ? rows[at + 1] : row;
      return row;
    }
    if (expanded === "true") { row.click(); return row; }
    const parent = row.closest("li")?.parentElement?.closest("li")?.querySelector<HTMLElement>(":scope > .tree-row");
    return parent ?? row;
  }
  const to = stepTo(key, at, rows.length, "y");
  return to === undefined ? undefined : rows[to];
};

/** The tab strip: Left and Right, Home and End. */
export const tabStep: Step = (key, tabs, at) => {
  const to = stepTo(key, at, tabs.length, "x");
  return to === undefined ? undefined : tabs[to];
};

export function useRoving(
  ref: RefObject<HTMLElement | null>,
  selector: string,
  step: Step,
  // What marks the item that is open, so Tab lands there when nothing has had focus yet.
  selected = '[aria-current="page"], .selected',
  present = true,
) {
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    let remembered: HTMLElement | undefined;
    const items = () => [...root.querySelectorAll<HTMLElement>(selector)];
    const apply = () => {
      const all = items();
      const stop = all.find((item) => item === document.activeElement) ?? (remembered && all.includes(remembered) ? remembered : undefined)
        ?? all.find((item) => item.matches(selected)) ?? all[0];
      for (const item of all) { const want = item === stop ? "0" : "-1"; if (item.getAttribute("tabindex") !== want) item.setAttribute("tabindex", want); }
    };
    const onFocus = (event: FocusEvent) => {
      const target = (event.target as HTMLElement | null)?.closest<HTMLElement>(selector);
      if (target && root.contains(target)) { remembered = target; apply(); }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const target = (event.target as HTMLElement | null)?.closest<HTMLElement>(selector);
      if (!target || !root.contains(target) || event.target !== target) return;
      const all = items();
      const next = step(event.key, all, all.indexOf(target));
      if (!next) return;
      event.preventDefault();
      remembered = next; apply();
      next.focus();
    };
    apply();
    root.addEventListener("focusin", onFocus);
    root.addEventListener("keydown", onKey);
    const observer = typeof MutationObserver === "undefined" ? undefined : new MutationObserver(apply);
    observer?.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-current", "class"] });
    return () => { root.removeEventListener("focusin", onFocus); root.removeEventListener("keydown", onKey); observer?.disconnect(); };
  }, [ref, selector, step, selected, present]);
}
