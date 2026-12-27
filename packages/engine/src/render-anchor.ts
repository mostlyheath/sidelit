import type { Nodes, Table, TableRow } from "mdast";
import { createAnchor, type ScorroAnchor } from "./anchors";
import { blockAt, blockCount, childSeparator, plainText, type ScorroDocument } from "./document";
import { activeRange } from "./render-selection";

// A clone, stale preview or neighbouring reader must not supply an identity via data attributes.
// A host can keep a detached element or range after closing the reader.
// A surviving element must not keep its whole Markdown revision alive.
const revisions = new WeakMap<ScorroDocument, object>();
type Mount = { revision: object };
const mounts = new WeakMap<HTMLElement, { mount: Mount; targets: Map<string, number> }>();
const mounted = new WeakMap<HTMLElement, { mount: Mount; block: number }>();

export function blockRegistry(doc: ScorroDocument, targets: Map<string, number>, container?: HTMLElement) {
  if (doc.partial) return;
  let revision = revisions.get(doc);
  if (!revision) revisions.set(doc, revision = {});
  const mount = { revision };
  if (container) mounts.set(container, { mount, targets });
  return (el: HTMLElement, block: number) => mounted.set(el, { mount, block });
}

// Transfer only the renderer that produced this paragraph. Sharing a
// completed model between panes does not share a mutable mount.
export function transferBlocks(previous: ScorroDocument, next: ScorroDocument, page: HTMLElement, el: HTMLElement, block: number) {
  const mount = mounts.get(page)?.mount, entry = mounted.get(el);
  if (!mount || mount.revision !== revisions.get(previous) || entry?.mount !== mount || entry.block !== block) return false;
  mount.revision = {};
  revisions.set(next, mount.revision);
  return true;
}

