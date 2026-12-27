import type { Nodes } from "mdast";
import { isRowFragment, sameTableHeader } from "./row-fragment";
import { patchRows, reindexBlocks } from "./render-anchor";
import { type BlockEdit, assemble, blockOffset, blockText, isCompact, freezeTree, matchTarget, readingInput, SCORRO_LIMIT, snapshot, type ScorroMatch, type ScorroDocument, type ScorroInput } from "./document";
import { prosePreview } from "./prose";
import { loadDocument, prepareParser } from "./loader";
import { appendCode } from "./render-code";
import { createPatchRenderer, createRenderer, installMathSelection, type ScorroRenderer } from "./render";

/** Optional. Overlap parser and font startup with opening a reading surface. */
export function prepareReader() {
  prepareParser();
  prepareFonts();
}

export function prepareFonts() {
  for (const weight of [400, 500, 600]) {
    void document.fonts?.load(`${weight} 20px "IBM Plex Serif"`).catch(() => {});
  }
}

export interface Place { block: number; fraction: number }
export type Stage = "loading" | "preview" | "drawing" | "ready" | "failed";
export interface ReadingState {
  stage: Stage;
  doc?: ScorroDocument;
  error?: string;
  /** A complete model can serve indexed jumps during drawing. */
  navigable?: boolean;
}

const inset = 24;

// Keep preview blocks as direct children during replacement so ranges can
// transfer exactly. Later blocks may be grouped without changing their IDs.
const grouped = new WeakMap<HTMLElement, HTMLElement[]>();
export function blocksOf(page: HTMLElement) {
  return grouped.get(page) ?? page.children;
}

const layoutRevision = new WeakMap<HTMLElement, (doc: ScorroDocument) => void>();

// Stage the changed blocks off-page. Grouped pages keep an ordered array in
// addition to the actual DOM. Unchanged nodes and native ranges stay mounted.
export function patchPage(page: HTMLElement, view: HTMLElement, previous: ScorroDocument,
  next: ScorroDocument, { first, remove, fragment }: BlockEdit) {
  const blocks = grouped.get(page) ?? Array.from(page.children) as HTMLElement[];
  const anchor = blocks[first];
  const parent = anchor?.parentElement;
  if (!parent || (parent !== page && (parent.parentElement !== page || !parent.classList.contains("sc-batch")))) return false;
  const removed = blocks.slice(first, first + remove);
  if (removed.some(el => !page.contains(el))) return false;
  // No later block can move on a final code append. Avoid a layout read.
  if (remove === 1 && first === blocks.length - 1 && anchor.tagName === "PRE" &&
      fragment.root.children.length === 1 && appendCode(page, previous, next, first, anchor)) {
    layoutRevision.get(page)?.(next);
    return true;
  }
  function renderRows(start?: number, tail = 0) {
    const node = fragment.root.children[0];
    if (start === undefined || node.type !== "table") return createPatchRenderer(fragment, page).renderBlock(0);
    const children = [node.children[0], ...node.children.slice(1 + start, node.children.length - tail)];
    const root = { ...fragment.root, children: [{ ...node, children }] };
    return createPatchRenderer({ ...fragment, root }, page).renderBlock(0);
  }
  const spot = view.scrollTop > 0 ? place(view, page) : undefined;
  if (remove === 1 && (isRowFragment(fragment) || sameTableHeader(previous, first, fragment)) &&
      patchRows(previous, next, page, first, anchor, renderRows)) {
    layoutRevision.get(page)?.(next);
    if (spot && spot.block > first) reveal(view, page, spot);
    return true;
  }
  const renderer = createPatchRenderer(fragment, page);
  const added = fragment.root.children.map((_, i) => renderer.renderBlock(i));
  const shift = added.length - remove;
  if (!reindexBlocks(previous, next, page, blocks, first, remove, added)) return false;
  anchor.before(...added);
  for (const old of removed) {
    const group = old.parentElement!;
    old.remove();
    arrivals.get(page)?.delete(old);
    if (group !== page && !group.childElementCount) {
      arrivals.get(page)?.delete(group);
      group.remove();
    }
  }
  layoutRevision.get(page)?.(next);
  if (spot && spot.block >= first + remove) reveal(view, page, { ...spot, block: spot.block + shift });
  return true;
}

// Avoid repeatedly retaining a full report's line boxes when skimming files
// in one pane. Only the expiry survives a replacement, never the revision.
const lookupWindow = 3000;
const deferUntil = new WeakMap<object, number>();
const remeasure = new WeakMap<HTMLElement, () => void>();

