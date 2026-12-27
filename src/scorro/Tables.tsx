import { useLayoutEffect } from "react";
import "./tables.css";

function retainSelection(grid: HTMLTableElement, move: () => void) {
  const selection = window.getSelection();
  // Reparenting a table collapses even a selection entirely within one cell.
  if (selection && !selection.isCollapsed && grid.contains(selection.anchorNode) && grid.contains(selection.focusNode)) {
    const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
    move();
    selection.setBaseAndExtent(anchorNode!, anchorOffset, focusNode!, focusOffset);
  } else move();
}

function expand(wrap: HTMLElement, grid: HTMLTableElement, button: HTMLButtonElement, done: () => void) {
  const dialog = document.createElement("dialog");
  dialog.className = "sc-table-view";
  dialog.setAttribute("aria-label", "Expanded table");
  const bar = document.createElement("div");
  bar.className = "sc-table-bar";
  bar.dataset.size = button.dataset.size;
  const close = document.createElement("button");
  close.type = "button";
  close.setAttribute("aria-label", "Close table");
  bar.append(close);
  const pan = document.createElement("div");
  pan.className = "sc-table-pan";
  pan.tabIndex = 0;
  pan.autofocus = true;
  pan.setAttribute("role", "region");
  pan.setAttribute("aria-label", "Table contents");
  dialog.append(bar, pan);

  // Keep the original block in flow and the only copy of the grid inside
  // the article. Delegated links and TeX copy still see the original nodes.
  const left = wrap.scrollLeft;
  wrap.style.height = wrap.getBoundingClientRect().height + "px";
  wrap.append(dialog);
  retainSelection(grid, () => {
    pan.append(grid);
    dialog.showModal();
    pan.scrollLeft = left;
  });

  // Keep row labels visible while comparing columns. Avoid pinning an
  // oversized prose column or giving thousands of cells sticky layers.
  const heading = grid.tHead!.rows[0].cells[0];
  function pin() {
    const width = heading.offsetWidth;
    const frozen = grid.rows.length <= 512 && pan.scrollWidth > pan.clientWidth && width < pan.clientWidth * .38;
    pan.toggleAttribute("data-frozen", frozen);
    pan.style.scrollPaddingLeft = frozen ? width + "px" : "";
    pan.style.scrollPaddingTop = heading.offsetHeight + "px";
  }
  const sizing = new ResizeObserver(pin);
  sizing.observe(pan);
  sizing.observe(heading);
  pin();

  function restore() {
    if (!dialog.parentNode) return;
    sizing.disconnect();
    retainSelection(grid, () => {
      dialog.close();
      dialog.replaceWith(grid);
      wrap.style.removeProperty("height");
      wrap.scrollLeft = left;
      button.focus({ preventScroll: true });
    });
    done();
  }

  close.onmousedown = event => event.preventDefault();
  close.onclick = restore;
  dialog.oncancel = event => {
    event.preventDefault();
    event.stopPropagation();
    restore();
  };
  // The reader opens a reference panel from the original link, then returns
  // focus to it. That cell may have been offscreen in the inline table.
  function follow(event: Event) {
    const link = (event.target as Element).closest("a");
    if (!link) return false;
    restore();
    link.scrollIntoView({ block: "nearest", inline: "nearest" });
    return true;
  }
  dialog.onkeydown = event => {
    if (event.isComposing || event.defaultPrevented) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      restore();
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") restore();
    else if (event.key === "Enter") follow(event);
  };
  dialog.onclick = event => {
    if (!follow(event)) event.stopPropagation();
  };
  return restore;
}

export function useTables(article: HTMLElement | null, revision?: object) {
  useLayoutEffect(() => {
    const pane = article?.parentElement;
    if (!article || !pane) return;
    const wraps = article.querySelectorAll<HTMLElement>(".scorro-table");
    if (!wraps.length) return;

    let dismiss: (() => void) | undefined;
    let frame = 0;
    const near = new Map<HTMLElement, HTMLTableElement>();
    const controls = new Map<HTMLElement, HTMLButtonElement>();
    function remove(wrap: HTMLElement) {
      const button = controls.get(wrap);
      if (!button) return;
      if (document.activeElement === button || document.activeElement === wrap) pane?.focus({ preventScroll: true });
      wrap.removeAttribute("tabindex");
      wrap.removeAttribute("role");
      wrap.removeAttribute("aria-label");
      button.remove();
      controls.delete(wrap);
    }

    // Reading a distant grid's dimensions would force content-visibility to
    // lay out the entire batch. Observe intrinsic sizes only near the pane.
    function schedule() {
      if (!frame && !dismiss && near.size) frame = requestAnimationFrame(measure);
    }
    function measure() {
      frame = 0;
      if (dismiss || !near.size) return;
      const height = pane!.clientHeight;
      const sizes = Array.from(near, ([wrap, grid]) => ({
        grid, wrap, wide: grid.offsetWidth > wrap.clientWidth + 1, tall: grid.offsetHeight > height,
      }));
      for (const { grid, wrap, wide, tall } of sizes) {
        if (!wide && !tall) {
          remove(wrap);
          continue;
        }
        if (wide) wrap.tabIndex = 0;
        else wrap.removeAttribute("tabindex");
        if (controls.has(wrap)) continue;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "sc-table-open";
        button.setAttribute("aria-label", "Expand table");
        button.setAttribute("aria-haspopup", "dialog");
        const rows = grid.tBodies[0].rows.length;
        const cols = grid.tHead!.rows[0].cells.length;
        button.dataset.size = rows + (rows === 1 ? " row" : " rows") + " × " + cols + (cols === 1 ? " column" : " columns");
        wrap.setAttribute("role", "group");
        wrap.setAttribute("aria-label", button.dataset.size);
        button.onmousedown = event => event.preventDefault();
        button.onclick = () => {
          dismiss = expand(wrap, grid, button, () => {
            dismiss = undefined;
            schedule();
          });
        };
        controls.set(wrap, button);
        wrap.prepend(button);
      }
    }

    const resize = new ResizeObserver(schedule);
    resize.observe(pane);
    const visibility = new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) {
        const wrap = target as HTMLElement;
        const grid = wrap.querySelector("table");
        if (!grid) continue;
        if (isIntersecting) {
          near.set(wrap, grid);
          resize.observe(wrap);
          resize.observe(grid);
        } else {
          near.delete(wrap);
          resize.unobserve(wrap);
          resize.unobserve(grid);
        }
      }
    }, { root: pane, rootMargin: "160px 0px" });
    wraps.forEach(wrap => visibility.observe(wrap));
    return () => {
      cancelAnimationFrame(frame);
      visibility.disconnect();
      resize.disconnect();
      near.clear();
      dismiss?.();
      controls.forEach((_, wrap) => remove(wrap));
    };
  }, [article, revision]);
}
