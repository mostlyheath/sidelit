# A large PDF in a browser file picker

[This consumer](reader.js) uses Scorro PDF's local file API. The default `openPdf(file)` starts a dedicated parser on selection. The optional [preparation](../../../packages/pdf/README.md#preparing-a-file-picker) starts that same worker when the person activates the picker. Both paths wait for an authorized selection to read any document bytes. They share the same parser, complete file read, drawing and selectable text. The production desktop picker already prepares workers separately.

## Workload

The [generated PDF](report.mjs) contains 1,200 pages and 53,221,677 bytes. Each text page has 46 lines of readings. Every 24th page contains a 1024 × 1024 grayscale plate. The grouped variant stores the page dictionaries at the front. The scattered variant places them beside their respective streams. Object numbers and page contents stay the same. Neither input represents every feature of a published paper.

Each fresh browser context loads a built Vite consumer from loopback and clicks a real file input. Playwright supplies the local file after the requested delay. Every open must report the page count, mount the requested raster and selectable end marker for pages 1, 1,199 and 1,200, then remove the page and release all workers. The driver checks for page errors and external requests. A separate untimed pair compares backing dimensions and SHA-256 digests of complete RGBA and selectable text for all three pages in the two modes.

- `picker` measures click to selection, including any preparation, requested delay and automation overhead.
- `document` measures selection through PDF.js document availability. `open` continues through the first animation callback with page 1 mounted. `total` starts at the click and includes the whole picker interval.
- `jump` measures replacing page 1 with page 1,199. `plate` measures replacing page 1,199 with the final plate. Each includes disposal, drawing, text and the next animation callback. These timings estimate DOM availability. Physical display latency is unmeasured.
- `throughJump` adds `open` and `jump` per sample, excluding the intervening marker check. The byte and read counters are cumulative calls to Blob's arrayBuffer method. Chromium reports [renderer peak resident memory](../../renderer-memory.ts) and peak minus pre-click RSS in KiB. This estimate excludes other processes and can include earlier peaks.

## Chromium 159 results

[First run](picker.jsonl) and [independent confirmation](picker-check.jsonl) on shared Linux, two logical CPUs, 350 ms picker pause. Each row compares 12 alternating pairs in milliseconds, default → prepared. The confirmation starts in the opposite order. Each cell is a median except for nearest-rank p90. Treat tails as indicative with 12 pairs.

| Run | Dictionaries | Selection to first page | First page p90 | Click to first page | Jump | Open + jump | Plate |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| First | Grouped | 289 → 172 | 344 → 185 | 656 → 549 | 28 → 40 | 325 → 209 | 50 → 49 |
| First | Scattered | 289 → 196 | 366 → 253 | 655 → 569 | 32 → 35 | 321 → 226 | 46 → 49 |
| Confirmation | Grouped | 273 → 166 | 317 → 197 | 650 → 545 | 32 → 32 | 306 → 198 | 49 → 47 |
| Confirmation | Scattered | 322 → 198 | 458 → 331 | 688 → 582 | 37 → 36 | 352 → 243 | 48 → 50 |

Selection to first page and open plus jump each improved in 47 of 48 pairs. The jump alone took longer on both inputs in the first run and changed little in the confirmation. Peak growth stayed near 107 MiB. The worker starts earlier and consumes resources even if selection is cancelled. Dispose of unused preparations.

[Immediate selection](immediate.jsonl) left little time to overlap startup. Across six alternating pairs per input, median click to first page changed from 404 to 399 ms grouped and 286 to 283 ms scattered. The picker interval itself grew from 18 to 45 ms grouped and 12 to 34 ms scattered. This test supports using preparation where a person spends time choosing a file. Keep `openPdf` for an already available input.

## WebKit 27.2

The [Linux WebKit run](webkit.jsonl) used the same picker delay and six alternating pairs per input. Selection to first page dropped from 666.5 to 391.5 ms grouped and 448 to 313.5 ms scattered. Click to first page dropped from 1,071.5 to 831.5 ms and 834.5 to 722.5 ms. Both measures improved in all 12 pairs. Median jump times changed from 70 to 64 ms and 54 to 49.5 ms. The final plate was slower at the median on both inputs, from 371.5 to 384 ms and 305.5 to 331.5 ms. These are small samples on Playwright WebKit. Device and macOS measurements remain open.

## Range experiment

A [separate six-pair run](range.jsonl) compares the default with reading 64 KiB local Blob ranges on demand, without preparation or a deliberate pause. Grouped first-page reads fell to 268,589 bytes and scattered to 4,069,677 bytes. Median peak renderer growth fell from 107 to 67 MiB grouped and 106 to 73 MiB scattered. However, selection to first page went from 305 to 340 ms and 351 to 382 ms respectively. The distant jump went from 36 to 48 ms grouped and 40 to 35 ms scattered. Opening plus jumping was slower in 10 of 12 pairs. Keep local ranges experimental. Existing authorized remote ranges are unchanged.

## Reproduction

Run from the repository root. Use the same CPU affinity across runs or omit `taskset` where unavailable. The numeric arguments give pairs per input, range chunk size in bytes (zero compares preparation) and picker pause in milliseconds. Redirect stdout to preserve each JSONL file.

```sh
taskset -c 0,1 pnpm exec node bench/pdf/research/run.mjs 12 0 350
taskset -c 0,1 pnpm exec node bench/pdf/research/run.mjs 12 0 350 --reverse
taskset -c 0,1 pnpm exec node bench/pdf/research/run.mjs 6 0 0
taskset -c 0,1 pnpm exec node bench/pdf/research/run.mjs 6 65536 0
taskset -c 0,1 pnpm exec node bench/pdf/research/run.mjs 6 0 350 --webkit
pnpm exec node bench/pdf/research/summary.mjs bench/pdf/research/picker.jsonl
```

Set `WEBKIT_EXECUTABLE` for a local Playwright WebKit launcher when necessary.
