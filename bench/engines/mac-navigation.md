# What still costs time in WKWebView Find

Physical M2 Pro, 22 December 2026. Same [hardware and isolation](README.md#physical-mac-on-22-december-2026) as the [wrapping study](mac-wrapping.md). The control uses public `b626c02`, with the short preview and pretty line breaks deferred in unvisited groups. All times are milliseconds in the background app. Browser engines, foreground display and other machines can differ.

## Search position and layout

The [large-only diagnostic](results/mac-navigation/floor.json) records the duration of the original call to `window.find` and the full time through centering, two frames and exact visible selection verification. Each row is a fresh app process and shows first open / reopen. Except for the two position probes, all queries target the final reference. The stylesheet overrides apply only to unvisited groups. These are diagnostic experiments. None of the overrides is in the app.

| Change | Native call | Through visible result |
| --- | ---: | ---: |
| Control | 222 / 205 | 233 / 214 |
| Opening sentence | 182 / 170 | 190 / 174 |
| Middle paragraph | 206 / 191 | 239 / 209 |
| No wrapping, clip overflow | 202 / 199 | 241 / 216 |
| Disable ligatures and request fast shaping | 225 / 225 | 257 / 242 |
| Normal overflow wrapping | 222 / 217 | 233 / 233 |
| Paragraph layout and style containment | 218 / 214 | 250 / 222 |
| Generic serif font | 205 / 200 | 236 / 208 |
| Disable heading balance | 216 / 209 | 227 / 225 |
| Zero clip margin and disable anchoring on groups | 219 / 213 | 230 / 221 |
| Stable line wrapping | 217 / 210 | 249 / 223 |
| Repeat control | 218 / 201 | 230 / 210 |

The opening sentence still incurred most of the native call. The final query added 31–40 ms compared with the early one. The queries differ in content and position, so this cannot isolate pure text scanning. The full time includes browser scheduling. Even sacrificing line wrapping or changing the font failed to put the final result below 200 ms.

## Navigation and scrolling

The candidate keeps a set of destination rows for the mounted article. On a jump it updates only the rows entering or leaving that set. Repeating the same reveal now makes zero class writes in the article, covered by the [browser test](../../browser/scorro-wrapping.spec.ts). In desktop panes without idle callbacks, the passive scroll handler checks a full viewport ahead and behind after each half viewport of cumulative movement. The intersection observer remains active between checks. Groups prepared by scrolling or focus leave observation immediately.

The [standard comparison](results/mac-navigation/pair.json) ran 48 visits in B A A B order for each workload. Values are control / candidate medians, with maximum gaps. Search columns have two observations per cell. First prose, ready and gaps combine four visits per build and row.

| Report | Visit | First prose | Ready | Toolbar through indexed | Native | Worst open gap | Worst scroll gap |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 172 KB | First | 354 / 359 | 420.5 / 422.5 | 35 / 45.5 | 30.5 / 28.5 | 43 / 43 | 19 / 19 |
| 172 KB | Reopen | 83.5 / 82 | 125.5 / 125.5 | 50 / 50.5 | 34 / 32.5 | 25 / 26 | 18 / 21 |
| 901 KB | First | 92.5 / 92 | 181 / 181.5 | 23 / 21 | 82.5 / 83.5 | 40 / 40 | 28 / 27 |
| 901 KB | Reopen | 84 / 80 | 176 / 171.5 | 14.5 / 15 | 81 / 82 | 41 / 42 | 27 / 28 |
| 2.75 MB | First | 104 / 108 | 340.5 / 342 | 27.5 / 26.5 | 219 / 225.5 | 65 / 66 | 43 / 42 |
| 2.75 MB | Reopen | 103.5 / 99.5 | 334.5 / 332.5 | 35.5 / 28 | 219 / 215.5 | 67 / 64 | 39 / 43 |

The [jump check](results/mac-navigation/geometry.json) visited all 521 groups of the large report. Both builds had zero missed destinations, incorrect visible wrapping styles and error events. All four visits produced the same final hash of fragment widths across 8,966 paragraphs. The small paired sample gives mixed results for both Find paths and scroll gaps. It establishes no consistent improvement in native search or scrolling.

### Editing an active query

The [edit diagnostic](results/mac-navigation/edits.json) starts with the verified indexed result. It deletes and restores one character in the query, jumps to a unique middle passage, edits there and returns to the end. The probe repeats this sequence four times per visit. Each edit requires exactly one match and the correct range in the pane. Counts below pool four large visits per build. Consecutive edits within a visit are correlated.

| Edit | Count per build | Mean synchronous dispatch | Median dispatch | Median first frame | Median verified after two frames |
| --- | ---: | ---: | ---: | ---: | ---: |
| Same destination | 64 | 5.78 / 5.31 | 6 / 5 | 16 / 16 | 33 / 33.5 |
| Distant destination | 32 | 10.50 / 10.28 | 10 / 9.5 | 16 / 16 | 33 / 33 |

The repeated destination saves some synchronous work. There was no measurable improvement in median time to the first frame. Two frames take about 33 ms in this particular loop. That timing includes the driver's verification protocol and cannot establish when a foreground user sees the change.

## What raises the peak

In the [rapid sampler](results/mac-navigation/rapid.json), median first large peak was 683.2 / 688.0 MiB, followed by 630.4 / 616.4 MiB on reopen. Each value uses four sessions. The navigation change gives no clear reduction in peak memory.

To test whether changing styles near the viewport is responsible for that footprint, the [allocation experiment](results/mac-navigation/allocation.json) held the app and observers constant and overrode just the paragraph wrap rule. The [cadence experiment](results/mac-navigation/cadence.json) repeated the comparison, holding each already verified match until 800 ms from search start. Neither experiment changes readiness. The hold exists only in the memory diagnostic and happens after timing stops. Each row uses two sessions in opposite orders. Each sequence opens and reopens all three sizes.

| Paragraph wrapping | Immediate first large / reopen, MiB | Matched cadence first large / reopen, MiB |
| --- | ---: | ---: |
| Public behavior | 683.7 / 620.1 | 627.1 / 591.5 |
| Always pretty | 654.5 / 566.7 | 623.5 / 540.5 |
| Always ordinary | 679.0 / 599.8 | 620.2 / 553.0 |

With immediate switching, ordinary wrapping everywhere retained much of the first-large premium over pretty wrapping. Changing the paragraph style on approach cannot explain all of it. With the common deadline the first-large difference between public and always pretty shrank from 29.2 to 3.6 MiB. The reopen difference remained 51 MiB. Individual peaks varied considerably. The deadline aligns the return from search but leaves different amounts of time after layout for the OS and WebKit to reclaim memory. These samples cannot establish how much memory belongs to live layouts, transient allocations or caches. No delay or change to paragraph wrapping is proposed from this experiment.

## Reproduce

Use the [packaged Mac procedure](README.md#packaged-mac-comparison) with the same driver for both disposable bundles. The published control B has build suffix 0862. The candidate A with the surface changes has suffix 1065. Both were built on b626c02 before the candidate was committed. Run serially. No sampling or injected styles are enabled in the standard comparison.

```sh
python3 bench/engines/mac-navigation.py floor
python3 bench/engines/mac-navigation.py allocation
pnpm bench:scorro:mac
python3 bench/engines/mac-wrapping.py geometry
python3 bench/engines/mac-trial.py rapid
python3 bench/engines/mac-navigation.py edits
python3 bench/engines/mac-navigation.py cadence

# Summarize the checked-in samples on any platform
python3 bench/engines/mac-navigation.py --summary bench/engines/results/mac-navigation
python3 bench/engines/mac-wrapping.py --summary bench/engines/results/mac-navigation/pair.json
```

The [seven reports](results/mac-navigation/) preserve the recorded data with compact whitespace. The diagnostics and production comparison use the same generated reports. Each run verified that the test window stayed in the background and the fixture bytes stayed unchanged. The memory sampler uses the [same OS attribution](README.md#physical-footprint) as the wrapping study. Within-visit sample gaps reached 96 ms, so brief peaks can be missed.
