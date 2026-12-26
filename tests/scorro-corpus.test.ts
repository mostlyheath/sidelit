import { isDeepStrictEqual } from "node:util";
import { expect, it } from "vitest";
import { findMatches, parseDocument } from "@sidelit/scorro";
import { parseTree, reportBlocks } from "../packages/engine/src/parse";
import { expandBlock } from "../packages/engine/src/prose";
import { corpus } from "../bench/corpus/fixtures";
import { summarize, type Result } from "../bench/corpus/report";

for (const { id, text, target } of corpus()) {
  it(`keeps the entire ${id} tree, positions and final search result`, () => {
    const expected = parseTree(text);
    const children: typeof expected.children = [];
    const stream = reportBlocks(text);
    for (;;) {
      const part = stream.next();
      if (part.done) {
        // Do not serialize a multi-megabyte tree into a failed CI log.
        const actual = { ...part.value, children };
        expect(isDeepStrictEqual(actual, expected)).toBe(true);
        break;
      }
      if (part.value === null) children.length = 0;
      else for (const block of part.value) children.push(expandBlock(text, block));
    }
    const doc = parseDocument({ id, revision: "1", text });
    const { matches } = findMatches(doc, target);
    expect(matches).toHaveLength(1);
    const node = doc.root.children[matches[0].block];
    expect(text.slice(node.position!.start.offset, node.position!.end.offset)).toContain(target);
    // Compare after Find so it runs against the compact representation.
    expect(isDeepStrictEqual(doc.root, expected)).toBe(true);
  }, 30_000);
}

it("gates typical timings and the worst memory sample independently", () => {
  const fast = { first: 45, ready: 100, longTask: 0, gap: 27, scroll: 18, native: 34, find: 6, memory: null };
  const slow = { ...fast, first: 700, ready: 2200 };
  const result: Result = { id: "notes", bytes: 10, sha256: "", initial: null, samples: [fast, slow, fast] };
  expect(summarize(result).violations).toEqual([]);
  result.samples[0] = { ...slow, memory: { peak: 800, rss: 200 } };
  expect(summarize(result).violations).toHaveLength(3);
  result.samples[0] = { ...fast, scroll: NaN };
  expect(summarize(result).violations).toEqual(["- notes missing or invalid scroll measurement"]);
  result.samples.pop();
  expect(() => summarize(result)).toThrow("Expected three opens");
});
