import { expect, it } from "vitest";
import { reportBlocks, sectionBlocks, parseTree } from "../packages/engine/src/parse";

type Root = ReturnType<typeof parseTree>;

function collect(parts: Generator<Root["children"] | null, Root | undefined>) {
  const children: Root["children"] = [];
  for (;;) {
    const part = parts.next();
    if (part.done) return part.value && { ...part.value, children };
    if (part.value === null) children.length = 0;
    else for (const block of part.value) children.push(block);
  }
}

const parseSections = (text: string) => collect(sectionBlocks(text));
const parseReport = (text: string) => collect(reportBlocks(text));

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

it("keeps GFM literal links and tables after sections where those extensions are idle", () => {
  const sections = [
    "White horses with **heavy** hooves.\n\nTitle\n---",
    "Email alice&#64;example.org or see &#104;ttps://example.org and &#119;ww.example.net.",
    "MiXeD HtTpS://example.org, WWW.example.org and <mailto:reader@example.org>",
    "One column\n:-\nleft",
    "One column\n-:\nright",
    "> | One | Two |\n> | --- | --- |\n> | A | B |",
    "Words with w and h. ~~Gone~~ and [^one].",
    "alice+tag@example.org and WWW.example.org",
  ];
  const text = sections.map((value, i) => "# Part " + i + "\n\n" + value + "\n\n" + filler)
    .join("\n\n") + "\n\n[^one]: A footnote.\n";
  const whole = parseTree(text);
  expect(whole.children.filter(n => n.type === "table")).toHaveLength(2);
  expect(whole.children.find(n => n.type === "blockquote")?.children[0].type).toBe("table");
  expect(parseSections(text)).toStrictEqual(whole);
  expect(parseTree(text)).toStrictEqual(whole);
});
