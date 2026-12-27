# Looking up citations in real research reports

These four completed Local Deep Research exports came from a separate private workspace. They contain irregular headings, Markdown tables, inline citations, long paragraphs and thousands of links. In the largest file the final ordinary prose begins about 36% of the way through the source. Measuring only prose misses much of the bibliography. The test searches for a unique phrase in the last 1% of each report and verifies eight more passages spread over the document.

Only numeric measurements, tool versions, build identifiers and anonymous input sizes are recorded. The exports, filenames, URLs and search strings remain outside this repository. No live research service or paid inference is needed. The files are private, so exact reproduction requires the original exports. Use the same harness with your own reports to check whether these results generalize.

## Synchronous parsing

[The first six pairs](parse-entries.jsonl) and [six more with the opposite starting order](parse-confirm.jsonl) compare the JavaScript parser in `c3fb100` with the new bibliography path. Both versions share the document model and search implementation. One untimed warmup per report per process compares the full tree, nested positions, heading IDs and nine sets of search results. Timed rounds check the same search results and keep tree comparison outside the clock. The first run used an earlier form of the shortcut. The confirmation restricts it to verified regions and rejects repeated dots in URLs.

| Bytes | Blocks | First parse comparison, ms | Confirmation, ms | Nine indexed queries in confirmation, ms |
| ---: | ---: | ---: | ---: | ---: |
| 782,091 | 1,731 | 579 → 443 | 657 → 508 | 15 → 14 |
| 1,601,632 | 5,243 | 1,147 → 687 | 1,281 → 733 | 24 → 26 |
| 2,020,509 | 7,047 | 1,449 → 864 | 1,682 → 1,014 | 29 → 36 |
| 2,741,718 | 9,305 | 2,020 → 895 | 2,368 → 1,030 | 40 → 36 |

All 48 parse pairs improved. Query-only differences went in both directions. An earlier experiment replacing every character with spaces was discarded. That approach left the Markdown tokenizer processing most of the original input and a marker length check caused repeated fallback. Grouping consecutive safe entries into one marker removes that work. [Parser tests](../../../tests/scorro-sources.test.ts) check uncertain titles, reference conflicts, literal blocks and mixed line endings.

## Browser protocol

Each sample starts a fresh Chromium process at 1280 × 860. The report and terms are already in memory at the starting frame. The continuous reader receives the entire input and searches at the earliest navigable state. Section view loads a complete model, mounts the first section and uses the same whole-document indexed search. The result clock ends after two frames with the exact phrase visible. The opening clock also waits for the requested view to finish mounting, fonts and a frame. For a section this excludes the rest of the document. Each sample records frame intervals and renderer memory separately.

Eight further indexed jumps must yield an exact DOM range, selection quote and source offset. For whole-document browser Find the section reader first disposes its view and opens the complete document in a continuous reader. The driver verifies model reuse, the full block count, exact native selection and visible placement. The conversion and native call are separate measurements. All runs replace the reader, wait for teardown and check DOM retention after forced collection. The route sums opening, eight verified jumps, conversion if applicable and native Find. It excludes memory sampling and selection assertions between jumps.

These are medians on shared Linux. The six-pair browser runs used CPUs 2–5 and four-pair runs used CPUs 0–1. Concurrent work and processor placement affect timing. Compare paired values within each run. Linux renderer peak RSS includes the host page and excludes other browser processes. Browser Find after eight jumps is different from immediate browser Find.

## Continuous reader

The driver compares production builds, replacing only the parser in the control. Both use the same continuous reader. The first attempt reused Vite build settings, which caused the second build to overwrite the first. Those results are invalid and excluded. The runner now creates independent settings, checks the parser signature in both emitted workers and verifies the loaded worker filename on every page.

[Six pairs on four CPUs](reports-full.jsonl) and [four pairs on two CPUs](full-repeat.jsonl) use opposite starting orders. Times are milliseconds. The earlier engine is on the left.

