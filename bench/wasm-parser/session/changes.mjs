import assert from "node:assert/strict";
import { manualText, edits, stationFor } from "../../corpus/update/edits.mjs";

// The edit generator runs outside the page. The models receive identical
// editor-style UTF-16 replacements, without parser or block hints.
export const text = manualText();
export function changes(count) {
  let source = text;
  const ops = [];
  for (let i = 0; i < count / 100; i++) {
    for (const [kind, before, after] of edits(stationFor(i))) {
      const start = source.indexOf(before);
      assert(start >= 0);
      const common = Math.min(before.length, after.length);
      let prefix = 0, suffix = 0;
      while (prefix < common && before[prefix] === after[prefix]) prefix++;
      while (suffix < common - prefix && before.at(-suffix - 1) === after.at(-suffix - 1)) suffix++;
      const from = start + prefix, to = start + before.length - suffix;
      const insert = after.slice(prefix, after.length - suffix);
      ops.push({ kind, from, to, insert });
      source = source.slice(0, from) + insert + source.slice(to);
    }
  }
  return ops;
}
