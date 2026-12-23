# Scorro on Mac after the December 23 Nightly

23 December 2026 · [SID-153](https://linear.app/steppe-ai/issue/SID-153)

In two 40-visit sessions, 80 of 80 large native searches finished below 200 ms, and 77 first paragraphs appeared below 50 ms. Median readiness stayed within 1 ms of the control. **Peak physical memory remains over twice the proposed 500 MiB budget in one session.** Every process in the comparison exceeded the budget on its first visit alone. There are two costs to address, the active reader and the accumulation across visits.

The [preceding study](mac-representation.md) compared the pushed code with fixed Nightly source `ae310dd`. This follow-up measures the incremental difference from `f9790f5`. Avoid subtracting observations across studies. All Mac runs used background desktop-test WKWebViews, generated [Meridian reports](../scorro-report.ts) and disposable profiles on the same 16 GiB M2 Pro, macOS 27.2.1, AC, 1180 × 800 at scale 2. Separate processes ran serially. The [driver](../../scripts/scorro-mac.py) checks focus, unchanged file bytes, the exact visible result and return. First prose starts just before handing the file to the running app at Home. Launch to the initial WebDriver Home check has its own clock, including the driver's half-second wait. These measurements cannot establish foreground paint times.

| Source ID | Bundle | Changes from the pushed control |
| --- | --- | --- |
| 1798049240 | B | None |
| 1798049494 | A | Binary open prototype only, before the fallback guard |
| 1798049682 | A | CPU-dispatched SHA-256 only, `fa0f39c` |
| 1798049777 | A | SHA-256, versioned binary open `10767d9` and bounded alternate groups `e37d546` |

## Ownership and physical memory

[Rapid native sessions](results/pressure/extended.json) used 20 paths twice each, 2,747,713 bytes per file. Recovery remained enabled. Each visit included native Find, return, 30 scroll steps, return, Close and Home. Peak sums Sidelit, WebContent, GPU and Networking in a single sample. Stage cells give Sidelit / WebContent in MiB from the nearest sample, medians across visits except the last two checks. Ready and Find start shared a sample. Shorter spikes can fall between samples.

| Order | Peak MiB | Gap median / max ms | Ready and Find | Visible | Close | Home | +3 s | +15 s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A | 1,078.9 | 52 / 94 | 90 / 537 | 90 / 545 | 93 / 558 | 90 / 513 | 98 / 242 | 98 / 240 |
| B | 1,093.9 | 54 / 93 | 89 / 492 | 90 / 482 | 91 / 477 | 91 / 474 | 94 / 217 | 93 / 216 |
| B | 944.6 | 53 / 95 | 92 / 464 | 92 / 480 | 94 / 460 | 93 / 458 | 81 / 324 | 81 / 323 |
| A | 886.5 | 51 / 94 | 88 / 435 | 90 / 453 | 90 / 441 | 90 / 425 | 95 / 501 | 95 / 500 |

The peaks occurred on visits 30, 28, 33 and 40 respectively. The first-visit peaks through Home alone were 652, 662, 642 and 640 MiB. The last A process had the smallest peak and the largest final footprint at 619 MiB. The spread within builds precludes claiming a reliable physical saving.

| Rapid visits | First prose | Under 50 ms | Ready | Native dispatch | Visible | Under 200 ms | Ready + visible | Worst opening / scroll gaps |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| B | 54 / 99 | 14/80 | 357.5 / 530 | 158 / 175 | 172.5 / 211 | 72/80 | 528.5 / 718 | 87 / 49 |
| A | 32 / 62 | 77/80 | 358 / 504 | 143 / 153 | 159.5 / 195 | 80/80 | 515 / 684 | 80 / 47 |

Times are median / worst ms. Totals use paired visits. Dispatch includes centering, and visible includes two frames through the verified result. A's first session missed the prose target on visits 1, 31 and 35 at 50, 62 and 50 ms. The two B sessions missed native Find on visits 1, 9, 15 and 1, 24, 25, 28, 30 respectively. Visits in the same process are correlated.

### How much memory is already there?

The last simultaneous sample strictly before each new request was at or above 500 MiB on **149 of 156 switches**, 74 of 78 on A and 75 of 78 on B. The oldest such reading was 88 ms before the request. This excludes the first visit of each session. On 157 of 160 visits, the highest reading between request and Home occurred at or after the verified Find result. The app was still open for scrolling and recovery. These times do not identify the cause of the peak.

![Footprint before each new request and peak through Home](results/pressure/switching.svg)

In the mixed workload, A crossed the budget before 53 of 99 switches and B before 26. This regression in one pair deserves a repeat even though A ended lower. In both workloads the sampler measures the process family, including caches and allocations eligible for reuse.

### Rejected worker reuse

The [proxy](mac-pressure.py) kept one completed parser for reuse at the same URL in a disposable B profile. The loader still cleared handlers and the diagnostic checked completion and creation counts. The [four sessions](results/pressure/workers.json) ran fresh, reused, reused, fresh. Each completed 20 parses. Reuse created one worker instead of 20. Median readiness fell from 356 and 352 ms to 340.5 and 341.5 ms. Peaks were 669.6, 666.8, 821.0 and 668.8 MiB in run order. The final check still resolved all three sampled children for 6, 0, 11 and 0 visits. The weaker isolation and uncertain memory cost outweigh this small timing gain. Scorro still terminates each revision's parser.

### Collection events without forced collection

[Linux Playwright WebKit 27.2](collection.mjs) ran the production frontend with a mock file service, ten visits to one path, exact native Find and return, clearing mock call history at Home. No Mac file transport or physical footprint is measured here. The [four runs](results/pressure/collection.jsonl) alternated ordinary automation and the Heap event listener in opposing order. The first weak checks occurred three seconds after the final Close. The same targets resolved at 15 seconds. Column order is early object, early div, empty article, last group, fiber, model, late object and late div.

| Heap events | Full event delivery during visits | Partial events | Early pairs | Last groups | Models | Late pairs |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Off | Unknown | — | 1 | 1 | 1 | 1 |
| On | 1, 5, 6 | 16 | 4 | 6 | 6 | 1 |
| On | 1, 5, 6, 9 | 12 | 2 | 3 | 3 | 2 |
| Off | Unknown | — | 2 | 3 | 3 | 0 |

Upstream [InspectorHeapAgent](https://github.com/WebKit/WebKit/blob/main/Source/JavaScriptCore/inspector/agents/InspectorHeapAgent.cpp#L453) labels Eden collections partial. The visit records when the event arrived. In the third run the model, article and last group from visit 6 still resolved after a full event during visit 9. Both control pairs and the fiber from visit 6 had cleared. Delayed collection of an entire generation cannot by itself explain every observation.

Two more [capture sessions](results/pressure/capture.jsonl) enabled process category reporting. At 15 seconds, 6 and 4 models and last groups still resolved, including visits whose early controls had cleared. Before requesting a graph the WebProcess RSS was 643,212 and 572,876 KiB. The last tail samples reported 102 and 77 MiB of JavaScript. WebKit grouped the balance into “other” on this host, so these samples cannot separate DOM, layout and allocator costs. During graph capture both processes reported a full collection. **All targets disappeared in both runs.** The resulting graphs have no surviving path to report. The raw graph stays in memory. Only safe labels and aggregates are retained.

One possible native owner merits further testing. In upstream WebKit, [Editor](https://github.com/WebKit/WebKit/blob/main/Source/WebCore/editing/Editor.cpp#L3762) retains a match finder. [Its text runs](https://github.com/WebKit/WebKit/blob/main/Source/WebCore/editing/CachedMatchFinder.cpp#L368) can carry [strong node references](https://github.com/WebKit/WebKit/blob/main/Source/WebCore/editing/TextIterator.h#L93). The cache checks DOM and style versions on lookup. This suggests a reason to examine the most recent search separately. It does not establish what shipped in macOS, explain multiple retained revisions, or account for the earlier [scroll-only observations](mac-owners.md).

## Opening and Find

[Bridge diagnostics](mac-stages.py) observe the open request, response headers, Tauri callback and workspace mutation. The binary callback occurs before JS decodes the bytes, so compare request through workspace as well as callback. Each isolation used two B and two A processes in B A A B order, opening the large report first and reopening it once.

| Isolated experiment | Request to workspace, first / reopen ms, B → A | First prose, first / reopen ms, B → A |
| --- | --- | --- |
| [Binary only](results/pressure/binary.json) | 29 / 21.5 → 25 / 16.5 | 73.5 / 61.5 → 67 / 55.5 |
| [Digest only](results/pressure/digest.json) | 30 / 21.5 → 30.5 / 14 | 75 / 54.5 → 67.5 / 36 |
| [Combined](results/pressure/bridge.json) | 27.5 / 21.5 → 21 / 8.5 | 71 / 57.5 → 55.5 / 34 |

The [binary-only standard comparison](results/pressure/binary-pair.json) had median large prose of 57 → 48 ms across eight visits per build following smaller files. The [binary](results/pressure/binary-worker.json) and [digest](results/pressure/digest-worker.json) worker traces isolate parser send, first reply and completion. CPU dispatch also reduces CLI preflight time. Both native reads still perform their own validation and compute the same digest. Neither optimization depends on a particular renderer.

The [packaged snapshot check](results/pressure/snapshot.json) compared the input actually received by Scorro, its disk revision and Python's digest of the original file. Both visits to 55 and 182,020 byte fixtures passed, including leading BOMs, CRLF, Unicode and embedded nulls. A second process simulated failure before the first custom protocol open. All four postMessage visits passed. That path keeps JSON to avoid inflating a large byte array into individual numbers.

[Large-first stages](results/pressure/stages.json) use ten fresh processes per build and one reopen in each. The file callback precedes decoding on A. Medians are ms from CLI request.

| Build and visit | Handoff | File | Workspace | Reader | Paragraph in DOM | Visible median / worst | Ready | Worst opening / scroll gaps |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| B first | 27.5 | 55 | 59 | 69.5 | 70.5 | 72 / 75 | 418.5 | 79 / 33 |
| A first | 18.5 | 32.5 | 38.5 | 58 | 59 | 64 / 82 | 423.5 | 84 / 33 |
| B reopen | 25.5 | 44 | 46.5 | 51 | 51 | 55 / 65 | 348 | 67 / 39 |
| A reopen | 17.5 | 22 | 26.5 | 30.5 | 30.5 | 33.5 / 36 | 352 | 71 / 42 |

No large first open in this diagnostic met 50 ms. All ten A reopens did. The first workspace-to-reader interval warrants a separate check. The following native results give all four observations per condition as call / visible ms, first and reopen twice. The settled condition starts after five seconds at ready.

| Target | B | A |
| --- | --- | --- |
| End immediately | 167/203, 158/169, 167/181, 159/174 | 150/184, 141/165, 148/182, 141/162 |
| Early | 129/149, 119/141, 130/163, 118/142 | 111/132, 103/125, 110/126, 104/122 |
| Middle | 149/189, 138/156, 150/191, 138/151 | 132/159, 123/137, 130/157, 122/136 |
| After scrolling | 175/187, 164/183, 176/187, 172/183 | 154/166, 151/167, 155/168, 149/166 |
| Settled | 196/224, 185/206, 203/231, 193/216 | 166/196, 161/185, 169/193, 173/199 |

The narrowest margin was 1 ms. Sidelit now prepares even-position batches among the first 512 children on eligible Mac tabs. The existing size, memory, pointer and block checks still apply. More real line layout happens during drawing. The last append still reports readiness immediately. The [geometry comparison](results/pressure/geometry.json) matched fragment widths across all 8,966 paragraphs in both visits at 1/64 CSS pixel precision. Both builds had 521 groups and zero missed jumps, visible wrapping errors or remaining unread groups. This covers one font, viewport and scale.

## Mixed sizes over 100 visits

The [mixed trace](results/pressure/mixed.json) uses 50 distinct paths twice each, B then A. Times give median / worst ms. The largest report followed smaller files.

| Visits | B first prose | A first prose | B native visible | A native visible | B ready | A ready |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 70 small | 28 / 47 | 28 / 47 | 33 / 36 | 33 / 34 | 74 / 102 | 74 / 100 |
| 20 medium | 38.5 / 48 | 28 / 46 | 67.5 / 74 | 58.5 / 66 | 154 / 171 | 156.5 / 171 |
| 10 large | 50.5 / 63 | 34 / 43 | 180.5 / 207 | 169 / 185 | 359.5 / 376 | 366 / 380 |

B missed seven first paragraphs and one native search. A met both targets on every visit. The medium and large readiness medians rose by 2.5 and 6.5 ms. The simultaneous peak rose from 682.7 to 715.4 MiB. Fifteen seconds after the last Home, the totals were 449.8 and 289.6 MiB. Gaps were 50 / 95 and 52.5 / 96 ms median / max. One session per build gives little confidence in a physical difference.

| Build | Ready and Find | Visible | Close | Home | +3 s | +15 s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| B | 56 / 364 | 56 / 379 | 56 / 361 | 56 / 355 | 58 / 365 | 58 / 364 |
| A | 58 / 411 | 58 / 430 | 58 / 422 | 58 / 408 | 58 / 208 | 58 / 205 |

## Paired builds and indexed Find

[Standard runs](results/pressure/pair.json) open the small file first. First / reopen medians are ms. Prose and ready include the two native and two indexed sessions per build. Each Find column uses only its own mode. Indexed here includes the panel frame, synchronous input and two frames to the verified result.

| Bytes | Build | First prose | Ready | Native | Indexed with panel |
| ---: | --- | ---: | ---: | ---: | ---: |
| 171,569 | B | 51 / 29.5 | 106 / 75.5 | 35.5 / 31.5 | 41 / 49.5 |
| | A | 53 / 29 | 109 / 71.5 | 35 / 33.5 | 32.5 / 46 |
| 900,799 | B | 39.5 / 36.5 | 157 / 145.5 | 68.5 / 62.5 | 22.5 / 15 |
| | A | 31.5 / 28.5 | 158 / 153.5 | 62.5 / 53 | 17 / 27 |
| 2,747,713 | B | 48.5 / 50 | 348 / 340 | 177.5 / 173 | 32 / 22 |
| | A | 33 / 34 | 349.5 / 347 | 161.5 / 151.5 | 37.5 / 24.5 |

The separate [large-first indexed probe](results/pressure/indexed.json) checks the actual highlight inside the pane at the first frame. B took 15, 14, 16 and 12 ms from input and A took 20, 16, 15 and 11 ms. A's synchronous input dispatch took 8, 6, 7 and 5 ms. Before input, focus took 3, 2, 3 and 2 ms and the panel frame took 11, 10, 11 and 11 ms from the toolbar. Only two of four A observations beat the strict 16 ms input target. Native Find gains do not imply an indexed gain.

## Loading the reader at Home

The [Home isolation](results/pressure/home.json) reused **B for the warm prototype** `1798050709` and kept A `1798049777` as the comparison without preloading. Do not pool these labels with the preceding data. This trial loaded the reader module on a visible Home frame, with no worker or file. The final code also skips a reported device memory of 4 GiB or lower. On this WKWebView the estimate was unavailable.

| First report in a fresh process | No preload | Preload |
| --- | --- | --- |
| First visible paragraph, all ms | 76, 50, 48, 48 | 37, 35, 36, 35 |
| Median workspace to reader ms | 17 | 9 |
| Median full readiness ms | 436.5 | 425 |
| Native Find median / worst ms | 169.5 / 188 | 174 / 188 |
| Home MiB median / worst | 207.4 / 213.3 | 230.9 / 240.7 |
| Launch to driver Home median / worst ms | 838 / 854 | 821 / 939 |

Preloading cost 23.5 MiB at Home by the median of four single readings per arm. Startup includes polling and the fixed WebDriver delay. Files arriving before Home initializes still follow the on-demand path. This trial says nothing about cold application launch directly into a document.

[Twenty-visit checks](results/pressure/home-rapid.json) in B A A B order used `mac-lifetime.py controls`. These controls are created at the return check. The first warm process overlapped the end of a local release test compilation for about 11 seconds. Keep its 206 ms miss on visit 2 in the record. That session is unsuitable for attributing timing differences to preloading. Both later non-preloaded sessions reached 197 ms at worst. The final warm session peaked at 185 ms for Find and missed the prose target on visits 1 and 18. The preload cannot guarantee either budget.

| Order | Peak MiB | Gap median / max ms | First prose median / worst ms | Native median / worst ms | Total MiB at +15 s |
| --- | ---: | ---: | ---: | ---: | ---: |
| Warm, concurrent build | 859.2 | 54 / 95 | 31 / 41 | 173 / 206 | 610 |
| On demand | 920.1 | 58 / 96 | 29.5 / 46 | 172 / 197 | 623.2 |
| On demand | 944.6 | 56.5 / 96 | 32.5 / 51 | 170 / 197 | 645.5 |
| Warm | 671.8 | 54 / 104 | 35.5 / 58 | 162 / 185 | 385.2 |

## Final candidate against the pushed control

The final comparison restores **B at `f9790f5`** and **A at `d958d23`** (source ID `1798051056`). A includes the Home preload and its low-memory guard. In a [repeat of the mixed workload](results/pressure/final-mixed.json), both arms met the native target on all 100 visits. B missed 11 first paragraphs. A met both latency targets on every visit. The large report followed smaller files.

| Visits | B first prose | A first prose | B native visible | A native visible | B ready | A ready |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 70 small | 29 / 50 | 26.5 / 41 | 33 / 35 | 33 / 35 | 74 / 120 | 72 / 97 |
| 20 medium | 41 / 48 | 29 / 37 | 69 / 72 | 59 / 64 | 154 / 168 | 155.5 / 165 |
| 10 large | 55 / 58 | 33 / 46 | 178 / 196 | 159.5 / 162 | 360.5 / 374 | 358.5 / 367 |

| Build | Peak MiB | Gap median / max ms | Ready and Find | Visible | Close | Home | +3 s | +15 s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| B | 696.2 | 52 / 95 | 57 / 394 | 57 / 402 | 57 / 405 | 57 / 384 | 59 / 267 | 59 / 266 |
| A | 716.9 | 51 / 96 | 59 / 350 | 59 / 366 | 59 / 354 | 59 / 339 | 58 / 179 | 58 / 178 |

Both peaked on visit 19. At 15 seconds the totals were 348.6 and 260.1 MiB. The pre-request readings reached 500 MiB on 31 of 99 B switches and 10 of 99 A switches, reversing the earlier ordering. Both mixed comparisons had a higher peak on the candidate. Keep this cost visible. The 40-visit results above describe the combined build before Home preloading. The final candidate has no 40-visit measurement here.

[Four fresh processes per build](results/pressure/final-home.json) also opened the large report first. All values are ms except the initial simultaneous Home footprint.

| Build | First prose | Reopen prose | First native | Reopen native | Ready median, first / reopen | Median Home MiB |
| --- | --- | --- | --- | --- | ---: | ---: |
| B | 60, 62, 84, 61 | 59, 64, 59, 53 | 179, 205, 179, 200 | 172, 178, 178, 172 | 410.5 / 353 | 198.7 |
| A | 34, 37, 37, 62 | 34, 29, 34, 32 | 184, 178, 183, 160 | 152, 164, 151, 152 | 391.5 / 353 | 234.0 |

The first-open median improved from 61.5 to 37 ms, with one A miss. On that visit the paragraph appeared in the DOM at 36 ms and the first frame verifying its bounds was at 62 ms. The next investigation should distinguish scheduling and font readiness from file delivery. The final warm build spends about 35 MiB more than the pushed control at the Home sample. Median launch to the driver's Home check was 825 and 848 ms respectively.

## Reproduction

Use the [background packaged procedure](README.md#packaged-mac-comparison) with the harness at `33047d2`. Set `SIDELIT_BASE_BINARY` to the control B and `SIDELIT_TEST_BINARY` to A. Preserve the control, candidate and source build IDs in the raw results. Keep one instance on port 4445. The file and parser isolation trials use the indicated individual changes. The binary prototype can be approximated by applying `10767d9` to the control, which also includes the final guard.

```sh
SIDELIT_TEST_BINARY="$SIDELIT_BASE_BINARY" python3 bench/engines/mac-pressure.py
python3 bench/engines/mac-stages.py bridge
python3 bench/engines/mac-stages.py worker
pnpm bench:scorro:mac
python3 bench/engines/mac-snapshot.py
python3 bench/engines/mac-wrapping.py geometry
python3 bench/engines/mac-lifetime.py extended
python3 bench/engines/mac-stages.py pair
python3 bench/engines/mac-lifetime.py mixed
python3 bench/engines/mac-stages.py indexed
```

For the Home isolation only, keep the earlier combined code in A and put the otherwise identical build with the preload in B. Use `python3 bench/engines/mac-stages.py home` and `python3 bench/engines/mac-lifetime.py controls`. Restore B at `f9790f5` and build A at `d958d23` for the final comparisons. Run `python3 bench/engines/mac-lifetime.py mixed` followed by `python3 bench/engines/mac-stages.py home`.

On Linux, use the Playwright WebKit setup from the [first observations](README.md#first-observations) with the production build. `SCORRO_CAPTURE` enables graph capture only after the two late checks. `SCORRO_CATEGORIES` additionally requires WebKit resource usage reporting. The default run uses neither. The observer uses Playwright's internal WebKit session and may need updating with the pinned browser.

```sh
pnpm build
pnpm exec node bench/engines/collection.mjs dist
SCORRO_CAPTURE=1 SCORRO_CATEGORIES=1 pnpm exec node bench/engines/collection.mjs dist
pnpm exec node bench/engines/heap.mjs dist
```

Inspect the retained results on either platform. The bridge rows add request time, header time and binary response flag after the five opening stages. Memory summaries include one-based miss indices per file size.

```sh
d=bench/engines/results/pressure
python3 bench/engines/mac-wrapping.py --summary "$d/pair.json"
python3 bench/engines/mac-stages.py --summary "$d/bridge.json" "$d/indexed.json" "$d/stages.json" "$d/extended.json" "$d/mixed.json" "$d/workers.json" "$d/home.json" "$d/home-rapid.json" "$d/final-home.json" "$d/final-mixed.json"
python3 bench/engines/mac-lifetime.py --summary "$d/extended.json"
python3 bench/engines/mac-lifetime.py --summary "$d/mixed.json"
python3 -m unittest discover -s scripts -p test_scorro_mac.py
```
