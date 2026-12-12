import { afterEach, expect, it, vi } from "vitest";
import { anchorAt, PAUSE, Reading, type Place } from "../src/reading";

const path = "/a.rs";
const remote = "remote://arthur/home/a.rs";
const setup = (entries: Place[] = []) => {
  const say = vi.fn();
  const storeReading = vi.fn(async (_entries: Place[]) => {});
  const reading = new Reading({ loadReading: async () => ({ entries }), storeReading }, say,
    () => ({ text: "disk text", hash: "disk" }));
  return { reading, say, storeReading };
};
afterEach(() => { vi.useRealTimers(); });

it("keeps the fraction within the block", () => {
  expect(anchorAt(5, 5, 20)).toEqual({ block: 5, offset: 250000 });
  expect(anchorAt(0, -5, 0).offset).toBe(0);
  expect(anchorAt(0, 20, 10).offset).toBe(1e6);
});

it("coalesces scrolls and flushes on Quit, keeping remote places in memory alone", async () => {
  vi.useFakeTimers();
  const { reading, storeReading } = setup();
  await reading.load();
  reading.move(path, "source", anchorAt(8, 10, 20));
  await vi.advanceTimersByTimeAsync(PAUSE - 1);
  reading.move(path, "source", anchorAt(9, 10, 20));
  reading.move(remote, "source", anchorAt(3, 0, 20));
  await vi.advanceTimersByTimeAsync(PAUSE - 1);
  expect(storeReading).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(storeReading).toHaveBeenCalledTimes(1);
  expect(storeReading.mock.calls[0][0]).toEqual([{ path, updated: expect.any(Number), source: { block: 9, offset: 500000 } }]);
  expect(reading.anchor(remote, "source")?.block).toBe(3);
  await reading.flush(true);
  expect(storeReading).toHaveBeenCalledTimes(2);
});

it("keeps only the hash of the visible text, even for a draft, and ignores a stale result", async () => {
  const { reading, storeReading } = setup();
  await reading.load();
  await reading.seen(path, "abc", () => true);
  await reading.seen(path, "disk text", () => false);
  await reading.flush();
  expect(storeReading.mock.calls[0][0]).toEqual([{ path, updated: expect.any(Number), seen: {
    at: expect.any(Number), hash: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  } }]);
});

it("keeps writes in order and drops the oldest local place independently of remote ones", async () => {
  const { reading, storeReading } = setup(Array.from({ length: 500 }, (_, i) => ({ path: "/" + i, updated: i })));
  await reading.load();
  let release!: () => void;
  storeReading.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
  reading.move(remote, "edit", anchorAt(1, 0, 1));
  reading.move(path, "edit", anchorAt(2, 0, 1));
  void reading.flush();
  await Promise.resolve();
  reading.move(path, "read", anchorAt(3, 0, 1));
  const done = reading.flush();
  expect(storeReading).toHaveBeenCalledTimes(1);
  release();
  await done;
  const entries = storeReading.mock.calls[1][0];
  expect(entries).toHaveLength(500);
  expect(entries[0]).toMatchObject({ path, edit: { block: 2 }, read: { block: 3 } });
  expect(entries.at(-1)?.path).toBe("/1");
});

it("forgets the selected slot without renumbering the others, including a handoff still being written", async () => {
  const { reading, storeReading } = setup([{ path, updated: 10 }, { path: "/b.md", updated: 5 }]);
  await reading.load();
  const stop = vi.fn();
  reading.watch(path, stop);
  reading.handoff(path);
  expect(stop).toHaveBeenCalledWith(false);
  await reading.forget(path);
  expect(stop).toHaveBeenCalledWith(true);
  expect(reading.index(path)).toBeUndefined();
  expect(reading.index("/b.md")).toBe(1);
  expect(storeReading.mock.calls[0][0]).toEqual([{ path: "/b.md", updated: 5 }]);
  await reading.forget();
  expect(storeReading.mock.calls[1][0]).toEqual([]);
  expect(reading.snapshot()).toEqual([]);
});