// One inherited selection style avoids a per-element highlight allocation.
// Keep explicit descendant colors when a host overrides ::selection or the
// browser does not inherit it. Check a real passage before the next append.
function checkSelectionStyle(page: HTMLElement) {
  const sample = page.querySelector("p, h1, h2, li");
  if (!sample) {
    page.classList.remove("sc-inherit-selection");
    return;
  }
  const expected = getComputedStyle(page, "::selection");
  const actual = getComputedStyle(sample, "::selection");
  if (!expected.backgroundColor || expected.backgroundColor !== actual.backgroundColor || expected.color !== actual.color)
    page.classList.remove("sc-inherit-selection");
}

function desktopPane(view: HTMLElement) {
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return !document.hidden &&
    (memory === undefined || memory > 4) && matchMedia("(min-width: 760px) and (pointer: fine)").matches &&
    view.clientWidth >= 560;
}

function desktopLayout(view: HTMLElement) {
  return typeof requestIdleCallback === "function" && desktopPane(view);
}

// Large reports opened in quick succession can otherwise leave several
// complete layout trees awaiting collection. A jump alone is a common lookup.
function afterReadingStarts(page: HTMLElement, view: HTMLElement, signal: AbortSignal, startWork: () => void) {
  const timer = window.setTimeout(start, lookupWindow);
  let previous = 0;
  function scroll() {
    const top = view.scrollTop;
    const distance = Math.abs(top - previous);
    previous = top;
    if (distance > 0 && distance <= view.clientHeight) start();
  }
  function selection() {
    const range = document.getSelection();
    if (range && !range.isCollapsed && page.contains(range.anchorNode)) start();
  }
  function cancel() {
    clearTimeout(timer);
    document.removeEventListener("selectionchange", selection);
    view.removeEventListener("scroll", scroll);
    signal.removeEventListener("abort", cancel);
  }
  function start() {
    cancel();
    startWork();
  }
  document.addEventListener("selectionchange", selection);
  view.addEventListener("scroll", scroll);
  signal.addEventListener("abort", cancel, { once: true });
}

const eagerReadLimit = 32768;
const eagerBlockLimit = 8192;

// On an eagerly laid out page, prepare Blink's text offsets after layout
// without retaining the returned text. Idle time catches up on missed groups.
// Deferred pages instead measure a child to lay out just its skipped subtree.
function idleLayout(page: HTMLElement, doc: ScorroDocument, signal: AbortSignal, eagerGroups: boolean) {
  // Prepare nested search text only in the spare time left after browser
  // Find. Stop on structural edits so we never walk a translated revision.
  let search = 0;
  let searchEnd = eagerGroups && doc.input.text.length <= 256 * 1024 &&
    doc.root.children.some(node => node.type === "list" || node.type === "table") ? doc.root.children.length : 0;
  layoutRevision.set(page, next => { doc = next; searchEnd = 0; });
  // Record groups as they are built. A live class collection rescans the
  // article after each append.
  const groups: HTMLElement[] = [];
  let next = 0, idle = 0, timer = 0;
  let reflow = false;
  const pending = () => next < groups.length || search < searchEnd;
  function schedule() {
    if (!idle && !timer && !signal.aborted && !document.hidden && pending())
      idle = requestIdleCallback(measure);
  }
  function read(limit: number, until: number, deadline?: IdleDeadline) {
    // A type change leaves larger groups on demand. Start at most one
    // of those per callback, and only on a longer idle deadline.
    const prime = eagerGroups && !reflow;
    while (next < limit && (!deadline || deadline.timeRemaining() >= (reflow ? 10 : 3)) && performance.now() < until) {
      const group = groups[next++];
      if (group.classList.contains("sc-arrival")) continue;
      const first = group.firstElementChild;
      if (!first) continue;
      const from = Number(first.getAttribute("data-block"));
      const to = from + group.childElementCount - 1;
      const start = blockOffset(doc, from, "start"), end = blockOffset(doc, to, "end");
      if (start === undefined || end === undefined || end - start > (eagerGroups ? eagerReadLimit : 8192)) continue;
      if (prime) void group.innerText;
      else first.getBoundingClientRect();
    }
    while (search < searchEnd && (!deadline || deadline.timeRemaining() >= 3) && performance.now() < until) {
      const node = doc.root.children[search];
      if (node.type === "list" || node.type === "table") blockText(doc, search);
      search++;
    }
  }
  function measure(deadline: IdleDeadline) {
    idle = 0;
    if (signal.aborted || document.hidden || !page.parentElement || page.parentElement.clientWidth < 560) return;
    read(Math.min(next + (reflow ? 1 : eagerGroups ? 16 : 6), groups.length),
      performance.now() + (eagerGroups && !reflow ? 5 : 12), deadline);
    schedule();
  }
  // Busy frames can leave no idle time. ResizeObserver sees newly laid
  // out groups before the next append can invalidate their line boxes.
  const observer = eagerGroups ? new ResizeObserver(() => {
    if (!signal.aborted && !reflow && pending() && !document.hidden &&
        page.parentElement && page.parentElement.clientWidth >= 560)
      read(Math.min(next + 8, groups.length), performance.now() + 2);
  }) : undefined;
  observer?.observe(page);
  function cancel() {
    observer?.disconnect();
    if (idle) cancelIdleCallback(idle);
    clearTimeout(timer);
    idle = timer = 0;
  }
  if (eagerGroups) remeasure.set(page, () => {
    cancel();
    reflow = true;
    searchEnd = 0;
    next = 0;
    // Let the reader finish adjusting the type before measuring new lines.
    timer = window.setTimeout(() => { timer = 0; schedule(); }, 750);
  });
  signal.addEventListener("abort", () => {
    cancel();
    remeasure.delete(page);
    layoutRevision.delete(page);
  }, { once: true });
  return { groups, schedule, finish: () => observer?.disconnect() };
}

