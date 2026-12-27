# Rust and WebAssembly parser trial

The [bb and Tern integration](../../extensions/scorro/README.md#markdown-parsing-and-refresh) uses the shared Rust crate and decoder with a bounded, offline worker. The experiments here use disposable Vite builds to compare other loading and delivery strategies.

## Research papers

[Large Markdown supplements](papers.md) compare citation groups, soft-wrapped paragraphs and numbered sections with the previous parser. The measurements cover the synchronous model, complete standalone rendering, first-frame native Find in bb, indexed jumps during opening, and typing after refresh. The [PDF picker study](../pdf/research/README.md) measures first-page rendering and distant jumps separately.

## Reusing nearby line positions

Rejected the [decoder experiment](nearby.patch) against `1d34e6e`. It checks the most recent line and its successor before searching the remaining line starts. Parents can end many lines after the first child, so backward jumps matter. [The point test](points.test.mjs) checks both directions, CRLF, emoji and a trailing blank line. All generated region and session checks and both embedded browser verifiers passed.

[The microbenchmark](points.mjs) builds records once per case with the release Rust region parser. It checks the entire decoded model against the baseline, then times six decodes per batch on a warm JS engine. Each sample is the per-decode average including allocations. Apply the patch in a clean checkout or set `SCORRO_MODEL` to a patched copy of `packages/engine/wasm/model.mjs`.

```sh
pnpm scorro:plugins
taskset -c 4,5 pnpm exec node bench/wasm-parser/points.mjs 60 1d34e6e
taskset -c 4,5 pnpm exec node bench/wasm-parser/points.mjs 60 1d34e6e --reverse
pnpm exec node --test bench/wasm-parser/points.test.mjs
```

| Decode, ms | [Median](results/nearby.jsonl) | p95 | [Reverse median](results/nearby-check.jsonl) | Reverse p95 |
| --- | ---: | ---: | ---: | ---: |
| Manual | 2.007 → 1.822 | 5.54 → 6.07 | 2.302 → 1.894 | 3.46 → 3.01 |
| CRLF | 1.928 → 1.749 | 2.78 → 2.52 | 2.037 → 1.805 | 3.41 → 2.88 |
| Table | 0.857 → 0.744 | 1.44 → 1.17 | 0.902 → 0.687 | 1.40 → 1.12 |
| Nested | 1.059 → 0.903 | 1.71 → 1.26 | 1.164 → 0.965 | 1.92 → 1.66 |
| Code | 0.073 → 0.071 | 0.11 → 0.15 | 0.052 → 0.058 | 0.07 → 0.07 |

The [first bb run](results/bb-nearby.jsonl) and [confirmation](results/bb-nearby-check.jsonl) used 10 pairs each with `bb.mjs`, `--first-frame --repeat --cases=manual` and the same CPU affinity. Shared Linux host, other tests on separate CPUs, heavier load on the first run. Fresh ready rose from 782 to 807 ms and 707 to 759 ms. Repeat ready rose from 682 to 730 ms and 607 to 616 ms. Median fresh indexed Find rose from 6.4 to 8.5 ms and 5.3 to 5.65 ms. Fresh native Find fell from 34.55 to 29.7 ms and 26.65 to 26.35 ms. The isolated decode savings did not yield a repeatable reader gain.

## Retained memory when switching files

[bb-memory.mjs](bb-memory.mjs) opens eight distinct paths in the same plugin, waits for a complete 600-section manual, verifies the new title and runs a two-hit Find on each. It then unmounts the opener, keeping the host, imported plugin and asset cache. Two animation frames and a forced collection precede each CDP sample. Use a separate run for latency. The samples measure the page target and omit peak allocations, worker peaks, GPU memory and browser RSS.

```sh
taskset -c 4,5 pnpm exec node bench/wasm-parser/bb-memory.mjs 4 /path/to/control.js
```

[Four alternating pairs](results/bb-memory.jsonl) compare `ad7c76c` and `1d34e6e` with LF. Every loaded sample reported 21,727 DOM nodes, 363 listeners, three documents, two Playwright frames and zero remaining workers. On removal there were 11 nodes, 172 listeners, one document and one frame. Median used JS heap in MiB was 19.59 → 19.59 on the first file, 19.94 → 19.89 on the second and 20.01 → 20.05 on the eighth. Both settled to 13.65 after removal. This bounds the observed change over eight switches. It cannot rule out gradual growth over a longer session.

## Comparing the two shipping workers

[Build the two readers](embedded-worker.mjs) with the same standalone surface and URL-based worker lifetime. Change just the entry to the one used by bb and Tern, including the inline parser. This isolates the worker choice on the [1,280-section manual](../competitive/README.md#technical-manual). It excludes the file host, sandbox and plugin asset transfer. At `1d34e6e` the standalone worker was 155,856 bytes and the offline entry 544,058 bytes before compression.

```sh
pnpm scorro:plugins
pnpm exec node bench/wasm-parser/embedded-worker.mjs
taskset -c 4,5,6,7 pnpm exec node bench/competitive/compare-readers.mjs --manual test-results/scorro-workers/standalone test-results/scorro-workers/embedded > /tmp/manual.jsonl
pnpm exec node bench/competitive/compare-readers.mjs --manual --summary /tmp/manual.jsonl
```

Each run rotates all six orders in fresh Chromium processes. Medians in ms. First measures the opening paragraph onscreen. Complete includes a frame after the last append. Font frame also includes content assertions, waiting for fonts and another frame. Find runs after scrolling.

| Run | Renderer | First | Complete | Font frame | Longest opening frame gap | Native Find |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| [First](results/worker-manual.jsonl) | Scorro standalone | 86 | 1,597 | 1,613 | 71 | 86 |
| | markdown-it | 686 | 701 | 1,158 | 685 | 100 |
| | Scorro with offline worker | 117 | 907 | 923 | 79 | 84 |
| [Confirmation](results/worker-manual-check.jsonl) | Scorro standalone | 100 | 1,572 | 1,588 | 66 | 83 |
| | markdown-it | 715 | 831 | 1,326 | 714 | 115 |
| | Scorro with offline worker | 129 | 990 | 1,006 | 92 | 85 |

The offline worker reduced completion time in all 12 comparisons with standalone. It added about 30 ms to first content and increased the longest opening gap. Markdown-it reached completion first in eight of twelve comparisons with the offline worker and still had fonts loading at completion in nine. The font frame medians favor the offline worker. None of these clocks measures physical paint. Keep the smaller standalone default while investigating preview work and startup.

## Windows line endings and indexed jumps

The worker used to reject every carriage return before the region parser could use its offset map. The new guard rejects bare CR. The [region differential](results/region-crlf.jsonl) includes 1,096 additional CRLF and mixed variants of the pinned Markdown fixtures. All 832 accepted cases matched the JavaScript tree including positions. The others retain fallback. Run with the release Wasm and `pnpm exec node bench/wasm-parser/spec.mjs --region --generated`.

Save the bb build from `01477fe` as the control, then rebuild with `pnpm scorro:plugins`. The `crlf` fixture changes every LF in the same 600-section manual, including the text around the two hits. Both sides get the same 99,323 characters. The following runs used CPUs 4 and 5 on shared Linux. Host load and frame scheduling vary.

```sh
b=bench/wasm-parser
taskset -c 4,5 pnpm exec node "$b/bb.mjs" 8 /path/to/control.js --first-frame --repeat --cases=crlf > /tmp/crlf.jsonl
taskset -c 4,5 pnpm exec node "$b/bb-indexed.mjs" 10 /path/to/control.js crlf > /tmp/indexed.jsonl
pnpm exec node "$b/bb-summary.mjs" /tmp/indexed.jsonl
```

Chromium medians in ms, [eight pairs](results/bb-crlf.jsonl) and [ten more](results/bb-crlf-check.jsonl). Native time includes only the browser call. The two-hit indexed query here runs after native Find.

| Run | Open | First paragraph | Ready | Open to native selection | Native | Indexed | Refresh |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | fresh | 271 → 251 | 931 → 643 | 958 → 671 | 26.2 → 29.8 | 4.4 → 6.5 | 12.5 → 11.8 |
| 1 | repeat | 142 → 147 | 726 → 556 | 756 → 579 | 26.0 → 22.0 | 3.1 → 2.9 | 8.5 → 9.3 |
| 2 | fresh | 224 → 244 | 814 → 637 | 841 → 662 | 25.2 → 25.0 | 4.9 → 5.1 | 11.0 → 15.9 |
| 2 | repeat | 144 → 152 | 739 → 547 | 770 → 568 | 22.1 → 24.7 | 3.0 → 3.1 | 8.2 → 10.6 |

Ready and time to the exact native selection each improved in 33 of 36 pairs. First content and native call duration varied. Fresh indexed queries and the second refresh run regressed.

[bb-indexed.mjs](bb-indexed.mjs) skips native Find entirely. In separate fresh pages it opens Find as soon as enabled or immediately on readiness. It measures through the exact highlighted range for “Final target” entering the viewport and verifies visibility again two frames after both hit and readiness. This measures DOM geometry. Paint and host I/O are outside the clock. Use `manual` as the last argument for LF. Set `WEBKIT_BINARY` to a Playwright WebKit executable or launcher for WebKit.

| Browser | Request | Open to visible hit | Input to visible hit | Faster from open |
| --- | --- | ---: | ---: | ---: |
| [Chromium](results/bb-crlf-indexed.jsonl) | opening | 688 → 433 | 539 → 273 | 10/10 |
| Chromium | ready | 866 → 591 | 4.45 → 5.45 | 10/10 |
| [WebKit](results/bb-crlf-webkit.jsonl) | opening | 1,052 → 695 | 892 → 550 | 6/6 |
| WebKit | ready | 1,054 → 677 | 26 → 27.5 | 6/6 |

The opening jump improved in both engines. Once ready the query itself took slightly longer, with Chromium p90 rising from 6.7 to 11.6 ms in this small sample. Avoid drawing tail conclusions from six or ten pairs.

## Opener methodology

To compare the built bb opener, save the previous `extensions/bb-plugin-scorro/dist/app.js` outside the checkout, run `pnpm scorro:plugins`, then run `pnpm exec node bench/wasm-parser/bb.mjs 5 /path/to/previous/app.js`. Omit the baseline path for a single build. Each pair alternates order in fresh Chromium pages. The host stub serves saved text from memory. Opening measures from mounting the file opener to the complete page, excluding the plugin import. Native Find searches for the final heading. Scorro Find measures the first two-hit query. Refresh changes one paragraph with Find active and measures through the ready DOM update. Times are milliseconds and exclude real host I/O.

Add `--repeat` to measure a second open with the same plugin loaded. The host switches targets, remounting a fresh sandbox and restoring the initial text. This keeps the parent’s asset cache warm. Compare first opens and repeat opens separately.

Use `--cases=prose,varied,manual,code` to choose inputs in order. The default is `manual,prose,code,figures`. The optional field notes case (`varied`) contains 1,600 blocks with changing paragraph text, section headings and emphasis. Each input places one search hit near the start and one at the end. Browser Find must select the exact phrase in the final heading. Scorro Find must show two matches, then one after refreshing the first paragraph.

The `gap` field records the interval between the first paragraph entering the DOM and the ready signal on that same open. Compute the median from individual gaps. Subtracting the two column medians can give a different result.

The TypeScript case waits for the first keyword highlight before running Find. The figures case records when the first typeset equation and diagram SVG enter the DOM. These events can occur before or after the reader signals ready. They measure DOM insertion, excluding any remaining font loading or paint.

Use `--first-frame` to run browser Find in the reader’s next animation frame after ready and any required highlighting or figures. The default runs Find when Playwright observes those conditions. Polling can leave hundreds of milliseconds for background work. The `delay` field measures time from ready to starting Find, including any wait for graphics or syntax. The `native` field times only the browser call. Compare like modes and check both values.

Use `--stages` separately to observe frame initialization, receipt of assets, worker construction, its first reply, the completion message and the first observed drawing state. All use the same start as opening. Prose may skip the worker. The completion message precedes model assembly, and a small page can reach ready without an intermediate drawing state.

For a separate diagnostic, add `--trace-layout`. Chromium tracing adds overhead. Between the first paragraph and ready, `layout` sums the durations of main-thread style updates and layouts that started in that interval. The `forced` subset ran inside animation frame callbacks. The trace also counts callbacks, reports the longest duration (`maxCallback`) and counts those over 16 ms (`slowCallbacks`). A shorter callback can still be followed by expensive layout and paint.

Run `pnpm exec node bench/wasm-parser/bb-summary.mjs bench/wasm-parser/results/bb-find-last-append.jsonl` to compare pairs from the updated benchmark. It reports medians, nearest-rank p90, p95 from 20 pairs, p99 from 100 pairs and the number of pairs with a lower value in the current build. The `readyToMatch` and `openToMatch` metrics use each individual open’s timestamps through the return of the exact native search. They exclude subsequent scrolling and paint. The command also accepts JSONL on standard input.

### Isolating the three CSS changes

Only the highlight selectors went into the reader. The table and scrollbar variants remain experiments. Each row below compares its own `ad7c76c` control against one change. Times are medians in ms for Chromium on shared Linux. All replays passed geometry checks. Columns headed “style” use the Chromium thread counters. Mount includes the synchronous height read.

| Variant | Table mount | List mount | Manual mount | Manual style | Lower manual style |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Borders](results/bb-css-border.jsonl) | 56 → 57.95 | 38.55 → 38.45 | 99.35 → 103.3 | 43.05 → 46.16 | 9/30 |
| [Scrollbar](results/bb-css-scroll.jsonl) | 60.6 → 57.75 | 42.1 → 38.25 | 108.7 → 113.6 | 47.32 → 44.71 | 17/30 |
| [Highlights](results/bb-css-highlight.jsonl) | 58.25 → 51.5 | 39.35 → 38.25 | 111.3 → 107.25 | 47.64 → 40.2 | 24/30 |
| [Highlights confirmation](results/bb-css-highlight-replay-check.jsonl) | 64.5 → 61.2 | 48.3 → 47.2 | 135.7 → 126 | 56.09 → 44.5 | 19/30 |

The full opener results below are fresh / repeat medians against each control. The first three comparisons use eight alternating pairs per mode. A separate diagnostic overlapped part of the first highlights run. The confirmation used 12 pairs per mode and CPU affinity to logical CPUs 4 and 5, as did the second replay. Other work continued on the shared host. These are small samples. The CSS results support a style saving only. The fresh native call took longer in the confirmation even though the median time from open to its exact result fell from 795 to 744 ms. The repeat interval fell from 713 to 641 ms.

| Variant | Ready fresh | Ready repeat | Native fresh | Native repeat | Indexed fresh | Indexed repeat |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [Borders](results/bb-css-border-open.jsonl) | 765 → 706 | 635 → 677 | 26.2 → 31.9 | 26.35 → 23.45 | 6.05 → 7.7 | 2.9 → 3.45 |
| [Scrollbar](results/bb-css-scroll-open.jsonl) | 708 → 800 | 645 → 648 | 26.9 → 34.4 | 25.3 → 27.75 | 6.95 → 7 | 3.2 → 3.35 |
| [Highlights](results/bb-css-highlight-open.jsonl) | 734 → 804 | 673 → 696 | 28.55 → 28.15 | 27.15 → 28.15 | 6.45 → 8.6 | 3.3 → 3.25 |
| [Highlights confirmation](results/bb-css-highlight-check.jsonl) | 756 → 718 | 680 → 603 | 31.05 → 33.65 | 29.4 → 24.3 | 5.55 → 5.7 | 3.7 → 3.5 |

To reproduce, save the three patches from this directory. Build `ad7c76c` with `pnpm scorro:plugins`, then build it with only [border.patch](border.patch), [scroll.patch](scroll.patch) or [highlight.patch](highlight.patch) applied. Save each app.js separately. The recorded trials isolated the corresponding compiled rules from the combined build and verified that recombining them reproduced that bundle byte for byte. Run the current harness with each saved candidate.

```sh
export SCORRO_CANDIDATE=/path/to/candidate/app.js
pnpm exec node bench/wasm-parser/bb-structure.mjs 30 /path/to/control/app.js > replay.jsonl
pnpm exec node bench/wasm-parser/bb.mjs 8 /path/to/control/app.js --first-frame --repeat --cases=manual > opens.jsonl
pnpm exec node bench/wasm-parser/bb-summary.mjs replay.jsonl
pnpm exec node bench/wasm-parser/bb-summary.mjs opens.jsonl
```

### Table and list layout in bb

Run `pnpm exec node bench/wasm-parser/bb-structure.mjs 36 /path/to/previous/app.js` to isolate the cost of displaying existing blocks. Run `bb-summary.mjs` on the paired output. It checks the block count, page height and first column width for each pair.

Each build opens a 600-section manual in Chromium. After the fonts load, the benchmark clones the reader shell, keeping its selectors, theme and pane width. It replays 600 tables, 600 lists, or the entire manual, with a final heading in each case. A warm-up round is discarded. The builds alternate order. `mount` measures the append through the first height read, excluding cloning, parsing and painting. Browser Find then selects the exact final target. The Chromium `style` and `layout` counters span the whole replay, including reset, so they need not add up to `mount`.

The [36-pair replay](results/bb-structure.jsonl) used one logical CPU on Linux. The baseline is `ad7c76c`. The trial draws one edge per row, inherits scrollbar color from the reader, and separates highlight selectors for marked blocks and their descendants. All three page heights matched and both table inputs kept a 310.328125 px first column. The table shows median milliseconds and how often the trial reached the height read sooner.

| Input | Style | Layout | Mount | Browser Find | Faster mounts |
| --- | ---: | ---: | ---: | ---: | ---: |
| Tables | 24.3 → 18.95 | 28.8 → 24.9 | 61.6 → 48.55 | 13.95 → 12.6 | 28/36 |
| Lists | 15.3 → 12.68 | 19.73 → 21.02 | 37.25 → 35.9 | 7.1 → 7.8 | 20/36 |
| Manual | 41.97 → 34.84 | 56.61 → 56.22 | 106.35 → 95.2 | 24.1 → 22.75 | 28/36 |

A [second replay without CPU affinity](results/bb-structure-check.jsonl) repeated all 36 pairs. The median time to insert and lay out the complete manual fell by 13.3%. The first column and page height checks passed for every pair in both runs. Most of the repeatable saving on lists was in style computation. The median time spent in list layout itself increased slightly in both runs.

| Input | Style | Layout | Mount | Mount p90 | Browser Find | Faster mounts |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Tables | 26.66 → 22.06 | 29.63 → 28.16 | 58.15 → 52.45 | 79 → 72.4 | 13 → 13.15 | 22/36 |
| Lists | 15.88 → 13.45 | 20.23 → 20.48 | 36.95 → 36.15 | 56.5 → 44 | 7.4 → 7.25 | 23/36 |
| Manual | 45.95 → 37.98 | 62.76 → 55.83 | 112.15 → 97.25 | 140 → 123.8 | 24.7 → 23.8 | 25/36 |

The [full-open trace](results/bb-structure-trace.jsonl) used five pairs of fresh and repeat opens of both manuals. Style and layout together in the drawing interval went from 173.25 to 182.65 ms in the regular manual and 188.5 to 157.35 ms with TypeScript. An [untraced comparison](results/bb-structure-open.jsonl) used eight pairs with `--first-frame --repeat --cases=manual,code,prose` on two logical CPUs. Regular manual ready times went from 590.6 to 601.95 ms fresh and 468.25 to 544.65 ms on repeat. With TypeScript they went from 700.35 to 674.1 ms fresh and 562.35 to 568.05 ms on repeat. Isolated layout savings do not establish faster opening.

The [full-open follow-up without CPU affinity](results/bb-structure-open-check.jsonl) used 12 alternating pairs with `--first-frame --repeat --cases=manual,code`. The table shows medians in milliseconds, plus the nearest-rank p90 of ready time. Each open selected the exact browser target, found both Scorro matches and kept the heading and one remaining match after refresh.

| Open | Input | Ready | Ready p90 | Browser Find | Open to native match | Scorro Find |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Fresh | Manual | 606.25 → 632.35 | 799.2 → 766.6 | 25.8 → 26.7 | 635.05 → 656 | 5.85 → 4.85 |
| Repeat | Manual | 520.8 → 527.25 | 666.8 → 662.3 | 20.85 → 23.85 | 545.6 → 555.3 | 2.9 → 3.25 |
| Fresh | TypeScript manual | 718.45 → 670.4 | 906.7 → 837.2 | 25.8 → 28.2 | 777.3 → 724 | 5.85 → 4.7 |
| Repeat | TypeScript manual | 570.2 → 527.05 | 666.6 → 713.3 | 22.75 → 27.15 | 631.15 → 567.95 | 3.15 → 3.05 |

The trial reached ready sooner in 26 of 48 pairs. The isolated style savings repeated, but the full reader had slower browser Find medians on both manuals. This run does not demonstrate unchanged search latency.

### Browser Find and animation frames in bb

**Outcome.** The production reader remains at `ad7c76c`. None of the scheduling changes below consistently reduced the time to the first browser match while protecting both opening latency and Scorro Find. The samples are small and host load varied. Compare each experiment with its own alternating control.

On a growing page, the progress indicator can request a scroll height immediately after an append. Chromium then has to lay out the newly inserted blocks inside the animation callback. The first experiments tried skipping that read while the reader stayed at the top and the first block was unchanged.

The following experiments compare against `ad7c76c` in headless Chromium. Untraced runs use `--first-frame --repeat --cases=manual,prose,code,varied`. The manual includes inline code, and the TypeScript input adds a highlighted fence.

- [Starting several fonts in the frame bootstrap](results/bb-open-fonts.jsonl) took 501.9 → 549.1 ms for repeat manual opens and 228.65 → 249.65 ms for fresh field notes in eight alternating pairs.
- [Starting only the code font early and checking for a larger child count](results/bb-first-frame.jsonl) missed resizes when the progress callback had already recorded the new count in that frame. In ten alternating pairs, browser Find p90 across all inputs went from 30.2 to 28.2 ms, while Scorro Find p90 went from 6 to 7.3 ms.

A [trace of the corrected progress observer with the early code font](results/bb-layout-callbacks.jsonl) used five alternating pairs with `--trace-layout --first-frame --repeat --cases=manual`. Layout inside callbacks took less time in all ten paired opens. Its median fell from 121.05 to 55.65 ms per open. The count of callbacks over 16 ms fell from 45 to 26. Median total style and layout time went from 172 to 179.45 ms and traced ready time went from 611.8 to 667.7 ms. The trace shows where the work ran. It does not establish that the page took less time to lay out.

In the [untraced follow-up](results/bb-progress-top.jsonl), ten pairs put fresh manual ready time at 681.1 → 602.95 ms and fresh TypeScript ready time at 671.3 → 698.2 ms. Scorro Find p90 on the plain manual increased from 5.8 to 8 ms.

The next build restored the original font timing and allowed the last layout pass to prepare remaining nested search text. Its [four-pair manual trace](results/bb-layout-final.jsonl) again showed fewer long callbacks (39 → 20 across eight opens per build). But in [eight untraced pairs](results/bb-layout-find.jsonl), the interval from ready to the exact native match grew on every input. This includes the wait for the next frame. For the manual, the median browser call fell from 25.7 to 22.85 ms while the median interval including that wait rose from 26.2 to 32 ms. The reader therefore keeps the original progress tracking.

The [last comparison](results/bb-find-last-append.jsonl) isolated one extra two-millisecond preparation pass after the last append. Browser Find finished faster in 25 of 48 pairs and Scorro Find in 19. The table shows baseline → trial p90 milliseconds across six fresh and six repeat opens per build and input. On the manual, median open to match improved from 625.85 to 579.85 ms, but the slower opens got worse.

| Input | Ready | Browser Find | Ready to native match | Open to native match | Scorro Find |
| --- | ---: | ---: | ---: | ---: | ---: |
| Prose | 257.7 → 292.2 | 12.4 → 14.5 | 13.5 → 15.0 | 267.0 → 307.2 | 4.7 → 5.4 |
| Field notes | 273.5 → 247.9 | 10.3 → 10.4 | 15.5 → 16.1 | 281.9 → 265.8 | 5.3 → 5.4 |
| Manual | 668.2 → 771.6 | 24 → 30.6 | 27.6 → 34.3 | 692.6 → 809.1 | 6.4 → 6.5 |
| TypeScript manual | 762.2 → 832.0 | 31.6 → 29.4 | 64.3 → 65.3 | 810.6 → 893.7 | 7.1 → 7.8 |

### Prose latency and Find in bb

On the 2,000-paragraph input, a frame trace showed six appends after the first screen. Allowing more compact paragraphs per frame brought that down to three. The renderer still backs off after slow frames. Limiting each verified source range to 128 blocks lets Scorro Find skip middle sections when the search term occurs only at the ends.

The first version also prepared list and table text while drawing. In the [first comparison](results/bb-prose-find.jsonl) against `2379c86`, Scorro Find was faster in 81 of 96 pairs, but the TypeScript manual took longer to reach ready on fresh opens (745.45 → 808.15 ms) and repeats (582.55 → 657.95 ms). In a [separate prose comparison](results/bb-prose-control.jsonl) against `6a0447b`, before the earlier slowdown, that version shortened the gap in all 16 pairs and reached ready faster in 12. This measures the improvement from fewer appends without isolating the cause of the original slowdown.

The [final comparison](results/bb-find-idle.jsonl) moves list and table preparation into time left over after browser Find preparation in layout and idle callbacks. It compares `2379c86` with the revised reader in headless Chromium using ten alternating pairs with `--repeat --cases=manual,code,prose,varied`. Each cell shows baseline → revised median milliseconds. First measures time to the first paragraph.

| Open | Input | First | Gap | Ready | Browser Find | Scorro Find | Refresh |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Fresh | Prose | 196.6 → 192.9 | 91.55 → 70.9 | 292.65 → 269.2 | 11.9 → 9.1 | 5.85 → 6.15 | 10.75 → 10.35 |
| Fresh | Field notes | 193.7 → 187.95 | 82.7 → 73.4 | 271.35 → 257.5 | 10.5 → 9.05 | 8.4 → 5.25 | 9.2 → 9.9 |
| Fresh | Manual | 254.95 → 277.75 | 352.75 → 378.2 | 620.75 → 650.95 | 25.75 → 25.7 | 8.55 → 5.75 | 17.35 → 18.5 |
| Fresh | TypeScript manual | 249.65 → 248.5 | 474.9 → 454.7 | 728.35 → 714 | 29.95 → 27.1 | 9.15 → 5.25 | 13.75 → 14.55 |
| Repeat | Prose | 92.75 → 85.35 | 95 → 65.45 | 185.15 → 144.5 | 9.3 → 9.9 | 3.15 → 2.15 | 5.85 → 5.65 |
| Repeat | Field notes | 84.45 → 91.1 | 74.25 → 58.7 | 168.6 → 146.2 | 8.45 → 9.7 | 3.5 → 2.45 | 6.6 → 5.55 |
| Repeat | Manual | 159 → 171.15 | 443.05 → 395.85 | 618.55 → 570.7 | 23.4 → 22.1 | 5.3 → 2.9 | 9.55 → 10.45 |
| Repeat | TypeScript manual | 166.8 → 150.3 | 438 → 436.5 | 611.1 → 584.1 | 22.45 → 24.85 | 4.9 → 3.3 | 12.65 → 8.85 |

Scorro Find was faster in 70 of 80 pairs. Browser Find was faster in 43. All 160 opens selected the final target and retained the heading and correct match count after refresh. The prose gap shrank in 17 of 20 pairs. The fresh manual took longer to open, and the 90th percentile of ready time across fresh and repeat opens rose for both manuals (651.8 → 838.1 ms for plain Markdown and 900.9 → 964.8 ms with TypeScript).

The table below uses nearest-rank p90 in milliseconds over ten fresh and ten repeat opens per build and input. This small sample shows fewer slow Scorro searches on both manuals and the field notes. Browser Find still had slower outliers on both prose inputs.

| Input | Browser Find p90 | Scorro Find p90 |
| --- | ---: | ---: |
| Prose | 14.7 → 15.9 | 7.3 → 7.3 |
| Field notes | 13.2 → 16.6 | 9.9 → 6.1 |
| Manual | 42.8 → 31.7 | 13.5 → 6.6 |
| TypeScript manual | 36.1 → 32.9 | 10.6 → 8.3 |

### From first paragraph to ready in bb

The [delivery trial](results/bb-delivery.jsonl) compared `6a0447b` with a worker that transfers dense trees as typed arrays and decodes its Wasm bytes directly into a single buffer. The renderer also lets lists and tables use the same adaptive batch size as paragraphs on eagerly laid out desktop pages. The first batch, time limit, equation budget and deferred layout limits stay unchanged. The fresh manual gap fell from 457.45 to 387.95 ms, but its first paragraph took 235.4 → 270.25 ms.

The [preview trial](results/bb-preview.jsonl) compared the same baseline with those changes plus Wasm for eligible preview prefixes. The worker reuses the instance and discards provisional nodes. Both trials ran eight alternating pairs with `--repeat` in headless Chromium 159. The table shows median milliseconds for the preview trial. Compare each build with its paired control since host load varied.

| Open | Document | First paragraph | Gap | Ready | Scorro Find | Browser Find | Refresh |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Fresh | 600-section manual | 250.3 → 228.1 | 414.65 → 359.95 | 665.6 → 590 | 8.1 → 9.05 | 27.25 → 28.05 | 13.75 → 10.1 |
| Fresh | Manual with TypeScript | 238.25 → 246.05 | 508.35 → 421 | 754.65 → 660.3 | 8.4 → 9.4 | 26.1 → 25.65 | 12.6 → 13.15 |
| Fresh | Manual with math and a diagram | 307.8 → 347.6 | 451.3 → 382.2 | 759.1 → 736.75 | 8 → 6.7 | 28.5 → 27 | 14.65 → 12.35 |
| Fresh | 2,000 paragraphs | 163.6 → 173.6 | 79.15 → 86.75 | 242.8 → 261.8 | 6.2 → 5.65 | 9.05 → 8.45 | 7.85 → 9.1 |
| Repeat | 600-section manual | 159.6 → 151.35 | 454 → 359.95 | 613.55 → 519 | 5.75 → 4.65 | 23.8 → 23.85 | 13.9 → 11.15 |
| Repeat | Manual with TypeScript | 154.7 → 153.4 | 427 → 362.25 | 584.9 → 513.65 | 5.9 → 4.65 | 22.15 → 22.4 | 9.5 → 11.1 |
| Repeat | Manual with math and a diagram | 185.75 → 170.65 | 399.2 → 390.35 | 597 → 557.7 | 4.65 → 4.7 | 29.85 → 25.65 | 12.4 → 11.2 |
| Repeat | 2,000 paragraphs | 74.45 → 84.95 | 93 → 87.4 | 160.85 → 173.2 | 3.6 → 2.9 | 9.8 → 7.15 | 7.45 → 4.8 |

Across the three structured inputs, the gap was shorter in 20 of 24 fresh pairs and 20 of 24 repeats. For the regular manual, total time to ready improved in four of eight fresh pairs and all eight repeats. All 256 refreshes across the two trials kept the original heading and updated the active match count.

On fresh opens, the ready page with TypeScript highlighting took 767.5 → 674.65 ms. In the figures case the first equation arrived with the first paragraph, and the diagram took 452 → 463.95 ms. Prose stayed on the synchronous path but took longer in this run. Fresh manual and TypeScript opens also showed about 1 ms higher Scorro Find medians.

A [fresh-open follow-up](results/bb-preview-check.jsonl) repeated just the regular manual and prose for 12 alternating pairs without `--repeat`. The manual gap fell from 430.2 to 344.9 ms in the median and improved in 11 pairs. Ready took 667.6 → 599.35 ms, Scorro Find 8.35 → 6.95 ms and browser Find 28.1 → 29.95 ms. For prose, ready took 257.85 → 271.4 ms, Scorro Find 6.35 → 8 ms and browser Find 9.65 → 10.35 ms. Prose reached ready later in both comparisons with the final build. The source of that difference remains open. The runs do not establish unchanged Find latency.

### Opening bb readers with on-demand components

The [component trial](results/bb-components.jsonl) compares `0ebc4a0` with the on-demand reader in headless Chromium 159. Each row shows medians in milliseconds for eight alternating pairs using `--repeat`. A repeat opens the same input in a fresh sandbox inside the same plugin. The benchmark excludes plugin import, disk access and network latency.

The startup JavaScript shrank from 2,403,869 to 568,999 bytes. The frame starts with 1,274,820 bytes of JavaScript and CSS combined. Previously the parent supplied about 5 MB in blobs, including a highlighter that the frame decoded only on demand. The full offline plugin still contains every component and went from 7,716,530 to 7,346,452 bytes.

| Open | Document | First paragraph | Ready | Scorro Find | Browser Find | Refresh |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Fresh | 2,000 paragraphs | 346.95 → 209.8 | 430.15 → 296.35 | 6.65 → 6.4 | 11.15 → 10.75 | 8.95 → 9.05 |
| Fresh | 600-section manual | 398.7 → 268.05 | 813.45 → 710.6 | 8.55 → 8.65 | 25 → 24.65 | 11.4 → 12.65 |
| Fresh | Manual with TypeScript | 425.05 → 269.8 | 930.15 → 844.5 | 6.85 → 10.15 | 25.25 → 26.5 | 10.8 → 13.8 |
| Fresh | Manual with math and a diagram | 444.05 → 324.35 | 963.6 → 862.3 | 8.5 → 7.8 | 32.9 → 30.4 | 15.35 → 17.1 |
| Repeat | 2,000 paragraphs | 138.8 → 83.05 | 222.75 → 170 | 3.9 → 2.8 | 8.6 → 8.4 | 5.9 → 5.9 |
| Repeat | 600-section manual | 188.6 → 171.55 | 650.15 → 626.85 | 4.65 → 5.3 | 24.7 → 28.8 | 11.35 → 10.6 |
| Repeat | Manual with TypeScript | 211.65 → 219.8 | 709.25 → 796.35 | 6.7 → 8.05 | 30.15 → 24.9 | 12.1 → 14.15 |
| Repeat | Manual with math and a diagram | 214.8 → 187.15 | 739.1 → 639.55 | 5.65 → 6 | 27.1 → 31.25 | 11.95 → 13.4 |

On fresh opens the first paragraph appeared sooner in 31 of 32 pairs. The first equation appeared alongside that paragraph. Median time to diagram insertion went from 538.85 to 488.25 ms on fresh opens and 226.95 to 241.35 ms on repeats. The ready page with TypeScript highlighting took 947.2 → 859.85 ms on fresh opens and 725.9 → 804.6 ms on repeats. All 128 refreshes preserved the heading and updated the active search count.

The TypeScript case showed the largest repeat-open slowdown. A [second run limited to that case](results/bb-components-code.jsonl) used 12 alternating pairs. The slowdown reversed, with median ready time of 971.2 → 960.95 ms on fresh opens and 792.7 → 740.55 ms on repeats. Find results still warrant scrutiny. Scorro Find took 8.25 → 10 ms fresh and 6.3 → 6.65 ms on repeats. Browser Find took 28 → 29.75 ms fresh and 23.95 → 28.2 ms on repeats.

A [longer session](results/bb-components-find.jsonl) kept each plugin loaded in its own page and remounted the TypeScript case for 20 alternating pairs. After each frame reached ready with highlighting, median browser Find took 30.1 → 30.45 ms and Scorro Find took 5.45 → 6.15 ms. The new build was faster in 9 and 10 pairs respectively. The larger Find delays varied across runs. These measurements leave a possible small regression open.

### Loading syntax highlighting on demand in bb

The [grammar trial](results/bb-grammar.jsonl) compares the reader in `f9c1fc4` with the same module format and a separately bundled highlighter. The JavaScript decoded by the frame on every open shrank from 4.19 MB to 2.40 MB. The 1.53 MB grammar bundle still ships in the offline plugin. The frame first decodes it when an eligible block approaches the viewport.

These are medians in milliseconds over eight alternating pairs per report in headless Chromium 159. Compare within this run. Host load varied across trials.

| Document | First paragraph | Ready | Scorro Find | Browser Find | Refresh |
| --- | ---: | ---: | ---: | ---: | ---: |
| 2,000 paragraphs | 375.6 → 303.05 | 466.25 → 390.9 | 6.35 → 5.05 | 10.7 → 9.95 | 8.75 → 8.25 |
| 600-section manual | 495.15 → 358.9 | 892.55 → 772.65 | 7.15 → 8.65 | 26.05 → 22.1 | 12.5 → 13.55 |
| Manual with TypeScript at the top | 528.3 → 367.15 | 1,053.6 → 828.4 | 7.75 → 7.65 | 29.85 → 32.2 | 14.5 → 14.5 |

The code case waits for both a ready reader and a keyword highlight before searching. This took 1,062.75 → 833.85 ms from mount. Searching earlier would scroll the block out of view and could cancel highlighting. All 48 refreshes kept the original heading and updated the match count.

Two Find medians rose in this run. In a [follow-up](results/bb-grammar-find.jsonl) with each plugin loaded once and a fresh frame for each of 12 alternating pairs per manual, those increases did not repeat. On the regular manual Scorro Find took 5.6 → 5.3 ms and Browser Find took 26.7 → 24.7 ms. With the TypeScript block the corresponding times were 4.7 → 4.75 ms and 25.05 → 24.2 ms.

### Opening saved files in bb

The [opening comparison](results/bb-open.jsonl) used five alternating pairs against `3a3cae1` in headless Chromium 159. Each pair used fresh pages. The first paragraph time is when its DOM node appears. The complete time is when the reader reports ready. Both exclude the host's real disk and network costs. This version of the harness observes the attached frame directly to avoid inspecting the large iframe attribute while timing startup. Compare within this table, since the earlier refresh run used the previous harness.

| Document | First paragraph, ms | Complete DOM, ms | Scorro Find, ms | Browser Find, ms |
| --- | ---: | ---: | ---: | ---: |
| 2,000 paragraphs | 631.8 → 441.9 | 921.3 → 552.7 | 5.5 → 5.6 | 9.9 → 8.0 |
| 600-section technical manual | 746.6 → 491.9 | 1312.1 → 880.5 | 7.7 → 9.0 | 23.3 → 25.6 |

The new build reached the complete DOM sooner in all ten pairs. Both documents benefit from moving static assets out of the iframe HTML. Only the prose document qualifies for synchronous parsing.

In a [follow-up on the manual](results/bb-open-find.jsonl), each build kept its plugin loaded and remounted a fresh frame for each of 12 alternating pairs. Median browser Find took 31.25 ms before and 30.45 ms after. Scorro Find took 6.15 ms in both builds. The small Find differences in the first run did not repeat.

### Incremental refresh in bb

[Five alternating pairs](results/bb-refresh.jsonl) in headless Chromium 159 compared the offline integration with the plugin built from `69ab121`. The figures below are medians in milliseconds. Each refresh replaced one sentence with Find active. The baseline closed Find. The new reader kept the query, updated the count and retained the first heading in all ten refreshes.

| Document | Open before → after | Refresh before → after | Scorro Find before → after | Browser Find before → after |
| --- | ---: | ---: | ---: | ---: |
| 600-section technical manual, 93,319 bytes | 2091.8 → 1886.9 | 644.4 → 15.9 | 7.9 → 7.7 | 28.1 → 26.5 |
| 2,000 paragraphs, 92,049 bytes | 1381.5 → 1401.5 | 235.0 → 11.6 | 5.4 → 5.3 | 8.4 → 10.5 |

The large refresh gain comes from reusing the mounted page. These timings include changes to parser routing and embedded font packaging. They cannot isolate the contribution of Wasm. Small differences in opening and browser Find varied across runs.

The separate [persistent document trial](session/README.md) keeps parsed blocks and a live search index in Wasm across edits. It compares sending a replacement range with sending the whole document and includes a JavaScript implementation of the same editing strategy.

## Reproduce

Run from the repository root with the workspace dependencies and Playwright Chromium installed. The crate has its own lockfile. The browser harness uses the current TypeScript sources and the Node checks import the freshly built engine.

```sh
rustup target add wasm32-unknown-unknown
crate=packages/engine/wasm/Cargo.toml
cargo fmt --manifest-path "$crate" --check
cargo test --locked --manifest-path "$crate"
cargo clippy --locked --manifest-path "$crate" --all-targets -- -D warnings
cargo build --locked --manifest-path "$crate" --release --target wasm32-unknown-unknown
pnpm --dir packages/engine build
mkdir -p test-results/wasm
pnpm exec node bench/wasm-parser/spec.mjs --region --generated
pnpm exec node bench/wasm-parser/spec.mjs > test-results/wasm/spec.jsonl
pnpm exec node bench/wasm-parser/check.mjs > test-results/wasm/model.jsonl
pnpm exec node bench/wasm-parser/run.mjs --corpus > test-results/wasm/corpus.jsonl
pnpm exec node bench/wasm-parser/run.mjs 6 > test-results/wasm/browser.jsonl
pnpm exec node bench/wasm-parser/run.mjs --workers > test-results/wasm/workers.jsonl
pnpm exec node bench/wasm-parser/run.mjs --prepared > test-results/wasm/prepared.jsonl
pnpm exec node bench/wasm-parser/summary.mjs test-results/wasm/model.jsonl test-results/wasm/browser.jsonl test-results/wasm/workers.jsonl test-results/wasm/prepared.jsonl
```

Run the timings serially on an idle host. The optional first argument to `run.mjs` sets the number of pairs per workload. The blocked request is a single functional check. Run `--prepared` with the default settings. It builds both Wasm configurations for a direct comparison.

Run the [competitive suite](../competitive/README.md) on Linux. Set `VITE_WASM_BROAD=1` on the build and corpus commands to try the original eligibility rule with the current grammar. The summary exits with status 1 if any performance target misses.

```sh
d=test-results/wasm
pnpm exec node bench/wasm-parser/build.mjs
for run in first repeat
do
  pnpm exec node bench/competitive/compare-readers.mjs --large "$d/competitive-base" "$d/competitive-trial" > "$d/large-$run.jsonl"
  pnpm exec node bench/corpus/reopen.mjs "$d/playground-trial" "$d/playground-base" native > "$d/native-$run.jsonl"
done
pnpm exec node bench/competitive/compare-readers.mjs --large --summary "$d/large-first.jsonl" "$d/large-repeat.jsonl" --native "$d/native-first.jsonl" "$d/native-repeat.jsonl"
```

## How it works

- [Rust](../../packages/engine/wasm/src/lib.rs) reads UTF-8 through pulldown-cmark 0.13.0 with tables, strikethrough and math enabled. It emits four 32-bit words per node in preorder. They identify the kind, UTF-16 start, exclusive end and word index after the subtree. A sparse index accounts for multi-byte characters and surrogate pairs. Input and output buffers belong to the worker's Wasm instance.
- [The adapter](../../packages/engine/wasm/model.mjs) reconstructs mdast nodes from the original string. It restores paragraph wrappers for tight lists and adjusts table cell boundaries. Scorro continues to own freezing, outline construction, Find, source mapping, anchors, link handling and rendering.
- [The bridge](bridge.mjs) loads the Wasm module and the adapter concurrently during the ordinary preview. The default worker can serve both prose and technical Markdown. It considers documents of 16,384 to 4,194,304 UTF-16 units. It samples up to 8,192 units at the beginning, middle and end. Those samples must average at least one backtick or pipe per 1,024 units and contain no carriage returns, tabs or NUL. Rust checks each region independently. A failed request, missing streaming API or 250 ms startup timeout leaves JavaScript active. This heuristic can miss eligible work or load the module unnecessarily.
- [The plugin](plugin.mjs) tries Wasm inside Scorro’s existing section parser. This preserves the compact prose path and verified heading boundaries, including the retry when a fence consumes a heading. The adapter returns independent position objects so rebasing a parent never shifts a child twice. With Wasm available the parser looks for verified headings after at most 4,096 units of ordinary text. It may still read much farther to find a safe boundary. The bridge passes regions over 65,536 units and likely HTML, references, definitions and inline math directly to JavaScript. Other declined regions retry locally. A failed download or trap leaves JavaScript available. As in the control, invalid document-wide definition hints can still force a complete retry.
- Rust now covers ordered and unordered lists, blockquotes, soft wraps, thematic breaks, strikethrough, simple images, aligned tables with outer pipes and a narrow form of single-line display math. Only Scorro renders the resulting tree. The experiment never evaluates HTML or loads document images.
- [The harness](run.mjs) injects the bridge at build time into the actual parser worker, keeping the same batching and cancellation code. The compact buffer crosses the Wasm boundary. The default worker sends rich blocks to the main thread by structured clone. The prepared and delivery comparisons enable Wasm on both sides. Other comparisons use the stock JavaScript parser as the control.

The parser handles a subset of Markdown. The trial bridge and its routing heuristics are benchmark-only. Passing the corpus checks cannot prove equivalence for arbitrary CommonMark or GFM input.

## Technical manual and worker transfer

The [station manual](../scorro-report.ts) exercises a workload that actually reaches Rust. Each of 1,280 sections includes Japanese text, an emoji, inline marks, a link, a two-item list, fenced code and a small table. The regular Meridian report still uses the JavaScript worker. Keep their scores separate.

The [reader comparison](../competitive/compare-readers.mjs) checks the opening paragraph, section, link, table, list item and code block counts, scrolling and the exact final selection. Each candidate runs against stock Scorro and markdown-it in all six renderer orders. The [reopen driver](../corpus/reopen.mjs) measures immediate native Find over eight opens per build, alternating two revisions. Each trial records its parser counters after the timed work. The benchmark uses local assets on a shared Linux host running Chromium 159.

### Two independent options

- `VITE_WASM_PACK=1` transfers [resolved nodes](../../packages/engine/src/delivery.ts) after a region succeeds in Rust. Nine unsigned integers per node encode the kind, child count, field mask and both UTF-16 source points. A separate array carries the exact decoded values. Unrecognized shapes and batches outside 64–16,384 nodes or deeper than 64 levels keep ordinary structured cloning. Compact prose and large table rows retain their existing transfers. The loader reconstructs nodes before the normal freeze and indexing steps.
- `VITE_WASM_OPENING=1` lets [the preview](opening.ts) use the section parser's reference-free leading prose when the usual 1,024-unit preview encounters technical blocks. It needs two complete blocks including a paragraph. This can show less text initially. The preview stays provisional and the full worker parse replaces it.

The [corpus check](results/packed-corpus.jsonl) compared the full worker result, including positions, for 24 repository documents and 11 generated cases. All matched. The manual used 66 Rust regions and transferred 46,072 nodes in packed mode. Separate checks covered blocked and stalled downloads, cancellation and reopening. A browser smoke run also compared headings, indexed matches and anchors on eleven inputs.

[Six alternating pairs](results/packed-workers.jsonl) isolated the transfer using identical cold Wasm parsers. The 7,206-block manual dropped from 305.10 to 215.80 ms, winning five pairs. The smaller manual won four pairs. Packing won only nine of 24 pairs on the four repository guides. The development guide increased from 121.20 to 147.45 ms and compatibility from 113.45 to 140.30 ms. Keep the transfer opt-in.

### Browser results

Medians in milliseconds. Each group has its own controls because machine load varied. The stock comparison measures the entire prototype. Only the worker pairs above isolate the transfer. The two Find columns use the final reference, with the immediate check in the playground.

| Run | Renderer | First prose | Complete DOM | Font-ready frame | Post-scroll Find | Immediate Find |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| [Cloned](results/cloned.jsonl) | Stock | 98.3 | 1748.9 | 1765.2 | 89.3 | 82 |
| | markdown-it | 752.2 | 828.4 | 1410.4 | 108.4 | — |
| | [Trial](results/cloned-native.jsonl) | 100.4 | 1034.9 | 1050.8 | 98.0 | 94.5 |
| [Packed](results/manual.jsonl) | Stock | 81.5 | 1662.2 | 1680.2 | 79.7 | 81.5 |
| | markdown-it | 782.5 | 787.5 | 1203.1 | 111.3 | — |
| | [Trial](results/manual-native.jsonl) | 105.7 | 818.3 | 834.5 | 93.4 | 85 |
| [Packed with short preview](results/opening.jsonl) | Stock | 100.1 | 1691.6 | 1708.2 | 92.6 | 93 |
| | markdown-it | 789.4 | 804.2 | 1228.6 | 109.2 | — |
| | [Trial](results/opening-native.jsonl) | 18.1 | 1005.0 | 1024.8 | 100.2 | 96 |

Each variant beat stock in all six Complete DOM rounds. The original Wasm worker lost all six to markdown-it. Each packed variant beat markdown-it once. Immediate Find and post-scroll Find were slower than stock for all three variants. The short preview won first prose in all six rounds. Chromium was still loading fonts at markdown-it’s Complete DOM milestone in every packed comparison. The separate font-ready frame includes content assertions and retains its own clock.

In separate diagnostic traces the first authoritative append took [992.1 ms for stock](results/manual-base-trace.jsonl) and [183.4 ms with both options](results/opening-trace.jsonl). Drawing after that append took 724.6 and 728.9 ms respectively. The latter included 387.1 ms of layout, 123.3 ms updating the layout tree and 149.3 ms in function calls. Trace events can overlap. Only the first stock sample is included. Trace timings are diagnostic and excluded from the comparison.

### Reproduce the manual

After the Rust and engine builds above, run the following from the repository root. Run each comparison separately. The summary exits nonzero when Complete DOM trails either control or either Find median regresses versus stock.

```sh
d=test-results/wasm
pnpm exec node --test bench/wasm-parser/delivery.test.mjs
pnpm exec vitest run tests/scorro-wasm-opening.test.ts
pnpm exec node bench/wasm-parser/run.mjs --delivery > "$d/packed-workers.jsonl"
VITE_WASM_PACK=1 pnpm exec node bench/wasm-parser/run.mjs --corpus > "$d/packed-corpus.jsonl"
VITE_WASM_PACK=1 VITE_WASM_OPENING=1 pnpm exec node bench/wasm-parser/run.mjs 1 > "$d/opening-smoke.jsonl"

# Set both to 0 for cloned, only PACK to 1 for packed, both to 1 for the short preview.
export VITE_WASM_PACK=1 VITE_WASM_OPENING=1
pnpm exec node bench/wasm-parser/build.mjs
pnpm exec node bench/competitive/compare-readers.mjs --manual "$d/competitive-base" "$d/competitive-trial" > "$d/manual.jsonl"
SCORRO_MANUAL=1 pnpm exec node bench/corpus/reopen.mjs "$d/playground-trial" "$d/playground-base" native > "$d/manual-native.jsonl"
pnpm exec node bench/competitive/compare-readers.mjs --manual --summary "$d/manual.jsonl" --native "$d/manual-native.jsonl"
```

For separate diagnostic traces with the same options, run `pnpm exec node bench/wasm-parser/build.mjs --trace` and `pnpm exec node bench/competitive/trace-find.mjs --manual test-results/wasm/competitive-trace-trial`. Substitute `competitive-trace-base` for the stock control.

## Worker overlap on the station manual

These experiments require the packed build. Use `VITE_WASM_OVERLAP=ahead` to let the worker deliver one more group while waiting for the reader's first acknowledgment. The worker can have up to two groups outstanding instead of one. A resume releases one more group. Only a revision that reached Rust before the first pause gets the extra credit.

With `VITE_WASM_OVERLAP=stage`, the reader also prepares detached blocks after returning credit to the worker. It uses the existing partial renderer for a bounded subset of nodes. Links, graphics, references, compact paragraphs, oversized tables and code diagrams stay with the committed renderer. The target time slice is five milliseconds, checked every sixteen blocks. [Staging](stage.ts) is specific to one mount. A reset or abort clears the provisional nodes. The final renderer accepts only the exact frozen array and exact blocks, then installs headings and selection identities normally.

The following six-round comparisons use the short preview and packed transfer with fresh Chromium 159 processes. The stock and markdown-it controls ran separately for each experiment. The rows give median milliseconds. The immediate column compares stock with the trial. These measurements preceded the table selection fix and staging cleanup. They do not measure the impact of the cell registry.

| Trial | Stock DOM | markdown-it DOM | Trial DOM | Wins vs markdown-it | Post-scroll Find stock / trial | Immediate Find stock / trial |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [Extra worker credit](results/overlap-ahead.jsonl) | 1363.6 | 731.6 | 871.7 | 2/6 | 66.6 / 83.3 | [73.5 / 92.5](results/overlap-ahead-native.jsonl) |
| [Credit and staging](results/overlap-stage.jsonl) | 1600.1 | 795.0 | 909.5 | 1/6 | 100.1 / 108.4 | [79.5 / 78.5](results/overlap-stage-native.jsonl) |

Keep both options experimental. The staged trial prepared 2,906–3,839 blocks per open. Neither trial met the Complete DOM and native Find requirements. Host speed varied substantially. Compare each variant with its own controls.

The [browser check](results/overlap-stage-check.jsonl) compares each block's HTML, the parser tree, headings and twelve native selection anchors in the manual and a forced retry. The retry puts a misleading link definition in fenced code and verifies that the worker discarded the speculative parse. The [worker corpus](results/overlap-corpus.jsonl) includes 25 tracked Markdown files and eleven generated cases, plus cancellation, stalls and fallback. Run these functional checks separately from timings.

```sh
export VITE_WASM_PACK=1 VITE_WASM_OPENING=1 VITE_WASM_OVERLAP=stage
pnpm exec node bench/wasm-parser/run.mjs 1
pnpm exec node bench/wasm-parser/run.mjs --corpus
```

For timings, use the manual build, comparison and reopen commands above with the same environment. Change `VITE_WASM_OVERLAP` to `ahead` for the credit-only case. Unset it when measuring the original transfer.

### Table selection check

The browser check exposed a missing source anchor for native selections in a table cell in the stock reader. The fix verifies the original cell and the complete grid before using the document’s cell and row separators to compute offsets. This check runs when reading a selection. The renderer also registers each cell on creation, which can add work during rendering.

[Separate Chromium measurements](results/cell-find.jsonl) isolate the renderer change from Wasm. The control uses `8355bb3`. Both sides use the station manual with the JavaScript parser. Each paired run alternates order. The first two rows start from the complete model via `?name=scorro-preparsed&fixture=manual&chapters=1280`. The other rows use the native reopen driver and include parsing before Find. All times are median milliseconds.

| Workload | Pairs | Find before | Find after |
| --- | ---: | ---: | ---: |
| Post-scroll | 6 | 83.4 | 92.5 |
| Post-scroll with timing marks | 10 | 84.0 | 83.6 |
| Immediate | 8 | 86.5 | 78.0 |
| Immediate repeat | 8 | 73.5 | 81.0 |

In `find-trace` mode the time between the `find-start` and `find-return` marks was 64.85 ms before and 68.70 ms after. The call was faster in six of ten pairs. The user-facing Find measurement also includes centering and two animation frames. These small samples disagree on direction. A no-regression claim needs more evidence.

## Reusing the prepared worker

The default worker checks eligibility when it receives the document. It starts the two optional requests together and gives them a shared 250 ms deadline. An import can finish after the timeout, but only the winning result can install a parser. The existing worker terminates on completion or cancellation. No parser or document state crosses revisions.

The adapter now uses `TextEncoder.encodeInto` with a reusable Wasm buffer of up to three bytes per UTF-16 unit. Rust reads only the written bytes. A single scan over each plain text event checks punctuation, escapes and possible autolinks. The binary is 249,665 bytes, or 96,633 bytes gzipped. This version reserves more space up front for ASCII to avoid creating and copying a separate encoded array.

The [worker corpus](results/lazy-corpus.jsonl) matched the whole-file JavaScript parser on all 24 large repository documents and nine generated cases. It checked both assets were skipped on the large prose report. The worker fell back to JavaScript on blocked and stalled adapter imports. It also recovered after cancellation and used the prepared worker for the next technical document. The [direct comparisons](results/lazy-model.jsonl) and [upstream fixtures](results/lazy-spec.jsonl) retained the previous acceptance counts with matching trees and positions.

### Loading and rendering results

The competitive worker grew from 155,159 to 156,449 bytes. The playground worker grew from 155,159 to 156,471 bytes. Both load a 4,215-byte adapter on demand, eliminating the second copy of the JavaScript parser in the split build. Sizes exclude compression and the separate Wasm binary.

Each row reports median milliseconds over six alternating Chromium 159 pairs. The [cold comparison](results/lazy-workers.jsonl) measures stock JavaScript and the new trial from worker creation to a complete searchable model. The [prepared comparison](results/lazy-prepared.jsonl) gives each build a fresh worker and waits for its message handler before starting the clock. It compares the split design and the new design with the same Rust binary. Both include document transfer, any optional requests, parsing and assembly.

| Document | Cold JS | Cold trial | Prepared split | Prepared reused | Reuse wins |
| --- | ---: | ---: | ---: | ---: | ---: |
| Host protocol | 112.30 | 92.65 | 134.20 | 68.55 | 5/6 |
| Development | 141.90 | 113.75 | 133.85 | 75.50 | 6/6 |
| Performance | 279.50 | 124.15 | 139.90 | 95.75 | 6/6 |
| Compatibility | 206.05 | 132.35 | 135.25 | 90.70 | 5/6 |
| Meridian, 1,280 chapters | 146.00 | 185.35 | 146.90 | 116.00 | 4/6 |

Reusing the worker finished sooner in 22 of 24 prepared technical opens. Both builds reused their worker on Meridian and fetched neither optional asset. Meridian took longer in five of six cold pairs. The large swings on this JavaScript workload warrant caution about host variability and worker startup overhead.

[Browser measurements](results/lazy-browser.jsonl) start from text with preloaded fonts. They include the preview, rendering and two animation callbacks. In six pairs the performance guide painted in 359.00 ms versus 498.85 ms for stock Scorro and the manual in 351.35 versus 444.75 ms. Both won every pair. The protocol guide took 251.45 versus 240.10 ms. The manual's first content arrived later at 82.50 versus 59.25 ms. Its native Find median rose from 32.45 to 33.50 ms. These measurements include local network requests and can vary by a frame or more.

### Complete DOM and native Find

The [first six rounds](results/lazy-large.jsonl) and [repeat](results/lazy-large-repeat.jsonl) each used all renderer orders with fresh Chromium processes on the shared Linux host. The [first immediate Find run](results/lazy-native.jsonl) and [repeat](results/lazy-native-repeat.jsonl) used the playground, with 16 searches per build overall. All times below are combined medians in milliseconds for the 2.75 MB report.

| Milestone | Stock Scorro | markdown-it | Trial |
| --- | ---: | ---: | ---: |
| First prose | 28.4 | 1,281.8 | 25.6 |
| Complete DOM | 1,468.0 | 1,310.6 | 1,367.5 |
| Font-ready frame | 1,487.2 | 2,225.1 | 1,392.1 |
| Post-scroll Find | 165.2 | 198.5 | 155.8 |
| Immediate Find | 167.5 | — | 156.5 |

Both Find medians improved in each run. Complete DOM beat stock Scorro in nine of twelve rounds and markdown-it in four. The gap to markdown-it grew from 13.3 ms in the first run to 131.2 ms in the repeat. The combined gap was 56.9 ms. Meridian takes the JavaScript path throughout, so these numbers cannot establish a Rust speedup. The trial remains isolated from the shipping renderer.

## Bounded routing and table handling

Standalone one-line HTML comments become inert mdast HTML. Inline and multiline HTML stay with JavaScript. GFM code spans in table cells can contain an escaped pipe. The adapter preserves the original source range while removing the escape from the displayed value.

Pulldown-cmark can pad or truncate a table row to the header width. For an isolated top-level data row with explicit outer pipes and extra or missing cells, the worker can ask the existing GFM tokenizer to parse the original row under a synthetic header. It discards that header and rebases all positions. Rows that might depend on document labels, contain escapes or require special handling take the conservative path. After four row attempts in a region, a fifth uneven row sends the whole region back to JavaScript. The direct parser always declines these rows without an explicit GFM callback.

The [split worker corpus](results/split-corpus.jsonl) compares the entire worker tree against the independent JavaScript tree, including all source ranges. All 24 large repository files and nine generated inputs matched. Separate checks held the Wasm response open, canceled another in-flight load and opened a new document. On repository files, 255 regions used Rust, 16 went directly to JavaScript and one retried 6,935 UTF-16 units. The compatibility guide needed one 579-unit row parsed separately, avoiding a 17,582-unit region retry. Region statistics include overlapping headings and exclude compact prose and repeated templates.

[Direct model measurements](results/final-model.jsonl) cover whole files independently of worker routing. At `28140be`, direct acceptance increased from 120 to **127 of 144** tracked Markdown files, from 682 to **691 of 730** heading fragments and from 18 to **21 of 24** large files containing backticks. It accepted 1,571 of 2,028 generated block pairs. Every accepted tree matched. Warm document creation for the host protocol guide took a median of 28.59 ms in JavaScript and 2.08 ms in Wasm, including encoding, reconstruction, freezing and heading indexing. That earlier binary was 251,047 bytes, or 97,074 bytes gzipped.

[Fixture checks](results/spec.jsonl) use 694 Markdown inputs from the pinned pulldown-cmark crate. They compare accepted trees with the JavaScript parser, including positions. The initial comparison exposed five mismatches. Guards now decline ambiguous escapes, fence indentation, list endpoints in nested quotes and table continuations. All 200 accepted inputs matched. The remaining 494 use JavaScript. This measures compatibility with Scorro’s tree and says nothing about whether either parser produces the upstream expected HTML.

### Worker startup and delivery

An earlier [transfer experiment](results/transport.jsonl) validated the Rust records in the worker, transferred bounded typed arrays and decoded them again on the main thread. Both sides used the same Wasm parser. Transferring records lost on four of five median comparisons, including the generated technical manual. The default prototype retains ordinary structured cloning for rich nodes.

### Prose and technical workers

Set `VITE_WASM_SPLIT=1` to repeat the earlier two-worker design. The [router](route.mjs) checks the bounded samples before selecting a worker. On technical files the [separate entry point](technical.ts) imports the same Scorro worker with the Wasm trial enabled. A prepared JavaScript worker has received no document and is terminated if the input needs the technical worker. On prose the loader can reuse the prepared JavaScript worker.

The [build check](build.mjs) found the same 155,159 bytes in the ordinary parser worker for both controls and candidates. The extra technical worker was 160,203 bytes for the competitive build and 160,225 bytes for the playground, before compression. The additional build size and possible loss of prewarming for technical documents matter for a shipping package.

The [large comparison](results/split-large.jsonl) uses six fresh-process rotations. [Immediate native Find](results/split-native.jsonl) uses eight opens per build in the playground. The stock JavaScript worker handled Meridian throughout. The trial beat the current renderer in five of six Complete DOM pairs and four of six post-scroll searches. It missed the markdown-it completion target by 194.5 ms. The 3.5 ms increase in immediate Find misses the strict target even though it is small. Runs on a shared host varied substantially. Do not attribute a difference between these two JavaScript paths to Rust.

| Split workers, medians in ms | Current Scorro | markdown-it | Trial |
| --- | ---: | ---: | ---: |
| First prose | 25.5 | 1,144.9 | 24.1 |
| Complete DOM | 1,486.0 | 1,166.5 | 1,361.0 |
| Post-scroll Find | 166.9 | 191.5 | 155.8 |
| Immediate Find | 141.5 | — | 145.0 |

The [worker measurements](results/split-workers.jsonl) cover cold startup, module fetching where eligible, parsing, delivery and assembly. The trial reduced median time to a complete model on each technical guide.

| Input | Current median ms | Trial median ms | Trial faster |
| --- | ---: | ---: | ---: |
| Host protocol | 128.80 | 81.20 | 6/6 |
| Development | 117.85 | 91.05 | 4/6 |
| Performance | 270.45 | 129.30 | 6/6 |
| Compatibility | 190.05 | 121.30 | 5/6 |
| Meridian, 1,280 chapters | 194.80 | 141.45 | 4/6 |

[Rendering and Find](results/split-browser.jsonl) use six alternating pairs with preloaded prose fonts on a local origin. Both clocks include two animation callbacks. Each run checks the selected route, indexed match, source anchor and visible native selection. The first pair for each document also checks full trees and headings. An additional blocked module request opened successfully with JavaScript.

| Input | Current painted ms | Trial painted ms | Trial faster | Current Find ms | Trial Find ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Compatibility | 278.20 | 222.15 | 5/6 | 55.80 | 37.35 |
| Performance | 510.35 | 377.55 | 6/6 | 29.95 | 35.55 |
| Protocol | 183.90 | 152.50 | 5/6 | 37.85 | 30.65 |
| Manual | 433.30 | 302.45 | 6/6 | 34.10 | 33.40 |
| Html | 211.55 | 195.10 | 5/6 | 36.95 | 34.50 |
| Quote | 192.75 | 149.45 | 6/6 | 37.45 | 29.90 |
| Math | 194.30 | 191.35 | 3/6 | 35.80 | 40.40 |
| Bare URL | 279.70 | 208.15 | 4/6 | 50.05 | 33.30 |
| Meridian, 80 chapters | 246.00 | 248.80 | 4/6 | 34.70 | 33.55 |

The technical manual and the three repository guides had 17–30% lower median time to paint. First content took longer for the manual, compatibility guide and performance guide. Find on the performance guide rose from 29.95 to 35.55 ms and on the inline math case from 35.80 to 40.40 ms. These mixed results and the extra worker asset are reasons to keep the trial separate from the public engine.

### Single worker comparison

Set `VITE_WASM_SINGLE=1` on the build and browser commands to keep the adapter in the ordinary worker and make the routing decision inside it. On this earlier run, [Complete DOM and post-scroll Find](results/final-large.jsonl) both missed the targets. [Immediate Find](results/final-native.jsonl) increased from 150 to 178 ms. The two arrangements had separate controls, so their absolute timings should not be compared directly.

The [single worker corpus](results/final-corpus.jsonl) also matched the independent parser on every document.

The [cold worker comparison](results/final-workers.jsonl) used six alternating pairs of fresh Chromium contexts per document. The clock starts before calling `loadDocument` and stops on resolution. It includes worker startup, any module request, parsing, transfer and model assembly. All four repository guides improved in at least five pairs. The large synthetic report stayed on JavaScript and took longer at the median. No Wasm request occurred on that report.

| Input | Current median ms | Trial median ms | Trial faster |
| --- | ---: | ---: | ---: |
| Host protocol | 125.80 | 78.00 | 6/6 |
| Development | 118.45 | 92.70 | 5/6 |
| Performance | 239.80 | 102.25 | 6/6 |
| Compatibility | 184.50 | 106.75 | 6/6 |
| Meridian, 1,280 chapters | 139.35 | 153.45 | 2/6 |

#### Single worker rendering and search

[Rendering results](results/final-browser.jsonl) use Chromium 159 on shared Linux, a local origin and preloaded prose fonts. Painted time includes two animation callbacks after readiness. Native Find includes centering and two callbacks. Every run checks routing, requests, indexed hits, anchors and a visible native match. The first pair for each input compares the entire tree and headings outside the timed interval. A single blocked request test also completed successfully through JavaScript.

| Input | Route | Current painted ms | Trial painted ms | Trial faster | Current Find ms | Trial Find ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Compatibility | Wasm with one JS row | 275.40 | 235.00 | 5/6 | 48.25 | 36.10 |
| Performance | Wasm | 421.15 | 293.95 | 6/6 | 31.50 | 33.10 |
| Host protocol | Wasm | 204.45 | 201.30 | 4/6 | 40.35 | 39.25 |
| Technical manual | Wasm | 431.15 | 282.70 | 6/6 | 33.60 | 33.65 |
| HTML | Mixed | 210.85 | 190.85 | 3/6 | 38.20 | 40.35 |
| Blockquote | Wasm | 179.15 | 215.05 | 1/6 | 42.25 | 31.90 |
| Inline math | Mixed | 247.15 | 265.70 | 3/6 | 40.65 | 30.25 |
| Bare URL | Mixed | 198.85 | 188.90 | 4/6 | 35.90 | 34.15 |
| Meridian, 80 chapters | JS | 197.25 | 188.85 | 4/6 | 33.55 | 33.20 |

The performance guide and generated manual finished sooner in all six pairs. The blockquote and inline math cases had slower median paint. The first content callback for the three repository guides came 5.7 to 8.5 ms later at the median. Some Find medians rose. The short sample and variable host load make small differences hard to interpret. Keep the implementation experimental.

## Previous section parser results

[Direct model checks](results/extended.jsonl) compared each accepted tree to Scorro’s whole-file parser, including UTF-16 positions. At `28140be`, direct coverage grew from 50 to **120 of 144** tracked Markdown files, from 534 to **682 of 730** heading fragments and from 1 to **18 of 24** large documents containing backticks. The parser also accepted 1,589 of 2,028 generated pairs of neighboring Markdown blocks. Every accepted tree matched. Warm document creation for the protocol guide measured 42.52 ms in JavaScript and 4.06 ms with the expanded adapter over twelve pairs. That binary was 246,872 bytes, or 95,482 bytes gzipped.

[Browser corpus checks](results/selective-corpus.jsonl) compared the complete worker tree for all 24 large files and six synthetic cases to independent whole-file parsing. All matched. Every large repository file used Wasm for some work. Of 183 calls to the section parser’s body parser, 156 succeeded in Wasm, 21 went directly to JavaScript and six retried in JavaScript. The longest declined region was 18,042 UTF-16 units. These counts exclude compact prose and reused sections. Input lengths in the counters include overlap for heading verification and any speculative retries.

### Competitive comparison

The [broad trial](results/corpus.jsonl) tried any large file with backticks. On the 1,280-chapter report, only three calls reached Rust successfully, totaling 732 UTF-16 units out of a 2,740,033-unit document. Most of the input already used Scorro’s compact prose path or repeated sections. The selective trial skips Wasm on this workload. It checks the overhead of leaving the new code in the worker.

[Complete DOM and post-scroll Find](results/large.jsonl) use six balanced rotations in fresh Chromium processes. [Immediate Find](results/native.jsonl) uses eight opens per build in alternating playground sessions. The broad trial beat the control for Complete DOM in three of six rotations. The result missed both the markdown-it goal and the post-scroll Find target.

| Broad trial, medians in ms | Current Scorro | markdown-it | Trial |
| --- | ---: | ---: | ---: |
| First visible prose | 25.0 | 1,152.6 | 23.3 |
| Complete DOM | 1,337.6 | 1,155.5 | 1,288.3 |
| Post-scroll Find | 142.5 | 216.8 | 153.6 |
| Immediate Find | 178.5 | — | 152.5 |

The [selective comparison](results/selective-large.jsonl) and [immediate Find checks](results/selective-native.jsonl) passed both Find targets and missed the Complete DOM target by 191.6 ms. Scorro used JavaScript on both sides of this test. Timing differences between two JavaScript paths on this shared machine give a sense of variability. They provide no evidence of faster Rust parsing on Meridian.

| Selective trial, medians in ms | Current Scorro | markdown-it | Trial |
| --- | ---: | ---: | ---: |
| First visible prose | 35.2 | 1,225.4 | 28.8 |
| Complete DOM | 1,453.8 | 1,241.9 | 1,433.5 |
| Post-scroll Find | 167.4 | 205.8 | 165.1 |
| Immediate Find | 180.0 | — | 144.5 |

### Cold worker results

The [worker comparison](results/workers.jsonl) times the public `loadDocument` promise including worker startup, any Wasm fetch, parsing, transfer and assembly. Each pair uses fresh Chromium contexts with a local origin. Order alternates each round. The separate corpus check above verifies full trees.

| Document | Current median ms | Trial median ms | Trial faster |
| --- | ---: | ---: | ---: |
| Host protocol | 101.25 | 67.65 | 6/6 |
| Development | 101.65 | 82.70 | 5/6 |
| Performance | 214.55 | 185.55 | 6/6 |
| Compatibility | 146.20 | 164.10 | 2/6 |
| Meridian, 1,280 chapters | 113.15 | 138.80 | 0/6 |

The mixed compatibility document spent more of its input in JavaScript than Wasm. On Meridian the candidate loaded no Wasm and still took longer in every worker pair. Investigate worker startup, routing scans and scheduling before integrating this design. Treat these cold results separately from warm model creation and visible rendering.

### Rendering and native Find

The [selective run](results/selective.jsonl) uses the same two-frame paint and search checks as the original trial below. Medians are milliseconds across eight alternating pairs. Every open checked the route, Wasm request, indexed match, anchor and visible native selection. Both opens in the first pair also checked the full worker tree and headings. A separate blocked download check completed in JavaScript.

| Input | Route | Current painted | Trial painted | Trial faster | Current Find | Trial Find |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Protocol guide | Wasm | 204.65 | 210.80 | 3/8 | 38.30 | 52.90 |
| Technical manual | Wasm | 450.65 | 316.70 | 8/8 | 33.40 | 33.40 |
| HTML | Mixed | 239.80 | 218.25 | 5/8 | 35.10 | 37.25 |
| Blockquote | Wasm | 224.55 | 204.25 | 6/8 | 38.85 | 41.70 |
| Inline math | Mixed | 208.55 | 208.85 | 6/8 | 57.05 | 32.50 |
| Bare URL | Mixed | 233.35 | 259.20 | 2/8 | 38.70 | 30.85 |
| Meridian, 80 chapters | JS | 200.05 | 216.50 | 3/8 | 33.80 | 33.80 |

The strongest result is the generated manual at 30% lower median time to paint. The quote case now stays in Wasm. HTML and inline math take one region directly to JavaScript. With a late bare URL, Rust declined one 14,947-unit region and accepted seven others. Retrying only that region still cost time in this case. A warm model benchmark alone cannot predict browser opening or search times.

## Original whole-document trial

These measurements describe the original prototype before adding the section adapter. The commands above exercise the current implementation.

The [model run](results/model.jsonl) uses Node 26.13.0, Rust 1.99.1 and the engine at `28140be`. One warmup precedes twelve alternating pairs. The clock includes input encoding, parsing, reconstruction, freezing and heading indexing. A warm instance already has compiled code and allocated buffers. The 245,886-byte Wasm file compressed to 95,154 bytes with gzip.

On [the host protocol guide](../../docs/host-protocol.md), building a searchable document took **37.53 ms in JavaScript and 2.62 ms with Wasm** at the median. The adapter accepted 50 of 144 tracked Markdown files and 534 of 730 sections split at level-one or level-two headings. All accepted trees matched, including source positions. Section coverage only tests the grammar. The worker makes one decision per document. Additional checks compare indexed matches, source ranges and anchors.

The [initial run](results/initial.jsonl) awaited the adapter even when it would immediately return to JavaScript. The math case finished later in all eight pairs. The [second run](results/guard.jsonl) checked eligibility synchronously before awaiting Wasm and asserted which pages requested the binary. The math case then finished sooner in five pairs without a Wasm fetch. However, input with HTML near the end went through both parsers and finished later in all eight pairs. The [final run](results/browser.jsonl) adds the early HTML and carriage-return checks and a separate late rejection for a blockquote. These runs used Chromium 159 on a shared Linux host. Each pair alternates the order of two fresh browser contexts, with the same 1280 × 860 viewport and preloaded prose fonts. The origin is local. Network latency in a deployed application can be higher.

`first` marks the first stage callback with content. `drawing` marks the first authoritative append. `ready` marks the final append. `painted` waits two animation callbacks after readiness. `find` includes native search, centering and two frames to check the destination. These clocks differ from the [competitive renderer benchmark](../competitive/README.md). Every run checks the selected route, indexed hit, anchor and visible native match. The first pair for each input also checks the complete model and headings outside the clocks.

Final run, eight pairs per row. Times are medians in milliseconds. The manual has 240 generated sections with Japanese text, emoji, code, links, lists and tables. The HTML, math and blockquote cases append one construct to the guide. Meridian uses 80 chapters.

| Input | Trial route | JS painted | Trial painted | Trial faster | JS Find | Trial Find |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Protocol guide | Wasm | 207.35 | 189.55 | 5/8 | 42.95 | 41.75 |
| Manual | Wasm | 460.10 | 296.40 | 8/8 | 33.70 | 33.70 |
| HTML | JS bypass | 202.20 | 207.70 | 4/8 | 34.15 | 32.15 |
| Blockquote | Wasm declined, JS retry | 198.10 | 268.80 | 0/8 | 46.70 | 37.90 |
| Math | JS bypass | 180.30 | 202.10 | 2/8 | 43.40 | 38.15 |
| Meridian | JS bypass | 273.15 | 266.35 | 5/8 | 32.95 | 33.45 |

The strongest repeatable gain was on the generated manual. On the guide the first content callback took 43.0 ms versus 41.8 ms in the control. Both Wasm workloads had similar or faster median Find in this run. The preceding run had slower Find on both. A blocked Wasm request completed correctly through JS. The blockquote case illustrates the cost of discovering unsupported syntax late. These results do not establish a no-regression guarantee. Before production use, measure routing and fallback on diverse inputs, avoid paying twice for long mixed documents, and repeat the existing immediate and post-scroll Find comparisons across browser engines.
