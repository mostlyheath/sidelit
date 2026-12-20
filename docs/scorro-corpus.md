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

## Local run on 19 December 2026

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

The first exploratory run exposed the 89,935-byte table. Its opening paragraph took 690 ms, readiness 706 ms, the longest opening gap 287 ms, and peak renderer memory reached 437 MiB. With early preview, parsing for simple table rows and batched delivery and rendering, those measurements were 73 ms, 573 ms, 79 ms and 331 MiB. The entire table still takes over half a second. The benchmark now checks every row in order.

These figures compare the initial and final sequences of three opens on a shared host. We tried several batch sizes in between. Moving the preview threshold from 131,072 to 32,768 UTF-16 units also brought the nested lists’ first line from 314 ms in the previous trial to 77 ms here. Only the final run has retained raw samples. The harness also gained long-task observation and began checking the first line instead of the entire opening paragraph, which fits on a single line in this case. Use these as local observations. A controlled comparison would alternate builds with identical instrumentation.
