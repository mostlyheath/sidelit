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

/** Where focus goes when the focused item has left the list: the item that took its place, else the one before. */
export function heirOf<T>(before: T[], after: T[], gone: T): T | undefined {
  if (!after.length) return undefined;
  return after[Math.min(Math.max(before.indexOf(gone), 0), after.length - 1)];
}

type Step = (key: string, items: HTMLElement[], at: number) => HTMLElement | undefined;

/** The file tree: Up and Down through the visible rows, Right opens a folder or goes into it, Left closes it or goes to its parent. */
export const treeStep: Step = (key, rows, at) => {
  const row = rows[at];
  // Resume is optional. Keep the same action when possible, falling back
  // to the document itself rather than landing on Forget by accident.
  if (row.closest(".reading-list")) {
    const item = row.closest("li");
    if (key === "ArrowRight" || key === "ArrowLeft") {
      const next = rows[at + (key === "ArrowRight" ? 1 : -1)];
      return next?.closest("li") === item ? next : row;
    }
    const entries = rows.filter(r => r.matches(".tree-row"));
    const to = stepTo(key, entries.findIndex(r => r.closest("li") === item), entries.length, "y");
    if (to === undefined) return;
    const action = row.matches(".reading-forget") ? ".reading-forget" : ".reading-resume";
    return row.matches(".tree-row") ? entries[to] :
      entries[to].closest("li")?.querySelector<HTMLElement>(action) ?? entries[to];
  }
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
  // An element, for a list inside a part that can fail and be tried again: it comes back as a new element, and
  // the keys must follow it.
  target: RefObject<HTMLElement | null> | HTMLElement | null,
  selector: string,
  step: Step,
  // What marks the item that is open, so Tab lands there when nothing has had focus yet.
  selected = '[aria-current="page"], .selected',
  present = true,
) {
  useEffect(() => {
    const root = target && "current" in target ? target.current : target;
    if (!root) return;
    let remembered: HTMLElement | undefined;
    // Focus is on an item here, and the items as they were, so a vanished one can hand focus to its neighbor.
    let held = false;
    let before: HTMLElement[] = [];
    // A row inside a hidden part of the list (this Mac's tree while another machine is shown) is not an item: it cannot
    // take focus, so neither the stop nor an arrow key may land on it.
    const items = () => [...root.querySelectorAll<HTMLElement>(selector)].filter((item) => !item.closest("[hidden]"));
    const apply = () => {
      const all = items();
      let heir: HTMLElement | undefined;
      if (held && remembered && !all.includes(remembered) && all.length && !all.includes(document.activeElement as HTMLElement)) {
        heir = heirOf(before, all, remembered);
        remembered = heir;
      }
      before = all;
      const stop = all.find((item) => item === document.activeElement) ?? (remembered && all.includes(remembered) ? remembered : undefined)
        ?? all.find((item) => item.matches(selected)) ?? all[0];
      for (const item of all) { const want = item === stop ? "0" : "-1"; if (item.getAttribute("tabindex") !== want) item.setAttribute("tabindex", want); }
      heir?.focus();
    };
    const onFocus = (event: FocusEvent) => {
      const target = (event.target as HTMLElement | null)?.closest<HTMLElement>(selector);
      if (target && root.contains(target)) { remembered = target; held = true; apply(); }
    };
    // A real blur ends it; a node removed under focus is still the one we are waiting to replace.
    // Some engines blur before the node leaves, so look again once the removal is done: a node that is gone
    // hands focus on, one that is still here was left on purpose.
    const onBlur = (event: FocusEvent) => {
      const gone = event.target as HTMLElement | null;
      // Focus may already have moved to another item by then (an arrow key): that item's own focus set `held`, so leave it.
      queueMicrotask(() => {
        if (gone && items().includes(gone)) { if (!items().includes(document.activeElement as HTMLElement)) held = false; }
        else apply();
      });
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
    root.addEventListener("focusout", onBlur);
    root.addEventListener("keydown", onKey);
    const observer = typeof MutationObserver === "undefined" ? undefined : new MutationObserver(apply);
    observer?.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-current", "class", "hidden"] });
    return () => { root.removeEventListener("focusin", onFocus); root.removeEventListener("focusout", onBlur); root.removeEventListener("keydown", onKey); observer?.disconnect(); };
  }, [target, selector, step, selected, present]);
}
