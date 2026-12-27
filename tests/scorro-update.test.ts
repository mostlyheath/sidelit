import { describe, expect, it } from "vitest";
import { scorroReport } from "../bench/scorro-report";
import { blockText, createAnchor, findMatches, matchSourceText, parseDocument, resolveAnchor, sourceRanges, updateDocument } from "@sidelit/scorro";
import { blockAt, blockCount, blockOffset, isCompact, readingInput, snapshot } from "../packages/engine/src/document";
import { planEdit } from "../packages/engine/src/incremental";
import { parseTree } from "../packages/engine/src/parse";

const input = (text: string, revision = "2") => ({ id: "draft", text, revision });

describe("incremental snapshots", () => {
  it("translates multiline source positions without expanding unchanged paragraphs", () => {
    const lines = ["First line ends in *italics*", "Béta 😀 [12–15] and **evidence**.", "Read [the paper][doc]."];
    const text = ["# Intro", "First.", "## Methods", lines.join("\r\n"), "## End",
      "Z".repeat(17000), "[doc]: /paper"].join("\n\n");
    const old = parseDocument(input(text, "1"));
    const next = input(text.replace("First.", "More text.\n\nAnother paragraph."));
    const doc = updateDocument(old, next);
    expect(isCompact(blockAt(doc, 4))).toBe(true);
    expect(blockText(doc, 4)).toContain("italics\r\nBéta 😀");
    for (const term of ["evidence", "the paper", "[12–15]"]) {
      const start = next.text.indexOf(term);
      expect(sourceRanges(doc, findMatches(doc, term).matches[0])).toEqual([{ start, end: start + term.length }]);
    }
    expect(doc.root).toStrictEqual(parseTree(next.text));
    expect(old.root).toStrictEqual(parseTree(text));
  });

  it.each(["\n", "\r\n"])("matches a whole parse with metadata, references and tables (%j)", eol => {
    const old = ["---\ntitle: draft\n---", "# Notes", "First **star** and [second][map].",
      "| Place |\n| --- |\n| 東京 |", "- One\n- Two", "[map]: map.md", "Tail."].join("\n\n").replaceAll("\n", eol);
    const original = parseDocument(input(old, "1"));
    expect(findMatches(original, "First").matches).toHaveLength(1);
    let previous = original;
    for (const [i, word] of ["New 😀", "Old 😀", "Another", "A", "First"].entries()) {
      const next = input(old.replace("First", word), String(i + 2));
      const doc = updateDocument(previous, next);
      expect(doc.root.children[0]).toBe(original.root.children[0]);
      expect(doc.headings).toBe(original.headings);
      expect(doc.root).toEqual(parseTree(next.text));
      expect(Object.isFrozen(doc.root.children[3].position?.end)).toBe(true);
      expect(readingInput(doc).prepared).toBe(doc);
      expect(blockText(doc, 1)).toBe(word + " star and second.");
      const [match] = findMatches(doc, "東京").matches;
      const start = next.text.indexOf("東京");
      expect(sourceRanges(doc, match)).toEqual([{ start, end: start + 2 }]);
      expect(createAnchor(doc, match)?.revision).toBe(next.revision);
      expect(findMatches(doc, "First").matches).toHaveLength(word === "First" ? 1 : 0);
      previous = doc;
    }
    expect(original.root).toEqual(parseTree(old));
    expect(blockText(original, 1)).toBe("First star and second.");
  });

  it("rebases compact blocks without expanding them or losing later link positions", () => {
    const old = scorroReport(32);
    const original = parseDocument(input(old, "1"));
    const next = input(old.replace("Exposure 11.1. The plates", "Exposure 11.1. Revised plates"));
    const doc = updateDocument(original, next);
    expect(doc.headings).toBe(original.headings);
    expect(doc.root.children.some(n => isCompact(n) && n.position!.start.offset! > next.text.indexOf("Revised"))).toBe(true);
    expect(findMatches(doc, "Revised").matches).toHaveLength(1);
    expect(doc.root).toEqual(parseTree(next.text));
    expect(original.root).toEqual(parseTree(old));
  });

  it.each([["Hello", "Hello there"], ["A sentence", "A"], ["Hello\n", "Hello world\n"],
    ["Alpha **one** tail", "Alpha **one** replacement"], ["Hello world", "Hallo world"]])(
    "handles end boundaries and equal-length changes in %j", (a, b) => {
      const first = parseDocument(input(a, "1"));
      const next = updateDocument(first, input(b));
      expect(next.headings).toBe(first.headings);
      expect(next.root).toEqual(parseTree(b));
    });

  it.each(["# New", "New\nline", "<tag>", "***", "New | title\n--- | ---", "New &amp; old",
    "New https://example.org", "New **word**", "New [ref]", "[ref]: new.md", "New $x$", "New \\*"])(
    "falls back on grammar changes including %j", replacement => {
      const first = parseDocument(input("Before\n\nOld\n\n[ref]: old.md", "1"));
      const next = input(first.input.text.replace("Old", replacement));
      expect(planEdit(first, snapshot(next)) ?? {}).not.toHaveProperty("doc");
      expect(updateDocument(first, next)).toEqual(parseDocument(next));
    });

  it("keeps offsets exact across edits in different blocks without walking intermediate roots", () => {
    const parts = ["Simple.", "A **word** here.", "The *other* text.", "Go [there][map].", "[map]: link.md"];
    const initial = parseDocument(input(parts.join("\n\n"), "0"));
    let current = initial;
    for (let i = 1; i <= 60; i++) {
      const index = (i * 3) % 4;
      parts[index] = parts[index].replace(/^[a-z]+/i, "Word" + "s".repeat(i % 7));
      const next = input(parts.join("\n\n"), String(i));
      current = updateDocument(current, next);
      expect(current.headings).toBe(initial.headings);
      expect(findMatches(current, "there").matches[0].block).toBe(3);
      if (i % 10 === 0) {
        expect(current.root).toEqual(parseTree(next.text));
        expect(current.root.children[4]).toBe(current.root.children[4]);
      }
    }
  });

  it("checks the entire suffix, document identity and provenance", () => {
    const first = parseDocument(input("One\n\nTwo\n\nThree", "1"));
    const next = input("Longer\n\nTwo\n\nChanged");
    expect(planEdit(first, snapshot(next)) ?? {}).not.toHaveProperty("doc");
    expect(updateDocument(first, next)).toEqual(parseDocument(next));
    expect(updateDocument(first, first.input)).toBe(first);
    expect(() => updateDocument(first, input("Changed", "1"))).toThrow(/revision/);
    expect(() => updateDocument({ ...first }, next)).toThrow(/complete document/);
    expect(updateDocument(first, { ...next, id: "other" }).headings).not.toBe(first.headings);
  });

  it("keeps deferred trees immutable across mixed edits and out-of-order reads", () => {
    const parts = ["# Log", "Prose.", "- One\n- Two", "| Name |\n| --- |\n| Harbour |", "End marker."];
    let doc = parseDocument(input(parts.join("\n\n"), "0"));
    const mark = createAnchor(doc, findMatches(doc, "Harbour").matches[0])!;
    const revisions = [];
    for (let i = 1; i <= 120; i++) {
      if (i % 3 === 1) parts[1] = "Updated prose " + i + ".";
      if (i % 3 === 2) parts[2] = i % 2 ? "- One\n- Extra\n- Two" : "- One\n- Two";
      if (i % 3 === 0) parts[1] = i % 2 ? "Short.\n\nNew." : "Short.";
      doc = updateDocument(doc, input(parts.join("\n\n"), String(i)));
      const result = resolveAnchor(doc, mark);
      if (result.status !== "moved" && result.status !== "unchanged") throw Error(result.status);
      const { block } = result.match;
      const start = doc.input.text.indexOf("Harbour");
      expect(matchSourceText(doc, { start, end: start + 7 })).toEqual(result.match);
      expect(blockCount(doc)).toBe(block + 2);
      expect(blockOffset(doc, block, "end")).toBe(start + "Harbour |".length);
      if (i % 7 === 0) revisions.push({ doc, block, table: blockAt(doc, block) });
    }
    for (const { doc, block, table } of revisions.reverse()) {
      const children = doc.root.children;
      expect(Object.isFrozen(doc.root) && Object.isFrozen(children)).toBe(true);
      expect(doc.root.children).toBe(children);
      expect(children[block]).toBe(table);
      expect(Object.isFrozen(table.position?.start)).toBe(true);
      expect(structuredClone(doc)).toEqual(parseDocument(doc.input));
    }
  });
});

