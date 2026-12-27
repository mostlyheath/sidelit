import { useLayoutEffect, useRef } from "react";
import { blocksOf, place } from "./surface";
import "./paragraph-action.css";

export function ParagraphAction({ article, disabled = false }: { article: HTMLElement; disabled?: boolean }) {
  const button = useRef<HTMLButtonElement>(null);
  const focusActions = useRef(false);

  // The native selection causes Questions to mount its action bar on the next render.
  useLayoutEffect(() => {
    if (disabled) {
      button.current!.hidden = true;
      focusActions.current = false;
      return;
    }
    if (!focusActions.current) return;
    focusActions.current = false;
    article.closest(".sc-main")?.querySelector<HTMLButtonElement>(".question-actions button")?.focus({ preventScroll: true });
  });

  useLayoutEffect(() => {
    const control = button.current!;
    const pane = article.parentElement!;
    const main = pane.parentElement!;
    let hovered: HTMLElement | undefined;
    let scrollTop = 0, scrollLeft = 0;

    function paragraph(node: Node | null) {
      const p = (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>("p[data-block]");
      return p && blocksOf(article)[Number(p.dataset.block)] === p ? p : undefined;
    }
    function hide() {
      hovered = undefined;
      control.hidden = true;
    }
    function hover(event: PointerEvent) {
      if (control.disabled || event.pointerType === "touch" || event.buttons || control.contains(event.target as Node)) return;
      const p = paragraph(event.target as Node);
      if (!p) {
        // Crossing the gutter to reach the control must leave it clickable.
        if (event.target !== pane && event.target !== article) hide();
        return;
      }
      if (p === hovered && !control.hidden) return;
      scrollTop = pane.scrollTop;
      scrollLeft = pane.scrollLeft;
      position(p);
    }
    function position(p: HTMLElement) {
      hide();
      if (!document.getSelection()?.isCollapsed) return;
      const box = p.getBoundingClientRect();
      const view = pane.getBoundingClientRect();
      const outer = main.getBoundingClientRect();
      if (box.left - view.left < 44) return;
      control.style.left = box.left - outer.left - 44 + "px";
      control.style.top = Math.max(view.top, Math.min(view.bottom - 44, box.top - 6)) - outer.top + "px";
      hovered = p;
      control.hidden = false;
    }
    function select(p: HTMLElement, keyboard: boolean) {
      if (!p.isConnected || paragraph(p) !== p || !document.getSelection()?.isCollapsed) return;
      // Use the same native selection and verified anchor as a manual drag.
      focusActions.current = keyboard;
      document.getSelection()?.selectAllChildren(p);
      hide();
    }
    function press() {
      if (hovered) select(hovered, false);
    }
    function tap(event: MouseEvent) {
      // On narrow screens leave taps on text, links and selection handles alone.
      if (control.disabled || event.target !== pane || pane.clientWidth >= 560 || event.detail !== 1 || event.button || event.defaultPrevented) return;
      const box = article.getBoundingClientRect();
      if (event.clientX >= box.left && event.clientX <= box.right) return;
      const p = paragraph(document.elementFromPoint(box.left + 2, event.clientY));
      if (p) select(p, false);
    }
    function key(event: KeyboardEvent) {
      if (control.disabled || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === "Escape" && (event.target as Element).closest(".question-actions")) {
        event.preventDefault();
        document.getSelection()?.removeAllRanges();
        pane.focus({ preventScroll: true });
        return;
      }
      if (event.target !== pane || !(event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) return;
      const sel = document.getSelection();
      if (!sel) return;
      if (!sel.isCollapsed) {
        const action = main.querySelector<HTMLButtonElement>(".question-actions button");
        if (!action) return;
        event.preventDefault();
        action.focus({ preventScroll: true });
        return;
      }
      const view = pane.getBoundingClientRect();
      const caret = paragraph(sel.focusNode);
      const rect = caret?.getBoundingClientRect();
      let target = rect && rect.bottom > view.top && rect.top < view.bottom ? caret : undefined;
      // Start at the reader's existing binary-search result, even in a very long document.
      const blocks = blocksOf(article);
      for (let i = place(pane, article).block; !target && i < blocks.length; i++) {
        if (blocks[i].getBoundingClientRect().top >= view.bottom) break;
        target = paragraph(blocks[i]);
      }
      if (!target) return;
      event.preventDefault();
      select(target, true);
    }

    function scrolled() {
      // A queued scroll event can arrive after pointerover at the same offset.
      if (hovered && (pane.scrollTop !== scrollTop || pane.scrollLeft !== scrollLeft)) hide();
    }
    const observer = new ResizeObserver(() => {
      // A font or figure can finish after pointerover without another
      // pointer event. Recheck the original block before moving the button.
      if (hovered && !control.hidden && !control.disabled && hovered.matches(":hover") && paragraph(hovered) === hovered)
        position(hovered);
      else hide();
    });
    observer.observe(pane);
    observer.observe(article);
    main.addEventListener("pointerover", hover);
    main.addEventListener("pointerleave", hide);
    main.addEventListener("keydown", key);
    document.addEventListener("selectionchange", hide);
    pane.addEventListener("scroll", scrolled);
    pane.addEventListener("click", tap);
    control.addEventListener("click", press);
    return () => {
      observer.disconnect();
      main.removeEventListener("pointerover", hover);
      main.removeEventListener("pointerleave", hide);
      main.removeEventListener("keydown", key);
      document.removeEventListener("selectionchange", hide);
      pane.removeEventListener("scroll", scrolled);
      pane.removeEventListener("click", tap);
      control.removeEventListener("click", press);
    };
  }, [article]);

  return <button ref={button} hidden disabled={disabled} tabIndex={-1} className="sc-paragraph-action"
    aria-label="Select paragraph" aria-keyshortcuts="Shift+F10" title="Select paragraph (Shift+F10)"
    onPointerDown={event => event.preventDefault()}>
    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
      <circle cx="10" cy="10" r="8" /><path d="M6.5 10h7M10 6.5v7" />
    </svg>
  </button>;
}
