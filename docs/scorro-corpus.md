# Scorro reading corpus

Run `pnpm bench:scorro:corpus` after `pnpm install --frozen-lockfile` and `pnpm exec playwright install chromium`. The command checks the parser, builds an isolated production playground, serves it on loopback port 5199, and drives Chromium. It needs no account, private documents or inference service.

The [benchmark workflow](../.github/workflows/bench.yml) runs on pushes to main, pull requests affecting the reader or its inputs, and manual dispatch. The job summary includes the table and budget failures. Download the `scorro-corpus` artifact to inspect the individual measurements. Locally, the same files are in `test-results/scorro-corpus/{report.md,results.json}`.

## Inputs

The [fixture list](../bench/corpus/fixtures.ts) is closed. The JSON records the byte count and SHA-256 of each UTF-8 input. Compare only matching fingerprints, environments and browser versions.

| Case | What the reader opens |
|---|---|
| protocol | This repository's [host protocol](host-protocol.md), including shell and JSON examples, headings and tables |
| notes | Five [sample documents](../samples) joined with mixed line endings, a multilingual sentence and a final search target. Includes frontmatter, raw HTML, images, tasks, footnotes and alerts |
| equations | 80 generated experiments with 160 inline and 80 display equations |
| code | A generated README with 210 four-backtick TypeScript fences containing apparent headings and triple backticks |
| table | One generated GFM table with 1,200 rows and 9,600 body cells |
| lists | 120 generated inspections, each nine task levels deep |
| prose | One unbroken opening paragraph of 2,100 generated sentences followed by the target |
| meridian | 80 chapters of the [existing synthetic report](../bench/scorro-report.ts), with 480 links resolved by a late definition |

The [parser test](../tests/scorro-corpus.test.ts) compares every expanded streaming tree with the full Markdown parser, including nested source positions. It checks that each unique target maps back to the right source. The browser verifies rendered structures, rejects active content and unexpected page errors, and exercises both search paths on every open. These checks complement the existing [controlled reader comparison](../bench/competitive). The corpus uses Sidelit's playground and measures no competing reader.

## How to read the numbers

Each case gets a new Chromium process, a 1280 × 860 viewport and three consecutive opens in one tab. The bundled sample loads before the first measurement. The input bytes stay the same and each open has a distinct filename and revision identity. Timings are in milliseconds. Each column uses the median of the three opens except where marked.

- **First** starts at the file input change event, after Playwright's transfer. It ends on the animation frame that observes the expected opening text with room for its first line in the reader. This includes decoding, worker startup and any preview. It measures DOM visibility before paint.
- **Ready** uses the same clock until the full document is ready. Ready 1 and Ready 3 retain the first and third open individually.
- **Open gap** is the longest interval between frame callbacks during each open, including the first interval from the change event. **Long task** is the longest reported main-thread task starting during the open, or zero when none was reported. Frame gaps can also include scheduling delays and layout.
- **Scroll gap** is the largest callback interval during 24 scripted scroll steps of 180 pixels once fonts are ready. The viewport must advance at least 500 pixels.
- **Browser Find** times Chromium's `window.find`, centering the exact selected range and waiting two frames. **Scorro Find** starts at the input event in the open search field and ends on the first frame with the expected result in view. It must report a single match. Both searches start at the top and aim near the end. Scorro runs second, after browser search has touched offscreen content. Their timings have different boundaries.
- **Peak RSS** is the highest Linux renderer high-water mark across opens in MiB. The JSON includes the initial reading and RSS after every search cycle. This includes the sample and earlier allocations in that renderer. It excludes other browser processes. No GC is forced. Other operating systems report no RSS.

The [budget checks](../bench/corpus/report.ts) catch large regressions on shared CI hosts. First must stay within 500 ms and ready within 1,200 ms (3,000 for equations and the table). The ceilings for open gap and long task are 250 ms, scroll gap and Scorro Find 125 ms, browser search 300 ms, and peak renderer memory 768 MiB. Check all three samples when investigating a change. A single slow open can disappear in the median. Reproduce a case against the last build with `pnpm exec playwright test --config bench/corpus/playwright.config.ts -g table`, substituting another case name as needed. This overwrites the local report.

These are headless Chromium runs. Native app launch, file picker time, WKWebView, phone interaction and GPU presentation need separate measurements.

## Full engine pass on 19 December 2026

