The chart compares Scorro and markdown-it on three Markdown reports using the December 26 snapshot and the 0.1.0 release. Separate trials cover [large research papers](#large-research-papers), [PDF zoom and scans](#pdf-zoom-and-scans), [opening Windows files in bb](#windows-line-endings-in-bb), [editing a query](#typing-and-correcting-a-query) and [streaming code](#streaming-code).

## Browser timings

Choose a build and report size. **Bold numbers** show the median of four first opens. The range shows the fastest and slowest observations. Shorter bars are faster within each pair.

```widget
timings
```

## What changed

On the 2.75 MB report, Scorro’s median Browser Find time fell from **1,250 ms** in 0.1.0 to **173 ms** on [`7c40476`](https://github.com/mostlyheath/sidelit/commit/7c40476969a47265f0ad5055fb3f81d4cefd089f). The first paragraph appeared in 32 ms on that build, but the complete DOM took 1,645 ms, up from 713 ms.

The earlier renderer deferred layout for much of the report. When you searched, Chromium had to calculate styles and lay out text before it could reveal the match. Scorro now does more of that work as the report opens on desktop. The [Chromium traces](https://github.com/mostlyheath/sidelit/blob/7c40476969a47265f0ad5055fb3f81d4cefd089f/docs/performance.md#progressive-desktop-layout-and-native-find) show where the time went.

## Parsing and opening from source

In a separate 12-round trial on the same large report, Scorro showed the first paragraph in **32 ms**. Complete DOM took **1,486 ms** for Scorro and **1,359 ms** for markdown-it. Browser Find after scrolling took **160 ms** for Scorro and **214 ms** for markdown-it. The chart above retains the earlier three-size comparison.

On `main`, the synchronous parser now shares the worker’s optimizations for large files. These are median times in milliseconds across six warmed Node runs. Scorro produces a document with headings and source positions. The markdown-it column measures tokenization. Neither clock includes drawing a page.

| Document | Previous Scorro | Current Scorro | markdown-it tokens |
| --- | ---: | ---: | ---: |
| 2.75 MB report | 5,449 | 80 | 133 |
| 2,000 paragraphs | 444 | 6.1 | 10.9 |
| Technical guide | 131 | 66.6 | 1.9 |

Simple prose benefits most. Tables, code and links in the technical guide still take more work. Scorro builds some inline nodes on demand. On the large report, parsing, searching and walking every node together took 158 ms. [See the samples and reproduction steps](https://github.com/mostlyheath/sidelit/tree/main/bench/competitive/results/shared-parser).

## What the clocks measure

- **First paragraph** ends when the opening paragraph is visible. Scorro can show a preview while a worker parses the document.
- **Complete DOM** ends one frame after the last content is added. Offscreen layout and painting can continue.
- **Browser Find** starts after a scripted scroll and return to the top. Chromium’s `window.find` searches for a reference near the end. The timer includes centering the selection and waiting two frames to verify it’s visible. Scorro’s [indexed search](/navigation/#find-and-reveal) uses a separate API.

## Reproduce the comparison

Each run alternated Scorro and markdown-it 14.3.4 in fresh Chromium 159 processes on Linux with eight logical CPUs and a 1280 × 860 viewport. Modules and input were already loaded. The raw files include two additional opens per process, excluded from the chart.

The reports have matching SHA-256 hashes across runs. Their regular sections and repeated formulas favor Scorro. The builds ran on separate days, so machine load can affect the comparison. Test with your own documents before drawing conclusions.

- **December 26, 2026** · [Main samples](/downloads/scorro-7c40476.json) · [Run the paired benchmark](https://github.com/mostlyheath/sidelit/tree/7c40476969a47265f0ad5055fb3f81d4cefd089f/bench/competitive#reproduce)
- **December 21, 2026** · [0.1.0 samples](/downloads/scorro-0.1.0.json) · [Reproduce the release run](https://github.com/mostlyheath/sidelit/tree/7c40476969a47265f0ad5055fb3f81d4cefd089f/bench/competitive#scorro-010)

## Looking up citations in real reports

We measured four completed Local Deep Research reports ranging from 782 kB to 2.74 MB. They include dense citation lists, thousands of links, tables and long paragraphs. Each run searched for a phrase in the last 1% of the report as soon as the reader could navigate, then checked eight more passages against the source.

| Report | Earlier continuous reader | With bibliography optimization | Peak renderer memory on opening |
| --- | ---: | ---: | ---: |
| 782 kB | 1,029 ms | 1,057 ms | 258 → 254 MiB |
| 1.60 MB | 2,027 ms | 1,198 ms | 287 → 238 MiB |
| 2.02 MB | 2,138 ms | 1,975 ms | 301 → 271 MiB |
| 2.74 MB | 2,621 ms | 1,607 ms | 352 → 281 MiB |

These are medians from six alternating pairs in Chromium on shared Linux. The clock starts with Markdown in memory and ends when the exact match is visible. The largest report reached its citation sooner in all six pairs and all four repeat pairs. The smallest showed little change. Native browser Find after navigation took slightly longer on the largest report. It still took about a second.

For apps that show one passage at a time, the optional [section view](/navigation/#read-one-section-at-a-time) reached the first result sooner in 36 of 40 comparisons against the updated continuous reader. Browser Find and printing are limited to the mounted section. Switching to a whole paper costs another render. Keep the continuous reader for people who need to scroll, search or print across the entire report.

These changes are available in a [source build](/updates/#build-from-source). See the [anonymized samples and local benchmark commands](https://github.com/mostlyheath/sidelit/tree/main/bench/corpus/sections) to test your own reports.

## Large research papers

The source build can show an introduction while Scorro checks the rest of a paper for references. In a synthetic 1.11 MB Markdown supplement with 640 sections, 3,840 numeric citations, wrapped prose, tables and equations, the bb reader reached a visible search result at the end in **608 ms**, down from **1,208 ms**. The search began during opening. All six pairs improved.

| Median in Chromium | Earlier source | New source |
| --- | ---: | ---: |
| First paragraph, fresh open | 379 ms | 239 ms |
| Complete reader, fresh open | 1,836 ms | 1,085 ms |
| Complete reader, repeat open | 1,557 ms | 891 ms |
| Indexed query after readiness | 19.8 ms | 11.3 ms |

The [Markdown runs](https://github.com/mostlyheath/sidelit/blob/main/bench/wasm-parser/papers.md) compare the parser and preview changes with `f51dba1` on shared Linux using an in-memory file host. Each row uses six alternating pairs. A repeat open mounts a fresh frame with cached assets. Native browser Find is separate. It took longer after scrolling in all three standalone runs at the median. The manual control showed its first paragraph earlier but did not consistently finish sooner.

For PDF applications, [preparing a parser](/pdf-api/#worker-setup) while a person chooses a file reduced median selection to first page from 273 to 166 ms on a generated 1,200-page, 50.8 MiB paper. The [PDF study](https://github.com/mostlyheath/sidelit/tree/main/bench/pdf/research) used a 350 ms picker pause. Immediate selection left little time to save. Neither change is in the 0.1.0 downloads.

### Near the file limit

In a later [Chromium study](https://github.com/mostlyheath/sidelit/tree/main/bench/competitive/results/paper-frames), the playground opened a 4,187,210-byte paper from disk and searched for its last reference. Median time from file handoff to a visible [indexed result](/navigation/#search-during-opening) fell from **1,098 to 583 ms** across eight opens per build in two sessions. The source build kept drawing after the jump. Native browser Find immediately after readiness still took **1,780 ms** through selection and centering. Use indexed search when your app needs to take a reader directly to a passage.

The study also tracks frame intervals on a 2.23 MB paper. In the last 16 pairs, median time to complete the page fell from 1,628 to 1,493 ms. Both builds had three opening frame intervals over 50 ms at the median. Browser Find after scrolling took 166 ms through visible selection, close to the earlier 167 ms. It took longer in two previous runs. On a 609 kB supplement with 960 linked definitions, synchronous parsing fell from 418 to 115 ms. A second run with the starting order reversed measured 494 to 127 ms.

A [420-equation calibration paper](https://github.com/mostlyheath/sidelit/tree/main/bench/corpus/equations) reached ready in 1,450 ms, down from 1,643 ms on the Chromium repeat. Native Find took 8 ms longer. For a [60 MiB scanned PDF](https://github.com/mostlyheath/sidelit/tree/main/bench/pdf/scans), median renderer peak during navigation fell from 407 to 359 MiB. Navigation time varied. These source changes are separate from the archived downloads.

## PDF zoom and scans

The December 28 [playground comparison](https://github.com/mostlyheath/sidelit/blob/main/bench/pdf/README.md#continuous-pdf-zoom) measured a full zoom cycle in continuous scroll. Starting at fit width, the test zoomed to 125%, 150%, 200% and back to fit. Each step waited for the visible pages and selectable text. These are medians from six alternating pairs per case in Linux Chromium, with stock PDF.js in both builds.

| Generated PDF | Viewport width | Earlier viewer | Visible pages first |
| --- | ---: | ---: | ---: |
| Vector atlas | 1,280 px | 847 ms | 270 ms |
| Vector atlas | 390 px | 804 ms | 376 ms |
| Grayscale scans | 1,280 px | 1,355 ms | 499.5 ms |
| Grayscale scans | 390 px | 1,321.5 ms | 728.5 ms |

Prefetch starts later. On the wider scan test the median wait **after** the last visible update until all five pages were ready rose from 21 to 511 ms. You may see the next page still drawing if you scroll immediately. [See the samples](https://github.com/mostlyheath/sidelit/blob/main/bench/pdf/results/continuous.jsonl).

A [separate worker test](https://github.com/mostlyheath/sidelit/blob/main/docs/performance.md#devicegray-worker-backport) measured a generated grayscale scan with the file already in memory and the worker ready. Median first-page time fell from 195.9 to 169.1 ms across eight pairs. Other image types use different paths. This worker change is in the [source build](/updates/#build-from-source) only. The zoom scheduling belongs to the viewer.

## Opening reports in bb

The [bb plugin](/bb/) reached a complete page **40% sooner for prose** and **33% sooner for the manual**. Scorro now reuses static reader assets and can open simple prose without starting a worker. Only the prose sample qualified for that shortcut.

| Report | First paragraph before | After | Ready before | After |
| --- | ---: | ---: | ---: | ---: |
| 2,000 paragraphs | 631.8 ms | 441.9 ms | 921.3 ms | 552.7 ms |
| 600-section manual | 746.6 ms | 491.9 ms | 1,312.1 ms | 880.5 ms |

These [opening results](https://github.com/mostlyheath/sidelit/blob/f9c1fc4/bench/wasm-parser/results/bb-open.jsonl) compare Scorro `3a3cae1` with `f9c1fc4` across five alternating pairs in headless Chromium 159. Each median measures a fresh page with the plugin already loaded and a simulated file read. The first clock stops when the first paragraph enters the DOM. The second stops when the reader reports ready.

In a [12-pair check on the manual](https://github.com/mostlyheath/sidelit/blob/f9c1fc4/bench/wasm-parser/results/bb-open-find.jsonl), median Scorro Find took 6.15 ms on both builds. Browser Find took 31.25 ms before and 30.45 ms after.

A [separate refresh trial](https://github.com/mostlyheath/sidelit/blob/f9c1fc4/bench/wasm-parser/results/bb-refresh.jsonl) compared `69ab121` with `3a3cae1`. After one sentence changed, median refresh time fell from 235 to 11.6 ms for prose and from 644.4 to 15.9 ms for the manual. The newer reader kept Find open and updated the match count.

## Windows line endings in bb

The offline worker can now use the Rust parser on eligible sections with CRLF line endings. We compared `01477fe` and `1d34e6e` using the same 600-section manual in the built bb opener on Linux. The plugin was already loaded and a simulated host supplied the text from memory.

| Median elapsed time | Before | After |
| --- | ---: | ---: |
| Fresh open to ready, Chromium | 814 ms | 637 ms |
| Repeat open to ready, Chromium | 739 ms | 547 ms |
| Open to visible indexed match, Chromium | 688 ms | 433 ms |
| Open to visible indexed match, WebKit | 1,052 ms | 695 ms |

The readiness rows use ten alternating pairs. Separate runs submitted a query as soon as Find was enabled and checked that the exact highlight in the final heading stayed visible through completion. That jump happened sooner in all ten Chromium pairs and all six WebKit pairs.

Timing the query **after** readiness told a different story. Median input to visible match rose from 4.45 to 5.45 ms in Chromium and 26 to 27.5 ms in WebKit. Native browser Find varied across runs. These results apply to the CRLF workload. [See both runs and the exact search checks](https://github.com/mostlyheath/sidelit/blob/d17d67b/bench/wasm-parser/README.md#windows-line-endings-and-indexed-jumps).

## Typing and correcting a query

On a 1,280-section manual, the median time to search as someone typed **Hawthorn** fell from **6.49 to 2.60 ms**. A seven-query typo correction fell from **5.37 to 0.034 ms**. Scorro can reuse the blocks that matched an earlier prefix.

Six unrelated searches immediately after the correction slowed from 5.69 to 7.38 ms. Those searches ran faster in isolation. The [two 60-pair runs and isolated controls](https://github.com/mostlyheath/sidelit/blob/d17d67b/bench/corpus/find-typing.md) compare the search implementation in `ad7c76c` with the changes in `01477fe`. The numbers above are confirmation medians for complete sequences of core API calls on a warm model. They exclude typing delays, drawing and scrolling.

## Streaming code

We appended 12 lines to a fenced code sample at the end of a report. Scorro checked each new revision against the previous one and kept the unchanged blocks. [Try the sample](/examples/#stream-a-code-sample) with a word split across chunks.

| Starting code body | Earlier update | Source build | Source build p95 |
| --- | ---: | ---: | ---: |
| Empty | 5.48 ms | 0.24 ms | 0.64 ms |
| 8,100 UTF-16 units | 8.22 ms | 0.61 ms | 2.10 ms |
| 24,000 UTF-16 units | 14.74 ms | 1.05 ms | 1.57 ms |

Each row reports the median and 95th percentile for model updates across 144 edits in a confirmation run. The empty sample compares against `ad7c76c`. The longer samples compare against `1d34e6e`, which already handled short fences. For the longest sample, all 12 updates **including indexed Find** took a median 14.30 ms, compared with 207.97 ms for 12 full parses with Find. These Node measurements exclude syntax coloring and layout. [Methods, limits and raw samples](https://github.com/mostlyheath/sidelit/blob/d17d67b/bench/corpus/update/stream-code.md).

In a [mounted reader](https://github.com/mostlyheath/sidelit/blob/main/bench/corpus/update/stream-mounted.md), appending to a visible TypeScript sample kept the selected text in place. In the confirmation, layout CPU time across twelve appends fell from 75 to 47 ms. Time through the final color update increased from 260 to 265 ms.

## Updating an open document

How long does a live preview take to reflect an edit? These measurements compare [incremental updates](/updates/) with reopening the same new text in Scorro. The clock stops when the reader returns the completed revision. Browser painting and later searches are timed separately.

| Edit | Update | Reopen |
| --- | ---: | ---: |
| Insert a paragraph | 29.8 ms | 423.0 ms |
| Rename and demote a heading | 18.8 ms | 363.1 ms |
| Add a list item | 49.5 ms | 1,513.3 ms |
| Add a table row | 44.2 ms | 1,566.7 ms |

The first two edits changed the middle of a 2.75 MB report. The other two changed a technical manual with 1,280 sections. Each number is the median of three fresh-page pairs in headless Chromium 159 on Linux. All four updates kept the original page heading mounted. These measurements come from [c4efd67](https://github.com/mostlyheath/sidelit/commit/c4efd67). That build used a worker to parse the replacement list or table. The [row update measurements](#editing-a-row) below cover the newer source build.

In ten paired searches on an already open page, median native Find after an insertion took 181.8 ms, compared with 172.2 ms without an edit. The heading edit was 6.1 ms faster than leaving the page idle. List and table edits were 1.1 and 3.45 ms slower respectively. These tests measure the browser search call alone.

[Method and reproduction steps](https://github.com/mostlyheath/sidelit/blob/c4efd67/docs/scorro-corpus.md#structural-updates) · [Update samples](https://github.com/mostlyheath/sidelit/blob/c4efd67/bench/corpus/update/structure.jsonl) · [Find samples](https://github.com/mostlyheath/sidelit/blob/c4efd67/bench/corpus/update/structure-find.jsonl)

## Editing a row

In [d4da212](https://github.com/mostlyheath/sidelit/commit/d4da212), Scorro can update simple rows without starting another worker. [Try inserting a row](/examples/#keep-a-table-selection) above a selected cell.

| Manual edit | Update | Reopen | First native Find after update | First native Find after reopen |
| --- | ---: | ---: | ---: | ---: |
| Add a list item | 8.2 ms | 1,239.4 ms | 83.2 ms | 60.4 ms |
| Add a table row | 8.9 ms | 1,324.3 ms | 70.9 ms | 77.9 ms |

Medians of three fresh-page pairs in Chromium 159 on Linux. These runs used the same 1,280-section manual as the earlier measurements. The update timer ends when the revision is ready. A separate timer measures the first native search for the last reference. The list edit took 22.8 ms longer on that search than reopening. The table edit saved 7.0 ms.

On a settled page, the median native search differed by less than 1 ms between editing and leaving the document alone across twelve pairs for each case. Results can vary with browser and machine load.

[Run the benchmark](https://github.com/mostlyheath/sidelit/blob/d4da212/docs/scorro-corpus.md#updates-within-lists-and-tables) · [Fresh-page samples](https://github.com/mostlyheath/sidelit/blob/d4da212/bench/corpus/update/rows.jsonl) · [Settled Find samples](https://github.com/mostlyheath/sidelit/blob/d4da212/bench/corpus/update/rows-find.jsonl)
