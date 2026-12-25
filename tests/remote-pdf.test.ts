import { invoke } from "@tauri-apps/api/core";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../src/api";
import { hostBlock as block, largePdf, PdfOpening } from "../src/remote-pdf";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

it("paces only single reads filling the first gap during one bounded window", () => {
  vi.useFakeTimers();
  const opening = new PdfOpening();
  opening.receivedChunk(3 * block);
  expect(opening.delay(block, 2 * block)).toBe(0);
  opening.receivedChunk(block);
  opening.receivedChunk(2 * block);
  opening.receivedBatch();
  expect(opening.delay(4 * block, 5 * block)).toBe(32);
  expect(opening.delay(4 * block, 6 * block)).toBe(0);
  expect(opening.delay(7 * block, 8 * block)).toBe(0);
  vi.advanceTimersByTime(110);
  opening.receivedBatch();
  expect(opening.delay(4 * block, 5 * block)).toBe(10);
  vi.advanceTimersByTime(10);
  expect(opening.delay(4 * block, 5 * block)).toBe(0);
});

async function open(size: number, signal: AbortSignal) {
  const frame = new Uint8Array(69 + block);
  frame[0] = 1;
  new DataView(frame.buffer).setUint32(1, size, true);
  frame.fill(97, 5, 69);
  vi.mocked(invoke).mockResolvedValueOnce(1).mockResolvedValueOnce(frame.buffer)
    .mockResolvedValue(new ArrayBuffer(block));
  const source = await api.remotePdf("remote://arthur/home/me/large.pdf", signal);
  if (source instanceof ArrayBuffer) throw Error("Expected ranges");
  expect(source.autoFetch).toBe(true);
  await source.read(block, 3 * block, signal);
  return source;
}

it("cancels a paced read before it can reach the host", async () => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const source = await open(12 * block, controller.signal);
  const pending = source.read(3 * block, 4 * block, new AbortController().signal);
  const rejection = expect(pending).rejects.toMatchObject({ name: "AbortError" });
  controller.abort();
  await vi.advanceTimersByTimeAsync(32);
  await rejection;
  expect(invoke).toHaveBeenLastCalledWith("remote_pdf_cancel", { transfer: 1 });
  expect(invoke).toHaveBeenCalledTimes(5);
});

it("leaves smaller transfers unpaced", async () => {
  vi.useFakeTimers();
  const { signal } = new AbortController();
  const source = await open(largePdf, signal);
  const read = source.read(3 * block, 4 * block, signal);
  expect(vi.getTimerCount()).toBe(0);
  await read;
});
