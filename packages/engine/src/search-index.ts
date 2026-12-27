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

function numberOf(entry: Entry) {
  return typeof entry === "number" ? entry : entry.block;
}

export function reviseSearch(previous: ScorroDocument, next: ScorroDocument,
  first: number, removed: number, added: number) {
  const index = active.get(previous);
  if (!index) return;
  const entries = index.entries;
  const shift = added - removed;
  let start = 0;
  while (start < entries.length && numberOf(entries[start]) < first) start++;
  if (removed === 1 && added === 1 && entries[start] === first) {
    // Another keystroke in the same pending paragraph needs no new work.
    active.set(next, index);
    return;
  }
  let end = start;
  while (end < entries.length && numberOf(entries[end]) < first + removed) end++;
  if (entries.length - (end - start) + added > capacity) return;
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
  let changed = false;
  for (const entry of index.entries) {
    if (typeof entry === "number") {
      changed = true;
      if (!scan(entry)) return { matches, truncated: true };
    } else {
      if (matches.length >= limit) return { matches, truncated: true };
      matches.push({ ...entry });
    }
  }
  if (changed) rememberSearch(doc, needle, matches);
  return { matches, truncated: false };
}
