import { expect, test } from "vitest";
import { blockText, findMatches, matchTarget, parseDocument, validMatch } from "@sidelit/scorro";

const doc = parseDocument({ id: "table", revision: "1",
  text: "A **title**.\r\n\r\n| Name | Reading |\r\n| --- | --- |\r\n| 🌙 | **42** |\r\n| Sun | 42 |" });

test("a renderer can locate duplicate hits in different cells without mounting anything", () => {
  const [first, last] = findMatches(doc, "42").matches;
  expect(matchTarget(doc, first)).toEqual({ text: "42", start: 0, end: 2, cell: { row: 1, col: 1 } });
  expect(matchTarget(doc, last)).toEqual({ text: "42", start: 0, end: 2, cell: { row: 2, col: 1 } });
  const across = findMatches(doc, "🌙\n42").matches[0];
  expect(validMatch(doc, across)).toBe(true);
  expect(matchTarget(doc, across)).toBeUndefined();
  const separator = blockText(doc, 1).indexOf("\n");
  expect(matchTarget(doc, { block: 1, start: separator, end: separator + 1 })).toBeUndefined();
});

test("match coordinates belong to a complete revision and use UTF-16 offsets", () => {
  const hit = { block: 0, start: 2, end: 7, id: "table", revision: "1" };
  expect(matchTarget(doc, hit)).toEqual({ text: "A title.", start: 2, end: 7 });
  expect(matchTarget({ ...doc, partial: true }, hit)).toBeUndefined();
  for (const change of [{ revision: "2" }, { id: "other" }, { revision: undefined }, { start: -1 },
    { block: 2 }, { block: 0.5 }, { start: 2.5 }, { end: 2 }, { end: 12 }, { end: NaN }]) {
    expect(matchTarget(doc, { ...hit, ...change })).toBeUndefined();
  }
});
