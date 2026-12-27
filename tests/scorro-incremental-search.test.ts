import { describe, expect, it } from "vitest";
import { findMatches, parseDocument, sourceRanges, updateDocument, type ScorroDocument } from "@sidelit/scorro";
import { scorroReport } from "../bench/scorro-report";
import { resumeSearch } from "../packages/engine/src/search-index";

function input(text: string, revision = "0") {
  return { text, id: "stations", revision };
}

function compare(doc: ScorroDocument, query: string, limit = 1000) {
  const fresh = parseDocument(doc.input);
  const result = findMatches(doc, query, limit);
  expect(result).toEqual(findMatches(fresh, query, limit));
  for (const hit of result.matches) {
    expect(sourceRanges(doc, hit)).toEqual(sourceRanges(fresh, hit));
  }
}

describe("incremental literal search", () => {
  it("keeps a full set of 1,000 matches when a separate block changes", () => {
    const base = "hit ".repeat(500).trim();
    const before = parseDocument(input(base + "\n\nOld.\n\n" + base));
    const original = findMatches(before, "hit");
    const revised = updateDocument(before, input(before.input.text.replace("Old", "New"), "1"));
    const scanned: number[] = [];
    const reused = resumeSearch(revised, "hit", 1000, block => { scanned.push(block); return true; }, []);
    expect(scanned).toEqual([1]);
    expect(reused).toEqual(original);
    reused!.matches[998].start = 10000;
    expect(findMatches(revised, "hit")).toEqual(original);
    expect(findMatches(before, "hit")).toEqual(original);

    const more = updateDocument(revised, input(revised.input.text.replace("New", "hit"), "2"));
    expect(findMatches(more, "hit").truncated).toBe(true);
    const complete = findMatches(more, "hit", 1001);
    expect(complete.matches).toHaveLength(1001);
    expect(complete.truncated).toBe(false);
    expect(complete.matches[500]).toEqual({ block: 1, start: 0, end: 3 });
    expect(findMatches(more, "hit").truncated).toBe(true);
  });

  it("rebases hits and pending blocks across multiple edits between searches", () => {
    const parts = ["# Start", "One kelvin.", "Another.", "- Test\n- Kelvin", "| Name |\n| --- |\n| Kelvin |", "Kelvin kelvin."];
    let doc = parseDocument(input(parts.join("\n\n")));
    const original = doc;
    const query = "kelvin";
    const result = findMatches(doc, query);
    result.matches[0].block = 123;
    result.matches.pop();
    const versions = [];
    for (const [index, text] of [
      [1, "Changed."], [1, "Changed Kelvin."], [2, "Read kelvin.\n\n## Kelvin"],
      [4, "| Name |\n| --- |\n| New |\n| Kelvin |"], [3, "- Kelvin\n- Test\n- Kelvin"],
      [1, ""], [2, "## Heading"], [3, "- Test"], [1, "New kelvin."],
    ] as const) {
      parts[index] = text;
      doc = updateDocument(doc, input(parts.filter(Boolean).join("\n\n"), String(versions.length + 1)));
      expect(doc.root.children[0]).toBe(original.root.children[0]);
      versions.push(doc);
    }
    for (const version of versions.reverse()) {
      compare(version, query, 0);
      compare(version, query, 1);
      compare(version, query);
      compare(version, "  kelvin  ");
    }
    compare(original, query);
  });

  it("keeps sibling revisions independent and finds new hits after a miss", () => {
    const before = parseDocument(input("# Test\n\nOld.\n\nEnd."));
    expect(findMatches(before, "new").matches).toEqual([]);
    const branch = (word: string) => updateDocument(before, input(before.input.text.replace("Old", word), "1"));
    const a = branch("New new"), b = branch("Other");
    compare(b, "new");
    compare(a, "new", 1);
    compare(a, "new", 2);
    compare(a, "end");
    compare(a, "new");
    compare(before, "new");
  });

  it("never treats a truncated or oversized result as complete", () => {
    const doc = parseDocument(input("Start.\n\n" + "Word ".repeat(1001).trim() + "\n\nLast word."));
    expect(findMatches(doc, "word").truncated).toBe(true);
    expect(findMatches(doc, "word", 1100).matches).toHaveLength(1002);
    const next = updateDocument(doc, input("Start.\n\nOne word.\n\nLast word.", "1"));
    compare(next, "word");
    const many = updateDocument(next, input(doc.input.text, "2"));
    expect(findMatches(many, "word", 3).truncated).toBe(true);
    expect(findMatches(many, "word", 1100)).toEqual(findMatches(doc, "word", 1100));
  });

  it("preserves original offsets when edits switch compact paragraphs and cross structural changes", () => {
    let text = scorroReport(16);
    let doc = parseDocument(input(text));
    const retained = doc;
    const query = "revised";
    expect(findMatches(doc, query).matches).toEqual([]);
    const edits = [
      ["Exposure 1.1.", "Exposure 1.1. Revised"], ["1.1. Revised", "1.1. Twice revised"],
      ["## Observation 5", "Revised notes.\n\n## Observation 5"],
      ["Exposure 6.2.", "Exposure 6.2. Revised"], ["6.2. Revised", "6.2. Short"],
      ["Exposure 8.1.", "Exposure 8.1. Revised"], ["Twice revised", "Unchanged"],
      ["Revised notes.\n\n", ""],
    ];
    for (const [i, [from, to]] of edits.entries()) {
      text = text.replace(from, to);
      doc = updateDocument(doc, input(text, String(i + 1)));
      compare(doc, query);
      expect(doc.root).toEqual(parseDocument(doc.input).root);
    }
    compare(retained, query);
  });
});