// An early jump reserves the remaining groups in source order. Fill the
// destination and its neighbours immediately. Background drawing then fills
// empty groups once, without moving any mounted nodes or their live ranges.
const destinations = new WeakMap<HTMLElement, (block: number) => void>();

function equationCount(node: Nodes): number {
  if (node.type === "math" || node.type === "inlineMath") return 1;
  if (isCompact(node)) return 0;
  let count = 0;
  if ("children" in node) for (const child of node.children) count += equationCount(child);
  return count;
}

function reserveTail(page: HTMLElement, view: HTMLElement, doc: ScorroDocument, renderer: ScorroRenderer,
  ordered: HTMLElement[], start: number, groups: HTMLElement[]) {
  const fragment = document.createDocumentFragment();
  const slots: { group: HTMLElement; from: number; end: number; equations: number }[] = [];
  const count = doc.root.children.length;
  const slotFor = new Uint16Array(count - start);
  const math = doc.input.text.includes("$");
  for (let from = start; from < count;) {
    // A jump draws up to three groups. Split between blocks to respect
    // the usual fifteen-equation budget even on math-heavy pages.
    const offset = doc.root.children[from].position!.start.offset!;
    let equations = math ? equationCount(doc.root.children[from]) : 0;
    let end = from + 1;
    while (end < count && end - from < 24) {
      const node = doc.root.children[end];
      if (node.position!.end.offset! - offset > 8192 || (end - from >= 22 && node.type === "paragraph")) break;
      const extra = math ? equationCount(node) : 0;
      if (equations + extra > 5) break;
      equations += extra;
      end++;
    }
    const group = document.createElement("div");
    group.className = "sc-batch";
    group.dataset.pending = String(from);
    group.style.setProperty("--sc-blocks", String(end - from));
    slotFor.fill(slots.length, from - start, end - start);
    slots.push({ group, from, end, equations });
    fragment.append(group);
    from = end;
  }
  page.classList.add("sc-seeking");
  page.append(fragment);

  function fill(i: number) {
    const slot = slots[i];
    if (!slot || slot.group.dataset.pending === undefined) return;
    const { group, from, end } = slot;
    const children = document.createDocumentFragment();
    for (let block = from; block < end; block++) {
      children.append(renderer.renderBlock(block));
    }
    let block = from;
    for (const el of children.children) ordered[block++] = el as HTMLElement;
    group.append(children);
    delete group.dataset.pending;
    groups.push(group);
  }
  function seek(block: number) {
    const index = slotFor[block - start];
    if (index === undefined) return;
    fill(index - 1);
    fill(index);
    fill(index + 1);
  }
  // Scroll events run before paint. Cover both edges on a scrollbar drag
  // and before continuous reading crosses into an unfinished group.
  let retry = 0;
  function coverViewport() {
    cancelAnimationFrame(retry);
    const rect = view.getBoundingClientRect();
    for (let pass = 0; pass < 2; pass++) {
      const first = atLine(page.children, rect.top);
      const last = atLine(page.children, rect.bottom);
      if (first.dataset.pending === undefined && last.dataset.pending === undefined) return;
      if (first.dataset.pending !== undefined) seek(Number(first.dataset.pending));
      if (last.dataset.pending !== undefined) seek(Number(last.dataset.pending));
    }
    // A run of very short blocks can shrink out of view on a drag.
    retry = requestAnimationFrame(coverViewport);
  }
  // Native copy and math serialization must see the whole selected range,
  // even for Select All while intervening passages are still drawing.
  function completeSelection(event: ClipboardEvent) {
    const selection = page.ownerDocument.getSelection();
    if (event.defaultPrevented || !selection || selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    if (!range.intersectsNode(page)) return;
    try {
      for (const [i, { group }] of slots.entries()) {
        if (group.dataset.pending !== undefined && range.intersectsNode(group)) fill(i);
      }
    } catch {
      event.preventDefault();
    }
  }
  page.ownerDocument.addEventListener("copy", completeSelection, true);
  view.addEventListener("scroll", coverViewport, { passive: true });
  let next = 0;
  return {
    seek,
    stop() {
      cancelAnimationFrame(retry);
      view.removeEventListener("scroll", coverViewport);
      page.ownerDocument.removeEventListener("copy", completeSelection, true);
    },
    advance(deferred: boolean) {
      const until = performance.now() + 7;
      const limit = Math.min(next + (deferred ? 48 : 7), slots.length);
      let equations = 0;
      const start = doc.root.children[slots[next].from].position!.start.offset!;
      while (next < limit) {
        const slot = slots[next];
        if (!deferred && equations && equations + slot.equations > 15) break;
        fill(next++);
        equations += slot.equations;
        if (performance.now() >= until || !deferred && (equations >= 15 ||
            doc.root.children[slot.end - 1].position!.end.offset! - start >= 48 * 1024)) break;
      }
      return next < slots.length;
    },
  };
}

function atLine(blocks: HTMLCollection, line: number) {
  let start = 0, end = blocks.length;
  while (start < end) {
    const mid = (start + end) >>> 1;
    if (blocks[mid].getBoundingClientRect().bottom <= line) start = mid + 1;
    else end = mid;
  }
  return blocks[Math.min(start, blocks.length - 1)] as HTMLElement;
}

// WebKit lays out even skipped groups for native Find. Use ordinary wrapping
// for their estimates, then keep the final line breaks once approached.
function watchWrapping(page: HTMLElement, view: HTMLElement, signal: AbortSignal) {
  const observer = new IntersectionObserver(entries => {
    if (signal.aborted) return;
    for (const entry of entries) if (entry.isIntersecting) typeset(entry.target);
  }, { root: view, rootMargin: "100% 0px" });
  function typeset(group: Element) {
    observer.unobserve(group);
    group.classList.remove("sc-unread");
  }
  let coveredTop = 0, margin = 0;
  function promote() {
    if (!page.childElementCount || signal.aborted) return;
    // Intersections cover small scrolls. Recheck after half a viewport of
    // cumulative movement, leaving the other half for layout adjustments.
    const top = view.scrollTop;
    if (Math.abs(top - coveredTop) < margin) return;
    const box = view.getBoundingClientRect();
    coveredTop = top;
    margin = box.height / 2;
    let row: Element | null = atLine(page.children, box.top - box.height);
    const nearby: Element[] = [];
    while (row && row.getBoundingClientRect().top < box.bottom + box.height) {
      if (row.classList.contains("sc-unread")) nearby.push(row);
      row = row.nextElementSibling;
    }
    for (const group of nearby) typeset(group);
  }
  // A scrollbar jump can arrive before the next intersection notification.
  view.addEventListener("scroll", promote, { signal, passive: true });
  // A :focus-within selector on ancestors of prose makes WebKit reconsider
  // the entire article when focus moves to the Find field.
  page.addEventListener("focusin", event => {
    const group = event.target instanceof Element && event.target.closest(".sc-unread");
    if (group) typeset(group);
  }, { signal });
  signal.addEventListener("abort", () => observer.disconnect(), { once: true });
  return observer;
}

/** Relative to the first block at eye level. A block can span several screens. */
export function place(view: HTMLElement, page: HTMLElement): Place {
  if (view.scrollTop < 1 || !page.childElementCount) return { block: 0, fraction: 0 };
  const line = view.getBoundingClientRect().top + inset;
  // Never force layout inside distant groups during a scroll.
  let row = atLine(page.children, line);
  // Scrollbar drags can also enter a group that has not been drawn.
  for (let pass = 0; pass < 3 && row.dataset.pending !== undefined; pass++) {
    destinations.get(page)?.(Number(row.dataset.pending));
    row = atLine(page.children, line);
  }
  if (row.dataset.pending !== undefined) return { block: Number(row.dataset.pending), fraction: 0 };
  const node = row.classList.contains("sc-batch") ? atLine(row.children, line) : row;
  const rect = node.getBoundingClientRect();
  return { block: Number(node.dataset.block), fraction: (line - rect.top) / Math.max(1, rect.height) };
}

// Track only the handful of prepared rows. Searching the entire article for
// them on every keystroke also churns styles on a repeated destination.
const arrivals = new WeakMap<HTMLElement, Set<Element>>();

// A jump can skip thousands of paragraphs. Give the browser real boxes around
// the destination before measuring it, so materializing earlier lines can't
// move the target after Find, Contents or Back has returned to the user.
export function prepareDestination(page: HTMLElement, block: number) {
  destinations.get(page)?.(block);
  if (!page.classList.contains("sc-long")) return;
  markArrival(page, block, true);
}

function markArrival(page: HTMLElement, block: number, replace = false) {
  const blocks = blocksOf(page);
  const previous = arrivals.get(page);
  // Finishing the draw also prepares End, without undoing an earlier jump.
  const next = new Set(replace ? undefined : previous);
  for (let i = Math.max(0, block - 24); i <= block && i < blocks.length; i++) {
    const node = blocks[i];
    if (node) next.add(node.closest(".sc-batch") ?? node);
  }
  if (previous) for (const old of previous) if (!next.has(old)) old.classList.remove("sc-arrival");
  for (const row of next) {
    if (previous?.has(row)) continue;
    if (!row.classList.replace("sc-unread", "sc-arrival")) row.classList.add("sc-arrival");
  }
  arrivals.set(page, next);
}

// A size or font change invalidates every line. Return to demand-driven
// layout before the next style flush, keeping the current passage measured.
export function prepareReflow(page: HTMLElement, block: number) {
  remeasure.get(page)?.();
  if (!page.classList.replace("sc-eager", "sc-long")) return;
  for (const group of page.children) {
    if (group instanceof HTMLElement && group.classList.contains("sc-batch") && group.childElementCount)
      group.style.setProperty("--sc-blocks", String(group.childElementCount));
  }
  prepareDestination(page, block);
}

export function reveal(view: HTMLElement, page: HTMLElement, target: Place) {
  const node = blocksOf(page)[target.block];
  if (!node) return;
  const rect = node.getBoundingClientRect();
  view.scrollTop += rect.top - view.getBoundingClientRect().top - inset + rect.height * target.fraction;
  if (!target.block && !target.fraction) view.scrollTop = 0;
}

export function matchRange(doc: ScorroDocument, match: ScorroMatch, element: Element): Range | undefined {
  const target = matchTarget(doc, match);
  if (!target) return;
  const { start, end, text } = target;
  if (target.cell) {
    const { row, col } = target.cell;
    const cell = element.querySelector("table")?.rows[row]?.cells[col];
    if (!cell) return;
    element = cell;
  }
  // Generated math and footnote markers may change the visible offsets.
  if (element.textContent !== text) return;
  const nodes = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const range = new Range();
  let offset = 0;
  while (nodes.nextNode()) {
    const node = nodes.currentNode as Text;
    const next = offset + node.length;
    if (offset <= start && start < next) range.setStart(node, start - offset);
    if (end <= next) {
      range.setEnd(node, end - offset);
      return range;
    }
    offset = next;
  }
}

export function scrollToMatch(view: HTMLElement, element: Element, range?: Range) {
  const box = (range ?? element).getBoundingClientRect();
  view.scrollTop += box.top - view.getBoundingClientRect().top - Math.min(140, view.clientHeight / 3);
  if (range && element.classList.contains("scorro-table")) {
    const pane = element.getBoundingClientRect();
    if (box.left < pane.left || box.right > pane.right) element.scrollLeft += box.left - pane.left - 20;
  }
}

/** Track the passage through late font, container and content resizes. */
export function observePosition(el: HTMLElement, article: HTMLElement, onChange?: (spot: Place, progress: number) => void) {
  let previous: { place: Place; element: Element; top: number; height: number; width: number; count: number } | undefined;
  let frame = 0;
  function update() {
    frame = 0;
    const width = el.clientWidth;
    const height = el.scrollHeight;
    const count = article.childElementCount;
    // ResizeObserver fires after layout. Reuse the previous frame's passage only if
    // the reader hasn't scrolled or followed a link in the meantime.
    if (previous && count === previous.count && blocksOf(article)[previous.place.block] === previous.element &&
      (width !== previous.width || height !== previous.height) &&
      el.scrollTop === Math.min(previous.top, height - el.clientHeight)) {
      reveal(el, article, previous.place);
    }
    const spot = place(el, article);
    previous = { place: spot, element: blocksOf(article)[spot.block], top: el.scrollTop, height, width, count };
    const fraction = el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight);
    onChange?.(spot, Math.min(1, Math.max(0, fraction)));
  }
  function schedule() { if (!frame) frame = requestAnimationFrame(update); }
  const observer = new ResizeObserver(schedule);
  observer.observe(article);
  observer.observe(el);
  el.addEventListener("scroll", schedule);
  schedule();
  return () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
    el.removeEventListener("scroll", schedule);
  };
}

