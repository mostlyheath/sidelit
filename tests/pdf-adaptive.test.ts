import { expect, test } from "vitest";
import { adaptiveRanges, rangeChunk as chunk } from "../packages/pdf/src/adaptive";

const initial = new Uint8Array(chunk);
const size = 64 * 1024 * 1024;

test("after first paint, adjacent demand shares a batch and jumps bypass it", async () => {
  const requests: number[][] = [];
  let painted!: () => void;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const source = adaptiveRanges({
    size, initial, finishAfter: new Promise<void>(resolve => { painted = resolve; }),
    async read(start, stop) {
      requests.push([start / chunk, stop / chunk]);
      if (start === 2 * chunk) await held;
      return new Uint8Array(stop - start).fill(start / chunk);
    },
  });
  const { signal } = new AbortController();
  const read = (index: number) => source.read(index * chunk, (index + 1) * chunk, signal);
  await read(1);
  painted();
  await Promise.resolve();
  const first = read(2);
  expect((await read(50))[0]).toBe(50);
  // Both lookahead slots are occupied. Only request the exact third block.
  await read(90);
  release();
  expect((await first)[0]).toBe(2);
  expect((await read(3))[0]).toBe(2);
  expect(requests).toEqual([[1, 2], [2, 18], [50, 66], [90, 91]]);
});

test("abort during a grouped read prevents all subsequent transport calls", async () => {
  const controller = new AbortController();
  const requests: number[] = [];
  const source = adaptiveRanges({
    size, initial,
    async read(start, stop) {
      requests.push(stop - start);
      controller.abort();
      // Even a transport that delivers its last reply after abort must stop.
      return new Uint8Array(stop - start);
    },
  });
  await expect(source.read(chunk, 49 * chunk, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  expect(requests).toEqual([16 * chunk]);
  await expect(source.read(50 * chunk, size, controller.signal)).rejects.toThrow();
  expect(requests).toEqual([16 * chunk]);
});

test("a seeded tail is consumed once and a short transport reply never becomes zero padding", async () => {
  const source = adaptiveRanges({
    size: 3 * chunk + 7, initial, async read() { return new Uint8Array(1); },
  }, [{ start: 3 * chunk, bytes: new Uint8Array(7).fill(42) }]);
  const { signal } = new AbortController();
  expect((await source.read(3 * chunk, source.size, signal))[6]).toBe(42);
  await expect(source.read(3 * chunk, source.size, signal)).rejects.toThrow();
  await expect(source.read(chunk, 2 * chunk, signal)).rejects.toThrow();
});
