# PDF reading benchmarks

This measures the production Sidelit playground and its shared desktop PDF component. Both readers use PDF.js. The [reference](reference/README.md) runs Mozilla’s single-page web component in a minimal React shell with its default neighboring-page work. Its cache, text layer, rounding and surrounding UI differ. See the [results](results/README.md) for the tradeoffs.

## Reproduce

Use Linux, Node 24 or newer, the pinned pnpm and the Playwright Chromium installed by this checkout. Run one timing job at a time on an idle machine.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm bench:pdf
pnpm bench:pdf:compare
```

The first command for PDF builds the production playground. The comparison also builds and smoke tests the reference. Each run replaces `test-results/pdf/results.jsonl` and `report.md`. CI takes one round on generated inputs and archives the JSON lines. It checks behavior, leaves timings visible and avoids hard latency thresholds on shared runners.

To compare with an earlier production playground, put its static build in a separate directory. The first recorded baseline was the published playground at `58e2e82cb7a0ddd6eddd2d170cdd3d443a4e380d`. If the commit is present locally, the following extracts just that build into a fresh directory.

```sh
mkdir -p test-results/pdf
export PDF_BASELINE="$(mktemp -d test-results/pdf/before.XXXXXX)"
git archive 58e2e82cb7a0ddd6eddd2d170cdd3d443a4e380d | tar -x -C "$PDF_BASELINE"
PDF_ROUNDS=3 pnpm bench:pdf:compare
PDF_ROUNDS=1 PDF_FIDELITY=1 pnpm bench:pdf
unset PDF_BASELINE
```

- `PDF_CASES` defaults to `brief,atlas,scans`. These are original, deterministic documents with proper page trees and xrefs. Brief has four pages of selectable prose and charts. Atlas has 320 pages and 1,500 plotted points per page. Scans has eight uncompressed 2048 × 3072 grayscale images with selectable headers and footers. It exercises raster decoding and 48 MiB file reads. It does not exercise OCR.
- `PDF_PAPER` optionally adds the exact 15-page [public research paper](https://arxiv.org/pdf/2611.34147#page=2) used for Figure 1. Set it to an existing local PDF. Set `PDF_CASES=paper` alongside that path to run only the paper. The driver checks its SHA-256 and never downloads or copies the paper. The raw output contains measurements and digests only.
- `PDF_WIDTHS` defaults to `1280,390` for 1280 × 860 at DPR 1 and 390 × 844 at DPR 2. Both use desktop Chromium on the same CPU. This tests responsive layout and raster scale. Physical device and Safari tests are separate.
- `PDF_ROUNDS` defaults to three. Odd rounds run the baseline, reference and candidate in order when present. Even rounds reverse that order. Each combination starts in its own fresh Chromium on loopback.
- `PDF_PAUSE_MS=600` gives the first page a 600 ms reading pause before Next. During the pause the driver records the largest animation frame gap. It also times an immediate turn on the second reopen, where the modules are warm and the new document has no prepared page. CI uses this mode. Omit the variable for the original sequence with no deliberate pause.
- `PDF_RAPID=1` adds two sequences to the first reopen. From page 1 the driver clicks Next three times, then Previous twice to land on page 2. It then clicks Next twice to land on page 4. Each intermediate page number must update within a frame. Settle time runs from the last click to the requested raster and text, while total time includes the preceding clicks at one per animation frame. These sequences run independently of the second reopen’s immediate turn. CI exercises both sequences. Extra navigation can raise peak memory relative to earlier runs.
- `PDF_PROFILE=1` adds diagnostic worker and file-read probes. Timestamps are relative to file selection. The desktop picker also records worker activity before selection as negative times. Parser start records the return of the Worker constructor. Ready records the first PDF.js ready message observed by the page. Both include scheduling delay from the main thread. The optional renderer has separate timestamps. Keep probes off for the primary timing runs.
- `PDF_FIDELITY=1` requires a baseline. This separately checks for blank output and compares dimensions and SHA-256 of every canvas’s full RGBA buffer and every selectable text string at each step. It skips reopens and writes `fidelity.jsonl` and `fidelity.md`. Canvas readback affects scheduling and memory, so these runs supply no performance numbers. Pixel comparisons only cover the baseline and candidate in the same environment.

## What counts

The clock starts at the file input’s change event in an already running app. It includes the lazy module, worker, file read, parse and render. “Draw” is the first animation frame with the requested page’s finished canvas. “Open” and subsequent timings also require the expected text marker, including the final generated record or the expected run count on the public paper. The reference must report completed page and text events at the requested scale. An old stretched canvas cannot finish a zoom measurement. Frame sampling estimates availability in the DOM, without measuring physical display latency.

The script visits page 2, goes back, returns, zooms to 125%, scrolls over 12 animation frames, fits to width and jumps to the last page. It pans horizontally when a short zoomed page fits vertically. It closes, reopens twice with warm modules and fresh workers, and closes again. Input handlers run from inside the page to exclude the Playwright round trip. A frame after readiness is included in the gap observation. Long tasks come from the browser’s long-task observer and can miss work across action boundaries.

For the [second pass](results/lookahead.md) we compared two local production builds. Before editing the viewer, preserve the starting build in a separate directory. Use the same inputs and pause in both runs.

```sh
pnpm exec vite build --config vite.scorro.config.ts --outDir ../test-results/pdf/pass1
# Make the change and then run the comparison.
PDF_PAUSE_MS=600 PDF_BASELINE=test-results/pdf/pass1 pnpm bench:pdf
PDF_PAUSE_MS=600 PDF_BASELINE=test-results/pdf/pass1 PDF_FIDELITY=1 PDF_ROUNDS=1 pnpm bench:pdf
```

The [shared sampler](../renderer-memory.ts) identifies the renderer by a trace marker before timing. Linux VmHWM covers the renderer lifetime including initial load, workers and earlier peaks. Peak minus starting RSS is an estimate. It excludes other processes such as GPU and browser memory. Forced collection happens only after the last close. A live worker after close, excessive residual DOM growth after GC, a missing marker, a page error or an external HTTP request fails the run. Residual RSS alone cannot establish a leak.

For each change check cold open, repeated visits, first visits, zoom, scroll, worst frame gaps and peak memory together. Recheck actual selection alignment and cancellation with `pnpm test:browser scorro-pdf`. Keep test instrumentation in the driver.

## Startup and rapid navigation

For the [third pass](results/turns.md), capture the starting production build from `be8f076` in a separate output directory before editing. Set `PDF_PAPER` as above to include the research paper. Use the same Chromium installation for both builds.

```sh
pnpm exec vite build --config vite.scorro.config.ts --outDir ../test-results/pdf/pass2
# After making the change
export PDF_BASELINE=test-results/pdf/pass2
PDF_RAPID=1 PDF_PAUSE_MS=600 pnpm bench:pdf
PDF_PROFILE=1 PDF_WIDTHS=1280 PDF_ROUNDS=2 PDF_CASES=brief,scans pnpm bench:pdf
PDF_FIDELITY=1 PDF_PAUSE_MS=600 PDF_ROUNDS=1 pnpm bench:pdf
unset PDF_BASELINE
```

Save each report before the next timing command overwrites it. Fidelity checks the original seven actions. The rapid sequences separately check page numbers, raster presence and text. The Chromium tests force a turn during an unfinished drawing and check which canvas actually reaches the reader.

## Desktop picker

Build the previous desktop frontend separately and point PDF_BASELINE at its static output. For a single build omit PDF_BASELINE. Use the same optional PDF_PAPER as above for the research paper.

```sh
pnpm build
PDF_PICKER_MS=350 PDF_WIDTHS=1280 PDF_RAPID=1 PDF_CASES=brief,scans pnpm exec node bench/pdf/run.mjs dist
pnpm exec node bench/pdf/summary.mjs
PDF_PICKER_MS=350 PDF_WIDTHS=1280 PDF_CASES=brief,brotli,atlas,scans PDF_ROUNDS=1 PDF_FIDELITY=1 PDF_BASELINE=test-results/pdf/desktop3 pnpm exec node bench/pdf/run.mjs dist
```

Setting PDF_PICKER_MS selects the desktop Welcome screen with the browser suite’s mocked bridge. The driver clicks Read PDF and waits the specified milliseconds before supplying the file. Zero skips the deliberate wait. The extra clock starts at the button click and includes automation overhead. The selection clock still starts at the file change event. This mode excludes the reference viewer. The optional brotli case encodes the short report’s drawing commands with BrotliDecode.


## First page

Use the production desktop frontend at `dac7d10` in a separate output directory as the baseline. Set PDF_PAPER to the pinned local copy described above. Save the JSON lines after each run before starting the next one.

```sh
export PDF_BASELINE=test-results/pdf/desktop4 PDF_WIDTHS=1280 PDF_PICKER_MS=350
PDF_CASES=brief,scans PDF_ROUNDS=5 pnpm exec node bench/pdf/run.mjs dist
PDF_CASES=brief PDF_PROFILE=1 PDF_ROUNDS=2 pnpm exec node bench/pdf/run.mjs dist
PDF_CASES=brief,brotli,atlas,scans PDF_ROUNDS=1 PDF_FIDELITY=1 pnpm exec node bench/pdf/run.mjs dist
unset PDF_BASELINE PDF_WIDTHS PDF_PICKER_MS
```

The diagnostic pass observes messages in the browser driver. Page request is the first GetPage, drawing request is GetOperatorList and text request is GetTextContent. The drawing worker receives InitializeGraphics and then drawing commands in AppendOperatorList messages. Frame returned is the first RenderFrame message. Attached requires a completed canvas inside the page. Ready still requires the selectable text checks. The probes omit message contents and do not run in the product.

## Embedded fonts

Set `PDF_PAPER` to the same pinned public paper. Run the following separately from viewer timings.

```sh
PDF_ROUNDS=10 pnpm exec node bench/pdf/fonts.mjs
```

Each sample creates a fresh page and PDF.js parser worker in one Chromium browser. It requests only the first page’s text, with no raster, page 2 preparation or drawing worker. The timer starts after PDF.js resolves page 1. The font time includes Type 1 construction. Both are part of text extraction and should never be added together. The probe times synchronous constructors and excludes downloading, worker startup, file reads, digest computation and most browser UI work.

Stock and trial alternate order. The trial uses integer multiplication in two places in the pinned Type 1 reader, in memory only. It requires the exact PDF.js code fragments and the expected 13 font programs, 12 of them Type 1. Each run checks SHA-256 digests of the generated programs and the full text result including positions and styles against the first stock sample. It writes timings and hashes to `test-results/pdf/fonts.json`. The app, installed dependencies and source paper remain unchanged.

In the viewer, `PDF_PROFILE=1` records the first and last font messages, message count and serialized font bytes. Counting stops at the next page request so page 2 preparation cannot inflate page 1 totals. These messages include metadata and system font references. Their elapsed span includes other worker activity. Use the isolated benchmark above for constructor time.

### Font preparation experiment

With PDF_PAPER set, run `PDF_FONT_WARMUP=1 pnpm exec node bench/pdf/fonts.mjs`. The trial opens an original [Type 1 sample](font-sample.ts) in the parser, extracts its alphabet and closes that document before starting the paper. It resets the counters and clears the probe’s font references between documents. The probe normalizes PDF.js document IDs in font names before comparing text and checks each generated font program byte for byte by digest. Preparation time is separate. Results go to `test-results/pdf/font-warmup.json`. Both isolated font trials use the upstream minified parser, independent of the app’s grayscale change.

## Image decoding and rasterization

Keep PDF_PAPER set. Use Linux with GNU patch. The experimental build reverses the shipping backport in a temporary copy, verifies the original worker hash, then applies [the prototype](gray.patch) in memory. The optional control uses the same bundler with the original readable parser. Neither build modifies the app or installed PDF.js. Save results before each new run.

```sh
pnpm preview:bundle
pnpm exec node bench/pdf/replay.mjs --stock
pnpm exec node bench/pdf/gray.mjs
pnpm exec node bench/pdf/gray.mjs --control
export PDF_BASELINE=test-results/pdf/stock-site
export PDF_PICKER_MS=350 PDF_CASES=scans PDF_WIDTHS=1280
PDF_ROUNDS=4 pnpm exec node bench/pdf/run.mjs test-results/pdf/gray
PDF_ROUNDS=8 PDF_CASES=paper pnpm exec node bench/pdf/run.mjs test-results/pdf/gray
PDF_ROUNDS=2 PDF_PROFILE=1 PDF_RASTER=1 pnpm exec node bench/pdf/run.mjs test-results/pdf/gray
PDF_ROUNDS=1 PDF_CASES=brief,brotli,atlas,scans PDF_FIDELITY=1 pnpm exec node bench/pdf/run.mjs test-results/pdf/gray
PDF_PAPER= PDF_BASELINE=test-results/pdf/gray-control PDF_ROUNDS=3 PDF_PROFILE=1 PDF_RASTER=1 pnpm exec node bench/pdf/run.mjs test-results/pdf/gray
unset PDF_PICKER_MS PDF_CASES PDF_WIDTHS PDF_BASELINE
```

PDF_RASTER instruments the built viewer in Playwright. Image creation times PDFImage.createImageData, including conversion and bitmap creation. Worker scaling times CanvasGraphics._scaleImage. Main canvas drawing times synchronous drawImage calls on the UI thread, which can include transferring a finished frame. The drawing worker does not run on files over 8 MiB. The parser worker still produces the bitmap. Totals sum elapsed calls with possible overlap and exclude deferred GPU work. Browser routing and probes can change timings. Keep them out of the primary comparison. The probes send only counts, dimensions and durations.

## Opaque soft masks

[SID-149](https://linear.app/steppe-ai/issue/SID-149/maintain-targeted-pdfjs-performance-improvements-upstream) tracks upstream maintenance. The [experimental patch](opaque.patch) checks every decoded mask sample before letting PDF.js pack RGB and opaque alpha together. It only applies to complete, unscaled 8-bit DeviceRGB images with a matching 8-bit mask and no matte or custom decoding. Both builds use the same Vite settings. The release worker stays unchanged.

Set PDF_PAPER to the pinned public PDF described above. Save each run before the next replaces its output.

```sh
pnpm exec node bench/pdf/gray.mjs --opaque --control
pnpm exec node bench/pdf/gray.mjs --opaque
export PDF_BASELINE=test-results/pdf/opaque-control PDF_PICKER_MS=350 PDF_WIDTHS=1280 PDF_CASES=opaque,transparent
PDF_ROUNDS=4 pnpm exec node bench/pdf/run.mjs test-results/pdf/opaque
cp test-results/pdf/results.jsonl test-results/pdf/opaque.jsonl
PDF_ROUNDS=2 PDF_PROFILE=1 PDF_RASTER=1 pnpm exec node bench/pdf/run.mjs test-results/pdf/opaque
cp test-results/pdf/results.jsonl test-results/pdf/opaque-profile.jsonl
PDF_ROUNDS=1 PDF_WIDTHS=1280,390 PDF_FIDELITY=1 pnpm exec node bench/pdf/run.mjs test-results/pdf/opaque
pnpm exec node bench/pdf/summary.mjs test-results/pdf/opaque.jsonl
pnpm exec node bench/pdf/summary.mjs test-results/pdf/opaque-profile.jsonl
pnpm exec node bench/pdf/summary.mjs test-results/pdf/fidelity.jsonl
unset PDF_BASELINE PDF_PICKER_MS PDF_WIDTHS PDF_CASES
```

The opaque fixture leaves three bytes after the last whole word on page one. The transparent fixture covers a ramp, a single zero at the end of an otherwise opaque mask, inverted decoding and resampling on pages one through four. Fidelity visits all four. The profile counts first-page shortcuts and pools initial opens with two reopens. Mask time includes decoding and checking or writing alpha. Image creation includes that interval and subsequent RGB conversion. Never add the two times together.

## Upstream contribution

The [Mozilla source patch, tests and reproduction guide](upstream/README.md) target a pinned PDF.js revision. The [comparisons](upstream/results.md) separate upstream image replay, browser bitmap creation and page rendering. These builds run independently of Sidelit. Mozilla merged its own [DeviceGray optimization](https://github.com/mozilla/pdf.js/pull/22865) after the pinned 6.5.438 release. The original experiment stays separate from the [production backport](../../patches/pdfjs-dist@6.5.438.patch).

## DeviceGray backport

Compare Mozilla’s original minified 6.5.438 parser to the worker built for Sidelit. Use the [PDF.js fixture checkout](upstream/README.md#reproduction) in `PDFJS` and set `PDF_PAPER` to the local, hash-checked paper described above. The driver loads the same published API for both workers. Vite also changes the minification of the candidate, so changes on pages outside the grayscale path cannot be attributed to the conversion.

```sh
pnpm build
pnpm --dir packages/pdf build
OUT=test-results/pdf/devicegray
mkdir -p "$OUT/control" "$OUT/backport"
cp node_modules/pdfjs-dist/legacy/build/pdf.mjs "$OUT/control/"
cp node_modules/pdfjs-dist/legacy/build/pdf.mjs "$OUT/backport/"
cp node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs "$OUT/control/pdf.worker.mjs"
cp dist/assets/pdf.worker-*.js "$OUT/backport/pdf.worker.mjs"
cmp "$OUT/backport/pdf.worker.mjs" packages/pdf/dist/pdf.worker.min.mjs
PROFILE=1 ROUNDS=6 pnpm exec node bench/pdf/upstream/run.mjs "$OUT/control" "$OUT/backport" "$PDFJS" > "$OUT/profile.jsonl"
CASES=scan,masked,paper,rgb ROUNDS=8 pnpm exec node bench/pdf/upstream/run.mjs "$OUT/control" "$OUT/backport" "$PDFJS" > "$OUT/repeat.jsonl"
```

For the [reader fidelity comparison](results/devicegray-worker-fidelity.jsonl), set `PDF_BASELINE` to a saved production playground with the previous stock parser. Build the candidate with `pnpm scorro:build`, then run `PDF_WIDTHS=1280 PDF_FIDELITY=1 PDF_CASES=scans,plates,opaque,transparent,atlas,paper PDF_ROUNDS=1 pnpm exec node bench/pdf/run.mjs dist-playground`. The [results](../../docs/performance.md#devicegray-worker-backport) cover both the worker and the reader.

## Sustained reading

Use the production desktop frontend with the mocked bridge. Start in a shell without the other PDF benchmark flags. Each run replaces test-results/pdf/sustained.jsonl. Save the raw file between runs.

```sh
pnpm build
export PDF_SUSTAINED=1 PDF_PICKER_MS=350 PDF_PAUSE_MS=350 PDF_ROUNDS=1
PDF_CASES=atlas,scans PDF_WIDTHS=1280,390 pnpm exec node bench/pdf/run.mjs dist
cp test-results/pdf/sustained.jsonl test-results/pdf/standard.jsonl
PDF_CASES=atlas PDF_WIDTHS=1280 PDF_CYCLES=3 pnpm exec node bench/pdf/run.mjs dist
pnpm exec node bench/pdf/sustained-summary.mjs test-results/pdf/standard.jsonl test-results/pdf/sustained.jsonl
unset PDF_SUSTAINED PDF_PICKER_MS PDF_PAUSE_MS PDF_ROUNDS
```

The [route](sustained.mjs) repeats ten sets per cycle. Each set pauses before its first turn, completes ten adjacent turns without further deliberate delays, zooms to 125%, 150% and 200%, fits the page, then jumps to another section. The 320-page vector atlas visits 110 distinct pages. The eight-page scan reverses at the ends. Both finish on page one. PDF_CYCLES repeats the route in the same document. A cycle measures 150 actions plus open and reopen per session. Each action waits for a replacement canvas and the selected page’s final text marker. The driver checks backing pixel counts, worker counts at each jump, worker termination on both closes, and DOM retention after collection.

Checkpoints use Linux renderer RSS and the process high-water mark in MiB. They include worker memory in that process and exclude separate GPU and browser processes. The heap sample covers the page’s JS isolate. The driver waits 500 ms after the last jump, then collects garbage with the document open, and again after closing and after a second open/close. It never forces collection during the route. PDF_PRESSURE=1 optionally signals critical memory pressure in the isolated Chromium process before each collection and waits another 500 ms. Use this only for diagnostics. PDF_BASELINE can compare against a second build. The summary reports each session separately and uses the nearest-rank p95 across its 100 or more turns.

## Short vector paths

The [batching experiment](path-batch.mjs) runs after PDF.js optimizes a rendering chunk. It copies short Float32 paths and their bounds into views of one transferable buffer. The worker still sends each command in the original order. Chunks with fewer than 16 eligible paths or over 256 KiB of eligible data use ordinary transfers. Public operator list requests bypass the experiment.

The [builder](path-worker.mjs) requires the pinned minified worker and checks its SHA-256 and replacement sites. It edits only a disposable copy of the build. The two builds use identical asset names, so run them through the driver in separate browser processes. Never deploy the copy or use it to package Sidelit.

```sh
pnpm preview:bundle
pnpm exec node bench/pdf/replay.mjs --stock
pnpm exec node --test bench/pdf/path-batch.test.mjs
pnpm exec node bench/pdf/path-worker.mjs test-results/pdf/stock-site
pnpm exec node bench/pdf/path-check.mjs test-results/pdf/stock-site
export PDF_PICKER_MS=350 PDF_ROUNDS=1 PDF_BASELINE=test-results/pdf/stock-site
PDF_SUSTAINED=1 PDF_CYCLES=3 PDF_PAUSE_MS=350 PDF_CASES=atlas PDF_WIDTHS=1280 \
  pnpm exec node bench/pdf/run.mjs test-results/pdf/path-worker