// Native ranges collapse when a preview is replaced. Transfer both endpoints only
// if the final parse produced the same DOM at both blocks and the same quotation.
function previewSelection(page: HTMLElement, next: DocumentFragment) {
  const selection = page.ownerDocument.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return;
  function counterpart(node: Node | null): Node | undefined {
    if (!node || !page.contains(node)) return;
    if (node === page) return next;
    const parent = node.parentNode;
    if (!parent) return;
    const replacement = counterpart(parent)?.childNodes[Array.prototype.indexOf.call(parent.childNodes, node)];
    if (parent === page && !node.isEqualNode(replacement ?? null)) return;
    return replacement;
  }
  const { anchorNode, focusNode, anchorOffset, focusOffset } = selection;
  const anchor = counterpart(anchorNode);
  const focus = counterpart(focusNode);
  if (!anchor || !focus || anchor === next || focus === next) return;
  const old = selection.getRangeAt(0);
  const range = new Range();
  const forward = old.startContainer === anchorNode && old.startOffset === anchorOffset;
  range.setStart(forward ? anchor : focus, old.startOffset);
  range.setEnd(forward ? focus : anchor, old.endOffset);
  if (range.toString() !== old.toString()) return;
  return () => selection.setBaseAndExtent(anchor, anchorOffset, focus, focusOffset);
}

