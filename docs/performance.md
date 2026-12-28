# Performance

How long Sidelit's work takes on a large document and a large folder, against budgets taken from what a person notices. [development.md](development.md#benchmarks) says how to run each benchmark.

## Budgets

- A key press shows its letter within one frame at 60 Hz (16 ms) of work, and the next frame within 33 ms.
- Work that follows an action, such as stepping to the next change, is done within a frame.
- Work that runs once typing pauses, such as marking changes and the outline, is done within 100 ms, so the page does not stall when the person starts typing again. Work against a newly set baseline may take 250 ms.
- A document opens within about one second.
- Read, chosen for a document too large to edit, draws it within about five seconds. Past that, Read is off (below).
- A search shows its results within 300 ms. Listing a folder takes 100 ms.
- A diagram draws within about 100 ms. Pele cannot be stopped once it starts, so the limit is on the source (below).

## Numbers

The document is 256 KiB of generated Markdown (`bench/document.ts`: 4,765 lines of headings, paragraphs with links and marks, lists, tables, and code). The folder holds 50,000 documents of about 1 KiB in 1,000 nested directories, with one directory of 5,000.

arthur: AMD EPYC-Milan, 4 cores, headless Linux, 2026-12-08, shared, with a load average of 2 to 5 during these runs. Each number is the median; the fastest run is in brackets. The fourth column is a hosted `macos-15` runner (the **Benchmarks** workflow, run 47981146803 on 2026-12-08): a virtual M1 with 3 cores, busy as the job starts, in Chromium. It is slower and noisier than a person's Mac and is not WKWebView; an earlier run the same day was about a quarter slower. The column after it is slarti, a real Mac: an Apple M2 Pro with 12 cores and 16 GB, macOS 27.2.1, 2026-12-12, at v0.12.32, with a load average of about 2, in Chromium (still not WKWebView), and the folder on APFS.

| Measure | Budget | arthur | Hosted M1 | slarti, M2 Pro |
| --- | --- | --- | --- | --- |
| **Typing** (`pnpm bench:browser`, Chromium) | | | | |
| Key press to next frame, small document | 33 ms | 15 ms (10) | 26 ms (13) | 31 ms (17) |
| Key press to next frame, 256 KiB with changes marked | 33 ms | **70 ms (55), missed ×2.1** | **41 ms (32), missed ×1.2** | 32 ms (27) |
| Changes worked out after typing pauses, 256 KiB, the long task | 100 ms | **370 ms (328), missed ×4** | **237 ms (226), missed ×2.4** | **179 ms (166), missed ×1.8** |
| **Opening** (`pnpm bench:browser`, Chromium) | | | | |
| Open 256 KiB in the rich editor, click to first frame with its text | 1,000 ms | **2,381 ms (2,290), missed ×2.4** | **1,502 ms (1,152), missed ×1.5** | 825 ms (808) |
| **Past the limit for Edit, in Source** (`pnpm bench:browser`, Chromium) | | | | |
| Open 1 MiB in Source, click to first frame with its text | 1,000 ms | 648 ms (536) | 620 ms (427) | 258 ms (257) |
| Key press to next frame, 1 MiB in Source with changes marked | 33 ms | 20 ms (12) | 24 ms (9) | 15 ms (8) |
| Changes worked out after typing pauses, 1 MiB in Source, the long task | 100 ms | 0 ms (none over 50 ms) | 0 ms (none over 50 ms) | 0 ms (none over 50 ms) |
| Open 8 MiB in Source, click to first frame with its text | 1,000 ms | 848 ms (735) | 669 ms (563) | 488 ms (486) |
| Key press to next frame, 8 MiB in Source with changes marked | 33 ms | 31 ms (18) | 24 ms (16) | 29 ms (9) |
| Changes worked out after typing pauses, 8 MiB in Source, the long task | 100 ms | 85 ms (74) | 52 ms (0) | 0 ms (0) |
| **Read on request** (`pnpm bench:browser`, Chromium) | | | | |
| Read 300 KiB, click to first frame with its text | 5,000 ms | 2,677 ms (2,313) | 1,584 ms (1,440) | 932 ms (923) |
| Read 512 KiB (the limit for Read), click to first frame with its text | 5,000 ms | 4,128 ms (3,849) | 2,410 ms (2,140) | 1,526 ms (1,491) |
| Read 1 MiB, once, with the limit raised | 5,000 ms | **9,579 ms (9,126), missed ×1.9** | | |
| Read 2 MiB, once, with the limit raised | 5,000 ms | **21,047 ms (19,092), missed ×4.2** | | |
| **Document work** (`pnpm bench`, Node) | | | | |
| Changes after typing pauses, one-line edit | 100 ms | **587 ms (532), missed ×6** | **280 ms (263), missed ×2.8** | **222 ms (219), missed ×2.2** |
| Changes against a new baseline, one-line edit | 250 ms | **1,144 ms (1,005), missed ×5** | **652 ms (546), missed ×2.6** | **453 ms (441), missed ×1.8** |
| Changes against a new baseline, heavily rewritten | 250 ms | **1,054 ms (980), missed ×4** | **595 ms (553), missed ×2.4** | **450 ms (438), missed ×1.8** |
| Unsaved-changes text for a request | 100 ms | **582 ms (531), missed ×6** | **316 ms (263), missed ×3.2** | **224 ms (221), missed ×2.2** |
| Outline | 100 ms | **548 ms (460), missed ×5** | **327 ms (269), missed ×3.3** | **219 ms (217), missed ×2.2** |
| Outline of an HTML page, 500 headings (202 KiB) | 100 ms | 20 ms (11) | 9.4 ms (7.3) | 7.5 ms (5.4) |
| Outline, 1 MiB, parsed (what Source would cost without reading lines) | 100 ms | **2,869 ms (2,836), missed ×29** | **1,558 ms (1,350), missed ×16** | **943 ms (940), missed ×9.4** |
| Outline, 1 MiB, by lines (Source past 256 KiB) | 100 ms | 3.3 ms (3.1) | 2.4 ms (1.9) | 1.3 ms (1.2) |
| Changes after typing pauses by lines, 1 MiB | 100 ms | 10 ms (8.0) | 6.0 ms (5.7) | 3.6 ms (3.5) |
| Changes after typing pauses by lines, 8 MiB | 100 ms | 93 ms (71) | 82 ms (58) | 36 ms (35) |
| Step through 200 changes, all 200 steps | 16 ms a step | 3.0 ms in all (2.3) | 1.9 ms in all (1.7) | 1.7 ms in all (1.5) |
| Fidelity gate | 100 ms | **559 ms (520), missed ×6** | **340 ms (279), missed ×3.4** | **220 ms (218), missed ×2.2** |
| Check Links, its own work | 1,000 ms | 602 ms (535) | 293 ms (262) | 219 ms (217) |
| **Folder** (`folder-bench`, release build, ext4; APFS on the Macs) | | | | |
| List a directory of 50 documents | 100 ms | 0.0 ms | 0.1 ms | 0.1 ms |
| List a directory of 5,000 documents | 100 ms | 7.0 ms (6.2) | 7.3 ms (6.7) | 5.1 ms (5.1) |
| File-name search, no match, the whole walk | 300 ms | 88 ms (76) | 87 ms (77) | 58 ms (58) |
| File-name search, 50 matches | 300 ms | 83 ms (76) | 79 ms (69) | 58 ms (58) |
| Content search, 200 matches (its limit) | 300 ms | 295 ms (279) | **331 ms (292), missed ×1.1** | **407 ms (406), missed ×1.4** |
| Content search, no match, until the 50,000-entry bound stops it | 300 ms | **731 ms (721), missed ×2.4** | **916 ms (831), missed ×3.1** | **1,102 ms (1,099), missed ×3.7** |
| Open a 256 KiB file with its hash | 50 ms | 0.2 ms | 0.9 ms | 0.8 ms (0.8) |
| **Diagrams** (`pnpm bench:browser`, Chromium) | | | | |
| Slowest of the largest diagrams within the limit | 100 ms | 55 ms (49) | 35 ms | 21 ms (17) |

On a real Mac (slarti), a key press in the 256 KiB document with changes marked reaches the next frame within the budget (32 ms), and so does opening it (825 ms); everything in Source past the limit for Edit is well within. What still misses is the work after a pause: the parse behind changes, the outline, the fidelity gate, and the unsaved-changes text takes about 220 ms in Node and is a 179 ms long task in Chromium at 256 KiB. Content search is slower there than on arthur's ext4 (407 ms for 200 matches, 1.1 s for no match). A key press in the small document took 31 ms there against arthur's 15 ms; most runs land near 32 ms, which looks like headless Chromium on macOS drawing at 30 frames a second, not work, and was not looked into further.

Missed numbers are in bold. Load moves them: with a load average of 8 to 11 the same benchmarks ran about a third slower (a key press in the 256 KiB document took 311 ms, opening it 4.1 s, and the slowest diagram 121 ms).

## What the misses come from

