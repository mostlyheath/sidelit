# First PDF performance pass

Linux x86-64, AMD EPYC-Milan with eight logical CPUs, Chromium 159.0.8154.6, PDF.js 6.5.438. See the [method and reproduction commands](../README.md).

[Raw timings](timings.jsonl) include three rounds per document, width and build. The [tables](report.md) show the median for each workload. “Before” uses the original playground reader from the public build at `58e2e82`. “Reference” is [PDFSinglePageViewer](../reference/README.md). Both Sidelit and the reference load PDF.js on demand. The reference mounts immediately on dynamic import so it avoids the original Sidelit delay.

We alternated those two builds with the first optimized version (“cached”). The last change to decoded page lifetime came from that comparison. We then ran three fresh rounds with that change (“current”) on the same machine. Compare large effects across these runs. A few milliseconds can come from frame alignment or system load. Each cold-open median has just three samples. Warm medians pool six opens.

## What changed

1. In a separate diagnostic pass, the paper waited 316 ms for its first local read. The Suspense fallback delayed mounting the viewer. Mounting on import and launching its module worker in parallel removed that wait without loading PDF resources during Markdown reading.
2. The viewer builds the selectable layer while painting. It can show a page even if text extraction fails. Returning to a small, completed view reattaches both its raster and its text. The viewer keeps at most two such views and skips speculative page draws.
3. We tested 512 KiB local ranges on the 48 MiB raster input. The first page consumed about 9.5 MiB of file reads, but jumps grew slower and the peak advantage largely disappeared with the frame cache. We kept the whole local file read and the existing 64 MiB file limit.
4. The cached version released decoded resources when leaving a page. Zooming after a cached round trip required another image decode. The final version releases the last drawn page’s resources when drawing a different page or closing the reader.

## Recheck

```sh
pnpm exec node bench/pdf/summary.mjs bench/pdf/results/timings.jsonl
pnpm exec node bench/pdf/summary.mjs bench/pdf/results/fidelity.jsonl
```

## Second pass

The [paired table](lookahead.md) and [48 raw sessions](lookahead.jsonl) compare the previous optimized playground with one-page preparation and worker rendering. Both builds had the same pause before the first turn. The Immediate column measures a separate turn on the last reopen. Each session includes the first page, one forward turn, back, return, zoom, fit and a jump to the last page. It cannot establish memory behavior over hundreds of turns.

The [separate reference comparison](reference-paper.jsonl) repeats both kinds of turn for the public paper against PDFSinglePageViewer. The [second fidelity run](prepared-fidelity.jsonl) compares the new output against the previous Sidelit reader. Read the [interpretation](../../../docs/performance.md#pdf-page-preparation-and-frame-gaps) with the raw numbers.

Three experiments informed the memory policy. Giving the 48 MiB scans a second renderer worker increased peak RSS to 460 MiB in an exploratory run. Disabling offscreen canvas support instead reduced peak RSS to 356 MiB but produced a 79 ms frame gap. Using local ranges with a 1 MiB initial read brought the median peak to 417 MiB over two laptop runs. We retained the original scan drawing path. These small trials guided the choice of implementation and are separate from the paired results.

```sh
pnpm exec node bench/pdf/summary.mjs bench/pdf/results/lookahead.jsonl
pnpm exec node bench/pdf/summary.mjs bench/pdf/results/reference-paper.jsonl
pnpm exec node bench/pdf/summary.mjs bench/pdf/results/prepared-fidelity.jsonl
```

## Third pass

[Paired timings](turns.md) and [raw samples](turns.jsonl) compare the production playground at `be8f076` with overlapping startup, early page preparation and reuse of unfinished drawings. The first reopen now includes a reversal and a forward burst. Compare memory within this run because the sequence exercises more pages than the prior experiment.

The [startup profile](worker-startup.md) and its [samples](worker-startup.jsonl) separate file and worker events using driver-side probes. The [fidelity samples](turns-fidelity.jsonl) cover the original seven actions. These two experiments are separate from the timing comparison. See [reproduction instructions](../README.md#startup-and-rapid-navigation) and the [results by action](../../../docs/performance.md#pdf-worker-startup-and-rapid-turns).

```sh
pnpm exec node bench/pdf/summary.mjs bench/pdf/results/turns.jsonl
pnpm exec node bench/pdf/summary.mjs bench/pdf/results/worker-startup.jsonl
pnpm exec node bench/pdf/summary.mjs bench/pdf/results/turns-fidelity.jsonl
```

## Desktop picker

[Timings](picker.jsonl) and [medians](picker.md) compare the third pass to starting PDF.js during file choice. The desktop production frontend ran against the mocked bridge with a 350 ms chooser wait. All 35 [canvas and text comparisons](picker-fidelity.jsonl) matched the third pass. The Brotli and Flate short reports also matched each other across all seven views. Fidelity sessions ran separately from the timing series.
