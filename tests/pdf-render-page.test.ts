// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { renderPage, type PDFDocumentProxy } from "@sidelit/scorro-pdf";

vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => ({
  AnnotationMode: { DISABLE: 0 },
  GlobalWorkerOptions: {},
  PasswordException: class {},
  PDFDataRangeTransport: class {},
  TextLayer: class {
    render() { return Promise.resolve(); }
    cancel() {}
  },
}));

function book() {
  const pages = [1, 2].map(pageNumber => ({
    pageNumber,
    getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale, scale, userUnit: 1 }),
    streamTextContent() {},
    cleanup: vi.fn(),
    render: vi.fn(() => ({ promise: Promise.resolve(), cancel() {} })),
  }));
  const pdf = { getPage: async (n: number) => pages[n - 1] } as unknown as PDFDocumentProxy;
  return { pdf, pages };
}

it("drops decoded data before the next draw and preserves mounted frames and independent documents", async () => {
  const { pdf, pages: [one, two] } = book();
  const other = book();
  const first = await renderPage(pdf, 1, 600);
  document.body.append(first.element);
  const separate = await renderPage(other.pdf, 1, 600);
  expect(one.cleanup).not.toHaveBeenCalled();
  const next = await renderPage(pdf, 2, 600);
  expect(one.cleanup).toHaveBeenCalledBefore(two.render);
  expect(other.pages[0].cleanup).not.toHaveBeenCalled();
  expect(first.element.isConnected).toBe(true);
  const canvas = first.element.querySelector("canvas")!;
  expect(canvas.width).toBe(600);
  const back = await renderPage(pdf, 1, 600);
  first.dispose();
  expect(canvas.width).toBe(0);
  expect(one.cleanup).toHaveBeenCalledOnce();
  next.dispose();
  expect(two.cleanup).toHaveBeenCalledOnce();
  back.dispose();
  back.dispose();
  expect(one.cleanup).toHaveBeenCalledTimes(2);
  separate.dispose();
  expect(other.pages[0].cleanup).toHaveBeenCalledOnce();
});

it("an older in-flight zoom cannot evict the latest frame on failure", async () => {
  const { pdf, pages: [page] } = book();
  const first = await renderPage(pdf, 1, 600);
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((_, fail) => { reject = fail; });
  page.render.mockReturnValueOnce({ promise, cancel() {} });
  const slow = renderPage(pdf, 1, 600, 1.25);
  const zoom = await renderPage(pdf, 1, 600, 1.5);
  first.dispose();
  reject(Error("stale"));
  await expect(slow).rejects.toThrow("stale");
  expect(page.cleanup).not.toHaveBeenCalled();
  zoom.dispose();
  expect(page.cleanup).toHaveBeenCalledOnce();
});

it("releases both the old page and failed draw when navigation rejects", async () => {
  const { pdf, pages: [one, two] } = book();
  const first = await renderPage(pdf, 1, 600);
  two.render.mockReturnValueOnce({ promise: Promise.reject(Error("broken")), cancel() {} });
  await expect(renderPage(pdf, 2, 600)).rejects.toThrow("broken");
  first.dispose();
  expect(one.cleanup).toHaveBeenCalledOnce();
  expect(two.cleanup).toHaveBeenCalledOnce();
});