| Bytes | Visible result, six pairs | Visible result, four pairs | Longest interval, six pairs | Browser Find, six pairs | Opening peak, six pairs, MiB |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 782,091 | 1,029 → 1,057 | 1,062 → 1,031 | 82 → 106 | 59 → 66 | 258 → 254 |
| 1,601,632 | 2,027 → 1,198 | 2,216 → 1,440 | 147 → 113 | 633 → 624 | 287 → 238 |
| 2,020,509 | 2,138 → 1,975 | 2,710 → 1,771 | 86 → 92 | 874 → 938 | 301 → 271 |
| 2,741,718 | 2,621 → 1,607 | 3,397 → 1,838 | 93 → 73 | 1,081 → 1,115 | 352 → 281 |

The largest three reports reached the exact result sooner in 28/30 pairs. On the largest, the complete route took 4,020 → 3,118 ms in the six-pair run and 5,028 → 3,589 ms in the four-pair run. The smallest had few eligible entries and showed little end-to-end change. Native Find on the largest took longer at the median in both comparisons. Longest frames moved in both directions. These are wins for indexed lookup and memory, with remaining browser layout costs.

## Section view

A section view is useful for lookup panes. Indexed search covers the complete model. Browser Find, selection, assistive technology and printing cover only the mounted part. Provide a continuous reader for the whole paper. The section measurements include the initial section and a jump to the last citation. They do not represent completion of a full DOM.

Both views use the updated parser. [Six pairs](reports-sections.jsonl) and [four more starting in reverse order](sections-repeat.jsonl) compare the continuous reader on the left with the opt-in section view on the right. The first comparison uses a single build and predates the worker filename field.

| Bytes | Visible result, six pairs | Visible result, four pairs | Opening peak, six pairs, MiB | Eight further jumps, six pairs | Cost to mount whole paper from section, six pairs |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 782,091 | 952 → 760 | 912 → 847 | 255 → 188 | 246 → 298 | 432 |
| 1,601,632 | 1,230 → 1,013 | 1,332 → 1,025 | 234 → 212 | 302 → 304 | 131 |
| 2,020,509 | 1,745 → 1,280 | 1,691 → 1,431 | 268 → 253 | 365 → 335 | 300 |
| 2,741,718 | 1,649 → 1,444 | 1,730 → 1,508 | 281 → 264 | 340 → 290 | 259 |

Section view reached the result sooner in 36/40 pairs and had lower peak RSS on opening in all 40. Moving through many sections can be slower on a smaller paper because a new renderer resolves references for each interval. On the largest report a route that ends with whole-paper browser Find took 3,026 → 3,130 ms and 3,092 → 3,385 ms. Keep continuous reading for that workflow.

## Reproduce

Use Node 26, pnpm, Chromium and Git history containing `c3fb100`. Set the directory to a private folder of plain UTF-8 Markdown exports outside the checkout. The driver selects regular `.md` files from 512 KiB through 4 MiB, with distinct sizes. It needs nine distinct, unique plain phrases. See [the selector](inputs.mjs). All browser requests are restricted to the local preview origin. Timing logs contain no report text.

```sh
export SCORRO_REPORT_DIR=/path/to/private/exports
z=bench/corpus/sections
taskset -c 0-3 pnpm exec node "$z/parse.mjs" 6 > /tmp/parse.jsonl
taskset -c 0,1 pnpm exec node "$z/parse.mjs" 6 --reverse > /tmp/parse-repeat.jsonl
taskset -c 2-5 pnpm exec node "$z/run.mjs" 6 chromium --baseline > /tmp/full.jsonl
taskset -c 0,1 pnpm exec node "$z/run.mjs" 4 chromium --reverse --baseline > /tmp/full-repeat.jsonl
taskset -c 2-5 pnpm exec node "$z/run.mjs" 6 chromium --reverse > /tmp/section.jsonl
taskset -c 0,1 pnpm exec node "$z/run.mjs" 4 chromium > /tmp/section-repeat.jsonl
pnpm exec node "$z/summary.mjs" /tmp/parse{,-repeat}.jsonl /tmp/full{,-repeat}.jsonl /tmp/section{,-repeat}.jsonl
```