describe("structural updates", () => {
  it("moves only later heading targets and recomputes colliding slugs on heading edits", () => {
    const render = (middle: string) => "# Demo\n\n" + middle + "\n\n## Demo\n\n# Demo-1";
    const first = parseDocument(input(render("One."), "0"));
    const inserted = updateDocument(first, input(render("One.\n\nTwo."), "1"));
    expect(inserted.headings[0]).toBe(first.headings[0]);
    expect(inserted.headings.map(h => h.block)).toEqual([0, 3, 4]);
    expect(Object.isFrozen(inserted.headings)).toBe(true);
    expect(inserted.headings.every(Object.isFrozen)).toBe(true);
    const renamed = updateDocument(inserted, input(render("One.\n\n# Demo"), "2"));
    expect(renamed.headings).toEqual(parseDocument(renamed.input).headings);
    const removed = updateDocument(renamed, input(render("One.\n\nTwo."), "3"));
    expect(removed.headings).toEqual(inserted.headings);
    expect(updateDocument(removed, input(render("One."), "4")).headings).toEqual(first.headings);
  });

  it.each(["\n", "\r\n"])("matches fresh trees across block insertion, replacement and removal (%j)", eol => {
    const render = (section: string) => ["# Start", section, "## End", "Tail marker.", "[link]: dest.md"]
      .filter(Boolean).join("\n\n").replaceAll("\n", eol);
    const initial = parseDocument(input(render("First."), "0"));
    let doc = initial;
    for (const [i, section] of ["First.\n\nAdded **word**.", "## End", "## End\n\n- Alpha\n- Beta",
      "## End\n\n- Alpha\n- Beta\n- Gamma", "## End\n\n| Name |\n| --- |\n| One |",
      "## End\n\n| Name |\n| --- |\n| 東京 |\n| Two |", "## Renamed", "", "Back.", "Back again."].entries()) {
      const next = input(render(section), String(i + 1));
      findMatches(doc, "Tail marker");
      doc = updateDocument(doc, next);
      expect(doc.root.children[0], section).toBe(initial.root.children[0]);
      expect(doc.root).toEqual(parseTree(next.text));
      expect(doc.headings).toEqual(parseDocument(next).headings);
      const [match] = findMatches(doc, "Tail marker").matches;
      expect(sourceRanges(doc, match)?.[0].start).toBe(next.text.indexOf("Tail marker"));
      expect(findMatches(doc, "Gamma").matches.length).toBe(Number(section.includes("Gamma")));
    }
  });

  it("retains compact suffixes and precise indexed hits across line shifts", () => {
    const original = scorroReport(30);
    const first = parseDocument(input(original, "1"));
    const revised = original.replace("## Observation 9", "Extra paragraph.\n\n## Observation 9");
    const next = updateDocument(first, input(revised));
    expect(next.root.children[0]).toBe(first.root.children[0]);
    const [hit] = findMatches(next, "Exposure 20.5").matches;
    expect(isCompact(next.root.children[hit.block])).toBe(true);
    expect(sourceRanges(next, hit)?.[0].start).toBe(revised.indexOf("Exposure 20.5"));
    const again = updateDocument(next, input(revised.replace("## Observation 15", "# Longer heading"), "3"));
    expect(again.root).toEqual(parseTree(again.input.text));
    expect(next.root).toEqual(parseTree(revised));
  });

  it.each([["# Start\n\nA", "## New\n\nA"], ["# Start\n\nA", "# Start\n\nA\n\nNew."],
    ["# Start\n\nA\n", "# Start\n\n## Last\n"], ["# Start\n\nA\n\nB", "# Start\n\nA"],
    ["# Start\n\nA\n\nB", "A\n\nB"], ["A\n\nB", "# Start\n\nA\n\nB"]])(
    "keeps file boundaries exact for %j", (a, b) => {
      expect(updateDocument(parseDocument(input(a, "1")), input(b))).toEqual(parseDocument(input(b)));
    });

  it.each(["See <b>ab</b> and <br/>.", "<!-- ab\n\n東京 -->", "<div>\nab\n</div>",
    "<SCRIPT>\nab\n</ScRiPt>", "<![CDATA[ab]]>", "<?ab?>", "- Try <i>ab</i>"])(
    "keeps bounded HTML literal and local for %j", value => {
      const first = parseDocument(input("# Start\n\nOld.\n\nLast ab.", "1"));
      findMatches(first, "ab");
      const next = updateDocument(first, input(first.input.text.replace("Old.", value)));
      expect(next.root.children[0]).toBe(first.root.children[0]);
      expect(next.root).toEqual(parseTree(next.input.text));
      const matches = findMatches(next, "ab").matches;
      expect(matches).toHaveLength(2);
      const start = next.input.text.indexOf("ab");
      expect(sourceRanges(next, matches[0])).toEqual([{ start, end: start + 2 }]);
      const undone = updateDocument(next, input(first.input.text, "3"));
      expect(undone.root).toEqual(first.root);
      expect(undone.root.children[0]).toBe(first.root.children[0]);
    });

  it.each([["Plain\n\n\tcode", "Plain\n\n1. Item\n\n\tcode"],
    ["- Item\n\nBetween\n\n    code", "- Item\n\n    code"],
    ["- One\n\nDivider\n\n- Two", "- One\n\n- Two"],
    ["# A\n\nPlain\n\n[ref]: url", "# A\n\n[ref]\n\n[ref]: url"],
    ["# A\n\nPlain\n\nTail", "# A\n\n~~~\n\nTail"],
    ["# A\n\nPlain\n\nTail", "# A\n\n<div>\n\nTail"],
    ...["<!-- ab", "<?ab", "<![CDATA[ab>", "<script>ab</div>", "<pre>ab<br/>", "<textarea>ab"].map(
      opener => ["# A\n\nPlain\n\nTail", "# A\n\n" + opener + "\n\nTail"]),
    ["# A\n\nPlain\n\nTail", "# A\n\n~~~\n    ~~~\n\nTail"],
    ["# A\n\nPlain\n\nTail", "# A\n\n```mermaid\ngraph TD\n```\n\nTail"],
    ["- A\n\nPlain\n\nTail", "- A\n\n    indented\n\nTail"],
    ["    A\n\nPlain\n\nTail", "    A\n\n    indented\n\nTail"]])(
    "reparses ambiguous Markdown for %j", (a, b) => {
      const first = parseDocument(input(a, "1"));
      const next = updateDocument(first, input(b));
      expect(next.root.children[0]).not.toBe(first.root.children[0]);
      expect(next).toEqual(parseDocument(input(b)));
    });
});

