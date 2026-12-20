// One visible expression can contain hundreds of overlapping KaTeX boxes.
const formula = ".scorro-math[data-tex]";

export function activeRange(page: HTMLElement) {
  const selection = page.ownerDocument.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return;
  const range = selection.getRangeAt(0);
  return page.contains(range.commonAncestorContainer) ? range : undefined;
}

function selected(page: HTMLElement, range: Range, selector = formula) {
  const start = range.commonAncestorContainer;
  const root = start instanceof Element ? start : start.parentElement;
  if (!root) return [];
  const one = root.closest<HTMLElement>(selector);
  if (one && page.contains(one)) return [one];
  return [...root.querySelectorAll<HTMLElement>(selector)].filter(el => range.intersectsNode(el));
}

function copyText(range: Range, equations: HTMLElement[]) {
  const first = equations[0];
  if (first?.contains(range.commonAncestorContainer)) return first.dataset.tex!;
  const fragment = range.cloneContents();
  if (fragment.childNodes.length === 1 && fragment.firstElementChild?.matches(formula)) return first.dataset.tex!;
  // A collapsed sizing row contributes to layout before it is readable.
  for (const hidden of fragment.querySelectorAll(".scorro-reference,tr[inert]")) hidden.remove();
  // cloneContents includes closed disclosures. Only copy diagram source if
  // the reader expanded it or the renderer showed the source as a fallback.
  for (const diagram of fragment.querySelectorAll(".scorro-diagram")) {
    const code = diagram.querySelector("pre");
    if (code && !code.closest("details:not([open])")) diagram.replaceWith(code);
    else diagram.remove();
  }
  for (const cell of fragment.querySelectorAll("td,th")) if (cell.nextElementSibling) cell.after("\t");
  for (const br of fragment.querySelectorAll("br")) br.replaceWith("\n");
  // A layout wrapper also separates its last block from the next group.
  const blocks = "p,li,tr,thead,h1,h2,h3,h4,h5,h6,pre,blockquote,ol,ul,div:has(> [data-block]),.scorro-table,.scorro-display,.scorro-diagram,.scorro-footnote";
  for (const block of fragment.querySelectorAll(blocks)) {
    if (block.nextSibling) block.after("\n");
  }
  for (const el of fragment.querySelectorAll<HTMLElement>(formula)) {
    const delimiter = el.classList.contains("scorro-display") ? "$$" : "$";
    el.replaceWith(delimiter + el.dataset.tex + delimiter);
  }
  return fragment.textContent ?? "";
}

/** Install once per reading surface and call the returned disposer on unmount. */
export function installMathSelection(page: HTMLElement): () => void {
  const doc = page.ownerDocument;
  let painted: HTMLElement[] = [];
  function clear() {
    for (const el of painted) el.classList.remove("scorro-selected");
    painted = [];
  }
  function paint() {
    clear();
    const range = activeRange(page);
    if (!range) return;
    painted = selected(page, range);
    for (const el of painted) el.classList.add("scorro-selected");
  }
  function copy(event: ClipboardEvent) {
    if (event.defaultPrevented || !event.clipboardData) return;
    const range = activeRange(page);
    if (!range) return;
    const equations = selected(page, range);
    // Do not export native image data URLs in the clipboard's HTML flavor.
    if (!equations.length && !selected(page, range, ".scorro-image img").length) return;
    event.clipboardData.setData("text/plain", copyText(range, equations));
    event.preventDefault();
  }
  doc.addEventListener("selectionchange", paint);
  page.addEventListener("copy", copy);
  return () => {
    doc.removeEventListener("selectionchange", paint);
    page.removeEventListener("copy", copy);
    clear();
  };
}
