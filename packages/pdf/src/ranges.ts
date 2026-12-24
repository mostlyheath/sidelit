import { PDFDataRangeTransport } from "pdfjs-dist/legacy/build/pdf.mjs";

export const rangeChunk = 64 * 1024;

/** One authorized, immutable snapshot. All byte buffers transfer to PDF.js.
 * The adapter owns identity, transport and authorization. Never supply a URL. */
export interface PdfRangeSource {
  size: number;
  initial: Uint8Array;
  read(begin: number, end: number, signal: AbortSignal): Promise<Uint8Array>;
  /** Let PDF.js fetch in the background from open, interleaved with page reads. */
  autoFetch?: boolean;
  /** Delay completion notification (and eager filling when autoFetch is off). */
  finishAfter?: Promise<void>;
  onComplete?: () => void;
}

export class RangeTransport extends PDFDataRangeTransport {
  private readonly controller = new AbortController();
  private readonly queue: Array<[number, number]> = [];
  private running = 0;

  constructor(private readonly source: PdfRangeSource, private readonly failed: () => void) {
    super(source.size, source.initial, true);
  }

  override abort() {
    this.controller.abort();
    this.queue.length = 0;
  }

  override requestDataRange(begin: number, end: number) {
    if (this.controller.signal.aborted) return;
    if (!Number.isSafeInteger(begin) || !Number.isSafeInteger(end) || begin < 0 ||
        begin >= end || end > this.length || begin % rangeChunk ||
        (end !== this.length && end % rangeChunk)) {
      this.failed();
      return;
    }
    this.queue.push([begin, end]);
    this.pump();
  }

  private pump() {
    const { signal } = this.controller;
    while (!signal.aborted && this.running < 2 && this.queue.length) {
      const [begin, end] = this.queue.shift()!;
      this.running++;
      void this.receive(begin, end, signal).then(() => {
        this.running--;
        this.pump();
      }, () => { if (!signal.aborted) this.failed(); });
    }
  }

  private async receive(begin: number, end: number, signal: AbortSignal) {
    const bytes = await this.source.read(begin, end, signal);
    if (signal.aborted) return;
    if (!(bytes instanceof Uint8Array) || bytes.byteLength !== end - begin) throw Error();
    this.onDataRange(begin, bytes);
  }
}