describe("edits inside a previously verified list or table", () => {
  it.each(["\n", "\r\n"])("keeps exact child positions, inline code and alignment with %j", eol => {
    for (const [prefix, suffix, additions] of [
      ["- Check `station-640`.\n", "- Confirm *status*.", ["- Verify calibration.", "- Temperature 29°", "- 検査", "- Recheck.\n- Again."]],
      ["| Unit | Reading |\n| :--- | ---: |\n| cm | `20` |\n", "| Hz | 75 |", ["| mm | 30 |", "| Time | **seconds** |", "| Time | *minutes* |"]],
    ] as const) {
      const render = (insert: string) => ("# Start\n\n" + prefix + insert + suffix + "\n\n## Tail").replaceAll("\n", eol);
      let doc = parseDocument(input(render(""), "0"));
      for (const [n, value] of [...additions, ""].entries()) {
        const next = input(render(value ? value + "\n" : ""), String(n + 1));
        const updated = updateDocument(doc, next);
        expect(updated.root.children[0]).toBe(doc.root.children[0]);
        expect(updated.headings).toBe(doc.headings);
        expect(updated.root).toEqual(parseTree(next.text));
        doc = updated;
      }
    }
  });
});

describe("local Markdown and table source positions", () => {
  it.each(["\n", "\r\n"])("keeps code, hard breaks and containers searchable with %j", eol => {
    const source = (body: string) => ["# Notes", body, "Tail ab."].join("\n\n").replaceAll("\n", eol);
    let previous = parseDocument(input(source("Before."), "0"));
    const title = previous.root.children[0];
    const edits = ["~~~rust title=demo\nab[1]\n  ab  \n~~~~", "````ts\nab\n```\n````",
      "    ab\n      ab", "\tab\n\tab", "ab  \n   ab", "ab\\\nab", "- ab  \n  ab\n-\n- ab",
      "> ~~~js\n> ab\n>   ab\n> ~~~", "- **ab**\n\n      ab\n      ab",
      "- ab\n  - > ab\n    > ab", "1. ab\n\n   ```txt\n   ab\n   ab\n   ```", "After."];
    for (const [i, body] of edits.entries()) {
      findMatches(previous, "ab");
      const next = updateDocument(previous, input(source(body), String(i + 1)));
      const fresh = parseDocument(next.input);
      expect(next.root.children[0], body).toBe(title);
      expect(next.root, body).toEqual(fresh.root);
      const results = findMatches(next, "ab");
      expect(results).toEqual(findMatches(fresh, "ab"));
      for (const hit of results.matches) {
        const [range] = sourceRanges(next, hit) ?? [];
        expect(range, body).toBeDefined();
        expect(next.input.text.slice(range.start, range.end)).toBe("ab");
        expect(matchSourceText(next, range), body).toEqual(hit);
      }
      previous = next;
    }
  });

  it.each(["> ab\n> continued ab", "> ~~ab~~\n>\n> **ab**", "***", "A &amp; ab and \\*ab\\*",
    "- [x] **ab**\n  - [ ] 東京 ab", "1. [ ] ab\n\n2. [X] ab", "ab\n===", "[**ab**](/ab \"ab\")",
    "> [ab](<file name>)", "<ab@example.org>", "| A |\n| - |\n| [ab](#title) |"])(
    "keeps the mounted prefix and matches a new parse for %j", replacement => {
      const start = "# Title\n\n";
      const end = "\n\nTail.";
      const doc = parseDocument(input(start + "Previous" + end, "1"));
      const next = updateDocument(doc, input(start + replacement + end));
      expect(next.root.children[0]).toBe(doc.root.children[0]);
      expect(next).toEqual(parseDocument(next.input));
      for (const hit of findMatches(next, "ab").matches) {
        const [range] = sourceRanges(next, hit)!;
        expect(next.input.text.slice(range.start, range.end)).toBe("ab");
        expect(matchSourceText(next, range)).toEqual(hit);
      }
    });

  it.each(["[ref]", "[ref][]", "[ab][ref]", "- [x] [ref]", "[ab](/x) [ref]", "See [[ref]](/x)"])(
    "rechecks remote definitions in %j", replacement => {
      const doc = parseDocument(input("# Title\n\nBefore\n\n[ref]: /ab", "1"));
      const next = updateDocument(doc, input(doc.input.text.replace("Before", replacement)));
      expect(next.root).toEqual(parseTree(next.input.text));
      expect(next.root.children[0]).not.toBe(doc.root.children[0]);
    });

  it.each(["` `` `", "`` ` ``", "``\n`\n``", "``\r\n`\r\n``"])(
    "maps literal backticks to the code body in %j", span => {
      const text = "See " + span + " now.";
      const doc = parseDocument(input(text));
      const start = text.indexOf("`", 4 + span.search(/\s/));
      const [hit] = findMatches(doc, "`").matches;
      const expected = { start, end: start + 1 };
      expect(sourceRanges(doc, hit)).toEqual([expected]);
      expect(matchSourceText(doc, expected)).toEqual(hit);
      expect(matchSourceText(doc, { start: 4, end: 5 })).toBeUndefined();
    });

  it("maps escaped inline code pipes without decoding other code punctuation", () => {
    const text = "| A | B |\n| --- | --- |\n| `東京\\|ab\\|end` | `abc` |";
    const doc = parseDocument(input(text));
    for (const [query, raw] of [["東京|ab", "東京\\|ab"], ["|", "\\|"], ["end", "end"]]) {
      const hit = findMatches(doc, query).matches[0];
      expect(createAnchor(doc, hit)?.source).toBe(raw);
      const [range] = sourceRanges(doc, hit)!;
      expect(text.slice(range.start, range.end)).toBe(raw);
      if (raw === query) expect(matchSourceText(doc, range)).toEqual(hit);
    }
    const at = text.indexOf("|ab");
    expect(matchSourceText(doc, { start: at, end: at + 1 })).toBeUndefined();
  });
});
