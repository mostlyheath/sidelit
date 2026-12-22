import { scorroReport } from "../bench/scorro-report";
import { expect, it } from "vitest";
import { reportBlocks, sectionBlocks, parseTree } from "../packages/engine/src/parse";
import { expandBlock, prosePreview, proseRun, type ParsedBlock } from "../packages/engine/src/prose";

type Root = ReturnType<typeof parseTree>;

function collect(text: string, parts: Generator<ParsedBlock[] | null, Root | undefined>) {
  const children: Root["children"] = [];
  for (;;) {
    const part = parts.next();
    if (part.done) return part.value && { ...part.value, children };
    if (part.value === null) children.length = 0;
    else for (const block of part.value) children.push(expandBlock(text, block));
  }
}

const parseSections = (text: string) => collect(text, sectionBlocks(text));
const parseReport = (text: string) => collect(text, reportBlocks(text));

// Compare the complete mdast, including nested positions and the root's EOF.
// An undefined result here would hide a regression behind whole-file fallback.
const filler = "x".repeat(17_000);

it("matches the ordinary parser on small inputs with literal, encoded and explicit URLs", () => {
  for (const body of [
    "See [site](https://example.org), www.example.net or Alice@example.org.",
    "See &#x68;ttps://example.net, www&#46;example.com and A&#64;example.org.",
    "> Mixed &#119;ww.example.org\n> and a [link][id].\n\n[id]: https://example.net",
    "Read [me](https://www.example.org).\n\n`www.example.org` **text**",
    "An [email](mailto:name@example.org) and [named][id].\n\n[id]: /path",
  ]) {
    expect(parseReport(body)).toStrictEqual(parseTree(body));
  }
});

it("restarts at the next verified heading after a short interruption in prose", () => {
  const text = ["# Start", filler, "# Chapter", "Plain words. ".repeat(150).trim(),
    "## Table", "| H |\n| - |\n| 1 |", "## Notes", "~~~text", "# Hidden", "~~~",
    "## More", "Read [ahead][next].", "## End", "[next]: /next"].join("\n\n");
  expect(parseSections(text)).toStrictEqual(parseTree(text));
});

it("streams structured notes below the preview threshold and verifies late definitions", () => {
  const note = ["# Begin", "Opening. ".repeat(150), "## Reading", "Read [a letter][late].",
    "## Archive", filler, "[late]: /letter"].join("\n\n");
  expect(note.length).toBeLessThan(32 * 1024);
  const parts = reportBlocks(note);
  expect(parts.next().value).toHaveLength(2);
  expect(parts.next().value).toHaveLength(2);
  expect(parseReport(note)).toStrictEqual(parseTree(note));
  const fake = note.replace("[late]: /letter", "~~~\n[late]: /letter\n~~~");
  expect(parseReport(fake)).toStrictEqual(parseTree(fake));
});

it("sends only source ranges for verified prose after a short opening", () => {
  const text = ["# Start", "Lead.", "## Early *chapter*", "Résumé 😀 **bold** and [日本語][Mixed].",
    "# End", filler, "[mixed]: /read"].join("\r\n\r\n");
  const parts = reportBlocks(text);
  expect(parts.next().value).toHaveLength(2);
  const prose = parts.next();
  if (prose.done || !prose.value) throw Error("Missing prose");
  expect(prose.value.map(block => block.type)).toEqual(["prose", "prose"]);
  expect(JSON.stringify(prose.value)).not.toMatch(/chapter|Résumé|bold|日本語|Mixed/);
  expect(parseReport(text)).toStrictEqual(parseTree(text));
});

it.each(["\n", "\r\n"])("matches every offset and inline in a prose run with %j endings", newline => {
  const first = ["\uFEFF---\nname: Essay\n---\n# Start", filler].join("\n\n");
  const paragraphs = [
    "## Première *étape*",
    "An 😀 and **two words**. Read [the letter][Note-1] or [the reply][REPLY].",
    "### 日本語",
    "Les *élèves* ont trouvé **三** exemples.",
    "Read [one][reply] and [two][Note-1] together.",
  ];
  const text = [first, ...paragraphs, "# End", "[note-1]: /one", "[reply]: /two"]
    .join("\n\n").replaceAll("\n", newline);
  const start = text.indexOf("## Première");
  const run = proseRun(text, start, text.slice(0, start).split("\n").length - 1, new Set(["NOTE-1", "REPLY"]), 16384);
  const whole = parseTree(text);
  expect(run?.end).toBe(text.indexOf("# End"));
  expect(run?.children.map(block => expandBlock(text, block))).toStrictEqual(whole.children.slice(2, 2 + paragraphs.length));
  expect(parseSections(text)).toStrictEqual(whole);
});

