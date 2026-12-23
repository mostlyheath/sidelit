# Scorro document ownership, opening and native Find

23 December 2026 · [SID-153](https://linear.app/steppe-ai/issue/SID-153)

The candidate cut the live JavaScriptCore snapshot by 29% and got 70 of 80 large native searches under 200 ms in two rapid sessions. **The 500 MiB physical peak, consistent sub-200 ms native Find and 50 ms first paragraph are all still open.** The worst session reached 1,310 MiB. One scroll gap in that process reached 173 ms. Keep those tails in view when comparing medians.

## Experiment boundaries

- B is the verified Nightly source `ae310ddc382cbd5729d2ba71f6cc972605489a10`, rebuilt as an isolated desktop-test bundle. A includes the [engine](../../packages/engine/src/document.ts) at `b6f4519`, [handoff](../../src-tauri/src/running_mac.rs) and reader loading at `c373fa3`, and [Mac layout policy](../../src/scorro/Reader.tsx) at `719853a`. The source archives produced build IDs `source-1798041737` (B) and `source-1798042991` (A). Two earlier experiments used the disposable A identifier too. Keep their build IDs separate.
- Physical M2 Pro, 16 GiB, macOS 27.2.1, AC power, 1180 × 800 at scale 2. Serial runs used the [background test procedure](../../docs/development.md#desktop-smoke-tests), fresh test profiles and generated [Meridian](../scorro-report.ts) files. The driver checks unchanged file bytes, focus, the exact result inside the pane, return and scroll. The display clock observes frames in WKWebView. Foreground paint and other hardware remain unmeasured.
- The [Linux data](results/representation/linux/) came from a separate x64 VM. Playwright WebKit 27.2 used the local library setup described in the [engine notes](README.md#first-observations). Its inspector describes a different engine build and host. The embedded renderer runs exclude Sidelit's handoff and platform policy. The engine sampler stamped the current HEAD `ae310dd` before the engine work was committed. Its working tree included the compact model.

## What owns a report?

The [heap probe](heap.mjs) uses three fresh Playwright WebKit processes per build with the production frontend and a mock file service. It holds an unrelated early object from before Open through the scroll and return. The arrays in the [control](results/representation/linux/control.jsonl) and [candidate](results/representation/linux/visited.jsonl) track that object, article, final group, reader fiber and model. The probe records WebProcess RSS in KiB before asking the inspector for anything. It walks the JSC v3 graph in memory and saves only totals and paths to the marked objects.

| Live, after scroll and return | JSC nodes | JSC bytes | Pre-snapshot WebProcess RSS, KiB |
| --- | ---: | ---: | ---: |
| Control | 491,855 | 32,145,628 | 456,624 |
| [Direct rendering only](results/representation/linux/compact.jsonl) | 284,874 | 22,910,408 | 447,664 |
| Shared rendering and Find intervals | 286,208 | 22,927,704 | 453,256 |

Reading the inline tree used to require creating every child and source point before drawing. Verified worker paragraphs now keep the small mark lists and source bounds. The renderer and index visit those offsets directly. Walking the children materializes and freezes the original mdast nodes once. Selection can still ask for precise positions, and the rendered text, links and emphasis remain real DOM nodes. These are whole-page snapshots with single observations. The second prototype extends the saving to indexed text access. Its small difference from the first prototype at rest is inconclusive.

In both builds all five weak references still resolved 500 ms after Close in the untouched process. In the inspected process all five resolved before and after enabling the heap agent. **Taking the snapshot cleared all five.** Upstream [HeapSnapshotBuilder](https://github.com/WebKit/WebKit/blob/main/Source/JavaScriptCore/heap/HeapSnapshotBuilder.cpp#L66) explicitly requests a full synchronous collection. A post-snapshot graph cannot identify an owner for objects that vanished during capture.

The live comparison puts the early object on the window. Function environments reach the model and article, a DOM wrapper leads through React to the reader fiber, and the last group has an internal root edge. A separate indexed run on [B](results/representation/linux/control-trace.jsonl) and [A](results/representation/linux/visited-trace.jsonl) adds weak references to the first and last blocks, highlight and range. It locates the ordered array by its indexed references to both endpoints. The live graph has internal root edges to the ordered array and highlight. JSC recorded the range without a path from the synthetic root. No stronger inference about its native owner is possible.

On both builds the parser worker had terminated by ready. Six tracked observers disconnected and 11 tracked listener registrations were removed or aborted by Close. The remaining document selection was collapsed outside the page, the highlight registry entry disappeared and the article had zero children. After the indexed snapshot only the **empty wrapper** still resolved, via an internal edge. All nine objects resolved in the untouched indexed runs. These checks cover reader observation and selected document, pane and page events. They cannot exclude native references or establish a Mac leak.

## Physical memory through rapid switching

[Forty visits per process](results/representation/mac/extended.json), 20 distinct files opened twice each, 2,747,713 bytes apiece. Recovery stayed on. Each visit performs native Find, return, 30 scroll steps, return, Close and Home. The peak sums Sidelit, WebContent, GPU and Networking from one complete sample. Stage cells are Sidelit / WebContent MiB from the reading nearest the event, with medians across visits except for the two final observations. Ready and Find start coincide at this resolution. Sampling gaps can hide short spikes.

| Order | Peak MiB | Gap median / max ms | Ready and Find | Visible | Close | Home | +3 s | +15 s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A | 827.5 | 52 / 96 | 89 / 430 | 89 / 438 | 91 / 430 | 91 / 417 | 97 / 224 | 96 / 202 |
| B | 1,096.4 | 50 / 95 | 88 / 462 | 89 / 472 | 89 / 460 | 88 / 436 | 78 / 195 | 78 / 194 |
| B | 1,075.9 | 54 / 96 | 88 / 436 | 87 / 450 | 89 / 441 | 88 / 420 | 77 / 230 | 77 / 229 |
| A | 1,310.2 | 56 / 96 | 91 / 586 | 93 / 587 | 93 / 610 | 92 / 576 | 101 / 920 | 101 / 918 |

![Per-visit physical peaks in four sessions](results/representation/mac/extended.svg)

In the last A process the maximum in successive groups of ten visits grew from 655 to 786, 1,041 and 1,310 MiB. The first A process fell back to 617 MiB in the last ten. The smaller JS model alone also [peaked at 780 MiB](results/representation/mac/compact-only.json) in one 20-visit native trial (`source-1798042371`). Process peaks are too variable to credit a physical saving.

### Twenty-visit ownership controls

Six new processes on [B](results/representation/mac/control-workloads.json) and six on [A](results/representation/mac/candidate-workloads.json) ran native, scrolling, indexed, then the reverse. The [matched return](mac-owners.md#returning-on-a-common-schedule) runs on [B](results/representation/mac/control-matched.json) and [A](results/representation/mac/candidate-matched.json) held the verified result until at least 400 ms after readiness, then returned and scrolled. Each pair below preserves the run order for that condition. Counts show how many visits still had all three sampled children at the last check.

| Condition | B peak MiB | A peak MiB | B visits | A visits |
| --- | ---: | ---: | ---: | ---: |
| Native | 821 / 687 | 931 / 931 | 10 / 0 | 15 / 16 |
| Scrolling alone | 586 / 734 | 582 / 566 | 1 / 0 | 0 / 0 |
| Indexed | 769 / 922 | 785 / 600 | 0 / 0 | 10 / 0 |
| Matched indexed | 571 / 555 | 923 / 708 | 0 / 0 | 16 / 8 |
| Matched native | 799 / 823 | 644 / 637 | 7 / 8 | 0 / 7 |

Across 400 visits in this table, all three children still resolved in 98 cases, both early controls in 92 of those and both late controls in none. The maximum sample gap was 97 ms. The direction of the peak difference between builds changed with return timing. The higher peaks in both rapid native A sessions warrant a separate check of the layout tradeoff.

### One hundred mixed visits per Mac process

The [mixed sessions](results/representation/mac/mixed.json) opened 50 distinct paths twice each, B then A. Sample gaps were 50 ms median and 95 ms maximum in both. Median visit peaks were 463 and 480 MiB. **Session peaks reached 609 and 658 MiB.** Fifteen seconds after the last Home the respective totals were 314 and 253 MiB. One session per build cannot resolve the variation seen above.

| Visits | B first prose median / worst ms | A first prose median / worst ms | B native median / worst ms | A native median / worst ms |
| --- | ---: | ---: | ---: | ---: |
| 70 small | 80.5 / 337 | 29 / 45 | 33 / 34 | 33 / 34 |
| 20 medium | 91 / 100 | 36.5 / 44 | 78 / 90 | 64.5 / 71 |
| 10 large | 100 / 115 | 56 / 65 | 214 / 236 | 172 / 177 |

All 90 small and medium visits met the first prose target on A. All ten large visits missed it. The large report never came first in this workload.

## Why even an early search is expensive

In upstream WebKit, [LocalDOMWindow](https://github.com/WebKit/WebKit/blob/main/Source/WebCore/page/LocalDOMWindow.cpp#L1263) calls [Editor search](https://github.com/WebKit/WebKit/blob/main/Source/WebCore/editing/Editor.cpp#L3752). [CachedMatchFinder](https://github.com/WebKit/WebKit/blob/main/Source/WebCore/editing/CachedMatchFinder.cpp#L369) can request [document layout](https://github.com/WebKit/WebKit/blob/main/Source/WebCore/dom/Document.cpp#L2849) treating automatic content visibility as visible. This suggests a cost even before searching distant text. Upstream main helps explain the probes. It does not identify the exact source shipped in macOS.

The [minimal reproduction](find-layout.mjs) uses 9,000 paragraphs grouped by 24, without Sidelit, React, a parser, a worker or custom fonts. Each position gets a fresh page. [Two rounds in opposing variant order](results/representation/linux/minimal.jsonl) give these Linux WebKit medians in ms. Settle spans construction end through two frames. Visible includes the real call, centering and two frames through the verified match.

| Layout | Settle | Native call, start / middle / end | Visible, start / middle / end |
| --- | ---: | ---: | ---: |
| Automatic | 238.5 | 898 / 930.5 / 1,032 | 961.5 / 983 / 1,105.5 |
| Prepare one third | 562 | 683 / 763 / 735.5 | 737.5 / 805.5 / 793.5 |
| Prepare all | 991 | 78 / 138 / 197.5 | 108 / 173.5 / 226.5 |
| Disable wrapping | 242 | 592.5 / 711 / 830.5 | 680 / 758.5 / 874.5 |
| Remove inline markup | 175.5 | 486 / 672.5 / 765.5 | 542 / 713 / 874 |

Centering took at most 7 ms. Disabling wrapping or removing markup changes reading quality and only bounds the combined style, shaping and line layout work. Neither isolates one internal phase. With all lines laid out, traversal still costs more for distant matches. Preparing everything pushes too much work into opening.

### Competing Mac layouts

[CSS-only probes on B](results/representation/mac/styles.json) put immediate end results at 238 and 239 ms on first opens. Preparing a quarter gave 193 and 193 ms, half gave 155 and 154 ms. Median reopen readiness rose from 339.5 to 396.5 and 442 ms respectively. Inheriting simpler styles or using display contents for inline formatting still exceeded 200 ms. The candidate prepares every third batch up to 200 batches on eligible desktop reading tabs. The next append still reports ready as soon as the document finishes.

The first policy (`source-1798042461`) applied only while a batch was unread. The [pair](results/representation/mac/rejected-pair.json), [rapid peaks](results/representation/mac/rejected-rapid.json) and [stages](results/representation/mac/rejected-stages.json) looked promising, but [jump checks](results/representation/mac/rejected-geometry.json) found differing line breaks even though the computed style was pretty. [Per-paragraph comparison](results/representation/mac/differences.json) found 790 and 774 changed paragraphs. The file preserves differing zero-based indices and complete geometry hashes. Both disabling the override and keeping it through promotion restored parity. In [the retained version](results/representation/mac/geometry.json), both visits matched B across 8,966 paragraphs at 1/64 CSS pixel resolution, with 521 groups, no missed jumps, no visible wrapping errors and no groups left unread. This covers one viewport, font and scale.

### Does preparing lines explain the memory peaks?

A [same-binary comparison](results/representation/mac/layout.json) kept the candidate code, handoff, fixture and revision model fixed. In all four 20-visit native sessions an observer watched for the layout class during drawing. It removed the class in the two automatic sessions and disconnected immediately in both conditions. Maximum sample gaps were 94–95 ms.

| Run order | Peak MiB | Median first prose / ready ms | Native median / worst ms | Under 200 ms | Children still accessible at +15 s |
| --- | ---: | ---: | ---: | ---: | ---: |
| Automatic | 816 | 56 / 300.5 | 211.5 / 253 | 0 of 20 | 12 |
| Partial | 617 | 56 / 351.5 | 172 / 201 | 19 of 20 | 0 |
| Partial | 670 | 57.5 / 357.5 | 169 / 201 | 19 of 20 | 3 |
| Automatic | 678 | 56 / 294 | 212 / 230 | 0 of 20 | 3 |

Both misses with partial layout came on the first visit. The physical peaks do not establish an added memory cost or a reliable saving. This isolates the time tradeoff more clearly. Pooled median native Find improved from 212 to 170 ms while median full readiness rose from 296.5 to 354 ms. The median of each visit's ready plus verified search **increased from 510 to 526 ms**. In the separate 40-visit comparison the complete candidate improved that sum against Nightly from 563.5 to 528.5 ms. The reason to keep partial layout is its lower blocking time when someone invokes Find. It spends more time laying out real lines while building the page. No hold or extra frame gates readiness.

## Opening and Find in Sidelit

[Standard pairs](results/representation/mac/pair.json) ran B A A B for each mode. Within each process the files went from small to large. Times are median ms across the two indexed and two native sessions per build for prose and ready. Native Find uses just the two native sessions. Each cell shows first visit / reopen.

| Bytes | Build | First readable paragraph | Ready | Native Find through two frames |
| ---: | --- | ---: | ---: | ---: |
| 171,569 | B | 349.5 / 81.5 | 411 / 118.5 | 34 / 31 |
| | A | 53 / 28 | 108 / 77.5 | 35 / 33.5 |
| 900,799 | B | 93 / 90.5 | 182.5 / 178 | 85.5 / 82.5 |
| | A | 39.5 / 33.5 | 151 / 146 | 69.5 / 63.5 |
| 2,747,713 | B | 101 / 98.5 | 337 / 337 | 221 / 212 |
| | A | 50.5 / 53.5 | 342.5 / 344 | 179 / 175 |

The [large-first diagnostic](results/representation/mac/stages.json) opens the largest file twice in each of ten processes per build. Launch to driver Home, including the driver's fixed wait, took a median 842 ms on B and 875 ms on A. The clock below starts separately, immediately before the CLI invocation in an already running app. A test-only wrapper observes callback times and a mutation observer timestamps mounts. The file callback includes native work, serialization and bridge transit. The first paragraph can be the verified preview. No separate worker parse duration can be inferred from the gap to ready.

| Cumulative ms, median | B first | A first | B reopen | A reopen |
| --- | ---: | ---: | ---: | ---: |
| Request reaches JS | 77 | 26.5 | 78 | 26 |
| File response | 94 | 53 | 93.5 | 45 |
| Reading workspace | 99 | 57 | 96 | 48 |
| Reader mount | 368.5 | 67 | 100 | 52.5 |
| Paragraph inserted | 370.5 | 68 | 100 | 52.5 |
| First frame with entire paragraph in pane | 372.5 | 69.5 | 104 | 54 |
| Complete DOM | 646.5 | 427 | 342 | 351.5 |

The running-bundle handoff removes a second GUI launch on the common CLI path. It depends on the private framing of tauri-plugin-single-instance 2.5.3. Keep the dependency pinned until the protocol and packaged handoff tests have been checked. ReadingView overlaps module loading with the local open and mounts the resolved component after the dialog opens. That closes most of the first workspace-to-reader gap. The 1,024-unit provisional preview and full worker validation are unchanged. No candidate first process broke 50 ms. Two reopens did. A larger preview would not help the time before the file arrives.

In a separate [worker probe](results/representation/mac/worker.json), the two A first opens sent the parser the full text at 67 and 69 ms. The visible paragraphs arrived at 71 and 73 ms, before any worker reply at 84 and 85 ms. The completion replies arrived at 129 and 128 ms. Send to completion took 62 and 59 ms on A compared with 75 and 77 ms on B, including worker startup, parsing, transfer and backpressure. The worker ran off the critical path to first prose. These timings come from test-only message listeners that record no content.

Each row below has two independent processes per build. Within a cell the order is first, reopen, first, reopen. The early and middle matches are immediate. The last two rows use the final match after scrolling and returning, or after five seconds idle.

| Condition | B through two frames | A native call | A through two frames |
| --- | --- | --- | --- |
| Immediate end | 250, 216, 234, 213 | 165, 156, 167, 159 | 202, 173, 201, 172 |
| Early | 208, 168, 210, 177 | 129, 119, 129, 119 | 146, 129, 162, 129 |
| Middle | 213, 201, 215, 207 | 149, 140, 150, 139 | 189, 155, 188, 166 |
| After scrolling | 250, 234, 250, 234 | 176, 169, 173, 166 | 188, 183, 184, 183 |
| After idle | 273, 259, 265, 259 | 201, 179, 192, 189 | 225, 196, 219, 206 |

Centering and selection checks added at most 1 ms to synchronous dispatch. Two immediate first opens had a first frame at 200 ms. A fast synchronous call alone misses the presentation cost. The idle condition missed three times in four. In the separate 40-visit tests the two candidate sessions missed at visits 1, 14, 17, 22 and 15, 20, 23, 25, 33, 36 respectively. Visits within one process are correlated.

| Rapid sessions pooled | B, 80 visits | A, 80 visits |
| --- | ---: | ---: |
| Native Find median / worst ms | 213 / 250 | 174 / 223 |
| Native Find under 200 ms | 0 | 70 |
| First prose median / worst ms | 102 / 360 | 55 / 89 |
| First prose under 50 ms | 0 | 11 |
| Ready median ms | 348 | 357.5 |
| Opening gap median / worst ms | 69 / 92 | 74 / 100 |
| Scroll gap median / worst ms | 37 / 43 | 32 / 173 |

The 173 ms gap occurred on visit 40 of the highest-memory process. The clocks cannot identify the cause. On this workload faster Find trades against a roughly 10 ms increase in median readiness and a larger worst scroll gap.

### Indexed Find

In the standard pairs, for the four large A visits the immediate toolbar-to-panel frames took 9, 9, 10 and 9 ms. Synchronous input dispatch took 6, 5, 6 and 5 ms. From input through the verified two-frame result took 33, 13, 29 and 33 ms. The corresponding B times were 5–6 ms for the panel, 5 ms dispatch and 28, 32, 13 and 28 ms through verification. A settled toolbar open on A took 32–41 ms and the keyboard handler took 17 ms. The panel and result need separate clocks.

A separate [first-frame probe](results/representation/mac/indexed.json) checked the exact highlighted text and its bounds as soon as the next frame fired. On A the verified times were 15, 12, 15 and 10 ms from input, all below 16 ms. The panel cost another 10, 10, 11 and 9 ms before input. B gave 11, 10, 16 and 10 ms from input. The additional geometry read can force layout. Four observations cannot establish consistency, and this diagnostic does not replace the two-frame test.

## Embedded reader and other engines

[Production Chromium](results/representation/linux/pair.json) compared Scorro with markdown-it in a renderer harness. Each cell gives the median on four first visits / eight reopens. Find follows scrolling. Times are ms and peak is renderer RSS in MiB.

| Sections | Reader | First prose | Complete DOM | Native Find | Peak |
| ---: | --- | ---: | ---: | ---: | ---: |
| 80 | Scorro | 25 / 6 | 240 / 186 | 36 / 34 | 152 / 175 |
| 80 | markdown-it | 141 / 112 | 153 / 130 | 36 / 37 | 163 / 189 |
| 420 | Scorro | 33 / 10 | 805 / 713 | 67 / 82 | 205 / 295 |
| 420 | markdown-it | 521 / 476 | 531 / 492 | 94 / 85 | 265 / 350 |
| 1,280 | Scorro | 47 / 17 | 1,999 / 1,826 | 193 / 190 | 333 / 531 |
| 1,280 | markdown-it | 1,694 / 1,393 | 1,710 / 1,404 | 244 / 252 | 503 / 727 |

Five of twelve large Scorro visits missed 200 ms, worst 266 ms. Eleven markdown-it visits missed, worst 391 ms. Scorro put prose on screen sooner and finished the DOM later at every size.

One [cross-engine round](results/representation/linux/engines.json) on the large report yielded native / embedded indexed results, first then reopen, of 198.8 and 152.5 / 10.7 and 10.4 ms in Chromium 159, 257 and 314 / 14 and 29 ms in Firefox 159, and 1,230 and 1,081 / 32 and 17 ms in WebKit 27.2. These are portability checks with one observation per condition. WebView2 and installed WebKitGTK were not measured.

The [corpus](results/representation/linux/corpus.json), [stress reader](results/representation/linux/stress.txt) and [reopen checks](results/representation/linux/reopen.jsonl) exercised separate paths. In the four-open native Chromium playground process, renderer RSS peaked at 827 MiB, was still 809 MiB after Close and fell to 165 MiB after diagnostic collection. The production desktop frontend with a mock bridge showed first blocks at 256 and 263 ms on [B](results/representation/linux/direct-control.jsonl) and 152 and 162 ms on [A](results/representation/linux/direct-dist.jsonl) for the two direct-entry sizes. Ready moved from 494 and 1,007 to 501 and 1,099 ms. This checks first blocks only and excludes native I/O.

### Two hundred mixed opens in one embedded reader

In order, [A](results/representation/linux/mixed.jsonl), [B](results/representation/linux/mixed-b1.jsonl), [B](results/representation/linux/mixed-b2.jsonl), [A](results/representation/linux/mixed-a2.jsonl) kept one verified anchor per open, with 140 small, 40 medium and 20 large inputs per process. The first A run preceded the three repeats. Renderer high-water RSS reached 625, 466, 634 and 697 MiB. The large-visit median JS heap measured 27, 33, 33 and 27 MiB. After Close, RSS was 564, 442, 541 and 614 MiB. After the final diagnostic collection, it was 174, 173, 175 and 176 MiB with 106 nodes each. All four retained 200 anchors and passed the teardown bound. This reproduces a smaller JS heap alongside unpredictable process memory.

## Reproduce

Use the [isolated Mac comparison builds](README.md#packaged-mac-comparison). Set `SIDELIT_BASE_BINARY` to B and `SIDELIT_TEST_BINARY` to A using absolute, resolved executable paths. Leave the test profiles in the default reading mode. Run one script at a time and keep port 4445 exclusive. Every command below uses generated files.

```sh
pnpm bench:scorro:mac
python3 bench/engines/mac-stages.py styles
python3 bench/engines/mac-stages.py pair
python3 bench/engines/mac-stages.py worker
python3 bench/engines/mac-stages.py indexed
python3 bench/engines/mac-wrapping.py geometry
python3 bench/engines/mac-lifetime.py extended
python3 bench/engines/mac-lifetime.py mixed
python3 bench/engines/mac-owners.py layout
# The two commands below use just one bundle each. Repeat with B as the test binary.
python3 bench/engines/mac-owners.py
python3 bench/engines/mac-owners.py matched
```

For the Linux probes use the [browser setup](README.md), a production app build at each revision and the same diagnostic scripts. The heap diagnostic relies on Playwright internals and the v3 JSC graph. It is deliberately separate from timing runs. Use a generated fixture and a fresh profile. Never retain the inspector snapshot.

```sh
pnpm build
pnpm exec node bench/engines/heap.mjs dist
SCORRO_TRACE_CLOSE=1 pnpm exec node bench/engines/heap.mjs dist
pnpm exec node bench/engines/find-layout.mjs
pnpm exec node bench/corpus/lifetime.mjs test-results/lifetime build
SCORRO_CHECK_HEAP=1 pnpm exec node bench/corpus/lifetime.mjs test-results/lifetime 200
READING_PREVIEW=1 pnpm bench:browser scorro-direct
READER_PAIR=1 pnpm bench:readers
pnpm exec node bench/competitive/summary.mjs --pair test-results/reader-comparison
SCORRO_STRESS=1 pnpm bench:scorro:reader
pnpm bench:scorro:corpus
pnpm bench:scorro:reopen
pnpm bench:scorro:engines
```

Inspect the saved data on either platform. The stage summary prints handoff, file, workspace, reader, paragraph, optional worker times, first prose, ready, panel, dispatch, first frame, search and two-frame result. Search is native call duration in native mode and the first verified result in the one-frame indexed diagnostic. The memory summary prints the app and WebContent separately, then the one-based visits within each size that missed each strict threshold.

```sh
data=bench/engines/results/representation/mac
python3 bench/engines/mac-wrapping.py --summary "$data/pair.json"
python3 bench/engines/mac-lifetime.py --summary "$data/extended.json"
python3 bench/engines/mac-lifetime.py --summary "$data/mixed.json"
python3 bench/engines/mac-owners.py --summary "$data"/*-workloads.json "$data"/*-matched.json "$data/layout.json"
python3 bench/engines/mac-stages.py --summary "$data/stages.json" "$data/worker.json" "$data/indexed.json" "$data/extended.json" "$data/mixed.json" "$data"/*-workloads.json "$data"/*-matched.json "$data/layout.json"
python3 -m unittest discover -s scripts -p 'test_scorro_mac.py'
```