pnpm exec node bench/pdf/sustained-summary.mjs
PDF_SUSTAINED=1 PDF_PAUSE_MS=350 PDF_CASES=atlas PDF_WIDTHS=390 \
  pnpm exec node bench/pdf/run.mjs test-results/pdf/path-worker
pnpm exec node bench/pdf/sustained-summary.mjs
PDF_FIDELITY=1 PDF_CASES=brief,brotli,atlas,scans,opaque,transparent \
  pnpm exec node bench/pdf/run.mjs test-results/pdf/path-worker
unset PDF_PICKER_MS PDF_ROUNDS PDF_BASELINE
```

Set PDF_PAPER for the fidelity command to include the seventh input. The [boundary check](path-check.mjs) uses one atlas page to avoid read-ahead. It counts distinct backing buffers in each message to the drawing worker and compares the path operations, coordinates and bounds. Run this separately so the probe cannot affect timing.

The [archived comparison](results/path.md) used separate invocations with the same viewer build for the first two 1280 px pairs. For that order run the desktop timing command without PDF_BASELINE, first against test-results/pdf/path-worker and then against dist, saving the raw file between runs. Repeat once. The third 1280 px pair and the 390 px pair use the commands above to run stock first.

## Direct path allocation

Build both experiments from the same frontend. The second builder extracts the allocator from the [unminified upstream patch](upstream/direct-paths.patch) and adapts the symbols for the pinned 6.x parser. See the [independent upstream measurements](upstream/paths.md) for the source build. Both patched copies stay under test-results.

```sh
pnpm preview:bundle
pnpm exec node bench/pdf/replay.mjs --stock
pnpm exec node bench/pdf/path-worker.mjs test-results/pdf/stock-site
pnpm exec node bench/pdf/path-worker.mjs test-results/pdf/stock-site --direct
pnpm exec node bench/pdf/path-check.mjs test-results/pdf/stock-site --direct
export PDF_PICKER_MS=350 PDF_ROUNDS=1
PDF_BASELINE=test-results/pdf/path-worker PDF_SUSTAINED=1 PDF_CYCLES=3 PDF_PAUSE_MS=350 PDF_CASES=atlas PDF_WIDTHS=1280 \
  pnpm exec node bench/pdf/run.mjs test-results/pdf/path-direct
