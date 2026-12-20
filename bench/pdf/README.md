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
- `PDF_PROFILE=1` adds diagnostic worker and file-read probes. Timestamps and byte counts restart at each file selection. Parser start records the return of the Worker constructor. Ready records the first PDF.js ready message observed by the page. Both include scheduling delay from the main thread. The optional renderer has separate timestamps. Keep probes off for the primary timing runs.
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

Setting PDF_PICKER_MS selects the desktop Welcome screen with the browser suite’s mocked bridge. The driver clicks Read PDF and waits the specified milliseconds before supplying the file. Zero skips the deliberate wait. The extra clock starts at the button click and includes automation overhead. The selection clock still starts at the file change event. This mode excludes the reference viewer and selection-relative startup probes. The optional brotli case encodes the short report’s drawing commands with BrotliDecode.
