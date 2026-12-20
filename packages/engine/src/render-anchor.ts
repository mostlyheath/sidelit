import type { Nodes } from "mdast";
import { createAnchor, type ScorroAnchor } from "./anchors";
import { childSeparator, type ScorroDocument } from "./document";
import { activeRange } from "./render-selection";

// A clone, stale preview or neighbouring reader must not supply an identity via data attributes.
// A host can keep a detached element or range after closing the reader.
// A surviving element must not keep its whole Markdown revision alive.
const mounted = new WeakMap<ScorroDocument, WeakMap<HTMLElement, number>>();
export function registerBlock(el: HTMLElement, doc: ScorroDocument, block: number) {
  if (doc.partial) return;
  let blocks = mounted.get(doc);
  if (!blocks) mounted.set(doc, blocks = new WeakMap());
  blocks.set(el, block);
}

/** Verify the rendered block against the exact tree that produced it. Never guess by searching
 * the document for the selected text. A selection inside an equation captures that whole equation. */
export function selectionAnchor(page: HTMLElement, doc: ScorroDocument): ScorroAnchor | undefined {
  if (doc.partial) return;
  const range = activeRange(page);
  if (!range) return;
  const { startContainer, startOffset, endContainer, endOffset } = range;
  let root = range.commonAncestorContainer;
  // Large documents group offscreen blocks. Only accept direct wrappers
  // from this page, then apply the same mounted-block identity check.
  const group = (root instanceof Element ? root : root.parentElement)?.closest<HTMLElement>(".sc-batch");
  if (group?.parentElement === page) page = group;
  if (root === page) {
    if (startContainer !== page || endContainer !== page || endOffset !== startOffset + 1) return;
    root = page.childNodes[startOffset];
  }
  while (root.parentNode && root.parentNode !== page) root = root.parentNode;
  if (!(root instanceof HTMLElement)) return;
  const block = mounted.get(doc)?.get(root);
  if (block === undefined) return;

  let offset = 0;
  let start = startContainer === page ? 0 : undefined;
  let end: number | undefined;

  // The renderer emits one direct child per AST child in ordinary prose. Reject unsupported
  // structures instead of attempting to infer offsets from KaTeX glyphs or chrome.
  function visit(node: Nodes, el: Node): boolean {
    if (node.type === "math" || node.type === "inlineMath") {
      if (!(el instanceof HTMLElement) || el.dataset.tex !== node.value) return false;
      if (el.contains(startContainer)) start = offset;
      offset += node.value.length;
      if (el.contains(endContainer)) end = offset;
      return true;
    }
    if (node.type === "break") {
      offset++;
      return el.nodeName === "BR";
    }
    if (node.type === "footnoteReference") {
      // A generated superscript occupies no space in the quoted text, even
      // when a drag starts or ends inside the number.
      if (!(el instanceof HTMLElement) || !el.matches("sup.scorro-reference")) return false;
      if (el.contains(startContainer)) start = offset;
      if (el.contains(endContainer)) end = offset;
      return true;
    }
    if (node.type === "image" || node.type === "imageReference") {
      // Controls and decoded pixels are decorations. Verify the alternative
      // text and allow selections beside the figure, never inside its UI.
      if (!(el instanceof HTMLElement) || !el.matches(".scorro-image") ||
          el.textContent !== (node.alt || "Image") || el.contains(startContainer) || el.contains(endContainer)) return false;
      offset += node.alt?.length ?? 0;
      return true;
    }
    if (node.type === "definition") return !range!.intersectsNode(el);
    if (node.type === "text" || node.type === "inlineCode" || node.type === "code") {
      const value = node.value;
      if (node.type === "code" && el.nodeName !== "PRE") return false;
      if (el.textContent !== value) return false;
      // Code has one or two wrappers. Element boundaries count children, text boundaries count UTF-16.
      let leaf = el;
      while (leaf.nodeType === Node.ELEMENT_NODE) {
        if (leaf.childNodes.length !== 1) return false;
        if (leaf === startContainer) start = offset + (startOffset ? value.length : 0);
        if (leaf === endContainer) end = offset + (endOffset ? value.length : 0);
        leaf = leaf.firstChild!;
      }
      if (leaf.nodeType !== Node.TEXT_NODE) return false;
      if (leaf === startContainer) start = offset + startOffset;
      if (leaf === endContainer) end = offset + endOffset;
      offset += value.length;
      return true;
    }
    if (!("children" in node)) return false;
    const skip = node.type === "footnoteDefinition" ? 1 : 0;
    if (skip && (!(el.firstChild instanceof HTMLElement) || !el.firstChild.matches("sup.scorro-reference"))) return false;
    if (node.children.length + skip !== el.childNodes.length) return false;
    if (skip && el === startContainer && !startOffset) start = offset;
    const gap = childSeparator(node).length;
    for (let i = 0; i <= node.children.length; i++) {
      if (el === endContainer && i + skip === endOffset) end = offset;
      if (i && i < node.children.length) offset += gap;
      if (el === startContainer && i + skip === startOffset) start = offset;
      if (i < node.children.length && !visit(node.children[i], el.childNodes[i + skip])) return false;
    }
    return true;
  }
  if (!visit(doc.root.children[block], root)) return;
  if (endContainer === page) end = offset;
  if (start === undefined || end === undefined) return;
  return createAnchor(doc, { block, start, end });
}
