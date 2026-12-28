# Scorro PDF

A browser PDF engine extracted from [Sidelit](https://github.com/mostlyheath/sidelit). Open a local file, paint a page to a bounded canvas and select its text. The API is experimental. It uses PDF.js and needs neither React nor a desktop bridge.

## Install in a Vite project

```sh
pnpm add https://scorro.mostlyheath.com/downloads/sidelit-scorro-pdf-0.1.0.tgz
```

```js
import "@sidelit/scorro-pdf/page.css";
import { openPdf, renderPage } from "@sidelit/scorro-pdf";

async function showFirstPage(file, container) {
  const session = openPdf(file);
  try {
    const pdf = await session.document;
    const page = await renderPage(pdf, 1, container.clientWidth);
    container.replaceChildren(page.element);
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

[Try the file picker example](https://github.com/mostlyheath/sidelit/tree/main/examples/scorro/pdf). Serve all assets from the Vite build. Workers require a browser with module worker support and permission to start same-origin workers.

## Ownership

- `openPdf(blobOrArrayBuffer)` returns a session immediately. Authorize the file in your application before handing it over. An ArrayBuffer can be transferred and detached. Pass a copy if you still need the original bytes. The limit is 64 MiB. Password prompts, scripting, form actions, XFA and auxiliary asset downloads are outside this API.
- Await `session.document` for a PDF.js document. Use `pdf.numPages` and one-based page numbers. `renderPage(pdf, number, width, zoom = 1)` fits to a positive CSS width before zoom. The selected raster is bounded to 10 million pixels. A page without a usable text layer still displays its image.
- Release each page with `page.dispose()` and the session with `session.dispose()`, including on cancellation. Reject stale page results in your UI. Keep only a small window of visible pages. Sidelit uses the lower-level `Frames`, `geometry`, `paint` and `loadPdf` APIs for continuous reading and speculative rendering. The optional `/workers` entry point prepares workers before the rest of the engine loads.
- Your application provides scrolling, controls, file access, navigation and annotation storage. No documents are sent to a service.

Scorro PDF is [MIT licensed](LICENSE). Keep the [Apache 2.0 PDF.js notice](licenses/PDF.js-LICENSE.txt) and worker notices with distributed builds.

## Scanned pages

The packaged parser includes a backport of [Mozilla's DeviceGray conversion](https://github.com/mozilla/pdf.js/pull/22865) to PDF.js 6.5.438. It expands opaque 8-bit grayscale samples directly to RGBA when the worker can produce a bitmap. The package includes the worker. Consumers need no custom pnpm configuration.

In the workspace build, `renderPage` asks PDF.js to release the previous page’s decoded resources before drawing a different page in the same document. The visible canvas and selectable text remain intact until you dispose the frame. Same-page zoom can reuse the decoded page. Rendering an older page again can require decoding it again, even if you kept its canvas. PDF.js defers cleanup during an active draw.

Limit simultaneous draws and dispose offscreen frames. The 64 MiB input limit and 10 million pixel raster budget do not cap total process memory. In the [scan study](../../bench/pdf/scans/README.md), a 60 MiB file with two mounted pages reached a median 359 MiB Chromium renderer peak. Browser and GPU processes use additional memory.

## Preparing a file picker

The workspace build adds `preparePdf()`. The published 0.1.0 archive still uses `openPdf()`. The [file picker example](../../examples/scorro/pdf/main.js) supports both.

Call `const pending = preparePdf()` when the user activates the picker. This starts one dedicated parser worker without requesting a file or reading bytes. After selection, call `const session = pending.open(file)` with the authorized file. The session takes ownership of that worker and has the same lifetime and size limit as an `openPdf` session.

Call `pending.dispose()` on cancellation, before starting another picker, and on teardown. Unused workers also expire after 30 seconds or on `pagehide`. A later `pending.open(file)` starts a fresh worker if the first one failed, expired, was discarded or already belongs to a session. Disposing the preparation leaves claimed sessions alone. Always dispose each page and session separately.

See the [large PDF benchmark](../../bench/pdf/research/README.md) for timing from picker activation, selection and a distant page jump.

## Range input

In this checkout, `loadPdf({ port, ranges }, { size, onFailure })` accepts a `PdfRangeSource` in place of `bytes`. Supply a dedicated parser worker and a single authorized revision larger than `rangeChunk` (64 KiB) and at most 64 MiB. Use whole bytes for smaller files. When the adapter learns the size only after its first request, pass `source` as a promise resolving to an ArrayBuffer or a PdfRangeSource. Supply only one input.

- Provide `size` and one full block as `initial`. The default is 64 KiB. Native sources can set `chunkSize` to 1048576 for files larger than 1 MiB. Keep `adaptiveRanges` on its default 64 KiB blocks. Return a fresh transferable Uint8Array for each `read(begin, end, signal)`. The end is exclusive. Reads can span several aligned chunks and the final chunk may be short.
- Keep credentials and paths in the adapter. Verify identity, offsets and length before returning bytes. Honor cancellation. Call `dispose()` on close and clear the view on failure, including failures after opening.
- By default the provider must remain available for later reads. For a delayed whole download, resolve `finishAfter` when the provider should fetch every missing range.
- Use `autoFetch: true` to let PDF.js interleave page requests with incremental background reads from open. The worker reports completion through `getDownloadInfo()` without copying the whole file back to the UI. In this mode `finishAfter` only delays the completion notification. A temporary provider may shut down when `onComplete` fires. See the [Tern adapter](../../extensions/scorro/pdf.tsx).

### Adaptive batching

Use `adaptiveRanges(source, seeds)` with one authorized immutable source per viewer. Each optional seed supplies `start` and `bytes` for an aligned block after the initial block. Pass up to 16 seeds in ascending order. The adapter validates ownership and revision on each transport request.

Before `finishAfter` resolves, the wrapper fetches requested bytes and can fill short gaps up to a seeded block. Afterward, or immediately if no promise was supplied, it can fetch contiguous runs of up to 1 MiB. It retains lookahead from at most two batches. Reads use the viewer’s abort signal and stop between batches even when a transport delivers late bytes.

For a whole-file `bytes` promise, pass `cancelRead` to release pending transport work on disposal. The callback should be safe to call after the promise settles.
