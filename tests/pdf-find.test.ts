import { expect, it } from "vitest";
import { findRuns } from "../src/scorro/PdfNavigation";

function find(text: string, query: string) {
  return findRuns([{ str: text, hasEOL: false }], query, 2, 1000).matches;
}

it("matches both Greek sigma forms, even across PDF runs", () => {
  expect(find("ΟΣ", "ΟΣ")).toEqual([{ page: 2, start: 0, end: 2 }]);
  expect(find("λογος", "λογοσ")).toEqual([{ page: 2, start: 0, end: 5 }]);
  const runs = [{ str: "ΛΟΓΟ", hasEOL: false }, { str: "Σ", hasEOL: false }];
  expect(findRuns(runs, "λογος", 2, 1).matches).toEqual([{ page: 2, start: 0, end: 5 }]);
});

it("maps a partial case expansion back to the entire original character", () => {
  expect(find("İstanbul", "i")).toEqual([{ page: 2, start: 0, end: 1 }]);
  expect(find("📖İİ", "i")).toEqual([
    { page: 2, start: 2, end: 3 },
    { page: 2, start: 3, end: 4 },
  ]);
  expect(find("İstanbul", "stanbul")).toEqual([{ page: 2, start: 1, end: 8 }]);
  expect(findRuns([{ str: "Aİ", hasEOL: true }], "ai", 2, 1).matches).toEqual([{ page: 2, start: 0, end: 2 }]);
});

it("preserves literal matching and UTF-16 offsets through line breaks and collapsed spaces", () => {
  const runs = [{ str: "📖A.B", hasEOL: true }, { str: "  C   D", hasEOL: false }];
  expect(findRuns(runs, " a.b   c\nd ", 1, 1).matches).toEqual([{ page: 1, start: 2, end: 12 }]);
  expect(find("a+b axb a.b", "a.b")).toEqual([{ page: 2, start: 8, end: 11 }]);
  expect(find("A📖", "📖")).toEqual([{ page: 2, start: 1, end: 3 }]);
  expect(findRuns(runs, " ", 1, 1).matches).toEqual([]);
  expect(findRuns(runs, "A", 1, 0).matches).toEqual([]);
});
