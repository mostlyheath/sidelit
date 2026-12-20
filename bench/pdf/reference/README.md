# PDF.js single-page reference

This benchmark uses the installed `pdfjs-dist` 6.5.438 legacy web component
`PDFSinglePageViewer`. It shows a single page with a selectable text layer and
uses PDF.js's own page views, rendering queue, neighboring-page work and cache.
The comparison measures the two reader implementations around a shared PDF.js
engine. It does not measure the full Firefox viewer or a different PDF parser.

Run from the repository root.

```sh
pnpm exec vite build --config bench/pdf/reference/vite.config.ts
pnpm exec node bench/pdf/reference/smoke.mjs
```

The build writes to `test-results/pdf/reference`. The smoke check serves that
build on loopback port 5267, generates a three-page PDF in Chromium, verifies
dimensions, pixels, text and controls, then closes the server. It collects no
timings. The common benchmark driver includes this build with `PDF_REFERENCE=1`.

## Matching the reader

- A file input triggers a lazy React import. This includes loading the viewer,
  its styles and the worker in the first open. Reopening keeps browser module
  caches. Each new document gets a new viewer and loading task.
- The component receives local bytes only, with a 64 MiB file cap. Both paths
  use the legacy PDF.js build and its minified worker, errors-only logging,
  disabled XFA, worker fetch and WebAssembly, a 24 million
  pixel image limit and a 40 million byte canvas budget. The reference disables
  annotations, editing and automatic links. It installs no scripting manager.
  The reference keeps its original main-thread rendering configuration.
  The second Sidelit pass allows an additional renderer worker up to 8 MiB.
- The raster limit is 10 million pixels and 8,192 pixels per side. The reference
  disables the additional viewport-relative area cap and detail canvas so both
  paths rasterize a full page at the tested zoom levels.
- At 1280 × 860 with device pixel ratio 1 the toolbar is 53 CSS pixels high
  and the pane has 16-pixel insets. At 390 × 844 with ratio 2 the toolbar is
  95 pixels high and the insets are 5 pixels. Fit uses the pane's content width.
  Zoom in moves from 100% to 125% of that width. PDF.js controls its own
  integer rounding. For example, in the mobile smoke case it drew a requested
  475-pixel page at 474 CSS pixels and 948 device pixels.
- The surrounding page is just a file chooser. The playground also retains
  a Markdown reader. Account for this when interpreting absolute memory.
  PDF.js keeps its own selection machinery, localization and default eager
  page initialization. Its native text DOM and raster rounding can differ.

## Driver contract

The input is `input[type=file]`. Controls use the accessible names
`Next page`, `Previous page`, `Page number`, `Zoom in`, `Fit to width`
and `Close PDF`. A page number commits on blur or Enter. Close removes the
dialog, releases the viewer and destroys the loading task.

The visible page lives under `.pdf-scroll[aria-label="Page N"]`. The classes
`.pdf-page` and `.pdf-text` alias PDF.js's native page and text layer.
`dialog.pdf-reader[data-painted="true"]` requires a successful
`pagerendered` event for the visible, completed canvas at its current scale.
`data-ready="true"` additionally requires a successful
`textlayerrendered` event and the visible text layer. The driver independently
checks the expected text and raster. Work completed on a cached page counts
only when that page is attached. A previous canvas stretched during zoom
does not satisfy the new scale.
