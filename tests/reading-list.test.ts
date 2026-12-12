import { expect, it } from "vitest";
import { readingRows } from "../src/ReadingList";
import { Machines } from "../src/remote";
import type { Place } from "../src/reading";

const remote = new Machines({ getItem: () => null, setItem() {} }).snapshot();
const place = (path: string, at: number): Place => ({ path, updated: 100 - at, seen: { at, hash: "first" } });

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
