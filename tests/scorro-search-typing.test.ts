import { expect, it } from "vitest";
import { findMatches, parseDocument, updateDocument, type ScorroDocument } from "@sidelit/scorro";
import { resumeSearch } from "../packages/engine/src/search-index";

function input(text: string, revision = "0") {
  return { text, revision, id: "typing" };
}

function compare(doc: ScorroDocument, queries: string[], limit = 1000) {
  for (const query of queries) {
    const result = findMatches(doc, query, limit);
    // A separate snapshot for every query bypasses all index reuse.
    expect(result, query).toEqual(findMatches(parseDocument(doc.input), query, limit));
    if (result.matches.length) result.matches[0].block = -1;
  }
}

it("scans each candidate block once and restores the broader set after backspacing", () => {
  const doc = parseDocument(input("Ignored.\n\nTest test.\n\nIgnored.\n\nTesting."));
  findMatches(doc, "te");
  const scanned: number[] = [];
  const miss = (query: string) => resumeSearch(doc, query, 1000, block => {
    scanned.push(block);
    return true;
  }, []);
  expect(miss("ten")).toEqual({ matches: [], truncated: false });
  expect(scanned.splice(0)).toEqual([1, 3]);
  expect(miss("tennis")).toEqual({ matches: [], truncated: false });
  expect(scanned).toEqual([]);
  compare(doc, ["te", "test", "testing", "tes", "test.", "ignored", "t"]);
});

it("rescans overlapping hits, folded characters, nested blocks and literal punctuation", () => {
  const doc = parseDocument(input("aaab Kelvin 😀\n\n- **Kelvin**\n- aaab\n\n| Label |\n| --- |\n| aaaaab |\n| KELVIN 😀 |\n\nC++ (Test)"));
  compare(doc, ["aa", "aab", "aaaab", "aa", "aaa", "k", "ke", "kelvin", "kelvin 😀", "kelv", "c", "c+", "c++", "c++ (test)"]);
  compare(doc, ["\ud83d", "😀", "😀️", "😀", "kelvin \ud83d", "kelvin 😀"]);
});

it("ignores truncated prefixes and preserves complete results after interrupted refinement", () => {
  const doc = parseDocument(input("Plate 2\n\nPlate 2\n\nPlate 3"));
  compare(doc, ["pla"], 1);
  compare(doc, ["plate", "plate 2", "plate 3", "plate"]);
  compare(doc, ["plate 2"], 0);
  compare(doc, ["plate 2", "plate", "plate 3"], 1);
  compare(doc, ["plate 2", "plate", "plate 3"]);
});

it("includes pending blocks and discards stale prefix candidates after structural edits", () => {
  const before = parseDocument(input("# Intro\n\nOther text.\n\nPlate 2."));
  compare(before, ["pla", "plate"]);
  const next = updateDocument(before, input("# Intro\n\nPlate 1.\n\nPlate 2.", "1"));
  expect(next.root.children[0]).toBe(before.root.children[0]);
  compare(next, ["plate 1", "pla", "plate 2"]);
  const more = updateDocument(next, input("# Intro\n\nPlate 1.\n\nPlate 3.\n\nPlate 2.", "2"));
  expect(more.root.children[0]).toBe(before.root.children[0]);
  compare(more, ["plate", "plate 3", "plate 2"]);
  compare(before, ["pla", "plate 1", "plate 2"]);
  compare(next, ["plate", "plate 1", "plate 2"]);
});

it("falls back beyond the hit and candidate budgets without dropping later blocks", () => {
  const doc = parseDocument(input(Array.from({ length: 1301 }, (_, i) => "Result " + i).join("\n\n")));
  compare(doc, ["result", "result 1", "result 10", "result 100", "result 1000", "result 10", "result 101"]);
  compare(doc, ["result", "result 9", "result 99", "result 999"], 1500);
});
