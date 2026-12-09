// The rich editor's selection, drawn over its text alone. WebKit fills the gaps beside and between selected blocks
// out to the edges of the scrolling pane, so a selection across a heading and a list drew bands the width of the
// window around a column of text. Where the CSS Custom Highlight API is there, the native fill is made clear in the
// editor (`style.css`, `data-selection="drawn"`) and this highlight takes its place: it paints text and nothing else.
// It is paint only: nothing enters the document or its DOM.

const NAME = "sidelit-selection";
const EDITOR = ".milkdown .ProseMirror";
let installed = false;

export function drawSelection() {
  if (installed || typeof CSS === "undefined" || !("highlights" in CSS) || typeof Highlight === "undefined") return;
  if (typeof CSSStyleSheet === "undefined" || !("adoptedStyleSheets" in document)) return;
  installed = true;
  const root = document.documentElement;
  const sheet = new CSSStyleSheet();
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  let colors = "";
  // The theme's own values, read when they can have changed. A rule that did not parse leaves the native selection on.
  const color = () => {
    const style = getComputedStyle(root);
    const background = style.getPropertyValue("--selected").trim(), text = style.getPropertyValue("--text").trim();
    const next = background && text ? `::highlight(${NAME}){background-color:${background};color:${text}}` : "";
    if (next !== colors) {
      colors = next;
      try { sheet.replaceSync(next); } catch { colors = ""; }
    }
    const drawn = !!colors && sheet.cssRules.length === 1;
    if (drawn) root.dataset.selection = "drawn"; else delete root.dataset.selection;
    return drawn;
  };
  const draw = () => {
    const selection = getSelection();
    const range = selection && selection.rangeCount && !selection.isCollapsed ? selection.getRangeAt(0) : null;
    const node = range?.commonAncestorContainer;
    const inside = !!(node instanceof Element ? node : node?.parentElement)?.closest(EDITOR);
    if (range && inside && color()) CSS.highlights.set(NAME, new Highlight(range));
    else CSS.highlights.delete(NAME);
  };
  color();
  document.addEventListener("selectionchange", draw);
  // A theme change moves the colors under a selection that does not change.
  new MutationObserver(() => { color(); }).observe(root, { attributes: true, attributeFilter: ["data-theme", "class", "style"] });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { color(); });
}
