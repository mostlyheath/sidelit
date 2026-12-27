# Scanned PDFs near the local file limit

A standalone Vite consumer of Scorro PDF renders a synthetic 60.01 MiB paper with ten 2048 × 3072 grayscale scans and a 58.34 MiB paper with sixty 1024 × 1024 compressed plates. Each page has a distinct selectable record marker. There is no OCR. Both use the existing [fixture generator](../fixtures.mjs). The local file and 64 MiB limit stay in place. No user files, remote documents or external requests enter this study.

## Keeping decoded pages bounded

The workspace `renderPage` requests cleanup of the previous page’s decoded resources before drawing a different page in the same document. This keeps the last page available for zoom. Older canvases and text layers can remain visible. Disposing an older frame no longer evicts the current zoom. PDF.js defers cleanup while drawing, so simultaneous draws can still overlap. Returning to an earlier page can require another decode.

[Ten alternating Chromium pairs per fixture](limited.jsonl) compare the original whole-file path to this change with the same readers and assets. Figures are medians, with nearest-rank p90 in parentheses. Peak growth is in MiB above the pre-picker renderer RSS.

| Fixture | Mode | Selection to page 1, ms | First distant jump, ms | 8 actions, ms | Peak growth through jump | Peak growth through close |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Scans | Original | 302 (334) | 135 (159) | 1193 (1302) | 269 (301) | 303 (324) |
| Scans | Limited | 302 (333) | 131 (150) | 1156 (1297) | 221 (253) | 256 (279) |
| Plates | Original | 211 (293) | 56 (81) | 562 (698) | 161 (163) | 182 (183) |
| Plates | Limited | 203 (313) | 46 (69) | 557 (692) | 154 (155) | 175 (178) |

Peak growth fell in all 20 pairs. The absolute renderer peak on scans fell from 407 to 359 MiB and on plates from 287 to 279 MiB. Closed RSS remained around 29 and 31 MiB above start, respectively. Median picker activation through first page was 684 ms in both scan modes, 604 and 585 ms on plates. The route finished faster in only 4/10 scan and 6/10 plate pairs. Treat this as a memory saving. The fixture set, shared host and small samples limit timing conclusions.

## Zoom and disposal order

Two additional sets of six alternating pairs show the effect of retiring a finished frame during zoom. Each visit to page one and the last page fits to width, then zooms to 125% and 150%. The zoom sum excludes opening and the distant jump.

With [one mounted frame](single.jsonl), the app disposes each old zoom when its replacement is ready. Previously this also dropped the new frame’s shared decoded page. All 12 pairs had lower four-zoom sums and peak growth after the change. On scans the median zoom sum fell from 319 to 182 ms (p90 from 455 to 234), peak growth from 235 to 205 MiB and full route from 732 to 560 ms. On plates the median zoom sum fell from 149 to 122 ms and peak growth from 163 to 148 MiB. The plate route median fell from 367 to 337 ms but p90 rose from 384 to 482 ms including an opening outlier. At six rounds p90 is the slowest sample.

With [two retained frames](zoom.jsonl), the original renderer already gets both zooms before the first disposal. The median four-zoom sum changed from 226 to 237 ms on scans and 170 to 156 ms on plates. Scan route p90 rose from 778 to 943 ms, including opening p90 of 411 and 432 ms. Peak growth changed by less than 1 MiB. This sample shows no consistent advantage.

## Reading less of the file

[Four balanced rounds](ranges.jsonl) compare local Blob access using the original renderer. The 64 KiB mode honors PDF.js grouped requests directly. Adaptive mode adds up to 1 MiB lookahead with two outstanding batches. Aligned mode sets the native PDF.js block size to 1 MiB. All use the same dedicated prepared parser and immutable local file. Medians follow.