pnpm exec node bench/pdf/sustained-summary.mjs
PDF_BASELINE=test-results/pdf/stock-site PDF_FIDELITY=1 PDF_CASES=brief,brotli,atlas,scans,opaque,transparent \
  pnpm exec node bench/pdf/run.mjs test-results/pdf/path-direct
unset PDF_PICKER_MS PDF_ROUNDS
```

Include PDF_PAPER in the last comparison for the full seven inputs. Omit PDF_BASELINE from the sustained command to reproduce the standalone direct run.

## Continuous PDF zoom

Build the production playground on the baseline and candidate with the same dependencies. Save the first build before changing the reader. The [recorded comparison](results/continuous.jsonl) uses `c4e8a7b` as the baseline.

```sh
# Baseline
pnpm exec vite build --config vite.scorro.config.ts --outDir ../test-results/pdf/continuous/before
# Candidate
pnpm exec vite build --config vite.scorro.config.ts --outDir ../test-results/pdf/continuous/after
pnpm exec node bench/pdf/continuous.mjs test-results/pdf/continuous/before test-results/pdf/continuous/after
```

[The driver](continuous.mjs) opens the vector atlas and grayscale scans in Chromium at 1280 × 860 (1×) and 390 × 860 (2×). Both builds start with pages 3–7 rendered around page 4. After a warmup, six paired cycles alternate order (override with `PDF_ROUNDS`). Each cycle zooms to 125%, 150%, 200% and back to fit. Times are in milliseconds.

- `steps` measures each click until the first animation frame with the current canvas, a fresh text layer and its end marker.
- `visible` covers all four steps and waits for the next sheet whenever it intersects the viewport before clicking again.
- `warm` extends the same interval until all five sheets have canvases and selectable text again.
- `offscreen` sums the number of additional sheets mounted at the four visible-page checkpoints. This counts mounted regions. Some may still be rendering.

A final untimed cycle compares backing dimensions, full RGBA digests and text for each visible page at each scale. The timings exclude opening the file and physical display latency.

## PDF zoom

The [reader driver](zoom.mjs) compares two desktop production builds with the mock bridge. BEFORE is a saved build with the fit-width cache change and the stock 2D canvas factory. To rebuild that control from these sources, omit the CanvasFactory option in PdfReader and the prepareZoom call for that build only. Leave the fit cache intact. Use the same Vite configuration, dependencies and browser versions for both builds.

```sh
export AFTER=test-results/pdf/zoom-site
pnpm exec vite build --outDir "$AFTER"
pnpm exec node bench/pdf/zoom.mjs "$BEFORE" "$AFTER" >test-results/pdf/reader-zoom.jsonl
pnpm exec node bench/pdf/zoom-summary.mjs test-results/pdf/reader-zoom.jsonl
PDF_BASELINE="$BEFORE" PDF_SUSTAINED=1 PDF_WIDTHS=1280 PDF_PICKER_MS=350 PDF_PAUSE_MS=350 PDF_ROUNDS=1 PDF_CASES=atlas \
  pnpm exec node bench/pdf/run.mjs "$AFTER"