- Parsing Markdown with remark and GFM runs at about 0.4 MB/s here, so one parse of 256 KiB takes 500 to 600 ms. Change detection, the outline, the fidelity gate, the unsaved-changes text, and Check Links each need a parse. The last two parsed trees and a baseline's blocks are now kept, so work on the same text parses it once.
- While typing, Crepe wrote the whole document out as Markdown on every transaction, because only a real editor transaction may update the draft (invariant 2): about 130 ms of a key in a 256 KiB document. It now writes only the blocks a transaction made ([Writing Markdown block by block](#writing-markdown-block-by-block)), and a key takes 70 ms; [Where a key press goes](#where-a-key-press-goes) has the rest. Changes and the outline no longer run in the keystroke: they wait until typing has paused for 250 ms. Before, each key also paid for change detection, and for the outline when it was shown: up to about 1.5 s more here, by the Node numbers above. That number was not measured in Chromium.
- After the pause the work still runs on the main thread, once, for a third to half a second at 256 KiB. Moving the parse to a worker is the next step.
- Opening a 256 KiB document in the rich editor is mostly Crepe building and drawing the document.
- Content search reads every file. Each file is now folded once and passed over when the query is not in it, which halved the time; the rest is reading 50,000 files.

## Past 256 KiB

A Markdown document over 256 KiB (`EDIT_LIMIT` in `src/fidelity.ts`) opens in Source without being parsed, and Edit is off. The rows above for 1 MiB and 8 MiB were measured on 2026-12-08 in three runs of `pnpm bench:browser`, at load averages of 1.4 to 7.9, 2.3 to 3.5, and 2.0 to 3.2; each number is the median of the three runs' medians, and the fastest single run is in brackets. The Node rows are from one run at a load of 2 to 3.

- In Source past 256 KiB, change marks, the outline, and the unsaved-changes text read lines, not Markdown (`readAs` in `src/documents.ts`). Parsing a 1 MiB document for its outline took 2.9 s in Node; reading its lines took 3 ms. Changes by lines took 10 ms at 1 MiB and 93 ms at 8 MiB in Node, and in Chromium the work after a pause was too short to be a long task at 1 MiB and 85 ms at 8 MiB. In one run at a load average of about 10, the 8 MiB pause took 158 ms.
- Read parses: its marks sit on rendered blocks. So does its outline, which is worked out once, since nothing is typed in Read.
- Read takes as long as the fidelity gate's parse and Crepe building and drawing the page. Drawn on request, 512 KiB took 4.0 to 5.0 s by the median of a run and 5.3 s at a load of about 10; 1 MiB took 9.6 s and 2 MiB 21 s, in one run each with the limit raised for the measurement, at a load of 1.4 to 3.8. The limit for Read (`READ_LIMIT`) is therefore 512 KiB, the largest of the three that drew within about five seconds. Past it Read is off too, with its reason.
- The limit for Edit applies when Edit is chosen. A rich edit writes the whole document out again and pads tables, so a document just under 256 KiB can pass it with one keystroke; it stays in Edit. The typing benchmark uses a document 1 KiB under the limit for that reason.

## Where a key press goes

Profiled on arthur on 2026-12-08 (SID-87) with Chromium's CPU profiler and a trace, typing 15 keys into the 256 KiB document in Edit with changes marked, as `browser/typing.perf.ts` does, at a load average of 1 to 3. This is the Vite development build the benchmarks run, so React costs more here than in a release build. Each number is milliseconds of main-thread work per key; the profiler adds some of its own.

| Work | Before | After |
| --- | --- | --- |
| Crepe writing the whole document as Markdown (invariant 2): ProseMirror to a Markdown tree, about 63, of which 46 is Milkdown looking up each node's and mark's type in a list it rebuilds every time; the tree to text, about 69, of which 49 is escaping | 134 | 130 to 144 |
| React: App and its children render for the new text (about 6), and the commit (about 12), of which about 9 is React walking the editor's whole DOM to save the selection, as it does on every commit while the editor has focus | 19 | 18 |
| Style: Crepe's `:has()` toolbar rule and an `:nth-child(… of …)` rule restyled the document on each key | 29 | 1 |
| ProseMirror setting the selection, which forces that style work and a layout | 30 | 12 |
| ProseMirror comparing every block in full after a reload replaced all its nodes | 7 | 0.2 |
| Sidelit's decorations, rebuilt over the whole document | 2.6 | 1.0 |
| The unsafe-link filter, which walked the document twice | 1.6 to 2.5 | 0 |
| Crepe's other plugins: heading ids 2, list labels 1, the cursor 7 before (it forced layout) and 0.7 after; scrolling to the selection 3 | 13 | 7 |
| The browser: layout 9, paint 10, compositor commit 11, garbage collection 6 | 36 | 36 |

With changes not marked, and so no reload before typing, the key cost about 32 ms less before these fixes: the style work and the full comparison came from the marks scenario. After them, writing Markdown was about 70% of the work.

The same profile after Markdown was written block by block (below), at a load average of 6 to 7: main-thread JavaScript went from about 192 ms a key to about 50, and writing Markdown from about 130 ms to 1.0. What is left: ProseMirror setting the selection, which forces layout, about 14; React's commit about 8.5, most of it walking the editor's DOM to save the selection, and rendering about 8; Crepe's plugin views about 4.5 and scrolling to the selection about 3; and the browser's layout 10.5, paint 5, prepaint 5, and compositor commit 10.7.

`pnpm bench:browser`, run three times each before and after these fixes, taken in turns at a load average of 2.4 to 5.4: the key press in 256 KiB went from a median of 239 ms (the runs' medians 243, 235, 238) to 218 ms (210, 213, 232), over 60 keys each. The table above keeps the earlier number, as this load was at the edge of the one it was recorded at.

## Writing Markdown block by block

`src/markdown-blocks.ts` keeps each top-level block's Markdown by its node, so a transaction writes only the blocks it made, and joins them with a blank line, as remark does at the top level. The draft still comes only from a real editor transaction (invariant 2); only how that transaction's Markdown is worked out changed. remark writes a top-level block the same wherever it stands with two exceptions, both handled: a list, or a quote or footnote that can hold one, straight after a list takes the other bullet or delimiter, so such blocks are written together with the ones before them; and Milkdown leaves out one empty paragraph at the end. A document holding a block of a kind the tests do not drive is written in full. When more than 16 blocks are not yet known, as on the first key after opening, that transaction is written in full and the rest are written in 8 ms slices while the window is idle; in Node that took about 250 ms in 30 slices for the bench document.

In the bench document (942 blocks, 7 places where a list follows a list) only the first key after opening falls back to a full write; typing in a paragraph after that writes one block, about 1.2 ms a key in Node against about 200 ms for a full write. `tests/markdown-blocks.test.ts` and `tests/markdown-blocks-generated.test.ts` drive the real editor through 4,020 random transactions (typing, deletions, splits and joins, list toggles, lifts and sinks, quotes, block types, marks, task toggles, deleting a block between two others, adding and removing a last block, undo and redo, paste, and replacing the text from disk) over the Crepe round-trip corpus and 36 generated documents with lists of every bullet and delimiter side by side, task and nested lists, tables, raw HTML, footnotes, code after lists, both heading styles, rules, frontmatter, and CRLF, and compare with a full write, byte for byte, after each one. About 99% were written block by block. Removing either exception, or treating a quote after a list as independent, fails them. Before Save, Save a Copy, or the editor closing, the last draft written block by block is compared once with a full write; if they differ, the full write becomes the draft as an edit, the editor writes in full from then on, and the error log gets one line with no text.

`pnpm bench:browser`, three times each before and after, taken in turns at a load average of 2.2 to 2.8: the key press in 256 KiB with changes marked went from a median of 211 ms (the runs' medians 217, 205, 209) to 70 ms (77, 67, 69), over 60 keys each.

## The diagram limit

Pele draws in one synchronous call, so a timer cannot stop a slow drawing; it could only report afterwards. The limit is therefore on the source, checked before drawing (`src/mermaid-options.ts`): Pele's own bounds of 20,000 characters, 500 edges, and 1 MB of output, and a nesting depth of at most 8 groups (`subgraph … end`, or blocks in braces such as composite states and namespaces). The depth is read the way Pele reads statements: they end at a newline or a semicolon, and `%%` comments and quoted labels are left out. Where the count could be wrong it errs low, so a diagram is drawn rather than refused: a group counts only once it is closed (Pele refuses one left open), and a close that matches no open group is passed over. A source that fools it is still held by the character and edge bounds, at a few hundred milliseconds at worst. Every kind of diagram at 499 statements drew within about 60 ms in a quiet run; the slow case was edges between deeply nested subgraphs, which took 130 to 310 ms at depths of 40 to 60 and grew with depth. At depth 8 with 500 edges, the median draw took 108 ms in one run and 133 ms in another, at a load of 9 to 10; depth 16 took 152 ms. Past the limit, the code block or MDX preview keeps the source and says "This diagram is too large to draw."

## Tests

`tests/performance.test.ts` runs in `pnpm test` and holds the budgets loosely, since timing on a shared machine is noisy. It fails when four times the input takes more than eight times as long (the fastest of three runs of each, taken in turns, and tried up to three times), which catches work that grows with the square of the input, and on a miss of five times a budget that is met today. It never fails on a small miss, or on a budget that is already missed. `browser/*.perf.ts` checks the same way for the small-document key press and the diagrams.

## Scorro reading trial

For the December 27 Linux results, see [opening and exact Find in bb](../bench/wasm-parser/README.md#windows-line-endings-and-indexed-jumps), [editing a query](../bench/corpus/find-typing.md) and [streaming code](../bench/corpus/update/stream-code.md). The bb runs time the built reader with an in-memory host. The latter two time the model alone. The [engineering record](scorro-progress.md) also covers unsuccessful trials and the [next comparisons](scorro-progress.md#priorities).

The [standalone AppKit comparison](../bench/engines/mac-text-view.md) kept all 11,691 projected blocks selectable. In two 100-visit TextKit 2 processes on the M2 Pro, peak physical footprints were 110.5 and 110.0 MiB. Median provisional drawing took 7.48 ms, complete readiness 388 ms and subsequent Foundation search through drawing the selection 17.92 ms. This measures a hidden Mac text view with generated reports. Keep the production WKWebView goals open. The app shell, recovery, foreground presentation and iOS remain unmeasured on this path.

The [December 24 rendering experiments](../bench/engines/mac-surface.md) kept the smaller surface and one-use snapshot under 500 MiB across two 40-visit indexed sessions. WebKit native Find missed unmounted text. Both changes remain diagnostic. In a separate standalone process, JavaScriptCore and Core Text opened the raw 2.75 MB Markdown report 100 times in each of two runs. Peak physical footprints were 43 and 44 MiB. Median preview took 6 ms, full parse and opening redraw 305 ms, and Scorro indexed search through drawing the result 29 ms. Two more 100-visit runs across 50 distinct generated files peaked at 48 and 47 MiB. These are offscreen timings without the app or recovery.

In the [opening checkpoint study](../bench/engines/mac-checkpoints.md), the pushed build `dfb39f5` displayed prose in a median 32 ms and verified native Find in 159 ms across 100 large visits on the physical M2 Pro. Each target passed on 99 visits. The slowest search took 143 ms through centering and another 227 ms through verification. Two 40-visit sessions peaked at 920 and 1,197 MiB. Reusing a native snapshot reduced the app component by roughly 40 MiB but gave no consistent combined saving, so we dropped it. Run the manual Benchmarks workflow with `mac_switching` to [track all three targets together](../bench/engines/README.md#packaged-mac-comparison).

In the [December 23 follow-up](../bench/engines/mac-pressure.md) on a physical M2 Pro, the candidate showed the first paragraph in under 50 ms on 77 of 80 rapid large opens and verified native Find in under 200 ms on all 80. Median full readiness was 358 ms. Before Home preloading, ten large-first processes took 54–82 ms to show prose. The [final candidate](../bench/engines/mac-pressure.md#final-candidate-against-the-pushed-control) took 34, 37, 37 and 62 ms on first opens. It met both latency targets on 100 mixed visits, with a 717 MiB peak against 696 MiB on the pushed control and about 35 MiB more at Home. Memory remains open. Every first visit in the 40-visit comparisons exceeded 640 MiB including the app, WebContent, GPU and Networking. The two candidate sessions peaked at 887 and 1,079 MiB. These are background desktop-test observations.

The [three-engine browser lab](../bench/engines/README.md) runs the same production native and indexed workloads across Chromium, WebKit and Firefox. Use `pnpm bench:scorro:engines` for a smoke run. The [packaged Mac comparison](../bench/engines/README.md#apple-silicon-results-on-22-december-2026) measures opening and both Find paths inside Sidelit on a hosted Apple Silicon Mac. Its timings are separate from the browser lab.

In the [paired Mac Find panel trial](../bench/engines/README.md#mac-find-panel-comparison), the 2.75 MB toolbar click through verified indexed result fell from 235.5 to 118.5 ms on first opens. Most of the saving came before the input received focus. Native `window.find` through verification rose from 128.5 to 134 ms. Each figure is the midpoint of two observations. Larger samples on physical hardware are needed to assess outliers, slower large reopens and scroll gaps.

The [physical M2 Pro comparison and layout trials](../bench/engines/README.md#physical-mac-on-22-december-2026) exercised deferred layout on macOS 27.2.1. On the 2.75 MB first visits the toolbar through indexed result fell from 91.5 to 27 ms, while immediate native Find took 619.5 ms on the candidate. Waiting five seconds alone did not help. Incremental layout during that interval reduced settled Find to 104–118 ms in four observations but raised the observed pre-search footprint by about 80 MiB. This remains a diagnostic experiment.

The [physical Mac memory breakdown](../bench/engines/mac-footprint.md) traced the extra layout cost to WebContent. Preparing 80% of groups still added 48 MiB before Find. Separate recovery work reduced the native app's footprint during switching. Across 100 opens and closes of the same 2.75 MB report without Find, the maximum sampled total after close fell from 567 to 437 MiB and the total ten seconds after the final close fell from 370.5 to 271 MiB. Median reopen readiness was 329 / 328 ms and the worst opening frame gap was 83 / 90 ms. These are single process runs per build with recovery on. See the report for checkpoint costs and measurement limits.

In the [WKWebView wrapping study](../bench/engines/mac-wrapping.md), the largest first-open native Find fell from 616 to 219 ms on the physical Mac. Using ordinary line breaking in distant, unread groups accounted for most of the saving. All 8,966 paragraphs matched the control's fragment widths after visiting every group. Enabling the bounded desktop preview without idle callbacks also brought first prose from 119 to 96.5 ms. Across two paired runs the large toolbar through indexed result rose from 28 to 34.5 ms, and the worst scroll gap from 47 to 49 ms. In separate rapid sessions the median first large peak rose from 666.5 to 700.8 MiB. These are background results with four observations per search cell. The sub-200 ms native goal remains open.

The [navigation follow-up](../bench/engines/mac-navigation.md) found that even the opening sentence took 170–182 ms within the native call on the large report. None of the tested CSS changes consistently brought the final result under 200 ms. Avoiding repeated changes to destination rows reduced mean synchronous dispatch from 5.78 to 5.31 ms for 64 edits per build within the same passage. Median time to the first frame remained 16 ms. The memory diagnostic found that matching the time before returning from Find narrowed the first large peak difference, while a 51 MiB difference on reopen remained. The app adds no wait.

The [recovery and memory study](../bench/engines/mac-lifetime.md) on the same M2 Pro tested a prototype that showed a 53 to 42 ms reduction in median recovery checkpoint time for the unchanged large report. Sending identical draft and disk text once in the same command preserved both strings in the private file. In four six-visit sessions per build, median peak physical footprint on the first large visit fell from 684.8 to 625.2 MiB and rose from 599.1 to 606.5 MiB on reopen. Over 40 consecutive large visits both builds could exceed 1.2 GiB. The native app and WebContent need separate monitoring. In 96 unsampled visits, first-large native Find was 217.5 / 217 ms, indexed total was 18.5 / 24.5 ms and first prose was 101 / 106 ms. We reverted the prototype after the median peak across six 20-visit sessions per build rose from 670.8 to 789.8 MiB. In a separate breakdown of four of those sessions, weak references still resolved to the first, middle and last groups of 25 of 80 closed reports after 15 seconds. All unrelated control objects had cleared. The owner of those groups and the sub-200 ms native goal remain open questions.

The [closed page experiment](../bench/engines/mac-owners.md) changed how we interpret that result. Over 120 visits to the large report, 23 closed reports still had all three sampled page children accessible at the final check. In 20 of those 23 visits, a plain object and unattached element held from opening until the return check also survived. Only two retained the equivalent pair created at the end. Reading without search reproduced the effect. Different collection schedules could explain part of the apparent retention. Clearing the paragraphs in detached groups added 4 ms per close at the median without establishing a consistent memory saving. No extra cleanup runs in the app.

See [paired table and equation results](scorro-corpus.md#paired-rendering-results) and [repeated opens and memory](scorro-corpus.md#repeated-opens-and-memory) for the latest engine trials. The older results below describe earlier builds.

Run `pnpm bench:scorro:corpus` for the [eight-document reading corpus](scorro-corpus.md). It checks complete parser output and offsets, opening and scrolling delays, memory and search in a production playground. Run `pnpm bench:scorro:anchors` for [revision matching](scorro-anchors.md) on 512 passages. Both commands use shareable fixtures.

For the cross-reader comparison, see the [timing boundaries and reproduction instructions](../bench/competitive/README.md) and [recorded results](../bench/competitive/results/README.md). The comparisons below concern changes within Sidelit and Scorro.

19 December 2026, local 1.0.4 working tree based on `c3a60de`, shared AMD EPYC-Milan Linux machine, 8 logical CPUs. These results describe experiments during development. Compare the two parsers by input and workload. The existing Read gate sends this material straight to Source.

- `pnpm bench:scorro` exercises the existing gate and four uncached remark/GFM parses of a [generated technical report](../bench/scorro-report.ts). The 898,279-unit input exceeded the Read limit. The gate took 0.12 ms. Parsing separately yielded 3,845 blocks in 2,010 ms on the first run, with a warm median of 1,897 ms (1,814–2,030). Set `SCORRO_REPORT` to a local file for a private parser run. Never check a report into the repository.
- `pnpm bench:scorro:reader` builds and serves the optimized playground. `pnpm bench:browser scorro` runs the same test against the dev server. Both use Chromium with the sample already open. The clock starts at the file change event and records the first frame observing text blocks, then the complete DOM with Find enabled. Scorro excludes frontmatter and draws 3,843 blocks. The largest frame interval includes scheduling and contention. It differs from the longest JavaScript task. Find starts at the input event with the field already open. Back starts at the click. Both stop when the requested text is in the viewport.
- The browser benchmark uses only the generated report. It reports the largest single renderer's peak resident memory on Linux when available. That includes the demo, development client and prior iterations. It excludes memory held by other processes. A native memory profile and a device-specific budget remain open.

### Original dev measurements

On the generated report, the first selection of a file and three further opens in the same tab gave the following results. The sample was already open, so these are warm application timings. This earlier test used broad role and text queries across the article. The current benchmark scopes queries to avoid making Playwright traverse or measure offscreen text. Compare builds using the same harness.

| Chromium, milliseconds | First file | Median of three reopens | Reopen range |
| --- | ---: | ---: | ---: |
| First frame with text blocks | 198 | 165 | 144–180 |
| Complete article | 2,066 | 1,940 | 1,718–2,123 |
| Longest frame interval | 53 | 40 | 38–44 |
| Find final reference | 31 | 16 | 15–18 |
| Back to the start | 17 | 10 | 10–10 |

**Memory is still a concern.** The largest renderer's RSS high-water mark rose from 169 MiB with the demo to 417 MiB after the first report and 973 MiB after the fourth in the dev benchmark. In a separate optimized build, opening the same fixture four times without Find or Back peaked at 553 MiB. Switching to a one-heading file left 528 MiB resident. A diagnostic garbage collection via Chromium DevTools brought that down to 248 MiB, with 6 MiB in the page JS heap and 466 DOM nodes. Repeating the open, switch and collection ended at 242 MiB. These workloads differ. The latter check shows that many objects can be reclaimed, but the user still experiences the high peak. Never depend on forced collection in the app.

### Larger local files

In the optimized browser playground, the four [full local reports](reading-trial.md#local-baseline-from-19-december-2026) opened through their final blocks in fresh Chromium contexts. An early Report C run showed the first preview blocks at 164 ms and all 7,047 blocks at 4,849 ms. It also recorded a 152 ms main-thread task. The visible preview alone hid that stall.

Limiting each frame to 160 new blocks as well as a 7 ms construction budget reduced the longest observed task on Report C to 101–122 ms in three follow-up runs. First blocks appeared in 103–142 ms. The full DOM took 4,850–6,726 ms. This still misses five seconds on some runs. These are observations under varying load on Linux. They do not measure app startup, a stable first paint, the Mac webview or phone memory pressure.

Keep the existing gates and the explicit trial command. Next measure long individual blocks, the main-thread cost of attaching and styling DOM, late diagram layout and a first open on real devices. Search and Contents still wait for the full DOM. The worker still builds a complete tree, and the desktop keeps the original editor alive.

### Optimized reader comparison

The article shares two listeners across links. Repeated equations reuse sanitized templates within one renderer, with a budget of 262,144 markup characters. Contents moves the current marker without rebuilding the list, and Find reuses its expression across blocks. An early experiment with a separate document-wide tokenization pass increased work with little effect on peak memory. Both builds in this comparison used the whole-file parser.

On browsers with native scroll anchoring and intrinsic size support, the reader defers offscreen layout from 512 blocks upward. It keeps all the text mounted. The browser remembers measured heights, and jumps lay out up to 24 preceding blocks before measuring the destination. This costs some time at a distant Find. Without anchoring, moving upward through unread paragraphs shifted visible lines by up to 147 px in Chromium and 144 px in WebKitGTK. The reader keeps full layout on browsers without that support. The Linux WebKitGTK build used here takes this fallback.

**Report C, 7,047 blocks.** On the same Linux host, two optimized Chromium sessions per build each opened the report twice, scrolled to the end and switched to a tiny file. We reversed build order in the second pair. These measurements isolate the layout and renderer changes before the final upward scroll adjustment. The figures below are medians and ranges across the four opens per build, or the two sessions for memory.

| Measurement | Previous reader | With deferred layout |
| --- | ---: | ---: |
| First blocks, ms | 169 (123–200) | 143 (96–177) |
| Complete DOM, ms | 4,300 (4,075–4,664) | 3,347 (3,121–3,906) |
| Longest frame interval, ms | 91 (77–136) | 76 (65–83) |
| JS listeners after first open | 20,396 | 213 |
| First open peak renderer RSS, MiB | 515 (514–515) | 400 (398–401) |
| Two opens peak renderer RSS, MiB | 702 (701–703) | 542 (539–545) |
| Resident after switching to a tiny file, MiB | 706 (705–707) | 504 (500–507) |

After a diagnostic collection the two builds retained similar amounts of memory, 291–294 and 287–290 MiB respectively. This is a reduction in peak demand. The parser still needs a complete tree and four synthetic opens can still leave hundreds of MiB resident. Native Mac and phone memory profiles remain open.

**Public report, 3,843 blocks.** One paired run of the optimized benchmark against the same two builds gave the following results. Time in milliseconds is shown as first open and median of three reopens.

| Measurement | Previous reader | With deferred layout |
| --- | ---: | ---: |
| First blocks | 91 / 109 | 97 / 137 |
| Complete DOM | 1,786 / 1,745 | 1,543 / 1,352 |
| Longest frame interval | 40 / 52 | 32 / 37 |
| Find final reference | 21 / 17 | 42 / 21 |
| Back to the start | 11 / 10 | 12 / 13 |
| Peak renderer RSS after first / fourth open, MiB | 334 / 499 | 309 / 463 |

The improvement depends on the report. The public fixture has fewer links. Its opening preview and distant jumps were slower in this pair, while the complete document was ready sooner. Compare peak RSS within a workload. The older 973 MiB dev result used a different build and test harness.

**Final scroll check.** With native anchoring enabled on the same Chromium host, the two Report C opens completed in 3,341 and 3,441 ms. The preview appeared in 113 and 117 ms. Peak renderer RSS reached 399 and 538 MiB. The longest frame was 111 ms on the second open, so visible stalls remain possible. The one-minute host load average at the start was 5.19. The public benchmark peaked at 308 and 452 MiB after one and four opens. Full DOM took 1,490 ms on the first open and a median 1,364 ms on reopens (1,284–1,456). Find took 34 ms on first use and a median 23 ms on reopens (23–44).

### Parser peak memory

Run `pnpm bench:scorro:parser` on Linux with Playwright Chromium. It builds the optimized playground, launches its real worker on a blank page with preview off and discards each deserialized batch. It checks the block count and final offset. CDP identifies the renderer process. The benchmark subtracts resident memory just before launch from that renderer's lifetime high-water mark in `/proc`. The result includes worker startup, message copies and potentially an earlier peak. It excludes other processes. No garbage collection is requested.

On 19 December 2026 we compared the preceding optimized reader with the section parser in three fresh Chromium processes per build per report. The middle pair ran in reverse order. The one-minute load average at the start was 0.63. The local comparison used the same worker workload with private inputs kept outside the repository. Numbers are medians and ranges. Time runs from worker construction to receipt of the final message.

| Report | Peak above baseline, MiB before | MiB after | Time before, ms | Time after, ms |
| --- | ---: | ---: | ---: | ---: |
| Public fixture, 3,843 blocks | 141 (141–143) | 78 (78–78) | 971 (955–1,110) | 640 (621–689) |
| Report C, 7,047 blocks | 239 (238–240) | 180 (180–181) | 2,332 (2,041–2,457) | 1,760 (1,657–1,862) |
| Report D, 9,305 blocks | 276 (275–280) | 234 (231–238) | 2,292 (2,263–2,574) | 2,354 (2,214–2,374) |

The worker releases intermediate tokens between verified sections. On sections without an @ sign it also skips GFM's literal email tokenizer. The complete tree still has to fit in memory. A 16,384-unit target controls where the parser starts looking for a heading. It places no hard cap on section size. A long fence or a document without suitable headings can still require a whole-file parse. An unexpected or missing definition can force a restart with the original parser. Direct synchronous `parseDocument` keeps the original behavior.

With preview, rendering, Find and Back enabled, the public benchmark peaked at 246 MiB on the first open and 410 MiB by the fourth, compared with 308 and 452 MiB in the previous scroll check. The complete DOM took 1,289 ms initially and a median 1,387 ms on reopens (1,176–1,434). The longest observed frame was 141 ms. Median warm Find took 38 ms (29–40). Fewer parser allocations do not guarantee smoother drawing or faster navigation. Native Mac and phone memory pressure remain unmeasured.

### Investigating frame gaps

The 140.8 ms outlier above was a gap between animation callbacks on a reopen. That run saved only the maximum. Its precise cause is unknown. In 16 fresh opens of the same build, the largest gap was 73 ms. Separate Chromium timeline traces identified two repeatable costs.

- When parsing finished, the browser sometimes processed many worker messages before the next frame. One 74 ms gap included 13 messages, with about 17 ms of garbage collection. Several shorter tasks can occupy a frame even when no single task exceeds 50 ms. The worker now pauses after four block batches until the loader has processed them.
- In the 11,691-block stress case, one 126 ms gap included 51 ms of intersection checks. The browser was tracking thousands of offscreen elements during each append. After the opening screen, the reader now groups nearby blocks for deferred layout and measures only the visible group when locating a passage.

We compared optimized builds without timeline tracing in Linux Chromium at 1280 × 860. Initial one-minute host load was 0.96. Each ordinary build ran three sessions of four opens, each stress build two sessions of two opens. We reversed build order in the middle pair. Each open included Find and Back. The interval measurements run from the file change event through the first callback observing the complete DOM. Columns show the median and range per open, followed by the total number of gaps of at least 50 ms across those opens.

| Report and build | Worst gap per open, ms | Complete DOM, ms | Gaps ≥50 ms |
| --- | ---: | ---: | ---: |
| 3,843 blocks, before | 42 (27–68) | 1,113 (970–1,438) | 4 |
| 3,843 blocks, after | 31 (20–57) | 1,036 (937–1,588) | 2 |
| 11,691 blocks, before | 113 (86–120) | 4,875 (4,570–5,301) | 118 |
| 11,691 blocks, after | 38 (36–43) | 2,699 (2,626–2,772) | 0 |

Run `pnpm bench:scorro:reader` or `SCORRO_STRESS=1 pnpm bench:scorro:reader` for four opens in one tab. The report now prints the worst gap's offset and surrounding stages, counts gaps over the threshold and separately reports long main-thread tasks. The latter excludes Playwright's file transfer task, which begins before the change event. The stages describe the two endpoints. Use a trace to attribute intervening work. Scheduling, garbage collection, unusually large individual blocks and the non-deferred layout path can still cause stalls.

In separate final checks with those commands, the largest gaps were 69 ms on the ordinary report and 60 ms on the stress report. Both occurred while the preview was visible. Neither check recorded an individual main-thread task of at least 50 ms during opening. Peak renderer RSS on the first and fourth opens was 245 and 337 MiB for the ordinary report, 375 and 621 MiB for the stress report.

### Scorro and markdown-it

19 December 2026, Linux Chromium 159, 1280 × 860, optimized builds on the same eight logical CPUs. All inputs come from the [Meridian generator](../bench/scorro-report.ts). Its repeated sections, equations and predictable headings suit Scorro's section parser and math cache. Measurements of other kinds of Markdown, native Mac WebKit and physical phones may differ.

On the 11,691-block report, three diagnostic runs of the original playground spent 72 animation frames drawing after the worker finished. The updated reader retains the 7 ms construction budget and a limit of 160 direct children per paint. Grouping allows up to 640 blocks per paint when offscreen layout can be deferred. The worker skips GFM probes for tables or literal links only where the required syntax is absent. It transfers pending blocks section by section so that freezing them can overlap parsing. A mismatch in reference definitions discards those blocks before the whole-file retry.

The first attempt at the renderer comparison caught a search miss. Chromium selected the correct text but its position moved below the viewport during deferred layout. The reader now prepares the final screen before the first jump. We restarted the comparison with the original visibility assertion and added a [browser test](../browser/scorro-reader.spec.ts).

**Renderer comparison.** Run [the paired benchmark](../bench/competitive/README.md#reproduce) to repeat the [72 opens](../bench/competitive/results/pair.json). Four fresh Chromium processes per renderer and report, each with a first open and two reopens. Order alternated each round. The table shows first-open medians in milliseconds. Both renderers start from the same string with modules loaded. The first paragraph may be provisional. Complete DOM includes one rendering opportunity after the last append. Offscreen layout may remain deferred.

| Generated input | Renderer | First paragraph | Complete DOM | Largest opening gap | Browser Find |
| --- | --- | ---: | ---: | ---: | ---: |
| 172 kB | Scorro | 138 | 257 | 63 | 67 |
| 172 kB | markdown-it | 127 | 134 | 127 | 33 |
| 901 kB | Scorro | 149 | 606 | 81 | 377 |
| 901 kB | markdown-it | 438 | 452 | 438 | 83 |
| 2.75 MB | Scorro | 176 | 1,464 | 81 | 1,102 |
| 2.75 MB | markdown-it | 1,239 | 1,257 | 1,239 | 225 |

On the large input Scorro showed prose about a second earlier. Markdown-it finished about 0.2 seconds earlier. The full DOM ranges overlapped (1,400–1,587 and 1,222–1,588 ms). Markdown-it also showed the small report sooner. The sample is too small to rank renderers in general.

Browser Find runs `window.find` and brings the final reference into view. It can force layout throughout Scorro's article. The largest renderer's median high-water mark measured after this operation was 444 MiB for Scorro and 527 MiB for markdown-it on the large first opens. Across the eight reopens per renderer the medians were 800 and 768 MiB, with Scorro reaching 935 MiB. This repeated-search memory cost deserves further investigation.

**Before and after in the Scorro playground.** In a [separate 24-open experiment](../bench/competitive/results/playground-pair.jsonl), the saved optimized playground from `5d44082` and the updated build traded first position over four rounds. Each turn opened the 2.75 MB report three times in a fresh Chromium process, starting with the sample loaded. Each row gives medians for four first opens or eight reopens. All 12 matched opens reached the complete article sooner in the updated build.

| Build | First paragraph, ms | Complete DOM, ms | Worst gap, ms | Built-in Find, ms | Peak MiB at ready |
| --- | ---: | ---: | ---: | ---: | ---: |
| Previous, first | 130 | 2,879 | 47 | 31 | 361 |
| Updated, first | 172 | 1,577 | 44 | 19 | 318 |
| Previous, reopen | 136 | 2,791 | 40 | 24 | 480 |
| Updated, reopen | 131 | 1,407 | 39 | 20 | 457 |

These timings include file decoding and stop at the first observed ready state. First-open completion fell 45% (2,568–2,941 ms before, 1,429–1,632 ms after). The preview took longer on the median first open (109–168 ms before, 124–179 ms after). The small sample and overlapping ranges make that difference uncertain. Built-in Find uses the immutable text model and lays out the destination. Its timer starts with the search field already open. Memory is the largest renderer's lifetime high-water mark sampled before this search.

In a separate four-open stress run with Find and Back, the worst opening frame gap was 99 ms on the second open, including an 86 ms main-thread task. The earlier 7 ms construction budget does not bound work like assembling the model, garbage collection or browser layout. The optimized parser-only benchmark on the medium report took 629 ms with a peak of 56 MiB above baseline in one run.

### Scorro prose parser

19 December 2026. We reran the [same alternating comparison](../bench/competitive/README.md#reproduce) after adding a narrow parser for runs of prose, trying a shorter preview first and raising the grouped paint cap to 1,280 blocks. The time budget remains 7 ms and the limit for direct children remains 160. The [72 individual opens](../bench/competitive/results/prose/pair.json) include first opens in four fresh Chromium 159 processes per size and renderer, with two reopens each. The modules were already loaded and both implementations received the same generated Markdown string. These are Linux renderer timings. File loading, macOS WebKit and phone performance are outside this experiment.

First-open medians in milliseconds, with ranges for completion. First prose is the first frame where the opening paragraph has visible geometry. Scorro can show a provisional paragraph before resolving references. Complete DOM means all blocks are present with a rendering opportunity after the final append. Scorro defers offscreen layout. Peak MiB is the largest renderer's lifetime high-water mark sampled after the browser search.

| Report | Renderer | First prose | Complete DOM | Worst opening gap | Browser Find | Peak MiB |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 172 kB | Scorro | 114 | 220 (160–384) | 52 | 81 | 165 |
| 172 kB | markdown-it | 142 | 149 (118–168) | 142 | 33 | 168 |
| 901 kB | Scorro | 112 | 392 (352–440) | 55 | 395 | 249 |
| 901 kB | markdown-it | 396 | 405 (392–484) | 396 | 67 | 272 |
| 2.75 MB | Scorro | 113 | 833 (769–933) | 50 | 1,146 | 418 |
| 2.75 MB | markdown-it | 1,352 | 1,358 (1,167–1,813) | 1,352 | 226 | 530 |

On the large report Scorro finished in less time in all four rounds. The full DOM took 39% less time at the median. Reopen medians were 654 and 1,203 ms. The medium first-open ranges overlap. Markdown-it finished the small report sooner and handled browser Find faster at every size. On large reopens peak memory was similar (773 and 772 MiB). The earlier advantage in first-open memory does not persist across repeated browser searches.

This generator contains many short, blank-line-separated paragraphs, simple emphasis and explicit references. These are precisely the constructs that the prose parser handles. Complex blocks and ambiguous syntax go to remark. The results cannot establish performance on arbitrary Markdown. Reproduce the medians and ranges with `pnpm exec node bench/competitive/summary.mjs --pair bench/competitive/results/prose`.

In a separate playground stress run, the first open completed in 691 ms, built-in Find reached the final reference in 26 ms and Back took 5 ms. The worst frame interval across four opens was 58 ms. The parser-only benchmark on the medium input took 231 ms and peaked 44 MiB above baseline. These are individual runs with different timing boundaries from the renderer table.

For a check outside the generated workload we alternated this playground build with `a97e0c0` on four local reports, twice per build in fresh browsers. The new build reached ready sooner in six of eight matched opens. Average completion time decreased by about 8–10% on three reports and increased by about 3% on one. The small sample and variable host load make the direction on individual reports uncertain. Only Scorro was measured on those documents.

### Small reports and browser Find

19 December 2026. These experiments used optimized builds in Linux Chromium 159 on a shared eight-core EPYC-Milan host at 1280 × 860. The [reproduction instructions](../bench/competitive/README.md#reproduce) distinguish the renderer harness from the file picker in the playground. Both use generated reports. Browser Find calls Chromium's native text search, centers the selection and verifies that the target is visible. Sidelit's Find uses the document model.

**Renderer comparison.** The [72 opens](../bench/competitive/results/idle/pair.json) use the same inputs, alternating order and timing boundaries as the preceding comparison. Values are medians in milliseconds, with four first opens per renderer per size. The opening and scroll gaps are the longest animation frame intervals during each operation. Search runs after 48 scripted scroll steps. Complete DOM includes one rendering opportunity after the last append. The browser can still defer layout of distant paragraphs.

| Report | Renderer | First prose | Complete DOM (range) | Opening gap | Scroll gap | Browser Find |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 172 kB | Scorro | 52 | 164 (141–188) | 32 | 21 | 33 |
| 172 kB | markdown-it | 126 | 132 (117–174) | 126 | 24 | 33 |
| 901 kB | Scorro | 72 | 393 (373–418) | 45 | 32 | 195 |
| 901 kB | markdown-it | 436 | 446 (411–491) | 436 | 26 | 93 |
| 2.75 MB | Scorro | 69 | 693 (664–886) | 47 | 27 | 958 |
| 2.75 MB | markdown-it | 1,282 | 1,295 (1,144–1,599) | 1,282 | 24 | 193 |

Scorro showed provisional prose sooner on all three sizes. Markdown-it finished the small document sooner, including on reopens (90 vs 98 ms). Scorro finished the medium and large documents sooner at the median. The large first-open ranges did not overlap. Browser Find still favors markdown-it on both larger reports. Timing varied with scheduling and the available idle time. The medium scroll gap increased relative to the previous run. These synthetic reports favor the prose parser, and the measurements exclude startup, physical phones and macOS WebKit.

**Private reports.** On four local inputs, two paired opens per report in fresh playground browsers alternated the new build with `06f65f5`. The new build finished sooner in seven of eight pairs. One report took about 3% longer on average. An unusually slow opening in the previous build affects the comparison. These checks do not include markdown-it.

**Shorter files.** We compared the optimized playground with the previous build (`06f65f5`) in [48 opens](../bench/competitive/results/idle/notes.jsonl). Four alternating rounds used fresh Chromium processes for each build and input. Each turn opened that file three times with the sample already loaded. Medians below include decoding. The clock stops on the first frame observing the ready state. This differs from the renderer experiment above.

| Chapters | First open before | First open after | Reopen before | Reopen after |
| --- | ---: | ---: | ---: | ---: |
| 32 | 202 ms | 113 ms | 164 ms | 105 ms |
| 80 | 160 ms | 121 ms | 139 ms | 136 ms |

The worker now starts section parsing at 16,384 UTF-16 units. Previously the 32-chapter note always took the whole-file path. The larger report gets a shorter initial preview, and both can combine adjacent sections in the same bounded worker message. On link-heavy inputs the GFM postprocessor skips a second scan when there are no possible matches in decoded text outside existing links.

**Search after reading.** In a [separate eight-open experiment](../bench/competitive/results/idle/search.jsonl), each build opened the large report in four fresh playground sessions in alternating order. We waited five seconds after checking the rendered content, then timed native search through the verified last reference. On this desktop configuration, Scorro used idle periods to lay out offscreen groups before the search. Chromium could then retain their measurements. The work costs CPU and memory even if the reader never searches. It is skipped on narrow screens, coarse primary pointers, devices reporting at most 4 GiB and browsers without idle callbacks.

| Median | Previous | Updated |
| --- | ---: | ---: |
| Ready | 713 ms | 719 ms |
| Browser Find after five seconds | 1,136 ms | 243 ms |
| Largest frame gap while waiting | 25 ms | 32 ms |
| Renderer peak at ready | 296 MiB | 300 MiB |
| Peak just before search | 298 MiB | 428 MiB |
| Peak after search | 466 MiB | 452 MiB |

Peak is the lifetime high-water mark of the largest single renderer. The largest individual frame gap while waiting was 62 ms. Browser search after five seconds differs from browser search immediately after scrolling. Neither number measures the built-in Find action. In the separate four-open stress check the first built-in search took 31 ms and the median on reopens was 28 ms.

### Compact prose messages

19 December 2026. Scorro sends offsets for headings, plain text, simple emphasis and validated references in prose runs. The loader uses the original input to construct the full tree. The worker still checks definition hints across the file. It sends full nodes for complex Markdown. Short introductions can now end at the first verified heading. On long reports the preview starts with 1,024 UTF-16 units and retries at 16,384 if needed. On browsers with deferred layout, offscreen batches yield to the browser between tasks without waiting for a display interval every time.

**Renderer comparison.** The [72 opens](../bench/competitive/results/compact/pair.json) follow the [same protocol](../bench/competitive/README.md#measurement-boundaries) on Linux Chromium 159, shared eight-core EPYC-Milan host, 1280 × 860. Each row gives medians over four first opens with modules loaded. Durations are milliseconds. Peak is the largest single renderer’s lifetime RSS high-water mark sampled after native search. Opening and scroll gaps are the longest frame intervals in each phase.

| Report | Renderer | First prose | Complete DOM (range) | Opening gap | Scroll gap | Browser Find | Peak MiB |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 172 kB | Scorro | 59 | 154 (122–179) | 38 | 31 | 33 | 155 |
| 172 kB | markdown-it | 160 | 170 (156–182) | 160 | 26 | 33 | 168 |
| 901 kB | Scorro | 79 | 300 (284–528) | 44 | 31 | 242 | 228 |
| 901 kB | markdown-it | 487 | 496 (421–550) | 487 | 28 | 67 | 274 |
| 2.75 MB | Scorro | 61 | 481 (469–716) | 53 | 29 | 934 | 387 |
| 2.75 MB | markdown-it | 1,329 | 1,338 (1,271–1,405) | 1,329 | 24 | 219 | 528 |

The opening paragraph can be provisional. Complete DOM includes the rendering opportunity after the last append. Scorro still defers offscreen layout. Native browser search immediately after scrolling forces that work and remains slower on both larger reports. We tried larger idle layout batches and saw less consistent scrolling. We kept the existing six-group limit. The regular prose and repeated formulas in these generated inputs favor Scorro. Results exclude startup, native WebKit and physical phones.

**File picker.** The [short files](../bench/competitive/results/compact/notes.jsonl) and [large report](../bench/competitive/results/compact/playground.jsonl) compare this build with `3c8db7f`. Each input had four alternating pairs of fresh Chromium sessions with two reopens per session. Times include decoding. These are medians in milliseconds from the file input change to the first frame with the opening paragraph or the ready state. The large-report sessions also scrolled and used Sidelit's Find after each open.

| Chapters | First prose before → after | Ready before → after | Ready on reopen before → after |
| --- | ---: | ---: | ---: |
| 32 | 94 → 82 | 121 → 99 | 106 → 106 |
| 80 | 62 → 69 | 135 → 108 | 108 → 101 |
| 1,280 | 94 → 98 | 666 → 479 | 631 → 449 |

On the large report, median peak renderer memory at ready fell from 294 to 271 MiB on first opens. The median across reopens rose from 445 to 466 MiB. This is a process lifetime peak and includes earlier reads. On reopens the first paragraph took 127 ms, up from 92 ms. Median built-in Find took 28 ms on first opens and 23 ms on reopens. The first-open scroll gap rose from 25 to 33 ms.

**Private reports.** Four local reports each had two pairs of first opens in fresh playground sessions, alternating order. Against `3c8db7f`, this build reached ready sooner in seven of eight pairs. The median percentage decrease across the pairs was 6.2%. Rendered block counts matched in each pair. These measurements compare Scorro builds only.

**Short report repeat.** The 172 kB completion ranges overlapped in the three-size comparison. In a separate [12 additional pairs](../bench/competitive/results/compact/small-pair.json) of fresh browser processes with alternating order, Scorro completed sooner in just two pairs. The median was 198 ms (144–242) against 156 ms (123–204) for markdown-it. First prose was 73 ms against 149 ms. Both searched in 33 ms. The small completion lead in the first run did not hold up. Keep the two runs separate.

**Worker and stress checks.** In one isolated worker run on the medium input, 3,744 of 3,843 blocks traveled as ranges. The last message arrived in 97 ms with a peak 21 MiB above baseline. The worker check discards the messages, so it excludes the new reconstruction step. Use the full reader timings for comparisons. In a separate four-open stress check with 11,691 blocks, the first open reached ready in 483 ms and the worst gap across the four opens was 49 ms. That run had no measured opening task over 50 ms. Some opens in the renderer comparison had longer frame gaps.

### Worker startup and first layout

19 December 2026. Scorro can start one empty worker as the reading surface or file chooser opens. The first valid load claims the worker, which is terminated after its single revision. Unused workers expire after 15 seconds. The reader also requests the three local Plex Serif weights used for prose, headings and emphasis. While a preview is visible, Scorro can build the replacement off the page over several short tasks. This avoids repeatedly laying out an incomplete opening after an expensive first equation.

**Renderer comparison.** We ran the [loaded](../bench/competitive/results/startup/small-pair.json) and [startup](../bench/competitive/results/startup/startup.json) trials independently on a shared eight-core EPYC-Milan Linux host in Chromium 159 at 1280 × 860. Each used 12 alternating pairs of fresh browser processes and the same generated 171,569-byte technical report. Numbers are medians in milliseconds with observed completion ranges.

| Clock starts | Renderer | First prose | Complete DOM (range) | Opening gap | Scroll gap | Browser Find |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Before renderer imports | Scorro | 109 | 201 (149–237) | 38 | 28 | 33 |
| Before renderer imports | markdown-it | 212 | 221 (166–290) | 150 | 24 | 34 |
| After renderer setup | Scorro | 32 | 126 (74–188) | 40 | 24 | 33 |
| After renderer setup | markdown-it | 150 | 165 (135–271) | 150 | 26 | 33 |

Scorro showed the first paragraph sooner in all 24 pairs. It finished the DOM sooner in 7 of 12 pairs including renderer setup and 12 of 12 after setup. The setup-inclusive completion ranges overlap considerably. Short reports with different syntax and physical devices need separate measurements.

The loaded clock lets worker startup and font loading begin before timing. In the setup-inclusive run, renderer imports and initialization took a median of 44 ms for Scorro and 53 ms for markdown-it. Scorro’s worker can still be starting after initialization. The frame-gap clock starts after renderer setup in both trials. The common benchmark page, styles, generated input and browser launch are outside both clocks. The markdown-it adapter loads its plugins in parallel and uses the standalone frontmatter helper, avoiding an incidental import of remark. See the [reproduction steps](../bench/competitive/README.md#reproduce).

Scorro’s first paragraph can be provisional. Complete DOM allows a rendering opportunity after the final append and still permits deferred layout. The content, scrolling and browser search checks are the same in both trials. These results describe this generated report and these configurations. They exclude desktop startup, native macOS WebKit and physical phones.

**File selection.** In separate playground experiments, four pairs of fresh sessions per size alternated this build with `fe376a8`. Each session opened its file three times. One experiment [clicked Open local file](../bench/competitive/results/startup/chooser.jsonl) and supplied the file as soon as the chooser appeared. The other [set the input directly](../bench/competitive/results/startup/notes.jsonl). Both clocks start on the file change event and include decoding. Times exclude time in the chooser. Read across each row for the paired comparison.

| Path | Chapters | First prose before → after | Ready before → after | Ready on reopen before → after |
| --- | ---: | ---: | ---: | ---: |
| Open button | 32 | 100 → 70 | 138 → 98 | 117 → 69 |
| Open button | 80 | 69 → 48 | 132 → 100 | 111 → 83 |
| Direct input | 32 | 75 → 85 | 106 → 112 | 102 → 95 |
| Direct input | 80 | 74 → 59 | 113 → 115 | 104 → 101 |

The largest gains came when the picker gave the worker time to start. Direct input first-open completion was slightly slower in both sizes. In a separate four-open stress check on 11,691 blocks the first open reached ready in 544 ms, the longest frame gap was 55 ms and no opening main-thread task reached 50 ms.

### Native browser Find after scrolling

22 December 2026. The [renderer harness](../bench/competitive/README.md#reproduce) searches for the last reference with `window.find` after 48 scroll steps and a return to the top. It checks the exact selection and waits two frames for the centered result. Sidelit’s own Find searches Scorro’s document model separately.

On larger reports Scorro 0.1.0 waited one second before starting background layout. The benchmark often reached Find before then, so Chromium laid out most of the document synchronously. A scroll of up to one viewport can now start the pass early. A jump to a distant passage alone keeps the one-second delay. During idle time the reader now measures a child of each eligible group. This leaves automatic visibility in place. Starting new groups at 22 blocks instead of 16 reduces the number of groups while retaining the 24-block cap. [Architecture and limits](architecture.md#progressive-layout) describe the device and time budgets.

First-open medians in milliseconds from [72 opens](../bench/competitive/results/browser-find/pair.json), four rounds in alternating order on Linux Chromium 159 at 1280 × 860. The [0.1.0 reference](../bench/competitive/results/scorro-0.1.0.json) came from a separate run on the same machine. Each process did one first open and two reopens. These synthetic reports have regular sections and repeated math. Results exclude module startup, physical phones and native macOS WebKit.

| Report | Scorro first prose | Scorro complete DOM | 0.1.0 Find | Updated Find (range) | markdown-it Find |
| --- | ---: | ---: | ---: | ---: | ---: |
| 171,569 bytes | 34 | 161 | 36 | 49 (33–56) | 34 |
| 900,799 bytes | 51 | 329 | 444 | 107 (83–165) | 82 |
| 2,747,713 bytes | 70 | 784 | 1,250 | 859 (815–1,061) | 262 |

Find improved on both larger reports but still trails markdown-it. The largest report still misses the 300 ms search budget. Small-report Find was slower on first opens and stayed at 34 ms on reopens. DOM completion rose from 269 to 329 ms on the medium report and 713 to 784 ms on the large one. Both renderers had slower large first opens than in the earlier run. Separate runs on a shared host cannot isolate the cause of those differences.

The median worst scrolling gap changed from 25 to 29 ms on the medium report and 31 to 27 ms on the large one. The large report’s median renderer high-water mark after Find fell from 398 to 388 MiB on first opens and rose from 655 to 723 MiB on reopens. The latter is a process lifetime peak across opens. On large reopens browser Find took 1,025 ms at the median, with a worst case of 1,200 ms.

**Reader Find.** In a separate `SCORRO_STRESS=1 pnpm bench:scorro:reader` run with the large report, Scorro’s built-in search reached the last reference in 35 ms on the first open and a median of 19 ms on three reopens. Back took 12 and 10 ms respectively. This [playground test](../browser/scorro.perf.ts) loads the diagram sample before measuring and times the reader’s own controls.

**Quick lookups.** The [file switching test](../bench/competitive/results/browser-find/switch.jsonl) opened four large reports, used reader Find and waited 800 ms between files. Peak renderer memory was 509 and 502 MiB on the previous build and 500 and 503 MiB on the updated one. All four sessions returned to 286 DOM nodes and 157–161 MiB resident after closing and collecting. See the [reopen harness](scorro-corpus.md#repeated-opens-and-memory) and select the `switch` workload to repeat it.

**After five seconds of reading.** In a [separate playground test](../bench/competitive/results/browser-find/idle.jsonl), four alternating pairs of fresh Chromium sessions opened the large report and waited five seconds before searching. Median native Find fell from 655 ms (594–666) to 224 ms (175–307). The median largest frame gap while waiting fell from 43 to 32 ms. The median renderer peak just before search rose from 344 to 407 MiB, with peaks of 424 and 412 MiB after search. The 0.1.0 layout pass also uses idle time. How far either build gets before search depends on scheduling. See [reproduction steps](../bench/competitive/README.md#reproduce).

### Progressive desktop layout and native Find

22 December 2026. We reran the [same renderer comparison](../bench/competitive/README.md#browser-find-after-scrolling) from `19cc8f9` and after changing how Scorro lays out long articles. The [samples and reproduction steps](../bench/competitive/results/native-layout/) cover one shared eight-CPU EPYC-Milan Linux host with Chromium 159.0.8154.6 at 1280 × 860. Jobs ran serially. Each build ran four fresh browsers per size and renderer in alternating renderer order, with two reopens each. The original and revised renderer runs happened at different times. The separate playground comparison also reversed the build order. These are synthetic reports on desktop Chromium. Renderer timings exclude module startup and file selection. These runs do not cover native macOS WebKit.

#### Where the time went

A [diagnostic trace](../bench/competitive/results/native-layout/before/trace.jsonl) of the original large report showed 42 idle callbacks during the 825 ms scroll sequence. Chromium still spent 256 ms updating style and 606 ms in layout inside the 1,047 ms synchronous Find call. Shaping accounted for 358 ms **within** layout. Those style and layout spans explain 82% of the synchronous time. At most 185 ms remained for text search, selection, automatic reveal and other work. Checking the selection and requesting centering took 0.4 ms. The two frames through visibility took another 23 ms, including 1 ms in paint.

Waiting an extra five seconds cut the traced visible search from 1,071 to 269 ms. Only 4 ms of style and layout remained in the synchronous call. Markdown-it took 253 ms immediately with no such spans. The [revised trace](../bench/competitive/results/native-layout/trace.jsonl) showed no style or layout spans inside either Find call. Immediate Find took 176 ms synchronously, 0.4 ms to check and center and another 48 ms through visibility, including 1.7 ms in paint. The total was 224 ms immediately and 164 ms after five seconds. During scrolling, idle callbacks consumed 75 ms versus 428 ms before, while paint increased from 13 to 42 ms. Trace samples explain mechanisms. The tables below use untraced runs.

#### Native search in the renderer

Medians in ms. Parentheses give the revised Scorro range. Each first-open cell covers four samples, each reopen cell eight.

| Report | Scorro before | Scorro now | markdown-it | Scorro reopen before | Scorro reopen now | markdown-it reopen |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 172 KB | 50 | 45 (33–46) | 56 | 46 | 38 (32–70) | 35 |
| 901 KB | 175 | 104 (85–115) | 118 | 189 | 82 (50–191) | 105 |
| 2.75 MB | 1,108 | 217 (192–253) | 277 | 1,155 | 200 (148–281) | 283 |

Scorro had the lower first-open median at every size in this run. In paired first opens it was faster in three of four rounds each on the two smaller reports and all four on the large one. The large report stayed below 300 ms on all 12 opens. Only one of its four first opens came in below 200 ms.

The lead on the two smaller reports is uncertain. The [earlier desktop prototype](../bench/competitive/results/native-layout/trial/pair.json) gave first opens of 33 vs 35, 101 vs 100 and 215 vs 308 ms. One large reopen took 526 ms. Across [12 extra short pairs](../bench/competitive/results/native-layout/trial/small-pair.json) on that prototype, Scorro’s median was 41 vs 46 ms but it won only five individual pairs. On the final run the smallest report favored markdown-it on reopens. Frame timing and shared CPU load matter at this scale.

The clock starts immediately before unmodified `window.find` after 48 scroll steps and a return to the top. It stops after verifying the exact selection, centering it, waiting two animation frames and checking that its rectangle is visible. All three reports still have real selectable blocks, tables, equations and links. No alternate search DOM is involved.

#### Opening, scrolling and memory

First-open medians in ms with Scorro before → after. The gap columns give the median of the largest frame gap per open. Peak is the Linux renderer high-water mark in MiB through search.

| Report | First prose | markdown-it prose | Complete DOM | markdown-it DOM | Opening gap | Scroll gap | Peak | markdown-it peak |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 172 KB | 40 → 44 | 268 | 161 → 397 | 281 | 55 → 120 | 30 → 35 | 157 → 156 | 166 |
| 901 KB | 44 → 71 | 716 | 451 → 1,058 | 727 | 64 → 61 | 50 → 35 | 220 → 224 | 273 |
| 2.75 MB | 81 → 70 | 1,826 | 779 → 2,724 | 1,831 | 58 → 97 | 41 → 38 | 386 → 385 | 528 |

On the largest report the worst first-open gap increased from 98 to 167 ms. The worst scrolling gap went from 57 to 60 ms. Across eight reopens the median opening gap rose from 60 to 91 ms and the median scrolling gap from 31 to 35 ms. The median process peak through those reopens fell from 724 to 619 MiB. Reopen peaks include previous opens. The renderer harness excludes tearing down the previous page from its opening time.

On [eligible desktop panes](architecture.md#progressive-layout), Scorro lays out lines in contained groups as the document grows. Appends yield to animation frames to spread out style, shaping and layout. The final append signals readiness immediately. Spare time can prepare text offsets by reading each bounded group's rendered text once. Scorro retains no copy of that text. Small panes, touch-first devices, reported memory of 4 GiB or less and unusually large blocks keep the earlier on-demand layout.

Shaping lines as they arrive increases time to the final append. A person who needs the end immediately can wait longer from opening the file, including when using Scorro’s own Find. The first paragraph is still available during drawing. Resizing a fully laid-out article can also cost more. Changing the type through reader controls switches the existing groups back to automatic visibility and starts measuring them again after adjustments stop.

**Other workloads.** In the [reader stress run](../bench/competitive/results/native-layout/stress.txt), indexed Find took 33 ms on the first open and a median 40 ms on three reopens. Back took 9 and 10 ms. The worst frame gap was 106 ms on first open and 75 ms across reopens. All [eight corpus cases](../bench/competitive/results/native-layout/corpus.json) passed their existing budgets. The largest individual native Find across 24 opens was 154 ms. The largest opening and scrolling gaps were 147 and 47 ms. The maximum renderer peak was 336 MiB.

**Searching without scrolling.** In [paired playground sessions](../bench/competitive/results/native-layout/paired.jsonl) the median of eight large native searches immediately after ready fell from 1,373 ms (1,185–1,669) to 245 ms (199–331). Seven of the eight new searches were below 300 ms. Renderer peaks over four consecutive native searches were 922 and 915 MiB before, 849 and 894 MiB after. Waiting five seconds from ready gave 359 and 264 ms before versus 216 and 234 ms after. The largest gaps during the wait were 41 and 69 ms before versus 48 and 35 ms after. The [single-build repeat](../bench/competitive/results/native-layout/reopen.jsonl) gave 229–281 ms immediately and 255 ms after waiting.

**Rapid switching.** The renderer held 416–418 MiB resident at ready for the first large document versus 280–281 MiB in the original switch sessions. The [first prototype](../bench/competitive/results/native-layout/trial/paired.jsonl) sometimes laid out the next file in full too, reaching 826 and 749 MiB across four quick indexed lookups. Keeping a three-second switch window across session replacements limited that to 661 and 552 MiB in the final paired run. The baseline used 503 and 501 MiB. An [additional run](../bench/competitive/results/native-layout/switch.jsonl) gave 660 MiB in both revised sessions. All paired sessions returned to 286 DOM nodes after replacing the article and collecting. Collection timing affects peaks. Switching still costs more memory even though the old DOM can be released.

#### Alternatives tested

The [diagnostic log](../bench/competitive/results/native-layout/experiments.jsonl) includes isolated probes with different amounts of work before scrolling. These single observations help rule out costly approaches. Compare production runs above for actual improvements.

- Removing automatic visibility through CSS alone got a large visible search down to 233 ms, with a 141 ms opening gap. Reading geometry for all skipped groups got 201 ms search but cost 1,189 ms synchronously before scrolling. Range geometry cost 1,428–1,781 ms. Reading the whole article's `innerText` while groups were skipped returned only 11,577 characters and left an 812 ms search.
- Keeping the first 2,700–3,400 blocks deferred while laying out the rest reduced completion to 1,564–1,724 ms but left searches at 318–435 ms. Timer scheduling, removing containment, reapplying automatic visibility, changing group limits and [frame caps](../bench/competitive/results/native-layout/trial/caps.jsonl) showed no consistent improvement across opening and scrolling. The desktop limit stays at 160 blocks per frame with separate time, source length and equation limits.
- Removing balanced headings and pretty wrapping still took 966 ms. Disabling wrapping took 817 ms and replacing the typeface with monospace took 670 ms. Production keeps the original typography.
- In [eight alternating large probes](../bench/competitive/results/native-layout/trial/offsets-large.jsonl), omitting just the idle text reads raised median synchronous Find from 191 to 251 ms and visible Find from 208 to 278 ms. In [four medium probes](../bench/competitive/results/native-layout/trial/offsets-medium.jsonl) synchronous Find rose from 74 to 86 ms but visible Find fell from 105 to 98 ms. Browser caching and frame timing vary.
- In [font-size probes](../bench/competitive/results/native-layout/trial/reflow.jsonl), full layout at 22 px took 1,008–1,334 ms. Switching to automatic visibility in the same task reduced that to 23–51 ms. An immediate native search after a second size change then took 1,336–1,747 ms. With five seconds of idle measurement it took 258 and 415 ms, with maximum frame gaps of 48 and 51 ms. One geometry read took 31 ms despite checking the deadline.

### Navigation before the final append

22 December 2026. The desktop layout above shifted work to opening. At `2a3a7fb`, reaching the end with Scorro’s controls meant waiting for all 11,691 blocks. Now the [reader](architecture.md#progressive-layout) accepts a query during indexing and can serve it from the final model while other passages are drawing. Contents, bookmarks and resume can take the same route. The full DOM, busy indicator and native Find benchmark keep their original completion boundary.

The [paired playground runs](../bench/competitive/results/early-navigation/actions.jsonl) alternate build order on the same Linux host and Chromium as above. Each cell gives both observations in order of collection for that build. Times start at the file change and include indexing and the jump. The harness sends the whole query or clicks Sources as soon as possible. It checks the exact text and viewport intersection. A separate native search starts from the opening after Back and full readiness.

| Large report | Passage visible ms | Full DOM ms | Largest frame gap ms | Subsequent native Find ms | Peak MiB |
| --- | ---: | ---: | ---: | ---: | ---: |
| Indexed Find before | 2,850 / 2,905 | 2,768 / 2,843 | 109 / 159 | 327 / 185 | 443 / 443 |
| Indexed Find now | 583 / 510 | 2,407 / 2,814 | 125 / 121 | 219 / 279 | 443 / 423 |
| Contents before | 2,854 / 3,916 | 2,838 / 3,856 | 201 / 438 | 217 / 222 | 467 / 452 |
| Contents now | 638 / 669 | 3,132 / 3,745 | 112 / 142 | 349 / 285 | 463 / 460 |

The four early destinations moved less than one CSS pixel through completion. These are small samples. In particular the second original Contents run took 1,346 ms just to reach drawing. The [preceding run](../bench/competitive/results/early-navigation/trial/deferred-outline.jsonl) also reached the passage in 628–788 ms with early jumps versus 2,425–3,334 ms without them. The [method and all samples](../bench/competitive/results/early-navigation/) include first prose, frame gaps and memory.

**Limits.** Only mounted text participates in native Find until drawing ends. Scorro’s Find uses the immutable model and draws the requested passage in its real place. Copy across unfinished groups can synchronously render a large selection. Questions, figure loading and table tools still wait for completion. Small panes, phone layouts, low-memory devices, very large blocks and tables above the early navigation limit wait for full drawing to jump. The user can still type a query while waiting.

**Tradeoffs tested.** [Switching to deferred layout after an early jump](../bench/competitive/results/early-navigation/trial/experiments.jsonl) completed the DOM in 1,159 and 1,116 ms in trial 5, but the next native Find took 1,466 and 1,639 ms. We kept eager layout on those desktop pages. Leaving offscreen Contents rows deferred also penalized browser search. In a [separate alternating comparison](../bench/competitive/results/early-navigation/outline.jsonl), laying out two groups of 32 buttons per frame changed the subsequent native search from 438 to 386 ms and 337 to 263 ms. The largest frame gaps fell from 134 to 120 and 173 to 119 ms. Full drawing took 340 and 507 ms longer. The outline remains searchable and keyboard accessible. Native Find with the outline open can still cost more than with it closed.

**Switching before ready.** In a separate [early-switch comparison](../bench/competitive/results/early-navigation/early-switch.jsonl) against the original `19cc8f9`, we requested indexed Find as soon as each new document appeared, closed Find and waited 800 ms after verifying the result. Across two sessions of four files per build in alternating order, median time to the final passage fell from 1,865 to 1,086 ms. This clock includes the Playwright file transfer and control interactions. All eight new results appeared during drawing. Peak renderer memory rose from 501 MiB in both original sessions to 550 and 563 MiB. All four sessions returned to 286 DOM nodes after replacement and forced collection. Early access helps with short visits but still costs more memory than the original layout.

#### Renderer comparison after early navigation changes

The [unchanged production renderer benchmark](../bench/competitive/results/early-navigation/pair.json) waits for the real final append. Individual cells are medians in ms. The two numbers in each cell give Scorro and markdown-it in that order. Each size includes four fresh opens per renderer and eight reopens.

| Report | Native first | Native reopen | First prose | Complete DOM | Worst opening gap per first open | Worst scroll gap per first open | First peak MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 172 KB | 35 / 37 | 34 / 34 | 41 / 312 | 319 / 329 | 73 / 312 | 25 / 24 | 154 / 170 |
| 901 KB | 93 / 92 | 74 / 95 | 52 / 715 | 989 / 720 | 84 / 715 | 37 / 31 | 223 / 272 |
| 2.75 MB | 226 / 242 | 215 / 250 | 77 / 1,768 | 2,565 / 1,778 | 109 / 1,768 | 53 / 33 | 384 / 529 |

All 12 large Scorro searches were 199–260 ms. At each size Scorro won two of the four first-open pairs. The median differences on small and medium are too small for a reliable lead. The [earlier trial](../bench/competitive/results/early-navigation/trial/pair.json) gave first-open medians of 37 / 44, 107 / 101 and 210 / 248 ms, with a 337 ms large reopen. In the final run the worst large Scorro opening gap was 135 ms and the worst scroll gap was 72 ms. Large reopens had a median 32 ms scroll gap and a median 658 MiB process peak, versus 43 ms and 769 MiB for markdown-it. These measurements include no outline or early jumps.

In the [playground reopen test](../bench/competitive/results/early-navigation/reopen.jsonl), the four immediate native searches without scrolling took 236, 248, 449 and 219 ms. A separate search five seconds after readiness took 207 ms with a 38 ms maximum frame gap during the wait. This still leaves occasional stalls over 300 ms. The standard rapid-switch workload peaked at 550 MiB and the native workload at 667 MiB. All three sessions returned to 286 DOM nodes after replacement and forced collection.

The [stress test](../bench/competitive/results/early-navigation/stress.txt) measured indexed Find **after ready** at 28 ms on first open and a median 23 ms on reopens. Back took 7 and 6 ms. The largest frame gap was 91 ms and the peak renderer high-water mark reached 564 MiB. All eight [corpus cases](../bench/competitive/results/early-navigation/corpus.json) passed. Across 24 opens the worst native search was 93 ms, the largest opening and scrolling gaps were 207 and 66 ms and peak memory reached 342 MiB.

### Peak memory and native search variability

22 December 2026. This pass compares the early navigation build (`84c1672`) with [the revised reader](../bench/competitive/results/find-memory/README.md) (`c793103`) using scoped highlight styles and earlier preparation of Chromium’s text offsets. The [raw runs and reproduction steps](../bench/competitive/results/find-memory/) use the same eight-CPU Linux host and Chromium 159.0.8154.6. The playground comparisons run both builds in alternating order. The renderer comparison alternates Scorro and markdown-it and ran at a different time from the previous renderer comparison. Times are milliseconds. Memory is the Linux high-water mark in MiB for the largest renderer process. Reopen peaks include prior opens.

#### Why some immediate searches were slow

The earlier traces showed forced layout on skipped text. In [five traced consecutive searches](../bench/competitive/results/find-memory/trials/trace-and-css.jsonl) at `84c1672` there were no recorded layout, style or major or minor GC spans inside the synchronous Find calls. In the slowest, only 28 of 153 article groups had been read at idle. The native call took 302 ms and presentation took another 51 ms. Another untraced open in the same trial took 317 ms synchronously and 125 ms through the two frames. Even fully laid out articles can hit slow frames.

The new [layout policy](architecture.md#progressive-layout) starts up to eight bounded reads within two milliseconds after layout during drawing. It uses a ResizeObserver and shares progress with the existing idle callback. The browser can prepare offsets for the rendered text. Scorro discards the strings. One read can overrun the budget. The observer disconnects at completion, cancellation or reflow. Native Find and the readiness signal are unchanged.

[Reading just before each append](../bench/competitive/results/find-memory/trials/before-append.jsonl) improved median immediate search from 256 to 235 ms in eight trials each, but moved median completion from 2,775 to 3,191 ms. With the new style rules held constant, a [second experiment](../bench/competitive/results/find-memory/trials/scheduling.jsonl) ran six opens per schedule. Reading after layout took a median cumulative 64 ms versus 149 ms before appends. The slowest visible searches were 233 ms after layout, 314 ms before appends and 346 ms with idle callbacks alone. This small experiment guided the implementation. The production results below include scheduling noise.

#### Where memory went

Chromium allocated highlight styles even on unmarked paragraphs. In [isolated style trials](../bench/competitive/results/find-memory/trials/paint.jsonl), making the article the only source of selection and custom highlight styles reduced the first report’s peak from about 430 to 400 MiB. A global host selection rule could then override the reader’s colors. The final implementation checks inherited selection colors against a real passage and restores the descendant rule if they differ. A host rule that applies only to other elements or arrives later can escape that check. Sidelit restricts Find, note and highlight styles to relevant blocks and their descendants. It preserves the original text nodes, math selection, fonts and line wrapping.

[Flushing layout after removal, hiding before removal and emptying each batch individually](../bench/competitive/results/find-memory/trials/teardown.jsonl) still produced peaks of 820–831 MiB over four searches. Restoring automatic visibility after measuring lines took 4,132 ms to finish drawing. Leaving the groups skipped while trying to read their text kept memory low until the first native search took 1,912 ms. Neither approach was retained. The reader never forces collection.

#### Production renderer after scrolling

Each cell gives Scorro / markdown-it medians from the [renderer comparison](../bench/competitive/results/find-memory/pair.json). Each size has four fresh opens and eight reopens per renderer. Gap columns give the median of the maximum gap on each first open.

| Report | Native first | Native reopen | First prose | Complete DOM | Opening gap | Scroll gap | First peak MiB | Reopen peak MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 172 KB | 33 / 38 | 36 / 35 | 43 / 228 | 325 / 232 | 86 / 228 | 35 / 32 | 153 / 169 | 180 / 192 |
| 901 KB | 76 / 80 | 85 / 105 | 52 / 656 | 1,037 / 664 | 95 / 655 | 34 / 35 | 217 / 265 | 319 / 366 |
| 2.75 MB | 225 / 267 | 194 / 268 | 64 / 1,699 | 2,660 / 1,726 | 131 / 1,699 | 29 / 39 | 366 / 505 | 538 / 730 |

Scorro won 4, 3 and 3 of the four first-open pairs respectively. The two smaller margins are narrow. Markdown-it led the small reopen median by 1 ms. All 12 large Scorro searches took 167–258 ms, with six under 200 ms. Against [the previous run](../bench/competitive/results/early-navigation/pair.json), the median large peak went from 384 to 366 MiB on first opens and 658 to 538 MiB on reopens. The largest opening gap across the twelve large opens rose from 135 to 177 ms and the worst scrolling gap fell from 72 to 61 ms. Background drawing still costs time even when the first paragraph is available.

#### Immediate search without a preceding scroll

The [playground comparison](../bench/competitive/results/find-memory/README.md) uses the same 2.75 MB report and a revised copy. Each build had six fresh Chromium sessions of four successive opens. We searched for the last reference as soon as the complete article was ready, centered the selection, waited two animation frames and verified the visible text. These samples include the full reader controls. The renderer comparison above has a different interaction sequence.

| Measure | 84c1672 | Revised |
| --- | ---: | ---: |
| Median first search, 6 observations | 278 | 235 |
| Median reopen search, 18 observations | 261 | 214 |
| Median across all 24 | 265 | 221 |
| Second slowest | 352 | 281 |
| Slowest | 396 | 376 |
| Over 300 ms | 5 of 24 | 1 of 24 |
| Median first ready RSS, MiB | 418 | 397 |
| Median peak through first search, MiB | 431 | 401 |
| Median four-open peak, MiB | 819 | 769 |
| Range of four-open peaks, MiB | 677–878 | 715–821 |

The [376 ms reopen](../bench/competitive/results/find-memory/extra-2.jsonl) had 224,996 nodes before search, approximately three reports’ worth. The count includes detached nodes awaiting collection. Neither the node count nor this small sample proves what caused that delay. Results from the same process are correlated. The observed reduction in slow calls is encouraging, but the sample cannot establish a latency ceiling.

The [ten new trace summaries](../bench/competitive/results/find-memory/trials/profile.jsonl) separate elapsed time from time on Chromium’s renderer main thread. Native Find took 125–213 ms synchronously, within 1.3 ms of the thread time in every case. Additional centering took at most 0.5 ms and presentation through two frames took 9–31 ms. Across the full interval, recorded layout and style updates took 2.5–9.5 ms per search, with no recorded major or minor collection. The dominant cost in these traces was inside the native call. Tracing did not reproduce the 376 ms case and cannot tell us how Chromium spent that particular interval.

After five seconds at rest, the [two paired searches](../bench/competitive/results/find-memory/paired.jsonl) were slower at 258 and 248 ms versus 230 and 215 ms. Maximum gaps during the wait fell from 63 and 43 to 50 and 37 ms. The [separate standard run](../bench/competitive/results/find-memory/reopen.jsonl) recorded immediate searches of 252, 201, 249 and 243 ms and a settled search of 200 ms. It is excluded from the table.

#### Switching and reading

In the same paired comparison, the largest renderer peaked at 665 and 560 MiB during four rapid indexed lookups on the previous build and 529 and 527 MiB on the revision. [Sampling the file transfer](../bench/competitive/results/find-memory/trials/transport.jsonl) showed a rise from 424 to 549 MiB while the first article’s nodes were still present. Supplying [paths to the same generated files](../bench/competitive/results/find-memory/disk.jsonl) gave peaks of 536 and 534 MiB before and 507 and 512 MiB after. We kept the standard buffer protocol for all main comparisons. Replacing the last report with a short note and requesting collection at the end left 286–287 nodes in the switching runs.

When [switching before ready](../bench/competitive/results/find-memory/early-switch.jsonl), all eight lookups on each build reached the last reference during drawing. Median time including file transfer and control interactions fell from 1,326 to 1,226 ms. Peak memory was mixed at 529 and 625 MiB previously versus 544 and 551 MiB now. Each session ended with 286 nodes after collection.

[Early navigation](../bench/competitive/results/find-memory/actions.jsonl) still showed each indexed result during drawing. The two open-to-match times rose from 697 and 456 ms to 732 and 912 ms. Contents jumps went from 762 and 756 to 604 and 857 ms. Peak memory fell from 442–459 to 409–431 MiB, but the worst frame gap rose from 143 to 248 ms. The revised destinations drifted by less than one pixel. After Back with Contents open, native search took 245 and 307 ms versus 251 and 309 ms previously. These are separate workloads from the 24 samples above.

We also tried reading the newly visible groups of outline buttons each frame. Across the [first comparison](../bench/competitive/results/find-memory/trials/outline-1.jsonl) and [repeat](../bench/competitive/results/find-memory/trials/outline-2.jsonl), with four opens per build in total, this brought the slowest search down from 312 to 241 ms, but increased the median from 221 to 238 ms and the worst frame gap from 191 to 265 ms. The production reader retains the existing outline schedule.

The [stress run](../bench/competitive/results/find-memory/stress.txt) took 52 ms for first indexed Find and 14 ms for Back. Reopen medians were 25 and 7 ms. The largest gaps on the first and three subsequent opens were 107 and 84 ms respectively, with peak memory of 424 and 639 MiB. Across [eight corpus documents](../bench/competitive/results/find-memory/corpus.json) and 24 opens, native Find reached 103 ms, the maximum opening and scrolling gaps were 134 and 65 ms and the largest peak was 322 MiB.

### Retained passages and first screen rendering

22 December 2026. This comparison starts at `df1293e` and includes the reader changes through `f16e70d`. [Raw samples and commands](../bench/competitive/results/reader-lifetime/) use the same shared Linux host and Chromium 159.0.8154.6. Times are milliseconds. All process peaks are the highest renderer high-water mark observed in MiB. The ordinary reader never requests garbage collection.

#### What survived a document switch

A saved quote could keep its entire Markdown source alive. In Chromium a substring can refer to a much longer backing string. The DOM could be gone while a single source excerpt still held several megabytes. The engine now builds independent bounded strings when it [freezes a passage anchor](../packages/engine/src/anchors.ts). It preserves the original UTF-16 units, including unpaired surrogates, and the existing serialized format.

A [12-open control](../bench/competitive/results/reader-lifetime/trials/retain.jsonl) kept one verified passage from each 901 KB revision. The initial reader retained 24 MiB of JS after disposal and collection. [Discarding the same anchors](../bench/competitive/results/reader-lifetime/trials/discard.jsonl) left 3 MiB. [Keeping the anchors with the fix](../bench/competitive/results/reader-lifetime/trials/detach.jsonl) also left 3 MiB. The harness verifies every saved passage after disposal.

In the [200-open workload](scorro-corpus.md#retaining-passages-across-revisions), the embedded reader opened 140 small, 40 medium and 20 large reports per session. It scrolled while drawing, ran indexed Find, verified the visible result and saved a passage on each open. Each row is one browser process. The final columns follow disposal, a 250 ms wait and a collection requested only for diagnosis.

| Session in order | Peak MiB | Final RSS MiB | Final JS MiB | Final nodes |
| --- | ---: | ---: | ---: | ---: |
| [Baseline](../bench/competitive/results/reader-lifetime/before.jsonl) | 893 | 400 | 222 | 106 |
| [Anchor, DOM and Find changes](../bench/competitive/results/reader-lifetime/trials/without-preview.jsonl) | 450 | 174 | 3 | 106 |
| [Also using the early prose preview](../bench/competitive/results/reader-lifetime/after.jsonl) | 580 | 177 | 3 | 106 |
| [Baseline repeat](../bench/competitive/results/reader-lifetime/before-repeat.jsonl) | 931 | 399 | 222 | 106 |

The retained heap difference reproduced in both orders. The two revised peaks differed by 130 MiB. Neither that difference nor the remaining process memory can be attributed to the preview alone. The intermediate and final runs were separate sessions on a shared host. Peaks include temporary layout, parsing, synthetic input creation and normal variations in browser collection.

#### Drawing and moving through the article

The [prose preview](architecture.md#progressive-layout) can draw up to 24 complete blocks from the first 1,024 units on eligible desktop panes while the worker starts. The whole model still has to pass definition checks before serving navigation. The renderer retains native text nodes, links, emphasis, headings and the original type settings. It avoids materializing attribute maps, live equation collections and JS text wrappers for ordinary prose where possible. The memory measurements combine these changes and do not isolate their individual costs.

For [indexed Find](../packages/engine/src/document.ts), a missing word can rule out whole runs of verified prose before the engine builds their visible strings. The original expression still checks every candidate. The same query can cost more if its longest word is common, and the shortcut does not apply to arbitrary Markdown. The table gives medians from the 200-open sessions. The two baseline values are kept separate. All search clocks start after the article has finished drawing. Visible includes the lookup, reveal, next frame and viewport check.

| Report | First prose before | First prose revised | Indexed lookup before | Indexed lookup revised | Visible before | Visible revised |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 172 KB | 61 / 70 | 18 | 0.8 / 0.9 | 0.4 | 14.7 / 14.4 | 13.8 |
| 901 KB | 55 / 66 | 17 | 4.3 / 4.3 | 1.8 | 15.4 / 16.9 | 14.6 |
| 2.75 MB | 66 / 86 | 19 | 13.7 / 12.1 | 5.5 | 27.9 / 25.1 | 16.6 |

All 20 large indexed lookups on the updated build took at most 12.9 ms. The slowest visible result took 22.8 ms. In a separate [eight-open run using only large reports](../bench/competitive/results/reader-lifetime/trials/large.jsonl) one lookup took 24.4 ms and its visible result took 51.2 ms. A 16 ms visible result is still a target. The quick-switch policy can defer layout, so timings during these repeated opens differ from fresh desktop opens.

The worst gap after scrolling began across all 200 revised opens was 112 ms versus 89 and 145 ms on the baseline. For large files the median worst moving gap was 28 ms versus 30 and 35 ms. In a [fresh-process trial](../bench/competitive/results/reader-lifetime/trials/scroll.jsonl) we [halved the next drawing batch](../bench/competitive/results/reader-lifetime/trials/adaptive.jsonl) after a frame over 21 ms during scrolling. In four opens per build the median worst moving gap rose from 73 to 108 ms and median completion rose from 2,156 to 2,814 ms. We kept the original schedule. The four first paragraphs in the unchanged trial took 66–115 ms on cold embedded readers. The mixed-session medians do not imply every open is below 50 ms.

The [playground early-action comparison](../bench/competitive/results/reader-lifetime/actions.jsonl) includes file decoding and the wait for navigation to become available. Early indexed results were visible in 408 and 572 ms versus 489 and 492 ms previously. Contents reached the last heading in 591 and 455 ms versus 575 and 476 ms. Each updated target drifted less than one pixel. These small samples show no reliable reduction in the wait for the complete model. The first preview can appear much sooner than a distant jump.

#### Native Find and other workloads

In the [unchanged renderer comparison](../bench/competitive/results/reader-lifetime/pair.json), Find still starts after full rendering and scrolling. It includes the native call, centering, two animation frames and a visible match check. Each cell gives Scorro / markdown-it medians across four first opens or eight reopens. Frame columns give the median worst gap on first opens.

| Report | First prose | Complete DOM | Opening gap | Scroll gap | First Find | Reopen Find | First peak MiB | Reopen peak MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 172 KB | 82 / 208 | 423 / 223 | 102 / 208 | 30 / 31 | 35 / 36 | 33 / 34 | 153 / 167 | 177 / 191 |
| 901 KB | 29 / 557 | 790 / 565 | 71 / 557 | 27 / 28 | 85 / 84 | 75 / 99 | 216 / 266 | 315 / 366 |
| 2.75 MB | 32 / 1,337 | 2,006 / 1,344 | 78 / 1,336 | 31 / 46 | 193 / 251 | 175 / 224 | 358 / 502 | 455 / 726 |

Nine of twelve large Scorro searches took under 200 ms and all twelve took 150–264 ms. First prose was visible within 50 ms on 32 of 36 Scorro opens, including 11 of 12 large opens. Two small first opens took 121 and 145 ms. A one-millisecond margin in either direction is inconclusive. The [previous comparison](../bench/competitive/results/find-memory/pair.json) was run at a different time. The [intermediate paired test without scrolling](../bench/competitive/results/reader-lifetime/trials/native.jsonl) actually showed a slower median native search across eight immediate searches at 201 versus 189 ms. These changes do not accelerate Chromium’s matching algorithm directly.

The [large reader stress test](../bench/competitive/results/reader-lifetime/stress.txt) reached the indexed result from an input event in 22 ms on first open and a median of 9 ms on reopens. Back took 23 and 5 ms. The largest frame gaps were 48 and 70 ms, and peak memory was 414 and 603 MiB. These values include the reader controls. The embedded reader has no Find panel.

The [12 additional small pairs](../bench/competitive/results/reader-lifetime/small-pair.json) gave first-prose medians of 39 ms (12–89) and 229 ms (149–328). Native Find rounded to 34 ms for each reader. Scorro completed the DOM sooner in just two of those 12 pairs. Its largest opening gap was 233 ms.

All eight [corpus cases](../bench/competitive/results/reader-lifetime/corpus.json) passed. Across 24 opens first content took up to 155 ms, native Find up to 140 ms and indexed Find up to 24 ms. The largest opening and scroll gaps were 113 and 53 ms and peak memory reached 320 MiB. A [repeat on the final build](../bench/competitive/results/reader-lifetime/corpus-repeat.json) also passed all eight cases. Its maxima were 315 ms for first content, 114 ms for native Find, 29 ms for indexed Find, 107 and 56 ms for opening and scroll gaps and 318 MiB for peak memory.

The [playground pair](../bench/competitive/results/reader-lifetime/paired.jsonl) measured four quick indexed lookups per process at 526 and 614 MiB peak before and 561 and 528 MiB after. After five seconds at rest, two separate native searches took 240 and 185 ms before and 180 and 170 ms after. Maximum gaps during the wait were 41 and 38 ms before and 36 and 44 ms after. The [single-build repeat](../bench/competitive/results/reader-lifetime/reopen.jsonl) reached 528 MiB switching and 832 MiB with immediate native searches of 177, 161, 246 and 288 ms. Its settled search took 300 ms. Memory during unannotated switches still varies considerably.

#### Immediate native Find without scrolling

Combining the paired run with [one repeat](../bench/competitive/results/reader-lifetime/extra-1.jsonl) and [a second](../bench/competitive/results/reader-lifetime/extra-2.jsonl) gives six processes per build, each opening four large reports. Every observation includes scrolling the match into view and checking its text and position after two frames. The first ready RSS and peak figures are medians of six observations.

| Measure | df1293e | Revised |
| --- | ---: | ---: |
| First search | 171 | 215 |
| Reopen search | 197 | 206 |
| All 24 searches | 192 | 210 |
| Second slowest | 235 | 238 |
| Slowest | 238 | 308 |
| Over 300 ms | 0 of 24 | 1 of 24 |
| First ready RSS, MiB | 397 | 390 |
| Peak through first search, MiB | 401 | 394 |
| Four-open peak, MiB | 767 | 719 |
| Range of session peaks, MiB | 663–852 | 701–802 |

Immediate search regressed in this sample even as the median memory peak fell. The sub-200 ms medians after scrolling do not describe an immediate lookup in the full reader. Searches from one process are correlated, and the previous 24-sample run of this same baseline [included a 376 ms search](#peak-memory-and-native-search-variability).

In the [comparison without a preceding scroll](../bench/competitive/results/reader-lifetime/paired.jsonl), Scorro always reached the exact reference. We kept the original eager and quick-switch policies and did not change readiness or native Find.

In separate [baseline traces](../bench/competitive/results/reader-lifetime/trials/coverage-before.jsonl) the reader had read rendered text from 1,184 of 1,186 groups before native Find. In the [revised traces](../bench/competitive/results/reader-lifetime/trials/coverage-after.jsonl) it had read all 1,193 groups across eight opens. That rules out a queue of unread groups in those eight observations. It does not guarantee Chromium kept every offset cached. The slowest traced search took 584 ms, including 417 ms within the native call (401 ms of renderer thread time), 0.3 ms of additional centering and 167 ms through the viewport check. Layout and style spans accounted for 7.7 ms across the whole interval. There was no recorded major or minor collection. The baseline also had traced results over 300 ms. Tracing adds overhead, and these samples cannot explain the exact cause of the uninstrumented 308 ms case.

#### Rendered content checks

The [untimed comparison](../bench/corpus/compare-blocks.mjs) opened fresh copies of the three reports at 1,280 CSS pixels and the small report at 390 pixels. The [17,016 blocks](../bench/competitive/results/reader-lifetime/geometry.jsonl) matched in serialized block markup and width. Every paragraph and heading had the same number of line fragments, horizontal coordinates relative to the block and fragment widths. The largest vertical difference within a block was 0.375 CSS pixels and the largest block height difference was 0.125 pixels. The narrow case matched exactly. This compares individual blocks, excluding layout wrappers and absolute position in the scroll area. It does not cover other fonts, physical phones, screen readers or WebKit.

The initial [box measurement](../bench/competitive/results/reader-lifetime/trials/automatic-visibility.jsonl) included a 73.75 pixel difference on the narrow layout. An offscreen code block could still report its estimated height. The final check measures content ranges before asking for the box. The test forces layout only for this comparison, never in the timing runs.

### Worker messages and navigation

22 December 2026. [Reproduction and samples](../bench/competitive/results/navigation-model/) start at `2171f4d` on the same shared Linux VM with Chromium 159. Durations are milliseconds. Process peaks are renderer high-water marks in MiB. Keep the different starting conditions separate.

#### Where the time went

In [six original traces](../bench/competitive/results/navigation-model/trials/trace-before.jsonl) without prior scrolling, the native call took 131–190 ms. From centering to the visible result, script accounted for 3–14 ms, layout and style for 3–4 ms and paint-related work for 2–3 ms. These spans can overlap. All eager groups had received a rendered-text read. The parser work below affects how soon a reader can navigate during construction. It cannot shorten Chromium’s text matching once the page is ready.

The [worker](architecture.md#progressive-layout) packs verified prose offsets into one typed array per batch, reuses one short repeated section within the current document and still verifies definitions across the file. The loader shares immutable positions at adjoining inline boundaries. The renderer can skip these prose runs while indexing equations, footnotes and definitions. Navigation still requires the verified tree. The final append still determines readiness.

[Four alternating pairs of instrumented opens per input](../bench/competitive/results/navigation-model/trials/model.jsonl) gave the following medians, before → after. The worker CPU column sums individual processing bursts using Chromium thread timestamps. Posting and handler times are elapsed durations on separate threads. The last two columns start at file change. The report repeats short technical sections. Changing the sentence in each such section removes that reuse opportunity. The third input has 2,400 marked paragraphs.

| Input | Worker CPU | Posting | Page handlers | Model | Drawing |
| --- | ---: | ---: | ---: | ---: | ---: |
| Repeated report | 274 → 160 | 52 → 42 | 100 → 59 | 492 → 386 | 551 → 477 |
| Unique sections | 186 → 222 | 42 → 34 | 74 → 72 | 422 → 469 | 512 → 551 |
| Marked prose | 83 → 83 | 28 → 13 | 100 → 91 | 376 → 327 | 440 → 394 |

The [previous six-pair run](../bench/competitive/results/navigation-model/trials/full-opening.jsonl) without CPU tracing saw drawing on the repeated report at 478 → 475 ms. File order and previous draws matter. The small traced runs do not establish a consistent improvement for unique input.

The [isolated worker control](../bench/competitive/results/navigation-model/worker.jsonl) removes drawing and file transfer from the comparison. It starts a fresh production worker per observation, disables preview and times through receipt of the complete message. Each median covers 12 observations per build, with all six orders repeated twice. Legacy runs the revised parser with object messages.

| Input | Original | Revised with legacy messages | Revised with packed prose | Faster than original |
| --- | ---: | ---: | ---: | ---: |
| Repeated report | 252 | 173 | 168 | 11 of 12 |
| Unique sections | 261 | 257 | 257 | 9 of 12 |
| Marked prose | 132 | 113 | 99 | 8 of 12 |

Most of the median improvement on the repeated report was present with object messages. The unique variant showed little median difference. On marked prose the packed version took 70–195 ms and beat legacy in seven of twelve pairs. The [ordinary worker benchmark](../bench/competitive/results/navigation-model/parser.txt) received 3,843 blocks including 3,744 compact lines on the medium report. Document reconstruction, freezing and navigation all require additional work on the page.

**Discarded experiment.** Replacing just the preview blocks in the first eager paint would make controls available before the next table or equation. In the [early action test](../bench/competitive/results/navigation-model/trials/short-actions.jsonl) the indexed result appeared at 560 and 378 ms versus 350 and 507 ms before. The last Contents heading appeared at 540 and 387 ms versus 594 and 559 ms. The extra paint had no clear overall benefit. We kept the existing first paint and its time and block limits.

#### Memory, navigation and native Find

The [early-action test](../bench/competitive/results/navigation-model/actions.jsonl) starts at file change and includes waiting for the model. With the [preview notification fix](architecture.md#progressive-layout), Find reached the final passage in 442 and 430 ms versus 742 and 500 ms before the engine changes. Contents reached the last heading in 373 and 628 ms versus 756 and 654 ms. All four new destinations moved less than one CSS pixel through completion. The subsequent native search after Back took up to 313 ms with Contents open. Each action has only two pairs. Earlier trials had mixed results, and reaching a passage before drawing completes still takes hundreds of milliseconds.

The [paired playground sessions](../bench/competitive/results/navigation-model/paired.jsonl) ran in both orders using the same immediate and settled checks as before. Each row of two peaks gives the two browser processes in round order.

| Measurement | 2171f4d | Revised |
| --- | ---: | ---: |
| First ready RSS before native search | 389, 389 | 385, 383 |
| Four-open peak with native search | 721, 719 | 704, 701 |
| Four-open peak during quick switching | 551, 562 | 522, 576 |
| Immediate native Find, median of eight | 189.5 | 191.5 |
| Immediate native Find, worst of eight | 225 | 226 |
| After five seconds, one search per process | 209, 248 | 236, 186 |
| Largest gaps over those five seconds | 28, 30 | 45, 38 |

All twelve processes returned to 286 DOM nodes after closing and diagnostic collection. The [separate single-build run](../bench/competitive/results/navigation-model/reopen.jsonl) peaked at 524 MiB switching and 784 MiB with native search. Its four immediate searches took 158, 209, 183 and 171 ms. A separate settled search took 269 ms. A few MiB less at first ready did not prevent variability later.

The [stress run](../bench/competitive/results/navigation-model/stress.txt) reached an indexed result from the input event in 15.5 ms on first open and 15.1 ms at the reopen median, with a 17.5 ms maximum on reopens. The first open had nine frame gaps of at least 50 ms. Its worst gap was 105.5 ms, compared with 39.4 ms at the reopen median. First and session peaks were 407 and 612 MiB. All eight [corpus cases](../bench/competitive/results/navigation-model/corpus.json) passed. Across 24 opens the slowest first content, native Find and indexed Find took 286, 123 and 47 ms. The largest opening and scrolling gaps were 171 and 60 ms and peak memory reached 326 MiB.

Adding a [second](../bench/competitive/results/navigation-model/native-1.jsonl) and [third run](../bench/competitive/results/navigation-model/native-2.jsonl) of the native workload gives six sessions per build. Each session has four opens without preceding scrolling. The two extra runs include the preview notification fix. The single-build run above is excluded.

| Immediate native Find | 2171f4d | Revised |
| --- | ---: | ---: |
| First search median | 205 | 191.5 |
| Reopen search median | 204 | 200 |
| All 24 median | 204 | 197 |
| Under 200 ms | 12 of 24 | 13 of 24 |
| Second slowest | 274 | 258 |
| Slowest | 313 | 268 |
| First ready RSS median, MiB | 389 | 384 |
| Four-open peak median, MiB | 742 | 701.5 |
| Four-open peak range, MiB | 718–814 | 647–706 |

The six revised peak readings were lower than the six baseline readings. Searches within one process are correlated. These results cannot establish that the slow tail is gone, especially for other inputs and for search with Contents open.

The [geometry check](../bench/competitive/results/navigation-model/geometry.jsonl) found identical serialized markup, widths and line wrapping across 17,016 blocks. At 1,280 pixels the largest vertical line difference within a block was 0.375 CSS pixels and the largest block height difference was 0.125 pixels. The narrow case at 390 pixels matched exactly. This checks block contents and local geometry in Chromium. It excludes absolute scroll positions, physical devices, screen readers and native macOS WebKit.

In the [200-open session](../bench/competitive/results/navigation-model/after.jsonl) all 200 retained passages were correct after disposal. The session peaked at 622 MiB. After 250 ms without a forced collection the renderer still used 577 MiB, including 39 MiB of JS and 80,511 nodes. Diagnostic collection left 174 MiB RSS, 3 MiB JS and 106 nodes. The earlier [580 MiB peak](../bench/competitive/results/reader-lifetime/after.jsonl) came from a different session. Peak usage across hundreds of switches remains variable.

| Chapters | Opens | First prose | Ready | Opening gap | Gap while moving | Indexed lookup | Through reveal | Visible result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 80 | 140 | 18.3 (72.6) | 188.3 (515.9) | 38.8 (97.5) | 37.6 (97.5) | 0.4 (26.7) | 0.6 (26.8) | 14.4 (47.8) |
| 420 | 40 | 17.9 (60.0) | 579.3 (1,169.9) | 54.3 (118.8) | 52.5 (118.8) | 1.7 (9.9) | 2.2 (15.0) | 13.2 (33.5) |
| 1,280 | 20 | 23.8 (68.6) | 572.9 (2,312.7) | 50.1 (94.2) | 40.9 (94.2) | 5.2 (9.6) | 6.4 (10.9) | 13.4 (30.6) |

Each cell gives the median and maximum. Moving gaps count opens that actually scrolled. Ready is sampled on a frame. The three indexed timings start with the same query and end at return, synchronous reveal and the next frame’s visibility check. The rapid-switch layout policy can apply to this workload. The 16 ms visible goal and smooth movement during construction remain open.

#### Native Find after scrolling

The [unchanged renderer comparison](../bench/competitive/results/navigation-model/pair.json) uses the engine at `163607a`. Native Find starts after rendering and scrolling and includes the visible match check. Each cell gives Scorro / markdown-it medians. There are four first opens and eight reopens per size and renderer. First prose, completion and the two frame gaps describe first opens. The gap is the longest interval within that operation.

| Report | First prose | Complete DOM | Opening gap | Scroll gap | First Find | Reopen Find | First peak MiB | Reopen peak MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 172 KB | 40 / 262 | 444 / 288 | 114 / 262 | 28 / 29 | 34 / 37 | 35 / 34 | 154 / 167 | 177 / 191 |
| 901 KB | 37 / 568 | 875 / 585 | 94 / 568 | 33 / 32 | 92 / 100 | 87 / 108 | 215 / 266 | 312 / 371 |
| 2.75 MB | 49 / 1,668 | 2,183 / 1,677 | 121 / 1,668 | 33 / 40 | 204 / 244 | 218 / 244 | 350 / 505 | 427 / 729 |

First prose took under 50 ms on 31 of 36 Scorro opens. Full DOM construction took longer than markdown-it at each size. Large native searches took 174–256 ms, with four of twelve below 200 ms. First-open Find medians favored Scorro at all three sizes. The small reopen median favored markdown-it by 1 ms. Those small margins have overlapping ranges.

An [earlier run](../bench/competitive/results/navigation-model/trials/pair.json) before the last point-sharing refinement gave first-open Find medians of 41 / 44, 73 / 111 and 217 / 259 ms. The largest Scorro search took 277 ms. The repeated runs show variation between sessions. They do not isolate a native search improvement from the worker changes.

### Native Find and paragraph length

22 December 2026. These [samples and reproduction steps](../bench/competitive/results/find-paragraphs/) compare the pushed reader at `91ddb40` with an earlier split between groups of long paragraphs. All measurements used Chromium 159.0.8154.6 on one shared Linux VM. Times include the visible selection unless labelled synchronous. Peak memory is the largest Chromium renderer process high-water mark in MiB, including earlier opens in that process.

#### What limits the original 2.75 MB report

Across [six baseline traces](../bench/competitive/results/find-paragraphs/trace-before.jsonl), Scorro had read rendered text from all 881 groups by the time the full playground was ready. The native call took 146–206 ms. Centering took 0.2–0.4 ms and the next two frames took 10–30 ms through the visibility check. Style and layout accounted for 2.4–10.6 ms across the whole interval. There were no recorded major or minor collections during these searches. Rendered-text reads do not prove that the browser retained every offset. This sample gives little scope for another layout scheduling change on this report.

In a [separate diagnostic](../bench/competitive/results/find-paragraphs/trials/scale.jsonl), seven repeated searches of an already laid out article gave a median synchronous time of 183 ms at the start and 163 ms at the end. Shortening long text nodes to a single character left 98 ms. Combining five blocks at a time into plain paragraphs left 92 ms with almost all the text. Both controls destroy content or structure. The browser pays for the number of blocks and markup as well as the amount of text. [Whitespace and containment trials](../bench/competitive/results/find-paragraphs/trials/styles.jsonl) found no repeatable advantage from preserving whitespace or applying layout containment to each paragraph.

**Rejected layout.** Giving adjacent paragraphs a shared inline formatting context with real line breaks improved median immediate Find from 214 to 179.5 ms in [eight opens per build](../bench/competitive/results/find-paragraphs/trials/inline.jsonl). Three of the eight revised searches still took at least 200 ms. An [earlier spacing variant](../bench/competitive/results/find-paragraphs/trials/inline-top.jsonl) lost on the median. More importantly, [native Find could cross a paragraph boundary](../bench/competitive/results/find-paragraphs/trials/boundary.jsonl) with two literal line feeds in the query. Generated line breaks let words on opposite sides match as one word. Scorro keeps the original block elements, native paragraph roles and text nodes.

#### When long paragraphs miss preparation

The engine used to start a new eager group based on block count alone within an append. A 49,152-unit append could produce a group too large for a 32,768-unit rendered-text read. The [updated desktop policy](architecture.md#progressive-layout) starts a new group at the next paragraph after 24,576 UTF-16 units. Other block types can still exceed the read limit and are skipped as before. This changes neither the deadline for a frame nor when readiness fires. Phones, low-memory devices and rapid replacements using deferred groups keep their existing policy.

The long-paragraph control puts each section’s observations into one paragraph. It changes the paragraph boundaries in the input, before parsing. On four traced opens the reader went from [218 of 435 groups prepared](../bench/competitive/results/find-paragraphs/long-trace-before.jsonl) to [442 of 442](../bench/competitive/results/find-paragraphs/long-trace-after.jsonl). Synchronous search took 142–189 ms before and 108–138 ms after. The control is separate from the original competitive report.

The [initial comparison](../bench/competitive/results/find-paragraphs/long-native-1.jsonl) and [two](../bench/competitive/results/find-paragraphs/long-native-2.jsonl) [repeats](../bench/competitive/results/find-paragraphs/long-native-3.jsonl) alternated build order. Each build had six sessions of four opens without scrolling. Medians use the individual searches. Memory medians use one value per session.

| Long-paragraph control | 91ddb40 | Revised |
| --- | ---: | ---: |
| First search | 180 | 160.5 |
| Reopen search | 193 | 141.5 |
| All 24, median | 192.5 | 143.5 |
| Slowest | 242 | 201 |
| Strictly under 200 ms | 17 / 24 | 23 / 24 |
| First ready RSS, MiB | 346.5 | 364.5 |
| Four-open peak, MiB | 743 | 790 |

The extra preparation has a memory cost. The median increase was 18 MiB at readiness and 47 MiB at the session peak. Peaks varied from 601 to 783 MiB before and 560 to 793 MiB after. All twelve sessions returned to 286 DOM nodes after replacement and diagnostic collection. That check cannot rule out other retained memory. Production never forces collection.

#### Immediate and settled Find on the original report

The [paired playground run](../bench/competitive/results/find-paragraphs/paired.jsonl) and [second](../bench/competitive/results/find-paragraphs/native-2.jsonl) and [third](../bench/competitive/results/find-paragraphs/native-3.jsonl) native comparisons used the original 2.75 MB report and its revision. Searches in a given four-open process are correlated.

| Original report, immediate | 91ddb40 | Revised |
| --- | ---: | ---: |
| First search, median of six | 191 | 187 |
| Reopen search, median of 18 | 178.5 | 163.5 |
| All 24, median | 182 | 167 |
| Slowest | 236 | 209 |
| Strictly under 200 ms | 14 / 24 | 21 / 24 |
| First ready RSS, median MiB | 383 | 373 |
| Four-open peak, median MiB | 707.5 | 742 |
| Four-open peak, worst MiB | 734 | 802 |

After five seconds at rest Find took 215 and 163 ms before and 192 and 191 ms after. The two indexed switching sessions peaked at 569 and 566 MiB before and 560 and 524 MiB after. A [separate single-build run](../bench/competitive/results/find-paragraphs/reopen.jsonl) had four immediate searches of 158, 172, 204 and 220 ms and a settled search of 214 ms. Peak memory reached 593 MiB switching and 721 MiB with immediate searches.

In [six revised traces](../bench/competitive/results/find-paragraphs/trace-after.jsonl) 884 of 885 groups received a rendered-text read. The native calls took 138–186 ms. The slowest visible result took 219.8 ms, including a 172.7 ms native call, 0.2 ms centering and 46.8 ms to presentation. Within that last interval the trace attributed 3.8 ms to script, 3.1 ms to style and layout and 5.4 ms to paint-related work. These spans can overlap and leave time unexplained. Both matching and presentation can still miss the target.

#### Production renderer after scrolling

Combine [run one](../bench/competitive/results/find-paragraphs/pair.json) and [run two](../bench/competitive/results/find-paragraphs/pair-repeat.json) before taking medians. Each cell gives Scorro / markdown-it. Per size and renderer there were eight fresh opens and 16 reopens. First prose, completion and peak memory describe fresh opens.

| Report | Native first | Native reopen | First prose | Complete DOM | First peak MiB |
| --- | ---: | ---: | ---: | ---: | ---: |
| 172 KB | 35 / 33 | 33 / 34 | 21 / 176 | 233 / 204 | 152 / 167 |
| 901 KB | 68 / 84 | 69 / 83 | 21 / 450 | 639 / 475 | 213 / 265 |
| 2.75 MB | 157 / 219 | 177 / 202 | 39 / 1,411 | 1,867 / 1,422 | 349 / 501 |

On the large report, 12 of 12 Scorro searches in the first run and 10 of 12 in the second were strictly below 200 ms. The first run’s maximum was 199.9 ms. The two misses in the second run were reopens of 223 and 250 ms. Markdown-it finished below 200 ms in 7 of 24 searches. Scorro’s first paragraph appeared in under 50 ms on 70 of 72 opens. The largest Scorro opening and scrolling gaps on the large report were 114 and 56 ms. Reopen peak medians were 435 and 726 MiB. The small first-open Find medians were 34.65 and 33.40 ms before rounding. The leader changed between runs on both smaller inputs. This comparison measures the two readers. The standard report already had full preparation coverage in the original traces, so the results do not establish that the new split made that report faster.

#### Reading safeguards

The [standard](../bench/competitive/results/find-paragraphs/geometry.jsonl) and [long-paragraph](../bench/competitive/results/find-paragraphs/long-geometry.jsonl) geometry comparisons covered 17,016 and 7,716 blocks respectively. Serialized block markup, widths and line breaks matched. The largest local line difference was 0.375 CSS pixels vertically and the largest height difference was 0.125 pixels. At 390 pixels the measurements matched exactly. The [embed test](../browser/scorro-embed.spec.ts) checks preparation, the space between groups, selection text and native matching. These checks cover Chromium on Linux. They exclude physical phones, native WebKit and screen readers.

The [stress test](../bench/competitive/results/find-paragraphs/stress.txt) measured indexed Find from the input event at 15 ms on first open and 7.9 ms at the reopen median. Its slowest opening frame took 75.2 ms. First and session peaks were 393 and 595 MiB. All eight [corpus cases](../bench/competitive/results/find-paragraphs/corpus.json) passed. Across 24 opens, first content took up to 215 ms, native Find 101 ms and indexed Find 22 ms. The largest opening and scrolling gaps were 129 and 58 ms. Corpus peak memory reached 318 MiB.

The [isolated 200-open session](../bench/competitive/results/find-paragraphs/lifetime.jsonl) preserved all 200 saved passages and peaked at 489 MiB. Closing left 466 MiB resident, falling to 180 MiB with 106 DOM nodes and 3 MiB of JS after diagnostic collection. An [earlier session](../bench/competitive/results/find-paragraphs/trials/lifetime.jsonl) overlapping the end of host tests peaked at 668 MiB. Both kept the same passages. In the isolated run the 20 large opens had a median visible indexed lookup of 13.1 ms and a maximum of 22.6 ms. The largest gap during scrolling on those opens was 48.8 ms. This mixed-size switching workload does not bound peak memory across consecutive native searches.

### Eager layout and font loading

December 26, 2026. The [desktop scheduler](architecture.md#progressive-layout) retains immediate layout for eligible documents. The renderer still appends the complete document before reporting ready, and the original Complete DOM clock still includes the next rendering opportunity. The [sample files and reproduction steps](../bench/competitive/results/eager-dom/) cover a shared eight-CPU Linux host with Chromium 159.0.8154.6, synthetic reports and loaded modules.

#### Comparing the two Scorro builds

The [first run](../bench/competitive/results/eager-dom/versus.jsonl) and [repeat](../bench/competitive/results/eager-dom/versus-repeat.jsonl) alternate the previous and updated Scorro builds in fresh browsers. Each cell shows the previous / updated median in milliseconds across 12 pairs per size. Each gap is the largest interval between animation callbacks during that phase of one open.

| Report | First paragraph | Complete DOM | Opening gap | Scroll gap | Native Find after scroll | Faster DOM pairs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 172 KB | 20.1 / 18.2 | 221.6 / 203.2 | 46.4 / 74.9 | 27.0 / 25.9 | 33.6 / 33.3 | 5 of 12 |
| 901 KB | 24.0 / 25.3 | 655.0 / 588.8 | 59.8 / 72.2 | 23.6 / 23.5 | 67.1 / 67.0 | 9 of 12 |
| 2.75 MB | 30.3 / 24.9 | 1,601.5 / 1,418.1 | 63.5 / 78.3 | 26.6 / 25.0 | 166.4 / 166.8 | 11 of 12 |

The large report saved 183 ms at the median. Larger batches also made the longest frame during opening worse in 10 of the 12 large pairs and 11 of the 12 small pairs. The slowest large post-scroll search took 217 ms before and 266 ms after. The 1,000 ms DOM goal remains open.

The [playground trial](../bench/competitive/results/eager-dom/native.jsonl) and [repeat](../bench/competitive/results/eager-dom/native-repeat.jsonl) searched immediately after ready. Each build had 16 large searches in four sessions. Immediate native Find fell from 164 to 155.5 ms at the median. The slowest fell from 292 to 233 ms, though searches above 200 ms rose from two to three. The [block comparison](../bench/competitive/results/eager-dom/geometry.jsonl) found identical markup and line wrapping across 17,016 blocks and a maximum vertical fragment difference of 0.375 CSS pixels.

#### Comparing Scorro and markdown-it

**What the clocks include.** At Complete DOM the browser still reported fonts loading in all 24 markdown-it first opens and none of the 24 Scorro first opens in the standard comparison. Scorro requests IBM Plex Serif during module setup. A separate trace of the large report showed that markdown-it was still loading all three prose weights at the end of this interval. Chromium performed additional layout before scrolling. The new Font-ready frame column includes the intervening content assertions, `document.fonts.ready` and one animation callback. It measures more than time waiting on fonts.

Each cell gives **Scorro / markdown-it** first-open medians in milliseconds. The [first run](../bench/competitive/results/eager-dom/pair.json) and [repeat](../bench/competitive/results/eager-dom/pair-repeat.json) give eight standard pairs per size. The final column comes from a [separate run](../bench/competitive/results/eager-dom/fonts.json) of four pairs per size with the same three prose font weights preloaded on both pages.

| Report | First paragraph | Complete DOM | Font-ready frame | Native Find after scroll | Complete DOM with preloaded prose fonts |
| --- | ---: | ---: | ---: | ---: | ---: |
| 172 KB | 19.1 / 145.9 | 200.4 / 153.8 | 221.5 / 249.8 | 33.5 / 33.8 | 297 / 181 |
| 901 KB | 31.7 / 470.9 | 619.4 / 479.0 | 637.2 / 844.4 | 66.4 / 94.5 | 712 / 514 |
| 2.75 MB | 33.2 / 1,430.4 | 1,496.0 / 1,441.0 | 1,525.0 / 2,400.9 | 180.6 / 224.0 | 1,638 / 1,668 |

Markdown-it had lower Complete DOM medians at all three sizes. Scorro finished the large DOM sooner in three of eight standard pairs and two of four preloaded pairs. Scorro reached the font-ready frame sooner in 23 of the 24 standard first opens. For the 16 large reopens per renderer, the fonts were already available and markdown-it led at both milestones. Large reopens took 1,490 / 1,286 ms for DOM completion, 1,515 / 1,317 ms for the font-ready frame and 171 / 202 ms for native Find.

### Desktop typography on approach

December 26, 2026. The [three-way comparison](../bench/competitive/results/desktop-type/) used fresh Chromium processes on the shared Linux host with the 2.75 MB report. Each set of six rounds used every possible order of the previous local Scorro build, markdown-it and the candidate. The control included the adaptive batches described above. The builds used the original Complete DOM clock and the same native text search.

**Rejected experiment.** Distant groups used ordinary wrapping, disabled kerning and ligatures, and requested faster text rendering. Scrolling, keyboard focus or explicit navigation restored full typography near the destination. In 12 rounds this cut the median DOM time from 1,487 to 1,336 ms. Markdown-it took 1,231 ms. Median native Find after scrolling was 167 ms on both Scorro builds. Across 16 immediate searches per build, the median rose from 168.5 to 181.5 ms. The desktop markup and line breaks matched after scrolling through every group. One phone block height differed by 73.75 CSS pixels.

A stress document containing repeated AV pairs exposed a second cost. The selected line moved 97–98 CSS pixels between the initial jump and the finished layout. The [regression test](../browser/scorro-embed.spec.ts) requires the hit to remain visible and within two pixels of the initial position. Eager pages retain full typography throughout.

**Final layout trial.** Giving the last append a resize callback and increasing the rendered-text read budget by one millisecond improved immediate Find from 176 to 150 ms across eight searches per build. In a separate [six-round renderer comparison](../bench/competitive/results/desktop-type/last-layout.jsonl), post-scroll Find slowed in every pair, from 149.6 to 175.0 ms at the median. Complete DOM took 1,473 ms before, 1,442 ms in this trial and 1,258 ms on markdown-it. The engine keeps the earlier two-millisecond budget and disconnects the observer on the last append.

### Shared Scorro parser and document reuse

December 26, 2026. [Samples and commands](../bench/competitive/results/shared-parser/) cover the public synchronous API, opening a source string in Chromium and rendering a previously parsed model. Each experiment has its own clock. All times below are medians in milliseconds.

**Synchronous parsing.** The reference runs the previous whole-file parse, freeze and assembly. The new API shares the worker's verified section parser and frozen model builder. Both Scorro results include source positions and heading IDs. Walking the tree with `plainText` forces any deferred nodes to materialize. Total includes parsing, a search near the end and this full walk. The separate markdown-it measurement produces tokens with the same plugins as the rendering comparison. It omits Scorro’s model, Find and tree traversal. Six warmed rounds use each order of the three parsers once.

| Input | Previous parse | Current parse | markdown-it tokens | Previous total | Current total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Meridian, 2.75 MB | 5,448.7 | 79.7 | 132.5 | 5,496.3 | 158.2 |
| Essay, 2,000 paragraphs without headings | 444.0 | 6.1 | 10.9 | 447.5 | 14.7 |
| Host protocol guide | 130.5 | 66.6 | 1.9 | 131.1 | 67.5 |

Meridian and the essay have unusually predictable prose. On Meridian, Scorro's first indexed search fell from 20.2 to 3.5 ms. Reading every inline child separately cost more, rising from 24.0 to 74.9 ms. The [protocol guide](host-protocol.md) mixes code, tables, lists and links. Its result shows how much the general Markdown path still costs. Every measured Scorro pair had equivalent document trees, positions and Find results.

**Browser opening from Markdown.** Twelve fresh triples compare the previous desktop scheduler, markdown-it and the new build on the same large report.

| Renderer | First text | Complete DOM | Font-ready frame | Native Find after scrolling |
| --- | ---: | ---: | ---: | ---: |
| Previous Scorro | 33.0 | 1,469.1 | 1,490.9 | 167.5 |
| markdown-it | 1,312.5 | 1,358.8 | 2,297.0 | 214.0 |
| Current Scorro | 31.8 | 1,486.4 | 1,507.4 | 159.6 |

The browser already used the optimized section parser. Current Scorro beat the previous DOM time in six of twelve pairs, leaving no consistent improvement. Markdown-it led the Complete DOM median by 127.6 ms. Fonts were still loading in ten of its twelve samples and zero Scorro samples. Immediate native Find in the playground took 167 ms before and 154 ms after across 16 searches per build. The first eight alone took 158 and 159.5 ms respectively. Both combined Find medians meet the target. The DOM comparison still fails it.

**Opening an existing model.** In six separate pairs, passing a complete document to the reader reduced Complete DOM from 1,506.2 to 1,165.4 ms and the longest opening frame gap from 72.8 to 50.3 ms. It finished sooner in every pair. Without the provisional preview the first paragraph came later, at 39.5 versus 27.1 ms. Post-scroll native Find had a higher median of 174.9 versus 169.3 ms despite being faster in four pairs. Reuse is opt-in. These times exclude the work of creating the model and should be kept separate from opens starting with Markdown.

### Direct opening in Scorro

The [desktop entry benchmark](../browser/scorro-direct.perf.ts) runs the production frontend in headless Chromium on Linux with a mocked native bridge. It measures from a queued foreground file request in a ready window. Each route gets five fresh pages per generated report, alternating order. The ordinary route requests Scorro on the first frame with editor content. The direct route fails the check if an editor appears. Times are medians in milliseconds from 2026-12-20.

| Markdown bytes | Route | First Scorro blocks | Full Scorro DOM |
| ---: | --- | ---: | ---: |
| 137,305 | Via Read | 1,674 | 1,736 |
| 137,305 | Direct | 281 | 377 |
| 900,799 | Via Source | 1,001 | 1,220 |
| 900,799 | Direct | 273 | 486 |

These compare two paths to the same reader. They exclude app startup, native disk access and user reaction time. A browser frame observing blocks does not establish native paint latency. Recheck in the installed Mac app before using these as desktop performance claims.

To reproduce, run `pnpm build` and `pnpm exec vite preview --host 127.0.0.1 --port 5274 --strictPort`. In another terminal use `BROWSER_PORT=5274 pnpm bench:browser scorro-direct`. Make sure the production server is running first so the runner reuses it.

### December 23 · Scorro ownership, handoff and native Find

The [investigation and reproduction commands](../bench/engines/mac-representation.md) compare the verified Nightly source `ae310dd` with the compact worker model, earlier reader load, direct running-bundle handoff and bounded Mac layout. All three targets remain open. The physical Mac used background WKWebView, a 2.75 MB generated report and two 40-visit sessions per build.

| Measure | Nightly control | Candidate | Goal |
| --- | ---: | ---: | ---: |
| [Simultaneous physical peaks](../bench/engines/results/representation/mac/extended.svg), MiB | 1,096 and 1,076 | 828 and 1,310 | <500 |
| [Native Find](../bench/engines/results/representation/mac/extended.json), median / worst ms | 213 / 250 | 174 / 223 | <200 |
| First readable paragraph, median / worst ms | 102 / 360 | 55 / 89 | <50 |
| [Large report first in a fresh process](../bench/engines/results/representation/mac/stages.json), median ms to readable prose after Home | 372.5 | 69.5 | <50 |

The candidate met the Find budget on 70 of 80 rapid visits and the prose budget on 11. Three of four additional searches after five seconds idle missed 200 ms. Median full readiness rose from 348 to 357.5 ms in the rapid workload. The [geometry test](../bench/engines/results/representation/mac/geometry.json) matched the control's fragment widths across all 8,966 paragraphs on both visits.

In a [same-binary test](../bench/engines/mac-representation.md#does-preparing-lines-explain-the-memory-peaks), preparing some lines before Find reduced median native search from 212 to 170 ms but raised median readiness from 296.5 to 354 ms. The median time through an immediate open and search rose by 16 ms against the same candidate without this policy. Against Nightly the full candidate saved 35 ms in the 40-visit runs.

The compact model reduced live JavaScriptCore snapshot bytes by 29% on Linux WebKit. Capturing the snapshot collected the closed model and groups. The [ownership and mixed-session results](../bench/engines/mac-representation.md#what-owns-a-report) show why smaller JS allocations alone cannot establish a physical memory bound.

### PDF reading

The [PDF benchmark](../bench/pdf/README.md) exercises the shared viewer in the production playground. It uses a fresh Linux Chromium for every width, file, build and round. Timings start at file selection in an open app and end on a frame with the requested canvas and selectable text. Each cell below is a median of three sessions in milliseconds on December 20, 2026.

| File | CSS width | Original open | Current open | PDF.js reference open | Original back | Current back |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Short report | 1280 | 589 | 258 | 401 | 76 | 15 |
| Short report | 390 | 616 | 272 | 346 | 51 | 15 |
| 320-page vector report | 1280 | 642 | 351 | 438 | 88 | 12 |
| 320-page vector report | 390 | 625 | 292 | 452 | 85 | 14 |
| 48 MiB scans | 1280 | 699 | 486 | 481 | 141 | 4 |
| 48 MiB scans | 390 | 781 | 421 | 546 | 143 | 7 |
| Research paper | 1280 | 777 | 454 | 544 | 59 | 15 |
| Research paper | 390 | 705 | 338 | 556 | 51 | 10 |

The [raw measurements and changes](../bench/pdf/results/README.md) cover 96 timed sessions plus 16 sessions for fidelity. All 56 canvas and text comparisons matched the original. The app and the single-page reference both use PDF.js. These numbers measure viewer behavior on one Linux machine. The narrow viewport uses double-density rendering. App launch, network download, native macOS and real mobile hardware are outside this experiment.

A practical first target is selectable text within 500 ms, a first turn within 100 ms, a return within 33 ms and no frame gaps above 50 ms. All eight median opens and returns met those targets. First visits to scan pages took 120 and 128 ms. The paper still produced a 101 ms gap. The [full tables](../bench/pdf/results/report.md) include warm reopens, individual navigation actions, scroll gaps, long tasks and memory.

The reference prepares neighboring pages and reaches page 2 of the paper in 33 ms at laptop width against our 93 ms. Sidelit keeps just the most recent views. Its peak renderer memory for the same workload rose from 299 to 317 MiB with the cache. The reference peaked at 452 MiB. For scans those numbers were 392, 407 and 549 MiB. A useful next experiment is to prepare the next page within a fixed memory budget while measuring long frames during reading.

### PDF page preparation and frame gaps

A second [paired comparison](../bench/pdf/results/lookahead.md) used the first optimized viewer as its baseline. Both builds got the same 600 ms pause on page 1. The immediate turn came on the final reopen with warm modules and a fresh document. These timings cover page 2 only. All times are medians in milliseconds over three fresh Linux Chromium sessions per cell.

| PDF | Width | After pause, before → now | Immediate, before → now | Peak renderer MiB, before → now |
| --- | ---: | ---: | ---: | ---: |
| Short report | 1280 | 49 → 17 | 37 → 54 | 286 → 304 |
| Short report | 390 | 57 → 18 | 47 → 50 | 229 → 226 |
| Vector report | 1280 | 92 → 19 | 81 → 77 | 316 → 309 |
| Vector report | 390 | 90 → 18 | 87 → 68 | 258 → 253 |
| Scans | 1280 | 118 → 15 | 120 → 105 | 407 → 404 |
| Scans | 390 | 98 → 15 | 95 → 113 | 357 → 354 |
| Research paper | 1280 | 114 → 23 | 85 → 109 | 330 → 332 |
| Research paper | 390 | 104 → 23 | 76 → 116 | 272 → 270 |

The paper’s worst action frame gap at 1280 px was 85 ms in this baseline and 44 ms after the change. The earlier 101 ms observation came from the first pass. Preparation added work during the reading pause. The median largest gap in that pause rose from 20 to 34 ms. The worst action gap across the new viewer’s entire corpus was 63 ms on the narrow vector report.

Preparation won every paused comparison. The second worker also reduced long frames on the paper. Its extra setup and transfers hurt some immediate turns and reopens. Warm paper opens rose from 300.5 to 385.5 ms at 1280 px. Scan peak RSS fell only 3 MiB at both widths, too small to claim a meaningful memory reduction. File size is a coarse proxy for decoded image cost. More samples on physical devices and a longer sequence of turns are needed to tune that policy.

A [separate comparison with PDFSinglePageViewer](../bench/pdf/results/reference-paper.jsonl) used the same paper, pause and immediate-turn sequence. At 1280 px the prepared turn took 23 ms in Sidelit and 16 ms in the reference. At 390 px it took 19 and 25 ms. Immediate turns in Sidelit took 111 and 95 ms against 89 and 55 ms. The largest Sidelit gap in this run was 108 ms, on a 390 px cold open. A 79 ms gap also occurred during one reading pause at 1280 px. The worker reduces some stalls but occasional long frames remain.

### PDF worker startup and rapid turns

The [48-session comparison](../bench/pdf/results/turns.md) uses the second pass (`be8f076`) as its baseline. Each width and file has three fresh Chromium runs per build, with order reversed in round two. Next after a pause uses a 600 ms delay. Immediate Next uses the last reopen without a deliberate pause. On a separate reopen the driver visits pages 2, 3, 4, 3 and 2, one click per frame. It then moves from 2 through 3 to 4. The table reports median milliseconds from the last click until the requested page and text are ready.

| Document | Width | Immediate Next | Reverse to page 2 | Forward to page 4 |
| --- | ---: | ---: | ---: | ---: |
| Short report | 1280 | 57 → 54 | 55 → 18 | 61 → 39 |
| Short report | 390 | 40 → 23 | 38 → 16 | 51 → 54 |
| Vector report | 1280 | 96 → 69 | 93 → 18 | 73 → 96 |
| Vector report | 390 | 86 → 40 | 137 → 19 | 130 → 104 |
| Scans | 1280 | 124 → 106 | 60 → 17 | 194 → 174 |
| Scans | 390 | 87 → 92 | 60 → 40 | 188 → 235 |
| Research paper | 1280 | 128 → 53 | 143 → 59 | 210 → 202 |
| Research paper | 390 | 136 → 55 | 104 → 21 | 105 → 158 |

All eight reversal medians improved. The viewer can adopt a drawing before it finishes and recover it on a quick reversal. That advantage depends on the destination. Forward movement to an unprepared page had mixed results, including a regression from 105 to 158 ms on the narrow paper. The paper’s median cold open also rose from 444 to 469 ms at 1280 px and from 465 to 527 ms at 390 px. The worst narrow frame gap rose from 58 to 93 ms. These are small samples with substantial variation.

The [startup profile](../bench/pdf/results/worker-startup.md) uses a separate instrumented run with two cold opens and four reopens per build and file. On the paper the parser worker launched at 2 ms instead of 15 ms, and the file read began at 3 ms instead of 91 ms. Parser readiness moved from 180.5 to 171.5 ms on cold open and from 127.5 to 132 ms on reopen. Starting those operations earlier helps overlap work. Worker initialization and the first draw still account for most of the wait.

### PDF initialization during file selection

The [desktop picker comparison](../bench/pdf/results/picker.md) uses the third pass as its baseline. The driver waits 350 ms in the picker on both builds. Medians below are milliseconds from three fresh Chromium sessions per build and file at 1280 px. Each session then reopens the file twice. The end-to-end clock starts at the Read PDF click and includes picker automation.

| Document | Selection to ready | Click to ready | Reopen from selection |
| --- | ---: | ---: | ---: |
| Short report | 249 → 143 | 622 → 561 | 189 → 139.5 |
| Scans | 408 → 244 | 808 → 645 | 262.5 → 258 |
| Research paper | 405 → 284 | 775 → 676 | 346.5 → 219.5 |

PDF.js still does its initialization work. The parser and viewer can now do that work while the user chooses a file. An isolated experiment delaying the Brotli dictionary saved about 2.5 ms on the median of 12 worker launches, too little to justify patching PDF.js. The picker approach spends CPU and imports the viewer even on cancellation. It can save less time on an immediate selection or when the host suspends JavaScript in the native dialog. The mocked bridge measures neither macOS dialog behavior nor phone performance.

### PDF first page rendering

The [paired desktop run](../bench/pdf/results/first-page.md) compares `dac7d10` against preparing the drawing worker during file choice and requesting page 1 as soon as the document opens. Each build has five cold opens and ten reopens per file in Chromium at 1280 px, with a simulated 350 ms picker delay. Compare medians within this run. The same paper on the same baseline already opened faster here than in the previous session.

| Document | Selection to ready (ms) | Click to ready (ms) | Reopen from selection (ms) | Peak renderer RSS (MiB) |
| --- | ---: | ---: | ---: | ---: |
| Short report | 138 → 96 | 520 → 486 | 96.5 → 74 | 296 → 289 |
| Scans | 264 → 253 | 658 → 651 | 207.5 → 216 | 409 → 410 |
| Research paper | 211 → 215 | 592 → 596 | 203.5 → 202.5 | 333 → 333 |

The short report opened faster in all five pairs. Neither the paper nor the scans show a consistent speedup. Large scans discard the speculative drawing worker once the file size is known. A separate main-thread drawing experiment on the paper increased first-page frame gaps from 34–38 ms to 61–65 ms in two pairs, so drawing stays in the worker on supported small files.

The [instrumented run](../bench/pdf/results/first-page-profile.md) records first-page messages separately from the timing series. On the paper the new build requested graphics initialization at 69.5 ms and sent the first drawing commands at 192 ms. A CPU trace showed work translating embedded Type 1 fonts in the parser worker. That interval includes other page processing too. The next experiment should isolate font processing from image decoding with matched documents.

### Embedded PDF fonts

The [viewer profile](../bench/pdf/results/font-profile.md) counts font messages until the first request for a different page. Without this boundary the paper’s page 2 preparation can bring the Type 1 count to 15. The first page alone has 13 embedded font programs, 12 of them Type 1. The worker sent 162,968 bytes of serialized font data including metadata. Its first and last font messages arrived at median times of 95 and 159.5 ms after selection. Other work runs between those events.

The [isolated benchmark](../bench/pdf/results/fonts.json) requests only page 1 text. In ten stock samples the median text time was 87.6 ms, including 39.7 ms constructing fonts and 25.15 ms inside Type 1 construction. All 13 generated font digests and the full text digest matched across all 20 samples. The integer multiplication trial took 46.05 ms constructing fonts. This small sample does not establish a reliable arithmetic improvement.

| Experiment on the paper | Pairs | Selection to ready (ms) | Click to ready (ms) | Median largest opening frame gap (ms) |
| --- | ---: | ---: | ---: | ---: |
| [Integer multiplication](../bench/pdf/results/font-arithmetic.jsonl) | 10 | 263 → 253.5 | 646 → 649.5 | 32 → 40.5 |
| [Start text before layout](../bench/pdf/results/early-text.jsonl) | 6 | 262 → 259 | 677 → 661 | 41.5 → 52 |

The experiments ran in Linux Chromium using the desktop frontend with the mocked bridge and a 350 ms chooser wait. Both used the preceding first-page build. Neither produced a consistent improvement in first-page readiness and responsiveness, so the reader kept the existing font code and text scheduling.

### Font warmup and grayscale rasterization

A [follow-up experiment](../bench/pdf/results/font-warmup.json) processed an original, 10 KiB Type 1 sample and destroyed its document before opening the paper in the same parser. All 13 generated font programs matched the baseline, as did text and positions after normalizing document IDs. In ten pairs, median font construction fell from 46.3 to 35.6 ms. First-page text extraction fell from 91.4 to 63.9 ms. Preparing the sample itself took 27.2 ms. The [desktop test](../bench/pdf/results/font-warmup-viewer.jsonl) started preparation while the picker was open. The paper’s median selection-to-ready time rose from 260 to 293 ms in five pairs. The sample remains confined to the benchmark. No user document shares its parser with another document.

The [grayscale comparison](../bench/pdf/results/gray.md) uses the preceding first-page build and four pairs per document. The candidate builds the patched worker with Vite, which also changes its minification. The uncompressed 48 MiB scan opened faster in all four pairs. The paper provides a check on the broader cost of changing the worker build. These small samples show mixed results outside scan decoding.

| Document | Selection to ready (ms) | Reopen (ms) | Next (ms) | Jump to last (ms) | Worst frame gap (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Scans | 261 → 226 | 230.5 → 236 | 67.5 → 63 | 130.5 → 115 | 48 → 72 |
| Research paper | 227 → 238 | 205.5 → 231 | 37.5 → 42 | 60.5 → 75.5 | 41 → 61 |

The [image probes](../bench/pdf/results/gray-profile.md) measure image creation, worker scaling and main-thread drawImage calls separately. Including two reopens per session, median first-page scan image creation fell from 78.9 to 65.4 ms across six samples per build. Cold image creation alone went from 76.9 to 73.2 ms in two samples per build. Peak renderer memory on scans was nearly unchanged at 410.5 and 411 MiB. All measurements used Linux Chromium and a 350 ms simulated chooser wait at 1280 px.

A [second paper comparison](../bench/pdf/results/gray-paper.md) over eight pairs confirmed the same 11 ms difference on first open (258.5 → 269.5 ms). Median reopen time rose from 241.5 to 280.5 ms. Click to ready was essentially flat (661.5 → 658 ms). The paper’s first page does not use the opaque grayscale fast path. The results compare the whole worker build and cannot attribute the difference to the pixel loop. The application retains the upstream worker. The [experimental patch](../bench/pdf/gray.patch) and [build script](../bench/pdf/gray.mjs) allow testing the change without modifying installed packages.

The [matched Vite builds](../bench/pdf/results/gray-control.md) compare identical worker bundling with and without the grayscale patch. Across three scan sessions per build and their six reopens, image creation fell from a median 75 to 63.2 ms. The fast path writes a packed opaque pixel for each 8-bit grayscale sample, leaving masks, custom decode arrays, mismatched dimensions and truncated data on the normal path. The paper’s first image is RGB with a separate 1056 × 215 soft mask. All 227,040 mask samples were 255. This suggests measuring the cost of handling fully opaque masks separately before changing the renderer.

### Opaque PDF soft masks

The [experiment](../bench/pdf/README.md#opaque-soft-masks) skips separate alpha writes when the entire decoded soft mask is opaque. Both workers used the same Vite build settings. The [timing run](../bench/pdf/results/opaque.md) used four pairs per document in Linux Chromium at 1280 px with a simulated 350 ms chooser delay. Open starts at selection. The [separate profile](../bench/pdf/results/opaque-profile.md) pooled two opens and four reopens per build per document. Values are medians in milliseconds from control → candidate.

| First page | Mask inside image creation | Image creation | Open | Reopen |
| --- | ---: | ---: | ---: | ---: |
| Opaque fixture | 3.9 → 2.2 | 15.4 → 12.4 | 91.5 → 93 | 83.5 → 77 |
| Transparent fixture | 4.3 → 3.9 | 14.7 → 15.5 | 108.5 → 107 | 88.5 → 95.5 |
| Research paper | 15 → 15.7 | 35.8 → 39.3 | 225 → 261 | 252.5 → 221.5 |

The shortcut ran on all six profiled first-page renders of the paper and all six opaque fixture renders. It never ran on the transparency ramp. The worker still has to decode the mask and prove every sample is opaque. Only the synthetic opaque image showed a reduction in image creation time. The small sample and opposing open and reopen results leave the reader benefit unresolved. Keep the patch in the benchmark. [SID-149](https://linear.app/steppe-ai/issue/SID-149/maintain-targeted-pdfjs-performance-improvements-upstream) prioritizes reproducing grayscale conversion upstream.

### Upstream PDF.js grayscale conversion

The [source patch and reproduction steps](../bench/pdf/upstream/README.md) target Mozilla revision 89c957d. In the upstream issue7891_bc0.pdf benchmark the median of four process means went from 1.220 to 0.485 ms. This 60.2% reduction measures decoded image replay with a stub canvas. In Linux Chromium with real generic builds, a generated 2048 × 3072 scan took 111.0 → 79.9 ms to create as a bitmap and 175.2 → 152.9 ms to load and render from memory with a ready worker. These intervals come from separate runs.

The [full comparison](../bench/pdf/upstream/results.md) gives mixed results for smaller pages. The masked RGB control bypasses the shortcut and had higher median render times in all three comparisons. Its isolated run split evenly across 32 pairs, with 132.0 → 136.8 ms medians. The [original proposal](../bench/pdf/upstream/PR.md) covered opaque 8-bit grayscale bitmaps. Mozilla subsequently merged [a separate implementation](https://github.com/mozilla/pdf.js/pull/22865).

### Firefox and the masked RGB control

In [Firefox 159 on Linux](../bench/pdf/upstream/results.md), the median time to create the scan bitmap fell from 154.5 to 136 ms in eight pairs. The candidate was faster in seven. The uninstrumented page render split evenly across 12 pairs (211.5 → 205.5 ms). The masked RGB control had 17 ms median bitmap creation on both builds and 131 → 129.5 ms for the page. The scan bitmap result reproduced across browsers. The effect on full-page rendering remains uncertain.

Using the same stock build twice in Chromium, the masked page medians were 129.1 and 125.5 ms. Yet the second label took longer in 11 of 16 pairs, with a median paired difference of +13.1 ms. The earlier isolated stock versus patch comparison had a +1.2 ms median paired difference. Independent medians and paired differences can disagree on these short runs. The identical-build comparison demonstrates timing variability and cannot rule out a regression.

### DeviceGray worker backport

Sidelit and Scorro PDF use PDF.js 6.5.438 with a [backport](../patches/pdfjs-dist@6.5.438.patch) of the grayscale conversion from Mozilla’s [merged change](https://github.com/mozilla/pdf.js/commit/22b4b860efe47c0f40ee24639da6ad91ed96668c). The worker decodes samples first, then uses the existing endian-aware `grayToRGBA` helper and fills incomplete rows with opaque black. Masks, forced RGBA, resampling and environments without bitmap support keep the release’s original paths.

In [six profiled pairs](../bench/pdf/results/devicegray-profile.jsonl), median bitmap creation for the generated 2048 × 3072 scan fell from 98.5 to 85.5 ms. On Mozilla’s smaller grayscale fixture it fell from 12.4 to 8.4 ms. The masked and research-paper controls were slower in that run. The [independent run without probes](../bench/pdf/results/devicegray-repeat.jsonl) measured the first page from in-memory bytes with an initialized worker. Both runs used Linux Chromium 159.0.8154.6. Each pair alternated order. These measurements exclude file transfer and worker startup.

| First page | Stock median (ms) | Backport median (ms) | Faster pairs |
|---|---:|---:|---:|
| Generated scan | 195.9 | 169.1 | 6/8 |
| Masked RGB | 210.5 | 189.4 | 4/8 |
| Research paper | 271.7 | 252.7 | 7/8 |
| RGB | 62.9 | 49.9 | 7/8 |

The control pages bypass the new conversion. Their timings varied between runs and the bundled worker also uses a different minifier. Avoid generalizing the scan improvement to all PDFs. The [reader comparison](../bench/pdf/results/devicegray-worker-fidelity.jsonl) matched all 43 backing dimensions, RGBA digests and text digests across six documents. See [reproduction steps](../bench/pdf/README.md#devicegray-backport).

### Sustained PDF reading

The [100-turn test](../bench/pdf/README.md#sustained-reading) adds ten jumps, 30 zoom-ins and ten returns to fit width per session. It ran in Linux Chromium 159 against the production desktop frontend with the mocked bridge. The 390 px viewport uses 2× pixel density. Each cell below describes one session, with times in milliseconds. The [full report](../bench/pdf/results/sustained.md) includes every run and the [raw samples](../bench/pdf/results/README.md).

| PDF | Width | Fit median before → after | After pause | Immediate | All turns p95 | Peak renderer MiB before → after |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Atlas | 1280 | 11 → 14 | 9 | 60 | 78 | 709 → 755 |
| Atlas | 390 | 43 → 12 | 9 | 60.5 | 82 | 595 → 587 |
| Scans | 1280 | 11 → 15 | 5 | 111 | 152 | 474 → 491 |
| Scans | 390 | 40.5 → 7.5 | 4.5 | 115 | 138 | 443 → 415 |

Repeated zooms on narrow screens could evict the original fit-width frame because more intermediate sizes qualified for caching. Keeping that frame in one of the two existing slots saved a redraw. Turn times after a 350 ms pause and immediate turns are medians from the revised cache. The other comparisons were mixed. At 390 px, median turns across the whole route rose from 51 to 59 ms for the atlas and 99 to 113.5 ms for scans. The independent sessions do not establish a general navigation or memory improvement.

The original atlas run repeated the same 110 distinct pages three times without closing. Renderer RSS after each 100 turns was 591, 615 and 628 MiB. The high-water marks were 707, 751 and 757 MiB. After closing and collecting garbage, renderer RSS was still 335 MiB against 143 MiB at startup. The page JS heap was 8 MiB, DOM counts fell below baseline and both workers exited. Most growth occurred on the first pass. This does not establish a bound for reading new pages indefinitely.

In a separate atlas diagnostic, forcing main-thread canvas drawing lowered peak renderer memory from 712 to 614 MiB. Both configurations still showed rising RSS. Keep the normal drawing policy pending evidence on UI responsiveness. The next bottleneck for immediate scan turns is the cost of drawing a page before the 120 ms preparation timer can run.

### Batching short vector paths in PDF.js

The [experiment](../bench/pdf/README.md#short-vector-paths) groups short paths and their bounding boxes into one transferable buffer per eligible chunk. A single atlas page has a chart background and 1,500 points. The [drawing worker check](../bench/pdf/path-check.mjs) observed the same 1,501 commands, coordinates and bounds in the same order, backed by two buffers instead of 3,002. Batching still allocates the original arrays before copying. It reduces the number of buffers crossing the worker boundary while keeping the drawing operations intact.

The [sustained comparison](../bench/pdf/results/path.md) uses the same fit-width viewer on both sides. Each row compares stock → batched in fresh Linux Chromium processes. The earlier 757 MiB peak used the older cache. Times are medians in milliseconds across the indicated actions. The 390 px sessions cover one cycle at DPR 2.

| Width | Turns per build | Peak renderer MiB | RSS at last jump MiB | Turn ms | Jump ms | Zoom ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1280 | 300 | 785 → 710 | 641 → 590 | 60.5 → 55 | 63.5 → 56.5 | 72.5 → 76 |
| 1280 repeat | 300 | 778 → 726 | 646 → 587 | 66 → 62 | 72.5 → 65 | 81.5 → 86.5 |
| 1280 stock first | 300 | 783 → 724 | 635 → 605 | 69 → 62 | 69 → 64 | 81.5 → 85 |
| 390 | 100 | 585 → 457 | 540 → 409 | 60.5 → 50 | 64.5 → 53.5 | 50 → 55 |

Across the three desktop pairs, peak memory fell by 52–75 MiB and median turns took 4–7 ms less. Median zoom took 3.5–5 ms longer in all four pairs. RSS still rose on repeated visits. At 1280 px in the first pair the difference at the end of each cycle narrowed from 121 to 69 to 51 MiB. An independent trial reusing the selectable text layer across zooms with stock PDF.js peaked at 753 MiB and took 77 ms per zoom. We dropped that trial.

Keep the worker experiment out of distribution. [SID-149](https://linear.app/steppe-ai/issue/SID-149/maintain-targeted-pdfjs-performance-improvements-upstream) tracks reproduction against unminified upstream sources. Check zoom latency, allocation cost on pages with few paths and retention of a whole chunk by a single view. Extend measurements to unrelated vector-heavy papers and Firefox before proposing an upstream change. The [grayscale PR](https://github.com/mozilla/pdf.js/pull/22804) is independent.

### Allocating PDF paths directly

The [direct experiment](../bench/pdf/README.md#direct-path-allocation) writes the evaluator’s coordinates and bounds into their final Float32 views. The atlas used 12 backing buffers instead of 3,002 for one page. The earlier batching method transferred two after first allocating the original 3,002. Direct allocation still creates two views per path.

In [Sidelit’s 300-turn test](../bench/pdf/results/direct.md), the standalone direct run peaked at 701 MiB. A fresh pair comparing batching → direct allocation gave 727 → 716 MiB peak, 593 → 591 MiB at the final jump, 63 → 59 ms median turns and 84.5 ms median zoom on both. The direct run had a longer maximum frame gap (109 → 119 ms). A single pair gives limited evidence of additional benefit over batching.

In [upstream PDF.js](../bench/pdf/upstream/paths.md) without the viewer, direct allocation lowered Chromium peak renderer memory from 504 → 423 and 525 → 449 MiB. Zoom took 3.2–10.6 ms longer in Chromium and 6 ms longer in Firefox. The original research figure used six buffers instead of 106, but their total capacity more than doubled. Keep the experiment separate from the grayscale PR and the distributed reader pending a closer look at zoom and sparse-page allocation.

### PDF zoom and bitmap transfer

[Mozilla PR #22751](https://github.com/mozilla/pdf.js/pull/22751#issuecomment-7892542490) already addresses the short path transfer cost. We [measured its diff](../bench/pdf/upstream/pr22751.md) on the same generic Chromium workload. The upstream comment covers the original issue attachment. Peak renderer memory fell by 68 and 73 MiB. Zoom took 4.7 ms longer in one pair and 0.1 ms less in the other.

[Moving the worker request ahead of the next animation frame](../bench/pdf/upstream/replay.md) gave inconsistent results. Transferring the completed bitmap instead of copying it to a 2D context had a larger effect. The [initial desktop test](../bench/pdf/results/reader-zoom.md) used stock PDF.js and a warm atlas page at 1280 px. Median click to replacement canvas with selectable text fell from 83.2 → 52.3 ms in Chromium, 133.5 → 94 ms in Firefox and 211 → 198 ms in WebKit. The [direct allocation experiment with the same change](../bench/pdf/results/direct-zoom.md) also beat its stock control at laptop width in all three browsers. At 390 px results were less consistent. WebKit rose from 126.5 → 142.5 ms, then fell from 133.5 → 129 ms on [repeat](../bench/pdf/results/reader-zoom-webkit-repeat.md). These Linux viewports do not establish performance on physical phones.

The [first 100-turn pair](../bench/pdf/results/bitmap.md) showed a Chromium renderer peak of 693 → 914 MiB. The [disposal tests](../bench/pdf/results/README.md#pdf-zoom) led to two reusable, cleared surfaces per document. In that [paired run](../bench/pdf/results/pair.md) median zoom fell from 92 → 60 ms, median turns were 68.5 → 69 ms and peak was 723 → 721 MiB. Memory at fit after garbage collection still rose from 492 → 615 MiB. After closing and collecting it was 311 → 318 MiB. Treat this as a live memory tradeoff. Repeat on native WebKit before drawing conclusions for desktop users.

The [initial six paired measurements](../bench/pdf/results/final-zoom.md) used stock PDF.js, two reusable surfaces and the same warmed atlas page. At 1280 px median zoom fell from 62.7 → 51.4 ms in Chromium, 132 → 98 ms in Firefox and 185.5 → 169.5 ms in WebKit. At 390 px the corresponding medians were 48.5 → 37.3, 68.5 → 60.5 and 151 → 137.5 ms. Faster medians do not imply every step improved. WebKit won only 16 of 30 narrow zooms, 200% at laptop width took 3.5 ms longer in WebKit, and Chromium’s median return to fit at 390 px rose from 9.3 to 15.7 ms even though the original canvas was reused.

### Reclaiming retired zoom canvases

Clearing a bitmap and setting its canvas width to zero still left memory tied to the two spare elements. The viewer now keeps weak references so the browser can collect them while the PDF remains open. In the [single-page check](../bench/pdf/results/zoom-memory.md), RSS immediately after five zoom cycles was similar at 1280 px (388 → 385 MiB). After forced collection it fell from 367 → 257 MiB. At 390 px the figures were 276 → 274 MiB before collection and 255 → 214 MiB afterward. The app does not request collection or control when it happens.

[Two 100-turn pairs](../bench/pdf/results/reclaim.md) reversed build order between rounds. Chromium peak renderer RSS fell from 785 → 724 and 761 → 711 MiB. At fit after collection, live memory fell from 648 → 485 and 629 → 504 MiB. Zoom medians were 55 → 54.5 and 59 → 58.5 ms. Page turn medians moved in opposite directions and p95 rose in both pairs (92 → 94 and 94 → 111 ms). Neither comparison demonstrates faster page turns.

With weak references, [zoom against the original 2D control](../bench/pdf/results/reclaim-zoom.md) took 84.9 → 66 ms in Chromium, 108.5 → 83.5 ms in Firefox and 174 → 139 ms in WebKit at 1280 px. At 390 px, Chromium and Firefox improved, but WebKit moved from 149 → 152 ms with 17 of 30 zooms faster. The narrow WebKit result remains mixed across runs.

### Zooming in continuous scroll

The shared PDF reader used to draw up to five sheets at every zoom level once the window was warm. Zoom and width changes now draw the anchored sheet first, then any other visible sheets. Prefetch starts 120 ms after the last visible raster settles. Scrolling ends the pause. The five-sheet limit and the 2.5-million-pixel budget per sheet stay the same.

[Six paired cycles per case](../bench/pdf/results/continuous.jsonl) compared production playground builds on Linux with Chromium 159.0.8154.6 and stock PDF.js 6.5.438. Each cycle zoomed from fit through 125%, 150%, 200% and back to fit on page 4. The medians below cover the whole sequence in milliseconds. The [benchmark](../bench/pdf/README.md#continuous-pdf-zoom) waits for the visible pages and selectable text at every step, then separately checks the full five-sheet window after returning to fit.

| Generated PDF | Width (CSS px) | Visible pages (ms) | Time saved | All five ready (ms) |
|---|---:|---:|---:|---:|
| Vector atlas | 1280 | 847 → 270 | 68% | 923.5 → 613.5 |
| Vector atlas | 390 | 804 → 376 | 53% | 842 → 617.5 |
| Grayscale scans | 1280 | 1355 → 499.5 | 63% | 1381.5 → 1010.5 |
| Grayscale scans | 390 | 1321.5 → 728.5 | 45% | 1371.5 → 1144 |

Both intervals improved in all 24 pairs. Across the four checkpoints in each cycle, the old reader had 16 offscreen sheets mounted in total at desktop width and 13 at phone width. The revised reader had zero in both cases. In a separate pass, visible page dimensions, RGBA digests and text matched at every scale. These are browser viewport measurements on synthetic documents.

Prefetch finishes later relative to the visible page. On desktop scans the median wait from the last visible update to the full window rose from 21 to 511 ms. The next page may still be drawing if the reader scrolls immediately after zooming.

### Consecutive PDF turns

At fit width on files up to 8 MiB, taking a prepared page starts the next one as soon as the current canvas and selectable text finish. Other turns retain the 120 ms delay after the first page. This keeps one speculative frame and cleans up the previous decoded page before preparing another.

In [two alternating Chromium pairs](../bench/pdf/results/forward.md) on the generated vector atlas at 1280 px, each run covered 100 turns with a 350 ms pause before each group of ten. Median turn times fell from 67 to 41 ms and 70.5 to 57 ms. The 95th percentile fell from 105 to 79 ms and 114 to 96 ms. Worst turns fell from 146 to 130 ms and 163 to 150 ms. Peak renderer RSS rose by 16 and 19 MiB. Median zoom took 64.5 → 65 ms and 65 → 75.5 ms. These results apply to sustained forward reading on this fixture. Jumps, zoom and the first turn after a pause did not consistently improve.

[Keeping two decoded pages](../bench/pdf/results/overlap.md) raised peak RSS by 39 and 32 MiB and left the second pair’s 95th percentile unchanged. We kept the single decoded page limit. The [fidelity run](../bench/pdf/results/forward-fidelity.jsonl) matched all 100 canvas sizes, pixel and selectable text digests at 390 and 1280 px.

### Opening a PDF from another machine

The desktop reader prepares the viewer and workers when a PDF arrives in the background. The file stays on the host until tab activation. Continuous scrolling draws the opening page first, then mounts up to four neighbors.

In a Linux WebKit spot check at 1280 × 820, the mock bridge returned the bytes of a 15-page, 1,479,346-byte research PDF from memory. We alternated production builds for five fresh windows per case and measured until a frame contained both the first canvas and selectable text.

| Start | Previous single-page median | Continuous median | Continuous range |
| --- | ---: | ---: | ---: |
| Activate a tab 900 ms after it arrived behind Markdown | 954 ms | 760 ms | 609–852 ms |
| Open immediately in an empty window | 1,050 ms | 1,010 ms | 896–1,830 ms |

Immediate opens were too variable to establish a gain. Neither case measured the network or native bridge. Separately, the [loopback test](../src-tauri/src/remote/tests.rs) took a median 67 ms over seven reads of a synthetic file of the same size in two requests, using a release host and debug client. Real handoffs also depend on host discovery, connection latency and throughput. Worker startup overlaps the read, so adding these medians would overstate the work that must happen in sequence.

### Desktop reading session

Run `pnpm bench:reading` on an idle machine. It builds the production app and measures three fresh Chromium windows at each of 390 and 1280 pixels wide. The mocked desktop bridge supplies a 64-section Markdown report and a 32-page PDF. [The driver](../browser/reading-session.perf.ts) records median times from queuing the Markdown to the ready article, opening the PDF to a finished first canvas and selectable text, opening Find, searching through the last page to a visible highlight, and returning to the ready Markdown tab. Search includes the 180 ms typing delay. The frame metric is the median of the longest gaps sampled in those steps. Each step must finish within ten seconds. Editor mounts on return, document writes and page errors fail the run.

The benchmark workflow adds `test-results/reading-session.md` to its summary. These numbers exclude disk, native window creation and network latency. Use the [PDF benchmark](../bench/pdf/README.md) for sustained page turns, memory and pixel fidelity.

### Mac Text View in the packaged application

Run `python3 bench/engines/mac-integrated.py 20` with the isolated background `SIDELIT_TEST_BINARY` described in [development](development.md#desktop-smoke-tests). Two small visits include the opt-in. Each generated large path opens twice and closes to Home after a distant Find. Recovery stays enabled. The driver verifies unchanged files and background operation. [Raw sessions](../bench/engines/results/integrated) below are chronological. Replay each with `python3 bench/engines/mac-integrated.py --summary FILE`.

| Physical M2 Pro, generated report | Visits | Family peak MiB | First ms | Ready ms | Find ms |
|---|---:|---:|---:|---:|---:|
| Initial string bridge | 20 | 636.6 | 55/69 | 166.5/181 | 33/50 |
| Binary bridge, compact runs, early preview | 20 | 468.9 | 43/57 | 156/164 | 34/49 |
| Same | 40 | 501.5 | 47/60 | 147.5/164 | 33/48 |
| Repeat | 40 | 530.0 | 44/59 | 146/161 | 33/51 |
| Also reuse cleared TextKit view | 40 | 539.2 | 42.5/57 | 151.5/166 | 33/48 |
| Repeat | 40 | 476.5 | 44.5/66 | 149/166 | 33/49 |

Times are median/worst. First and ready measure driver start through a web frame seeing acknowledgement of the first and final native text installs. Positioning and compositor paint can finish later. Find measures input through a frame observing successful Foundation search, selection and a nonempty intersecting TextKit character rectangle. This workload omits the WKWebView scrolling sequence. It measures a different renderer and search API. Peak sums simultaneous app, WebContent, GPU and Networking physical footprints with maximum sample gaps of 92–95 ms. The 40-visit peak and worst first screen still miss budget. Keep per-session teardown because reusing the view did not reliably lower the peak.

### Local host snapshot transfer

Run `cargo build --locked --manifest-path host/Cargo.toml` and then `python3 -I bench/host-snapshot.py`. The benchmark starts an isolated debug host and times the CLI process, Unix socket, validation and output pipe. It compares every byte of generated 1, 17 and 64 MiB payloads. The data has a PDF header and padding. Results exclude rendering, networking, Tern packaging and bb staging. Compare matching build profiles and record individual samples.

## Remote access experiments

See the [live host and Tern comparison](../bench/remote/README.md#live-sidelit-host-and-tern) for measured first-page latency, bytes and range cancellation checks. The [packaged Mac handoff benchmark](../bench/remote/README.md#packaged-mac-pdf-handoffs) compares whole-file and progressive desktop clients over loopback.

[Generated transfer and switching results](../bench/remote/README.md) compare full snapshots, two PDF range sizes and two Markdown preview strategies. Run `pnpm bench:remote` for transport and `SWITCH_ONLY=1 pnpm bench:remote` for parser cancellation and renderer memory. The fixtures run on Linux in Chromium over a loopback simulator. Measure the live host and the native reader separately.
