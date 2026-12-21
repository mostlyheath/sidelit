import { expect, test } from "vitest";
import { parseDocument, sourceRanges } from "@sidelit/scorro";
import { lineMatch } from "../src/scorro/line-match";

test("a workspace result uses the selected source line, even within one paragraph", () => {
  const text = "---\r\ntitle: here\r\n---\r\nhere\r\nagain **here**\r\n\r\n[label](here)";
  const doc = parseDocument({ text, id: "article", revision: "a" });
  const hit = lineMatch(doc, { text: "here", line: 5 })!;
  const start = text.indexOf("here**");
  expect(sourceRanges(doc, hit)).toEqual([{ start, end: start + 4 }]);
  for (const line of [0, 2, 6, 7, 99]) expect(lineMatch(doc, { text: "here", line })).toBeUndefined();
});

test("source search skips hidden syntax and respects escaped text, list gaps and code fences", () => {
  const text = "- &amp; **one**\n- two &amp; end\n\n~~~\n" + "match\n".repeat(5000) + "~~~";
  const doc = parseDocument({ text, id: "long", revision: "a" });
  for (const [line, word] of [[1, "one"], [2, "end"], [5004, "match"]] as const) {
    const hit = lineMatch(doc, { line, text: word })!;
    const start = text.lastIndexOf(word);
    expect(sourceRanges(doc, hit)).toEqual([{ start, end: start + word.length }]);
  }
  expect(lineMatch(doc, { line: 1, text: "amp" })).toBeUndefined();
});
