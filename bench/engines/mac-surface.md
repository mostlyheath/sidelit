# How much of a report needs to be mounted?

24 December 2026 · [SID-153](https://linear.app/steppe-ai/issue/SID-153)

**The smaller surface and native checkpoint together stayed below 500 MiB across 80 rapid visits.** They used Sidelit's indexed Find. Browser Find missed an unmounted reference, so this combination remains a diagnostic. The [standalone native experiment](#from-markdown-to-pixels-in-one-process) tests a different way to present the same Scorro model. Production reading and recovery are unchanged.

## Which costs belong to the document surface?

All runs used the [generated Meridian report](../scorro-report.ts), 2,747,713 UTF-8 bytes, in isolated background WKWebViews on the same M2 Pro, 16 GiB, macOS 27.2.1, AC power, 1180 × 800 at scale 2. The [driver](../../scripts/scorro-mac.py) checked unchanged file bytes after each Close and rejected visible windows or focus changes. The [previous comparison](mac-checkpoints.md) established the production baseline. The app and engine sources at `e9963fe` match `dfb39f5`.

- **Full** is the unmodified build B, source ID 1798125321. It mounts 11,691 blocks with 7,681 links.
- **Slots** is a disposable build A, source ID 1798125391. It parses the same complete document and stops after the first 96 real blocks. It reserves estimated space with the existing early-jump code. Scrolling or indexed navigation can populate the destination and adjacent groups. A jump to the last reference and back left 126 blocks mounted with 515 groups still pending. This prototype has no eviction. Repeated jumps in one report can grow the DOM.
- **Text** uses a separate mode in A. After the opening blocks it substitutes one plain paragraph for each compact paragraph. The remaining DOM includes all 11,691 blocks but only 61 links. This deliberately lossy control estimates the effect of removing inline structure. It also changes text caching, layout and allocation patterns. It is unsuitable for reading.

In the [functional check](results/surface/check.json) the real `window.find` missed the offscreen reference on both slot visits. The indexed query then materialized it and verified the visible highlight before returning. This agrees with upstream WebKit's [editor search](https://github.com/WebKit/WebKit/blob/main/Source/WebCore/editing/Editor.cpp#L3752) and [match finder](https://github.com/WebKit/WebKit/blob/main/Source/WebCore/editing/CachedMatchFinder.cpp#L205), which find and select ranges in the document. Scorro's model knows about text that has no such range. The installed WebKit revision can differ from upstream.

## What moved the peak?

- **Mounting fewer blocks** brought 34 of 40 indexed visits under 500 MiB, against zero on full. The navigable model arrived in a median 109 ms. Full DOM readiness on the control took 359 ms. Median indexed input through verification rose from 15 to 33 ms. With scrolling alone, 37 of 40 slot visits stayed below 500 MiB against zero on full.
- **Keeping all the text but dropping inline structure** reduced median native Find from 157.5 to 144.5 ms. Both builds passed the 200 ms target for all 40 searches each. Every visit exceeded 500 MiB.
- **Disabling recovery** in two disposable 40-visit slot processes gave peaks of 475.5 and 636.1 MiB. In the latter process, WebContent alone reached about 550 MiB at the peak. Reducing the mounted surface and removing recovery traffic still left substantial variation.
- **Reusing the opening snapshot** with the smaller surface lowered both 40-visit session peaks to 448.7 and 457.7 MiB. The two controls reached 513.4 and 638.9 MiB. Worst prose on the combined build was 47 ms. Worst scroll gaps were 25 and 24 ms, against 51 and 53 ms. Only two processes tested the combination. The earlier [full-surface trial](mac-checkpoints.md) showed why this does not establish a reliable ceiling.

## Method

Each timed row is a fresh process. Ten paths opened twice per process in the [indexed](results/surface/indexed.json), [native](results/surface/native.json) and [reading-only](results/surface/read.json) comparisons. Each comparison ran B A A B. Each visit opened from Home, checked the opening paragraph, ran its assigned search if any, returned, scrolled 30 frames, returned again and closed. The reading-only runs started scrolling immediately. There were no matched waits, so differences in elapsed time and checkpoint overlap can affect peaks. The [recovery isolation](results/surface/recovery.json) used the slots build and indexed Find throughout, 20 paths twice per process. Only that diagnostic alternated recovery on, off, off and on.

The [paired snapshot trial](results/surface/snapshot.json) also ran four 40-visit processes, all with recovery enabled and the slots surface. “Snapshot off” denotes ordinary recovery on A. “Snapshot on” adds the guarded protocol from `b2ee040`, built separately as B with source ID 1798126277. The [separate verification](results/surface/verified.json) checked the generated text, original disk bytes, hash, mode and identity in the saved session before each Close. The two opening writes on each build used 5,528,013 and 279 JavaScript string units per request respectively. There was no fetch observer in timed runs.

Physical footprint is the simultaneous sum for Sidelit, WebContent, GPU and Networking. A visit peak covers request through Home. The process peak includes 15 seconds after the last Home. “Over” counts visit peaks at or above 500 MiB. “Before Find” counts readings already there strictly before the search divided by the visits with an eligible sample. Gaps are median / maximum ms. Shorter spikes may be missed. These are repeated visits within a small number of processes.

| Workload | First MiB | Median visit MiB | Process peak MiB | Over | Before Find | Gaps |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Indexed full | 580.4 | 575.6 | 594.0 | 20 | 16/20 | 56 / 95 |
| Indexed slots | 509.7 | 461.3 | 560.6 | 6 | 1/20 | 58.0 / 95 |
| Indexed slots | 494.6 | 448.6 | 494.6 | 0 | 0/20 | 55 / 95 |
| Indexed full | 611.9 | 742.8 | 993.6 | 20 | 19/20 | 53.0 / 95 |
| Native full | 655.3 | 790.9 | 1009.6 | 20 | 19/20 | 53 / 95 |
| Native text | 595.5 | 585.7 | 614.2 | 20 | 18/20 | 56 / 95 |
| Native text | 619.3 | 582.6 | 619.3 | 20 | 19/20 | 58 / 92 |
| Native full | 624.3 | 716.0 | 985.6 | 20 | 20/20 | 53.0 / 93 |
| Read full | 570.0 | 564.3 | 616.1 | 20 | — | 55 / 96 |
| Read slots | 502.4 | 446.7 | 502.4 | 1 | — | 58 / 95 |
| Read slots | 520.3 | 461.2 | 520.3 | 2 | — | 60.0 / 95 |
| Read full | 556.8 | 644.0 | 770.5 | 20 | — | 55 / 93 |
| Recovery on | 506.1 | 469.3 | 511.8 | 3 | 0/40 | 51.0 / 96 |
| Recovery off | 419.2 | 436.9 | 475.5 | 0 | 0/40 | 56.0 / 95 |
| Recovery off | 464.5 | 530.7 | 636.1 | 27 | 12/40 | 52 / 94 |
| Recovery on | 554.1 | 532.3 | 632.4 | 32 | 9/40 | 51.0 / 96 |
| Snapshot off | 496.1 | 459.1 | 513.4 | 1 | 0/40 | 56.0 / 95 |
| Snapshot on | 415.0 | 421.0 | 448.7 | 0 | 0/40 | 55 / 96 |
| Snapshot on | 419.6 | 402.2 | 457.7 | 0 | 0/40 | 54.0 / 95 |
| Snapshot off | 513.1 | 510.6 | 638.9 | 22 | 11/40 | 54 / 95 |

## Timing

Times are median / worst ms. Start is the request to an already running app. The second clock is full DOM readiness on full and text. On slots it is the first frame with reserved groups and a navigable model. The reader stays in the drawing state. The shared trace format calls this mark `ready`, and the summary labels it `navigable`. A missing group contributes no text to browser selection, Find or accessibility. The experiment cannot establish parity for jumps, typography, copy, accessibility, print or unrestricted scrolling.

The panel clock measures the indexed toolbar action through focus and a frame. Indexed dispatch starts at whole-query input. Native dispatch includes the real search and centering. Both visible clocks include dispatch, two animation frames and exact in-pane verification. Gaps are the worst frame intervals during opening and scrolling.

| Workload | Prose | Ready or navigable | Panel | Dispatch | Visible | Worst open / scroll |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Indexed full | 32.5 / 47 | 359.0 / 387 | 11.0 / 18 | 6.0 / 7 | 15.0 / 31 | 78 / 42 |
| Indexed slots | 33.5 / 45 | 106.0 / 139 | 16.5 / 22 | 6.5 / 8 | 33.0 / 34 | 41 / 51 |
| Indexed slots | 36.0 / 45 | 110.0 / 122 | 17.0 / 21 | 7.0 / 8 | 33.0 / 34 | 36 / 50 |
| Indexed full | 32.0 / 59 | 359.5 / 441 | 11.0 / 12 | 5.0 / 7 | 15.5 / 33 | 82 / 43 |
| Native full | 30.5 / 41 | 353.5 / 432 | — | 141.0 / 149 | 157.5 / 197 | 96 / 52 |
| Native text | 32.0 / 47 | 275.0 / 337 | — | 130.0 / 139 | 146.0 / 156 | 64 / 43 |
| Native text | 32.5 / 40 | 277.5 / 315 | — | 130.0 / 139 | 144.0 / 161 | 63 / 43 |
| Native full | 34.0 / 43 | 360.5 / 451 | — | 142.0 / 149 | 157.0 / 189 | 104 / 39 |
| Read full | 37.5 / 47 | 356.0 / 419 | — | — | — | 79 / 42 |
| Read slots | 34.5 / 44 | 112.5 / 142 | — | — | — | 36 / 49 |
| Read slots | 34.0 / 41 | 110.0 / 120 | — | — | — | 31 / 50 |
| Read full | 33.0 / 44 | 355.5 / 425 | — | — | — | 104 / 41 |
| Recovery on | 34.0 / 45 | 109.0 / 138 | 17.0 / 20 | 7.0 / 9 | 33.0 / 35 | 32 / 51 |
| Recovery off | 30.0 / 43 | 102.0 / 120 | 17.0 / 20 | 7.0 / 9 | 33.0 / 38 | 34 / 24 |
| Recovery off | 29.0 / 39 | 103.5 / 119 | 17.0 / 21 | 7.0 / 8 | 33.0 / 35 | 34 / 38 |
| Recovery on | 35.0 / 45 | 110.0 / 127 | 17.0 / 23 | 7.0 / 9 | 33.0 / 35 | 34 / 57 |
| Snapshot off | 35.0 / 60 | 109.0 / 131 | 17.0 / 21 | 7.0 / 9 | 33.0 / 35 | 50 / 51 |
| Snapshot on | 34.0 / 44 | 109.0 / 124 | 16.0 / 21 | 7.0 / 8 | 33.0 / 36 | 37 / 25 |
| Snapshot on | 36.0 / 47 | 109.0 / 120 | 17.0 / 21 | 7.0 / 8 | 33.0 / 37 | 32 / 24 |
| Snapshot off | 34.0 / 45 | 109.5 / 128 | 17.0 / 21 | 7.0 / 8 | 33.0 / 37 | 44 / 53 |

Of 560 timed WKWebView visits, 558 met the strict first prose goal. The first visit in the last full indexed run took 59 ms and the first visit of the snapshot comparison took 60 ms. The other 558 were below 50 ms.

## Where the memory sits

Each cell is Sidelit / WebContent MiB, using the nearest simultaneous sample. Per-visit cells give component medians. The last two readings are measured from the final Home.

| Workload | Ready or navigable | Find | Visible | Close | Home | +3 s | +15 s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Indexed full | 84 / 401 | 84 / 401 | 84 / 401 | 87 / 402 | 87 / 381 | 104 / 184 | 80 / 183 |
| Indexed slots | 84 / 291 | 84 / 292 | 84 / 306 | 87 / 302 | 87 / 276 | 97 / 182 | 97 / 182 |
| Indexed slots | 83 / 264 | 83 / 268 | 83 / 287 | 86 / 282 | 86 / 268 | 101 / 106 | 81 / 105 |
| Indexed full | 86 / 571 | 86 / 571 | 87 / 578 | 88 / 570 | 87 / 555 | 100 / 617 | 100 / 616 |
| Native full | 85 / 591 | 85 / 591 | 85 / 630 | 88 / 603 | 88 / 591 | 105 / 626 | 105 / 626 |
| Native text | 84 / 405 | 84 / 405 | 84 / 417 | 86 / 406 | 86 / 391 | 101 / 210 | 101 / 209 |
| Native text | 84 / 400 | 84 / 400 | 84 / 420 | 86 / 396 | 86 / 378 | 100 / 189 | 100 / 188 |
| Native full | 82 / 547 | 82 / 547 | 82 / 565 | 85 / 547 | 83 / 536 | 88 / 244 | 88 / 242 |
| Read full | 83 / 418 | — | — | 86 / 406 | 86 / 400 | 100 / 198 | 100 / 182 |
| Read slots | 82 / 290 | — | — | 84 / 272 | 84 / 270 | 96 / 104 | 96 / 102 |
| Read slots | 83 / 289 | — | — | 86 / 288 | 86 / 286 | 111 / 105 | 111 / 103 |
| Read full | 84 / 493 | — | — | 86 / 494 | 86 / 482 | 99 / 409 | 99 / 408 |
| Recovery on | 98 / 284 | 98 / 294 | 98 / 302 | 100 / 294 | 99 / 260 | 101 / 111 | 101 / 110 |
| Recovery off | 53 / 292 | 53 / 306 | 53 / 314 | 53 / 304 | 53 / 284 | 44 / 168 | 44 / 166 |
| Recovery off | 51 / 386 | 51 / 388 | 51 / 404 | 51 / 403 | 51 / 381 | 46 / 327 | 46 / 326 |
| Recovery on | 100 / 342 | 100 / 349 | 100 / 352 | 102 / 343 | 102 / 317 | 105 / 136 | 105 / 134 |
| Snapshot off | 100 / 274 | 100 / 288 | 100 / 295 | 100 / 287 | 100 / 263 | 100 / 112 | 100 / 110 |
| Snapshot on | 56 / 269 | 56 / 286 | 56 / 288 | 56 / 274 | 56 / 262 | 47 / 127 | 46 / 111 |
| Snapshot on | 52 / 260 | 52 / 270 | 52 / 280 | 52 / 270 | 52 / 258 | 45 / 112 | 45 / 111 |
| Snapshot off | 101 / 324 | 101 / 328 | 101 / 334 | 103 / 328 | 102 / 312 | 99 / 135 | 99 / 134 |

## How much layout does a standalone Core Text reader need?

The [Swift prototype](core-text.swift) runs outside Sidelit. A [fixture builder](core-text-input.mjs) uses Scorro's DOM-free parser, block text and indexed match. It projects 11,691 blocks, including heading levels, 7,680 strong spans and 7,680 link spans. The app and engine have no Swift dependency. The test draws IBM Plex Serif at 20 points, 33 em wide, with a 1.63 body line height in a 660 × 800 point bitmap at 2×. It uses [Core Text line breaking and drawing](https://developer.apple.com/library/archive/documentation/StringsTextFonts/Conceptual/CoreText_Programming/LayoutOperations/LayoutOperations.html), medium headings, semibold text and underlined links. Tables, equations and code are text projections. It makes no claim about matching WebKit typography.

Every visit reads a precomputed projection, draws the opening, optionally measures the full report, verifies a known match at block 11,688 in UTF-16 coordinates and draws from that block. Both bitmaps are hashed separately. The [driver](mac-core-text.py) rejects different pixels between strategies, missing lines and incomplete sequences. There were 42,681 lines when measuring the whole report. The [raw runs](results/surface/core-text.json) used two fresh processes per strategy, 20 visits per process, in opposite orders.

- **Direct** reads a single buffer containing a versioned directory of UTF-8 byte offsets and independently decodable blocks. Only requested blocks are decoded. The file is resident, with no database, sparse reads or cross-visit model cache.
- **Window** decodes the complete JSON projection and lays out only the requested views.
- **Stream** adds a full layout pass after the opening, disposing of lines after measuring each block.
- **All** keeps the full layout until after drawing the destination.

Rows give process lifetime peak physical footprint from the [macOS resource counters](https://github.com/apple-oss-distributions/xnu/blob/main/bsd/sys/resource.h) and median / worst time in ms. Opening includes reading and decoding, including the directory for direct access. Full preparation follows the opening. The destination clock starts with the match coordinates already available. Hashing is outside these clocks.

| Policy | Peak MiB | Read and decode | Opening | Full preparation | Draw destination |
| --- | ---: | ---: | ---: | ---: | ---: |
| direct | 17.4 | 2.31 / 6.43 | 2.86 / 20.29 | — | 0.13 / 0.41 |
| window | 25.7 | 30.05 / 32.42 | 30.63 / 39.31 | — | 0.12 / 0.22 |
| stream | 27.8 | 30.11 / 32.42 | 30.71 / 38.60 | 375.06 / 390.26 | 0.13 / 0.22 |
| all | 148.5 | 30.55 / 32.31 | 31.26 / 39.46 | 369.21 / 391.72 | 0.17 / 0.26 |
| all | 148.8 | 30.35 / 32.63 | 31.04 / 39.72 | 369.38 / 391.24 | 0.17 / 0.27 |
| stream | 27.7 | 29.99 / 32.49 | 30.59 / 39.58 | 374.14 / 389.55 | 0.12 / 0.24 |
| window | 25.8 | 30.16 / 32.46 | 30.74 / 39.15 | — | 0.12 / 0.21 |
| direct | 17.3 | 2.31 / 2.83 | 2.86 / 9.37 | — | 0.13 / 0.24 |

A [second set of eight processes](results/surface/core-text-repeat.json) reproduced the ranking and the bitmap hashes. Direct access peaked at 17.4 MiB. Retaining all lines peaked at 148.5 MiB.

The projection, directory, match lookup, font initialization and bitmap allocation precede the opening clock. The runs exclude Markdown parsing, interprocess transport, input handling, onscreen compositing, app startup, selection, accessibility, recovery and editing. They measure two known destinations without continuous scrolling. The footprint is for a single native process. Do not subtract it from the Sidelit process family or treat these numbers as an iOS or native Find result.

## From Markdown to pixels in one process

The [live bridge](core-text-reader.mjs) runs Scorro's section parser and indexed Find inside JavaScriptCore without WebKit. It has no host bindings for file or network access. The [build helper](core-text-bundle.mjs) writes a trusted local JavaScript bundle and the generated Markdown in a temporary folder. Swift passes document data as arguments. No report becomes executable code. Outside timing, the [equivalence check](core-text-check.mjs) compares every projected block and match against the public synchronous parser.

The live path reads and decodes the raw generated Markdown on each visit, draws a provisional title and first paragraph from a bounded prefix, parses the complete report, redraws the opening from that model, searches it, verifies the matched text, draws from that block and drops the model. Only requested block text and spans cross to Swift. Each process keeps the runtime, fonts and one drawing buffer warm. No forced collection. Each recorded opening and destination bitmap from the complete model must match the standalone reference. The provisional paragraph may contain unresolved Markdown references.

[Two independent runs](results/surface/live-reader.json) each reopened the same generated file 100 times in a single process, with no idle pause between visits. The process lifetime peak reached its final value on visit 2 in both runs. Every preview came in under 50 ms. All 200 searches located the exact target. The two full-model bitmap hashes agreed with the standalone reference on every visit. This checks equivalence of the two Core Text paths at the measured views only.

| Process | Peak MiB | File read | Provisional prose | Full model and opening redraw | Indexed match and destination |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 43.0 | 1.39 / 3.30 | 5.97 / 21.04 | 305.34 / 337.15 | 28.84 / 29.29 |
| 2 | 44.0 | 1.38 / 1.55 | 5.97 / 10.35 | 305.50 / 318.90 | 28.99 / 29.46 |

Times are median / worst ms. Read, provisional prose and redraw all start just before reading the file. Search starts after the full model and opening are available. Font loading, JavaScriptCore startup and the app shell are outside these clocks. The process peak includes the runtime and rendering buffer. The reader used Scorro's real block iterator, compact paragraphs and Find algorithm with a synchronous bridge in place of the web worker. It held one document at a time. There is no precomputed projection or precomputed destination on this path.

### Switching between different files

The [replacement check](results/surface/switching.json) ran two more fresh processes. Each opened 50 paths twice in succession. Each generated report had the same length with a distinct heading halfway through. This exercises replacement on similar reports. It does not model unrelated documents. A second indexed query required the current report's unique heading before searching for and drawing the common destination. Each process reached its lifetime peak on visit 2. The active reading on visit 100 was 25.5 and 25.0 MiB respectively. The largest observed peak across both processes was 48.0 MiB. Every full-model bitmap matched the independent reference.

| Process | Peak MiB | File read | Provisional prose | Full model and opening redraw | Both queries and destination |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 48.0 | 1.42 / 2.83 | 6.02 / 18.43 | 305.66 / 333.08 | 68.37 / 72.62 |
| 2 | 47.0 | 1.41 / 1.60 | 6.02 / 9.99 | 305.69 / 318.40 | 68.52 / 75.44 |

This microbenchmark omits the Sidelit window, recovery, production navigation, scrolling, input handling and compositor. It never calls WebKit's native Find. The full parse is synchronous in the test VM. A real host would need to keep that work off the UI thread, handle cancellation and present a verified interactive selection. Whole-process numbers cannot establish the incremental cost of adding this renderer to the app. No iOS measurements were made.

## Decision

Keep the full WKWebView surface for desktop. The slot experiment identifies the value of limiting the mounted document and the cost to native search. The strongest result for an Apple reader is that a complete, searchable model can fit alongside a small set of native lines through repeated replacement. The next test should put a scrolling, selectable Core Text surface on a physical device, with the parse outside the UI thread. Measure cold launch, the first presented paragraph, seek and return, selection across unmounted ranges, VoiceOver, type changes, graphics memory, cancellation and process peaks with recovery enabled. Keep platform-specific choices in the host.

The [AppKit follow-up](mac-text-view.md) tests scrolling, selection and cancellation on the Mac. It includes a runnable demo.

## Reproduction

Use a disposable source archive of `73653c5` (app sources identical to `e9963fe`) with the [dedicated desktop-test bundles](README.md#packaged-mac-comparison). Build the original as B and copy the bundle outside the target directory. Apply the benchmark-only patch in that archive before building A. The patch adds experiment selection through the test page's root element. Never distribute the experimental app. Use the current scripts with `SIDELIT_BASE_BINARY` set to B and `SIDELIT_TEST_BINARY` to A, reversing the hosted job's letters.

```sh
# In the disposable archive only, after copying B and before building A
git apply bench/engines/surface-trial.patch

# With both isolated bundles built, run serially
python3 bench/engines/mac-surface.py check
python3 bench/engines/mac-surface.py indexed
python3 bench/engines/mac-surface.py native
python3 bench/engines/mac-surface.py read
python3 bench/engines/mac-surface.py recovery

# For the combined experiment build B again with the surface patch and the
# following additional diff from the working checkout. Keep the original A.
git diff b2ee040^ b2ee040 -- src/api.ts src-tauri/src > snapshot.patch
# Apply snapshot.patch in the disposable archive, then rebuild B.
# Set SIDELIT_BASE_BINARY to the earlier A and SIDELIT_TEST_BINARY to the new B.
python3 bench/engines/mac-surface.py snapshot

# In an unmodified checkout with dependencies installed and Swift available
pnpm --filter @sidelit/scorro build
pnpm exec node bench/engines/core-text-check.mjs
python3 bench/engines/mac-core-text.py
# Use the JSON path printed above as the reference for this machine.
python3 bench/engines/mac-core-text.py --reader "$REFERENCE"
python3 bench/engines/mac-core-text.py --switching "$REFERENCE"
```

Recompute summaries without a Mac. The two-visit functional checks are intentionally excluded.

```sh
d=bench/engines/results/surface
for run in indexed native read recovery snapshot; do
  python3 bench/engines/mac-surface.py --summary "$d/$run.json"
done
python3 bench/engines/mac-core-text.py --summary "$d/core-text.json"
python3 bench/engines/mac-core-text.py --summary-reader "$d/live-reader.json" "$d/core-text.json"
python3 bench/engines/mac-core-text.py --summary-reader "$d/switching.json" "$d/core-text-repeat.json"
python3 -m unittest discover -s scripts -p 'test_*.py'
```
