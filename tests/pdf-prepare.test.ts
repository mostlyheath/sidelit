import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openPdf, PdfSizeError, preparePdf } from "@sidelit/scorro-pdf";
import { pdfLimit } from "@sidelit/scorro-pdf/workers";

// Keep the real ownership and loading paths. The browser benchmark exercises
// PDF.js with real workers, file input, canvas and selectable text.
vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => ({
  PDFWorker: { create: () => ({ destroy() {} }) },
  PDFDataRangeTransport: class {},
  GlobalWorkerOptions: {},
  PasswordException: class {},
  VerbosityLevel: { ERRORS: 0 },
  getDocument: () => ({ promise: Promise.resolve({}), destroy: async () => {} }),
}));

const workers: Parser[] = [];
class Parser {
  onerror?: () => void;
  terminate = vi.fn();
  constructor() { workers.push(this); }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", Object.assign(new EventTarget(), { setTimeout }));
  vi.stubGlobal("Worker", Parser);
  vi.stubGlobal("OffscreenCanvas", undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  workers.length = 0;
});

it("gives one session exclusive ownership and releases it on close", async () => {
  const prepared = preparePdf();
  expect(workers).toHaveLength(1);
  const first = prepared.open(new Blob(["pdf"]));
  prepared.dispose();
  window.dispatchEvent(new Event("pagehide"));
  vi.advanceTimersByTime(31_000);
  expect(workers[0].terminate).not.toHaveBeenCalled();
  const next = prepared.open(new ArrayBuffer(1));
  expect(workers).toHaveLength(2);
  await Promise.all([first.document, next.document]);
  first.dispose();
  await Promise.resolve();
  expect(workers[0].terminate).toHaveBeenCalledOnce();
  expect(workers[1].terminate).not.toHaveBeenCalled();
  next.dispose();
  await Promise.resolve();
  expect(workers[1].terminate).toHaveBeenCalledOnce();
});

it.each(["timeout", "pagehide", "cancel", "error"])("retires an unused parser on %s and allows a later open", async reason => {
  const prepared = preparePdf();
  if (reason === "timeout") vi.advanceTimersByTime(30_000);
  if (reason === "pagehide") window.dispatchEvent(new Event("pagehide"));
  if (reason === "cancel") prepared.dispose();
  if (reason === "error") workers[0].onerror!();
  expect(workers[0].terminate).toHaveBeenCalledOnce();
  prepared.dispose();
  expect(vi.getTimerCount()).toBe(0);
  const session = prepared.open(new ArrayBuffer(1));
  expect(workers).toHaveLength(2);
  session.dispose();
  await expect(session.document).rejects.toMatchObject({ name: "AbortError" });
  expect(workers[0].terminate).toHaveBeenCalledOnce();
  expect(workers[1].terminate).toHaveBeenCalledOnce();
});

it("falls back if speculative worker creation failed", async () => {
  vi.stubGlobal("Worker", class { constructor() { throw Error("Unavailable"); } });
  const pending = preparePdf();
  vi.stubGlobal("Worker", Parser);
  const session = pending.open(new ArrayBuffer(1));
  expect(workers).toHaveLength(1);
  session.dispose();
  await expect(session.document).rejects.toMatchObject({ name: "AbortError" });
  expect(workers[0].terminate).toHaveBeenCalledOnce();
});

it("releases a prepared parser before rejecting an oversized or unreadable selection", () => {
  const read = vi.fn();
  const file = { size: pdfLimit + 1, arrayBuffer: read } as unknown as Blob;
  expect(() => openPdf(file)).toThrow(PdfSizeError);
  expect(() => preparePdf().open(file)).toThrow(PdfSizeError);
  expect(read).not.toHaveBeenCalled();
  expect(workers).toHaveLength(1);
  expect(workers[0].terminate).toHaveBeenCalledOnce();
  read.mockImplementation(() => { throw Error("Read failed"); });
  expect(() => preparePdf().open({ ...file, size: 1 } as Blob)).toThrow("Read failed");
  expect(workers[1].terminate).toHaveBeenCalledOnce();
});