export function mountPage(page: HTMLElement, view: HTMLElement, source: ScorroInput | ScorroDocument,
  status: (state: ReadingState) => void, follow?: (href: string, label: string, block: number | undefined, origin: HTMLElement) => void,
  // A host that replaces its scroll element can keep a stable identity across opens.
  layoutOwner: object = view) {
  const { input, prepared } = readingInput(source);
  const session = new AbortController();
  const switching = (deferUntil.get(layoutOwner) ?? 0) > performance.now();
  let quickLookup = false;
  const removeSelection = installMathSelection(page);
  let drawing: AbortController | undefined;
  let frame = 0, timer = 0;
  const cancelPaint = () => {
    drawing?.abort();
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
  const fail = () => {
    if (session.signal.aborted) return;
    cancelPaint();
    page.replaceChildren();
    grouped.delete(page);
    arrivals.delete(page);
    status({ stage: "failed", error: "Scorro couldn’t display the complete document. The source is unchanged." });
  };
  function show(doc: ScorroDocument) {
    if (session.signal.aborted) return;
    const firstScreen = page.childElementCount;
    cancelPaint();
    drawing = new AbortController();
    const { signal } = drawing;
    // Scrolling up into unread paragraphs replaces estimates above the viewport.
    // Only defer when the browser can compensate during a continuous scroll.
    const batches = !doc.partial && doc.root.children.length >= 512 && CSS.supports("overflow-anchor", "auto") &&
      CSS.supports("content-visibility", "auto") && CSS.supports("contain-intrinsic-block-size", "auto 1lh");
    const desktop = batches && desktopLayout(view);
    quickLookup = desktop && input.text.length > 512 * 1024;
    // Native Find lays out every skipped subtree synchronously. For bounded
    // desktop reports, let the browser lay out real lines as we append them.
    // Keep very numerous blocks and unbounded individual layouts on demand.
    const bounded = desktop &&
      doc.root.children.length <= 24576 && doc.root.children.every(({ position }) => {
        const start = position?.start.offset, end = position?.end.offset;
        return start !== undefined && end !== undefined && end - start <= eagerBlockLimit;
      });
    // Reserving groups for a single indexed jump costs less than laying
    // out every line. Keep the lower limit for eager browser Find.
    const eagerGroups = bounded && doc.root.children.length <= 16384 && !switching;
    // Reserve synchronous jumps for modest tables. Larger ones can be
    // costly on their own or still waiting for a row continuation.
    const navigable = bounded && !doc.root.children.some(block => block.type === "table" &&
      block.children.reduce((cells, row) => cells + row.children.length, 0) > 128);
    const deferred = batches && !eagerGroups;
    const wrapping = deferred && typeof requestIdleCallback !== "function" &&
      typeof IntersectionObserver === "function" && desktopPane(view) && CSS.supports("text-wrap", "pretty")
      ? watchWrapping(page, view, signal) : undefined;
    const idle = desktop ? idleLayout(page, doc, signal, eagerGroups) : undefined;
    const eagerMath = !deferred && doc.input.text.includes("$");
    const renderer = createRenderer(doc, {
      container: page,
      signal,
      // Prefix parsing can misidentify a link whose definition occurs later.
      onLink: doc.partial || !follow ? undefined : (href, el) => {
        if (!signal.aborted) follow(href, el.textContent || href, href.startsWith("#") ? renderer.targetBlock(href) : undefined, el);
      },
    });
    let index = 0;
    const ordered: HTMLElement[] = [];
    let tail: ReturnType<typeof reserveTail> | undefined;
    let checkSelection = false;
    if (navigable && idle) {
      destinations.set(page, block => {
        if (!doc.root.children[block]) return;
        if (!tail && block >= index) tail = reserveTail(page, view, doc, renderer, ordered, index, idle.groups);
        tail?.seek(block);
      });
      signal.addEventListener("abort", stopNavigation, { once: true });
    }
    function stopNavigation() {
      destinations.delete(page);
      signal.removeEventListener("abort", stopNavigation);
      tail?.stop();
    }
    const groupLimit = eagerGroups ? 96 : 24;
    const direct = Math.max(firstScreen, 24);
    let staging: DocumentFragment | undefined;
    let appendRows: (() => boolean) | undefined;
    const deferRows = (append: () => boolean) => { appendRows = append; };
    const deadline = performance.now() + 32;
    const compact = prepared && eagerGroups && doc.input.text.length <= 128 * 1024 && doc.headings.length <= 128 &&
      doc.root.children.every(node => node.type === "heading" || isCompact(node));
    // Compact paragraphs have already passed the bounded prose parser.
    // Spend fewer frames on short lines, keeping the time and text limits.
    let budget = compact ? 640 : 320, previous = 0;
    function paint() {
      if (signal.aborted) return;
      try {
        if (checkSelection) {
          checkSelection = false;
          checkSelectionStyle(page);
        }
        if (tail) {
          finish(false, tail.advance(deferred));
          return;
        }
        if (appendRows) {
          if (appendRows()) {
            frame = requestAnimationFrame(paint);
            return;
          }
          appendRows = undefined;
        }
        const first = index === 0 || !!staging;
        const fragment = staging ?? document.createDocumentFragment();
        const now = performance.now();
        const until = now + 7;
        if (eagerGroups && !first) {
          // Construction time excludes layout. Use the elapsed frame time
          // to back off quickly if larger batches cost more than two frames.
          if (previous) {
            const elapsed = now - previous;
            if (compact && elapsed > 34) budget = Math.max(160, budget >> 1);
            else if (elapsed > 50) budget = Math.max(160, budget - 64);
            else if (elapsed < 34) budget = Math.min(compact ? 704 : 352, budget + (compact ? 64 : 32));
          }
          previous = now;
        }
        // The top-level cap bounds intersection checks on deferred pages.
        // Eager lists and tables have no such checks. Use the same adaptive
        // layout budget as eagerly grouped paragraphs.
        const cap = first ? 160 : budget;
        const units = 48 * 1024 * Math.min(2, cap / 160);
        // Reused models have no preview. On a large page the next animation
        // callback can trigger selection style checks before the first layout.
        // Limit that initial work without shrinking subsequent batches.
        const limit = first && eagerGroups && (prepared || quickLookup) ? direct : staging ? 1280 : index + (eagerGroups ? cap : 1280);
        const start = eagerGroups ? doc.root.children[index]?.position?.start.offset : undefined;
        // Replace a partial preview in one paint. Keep its reading position as later blocks arrive.
        let group: HTMLElement | undefined;
        let topLevel = fragment.childElementCount, size = 0, equations = 0;
        let splitAt = Infinity;
        while (index < doc.root.children.length) {
          // A table in the preview must be replaced in full for selection transfer.
          const block = renderer.renderBlock(index, index < firstScreen ? undefined : deferRows);
          index++;
          if (batches) ordered.push(block);
          // Each auto-visible subtree costs the browser an intersection check
          // on every paint. Start groups at paragraphs (no top margin) and
          // keep a hard limit on how much any one jump needs to lay out.
          if (batches && (!first || index > direct) && block.tagName === "P" &&
              (!group || size >= (eagerGroups ? 88 : 22) ||
                (eagerGroups && doc.root.children[index - 1].position!.start.offset! >= splitAt))) {
            // Long paragraphs can fill the rendered-text budget well before
            // the block cap. Leave room for one more indivisible block.
            if (eagerGroups) splitAt = doc.root.children[index - 1].position!.start.offset! + eagerReadLimit - eagerBlockLimit;
            group = document.createElement("div");
            group.className = wrapping ? "sc-batch sc-unread" : "sc-batch";
            wrapping?.observe(group);
            fragment.append(group);
            idle?.groups.push(group);
            topLevel++;
            size = 0;
          }
          (group ?? fragment).append(block);
          if (!group) topLevel++;
          else if (++size === groupLimit) group = undefined;
          // Count real glyph layouts without creating a live collection on
          // ordinary prose. An unfinished table already ends this slice.
          if (eagerMath && !appendRows && block.childElementCount && equationCount(doc.root.children[index - 1]))
            equations += block.classList.contains("scorro-math") ? 1 : block.getElementsByClassName("scorro-math").length;
          if (appendRows || index >= firstScreen &&
              (index >= limit || (!eagerGroups && topLevel >= 160) || equations >= 15 ||
                (start !== undefined && doc.root.children[index - 1].position!.end.offset! - start >= units) ||
                performance.now() >= until)) break;
        }
        // With a preview already visible, avoid laying out a short opening
        // twice when the first table or equation used the whole time slice.
        if (!appendRows && first && deferred && firstScreen && topLevel < 160 && index < doc.root.children.length &&
            index < limit && performance.now() < deadline) {
          staging = fragment;
          timer = window.setTimeout(paint, 0);
          return;
        }
        staging = undefined;
        if (deferred || page.classList.contains("sc-long")) {
          for (const el of fragment.children) {
            if (el instanceof HTMLElement && el.classList.contains("sc-batch")) {
              el.style.setProperty("--sc-blocks", String(el.childElementCount));
            }
          }
        }
        if (first) {
          // The reader could scroll or select text between slices.
          const old = place(view, page);
          page.classList.toggle("sc-long", deferred);
          page.classList.toggle("sc-eager", eagerGroups);
          if (desktop && index < doc.root.children.length) {
            page.classList.add("sc-inherit-selection");
            checkSelection = true;
          }
          const restoreSelection = firstScreen ? previewSelection(page, fragment) : undefined;
          page.replaceChildren(fragment);
          if (batches) grouped.set(page, ordered);
          restoreSelection?.();
          if (firstScreen && (old.block || old.fraction)) reveal(view, page, old);
        } else page.append(fragment);
        finish(first, !!appendRows || index < doc.root.children.length);
      } catch { fail(); }
    }
    function finish(first: boolean, more: boolean) {
      if (!more && navigable) stopNavigation();
      // End and browser search can jump straight to the last screen
      // without going through the reader's own navigation controls.
      if (!more && page.classList.contains("sc-long")) markArrival(page, doc.root.children.length - 1);
      if (eagerGroups) idle?.schedule();
      if (!more && idle) {
        idle.finish();
        if (quickLookup) {
          afterReadingStarts(page, view, signal, () => {
            quickLookup = false;
            deferUntil.delete(layoutOwner);
            if (deferred) idle.schedule();
          });
        } else if (deferred) idle.schedule();
      }
      // The last slice of a preview is still provisional. Only the
      // authoritative tree changes stage when its final slice lands.
      if (first || (!doc.partial && !more)) status({ stage: doc.partial ? "preview" : more ? "drawing" : "ready", doc,
        navigable: !doc.partial && (!more || navigable) });
      if (more && !signal.aborted) {
        // Offscreen batches need a task boundary for input, but don't
        // have to wait for a full display interval between appends.
        if (deferred && !appendRows) timer = window.setTimeout(paint, 0);
        else frame = requestAnimationFrame(paint);
      }
    }
    paint();
  }
  // Keep unbounded parsing in the worker. A verified short opening can
  // paint in the first frame while the worker starts on the full input.
  const prefix = !prepared && input.text.length > 32768 && input.text.length <= SCORRO_LIMIT && desktopPane(view)
    ? prosePreview(input.text) : undefined;
  if (prepared) {
    // Install cancellation and the host's release callback before drawing.
    void Promise.resolve(prepared).then(show).catch(fail);
  } else if (prefix) {
    const source = snapshot(input);
    freezeTree(prefix);
    const preview = assemble(source, prefix, true);
    queueMicrotask(() => show(preview));
    void loadDocument(source, session.signal).then(show).catch(fail);
  } else void loadDocument(input, session.signal, show).then(show).catch(fail);
  return () => {
    if (session.signal.aborted) return;
    if (quickLookup) deferUntil.set(layoutOwner, performance.now() + lookupWindow);
    session.abort();
    cancelPaint();
    page.classList.remove("sc-long", "sc-eager", "sc-seeking", "sc-inherit-selection");
    removeSelection();
    grouped.delete(page);
    arrivals.delete(page);
    page.replaceChildren();
  };
}