it("hands ambiguous or compound blocks back to the regular parser with their heading", () => {
  const cases = [
    "A bare WWW.example.net", "See hTtPs://example.org", "Email a@b.io", "An &amp; entity",
    "A **nested *word***", "A ~~mark~~", "Math $x$", "Use `code`", "An escaped \\*star",
    "A [title][unknown]", "An ![image][known]", "A [link](url)", "A [^note]", "A <b>tag</b>",
    "Title\n---", "Lines  \nwrapped", "A\n:-\nB", "1. Item", "    code", "Words\twith tabs",
    "~~~\n\n# Hidden\n\n~~~", "A\u0000B", "A **bold**suffix",
  ];
  for (const body of cases) {
    const text = ["# Before", "One sentence.", "# Complex", body, "# After", "Done"].join("\n\n");
    const run = proseRun(text, 0, 0, new Set(["KNOWN"]), 16384);
    expect(run?.end, body).toBe(text.indexOf("# Complex"));
    const report = ["x".repeat(1200), text, "[known]: /ok", "[^note]: A footnote"].join("\n\n");
    expect(parseSections(report), body).toStrictEqual(parseTree(report));
  }
});

it("bounds speculative prose when the next heading is distant", () => {
  const text = "# Long\n\n" + "Word.\n\n".repeat(2000) + "# End\n";
  expect(proseRun(text, 0, 0, new Set(), 1024)).toBeUndefined();
});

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

it("keeps exact GFM table positions with mixed newlines, emphasis, narrow cells and non-Latin text", () => {
  const header = "| H | B | C |\r\n|---|:--|--:|\n";
  const rows = Array.from({ length: 350 }, (_, i) =>
    `| ${i} m/s |**Été**|  *北*  |` + (i % 2 ? "\r\n" : "\n")).join("");
  for (const [prefix, suffix] of [
    ["---\ntitle: Data\n---\n# Measurements\r\n\r\n", "\r\n## End\n"],
    ["", ""],
    ["~~~\n", "\n~~~\n"], ["<pre>\n", "\n</pre>\n"],
  ]) {
    const text = prefix + header + rows + suffix;
    expect(parseTree(text, true)).toStrictEqual(parseTree(text));
  }
  for (const special of ["www.example.com", "a\\|b", "[a][id]", "$x$", "  ", "*x**", "&#97;"]) {
    const text = header + rows + "| 34 | " + special + " | 35 |\n\n[id]: /late\n";
    expect(parseTree(text, true)).toStrictEqual(parseTree(text));
  }
}, 15000);

it("matches the worker's short preview, including provisional labels and UTF-16 positions", () => {
  for (const text of [
    scorroReport(5),
    "\uFEFF+++\r\nkey = 2\r\n+++\r\n# Plan\r\n\r\nSee *one* and **two**.\r\n\r\n" + filler,
    "# Title\n\nProse[^unresolved].\n\nRead [a reference][later] and 😀.\n\n" + filler,
    "One paragraph.\n\nAnother line.\n\n" + filler,
  ]) {
    const root = parseTree(text.slice(0, 1024), true);
    root.children.pop();
    expect(prosePreview(text)).toStrictEqual(root);
  }
});

it("leaves complex, ambiguous and short openings to the worker", () => {
  for (const text of [
    "# Heading\n\n", "---\nkey: unclosed\n\n", "# Title\n\nRead [this](https://example.org/).\n\n",
    "# Title\n\nFirst\nnext\n\n", "A\n\nB\n\n[note]: url\n\n", "A\n\n> quote\n\n",
    "# Title\n\nA &amp; B.\n\n", "A\n\nB\n\n~~~\n", "A\n\n".repeat(25),
  ]) expect(prosePreview(text + filler)).toBeUndefined();
});
