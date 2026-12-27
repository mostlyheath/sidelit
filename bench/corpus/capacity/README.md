# Memory headroom for larger supplements

These are probes of test builds with generated inputs. The engine still accepts at most 4,194,304 UTF-16 units. The bb plugin also checks a 4 MiB byte limit for Markdown. Local PDFs remain limited to 64 MiB. No reader, worker, grant or file limit in a shipped build changes for these tests.

## Markdown

[The runner](run.mjs) changes only the engine's constant in a temporary Vite build of the playground. Each row in the [raw samples](markdown.jsonl) opens a newly written Markdown supplement from disk in a fresh Chromium process, checks the last reference with native browser Find, replaces the document, then runs the DOM and heap retention checks in [reopen.mjs](../reopen.mjs). All blocks remain mounted. No forced collection occurs before teardown. Three runs per size rotate the order. These medians describe one family of prose-heavy papers on a shared Linux host. Timings include host load, file transfer and polling. Treat them as sizing observations.

| Bytes | Ready, ms | Native Find to visible, ms | DOM nodes at ready | Peak at ready, MiB | Peak after Find, MiB | RSS after replacement and collection, MiB |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 4,187,210 | 870 | 1,966 | 141,254 | 222 | 448 | 159 |
| 6,284,438 | 1,212 | 2,792 | 211,762 | 255 | 599 | 162 |
| 8,346,864 | 1,899 | 3,939 | 281,072 | 296 | 783 | 161 |

The Linux renderer high-water mark includes the page, scripts and layout. It excludes other browser processes and GPU memory. Skipping offscreen layout on open hides a large part of the eventual cost. Even at today's limit, [four rapid native searches](../../competitive/results/paper-frames/README.md) can take a renderer past 1 GiB before collection. Use indexed jumps for lookup. A future design needs to bound the number of live blocks and account for how people copy, select, print and use browser Find across unloaded sections.

## PDF

[Four alternating pairs](../../pdf/scans/capacity.jsonl) per fixture use the [scans harness](../../pdf/scans/README.md) with a temporary 100 MiB ceiling and the current renderer on both paths. Opening includes the first page. The route includes eight actions and keeps two frames. The range transport uses 64 KiB blocks and honors grouped requests. The warmup checks identical pixels, text and retained frames across transports.

| Fixture | Input | Open, ms | Route, ms | Peak growth on open, MiB | Absolute peak through close, MiB |
| --- | --- | ---: | ---: | ---: | ---: |
| 96.01 MiB scans | Whole file | 378 | 1,237 | 211 | 405 |
| | Exact ranges | 238 | 1,257 | 130 | 349 |
| 97.23 MiB plates | Whole file | 249 | 612 | 148 | 318 |
| | Exact ranges | 222 | 674 | 73 | 248 |

Exact ranges used less memory in all eight pairs. They read about 7 MiB to show the first page in both files. Navigation slowed, particularly on plates. Ranges merit another test on physical devices with immutable snapshots, concurrent rendering and cancellation.

## Decision and reproduction

Keep the existing ceilings. For a larger input to qualify for another trial, first match or improve today's renderer peaks on equivalent smaller papers, including repeated switching and first native Find. Repeat on lower-memory devices and measure the entire app before treating any figure as a safe device budget. These small synthetic runs cannot establish that budget.

Run from the checkout root with Chromium installed. Use an otherwise idle machine with suitable CPU numbers. Both commands remove their temporary builds on exit.

```sh
taskset -c 2,3 pnpm exec node bench/corpus/capacity/run.mjs > /tmp/markdown.jsonl
pnpm exec node bench/corpus/capacity/summary.mjs /tmp/markdown.jsonl
taskset -c 4,5 pnpm exec node bench/pdf/scans/run.mjs 4 whole,exact --capacity > /tmp/pdf.jsonl
pnpm exec node bench/pdf/scans/summary.mjs /tmp/pdf.jsonl
```
