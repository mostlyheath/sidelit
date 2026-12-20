import { expect, it } from "vitest";
import { FINDINGS, LAST_REFERENCE, MOVED, REMOVED, REPEATED, scorroReport } from "../bench/scorro-report";
import { READ_LIMIT, sourceReason, TOO_LARGE_TO_READ } from "../src/fidelity";

it("exercises the existing large-file fallback with stable revision cases", () => {
  const first = scorroReport();
  const next = scorroReport(420, true);
  expect(first).toEqual(scorroReport());
  expect(first.length).toBeGreaterThan(READ_LIMIT);
  expect(sourceReason(first)).toBe(TOO_LARGE_TO_READ);
  expect(first.indexOf(LAST_REFERENCE)).toBeGreaterThan(READ_LIMIT);
  expect(first.indexOf(MOVED)).toBeLessThan(first.indexOf("## Observation"));
  expect(next.indexOf(MOVED)).toBeGreaterThan(READ_LIMIT);
  for (const quote of [REMOVED, FINDINGS]) {
    expect(first).toContain(quote);
    expect(next).not.toContain(quote);
  }
  expect(first.split(REPEATED)).toHaveLength(2);
  expect(next.split(REPEATED)).toHaveLength(3);
});
