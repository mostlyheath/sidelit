import { blockText, type ScorroDocument } from "@sidelit/scorro";
import type { ReaderHistory, ReaderPlace } from "../reading";
import { blocksOf, matchRange, place, prepareDestination, reveal, type Place } from "@sidelit/scorro/reader";

// A navigation hint only. Fingerprint the actual Markdown block (including
// link destinations), without putting prose, headings or URLs in history.
// Two independent 32-bit lanes keep this synchronous even on immediate Quit.
function fingerprint(doc: ScorroDocument, block: number) {
  const node = doc.root.children[block];
  const from = node?.position?.start.offset, to = node?.position?.end.offset;
  if (from === undefined || to === undefined || from >= to) return;
  let a = 2166136261, b = 5381;
  const mix = (code: number) => {
    a = Math.imul(a ^ code, 16777619);
    b = Math.imul(b, 33) ^ code;
  };
  for (let i = 0; i < node.type.length; i++) mix(node.type.charCodeAt(i));
  mix(0);
  for (let i = from; i < to; i++) mix(doc.input.text.charCodeAt(i));
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, "0");
  return hex(a) + hex(b);
}

function onlyBlock(doc: ScorroDocument, key: string) {
  let found: number | undefined;
  for (let i = 0; i < doc.root.children.length; i++) {
    if (fingerprint(doc, i) !== key) continue;
    if (found !== undefined) return;
    found = i;
  }
  return found;
}

export function savePlace(doc: ScorroDocument, spot: Place, end: boolean, character?: number): ReaderPlace | undefined {
  if (doc.partial || !doc.root.children[spot.block] || (!spot.block && spot.fraction <= 0 && !end)) return;
  const key = fingerprint(doc, spot.block);
  // Repeated passages are only safe within this revision. Check the original
  // with a length filter to avoid rehashing the whole document on each pause.
  const node = doc.root.children[spot.block];
  const length = (node.position?.end.offset ?? 0) - (node.position?.start.offset ?? 0);
  const unique = key && !doc.root.children.some((n, i) =>
    i !== spot.block && n.type === node.type && n.position?.end.offset !== undefined &&
    n.position.start.offset !== undefined && n.position.end.offset - n.position.start.offset === length &&
    fingerprint(doc, i) === key);
  return {
    revision: doc.input.revision, block: spot.block, total: doc.root.children.length,
    offset: Math.max(0, Math.min(1e6, Math.round(spot.fraction * 1e6))),
    ...(key && { fingerprint: key, unique: !!unique }),
    ...(end && { end: true }),
    ...(character !== undefined && { character }),
  };
}

export function locatePlace(doc: ScorroDocument, saved: ReaderPlace) {
  if (doc.partial || !Number.isInteger(saved.offset) || saved.offset < 0 || saved.offset > 1e6) return;
  const same = doc.input.revision === saved.revision;
  let block: number | undefined;
  if (same) {
    block = saved.block;
    if (!Number.isInteger(block) || !doc.root.children[block] ||
      (saved.fingerprint && fingerprint(doc, block) !== saved.fingerprint)) return;
  } else if (saved.fingerprint && saved.unique) {
    block = onlyBlock(doc, saved.fingerprint);
  }
  if (block === undefined) return;
  // A report may have gained a new appendix since the last visit.
  return { block, fraction: saved.offset / 1e6, end: same && !!saved.end, character: saved.character };
}

// For paragraphs taller than the viewport a proportional position can drift
// several lines as the measure changes. Prefer a character on the top line.
// Never touch the live selection or interpret generated math as document text.
function topCharacter(pane: HTMLElement, page: HTMLElement, doc: ScorroDocument, spot: Place) {
  const el = blocksOf(page)[spot.block];
  if (!el || el.tagName !== "P" || spot.fraction <= 0 || el.clientHeight < pane.clientHeight) return;
  const x = el.getBoundingClientRect().left + 2;
  const y = pane.getBoundingClientRect().top + 24;
  const dom = el.ownerDocument;
  const caret = dom.caretPositionFromPoint?.(x, y);
  const range = caret ? undefined : dom.caretRangeFromPoint?.(x, y);
  const node = caret?.offsetNode ?? range?.startContainer;
  const offset = caret?.offset ?? range?.startOffset;
  if (!node || !el.contains(node) || offset === undefined || el.textContent !== blockText(doc, spot.block)) return;
  if (node.nodeType === Node.TEXT_NODE && node === el.firstChild) return offset;
  const prefix = dom.createRange();
  prefix.selectNodeContents(el);
  prefix.setEnd(node, offset);
  return prefix.toString().length;
}

