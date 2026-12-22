import { expect, test } from "vitest";
import { distribution, report, type Sample } from "../bench/engines/summary";

test("timing summaries retain outliers and reject missing or corrupt observations", () => {
  expect(distribution(Array.from({ length: 100 }, (_, i) => 100 - i)))
    .toEqual({ n: 100, median: 50.5, p95: 95, p99: 99, worst: 100 });
  expect(distribution([3, 1, 65])).toEqual({ n: 3, median: 3, p95: 65, p99: 65, worst: 65 });
  for (const bad of [[], [1, NaN], [-1], [Infinity]]) expect(() => distribution(bad)).toThrow();
});

test("first opens and reopens in different browsers and workloads stay separate", () => {
  const one: Sample = { browser: "webkit", version: "1", chapters: 420, round: 0, open: 1, workload: "native",
    timings: { first: 20, complete: 100, openGap: 30, scrollGap: 18, find: 50 } };
  const md = report([one, { ...one, open: 2 }, { ...one, browser: "firefox" }, { ...one, workload: "indexed",
    timings: { first: 18, ready: 150, gap: 32, search: 3, jump: 5, visible: 17 } }]);
  expect(md.match(/native \| find \| 1 \| 50.0/g)).toHaveLength(3);
  expect(md).toContain("webkit 1 | 420 | first | indexed | visible | 1 | 17.0");
  expect(() => report([{ ...one, timings: { first: 18 } }])).toThrow();
});
