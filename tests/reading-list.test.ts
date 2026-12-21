import { expect, it } from "vitest";
import { readingLabels, readingRows } from "../src/ReadingList";
import { Machines } from "../src/remote";
import type { Place } from "../src/reading";

const remote = new Machines({ getItem: () => null, setItem() {} }).snapshot();
const place = (path: string, at: number): Place => ({ path, updated: 100 - at, seen: { at, hash: "first" } });

it("distinguishes identical titles within one machine and preserves identifiers and machine labels", () => {
  const paths = ["/work/a/docs/plan.md", "/work/b/docs/plan.md", "/work/b/docs/plan.pdf",
    "remote://arthur/work/docs/plan.md", "/work/GPT-4.md", "/work/2401.12345.pdf", "/work/guide.ts"];
  const labels = readingLabels(paths.map(path => ({ path, at: 0, state: "Read" })));
  expect([...labels.values()].map(label => label.title)).toEqual([
    "a/docs/plan.md", "b/docs/plan.md", "b/docs/plan.pdf", "Plan", "GPT-4", "2401.12345", "guide.ts",
  ]);
  expect(labels.get(paths[3])).toMatchObject({ machine: "arthur", location: "/work/docs/plan.md on arthur" });
});

it("orders by last read or handoff, never last scroll, and only calls a known difference Changed", () => {
  const places = [place("/old", 1), { ...place("/new", 2), handed: 4 }, place("/latest", 3), { path: "/scroll", updated: 5 }];
  const rows = readingRows(places, [], new Set(["/new", "/latest"]), remote, []);
  expect(rows.map(r => [r.path, r.state])).toEqual([["/new", "Unread"], ["/latest", "Changed"], ["/old", "Read"]]);
});

it("only includes machines the switcher lists and folds waiting and read into one row", () => {
  const path = "remote://arthur/home/report.md";
  const waiting = [{ machine: "arthur", entry: { id: "1", path, at: 1, walk: false }, away: true }];
  expect(readingRows([place(path, 500)], [], new Set(), remote, waiting)).toEqual([]);
  const connected = { ...remote, remembered: ["arthur"] };
  expect(readingRows([place(path, 500)], [], new Set(), connected, waiting))
    .toEqual([{ path, at: 1000, state: "Unread", waiting: waiting[0], away: true }]);
  expect(readingRows([place(path, 2000)], [], new Set(), connected, waiting))
    .toEqual([{ path, at: 2000, state: "Read", away: true }]);
});
