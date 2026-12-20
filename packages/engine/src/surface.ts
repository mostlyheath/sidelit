import { blockText, plainText, type ScorroMatch, type ScorroDocument, type ScorroInput } from "./document";
import { loadDocument, prepareParser } from "./loader";
import { createRenderer, installMathSelection } from "./render";

/** Optional. Overlap parser and font startup with opening a reading surface. */
export function prepareReader() {
  prepareParser();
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
}

const inset = 24;

// Keep preview blocks as direct children during replacement so ranges can
// transfer exactly. Later blocks may be grouped without changing their IDs.
const grouped = new WeakMap<HTMLElement, HTMLElement[]>();
export function blocksOf(page: HTMLElement) {
  return grouped.get(page) ?? page.children;
}

// Browser Find forces a synchronous layout of every unmeasured group.
// Give the browser a frame to measure a few groups at a time, then restore
// automatic visibility so it can skip them again and remember their heights.
function measureWhenIdle(page: HTMLElement, doc: ScorroDocument, signal: AbortSignal) {
  // Retaining layout costs memory. Keep narrow screens, touch devices and
  // browsers reporting little memory on the demand-driven path.
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  if (typeof requestIdleCallback !== "function" || (memory !== undefined && memory <= 4) ||
      !matchMedia("(min-width: 760px) and (pointer: fine)").matches) return;
  // A brief look at a large report should cost only the layout the reader
  // actually needs. Give file switching and direct navigation a head start.
  if (doc.input.text.length > 512 * 1024) {
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      startMeasuring(page, doc, signal);
    }, 1000);
    const cancel = () => clearTimeout(timer);
    signal.addEventListener("abort", cancel, { once: true });
  } else startMeasuring(page, doc, signal);
}

