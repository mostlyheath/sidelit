import { expect, it } from "vitest";
import { createAnchor, findMatches, parseDocument, sourceRanges } from "@sidelit/scorro";
import { assemble, freezeTree, isCompact, snapshot } from "../packages/engine/src/document";
import { parseTree } from "../packages/engine/src/parse";

// Keep the reference independent of the shared section parser and builder.
function compare(text: string) {
  const input = snapshot({ text, id: "log", revision: "1" });
  const root = parseTree(text);
  freezeTree(root);
  return { full: assemble(input, root), doc: parseDocument(input) };
}

const start = [
  "\uFEFF---\r\ntitle: Index\r\n---\r\n# Report",
  "Opening.",
  "## Section *one*",
  "Café 😀 **two words** and [one link][Late].",
  "## Section one",
  "Following observations. ".repeat(720),
].join("\r\n\r\n");

it("keeps synchronous prose compact through Find and exposes exact frozen mdast on demand", () => {
  const { doc, full } = compare(start + "\r\n\r\n[late]: /target\r\n");
  const paragraph = doc.root.children[3];
  if (paragraph.type !== "paragraph") throw Error("Expected a paragraph");
  const term = "two words and one link";
  const hits = findMatches(doc, term);
  expect(hits).toStrictEqual(findMatches(full, term));
  expect(hits.matches).toHaveLength(1);
  expect(isCompact(paragraph)).toBe(true);
  const [match] = hits.matches;
  expect(sourceRanges(doc, match)).toStrictEqual(sourceRanges(full, match));
  const anchor = createAnchor(doc, match);
  expect(anchor).toBeDefined();
  expect(anchor).toStrictEqual(createAnchor(full, match));
  expect(doc).toStrictEqual(full);
  for (const value of [doc.root, doc.root.position?.end, doc.root.children, paragraph, paragraph.position,
    paragraph.children, paragraph.children[1], paragraph.children[1].position?.start]) {
    expect(Object.isFrozen(value)).toBe(true);
  }
});

it("discards speculative synchronous prose and its search ranges after a false definition", () => {
  const { doc, full } = compare(start + "\r\n\r\n~~~\r\n[late]: /inside-code\r\n~~~");
  expect(isCompact(doc.root.children[3])).toBe(false);
  expect(findMatches(doc, "[one link][Late]").matches).toHaveLength(1);
  expect(doc).toStrictEqual(full);
});

it("preserves the complete tree and freezes nested rows on the synchronous table path", () => {
  const { doc, full } = compare("| Site | Status |\n| :- | -: |\n" +
    "| Café du nord | **Ready** |\n".repeat(570) + "\nAfter the table.\n");
  const table = doc.root.children[0];
  if (table.type !== "table") throw Error("Expected table");
  expect(Object.isFrozen(table.align)).toBe(true);
  expect(Object.isFrozen(table.children[500].children[1].children)).toBe(true);
  expect(doc).toStrictEqual(full);
});

it("keeps literal HTML, late references and footnotes after a long essay with no headings", () => {
  const opening = "Notre **équipe** traversait la rivière à pied.\n\n".repeat(400);
  const { doc, full } = compare(opening + [
    "Read [the map][ref] or the field notes[^entry].",
    "<script>untrusted()</script>", "[ref]: https://example.org", "[^entry]: Available in winter.",
  ].join("\n\n"));
  expect(isCompact(doc.root.children[399])).toBe(true);
  expect(isCompact(doc.root.children[400])).toBe(false);
  for (const term of ["équipe traversait", "the map", "Available", "example.org"]) {
    expect(findMatches(doc, term)).toStrictEqual(findMatches(full, term));
  }
  expect(doc).toStrictEqual(full);
});
