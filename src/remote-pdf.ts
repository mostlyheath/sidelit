// Bound speculative work during the initial raster of a large host PDF.
// These limits are desktop policy. The host still serves 1 MiB chunks.
export const hostBlock = 1024 * 1024;
export const largePdf = 8 * hostBlock;
export const openingWindow = 120;

export class PdfOpening {
  private readonly received = new Set<number>();
  private next = hostBlock;
  private until = 0;

  receivedChunk(offset: number) {
    this.received.add(offset);
    while (this.received.delete(this.next)) this.next += hostBlock;
  }

  receivedBatch() {
    if (!this.until) this.until = performance.now() + openingWindow;
  }

  // PDF.js fills the next gap a block at a time. It doesn't label speculative
  // reads, so only slow that pattern, and never wait for a paint to unblock it.
  delay(begin: number, end: number) {
    if (begin !== this.next || end - begin > hostBlock) return 0;
    return Math.max(0, Math.min(32, this.until - performance.now()));
  }
}
