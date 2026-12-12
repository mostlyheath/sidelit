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
