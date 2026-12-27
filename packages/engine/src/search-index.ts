import type { ScorroDocument, ScorroMatch } from "./document";

// Keep one complete literal search per immutable snapshot. Hits are sorted
// by block and start. A number replaces all hits for one unsearched block.
type Entry = ScorroMatch | number;
interface Index {
  needle: string;
  entries: Entry[];
}
const active = new WeakMap<ScorroDocument, Index>();
const capacity = 1000;
// A single structural edit may add 16 unsearched blocks even when
// the cached query already has exactly the maximum number of hits.
const entryLimit = capacity + 16;

export function rememberSearch(doc: ScorroDocument, needle: string, hits: ScorroMatch[]) {
  if (hits.length > capacity) return;
  // Callers own their results and may mutate them. A query can itself
  // be a slice of a much larger string, including a previous revision.
  const saved = active.get(doc);
  active.set(doc, {
    needle: saved?.needle === needle ? saved.needle : needle.split("").join(""),
    entries: hits.map(hit => ({ ...hit })),
  });
}

function lowerBound(entries: Entry[], block: number, lo = 0) {
  let hi = entries.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1, entry = entries[mid];
    if ((typeof entry === "number" ? entry : entry.block) < block) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function reviseSearch(previous: ScorroDocument, next: ScorroDocument,
  first: number, removed: number, added: number) {
  const index = active.get(previous);
  if (!index) return;
  const entries = index.entries;
  const shift = added - removed;
  const start = lowerBound(entries, first);
  if (removed === 1 && added === 1 && entries[start] === first) {
    // Another keystroke in the same pending paragraph needs no new work.
    active.set(next, index);
    return;
  }
  const end = lowerBound(entries, first + removed, start);
  if (entries.length - (end - start) + added > entryLimit) return;
  if (removed === 1 && added === 1) {
    const updated = entries.slice();
    updated.splice(start, end - start, first);
    active.set(next, { needle: index.needle, entries: updated });
    return;
  }
  const updated = entries.slice(0, start);
  for (let i = first; i < first + added; i++) updated.push(i);
  for (let i = end; i < entries.length; i++) {
    const entry = entries[i];
    if (!shift) updated.push(entry);
    else if (typeof entry === "number") updated.push(entry + shift);
    else updated.push({ ...entry, block: entry.block + shift });
  }
  active.set(next, { needle: index.needle, entries: updated });
}

export function resumeSearch(doc: ScorroDocument, needle: string, limit: number,
  scan: (block: number) => boolean, matches: ScorroMatch[]) {
  const index = active.get(doc);
  if (index?.needle !== needle) return;
  // Share unchanged private hits across revisions. Only new results and
  // the copies handed to the caller need their own match objects.
  let updated: Entry[] | undefined;
  for (let i = 0; i < index.entries.length; i++) {
    const entry = index.entries[i];
    if (typeof entry === "number") {
      const before = matches.length;
      if (!scan(entry)) return { matches, truncated: true };
      updated ??= index.entries.slice(0, i);
      for (let j = before; j < matches.length && j < capacity; j++) updated.push({ ...matches[j] });
    } else {
      if (matches.length >= limit) return { matches, truncated: true };
      matches.push({ ...entry });
      updated?.push(entry);
    }
  }
  if (updated && matches.length <= capacity) active.set(doc, { needle: index.needle, entries: updated });
  return { matches, truncated: false };
}