export interface ReturnPlace extends Place {
  end?: boolean;
  character?: number;
}

// Back, reflow and reopening share geometry. Only the last one needs a
// revision check, since navigation stacks live inside the current render.
export function capturePlace(pane: HTMLElement, page: HTMLElement, doc?: ScorroDocument): ReturnPlace {
  const spot = place(pane, page);
  if (!doc || doc.partial) return spot;
  // Reaching the current drawing frontier is not reaching the end.
  const end = pane.scrollTop > 0 && pane.scrollHeight - pane.clientHeight - pane.scrollTop < 2 &&
    !!blocksOf(page)[doc.root.children.length - 1];
  return { ...spot, end, character: end ? undefined : topCharacter(pane, page, doc, spot) };
}

export function restorePlace(pane: HTMLElement, page: HTMLElement, doc: ScorroDocument | undefined, target: ReturnPlace) {
  const { block, character } = target;
  if (target.end) {
    if (doc) prepareDestination(page, doc.root.children.length - 1);
    pane.scrollTop = pane.scrollHeight;
    return;
  }
  reveal(pane, page, target);
  const el = blocksOf(page)[block];
  if (!doc || character === undefined || el?.tagName !== "P") return;
  const range = matchRange(doc, { block, start: character, end: character + 1 }, el);
  const line = range?.getClientRects()[0];
  if (line) pane.scrollTop += line.top - pane.getBoundingClientRect().top - 24;
}

/** Attach only to the final model with navigable blocks. A scroll or selection made while
 * streaming wins over automatic restoration. No synthetic Back entry. */
export function followPlace(pane: HTMLElement, page: HTMLElement, doc: ScorroDocument,
  history: ReaderHistory, enabled: () => boolean, interrupted: boolean, missing: () => void) {
  const saved = enabled() && history.load();
  let stopRestoring: (() => void) | undefined;
  let last = interrupted ? 0 : pane.scrollTop;
  if (saved && !interrupted && pane.scrollTop < 1) {
    const target = locatePlace(doc, saved);
    if (target) {
      prepareDestination(page, target.block);
      restorePlace(pane, page, doc, target);
      last = pane.scrollTop;
      // Font swaps and late diagrams can move the precise line after the
      // first frame. Stop owning the viewport as soon as the reader moves.
      const realign = () => {
        if (!stopRestoring || last !== pane.scrollTop || !enabled()) return;
        restorePlace(pane, page, doc, target);
        last = pane.scrollTop;
      };
      const restoring = new ResizeObserver(realign);
      restoring.observe(page);
      // Fallback and final fonts can wrap a character differently even
      // when the paragraph ends up with exactly the same total height.
      const fonts = target.character === undefined ? undefined : page.ownerDocument.fonts;
      fonts?.addEventListener("loadingdone", realign);
      stopRestoring = () => {
        stopRestoring = undefined;
        restoring.disconnect();
        fonts?.removeEventListener("loadingdone", realign);
      };
    } else missing();
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const capture = () => {
    clearTimeout(timer);
    if (!page.childElementCount || !pane.clientHeight || last === pane.scrollTop) return;
    last = pane.scrollTop;
    if (!enabled() || !doc.root.children.length) return;
    const spot = capturePlace(pane, page, doc);
    history.save(savePlace(doc, spot, !!spot.end, spot.character));
  };
  const schedule = () => {
    clearTimeout(timer);
    if (last !== pane.scrollTop) {
      stopRestoring?.();
      timer = setTimeout(capture, 200);
    }
  };
  const untrack = history.track(capture);
  pane.addEventListener("scroll", schedule, { passive: true });
  schedule();
  return () => {
    stopRestoring?.();
    capture();
    untrack();
    pane.removeEventListener("scroll", schedule);
  };
}
