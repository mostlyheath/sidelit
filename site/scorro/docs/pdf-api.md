Import the rendering API from @sidelit/scorro-pdf and the text-layer styles from @sidelit/scorro-pdf/page.css. See the file picker guide for a working example.

## Session

`openPdf(input)` accepts an authorized Blob or ArrayBuffer and immediately returns a session. The input buffer can be detached. Await `session.document` for a PDF.js `PDFDocumentProxy` and call `session.dispose()` when done, even if loading is pending.

```js
import { openPdf, renderPage } from "@sidelit/scorro-pdf";

async function firstPage(file, host) {
  const session = openPdf(file);
  try {
    const pdf = await session.document;
    const page = await renderPage(pdf, 1, host.clientWidth);
    host.replaceChildren(page.element);
    return () => {
      page.dispose();
      session.dispose();
    };
  } catch (error) {
    session.dispose();
    throw error;
  }
}
```

## Page and errors

`renderPage(pdf, pageNumber, width, zoom = 1)` returns a promise of a frame with `element` and `dispose()`. Width is in CSS pixels. Provide a positive width and zoom. The raster budget is 10 million pixels. The frame may contain just the canvas when no text layer is available.

In a source build from main, rendering a different page requests cleanup of decoded data for the previous page. Older frames remain visible. Returning to an earlier page can require another decode. Dispose each frame when you remove it so the reader can release its canvas. For zoom, mount the replacement before disposing the previous frame.

- `PdfSizeError` indicates an input above 64 MiB. Opening can throw synchronously.
- `PdfReadError` indicates a failure reading the bytes. PDF parsing can also reject with a PDF.js error such as `PasswordException`.
- During cancellation ignore stale results and dispose any late frame. A disposed load may reject with `AbortError`.

## Worker setup

The [source build](/updates/#build-from-source) adds `preparePdf()` for browser file pickers. The published 0.1.0 archive uses `openPdf()` directly. The [file picker example](/pdf/) checks whether preparation is available.

On picker activation, `const pending = preparePdf()` starts one parser worker without reading a document. After selection, `const session = pending.open(file)` gives the session ownership of that worker. The same authorization and size requirements apply.

Call `pending.dispose()` on cancellation, before the next picker and on teardown. An idle worker expires after 30 seconds or on `pagehide`. If the worker failed, expired, was disposed or is already in use, `pending.open(file)` starts a fresh worker. Disposal of the preparation leaves existing sessions alone. Release each page and session separately.

The `@sidelit/scorro-pdf/workers` entry provides `startWorker()` for a dedicated parser and `prepareRenderer()` for optional speculative rendering. The latter can return undefined. Release an unused prepared renderer with `dispose()`. `rendererUrl()` resolves the renderer asset. `pdfLimit` and `rendererLimit` are byte thresholds for the input and worker rendering respectively.

Use `loadPdf({ port, bytes, renderer }, options)` when managing startup yourself. Supply a dedicated parser port, a promise of the complete ArrayBuffer and an optional prepared renderer. Options include file `size`, `onBytes(data, useRenderer)` and `onFailure()`. The result has the same session contract. The 0.1.0 download uses whole files.

## Range input from source

With a [source build](/updates/#build-from-source), a viewer can display a page before the entire PDF arrives. Use `loadPdf({ port, ranges }, { size, onFailure })` with a dedicated worker and one authorized, immutable revision. Supply exactly one of `bytes`, `ranges` or `source`. Use `source` for a promise that resolves to either whole bytes or a range source.

- A `PdfRangeSource` supplies `size`, the first full block as `initial` and an async `read(begin, end, signal)`. The default block is 64 KiB. Native adapters can choose 1 MiB. Send the whole file if it fits in one block. The 64 MiB file limit still applies.
- Check authorization and revision on each read. Return a fresh transferable `Uint8Array` covering exactly the requested bytes, excluding `end`. A request may span several blocks. Honor cancellation.
- Keep the provider available for later page requests. A visible page can precede a transfer failure. Handle rejection of `session.document` and clear any displayed pages on `onFailure`. Dispose the session on close.

See the [range input guide](https://github.com/mostlyheath/sidelit/tree/main/packages/pdf#range-input) for background downloads, completion and adaptive batching.

## Continuous reading

For a custom viewer, get a `PDFPageProxy` with `await pdf.getPage(number)`. `geometry(source, width, zoom, pixels?)` computes the viewport, CSS size, cache key and raster dimensions. Pass that result to `paint(source, size)`. Await `raster` before displaying the canvas. Append `layer` only if the optional `selection` promise resolves true.

Cancel abandoned drawings with `cancel()` and call `releaseCanvas(canvas)` on discarded canvases. `Frames` manages cached frames and work ahead of the current page. Use `take` and `keep` with matching geometry keys, and `clear()` on close. Keep the cache private to one document. For most integrations, [render one page at a time](/pdf/) and let the frame own cleanup.
