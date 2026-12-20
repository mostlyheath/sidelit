import { expect, test } from "vitest";
import { parseDocument, readAnchor } from "@sidelit/scorro";
import { captureBookmark, locateBookmarks } from "../src/scorro/bookmarks";

const documentFor = (text: string, revision = "disk:v1") => parseDocument({ text, revision, id: "one" });

test("bookmarks keep the fraction of a verified block and sort by the new document order", () => {
  const doc = documentFor("## Notes\n\nBefore\n\nAfter");
  const before = captureBookmark(doc, { block: 1, fraction: .19550034 })!;
  const after = captureBookmark(doc, { block: 2, fraction: -.25 })!;
  expect(before.offset).toBe(195500);
  expect(after.offset).toBe(0);
  const revised = documentFor("## Notes\n\nPreface\n\nAfter\n\nBefore", "disk:v2");
  const saved = [before, after];
  expect(locateBookmarks(revised, saved)).toEqual([
    { item: after, spot: { block: 2, fraction: 0 } },
    { item: before, spot: { block: 3, fraction: .1955 } },
  ]);
  expect(saved).toEqual([before, after]);
});

test("a lost, repeated or edited passage keeps the original quote without a destination", () => {
  const text = "The calibration result was 123 volts.";
  const item = captureBookmark(documentFor(text), { block: 0, fraction: 0 })!;
  for (const changed of ["Different content", text + "\n\n" + text, text.replace("123", "900")]) {
    expect(locateBookmarks(documentFor(changed, "disk:v2"), [item])).toEqual([{ item }]);
  }
  expect(item.passage.quote).toBe(text);
});

test("bookmarks on multi-screen blocks keep bounded Unicode evidence near the reading place", () => {
  const long = Array.from({ length: 1800 }, (_, i) => "word" + i + "🍒").join(" ");
  const doc = documentFor(long);
  const item = captureBookmark(doc, { block: 0, fraction: .65 })!;
  const { passage } = item;
  expect(passage.quote.length).toBeLessThanOrEqual(226);
  expect(passage.match.start).toBeLessThan(long.length * .65);
  expect(passage.match.end).toBeGreaterThan(long.length * .65);
  expect(decodeURIComponent(encodeURIComponent(passage.quote))).toBe(passage.quote);
  expect(readAnchor(passage).status).toBe("ok");
  expect(locateBookmarks(doc, [item])[0].spot).toEqual({ block: 0, fraction: .65 });
  const prefix = "New text ".repeat(2000);
  const relocated = locateBookmarks(documentFor(prefix + long, "disk:v2"), [item]);
  expect(relocated[0].spot?.fraction).toBeCloseTo((prefix.length + long.length * .65) / (prefix.length + long.length), 4);
});

test("a bookmark never splits a formula or invents a location for unmappable content", () => {
  const formula = "x+".repeat(130) + "y";
  const doc = documentFor("$$\n" + formula + "\n$$\n\n---");
  const item = captureBookmark(doc, { block: 0, fraction: 0 });
  expect(item?.passage.quote).toBe(formula);
  expect(captureBookmark(doc, { block: 1, fraction: .3 })).toBeUndefined();
  expect(captureBookmark(doc, { block: 5, fraction: .3 })).toBeUndefined();
  expect(captureBookmark(doc, { block: 0, fraction: NaN })).toBeUndefined();
  expect(captureBookmark({ ...doc, partial: true }, { block: 0, fraction: .3 })).toBeUndefined();
});
