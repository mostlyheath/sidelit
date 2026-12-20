import type { ScorroDocument, ScorroInput } from "@sidelit/scorro";
import { loadDocument, prepareParser } from "@sidelit/scorro/loader";
import { createRenderer, installMathSelection } from "@sidelit/scorro/render";

// The reader is lazy-loaded. Start the parser and local fonts for prose,
// headings and emphasis while the surface mounts.
prepareParser();
for (const weight of [400, 500, 600]) {
  void document.fonts?.load(`${weight} 20px "IBM Plex Serif"`).catch(() => {});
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
  const groups = page.querySelectorAll<HTMLElement>(".sc-batch");
  if (!groups.length) return;
  let next = 0, idle = 0, frame = 0;
  const blocks = doc.root.children;
  function measure(deadline: IdleDeadline) {
    if (signal.aborted || document.hidden) return;
    // Leave room for input and the next paint. A large table or code
    // block can take a frame on its own, so leave heavy groups deferred.
    const count = Math.min(6, Math.floor(deadline.timeRemaining() / 2));
    if (!count) {
      idle = requestIdleCallback(measure);
      return;
    }
    frame = requestAnimationFrame(() => {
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
        if (next < groups.length) measure(deadline);
      });
    });
  }
  idle = requestIdleCallback(measure);
  signal.addEventListener("abort", () => {
    cancelIdleCallback(idle);
    cancelAnimationFrame(frame);
  }, { once: true });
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
  status: (state: ReadingState) => void, follow: (href: string, label: string, block?: number) => void) {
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
    const renderer = createRenderer(doc, {
      container: page,
      signal,
      // Prefix parsing can misidentify a link whose definition occurs later.
      onLink: doc.partial ? undefined : (href, el) => {
        if (!signal.aborted) follow(href, el.textContent || href, href.startsWith("#") ? renderer.targetBlock(href) : undefined);
      },
    });
    let index = 0;
    const ordered: HTMLElement[] = [];
    const direct = Math.max(firstScreen, 24);
    let staging: DocumentFragment | undefined;
    const deadline = performance.now() + 32;
    function paint() {
      if (signal.aborted) return;
      try {
        const first = index === 0 || !!staging;
        const fragment = staging ?? document.createDocumentFragment();
        const until = performance.now() + 7;
        // Only the grouped offscreen batches can defer style and layout.
        // Keep the smaller cap for the visible opening and eager webviews.
        const limit = first ? 1280 : index + 1280;
        // Replace a partial preview in one paint. Keep its reading position as later blocks arrive.
        let group: HTMLElement | undefined;
        let topLevel = fragment.childElementCount, size = 0;
        while (index < doc.root.children.length) {
          const block = renderer.renderBlock(index++);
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
          if (index >= firstScreen && (index >= limit || topLevel >= 160 || performance.now() >= until)) break;
        }
        // With a preview already visible, avoid laying out a short opening
        // twice when the first table or equation used the whole time slice.
        if (first && deferred && firstScreen && topLevel < 160 && index < doc.root.children.length &&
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
        const more = index < doc.root.children.length;
        // End and browser search can jump straight to the last screen
        // without going through the reader's own navigation controls.
        if (!more && deferred) {
          prepareDestination(page, index - 1);
          measureWhenIdle(page, doc, signal);
        }
        if (first || !more) status({ stage: doc.partial ? "preview" : more ? "drawing" : "ready", doc });
        if (more) {
          // Offscreen batches need a task boundary for input, but don't
          // have to wait for a full display interval between appends.
          if (deferred) timer = window.setTimeout(paint, 0);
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