| Fixture | Mode | MiB read on open / after route | Open, ms | Jump, ms | 8 actions, ms | Peak growth on open / through close, MiB |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Scans | Whole | 60.01 / 60.01 | 225 | 120 | 1010 | 175 / 302 |
| Scans | Exact | 6.57 / 42.20 | 219 | 126 | 1135 | 129 / 292 |
| Scans | Adaptive | 8.45 / 42.20 | 217 | 160 | 1223 | 138 / 322 |
| Scans | Aligned | 15.01 / 45.01 | 249 | 154 | 1279 | 145 / 292 |
| Plates | Whole | 58.34 / 58.34 | 146 | 47 | 469 | 112 / 183 |
| Plates | Exact | 4.71 / 10.15 | 146 | 48 | 501 | 66 / 135 |
| Plates | Adaptive | 6.52 / 10.15 | 175 | 53 | 559 | 73 / 146 |
| Plates | Aligned | 58.34 / 58.34 | 265 | 49 | 596 | 125 / 200 |

Exact ranges save about 46 MiB at first paint but cost time over the route. The plate dictionaries are scattered and 1 MiB alignment ends up reading the entire fixture by first paint. Local whole-file opening remains the default. Transport latency, layout and access patterns may favor other choices for immutable remote snapshots. Compare paired modes within a run because host load varied between studies.

## Reproduction

Run from the repository root with dependencies, Chromium and the Git history containing dc6b3da available. Vite loads that revision’s original PDF entry point as a second module alongside the working tree version. Both use the same PDF.js dependency and worker asset. `whole` uses the original renderer and `limited` uses the workspace renderer. The [pilot](pilot.jsonl) used the old renderer and called cleanup on the previous page in the consumer before switching. It is independent of the confirmation runs.

```sh
taskset -c 0,1 pnpm exec node bench/pdf/scans/run.mjs 4 > /tmp/ranges.jsonl
taskset -c 0,1 pnpm exec node bench/pdf/scans/run.mjs 3 whole,release > /tmp/pilot.jsonl
taskset -c 0,1 pnpm exec node bench/pdf/scans/run.mjs 10 whole,limited > /tmp/limited.jsonl
taskset -c 0,1 pnpm exec node bench/pdf/scans/run.mjs 6 limited,whole --zoom > /tmp/zoom.jsonl
taskset -c 0,1 pnpm exec node bench/pdf/scans/run.mjs 6 whole,limited --zoom --single > /tmp/single.jsonl
taskset -c 0,1 pnpm exec node bench/pdf/scans/summary.mjs /tmp/limited.jsonl
taskset -c 0,1 pnpm exec node bench/pdf/scans/run.mjs 0 whole,limited,exact,adaptive,aligned
taskset -c 0,1 pnpm exec node bench/pdf/scans/run.mjs 0 whole,limited --zoom
taskset -c 0,1 pnpm exec node bench/pdf/scans/run.mjs 0 whole,limited --webkit
taskset -c 0,1 pnpm exec node bench/pdf/scans/run.mjs 0 whole,limited --webkit --zoom
```

Each trial starts in a fresh context in a shared Linux headless browser on two CPUs. The parser starts at file picker activation. Playwright waits 350 ms before selection. The reader uses `loadPdf` with the same explicit verified size in all modes. No bytes are requested until the change event. The measured interval ends at the first animation frame after a complete 760 CSS pixel wide raster and text layer are installed. This measures DOM readiness at DPR 1. It excludes physical display latency. Route time sums actions, excluding instrumentation between them. Each jump is an explicit page request, with immediate turns and no deliberate reading pauses. The route visits 1, 2, penultimate, last, middle, middle + 1, 3 and 1. Both the current and previous frame stay mounted until their replacements are ready. A third canvas can exist during drawing.

The driver verifies the requested page marker and active raster each time, empty host and worker retirement after closing. An untimed pass before each series checks full RGBA and selectable text SHA-256 digests and dimensions against the control. Zero rounds runs just this pass. The separate [fidelity results](fidelity.jsonl) hash the combined checks and verify the scan interior and retained frame after replacement. Digests matched within each engine and route in Chromium 159 and Playwright WebKit 27.2. Set WEBKIT_EXECUTABLE if a local launcher is required. No native macOS or device testing is implied.

Memory is the Chromium renderer process RSS and high-water mark from Linux /proc, including its workers, excluding browser and GPU processes. The driver samples each action after timing. It forces collection only after session disposal and worker retirement. Growth subtracts the initial RSS before picker activation. The 64 MiB input cap and 10 million output pixels per canvas are separate from decoded resources, browser memory and total process usage. These measurements cannot establish a universal safe file size. Keep the current limits.
