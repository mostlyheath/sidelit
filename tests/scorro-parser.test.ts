import { expect, it } from "vitest";
import { parseReport, parseSections, parseTree } from "../packages/engine/src/parse";

// Compare the complete mdast, including nested positions and the root's EOF.
// An undefined result here would hide a regression behind whole-file fallback.
const filler = "x".repeat(17_000);

it("keeps forward and backward references, footnotes, links and UTF-16 positions across sections", () => {
  const text = [
    "\uFEFF---\ntitle: Test\n---\n# Start 😀",
    "[early]: /start",
    "[see][LATE] ![image][late] [^note] and $x_i$",
    "https://example.org and www.example.net. A_B_ $20. [nested *title*][late]",
    filler,
    "## Second [late] [^Note] ###",
    "A table\n\n|a|b|\n|---|---|\n|$y$|**😀**|",
    "alice+tag@example.org and [early]",
    filler,
    "### Third\n\n- [x] [late]\n- [ ] [early]",
    ...Array.from({ length: 6 }, (_, i) => filler + "\n\n## Next " + i),
    "[late]: /last \"Title\"",
    "[^note]: See [EARLY].",
    "[late]: /duplicate",
    "## Last [early]\n",
  ].join("\n\n").replaceAll("\n", "\r\n");
  const whole = parseTree(text);
  expect(parseSections(text)).toStrictEqual(whole);
  expect(parseReport(text)).toStrictEqual(whole);
});

it.each([["~~~md", "~~~"], ["<!--", "-->"], ["<script>", "</script>"], ["$$", "$$"]])(
  "retries a false boundary inside %s and keeps the next real heading",
  (open, close) => {
    const text = ["# Begin", open, filler, "## Not a section", close, filler, filler, "## Real", "End"].join("\n\n");
    const tree = parseSections(text);
    expect(tree).toStrictEqual(parseTree(text));
    expect(tree!.children.filter(node => node.type === "heading")).toHaveLength(2);
  },
);

it.each([
  "~~~\n[late]: /fake\n[^note]: fake\n~~~",
  "> [late]: /nested",
  "- [^note]: inside a list",
  "[multiple words]: /real",
  "[résumé]: /unicode",
])("rejects unverified name tables and falls back for %s", definition => {
  const text = ["[late] [^note] [multiple words] [résumé]", filler, "# Next", filler.repeat(7), definition].join("\n\n");
  expect(parseSections(text)).toBeUndefined();
  expect(parseReport(text)).toStrictEqual(parseTree(text));
});

it("does not cut an unclosed fence or a single huge block to meet a size target", () => {
  for (const text of [filler.repeat(8), "~~~\n" + (filler + "\n\n## Still code\n").repeat(8)]) {
    expect(parseSections(text)).toBeUndefined();
    expect(parseReport(text)).toStrictEqual(parseTree(text));
  }
});
