// Run from the repository root after building the engine and the Wasm crate.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { gzipSync } from "node:zlib";
import { assemble, freezeTree, snapshot, findMatches } from "../../packages/engine/dist/document.js";
import { parseDocument, parseTree } from "../../packages/engine/dist/parse.js";
import { createAnchor, sourceRanges } from "../../packages/engine/dist/anchors.js";
import { createParser, recoverRow } from "../../packages/engine/wasm/model.mjs";

const wasm = readFileSync(new URL("../../packages/engine/wasm/target/wasm32-unknown-unknown/release/scorro_parser.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(wasm);
const parse = createParser(instance);

for (const source of [
  "See WwW.example.org", "See www.example.org", "a_b_", "a@b.example", "x\udc00y",
  "A [reference][id].\n\n[id]: /example", "Price $4 and $x$", "x\r\n", "ab\ud800cd",
  "```text\nUnclosed", "- Ends here  \n- Next", "- [x] checked", "<script>1</script>",
  "See https://example.org", "a@b.com", "&#123;", "---\ntitle: example\n---\nText",
  "user@host.example", "<tag>", "<script>", "x <word",
  "A <!-- inline --> comment", "<!-- open\nclose -->", "<!-- a --><div>", "<!-- unclosed",
  "\\## foo\n", "```\naaa\n    ```\n", ">>- one\n>>\n  >  > two\n",
  "| Table | Header |\n|-------|--------|\n|\n", "| f\\|oo |\n| --- |\n| a |",
  "x".repeat(4194305), "A &amp; B", "| A | B |\n| - | - |\n| a | b | extra |",
  "$$\nfirst\nsecond\n$$", "a $x$ inline",
]) assert.equal(parse(source), undefined, "Expected a fallback");

for (const source of [
  "章".repeat(32768), "ASCII", "😀".repeat(4096), "w", "www", "ww", "a:b",
  "Value <50 and @ example.", "## @property",
  "<!-- exit: command -->\n\n## After", "Outside `a \\| b`.",
  "| Item | Test |\n| --- | --- |\n| `a \\| b` | **ok** |",
  "# Résumé 東京 😀\n\nThe **bright** moon. See [the map](map.md).",
  "- First\n- Second\n  - Nested\n- Last", "```rust\nprintln!(\"Hello\");\n```\n",
  "Read `foo_bar` now.\n\n| Item | Result |\n| --- | --- |\n| A | `done` |",
  "3. Wrap a line\n   here\n4. End\n   - Nested", "3) Hello\n4) Goodbye", "* One\n* Two",
  "> 東京 😀\n> continues\n>\n> Another paragraph.", "Before\n\n***\n\nAfter",
  "A & B use foo_bar and ~~strike~~. ![A plot](plot.png)", "![**rich**](foo.png)",
  "| Left | Center | Right |\n| :--- | :---: | ---: |\n| A | B | C |",
  "$$\nI = \\sum_{i=1}^{n} w_i x_i\n$$",
]) assert.deepEqual(parse(source), parseTree(source));

// The direct decoder must decline uneven rows unless an independent GFM
// parser is provided. Malformed width cannot silently discard any cells.
const rowParser = (raw, position) => recoverRow(raw, position, parseTree);
const header = "# 表 😀\n\n| Left | Right |\n| :--- | ---: |\n";
for (const rows of [
  "| One | Two | Three |", "| Short |", "| `a | b` | c |",
  "| *A* | 東京 | 😀 |\n| only |\n| end | done |",
]) {
  const source = header + rows + "\n\n## End\n";
  assert.equal(parse(source), undefined);
  assert.deepEqual(parse(source, rowParser), parseTree(source));
}
assert.equal(parse(header + "| one |\n".repeat(5), rowParser), undefined);
assert.equal(parse(header + "| a | b | c |", () => undefined), undefined);

// Scan tracked Markdown only. A single mismatched range fails the check.
const files = execFileSync("git", ["ls-files", "-z", "*.md"], { encoding: "utf8" }).split("\0").filter(Boolean);
let accepted = 0, fragments = 0, acceptedFragments = 0;
function check(text, id) {
  const root = parse(text);
  if (!root) return 0;
  assert.ok(isDeepStrictEqual(root, parseTree(text)), "Tree mismatch in " + id);
  return 1;
}
// Combine supported constructs at boundaries where neighboring Markdown can
// change the interpretation or extent of the preceding node.
const blocks = [
  "a", "b", "# A", "1. hello", "- hello", "- item\n  - sub", "**strong**", "> quote",
  "> quote\n> wrap", "### Hello", "---", "***", "A & B", "![Hi](foo)", "~~~\nhello\n~~~",
  "```\nhello\n```", "a\nnext", "a\n  b", "foo_bar", "| A | B |\n| --- | ---: |\n| a | b |",
  "~~del~~", "$$\na\\sum b\n$$", "[a](b)", "1) Hi", "a\n> hi", "   hi",
];
let acceptedPairs = 0;
for (const left of blocks) {
  for (const right of blocks) {
    for (const sep of ["\n", "\n\n", "\n  "]) {
      const text = left + sep + right;
      acceptedPairs += check(text, JSON.stringify(text));
    }
  }
}
assert.ok(acceptedPairs > 1500);
let technical = 0, acceptedTechnical = 0;
for (const file of files) {
  const text = readFileSync(file, "utf8");
  const ok = check(text, file);
  accepted += ok;
  if (text.length >= 16384 && text.includes("`")) {
    technical++;
    acceptedTechnical += ok;
  }
  const sections = text.split(/\n\n(?=##? )/);
  if (sections.length === 1) continue;
  for (const [i, section] of sections.entries()) {
    fragments++;
    acceptedFragments += check(section, file + " section " + i);
  }
}
console.log(JSON.stringify({ files: files.length, accepted, fragments, acceptedFragments,
  technical, acceptedTechnical, pairs: blocks.length ** 2 * 3, acceptedPairs,
  wasmBytes: wasm.length, gzipBytes: gzipSync(wasm).length, node: process.version }));

const input = { id: "protocol", revision: "1", text: readFileSync("docs/host-protocol.md", "utf8") };
function wasmModel(source) {
  const saved = snapshot(source);
  const root = parse(saved.text);
  assert.ok(root, "Unexpected fallback on technical guide");
  freezeTree(root);
  return assemble(saved, root);
}
const reference = parseDocument(input);
const actual = wasmModel(input);
assert.deepEqual(actual, reference);
for (const query of ["Deliberately absent", "sidelit-host", "extension_older", "unknown_op"]) {
  const result = findMatches(actual, query);
  assert.deepEqual(result, findMatches(reference, query));
  const hit = result.matches[0];
  assert.ok(hit);
  assert.deepEqual(sourceRanges(actual, hit), sourceRanges(reference, hit));
  const anchor = createAnchor(actual, hit);
  assert.ok(anchor);
  assert.deepEqual(anchor, createAnchor(reference, hit));
}

// Include input encoding, Wasm, reconstruction, freezing and heading indexing.
// The worker benchmark separately measures delivery, startup and rendering.
for (let round = 0; round <= 12; round++) {
  const timings = { round, warmup: !round };
  for (const key of round % 2 ? ["js", "wasm"] : ["wasm", "js"]) {
    const make = key === "js" ? parseDocument : wasmModel;
    const start = performance.now();
    const doc = make(input);
    timings[key] = +(performance.now() - start).toFixed(3);
    assert.ok(isDeepStrictEqual(doc, reference));
  }
  console.log(JSON.stringify(timings));
}