All 24 opens passed in the [final run](../bench/corpus/engine-pass.json). Across the eight cases, median time to the first line ranged from 48 to 127 ms. Median full readiness ranged from 100 to 468 ms. The nine-level task lists had the largest median frame gap during opening at 85 ms and a 98 ms median longest task. The [paired trials](#paired-rendering-results) isolate the table and equation changes from ordinary run-to-run variance.

## Initial corpus run on 19 December 2026

The [raw samples](../bench/corpus/results.json) are from a shared AMD EPYC-Milan Linux host with Playwright Chromium 159.0.8154.6. The numbers below are medians in ms across three opens, except the individual ready times and peak renderer RSS in MiB.

| Input | Bytes | First | Ready | Ready 1 | Ready 3 | Open gap | Long task | Scroll gap | Browser Find | Scorro Find | Peak RSS |
|--|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| protocol | 68184 | 73 | 190 | 235 | 181 | 54 | 0 | 20 | 34 | 5 | 219 |
| notes | 12336 | 120 | 120 | 128 | 74 | 26 | 0 | 21 | 33 | 2 | 196 |
| equations | 11698 | 85 | 746 | 789 | 742 | 29 | 0 | 24 | 37 | 10 | 242 |
| code | 148236 | 68 | 265 | 258 | 265 | 31 | 0 | 23 | 33 | 8 | 251 |
| table | 89935 | 73 | 573 | 573 | 490 | 79 | 73 | 24 | 68 | 12 | 331 |
| lists | 74261 | 77 | 336 | 260 | 380 | 75 | 82 | 30 | 33 | 18 | 262 |
| prose | 229933 | 136 | 136 | 183 | 136 | 57 | 0 | 26 | 33 | 20 | 208 |
| meridian | 171569 | 71 | 127 | 91 | 138 | 23 | 0 | 31 | 33 | 11 | 225 |

The first exploratory run exposed the 89,935-byte table. Its opening paragraph took 690 ms, readiness 706 ms, the longest opening gap 287 ms, and peak renderer memory reached 437 MiB. With early preview, parsing for simple table rows and batched delivery and rendering, those measurements were 73 ms, 573 ms, 79 ms and 331 MiB. At this stage the entire table still took over half a second. The benchmark now checks every row in order.

These figures compare the initial and final sequences of three opens on a shared host. We tried several batch sizes in between. Moving the preview threshold from 131,072 to 32,768 UTF-16 units also brought the nested lists’ first line from 314 ms in the previous trial to 77 ms here. Only the final run has retained raw samples. The harness also gained long-task observation and began checking the first line instead of the entire opening paragraph, which fits on a single line in this case. Use these as local observations. A controlled comparison would alternate builds with identical instrumentation.


## Paired rendering results

On the same host, compare the [individual measurements](../bench/corpus/graphics.json) for commit `8b6ab5a` and the subsequent changes to table and equation rendering. Each build opened each document three times in a new Chromium process, twice. We reversed build order in the second round. The medians below use all six opens per build. These documents are too short to trigger deferred layout.

| Workload | Measurement | Before | After |
|---|---|---:|---:|
| 1,200 rows | First line | 81 ms | 73 ms |
| 1,200 rows | Ready | 593 ms | 453 ms |
| 1,200 rows | Worst frame gap per open | 108 ms | 44 ms |
| 1,200 rows | Opens with a task of at least 50 ms | 6 of 6 | 1 of 6 |
| 240 equations | First line | 111 ms | 106 ms |
| 240 equations | Ready | 868 ms | 447 ms |
| 240 equations | Worst frame gap per open | 37 ms | 34 ms |

The table’s sequential station IDs grow wider as the reader appends rows. Accounting for the last row early avoided a late column resize in most runs. One updated open still recorded a 77 ms task. A wide intermediate row can still cause reflow. Equations in this fixture often share the same KaTeX layout with different numbers. The speedup depends on that repetition. [Renderer tests](../tests/scorro-render.test.ts) compare the resulting markup with fresh renders.

To repeat the comparison, run the corpus command on each revision, then run `pnpm exec playwright test --config bench/corpus/playwright.config.ts -g 'equations|table'` on each built playground in alternating order. Save the JSON after each run. Keep the host, fixture hashes and Chromium version fixed.

## Retaining passages across revisions

The [embedded reader trial](../bench/corpus/lifetime.mjs) exercises a single public `createReader` in a local production build. It keeps a verified anchor from each revision alive after the reader is gone. Run on Linux with Chromium. Use an unused output directory per build.

```sh
pnpm exec node bench/corpus/lifetime.mjs test-results/lifetime build
SCORRO_CHECK_HEAP=1 pnpm exec node bench/corpus/lifetime.mjs test-results/lifetime 200 > test-results/lifetime.jsonl
pnpm exec node bench/corpus/lifetime-summary.mjs test-results/lifetime.jsonl
```

The default cycle contains seven 80-chapter, two 420-chapter and one 1,280-chapter Meridian reports. Each has a unique revision line and file identity. To override the cycle, append a comma-separated sequence of chapter counts after the open count. Append `discard` after that sequence for a control that still captures and verifies each passage but drops the anchor. No application data or file transfer enters this test.

Each [open](../bench/corpus/lifetime/reader.js) includes replacing the previous revision. The clock starts after creating the input. The trial checks the first paragraph’s text and bounds, scrolls by 120 pixels on animation frames while opening, then times a first query for the final reference. Ready is sampled on the first animation frame after the open promise resolves. The summary gives medians and maxima in milliseconds. Search covers `reader.find`. Reveal includes search and the synchronous `reader.reveal`. Visible includes both plus the next frame and viewport check. The moving gap measures the longest frame interval after scrolling begins until opening completes, excluding opens where the pane never moved. Rendering speed, article height and quick-switch eligibility affect how many frames can scroll. This test does not emulate touch or wheel input.

The final sample follows disposal, a 250 ms wait and an explicit collection. The harness checks that fewer than 1,000 extra nodes remain. With `SCORRO_CHECK_HEAP=1` it also checks the JS heap against its initial size plus 12 MiB of slack and 1 MiB per started group of 1,024 short anchors. These bounds apply to this synthetic workload. The [retention measurements](performance.md#retained-passages-and-first-screen-rendering) distinguish peak process memory from live JS after teardown.

## Repeated opens and memory

Run `pnpm bench:scorro:reopen` with local Linux Chromium and Node 24. The [reopen harness](../bench/corpus/reopen.mjs) uses the built playground, CDP and Linux process counters. To compare two saved builds, pass the current directory first and the baseline second. The comparison runs both orders, with a fresh Chromium process for each workload.

```sh
pnpm exec node bench/corpus/reopen.mjs test-results/pass-final test-results/pass-base
SCORRO_DISK_INPUT=1 pnpm exec node bench/corpus/reopen.mjs test-results/pass-final test-results/pass-base switch
```

Both builds use the same [Meridian generator](../bench/scorro-report.ts). Consecutive opens alternate between the original 1,280-chapter report and a revised copy with a different file identity. All search paths must reach the expected final reference. Each session ends by replacing the report with a short note.

The first command retains the standard Playwright buffer transfer, which can allocate substantially in Chromium while the previous document is still on screen. The optional second command writes the same generated bytes to a temporary directory and passes file paths to Playwright. Rows from that run include `"disk":true`. Keep these samples separate when [comparing peak memory](performance.md#peak-memory-and-native-search-variability). Neither mode forces collection during opening, switching or searching.

| Workload | What happens |
| --- | --- |
| Switch | Open four reports, wait for each to finish, use Scorro Find, close Find and wait 800 ms before the next file. |
| Native | Open four reports. Immediately use Chromium’s `window.find`, center the result and check it after two frames. |
| Settled | Open one report, wait at least five seconds and repeat the native search. Track the largest interval between animation frames during the wait. |

For a separate comparison of quick lookups, append `early-switch` to the two-build command. Find starts as soon as the new article and enabled button appear. Each of four opens must show the exact last reference before the 800 ms wait. This optional workload can replace a report while it is still drawing. It records elapsed time from the Playwright file transfer through verification. See the [early navigation harness and samples](../bench/competitive/results/early-navigation/) for the separate frame-based measurement of first Find and Contents jumps.

The process peak includes prior opens in that session, browser allocations, parsing and search. The `closed` sample is taken 250 ms after the note replaces the report. Only then does the harness request garbage collection. The `collected` sample checks for a substantial retained DOM or JS heap. An old report contributes around 75,000 DOM nodes. A small live set after collection does not guarantee that the operating system immediately recovers resident memory. Chromium controls collection during real use.

On eligible desktop panes, bounded reports now lay out in groups as they arrive. Replacing a large report quickly without selecting text or scrolling by a viewport or less favors deferred layout on the next open. See the [layout policy](architecture.md#progressive-layout) and [paired browser Find measurements](performance.md#progressive-desktop-layout-and-native-find). The earlier results below used a different policy.

### Local comparison on 19 December 2026

The [12 Chromium sessions](../bench/corpus/reopen.jsonl) compare `8b6ab5a` and the updated engine on the same Linux machine as the table measurements. The sequence was before, after, after, before. Both runs per build are shown because collection timing can change the peak substantially.

| Workload | Previous peak MiB | Updated peak MiB | Previous native search | Updated native search |
| --- | ---: | ---: | ---: | ---: |
| Switch | 657, 657 | 486, 516 | — | — |
| Native | 927, 924 | 768, 928 | median 1,118 ms | median 1,030 ms |
| Settled | 413, 431 | 429, 431 | 266, 296 ms | 242, 306 ms |

With Scorro Find and fast file changes, the updated reader avoided roughly 140–170 MiB of peak resident memory in these runs. Browser Find can force layout through the entire document immediately. Its highest peak stayed near 930 MiB. After five seconds of idle time, search results overlapped and the longest measured frame intervals during the wait were 40 and 35 ms before, 32 and 33 ms after.

After replacing the report and collecting garbage, all sessions had 152 DOM nodes and 152–166 MiB of resident memory. The [embedding tests](../browser/scorro-embed.spec.ts) separately check that holding one detached paragraph cannot keep the original document object alive and that replacing a report cancels pending background layout. These measurements cover Chromium on Linux. Repeat on native devices before setting memory expectations for a phone or a Mac.

## One-paragraph updates

The [production reader benchmark](../bench/corpus/update.mjs) changes one sentence in an open document. It compares Scorro's `reader.update` and `reader.open` on identical full snapshots. This measures a revision of an existing page. Cold starts, initial Complete DOM and comparisons with other engines are separate workloads.

```sh
pnpm --silent bench:scorro:update 7 > /tmp/scorro-reopen.jsonl
pnpm --silent bench:scorro:update 20 --find > /tmp/scorro-find.jsonl
pnpm exec node bench/corpus/update/summary.mjs /tmp/scorro-reopen.jsonl /tmp/scorro-find.jsonl
```

Run the [summary](../bench/corpus/update/summary.mjs) without arguments to check the recorded samples. The local performance check targets at least a tenfold reduction in median time to ready. It flags a median same-page native Find slowdown above 10% for investigation. That tolerance accounts for timing noise. Inspect both Find comparisons before making performance claims.

**Fresh pages** · [Seven pairs](../bench/corpus/update/reopen.jsonl) per input on headless Linux Chromium 159.0.8154.6. Each operation starts in a new page with the original document open, the fonts ready and a previous search for the last reference. The order alternates. Meridian changes a paragraph with emphasis and a reference link in chapter 640 of 1,280. The manual changes its introduction before 1,280 sections with tables, code and lists.

| Median milliseconds | Meridian update | Meridian reopen | Manual update | Manual reopen |
| --- | ---: | ---: | ---: | ---: |
| Ready | 9.1 | 404.7 | 3.9 | 1,476.2 |
| Elapsed through two animation frames | 32.3 | 428.8 | 31.3 | 1,502.9 |
| Indexed Find for new text | 5.7 | 6.6 | 2.3 | 7.3 |
| Native Find for last reference | 145.0 | 946.4 | 70.5 | 60.2 |

Ready ends at promise resolution. The frame measurement includes that interval and gives the browser time for layout. It does not measure display hardware. The supplied strings are already in the browser. Each update kept the original heading mounted, started zero workers and found the changed text. Native Find uses Chromium's `window.find`. The reader must map its selection to the correct revision and source offset. A quick reopen of a large report can defer offscreen layout, which moves work into the first native search.

**Settled pages** · Native Find on the manual took 10.3 ms longer after updating than after reopening in the fresh-page run. A [separate comparison](../bench/corpus/update/find.jsonl) holds the reader and DOM constant. After one warmup pair it alternates editing and leaving the document alone, starting each search at the first heading. Over 20 pairs, median native Find took 119.05 ms after editing Meridian and 124.65 ms without an edit. The manual took 64.15 ms and 65.70 ms respectively. These results cover two fixtures in one browser.

## Structural updates

The same harness can insert a paragraph or change a heading in chapter 640 of Meridian. The manual cases add a list item and a table row at station 640. Use the two commands below to create fresh samples, or pass the recorded files to the summary directly.

```sh
pnpm --silent bench:scorro:update 3 --structure > /tmp/scorro-structure.jsonl
pnpm --silent bench:scorro:update 10 --structure --find > /tmp/scorro-structure-find.jsonl
pnpm exec node bench/corpus/update/summary.mjs /tmp/scorro-structure.jsonl /tmp/scorro-structure-find.jsonl
```

Headless Linux Chromium 159.0.8154.6, medians in milliseconds. The [three fresh-page pairs](../bench/corpus/update/structure.jsonl) per case compare updating an open reader with reopening the new revision. The [ten settled-page pairs](../bench/corpus/update/structure-find.jsonl) compare native Find after an edit with the same search on an idle page.

| Edit | Update ready | Reopen ready | Native Find after update / reopen | Settled native Find after edit / idle |
| --- | ---: | ---: | ---: | ---: |
| Insert paragraph | 29.8 | 423.0 | 169.3 / 946.0 | 181.80 / 172.20 |
| Rename and demote heading | 18.8 | 363.1 | 128.9 / 803.5 | 146.95 / 153.00 |
| Add list item | 49.5 | 1,513.3 | 76.9 / 61.0 | 76.90 / 75.80 |
| Add table row | 44.2 | 1,566.7 | 65.6 / 61.9 | 72.80 / 69.35 |

All four operations preserved the original heading at the top of the document and mapped the last search target to the new source. The two report cases started no workers. Each manual edit used one worker for the replacement fragment. The measured time to ready includes reindexing later blocks after an insertion. It excludes painting and subsequent searches.

The largest increase in median settled Find time was 9.6 ms for paragraph insertion. In the fresh-page comparison the manual's first native search took 15.9 ms longer after the list edit and 3.7 ms longer after the table edit. These small samples pass the local thresholds above but do not establish equal search performance.

## Updates within lists and tables

The [48-row table editing comparison](../bench/wasm-parser/session/tables.md) measures repeated cell and row changes with live search. It includes results for the standard reader and the experimental Rust index.

The [session compatibility checks](../bench/wasm-parser/session/README.md#task-lists-links-and-emphasis) compare task lists, links, references and emphasis with a fresh Scorro parse. They also verify search results, checkbox selections and navigation after edits.

The [code and whitespace checks](../bench/wasm-parser/session/README.md#code-whitespace-and-nested-blocks) cover indentation, fences, line breaks and nested containers. They compare the start and end of every accepted block with the reader's Markdown tree.

Run the two manual cases with the same fixture and search target as the [structural update comparison](#structural-updates).

```sh
pnpm --silent bench:scorro:update 3 --rows > /tmp/scorro-rows.jsonl
pnpm --silent bench:scorro:update 12 --rows --find > /tmp/scorro-rows-find.jsonl
pnpm exec node bench/corpus/update/summary.mjs /tmp/scorro-rows.jsonl /tmp/scorro-rows-find.jsonl
```

Both updates used the existing document and started zero workers. The [fresh-page run](../bench/corpus/update/rows.jsonl) has three pairs per case. The [settled run](../bench/corpus/update/rows-find.jsonl) has twelve pairs per case. These are medians in milliseconds on headless Linux Chromium 159.0.8154.6.

| Edit | Update ready | Reopen ready | Indexed Find after update / reopen | Native Find after update / reopen | Settled native Find after edit / idle |
| --- | ---: | ---: | ---: | ---: | ---: |
| Add list item | 8.2 | 1,239.4 | 2.4 / 9.9 | 83.2 / 60.4 | 63.15 / 63.65 |
| Add table row | 8.9 | 1,324.3 | 1.9 / 5.8 | 70.9 / 77.9 | 60.05 / 59.70 |

The earlier worker-based samples recorded 49.5 ms and 44.2 ms to update the list and table respectively. Those came from separate runs, so machine load can affect the difference. The list's first native search took 22.8 ms longer after editing than after reopening in this run. The difference was under one millisecond for both settled-page comparisons.

### First native Find after a row edit

Use a multiple of six rounds to test each ordering of three operations equally often.

```sh
pnpm --silent bench:scorro:update 12 --first-find > /tmp/scorro-first.jsonl
pnpm exec node bench/corpus/update/summary.mjs --first-find /tmp/scorro-first.jsonl
```

Each round uses three fresh pages. Two open the original manual and then update or reopen it. The idle control opens the final text immediately. All three warm Scorro's index, wait for fonts and two animation frames, then start the timer. After the operation and two more frames, the benchmark verifies the changed text with indexed Find and searches for the last reference with the first call to `window.find`. It checks the resulting native selection against the final revision, quote and source offset.

The `native` timer covers just the browser call. The `throughFind` timer covers the operation, both frames, indexed lookup, DOM checks and native call. It excludes the initial open and subsequent source mapping check. For each comparison the summary also subtracts the control time from the update time within each round, then takes the median. A positive paired difference means a slower search after editing. These values can differ from subtracting two independent medians.

[Initial control run](../bench/corpus/update/rows-first-find.jsonl) on the [d4da212 engine](https://github.com/mostlyheath/sidelit/commit/d4da212) in headless Linux Chromium 159.0.8154.6. All times below are medians in milliseconds. Each edit used twelve rounds of three fresh pages.

| Edit | Native after edit / idle / reopen | Paired difference vs idle / reopen | Through Find after edit / idle / reopen |
| --- | ---: | ---: | ---: |
| Add list item | 73.30 / 77.45 / 76.60 | −2.20 / +1.10 | 103.75 / 108.85 / 1,712.75 |
| Add table row | 67.50 / 70.75 / 62.80 | +3.05 / +4.15 | 101.55 / 101.85 / 1,561.45 |

The original three-pair list difference of 22.8 ms did not repeat at that size. Native Find after a list edit was slower than idle in six of twelve rounds. The table edit was slower than idle in seven of twelve and slower than reopening in ten of twelve. The spread warrants reporting the native timer separately from time to ready.

### Outline reuse

A row edit leaves the order and block numbers of headings unchanged. Scorro can reuse the frozen outline. Inserting or deleting prose shifts the block numbers of later headings but preserves their IDs. An edit that adds or removes a heading recalculates the outline so repeated titles and literal suffixes still resolve correctly.

Reproduce the [first-search samples](../bench/corpus/update/outline-first-find.jsonl) and [settled samples](../bench/corpus/update/outline-find.jsonl) with the same manual.

```sh
pnpm --silent bench:scorro:update 12 --rows --find > /tmp/scorro-settled.jsonl
pnpm --silent bench:scorro:update 12 --first-find > /tmp/scorro-first.jsonl
pnpm exec node bench/corpus/update/summary.mjs --first-find /tmp/scorro-first.jsonl
pnpm exec node bench/corpus/update/summary.mjs /tmp/scorro-first.jsonl /tmp/scorro-settled.jsonl
```

Medians in milliseconds on headless Linux Chromium 159.0.8154.6, with twelve fresh-page rounds and twelve settled pairs per edit.

| Edit | Update ready | First native Find after edit / idle / reopen | Through Find after edit / idle / reopen | Settled Find after edit / idle |
| --- | ---: | ---: | ---: | ---: |
| Add list item | 7.20 | 72.05 / 74.50 / 71.60 | 102.00 / 104.70 / 1,595.70 | 78.75 / 84.30 |
| Add table row | 5.65 | 62.70 / 65.40 / 64.05 | 96.90 / 98.60 / 1,418.75 | 77.35 / 79.80 |

First native Find had a paired median difference of −6.20 ms for lists and −5.95 ms for tables against idle. Against reopening the differences were +4.95 ms and +0.30 ms. Both edits met the settled Find budget. Browser load varied across the two builds, so the differences between runs cannot establish a change in native search speed.

## Sustained editing

```sh
pnpm --silent bench:scorro:sustained 10000 --check
pnpm --silent bench:scorro:sustained 1000 --read-tree --check
pnpm --silent bench:scorro:update 60 --rows --find
```

[The session](../bench/corpus/update/session.mjs) keeps a single production reader mounted in headless Chromium. The manual starts with 7,684 blocks and 287,849 UTF-16 units. Each cycle types 46 characters, removes 44, then makes and reverses five changes to a list, table, heading, paragraph and section. The remaining two characters shift later source positions into the next cycle. The edit site rotates among stations near the beginning, middle and end. The viewport starts at the top. This is a burst workload with a frame every ten edits.

The timer covers `reader.update` from a complete snapshot through readiness. It excludes preparing the input, painting and independent correctness checks. The optional `--read-tree` also accesses the public block array and the final block's position inside every timed update. The benchmark accepts multiples of 100 up to 10,000. With `--check`, the combined nearest-rank p50 must be below 5 ms and p95 below 16 ms. Individual edits can still exceed one frame.

Every 25 edits the benchmark checks the indexed result and source offset for the last reference. Every 100 edits it resolves an annotation captured at open. Every 1,000 edits and at the end, it verifies native Find and the resulting selection, compares the entire tree and outline with a fresh parse and samples memory after forced collection. These checks run outside the update timer. A remount, extra worker, stale result or mismatched tree fails the run.

### Measurements on Linux Chromium 159.0.8154.6

The [baseline](../bench/corpus/update/sustained/baseline.jsonl) uses the [b3cad67 engine](https://github.com/mostlyheath/sidelit/commit/b3cad67). The [optimized reader](../bench/corpus/update/sustained/reader.jsonl) defers creation of the public block array, translates individual positions on demand and reuses mounted block records when their numbers shift. Each run made 10,000 edits. Values are milliseconds from separate runs on one machine.

| Operation | Count | Baseline p50 | Updated p50 | Baseline p95 | Updated p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| All | 10,000 | 2.9 | 0.7 | 10.9 | 4.6 |
| Type | 4,600 | 2.8 | 0.6 | 6.0 | 1.4 |
| Backspace | 4,400 | 2.8 | 0.7 | 8.3 | 2.2 |
| List item | 200 | 3.4 | 1.4 | 6.9 | 4.3 |
| Table row | 200 | 3.6 | 1.4 | 8.0 | 4.9 |
| Change heading | 200 | 7.3 | 4.5 | 14.7 | 9.7 |
| Paste or remove paragraph | 200 | 8.6 | 4.6 | 23.4 | 11.6 |
| Insert or remove section | 200 | 10.7 | 6.2 | 35.6 | 13.6 |

The maximum fell from 177.0 to 58.8 ms. A [second optimized run](../bench/corpus/update/sustained/repeat.jsonl) with the checks enabled measured 0.7 ms at p50, 4.4 ms at p95 and a maximum of 78.6 ms during a heading change. A separate [1,000-edit run reading the tree](../bench/corpus/update/sustained/tree.jsonl) measured 2.8 ms at p50 and 10.2 ms at p95. Applications that enumerate the full tree on every update should measure that work separately.

After the first full parse comparison, retained JavaScript heap ranged from 19.12 to 19.33 MiB and Blink heap from 52.38 to 52.52 MiB. All ten checkpoints had 61,557 DOM nodes and six listeners. Disposal returned the page to the initial 20 nodes and zero listeners. These are collected heap samples. They do not measure peak process memory.

### Search during editing

Indexed Find took 1.1 ms at p50 in both runs. In the optimized reader, ten initial native searches took 67.4 ms at p50 and ten searches during the session took 70.6 ms. Those samples occur at different points in time.

For a separate alternating comparison on the original manual, the first [20 pairs](../bench/corpus/update/sustained/find-20.jsonl) missed the 10% settled Find budget for lists (69.55 vs 62.70 ms). The next [60 pairs](../bench/corpus/update/sustained/find-60.jsonl) measured 70.35 vs 69.65 ms. Across all 80 pairs per edit, median native Find took 69.90 vs 66.60 ms for lists and 65.50 vs 70.25 ms for tables, editing versus idle. Both pooled comparisons met the budget. The paired median differences were +2.30 and −4.10 ms respectively.

### Live Find on every edit

The [Rust and JavaScript session experiment](../bench/wasm-parser/session/README.md) replays these edits against the document model alone. The reader measurements below include DOM updates.

```sh
pnpm --silent bench:scorro:sustained 10000 --active-find --check
pnpm --silent bench:scorro:sustained 10000 --check
pnpm --silent bench:scorro:update 60 --rows --find
```

The live workload runs `reader.find("ab")` after every update. Typing creates a second occurrence, backspacing removes it, and each completed cycle leaves one more match. Edits at other stations move earlier hits. The benchmark checks the count, revision, order and exact Markdown offsets of every result outside the Find timer. It reports edits and searches separately. With `--active-find --check`, p95 for the indexed query must also stay below 1 ms. This workload measures a fixed query on changing text. Changing the query can require a full search.

The [initial reader](../bench/corpus/update/sustained/active-before.jsonl) already deferred building the block array. It copied a text index and scanned the document on each repeated search. The [new reader](../bench/corpus/update/sustained/active.jsonl) reuses indexed text by immutable node identity and remembers one complete search. It invalidates hits inside replaced blocks, adjusts later block numbers and searches pending blocks on the next request. In that run a 1,000-entry cap bounded the combined matches and pending blocks. The engine also reuses the position arrays during typing bursts and normalized heading titles across structural edits.

Each column comes from one 10,000-edit session in headless Linux Chromium 159.0.8154.6. Times are milliseconds. The [repeat](../bench/corpus/update/sustained/active-repeat.jsonl) used the same fixture. The timer resolves to tenths of a millisecond, so a reported zero means the call completed within a timer tick.

| Metric | Initial | Incremental | Repeat |
| --- | ---: | ---: | ---: |
| Edit p50 | 0.7 | 0.5 | 0.5 |
| Edit p95 | 4.8 | 3.6 | 2.8 |
| Edit p99 | 11.1 | 9.2 | 7.6 |
| Maximum edit | 124.0 | 66.0 | 33.3 |
| Edits over 16 ms | 37 | 23 | 8 |
| Edits over 50 ms | 6 | 1 | 0 |
| Indexed Find p95 | 1.8 | 0.1 | 0.1 |
| Indexed Find p99 | 6.7 | 0.2 | 0.2 |
| Searches over 16 ms | 32 | 1 | 0 |

The two incremental sessions retained 19.29–19.41 MiB of JavaScript heap after the first checkpoint. DOM node and listener counts stayed constant within each session. The [original workload with a search every 25 edits](../bench/corpus/update/sustained/occasional.jsonl) measured 3.0 ms edit p95, 8.4 ms p99 and a 75.6 ms maximum. Browser garbage collection overlapped several long edits in separate diagnostic traces. The maximum is sensitive to collection and machine load. These measurements exclude paint and do not guarantee a frame deadline.

The [paired native Find run](../bench/corpus/update/sustained/native-after.jsonl) measured 60 alternating edit and idle pairs per case. Median Chromium Find was 82.65 ms after a list edit versus 80.35 ms idle and 80.10 ms after a table edit versus 81.80 ms idle. The median within-pair differences were +0.95 and −2.30 ms respectively. Both cases passed the 10% settled Find budget.

### Find at the result limit

A search returning exactly 1,000 matches used to lose its cache as soon as an edit queued one unrelated paragraph. The reader now reserves room for 16 extra pending blocks, locates the changed interval by binary search and shares private matches between revisions. Callers still own the matches they receive. A truncated search never supplies a complete index.

The [dense Find benchmark](../bench/corpus/update/dense-find.mjs) uses 4,000 paragraphs and 100 warm-up edits, then measures 1,000 updates to one nonmatching paragraph. Each update includes a call to `findMatches`. Run `pnpm --dir packages/engine build` and `pnpm exec node bench/corpus/update/dense-find.mjs` from the repository root. This measures the public model API in Node, without DOM rendering or browser Find.

[Three runs per version](../bench/corpus/update/dense-find.jsonl) compared the search index from `1be5737` with the revised index on the same build. Each cell is the median of the three run statistics, in milliseconds.

| Matches | Total before | Total after | p99 before | p99 after |
| ---: | ---: | ---: | ---: | ---: |
| 6 | 138.5 | 152.1 | 0.75 | 0.50 |
| 999 | 191.7 | 125.6 | 4.73 | 2.34 |
| 1,000 | 713.5 | 107.8 | 4.24 | 2.18 |

The six-hit case took more total time at the median. Its totals ranged from 124 to 230 ms before the change and 144 to 153 ms after it. This sample establishes no consistent improvement for sparse queries.

In a separate [10,000-edit Chromium run](../bench/corpus/update/sustained/html-active.jsonl) on the standard reader with `--active-find --check`, indexed Find took 0.1 ms at p99 and no search exceeded 16 ms. Median native Find was 69.5 ms across ten post-edit probes and 71.6 ms across ten idle probes. Edit p95 was 2.8 ms and p99 was 9.3 ms. Of the 38 edits over 16 ms, 18 were pastes or section changes. The slowest edit took 87.6 ms.
