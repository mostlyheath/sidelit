import { useCallback, useEffect, useMemo, useState } from "react";
import { blockText, createAnchor, resolveAnchors, type ScorroDocument } from "@sidelit/scorro";
import type { ReadingBookmark, ReadingMemory } from "./memory";
import type { Place } from "./surface";

export interface BookmarkLocation {
  item: ReadingBookmark;
  spot?: Place;
}

const SCALE = 1_000_000;
const EXCERPT = 224;

export function captureBookmark(doc: ScorroDocument, spot: Place): ReadingBookmark | undefined {
  const { block } = spot;
  if (doc.partial || !doc.root.children[block] || !Number.isFinite(spot.fraction)) return;
  // A gap between paragraphs belongs to the next paragraph.
  const fraction = Math.max(0, Math.min(1, spot.fraction));
  const text = blockText(doc, block);
  // For a multi-screen block capture evidence near the reader's place,
  // keeping the precise layout fraction separate from the quoted text.
  let start = Math.max(0, Math.min(Math.round(text.length * fraction) - EXCERPT / 2, text.length - EXCERPT));
  let end = Math.min(text.length, start + EXCERPT);
  if (start && /[\uDC00-\uDFFF]/.test(text[start])) start--;
  if (end < text.length && /[\uDC00-\uDFFF]/.test(text[end])) end++;
  let passage = createAnchor(doc, { block, start, end });
  // An excerpt boundary may split a formula or a character reference.
  if (!passage && text.length > EXCERPT && text.length <= 4096) {
    passage = createAnchor(doc, { block, start: 0, end: text.length });
  }
  if (passage) return { passage, offset: Math.round(fraction * SCALE) };
}

export function locateBookmarks(doc: ScorroDocument, saved: ReadingBookmark[]): BookmarkLocation[] {
  const matches = resolveAnchors(doc, saved.map(item => item.passage));
  const locations: BookmarkLocation[] = saved.map((item, i) => {
    const result = matches[i];
    if (!("match" in result)) return { item };
    const { block, start, end } = result.match;
    // A long block can itself gain rows above the original excerpt.
    const fraction = start === item.passage.match.start ? item.offset / SCALE :
      (start + end) / 2 / blockText(doc, block).length;
    return { item, spot: { block, fraction } };
  });
  const last = doc.root.children.length;
  return locations.sort((a, b) => (a.spot?.block ?? last) - (b.spot?.block ?? last));
}

export function useBookmarks(doc: ScorroDocument | undefined, current: number, memory?: ReadingMemory) {
  const [saved, setSaved] = useState<ReadingBookmark[]>(() => memory?.bookmarks ?? []);
  const [notice, setNotice] = useState<string>();
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(undefined), 4500);
    return () => clearTimeout(timer);
  }, [notice]);
  const bookmarks = useMemo(() => doc && saved.length ? locateBookmarks(doc, saved) : [], [doc, saved]);
  const byBlock = useMemo(() => {
    const blocks = new Map<number, ReadingBookmark>();
    for (const { item, spot } of bookmarks) if (spot) blocks.set(spot.block, item);
    return blocks;
  }, [bookmarks]);
  const save = useCallback((next: ReadingBookmark[]) => {
    if (memory && !memory.saveBookmarks) return;
    memory?.saveBookmarks?.(next);
    setSaved(next);
    setNotice(undefined);
  }, [memory]);
  const remove = useCallback((item: ReadingBookmark) => {
    save(saved.filter(b => b !== item));
  }, [save, saved]);
  function toggle(spot: Place) {
    if (!doc || (memory && !memory.saveBookmarks)) return;
    const existing = byBlock.get(spot.block);
    if (existing) return remove(existing);
    const item = captureBookmark(doc, spot);
    if (item) save([...saved, item]);
    else setNotice("This passage can’t be bookmarked. Try a nearby paragraph.");
  }
  return { bookmarks, marked: byBlock.has(current), toggle, remove, notice };
}