pnpm exec node bench/pdf/sustained-summary.mjs
PDF_BASELINE="$BEFORE" PDF_PICKER_MS=350 PDF_WIDTHS=1280,390 PDF_ROUNDS=1 PDF_FIDELITY=1 PDF_CASES=brief,brotli,atlas,scans,opaque,transparent \
  pnpm exec node bench/pdf/run.mjs "$AFTER"
```

The zoom test uses one dense atlas page in Chromium, Firefox and WebKit. Set PDF_BROWSER to run just one engine and WEBKIT_EXECUTABLE to select a local WebKit launcher. The 1280 and 390 px windows use device scale factors 1 and 2. Each build gets one warmup and ten measured cycles, with order reversed after each pair. Each measurement starts at the button click and ends at the first animation frame with a replacement canvas and the expected selectable text. It does not measure physical display latency. A final untimed cycle compares full RGBA digests and backing dimensions. Every return to fit must use the original canvas. Set PDF_PAPER only for the separate fidelity run to add the public research paper.

For the combined experiment, run `pnpm exec node bench/pdf/path-worker.mjs "$AFTER" --direct` and pass test-results/pdf/path-direct as the second build to the zoom driver. The [upstream comparison](upstream/replay.md) times just the PDF.js render task. It also investigates an alternate worker scheduling change. To test that change in the desktop viewer, run `pnpm exec node bench/pdf/replay.mjs` and then `pnpm exec node bench/pdf/path-worker.mjs test-results/pdf/replay-site --direct --replay`. Compare test-results/pdf/path-direct to test-results/pdf/path-replay using the sustained runner with PDF_ROUNDS=2. The original scheduling comparison predates bitmap transfer and uses 2D output on both sides.

### Retired zoom canvases

Use two desktop builds with bitmap transfer enabled for this comparison. STRONG is the saved build that retained up to two reset canvases per document. To recreate that control in pdf-canvas.ts, use an HTMLCanvasElement array for spare, push the canvas itself after a successful reset and return spare.pop() from takeSpare. AFTER uses weak references for those same two slots. Both use stock PDF.js.

```sh
PDF_ZOOM_MEMORY=1 pnpm exec node bench/pdf/zoom.mjs "$STRONG" "$AFTER" >test-results/pdf/zoom-memory.jsonl
pnpm exec node bench/pdf/zoom-memory-summary.mjs test-results/pdf/zoom-memory.jsonl
PDF_BASELINE="$STRONG" PDF_SUSTAINED=1 PDF_WIDTHS=1280 PDF_PICKER_MS=350 PDF_PAUSE_MS=350 PDF_ROUNDS=2 PDF_CASES=atlas \
  pnpm exec node bench/pdf/run.mjs "$AFTER"
pnpm exec node bench/pdf/sustained-summary.mjs
```

The first command isolates a single atlas page in fresh Linux Chromium processes. Each cycle zooms to 125%, 150% and 200%, then reattaches the original fit canvas. The driver samples renderer RSS 100 ms after each cycle. Only the start, live and closed samples request garbage collection. After the live sample another cycle checks for identical pixels at all four scales. Collection, tracing and memory samples stay outside the latency driver. For ordinary zoom latency and seven-input fidelity, keep using the 2D BEFORE control from the previous section.
