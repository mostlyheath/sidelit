Scorro PDF uses PDF.js to render local files with a canvas and a selectable text layer when available. It works independently of the Markdown engine.

## Install and choose a file

```sh
pnpm add https://scorro.mostlyheath.com/downloads/sidelit-scorro-pdf-0.1.0.tgz
```

In a Vite project, add these elements to `index.html`. Keep the host visible so it has a measurable width.

```html
<label>Open a PDF <input type="file" accept="application/pdf"></label>
<main></main>
<script type="module" src="/main.js"></script>
```

## Render the first page

Save this file as `main.js`. Choose a PDF, select some text, then open a second file.

```js
@pdf/main.js
```

The workspace build can start its parser while the picker is open. The example also works with the 0.1.0 download, which starts the parser on selection. The identity check discards late frames after a file switch. On teardown dispose the pending preparation, active page and session. Your app supplies buttons, scrolling and any note storage.

## Navigate and zoom

Use one-based page numbers through `pdf.numPages`. For a zoom control, pass a multiplier as the fourth argument to `renderPage`. A zoom of 1 fits the width. Keep a small window of pages alive and release each outgoing frame. For concurrent renders within a single session, track a request number as well as the active session.

The [playground](/playground/) prioritizes visible pages during continuous zoom. Your app controls this scheduling when you use the package. The [source build](/updates/#build-from-source) also bundles a newer worker optimization for opaque grayscale scans. See the [zoom and scan measurements](/benchmarks/#pdf-zoom-and-scans).

## File limits

Authorize each input before opening it. The limit is 64 MiB. The package accepts a Blob, including File, or an ArrayBuffer. Copy a buffer with `slice(0)` if you still need it after transfer. Scans may display without selectable text. The package does not perform OCR or handle password prompts. See the [PDF API](/pdf-api/) for worker and error handling.

Decoded images, text and canvases can use much more memory than the file itself. For large remote files, the source build can [request byte ranges](/pdf-api/#range-input-from-source) from your own adapter.
