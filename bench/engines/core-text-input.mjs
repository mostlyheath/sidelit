// Generated diagnostic only. Never read a path from the caller or export source text.
import assert from "node:assert/strict";
import { blockText, findMatches, parseDocument, plainText } from "../../packages/engine/dist/core.js";
import { LAST_REFERENCE, scorroReport } from "../scorro-report.ts";

const text = scorroReport(1280);
const doc = parseDocument({ text, id: "generated", revision: "1" });
const blocks = doc.root.children.map((block, i) => {
  const value = blockText(doc, i);
  const spans = [];
  if (block.type === "paragraph" || block.type === "heading") {
    let start = 0;
    for (const child of block.children) {
      const content = plainText(child);
      assert.equal(value.slice(start, start + content.length), content);
      if (child.type === "strong" || child.type === "linkReference") {
        spans.push({ start, length: content.length, bold: child.type === "strong" });
      }
      start += content.length;
    }
    assert.equal(start, value.length);
  }
  return { text: value, heading: block.depth ?? 0, spans };
});
const { matches, truncated } = findMatches(doc, LAST_REFERENCE);
assert.equal(truncated, false);
assert.equal(matches.length, 1);
const target = matches[0];
assert.equal(blocks[target.block].text.slice(target.start, target.end), LAST_REFERENCE);
process.stdout.write(JSON.stringify({ version: 1, blocks, target, query: LAST_REFERENCE }));
