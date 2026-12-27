import { expect, it } from "vitest";
import { findMatches, parseDocument } from "@sidelit/scorro";
import { parseTree } from "../packages/engine/src/parse";
import { parseSources } from "../packages/engine/src/sources";

const entry = (i: number) => `[${i}, ${i + 5}] A study of 東京 and μs 😀, part ${i}\n   URL: https://journals.example.org/a_b/v1/${i}?view=full`;
const entries = Array.from({ length: 96 }, (_, i) => entry(i)).join("\n\n") + "\n\n";

it("reconstructs verified source runs and all surrounding positions across mixed line endings", () => {
  const lead = "# Results\n\n" + "x".repeat(17000) + "\n\n";
  const list = "## Sources\n\n" + entries + "### Other work\n\n" +
    entries.replaceAll("\n", "\r\n") + "A **caption** and $x$.\n\n> After\n\n- One\n- Two\n\n";
  let length = 0;
  const fast = parseSources(list, masked => { length = masked.length; return parseTree(masked); });
  expect(length).toBeLessThan(300);
  expect(fast).toStrictEqual(parseTree(list));
  const text = lead + list + "## Appendix\n\nEnd.";
  const doc = parseDocument({ id: "sources", revision: "1", text });
  expect(doc.root).toStrictEqual(parseTree(text));
  expect(findMatches(doc, "org/a_b/v1/35").matches).toHaveLength(2);
});

it("rejects source markers swallowed by literal or nested blocks", () => {
  for (const [before, after] of [["~~~txt", "~~~"], ["<pre>", "</pre>"], ["<!--", "-->"], ["$$", "$$"]]) {
    const text = [before, entries, after].join("\n\n");
    expect(parseSources(text, parseTree)).toBeUndefined();
  }
});

it("retries on conflicting hints and preserves late numeric references", () => {
  for (const definition of ["[1]: /real", "> [1]: /nested", "[1, 6]: /set", "[^a]: Note", "~~~\n[1]: /fake\n~~~"]) {
    const text = "# Start\n\n" + "a".repeat(16500) + "\n\n## Sources\n\n" +
      entries.replace("[1, 6]", "[1]") + entries + "## End\n\n" + definition;
    expect(parseDocument({ id: "n", revision: "r", text }).root).toStrictEqual(parseTree(text));
  }
});

it("uses Markdown for uncertain titles, punctuation, escaped URLs and continuations", () => {
  const variants = [
    "Title  ", "Title\\", "Title *note*", "Title &amp; source", "http://host.com/", "other@example.com",
    "www.example.com", "Title $a$", "Title [1]", "Title | Name", "Title (part)", "Édition", "Title — 1",
  ].map(title => "[1] " + title + "\n   URL: https://example.org/1");
  const links = ["/a?b=c&d=e", "/a~b", "/a%20", "/x.y", "/a__", "/a..b", "/a(b)", "/a.", "/a_", "/x#section",
    "/a=b+5", "/x_y_z", "/C:/test", "/a\nmore", "/x\n---", "/x\r\n |--|", "/#a", "/x\"caption\"", "/y</a>"];
  const list = "## Works\n\n" + entries + variants.concat(links.map(s => "[4] Title\n   URL: https://example.org" + s))
    .join("\n\n") + "\n\n" + entries + "Last\n";
  expect(parseSources(list, parseTree)).toStrictEqual(parseTree(list));
});
