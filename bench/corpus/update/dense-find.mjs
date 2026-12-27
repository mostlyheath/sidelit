// Run after building packages/engine. Measure the public update and search
// APIs together, including the cost of returning caller-owned matches.
import assert from "node:assert/strict";
import { parseDocument, updateDocument, findMatches } from "../../../packages/engine/dist/core.js";

const count = 1000;
for (const hits of [6, 999, 1000]) {
  const parts = Array.from({ length: 4000 }, (_, i) =>
    (i % 4 === 0 && i / 4 < hits ? "Station " : "Reading ") + i + " in the Pacific.");
  const first = parts.slice(0, 2001).join("\n\n") + "\n\n";
  const last = "\n\n" + parts.slice(2002).join("\n\n");
  const input = n => ({ id: "dense", revision: String(n), text: first + "Edit " + n + "." + last });
  let doc = parseDocument(input(0));
  const expected = findMatches(doc, "station");
  assert.equal(expected.matches.length, hits);
  assert.equal(expected.truncated, false);
  const times = [];
  for (let n = 1; n <= count + 100; n++) {
    const next = input(n);
    const start = performance.now();
    doc = updateDocument(doc, next);
    const result = findMatches(doc, "station");
    if (n > 100) times.push(performance.now() - start);
    assert.equal(result.matches.length, hits);
    assert.equal(result.truncated, false);
    if (n % 100 === 0) assert.deepEqual(result, expected);
  }
  times.sort((a, b) => a - b);
  const ms = x => +x.toFixed(4);
  console.log(JSON.stringify({ node: process.version, count, hits, blocks: parts.length,
    total: ms(times.reduce((sum, t) => sum + t, 0)), p50: ms(times[499]), p99: ms(times[989]), max: ms(times.at(-1)) }));
}