// Identical values can appear at multiple coordinates. Never recover a
// selected cell's identity from its text or a mutable data attribute.
const cells = new WeakMap<HTMLTableCellElement, { wrapper: HTMLElement; row: number; col: number }>();
export function registerCell(element: HTMLTableCellElement, wrapper: HTMLElement, row: number, col: number) {
  cells.set(element, { wrapper, row, col });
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
  const entry = mounted.get(root);
  if (!entry || entry.mount.revision !== revisions.get(doc)) return;
  const { block } = entry;

  let offset = 0;
  let start = startContainer === page ? 0 : undefined;
  let end: number | undefined;

  // The renderer emits one direct child per AST child in ordinary prose. Reject unsupported
  // structures instead of attempting to infer offsets from KaTeX glyphs or chrome.
  function visit(node: Nodes, el: Node, task?: boolean): boolean {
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
    if (node.type === "text" || node.type === "inlineCode" || node.type === "code" || node.type === "html") {
      const value = node.value;
      if (node.type === "html" && (!(el instanceof HTMLElement) || !el.matches("code.scorro-source") ||
          el.firstChild?.nodeType !== Node.TEXT_NODE)) return false;
      if (el.textContent !== value) return false;
      // A streamed sample can contain several direct text leaves. Verify
      // the complete sample before translating any endpoint within it.
      if (node.type === "code") {
        const code = el.firstChild;
        if (el.nodeName !== "PRE" || code?.nodeName !== "CODE" || code.nextSibling) return false;
        if (el === startContainer) start = offset + (startOffset ? value.length : 0);
        if (el === endContainer) end = offset + (endOffset ? value.length : 0);
        for (let i = 0; i <= code.childNodes.length; i++) {
          if (code === startContainer && i === startOffset) start = offset;
          if (code === endContainer && i === endOffset) end = offset;
          if (i === code.childNodes.length) break;
          const child = code.childNodes[i];
          if (!(child instanceof Text)) return false;
          if (child === startContainer) start = offset + startOffset;
          if (child === endContainer) end = offset + endOffset;
          offset += child.length;
        }
        return true;
      }
      // Element boundaries count children, text boundaries count UTF-16.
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
    const check = node.type === "listItem" ? node.checked : undefined;
    const paragraph = check != null && node.children[0]?.type === "paragraph";
    const marker = paragraph ? undefined : check ?? task;
    const footnote = node.type === "footnoteDefinition";
    const skip = footnote || marker != null ? 1 : 0;
    if (footnote && (!(el.firstChild instanceof HTMLElement) || !el.firstChild.matches("sup.scorro-reference"))) return false;
    if (marker != null && (!(el.firstChild instanceof HTMLInputElement) ||
        !el.firstChild.matches("input.scorro-task[type=checkbox]:disabled") || el.firstChild.checked !== marker)) return false;
    if (node.children.length + skip !== el.childNodes.length) return false;
    if (skip && el === startContainer && !startOffset) start = offset;
    const gap = childSeparator(node).length;
    for (let i = 0; i <= node.children.length; i++) {
      if (el === endContainer && i + skip === endOffset) end = offset;
      if (i && i < node.children.length) offset += gap;
      if (el === startContainer && i + skip === startOffset) start = offset;
      if (i < node.children.length && !visit(node.children[i], el.childNodes[i + skip],
        paragraph && !i ? check : undefined)) return false;
    }
    return true;
  }
  const node = blockAt(doc, block);
  if (node.type === "table") {
    // The renderer adds a scroll wrapper, thead and tbody. A range inside
    // one cell has a precise text offset even when other cells repeat it.
    const common = range.commonAncestorContainer;
    const td = (common instanceof Element ? common : common.parentElement)?.closest<HTMLTableCellElement>("th, td");
    const tr = td?.parentElement, grid = tr?.parentElement?.parentElement;
    if (!td || !(tr instanceof HTMLTableRowElement) || !(grid instanceof HTMLTableElement) ||
        grid.parentElement !== root || grid.rows.length !== node.children.length || tr.hasAttribute("inert")) return;
    const row = tr.rowIndex, col = td.cellIndex;
    const line = node.children[row], cell = line?.children[col];
    const identity = cells.get(td);
    if (!cell || identity?.wrapper !== root || identity.row !== row || identity.col !== col ||
        line.children.length !== tr.cells.length) return;
    for (let i = 0; i < row; i++) offset += plainText(node.children[i]).length + childSeparator(node).length;
    for (let i = 0; i < col; i++) offset += plainText(line.children[i]).length + childSeparator(line).length;
    if (!visit(cell, td)) return;
  } else if (!visit(node, root)) return;
  if (endContainer === page) end = offset;
  if (start === undefined || end === undefined) return;
  return createAnchor(doc, { block, start, end });
}

// The original renderer still handles delegated links. Keep its destination
// map in sync, including footnote destinations beyond the edited region.
export function reindexBlocks(previous: ScorroDocument, next: ScorroDocument, page: HTMLElement,
  blocks: HTMLElement[], first: number, remove: number, added: HTMLElement[]) {
  const state = mounts.get(page);
  if (!state || state.mount.revision !== revisions.get(previous)) return false;
  const { mount, targets } = state;
  const shift = added.length - remove;
  if (blocks.length !== blockCount(previous)) return false;
  for (let i = first; i < (shift ? blocks.length : first + remove); i++) {
    const entry = mounted.get(blocks[i]);
    if (entry?.mount !== mount || entry.block !== i) return false;
  }
  // A heading can reserve a footnote slug (including a generated suffix).
  // Let a full renderer recompute both sets if those names change.
  // When prose merely shifts later headings, move their targets with the
  // other links. Their IDs and mounted elements are already correct.
  const changed = previous.headings !== next.headings &&
    (previous.headings.some(h => h.block >= first && h.block < first + remove) ||
      next.headings.some(h => h.block >= first && h.block < first + added.length));
  if (changed && targets.size > previous.headings.length) {
    const reserved = (doc: ScorroDocument) => doc.headings.filter(h => h.id.startsWith("fn-")).map(h => h.id).join(" ");
    if (reserved(previous) !== reserved(next)) return false;
  }
  if (changed) for (const heading of previous.headings) targets.delete(heading.id);
  if (shift) {
    for (const [id, block] of targets) if (block >= first + remove) targets.set(id, block + shift);
  }
  for (let i = first; i < first + remove; i++) mounted.delete(blocks[i]);
  blocks.splice(first, remove, ...added);
  for (let i = first; i < (shift ? blocks.length : first + added.length); i++) {
    const el = blocks[i];
    if (i < first + added.length) mounted.set(el, { mount, block: i });
    else mounted.get(el)!.block = i;
    el.setAttribute("data-block", String(i));
  }
  if (changed) for (const { id, block } of next.headings) {
    targets.set(id, block);
    if (blocks[block].getAttribute("data-anchor") !== id) blocks[block].setAttribute("data-anchor", id);
  }
  mount.revision = {};
  revisions.set(next, mount.revision);
  return true;
}

// Only omit unchanged rows from the staging render when their mounted
// cells still have the exact simple structure produced by the renderer.
function plainRow(tr: HTMLTableRowElement, row: TableRow, align: Table["align"]) {
  if (tr.attributes.length || tr.childNodes.length !== row.children.length || tr.cells.length !== row.children.length) return false;
  for (let j = 0; j < row.children.length; j++) {
    const td = tr.cells[j], content = row.children[j].children;
    const alignment = align?.[j];
    if (td.tagName !== "TD" || td.attributes.length !== (alignment ? 1 : 0) ||
        (alignment && (td.style.length !== 1 || td.style.textAlign !== alignment || td.style.getPropertyPriority("text-align"))) ||
        content.length !== 1 || content[0].type !== "text" ||
        !(td.firstChild instanceof Text) || td.firstChild.nextSibling || td.firstChild.data !== content[0].value) return false;
  }
  return true;
}

// Keep unambiguous, unchanged rows attached so a live range inside one
// survives an insertion elsewhere in the list or table.
export function patchRows(previous: ScorroDocument, next: ScorroDocument, page: HTMLElement,
  block: number, current: HTMLElement, render: (start?: number, tail?: number) => HTMLElement) {
  const old = blockAt(previous, block), updated = blockAt(next, block);
  if (old.type !== "list" && old.type !== "table") return false;
  if (updated.type !== old.type) return false;
  const table = old.type === "table";
  const container = (el: HTMLElement) => table ? el.querySelector(":scope > table > tbody") : el;
  const target = container(current);
  if (!target) return false;
  const before = Array.from(target.children);
  const skip = table ? 1 : 0;
  const afterCount = updated.children.length - skip;
  if (before.length + skip !== old.children.length) return false;
  if (table) {
    const grid = target.parentElement;
    if (!(grid instanceof HTMLTableElement) || grid.rows.length !== old.children.length ||
        grid.tHead?.rows.length !== 1 || grid.tBodies.length !== 1) return false;
    for (let i = 0; i < old.children.length; i++) {
      const row = i ? before[i - 1] : grid.tHead.rows[0];
      if (!(row instanceof HTMLTableRowElement) || row.rowIndex !== i ||
          row.cells.length !== old.children[i].children.length) return false;
      for (let j = 0; j < row.cells.length; j++) {
        const id = cells.get(row.cells[j]);
        if (id?.wrapper !== current || id.row !== i || id.col !== j) return false;
      }
    }
  }
  const same = (i: number, j: number) => {
    const a = old.children[i + skip].position!, b = updated.children[j + skip].position!;
    return previous.input.text.slice(a.start.offset, a.end.offset) === next.input.text.slice(b.start.offset, b.end.offset);
  };
  let start = 0, tail = 0;
  const limit = Math.min(before.length, afterCount);
  while (start < limit && same(start, start)) start++;
  while (tail < limit && same(before.length - tail - 1, afterCount - tail - 1)) tail++;
  // Overlap means a duplicate row could have been inserted on either side.
  if (start + tail > limit) return false;
  const partial = updated.type === "table" && before.length >= 4 && before.every((row, i) => {
    if (i >= start && i < before.length - tail) return true;
    const nextIndex = i < start ? i : i + afterCount - before.length;
    return plainRow(row as HTMLTableRowElement, updated.children[nextIndex + 1], updated.align);
  });
  const source = container(partial ? render(start, tail) : render());
  if (!source) return false;
  const after = Array.from(source.children);
  if (after.length !== (partial ? afterCount - start - tail : afterCount)) return false;
  if (!partial) {
    for (let i = 0; i < start; i++) if (!before[i].isEqualNode(after[i])) return false;
    for (let i = 1; i <= tail; i++) if (!before.at(-i)!.isEqualNode(after.at(-i)!)) return false;
  }
  if (!transferBlocks(previous, next, page, current, block)) return false;
  const inserted = document.createDocumentFragment();
  inserted.append(...(partial ? after : after.slice(start, after.length - tail)));
  target.insertBefore(inserted, before[start] ?? null);
  for (let i = start; i < before.length - tail; i++) {
    const row = before[i];
    if (row instanceof HTMLTableRowElement) for (const cell of Array.from(row.cells)) cells.delete(cell);
    row.remove();
  }
  if (table) {
    for (let i = start; i < target.children.length; i++) {
      const row = target.children[i] as HTMLTableRowElement;
      for (let j = 0; j < row.cells.length; j++) registerCell(row.cells[j], current, i + 1, j);
    }
  }
  return true;
}
