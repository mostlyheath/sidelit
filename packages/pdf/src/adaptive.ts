import type { PdfRangeSource } from "./ranges.js";
import { pdfLimit } from "./workers.js";

export const rangeChunk = 64 * 1024;
const maxBatch = 16 * rangeChunk;

export function validRange(begin: number, end: number, size: number) {
  return Number.isSafeInteger(begin) && Number.isSafeInteger(end) && begin >= 0 &&
    begin < end && end <= size && begin % rangeChunk === 0 &&
    (end === size || end % rangeChunk === 0);
}

/** Wrap one immutable source for a single PDF.js session. Only the adapter
 * can authenticate a response. Each block is claimed once, including seeds. */
export function adaptiveRanges(source: PdfRangeSource,
    seeds: readonly { start: number; bytes: Uint8Array }[] = []): PdfRangeSource {
  const { size, finishAfter } = source;
  if (!Number.isSafeInteger(size) || size <= rangeChunk || size > pdfLimit ||
      source.initial.byteLength !== rangeChunk || seeds.length > 16) throw Error("Invalid PDF source");
  const seeded = new Map<number, Uint8Array>();
  const blocks: number[] = [];
  for (const { start, bytes } of seeds) {
    if (start <= (blocks.at(-1) ?? 0) || !validRange(start, start + bytes.length, size) ||
        bytes.length !== Math.min(rangeChunk, size - start)) throw Error("Invalid PDF seed");
    blocks.push(start);
    seeded.set(start, bytes);
  }
  const claimed = new Set([0, ...blocks]);
  const ahead = new Map<number, { start: number; data: Promise<Uint8Array> }>();
  let visible = !finishAfter;
  void finishAfter?.then(() => { visible = true; });

  async function readPart(start: number, stop: number, signal: AbortSignal) {
    const part = await source.read(start, stop, signal);
    if (!(part instanceof Uint8Array) || part.byteLength !== stop - start) throw Error("Incomplete PDF range");
    return part;
  }

  return {
    ...source,
    async read(begin, end, signal) {
      // PDF.js may group many consecutive missing chunks into one request.
      signal.throwIfAborted();
      if (!validRange(begin, end, size)) throw Error("Invalid PDF range");
      const bytes = new Uint8Array(end - begin);
      for (let start = begin; start < end;) {
        const chunk = seeded.get(start);
        if (chunk) {
          bytes.set(chunk, start - begin);
          seeded.delete(start);
          start += chunk.length;
          continue;
        }
        const reserved = ahead.get(start);
        if (reserved) {
          const offset = start - reserved.start;
          const data = await reserved.data;
          signal.throwIfAborted();
          bytes.set(data.subarray(offset, offset + rangeChunk), start - begin);
          ahead.delete(start);
          start += rangeChunk;
          continue;
        }
        if (claimed.has(start)) throw Error();
        // PDF.js fills one chunk at a time. Coalesce adjacent unclaimed blocks
        // after paint, or within a known gap before the next page dictionary.
        // Two overlapping page reads may each retain one 1 MiB response.
        const next = blocks.find(offset => offset > start);
        const gap = next !== undefined && next - start <= maxBatch;
        const batch = (visible || gap) && new Set(Array.from(ahead.values(), entry => entry.data)).size < 2;
        const limit = Math.min(batch ? size : end, start + maxBatch);
        let stop = start;
        while (stop < limit && !claimed.has(stop)) {
          claimed.add(stop);
          stop = Math.min(size, stop + rangeChunk);
        }
        const data = readPart(start, stop, signal);
        for (let i = end; i < stop; i += rangeChunk) ahead.set(i, { start, data });
        const part = await data;
        signal.throwIfAborted();
        bytes.set(part.subarray(0, end - start), start - begin);
        start = stop;
      }
      return bytes;
    },
  };
}
