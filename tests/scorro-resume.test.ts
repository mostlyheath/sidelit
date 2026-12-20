import { expect, test } from "vitest";
import { parseDocument } from "@sidelit/scorro";
import { locatePlace, savePlace } from "../src/scorro/resume";

const parse = (text: string, revision = "disk:a") => parseDocument({ id: "private", text, revision });
const report = "# Notes\n\nUnique passage with a [link](file.md).\n\nConclusion.";
const doc = parse(report);
const spot = { block: 1, fraction: 0.125 };
const saved = savePlace(doc, spot, true, 7)!;

test("a saved place has no prose and a new appendix never steals the original last page", () => {
  expect(saved).toEqual({ block: 1, total: 3, offset: 125000, character: 7, end: true,
    revision: "disk:a", fingerprint: expect.stringMatching(/^[0-9a-f]{16}$/), unique: true });
  expect(locatePlace(doc, saved)).toEqual({ ...spot, character: 7, end: true });
  const changed = parse("Preface.\n\n" + report + "\n\nAppendix.", "disk:b");
  expect(locatePlace(changed, saved)).toEqual({ block: 2, fraction: 0.125, character: 7, end: false });
  expect(locatePlace(parse(report.replace("file.md", "other.md"), "disk:c"), saved)).toBeUndefined();
});

test("repeated passages in either version and altered source never transfer to a guessed block", () => {
  const twice = report + "\n\n" + report;
  const duplicated = parse(twice, "draft:abc:1");
  const copy = savePlace(duplicated, spot, false)!;
  expect(copy.unique).toBe(false);
  expect(locatePlace(duplicated, copy)).toMatchObject(spot);
  expect(locatePlace(doc, copy)).toBeUndefined();
  expect(locatePlace(duplicated, saved)).toBeUndefined();
  expect(locatePlace(parse("Replacement\n\nUnrelated"), saved)).toBeUndefined();
  expect(locatePlace({ ...doc, partial: true }, saved)).toBeUndefined();
  expect(locatePlace(doc, { ...saved, offset: 1000001 })).toBeUndefined();
  expect(locatePlace(doc, { ...saved, block: 40 })).toBeUndefined();
});

test("returning to the beginning clears a previous position and offsets stay bounded", () => {
  expect(savePlace(doc, { block: 0, fraction: 0 }, false)).toBeUndefined();
  expect(savePlace(doc, { block: 2, fraction: -.025 }, false)?.offset).toBe(0);
  expect(savePlace(doc, { block: 2, fraction: 1.01 }, false)?.offset).toBe(1e6);
  expect(savePlace({ ...doc, partial: true }, spot, false)).toBeUndefined();
});