function startMeasuring(page: HTMLElement, doc: ScorroDocument, signal: AbortSignal) {
  if (signal.aborted || document.hidden) return;
  const groups = page.querySelectorAll<HTMLElement>(".sc-batch");
  if (!groups.length) return;
  // A deadline signals spare time now, but layout runs in the next frame.
  // Adjust the next batch using the time until the browser was idle again.
  let next = 0, idle = 0, frame = 0, limit = 6;
  const blocks = doc.root.children;
  function cancel() {
    cancelIdleCallback(idle);
    cancelAnimationFrame(frame);
  }
  function measure(deadline: IdleDeadline) {
    if (signal.aborted || document.hidden || (next === 0 && page.parentElement && page.parentElement.clientWidth < 560)) {
      signal.removeEventListener("abort", cancel);
      return;
    }
    // Leave room for input and the next paint. A large table or code
    // block can take a frame on its own, so leave heavy groups deferred.
    const count = deadline.timeRemaining() < 2 ? 0 : limit;
    if (!count) {
      idle = requestIdleCallback(measure);
      return;
    }
    frame = requestAnimationFrame(() => {
      const startTime = performance.now();
      const first = next;
      for (; next < groups.length && next < first + count; next++) {
        const group = groups[next];
        const from = Number(group.firstElementChild?.getAttribute("data-block"));
        const to = from + group.childElementCount - 1;
        const start = blocks[from]?.position?.start.offset, end = blocks[to]?.position?.end.offset;
        if (start !== undefined && end !== undefined && end - start <= 8192) {
          group.classList.add("sc-measuring");
        }
      }
      idle = requestIdleCallback(deadline => {
        for (let i = first; i < next; i++) groups[i].classList.remove("sc-measuring");
        const elapsed = performance.now() - startTime;
        if (elapsed > 16) limit = Math.max(1, limit - 1);
        else if (elapsed < 10) limit = Math.min(6, limit + 1);
        if (next < groups.length) measure(deadline);
        else signal.removeEventListener("abort", cancel);
      });
    });
  }
  idle = requestIdleCallback(measure);
  signal.addEventListener("abort", cancel, { once: true });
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

/** Relative to the first block at eye level. A block can span several screens. */
export function place(view: HTMLElement, page: HTMLElement): Place {
  if (view.scrollTop < 1 || !page.childElementCount) return { block: 0, fraction: 0 };
  const line = view.getBoundingClientRect().top + inset;
  // Never force layout inside distant groups during a scroll.
  const row = atLine(page.children, line);
  const node = row.classList.contains("sc-batch") ? atLine(row.children, line) : row;
  const rect = node.getBoundingClientRect();
  return { block: Number(node.dataset.block), fraction: (line - rect.top) / Math.max(1, rect.height) };
}

// A jump can skip thousands of paragraphs. Give the browser real boxes around
// the destination before measuring it, so materializing earlier lines can't
// move the target after Find, Contents or Back has returned to the user.
export function prepareDestination(page: HTMLElement, block: number) {
  if (!page.classList.contains("sc-long")) return;
  for (const old of page.querySelectorAll(".sc-arrival")) old.classList.remove("sc-arrival");
  const blocks = blocksOf(page);
  for (let i = Math.max(0, block - 24); i <= block && i < blocks.length; i++) {
    (blocks[i].closest(".sc-batch") ?? blocks[i]).classList.add("sc-arrival");
  }
}

export function reveal(view: HTMLElement, page: HTMLElement, target: Place) {
  const node = blocksOf(page)[target.block];
  if (!node) return;
  const rect = node.getBoundingClientRect();
  view.scrollTop += rect.top - view.getBoundingClientRect().top - inset + rect.height * target.fraction;
  if (!target.block && !target.fraction) view.scrollTop = 0;
}

// GFM search text includes a separator between cells and rows. Those
// characters have no text nodes, so ordinary DOM offsets drift after cell 1.
const cells = new WeakMap<object, { offset: number; row: number; col: number }[]>();
export function matchRange(doc: ScorroDocument, match: ScorroMatch, element: Element): Range | undefined {
  let { start, end } = match;
  let text = blockText(doc, match.block);
  const block = doc.root.children[match.block];
  if (block.type === "table") {
    let entries = cells.get(block);
    if (!entries) {
      entries = [];
      let offset = 0;
      for (const [row, tr] of block.children.entries()) {
        for (const [col, td] of tr.children.entries()) {
          entries.push({ offset, row, col });
          offset += plainText(td).length + 1;
        }
      }
      cells.set(block, entries);
    }
    let low = 0, high = entries.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (entries[mid].offset <= start) low = mid + 1;
      else high = mid;
    }
    if (!low) return;
    const { row, col, offset } = entries[low - 1];
    const cell = element.querySelector("table")?.rows[row]?.cells[col];
    if (!cell) return;
    element = cell;
    text = plainText(block.children[row].children[col]);
    start -= offset;
    end -= offset;
  }
  // Don't paint a different occurrence when generated math or footnote
  // markers change the visible offsets.
  if (start < 0 || end <= start || end > text.length || element.textContent !== text) return;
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
  let previous: { place: Place; top: number; height: number; width: number; count: number } | undefined;
  let frame = 0;
  function update() {
    frame = 0;
    const width = el.clientWidth;
    const height = el.scrollHeight;
    const count = article.childElementCount;
    // ResizeObserver fires after layout. Reuse the previous frame's passage only if
    // the reader hasn't scrolled or followed a link in the meantime.
    if (previous && count === previous.count && (width !== previous.width || height !== previous.height) &&
      el.scrollTop === Math.min(previous.top, height - el.clientHeight)) {
      reveal(el, article, previous.place);
    }
    const spot = place(el, article);
    previous = { place: spot, top: el.scrollTop, height, width, count };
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

export function mountPage(page: HTMLElement, view: HTMLElement, input: ScorroInput,
  status: (state: ReadingState) => void, follow?: (href: string, label: string, block: number | undefined, origin: HTMLElement) => void) {
  const session = new AbortController();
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
    const deferred = !doc.partial && doc.root.children.length >= 512 && CSS.supports("overflow-anchor", "auto") &&
      CSS.supports("content-visibility", "auto") && CSS.supports("contain-intrinsic-block-size", "auto 1lh");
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
    const direct = Math.max(firstScreen, 24);
    let staging: DocumentFragment | undefined;
    let appendRows: (() => boolean) | undefined;
    const deferRows = (append: () => boolean) => { appendRows = append; };
    const deadline = performance.now() + 32;
    function paint() {
      if (signal.aborted) return;
      try {
        if (appendRows) {
          if (appendRows()) {
            frame = requestAnimationFrame(paint);
            return;
          }
          appendRows = undefined;
        }
        const first = index === 0 || !!staging;
        const fragment = staging ?? document.createDocumentFragment();
        const until = performance.now() + 7;
        // Only the grouped offscreen batches can defer style and layout.
        // Keep the smaller cap for the visible opening and eager webviews.
        const limit = first ? 1280 : index + 1280;
        // Replace a partial preview in one paint. Keep its reading position as later blocks arrive.
        let group: HTMLElement | undefined;
        let topLevel = fragment.childElementCount, size = 0, equations = 0;
        while (index < doc.root.children.length) {
          // A table in the preview must be replaced in full for selection transfer.
          const block = renderer.renderBlock(index, index < firstScreen ? undefined : deferRows);
          index++;
          if (deferred) ordered.push(block);
          // Each auto-visible subtree costs the browser an intersection check
          // on every paint. Start groups at paragraphs (no top margin) and
          // keep a hard limit on how much any one jump needs to lay out.
          if (deferred && (!first || index > direct) && block.tagName === "P" && (!group || size >= 16)) {
            group = document.createElement("div");
            group.className = "sc-batch";
            fragment.append(group);
            topLevel++;
            size = 0;
          }
          (group ?? fragment).append(block);
          if (!group) topLevel++;
          else if (++size === 24) group = undefined;
          // Cloning a sanitized expression is cheap. Laying out its glyphs
          // still takes time when the browser cannot skip offscreen blocks.
          if (eagerMath && block.childElementCount)
            equations += block.classList.contains("scorro-math") ? 1 : block.getElementsByClassName("scorro-math").length;
          if (appendRows || index >= firstScreen &&
              (index >= limit || topLevel >= 160 || equations >= 15 || performance.now() >= until)) break;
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
        if (deferred) {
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
          const restoreSelection = firstScreen ? previewSelection(page, fragment) : undefined;
          page.replaceChildren(fragment);
          if (deferred) grouped.set(page, ordered);
          restoreSelection?.();
          if (firstScreen && (old.block || old.fraction)) reveal(view, page, old);
        } else page.append(fragment);
        const more = !!appendRows || index < doc.root.children.length;
        // End and browser search can jump straight to the last screen
        // without going through the reader's own navigation controls.
        if (!more && deferred) {
          prepareDestination(page, index - 1);
          measureWhenIdle(page, doc, signal);
        }
        if (first || !more) status({ stage: doc.partial ? "preview" : more ? "drawing" : "ready", doc });
        if (more && !signal.aborted) {
          // Offscreen batches need a task boundary for input, but don't
          // have to wait for a full display interval between appends.
          if (deferred && !appendRows) timer = window.setTimeout(paint, 0);
          else frame = requestAnimationFrame(paint);
        }
      } catch { fail(); }
    }
    paint();
  }
  void loadDocument(input, session.signal, show).then(show).catch(fail);
  return () => {
    session.abort();
    cancelPaint();
    page.classList.remove("sc-long");
    removeSelection();
    grouped.delete(page);
    page.replaceChildren();
  };
}
