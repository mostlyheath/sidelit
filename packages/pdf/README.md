# Scorro PDF

A browser PDF engine extracted from [Sidelit](https://github.com/mostlyheath/sidelit). Open a local file, paint a page to a bounded canvas and select its text. The API is experimental. It uses PDF.js and needs neither React nor a desktop bridge.

## Install in a Vite project

```sh
pnpm add https://mostlyheath.github.io/sidelit/scorro/downloads/sidelit-scorro-pdf-0.1.0.tgz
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
