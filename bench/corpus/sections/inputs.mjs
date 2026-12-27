import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";

// Read local exports only in the driver. Keep paths, text and queries out of
// build assets, HTTP requests, error messages and recorded measurements.
export function reports(dir) {
  assert(dir, "Set SCORRO_REPORT_DIR to the directory of local Markdown exports");
  const files = readdirSync(dir, { withFileTypes: true }).filter(f => f.isFile() && /\.md$/i.test(f.name));
  const results = [];
  for (const file of files) {
    const path = join(dir, file.name);
    const size = statSync(path).size;
    if (size < 512 * 1024 || size > 4 * 1024 * 1024) continue;
    const data = readFileSync(path);
    if (data.length < 512 * 1024 || data.length > 4 * 1024 * 1024) continue;
    const text = new TextDecoder("utf-8", { fatal: true }).decode(data);
    // Sample intact phrases from paragraph starts in source order.
    const candidates = [...text.matchAll(/(?:^|\r?\n\r?\n)(?:\[\d+(?:, \d+)*\] )?([A-Za-z][A-Za-z -]{23,52})/g)];
    const terms = [1, .04, .50, .96, .12, .35, .65, .07, .8].map(fraction => {
      for (let i = candidates.length - 1; i >= 0; i--) {
        if (candidates[i].index > text.length * fraction) continue;
        const term = candidates[i][1].trimEnd();
        if (text.indexOf(term) === text.lastIndexOf(term)) return term;
      }
      throw Error("Need unique phrases in the report");
    });
    assert.equal(new Set(terms).size, terms.length);
    results.push({ text, terms, bytes: data.length });
  }
  assert(results.length, "No eligible Markdown reports");
  assert.equal(new Set(results.map(r => r.bytes)).size, results.length, "Run equal-sized files separately");
  return results.sort((a,b) => a.bytes - b.bytes);
}
