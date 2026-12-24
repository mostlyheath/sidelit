# What a clean opening costs in Scorro

23 December 2026 · [SID-153](https://linear.app/steppe-ai/issue/SID-153)

**The snapshot experiment was reverted.** It saved about 40 MiB in Sidelit and made the first large visit cheaper. Both builds still exceeded 1 GiB in a rapid session. No representation change met the combined memory and latency goals. The [long-session benchmark](README.md#packaged-mac-comparison) now runs on demand.

## Comparison

The control B is `dfb39f5`, the pushed follow-up to [the earlier pressure study](mac-pressure.md). The [Nightly comparison](mac-representation.md) uses the fixed December 23 source `ae310dd`. Results here measure the incremental change. All Mac runs used isolated background WKWebViews on a 16 GiB M2 Pro on AC, macOS 27.2.1, 1180 × 800 at scale 2. The [driver](../../scripts/scorro-mac.py) checks window visibility, focus, the exact visible match, return and file bytes. It opens and reopens each path, then moves to the next path. The rapid workload uses the 2,747,713-byte generated [Meridian report](../scorro-report.ts). No foreground paint, physical keyboard or phone timing is implied.

| Source build | Bundle | Contents |
| --- | --- | --- |
| 1798088043 | B | Pushed control |
| 1798088322 | A | Flat formatting offsets only, rejected |
| 1798088554 | A | One-use snapshot prototype |
| 1798089111 | A | Guarded snapshot, including opt-out, busy recovery, single registration and cleanup on a full write |

### Opening checkpoint

First, [four 20-visit sessions on B](results/checkpoints/opt-out.json) ran with recovery on, off, off and on in fresh profiles. First-visit peaks were 620, 575, 575 and 623 MiB. Session peaks reached 803, 672, 631 and 878 MiB. Even the opt-out controls crossed the budget on the first visit. These runs change the entire recovery workload and have a three-second idle tail.

That motivated an experiment different from [sending one string instead of two](mac-lifetime.md). For a single clean tab, the experiment sends **neither copy** on its first checkpoint. Rust holds one extra snapshot, at most 4 MiB, in the document service. It consumes it on an exact path and baseline hash match and passes both strings through the existing validation and writer. No file is reread. The prior disk revision can survive an external replacement. A missing snapshot falls back to the whole session. An actual write error is reported. The guarded implementation and tests are in `b2ee040`. Commit `0c373f6` restored the original path.

The [packaged probe](mac-checkpoint.py) verified the version, enabled flag, active path, document path, mode, original text, baseline bytes and hash on disk before every Close. It recorded request body length in JS string units and time from fetch to the response. That interval excludes the preceding stringify and any subsequent callback processing. Each row covers four document writes in two processes per build. Both comparisons ran B A A B. Small Home writes are recorded separately in the raw data.

| Candidate | Control request units | Candidate request units | Control ms | Candidate ms |
| --- | ---: | ---: | --- | --- |
| [Prototype](results/checkpoints/transport.json) | 5,528,028 | 294 | 36, 39, 40, 41 | 25, 20, 20, 16 |
| [Guarded](results/checkpoints/final-transport.json) | 5,528,028 | 294 | 46, 34, 37, 37 | 24, 16, 30, 17 |

The guarded build also passed the [desktop smoke test](../../scripts/desktop-smoke.py) after resolving the executable path through the Mac temporary-directory symlink. Its disposable profile used the editor opening preference for that test. The test checked a dirty checkpoint on disk, killed and restarted only its own process, simulated approval to restore, verified the draft against an external change, then checked deletion on opt-out. No visible windows or stolen focus were recorded.

### Rapid switching

Each visit runs native Find as soon as the last append completes, centers the exact result, verifies visibility through two frames, returns, scrolls 30 frames, returns and closes. Recovery stays enabled. The sampler sums Sidelit, WebContent, GPU and Networking in the same reading. A visit peak spans request through Home. The session maximum includes the 15-second tail. The switches column counts readings already at or above 500 MiB immediately before subsequent requests. No method here can rule out shorter peaks between samples. Visits in the same process are correlated.

| Run order | First peak MiB | Median visit peak | Session peak | Peak visit | Switches | Sample gap median / max ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [20 B](results/checkpoints/rapid.json) | 656.9 | 666.1 | 893.4 | 20 | 16/19 | 54 / 95 |
| 20 prototype | 558.4 | 620.5 | 671.7 | 20 | 19/19 | 57 / 95 |
| 20 prototype | 558.7 | 540.2 | 599.6 | 17 | 2/19 | 55 / 95 |
| 20 B | 624.0 | 589.4 | 632.0 | 4 | 17/19 | 56 / 95 |
| [40 prototype](results/checkpoints/extended.json) | 578.8 | 592.9 | 1,004.4 | 40 | 26/39 | 51 / 93 |
| 40 B | 601.9 | 608.0 | 788.0 | 40 | 31/39 | 54 / 95 |
| 40 B | 662.4 | 594.8 | 662.4 | 1 | 32/39 | 54 / 95 |
| 40 prototype | 578.0 | 569.5 | 732.1 | 15 | 17/39 | 52 / 93 |

In the first 40-visit candidate session the first 20 visit peaks stayed under 620 MiB. By visit 40, WebContent alone accounted for 921 MiB of the 1,004 MiB peak. The second candidate session ended with 225 MiB in WebContent. A short run gives a misleading picture of the long-session risk.

Sidelit / WebContent MiB from the nearest sample follow. Each cell through Home is the median across visits. Ready and Find start share a reading.

| Session | Ready and Find | Found | Close | Home | +3 s | +15 s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 40 prototype | 50 / 444 | 50 / 467 | 50 / 451 | 50 / 417 | 45 / 693 | 45 / 692 |
| 40 B | 90 / 426 | 90 / 438 | 92 / 424 | 90 / 408 | 98 / 422 | 98 / 421 |
| 40 B | 90 / 411 | 90 / 425 | 92 / 400 | 90 / 382 | 98 / 207 | 98 / 189 |
| 40 prototype | 51 / 427 | 53 / 440 | 51 / 422 | 51 / 400 | 51 / 227 | 51 / 225 |

### Timing

Times are median / worst ms. Prose includes handoff to the running application and the first frame verifying paragraph bounds. Native dispatch includes centering. Visible includes the exact result through two frames. The two 20-visit runs per build recorded weak references after the return. The 40-visit runs omitted them.

| Visits | Build | Prose | Ready | Native dispatch | Visible | Worst opening / scroll gaps |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 40 | B | 33 / 41 | 357.5 / 441 | 143 / 152 | 160.5 / 198 | 84 / 37 |
| 40 | Prototype | 33 / 44 | 355.5 / 385 | 142 / 151 | 158 / 173 | 78 / 35 |
| 80 | B | 32.5 / 46 | 358 / 423 | 142 / 149 | 157 / 189 | 88 / 41 |
| 80 | Prototype | 32 / 43 | 356 / 420 | 141 / 151 | 155 / 172 | 82 / 43 |

### Guarded build and the pushed control

The [four new 40-visit sessions](results/checkpoints/final-extended.json) used two fresh processes per build. The mixed sessions used 50 paths twice each. They repeat a fixed sequence of seven small, two medium and one large path five times. Each row is one process in its comparison's run order. The mixed order was [B then A](results/checkpoints/mixed.json) and [A then B](results/checkpoints/reverse.json). A uses the guarded snapshot throughout this section.

| Session | First peak MiB | Median visit peak | Session peak | Peak visit | Switches | Sample gap median / max ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 40 A | 553.8 | 745.2 | 1,246.9 | 39 | 35/39 | 52 / 95 |
| 40 B | 630.7 | 706.4 | 1,196.8 | 40 | 27/39 | 54 / 96 |
| 40 B | 645.0 | 622.5 | 919.9 | 21 | 39/39 | 51 / 98 |
| 40 A | 577.5 | 605.2 | 915.4 | 25 | 26/39 | 51 / 95 |
| 100 B | 411.6 | 487.0 | 666.0 | 19 | 2/99 | 55 / 95 |
| 100 A | 386.6 | 583.0 | 755.4 | 94 | 52/99 | 52 / 96 |
| 100 A | 372.6 | 450.0 | 586.9 | 19 | 0/99 | 51 / 95 |
| 100 B | 382.5 | 578.9 | 741.4 | 98 | 50/99 | 51 / 95 |

| Session | Ready and Find | Found | Close | Home | +3 s | +15 s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 40 A | 52 / 603 | 52 / 605 | 52 / 620 | 52 / 575 | 50 / 908 | 50 / 908 |
| 40 B | 89 / 512 | 89 / 549 | 90 / 547 | 89 / 519 | 76 / 818 | 76 / 817 |
| 40 B | 89 / 444 | 88 / 464 | 90 / 460 | 90 / 414 | 97 / 220 | 97 / 219 |
| 40 A | 53 / 463 | 53 / 467 | 53 / 464 | 53 / 424 | 48 / 249 | 47 / 248 |
| 100 B | 59 / 325 | 59 / 345 | 59 / 334 | 59 / 318 | 58 / 174 | 58 / 172 |
| 100 A | 47 / 448 | 47 / 457 | 47 / 448 | 47 / 422 | 45 / 203 | 45 / 202 |
| 100 A | 46 / 313 | 46 / 330 | 46 / 314 | 46 / 303 | 45 / 164 | 45 / 163 |
| 100 B | 56 / 420 | 58 / 438 | 58 / 424 | 57 / 406 | 58 / 215 | 58 / 214 |

Sidelit alone peaked at 60.8 and 60.7 MiB on A compared with 109.7 and 102.5 MiB on B in the 40-visit sessions. WebContent alone peaked at 1,157.5 and 824.4 MiB on A compared with 1,058.5 and 795.1 MiB on B. These component maxima can occur at different times. All 160 large visits crossed the combined limit.

The [budget summary](mac-lifetime.py) also uses the last reading strictly before each search, within that visit. **Before the current Find even began, 74/80 visits on B and 75/80 on A were already at or above 500 MiB.** Those readings were at most 90 ms old. Work from earlier searches can carry over. Isolate the active reader before the first search and the allocations surviving a return to Home before spending another pass on traversal speed.

### Latency under pressure

The 40-visit sessions gave the following median / worst timings in ms.

| Build | Prose | Ready | Native dispatch | Visible | Worst opening / scroll gaps |
| --- | ---: | ---: | ---: | ---: | ---: |
| B | 32 / 55 | 359 / 453 | 142 / 149 | 159 / 370 | 87 / 42 |
| Guarded | 31 / 45 | 358 / 418 | 141 / 150 | 157 / 182 | 81 / 196 |

On B, the first session's final search took 143 ms through centering and another 227 ms through two frames and verification. The longest frame gap during Find was 335 ms. On A, the first session's final visit had a 196 ms scroll gap. Both processes had more than 1,000 MiB in WebContent around that Find. The timing alone cannot attribute either stall to collection. On B the second session's visit 22 took 55 ms to first prose, the only other latency miss in these four sessions.

Across both mixed orders, each build started **52 of 198** switches at or above 500 MiB. The higher peak followed whichever build ran second. With two processes per build, the data cannot distinguish order from process variability. The mixed latency measurements below pool visits by size. Only the guarded build's first mixed run missed a latency target, with 52 ms to prose on visit 95.

| Size | Visits per build | Prose B / A median ms | Visible Find B / A median ms | Visible Find B / A worst ms |
| --- | ---: | ---: | ---: | ---: |
| Small | 140 | 27 / 27 | 33 / 33 | 35 / 40 |
| Medium | 40 | 28 / 29 | 56 / 58.5 | 68 / 68 |
| Large | 20 | 32 / 35 | 159 / 158 | 184 / 171 |

Across the 80 rapid and 20 interleaved large visits per build, B passed 99/100 for each latency goal, missing on different visits. A passed 100/100 for each. One outlier per metric and a scroll stall on A are insufficient grounds to change recovery. The repeatable saving is inside Sidelit. The user-visible memory target covers all four processes. Even the first large visit in a fresh process needs a smaller active footprint, and later visits need less carryover.

### Large report as the first file

The [fresh-process comparison](results/checkpoints/home.json) ran B A A B A B B A. Launch to the driver's first Home check took 857 / 852 ms median on B / A, including a fixed half-second wait. The median times after requesting the first file were as follows.

| Build | Handoff | File callback | Workspace | Reader | Paragraph in DOM | Visible, all four | Native Find, all four |
| --- | ---: | ---: | ---: | ---: | ---: | --- | --- |
| B | 13.5 | 18.5 | 24 | 33.5 | 34.5 | 34, 37, 38, 35 | 160, 186, 168, 184 |
| Guarded | 15.5 | 20 | 26 | 35 | 36 | 39, 36, 40, 36 | 173, 159, 160, 165 |

All eight reopens also passed, with prose in 28–42 ms and native Find in 149–160 ms. The [indexed diagnostic](results/checkpoints/indexed.json) used four different processes, with a separate visibility check on the first frame. The guarded build took 11, 11, 11 and 17 ms to open the Find panel. After input, dispatch took 7, 5, 7 and 6 ms. Verified first-frame results took 16, 11, 16 and 12 ms, compared with 21, 14, 19 and 11 ms on B. Both builds met the strict sub-16 ms goal on two of four visits. This diagnostic uses the app's index, independent of browser Find.

## What survived Close?

The [separate VM diagnostic](mac-regions.py) sampled only the attributed, disposable WebContent process. It read two dirty-region rows from `vmmap -summary` at Home, before three closes and after the final weak check. Each inspection cost 668–833 ms. It alters the time spent in a visit, so keep the [two traces](results/checkpoints/regions.json) out of the rapid comparison.

| WebContent MiB | At Home | Before Close 1 | Before Close 10 | Before Close 20 | After final check |
| --- | ---: | ---: | ---: | ---: | ---: |
| Physical, B | 137 | 393 | 564 | 723 | 515 |
| Physical, guarded | 130 | 381 | 387 | 413 | 242 |
| WebKit Malloc dirty, B | 54 | 243 | 586 | 883 | 796 |
| WebKit Malloc dirty, guarded | 63 | 228 | 340 | 480 | 401 |
| Owned unmapped graphics dirty, B | 60 | 148 | 161 | 177 | 31 |
| Owned unmapped graphics dirty, guarded | 60 | 149 | 164 | 161 | 31 |

Graphics was a substantial active cost in both processes. By the last sample both graphics rows were 31 MiB. The remaining difference warrants investigating the allocator and the age of the objects in it. **Do not sum these columns or subtract them from physical footprint.** Dirty region accounting can exceed the process footprint, as on visit 20. The labels cannot isolate a JavaScript heap or a particular DOM allocation. WebKit's [memory guide](https://webkit.org/blog/6425/memory-debugging-with-web-inspector/) describes the separate cost of tiles and compositing layers.

The driver also registered twelve weak targets per visit in a FinalizationRegistry. Its callback held only the visit and column numbers. Timestamps in `released` record callback delivery relative to the trace origin, followed by the one-based visit and zero-based index into `columns`. The first weak checks after registration ran at three and fifteen seconds after the last close.

- For the 21 visits with model callbacks, the page, three sampled children, reader, React fiber, model and root callbacks all arrived within the same millisecond per visit. Delivery lagged the early control by up to 4,223 ms. Delivery time cannot date the last strong reference.
- At the final check, 14 models on B and five on the guarded build still resolved. The early object and detached div survived alongside 13 and four of those models respectively. Neither late control survived any visit. Only visit 7 on B and visit 10 on the guarded build retained the model after losing both early controls.
- These traces narrow the question to why older groups of objects survive together. They do not establish a leak or identify an owning reference. The [previous snapshot study](mac-pressure.md#collection-events-without-forced-collection) observed full collection during graph capture. All eight new closed-page captures on Linux again lost their targets.

## Document representation trials

[Linux WebKit heap captures](heap.mjs) used Playwright WebKit 27.2 with the production frontend and mock file service. The table shows whole live-page inspector graph counts and sizes in two independent captures. Every instrumented Close snapshot cleared all five tracked objects, including the early control. These are separate processes from the Mac trials.

| Representation | Nodes | Graph MiB |
| --- | --- | --- |
| [Existing compact paragraphs](results/checkpoints/base.jsonl) | 286,246 / 286,254 | 21.73 / 21.77 |
| [Read marks from worker batch by offset](results/checkpoints/flat.jsonl) | 262,171 / 261,984 | 21.97 / 22.00 |
| [Also create positions lazily](results/checkpoints/lazy.jsonl) | 279,994 / 280,811 | 22.67 / 22.67 |
| [Also share accessors through a weak map](results/checkpoints/share.jsonl) | 253,201 / 253,242 | 21.62 / 21.58 |

Fewer objects did little for measured bytes. [Flat marks on Mac](results/checkpoints/flat-marks.json) produced 20-visit peaks of 645, 778, 934 and 950 MiB in B A A B order. Native Find stayed under 200 ms. One candidate paragraph took 52 ms. All three experiments were dropped. Scorro's document model, renderer interfaces, typography and scrolling policy remain unchanged.

## Independent renderer comparison

The [paired Linux Chromium 159 run](results/checkpoints/pair.json) alternated production Scorro and markdown-it with the same Markdown, typography, viewport and checked content. These [renderer clocks](../competitive/README.md) start with input in memory and loaded modules. Peak is the single renderer's lifetime resident high-water mark. Keep it separate from Mac process-family physical footprint.

| First open, four rounds | First prose ms | Complete DOM ms | Native Find ms | Peak MiB |
| --- | ---: | ---: | ---: | ---: |
| Small, Scorro / markdown-it | 32 / 206 | 271 / 207 | 34 / 37 | 150 / 170 |
| Medium | 24 / 615 | 732 / 620 | 93 / 83 | 205 / 264 |
| Large | 40 / 1,512 | 1,959 / 1,526 | 201 / 253 | 332 / 502 |

Scorro showed the first paragraph earlier at every size. Markdown-it completed the full DOM earlier at every size. Large first-open Scorro Find ranged from 168 to 221 ms in Chromium. The eight large reopens per reader gave median prose of 14 / 1,243 ms, complete DOM of 1,693 / 1,249 ms and Find of 206 / 235 ms. No Mac latency result establishes the same target on other browser engines.

The [separate Linux smoke run](results/checkpoints/engines.json) timed native Find after scrolling. On the largest report, first / reopen results were 252 / 167 ms in Chromium, 182 / 217 ms in Firefox and 1,172 / 1,152 ms in Playwright WebKit. Each cell has one observation. These timings do not represent packaged desktop webviews or iOS. The [corpus run](results/checkpoints/corpus.json) covers additional document shapes.

## Reproduction

Build the [isolated test bundles](README.md#packaged-mac-comparison) with B as the baseline at `dfb39f5` and A as the experiment at `b2ee040`. Set `SIDELIT_BASE_BINARY` to B and `SIDELIT_TEST_BINARY` to A. This local convention reverses the hosted job's letters. Use the current diagnostic scripts. The checkpoint probe expects compact writes on A and conventional writes on B. Run each command on its own with the test port free.

```sh
SIDELIT_TEST_BINARY="$SIDELIT_BASE_BINARY" python3 bench/engines/mac-lifetime.py recovery-rapid
python3 bench/engines/mac-checkpoint.py
python3 bench/engines/mac-stages.py home
python3 bench/engines/mac-stages.py indexed
python3 bench/engines/mac-regions.py
python3 bench/engines/mac-lifetime.py extended
python3 bench/engines/mac-lifetime.py mixed
python3 bench/engines/mac-lifetime.py mixed-reverse
```

Check the retained rows without a Mac. The first command validates the eight sessions, including roles, fixture sequence, viewport consistency, focus, recovery and idle tail. The second lists individual misses and stage readings.

```sh
d=bench/engines/results/checkpoints
python3 bench/engines/mac-lifetime.py --budget "$d/final-extended.json" "$d/mixed.json" "$d/reverse.json"
python3 bench/engines/mac-stages.py --summary "$d/final-extended.json" "$d/mixed.json" "$d/reverse.json"
python3 bench/engines/mac-regions.py --summary "$d/regions.json"
python3 -m unittest discover -s scripts -p 'test_*.py'
```
