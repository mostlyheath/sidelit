# Reading the same technical report

The question is how soon someone can read the opening paragraph, then how well they can move through the rest of the report. This benchmark has two separate experiments.

- **Renderers** normally start with the same Markdown string and a loaded module in a fresh Playwright Chromium process. Scorro, markdown-it and remark use the same viewport, article container, Plex typography and KaTeX HTML output. Sidelit's existing Read component uses its normal Crepe styles and fidelity gate. This isolates more of the rendering work.
- **Applications** start with an already running program. Each driver uses that application's normal way of getting into a document or preview. Indexing, caches, editing, app chrome, renderer versions and window sizes differ. These are observations about workflows, unsuitable for calculating cross-app speed ratios.

Use `compare-readers.mjs --paper` for a [research supplement](../wasm-parser/papers.md#standalone-reader) with numeric citations, wrapped paragraphs and an end-of-file lookup.

Use [the recorded results](results/README.md) and the raw samples in that folder together. None of these timings measure app launch, native macOS WebKit or a physical phone.

## Input and checks

The [Meridian generator](../scorro-report.ts) repeats short technical sections with late link definitions, footnotes, tables, math, emphasis and a code fence containing a false heading. It has unusually regular structure and many repeated formulas. This favors implementations that reuse equations or split on predictable headings. It says little about long unbroken sections, complex diagrams, images or arbitrary vaults.

| Report | Chapters | UTF-8 bytes | Formula and table pairs |
| --- | ---: | ---: | ---: |
| Small | 80 | 171,569 | 4 |
| Medium | 420 | 900,799 | 18 |
| Large | 1,280 | 2,747,713 | 54 |

Each renderer must show the opening paragraph onscreen, create the expected section headings, links, tables and equations, advance the scroll position and find “Hawthorn observatory archive, leaf 938” near the end. A failed assertion stops the run. This is a coverage check. Rendering can differ in other respects. Applications have separate checks because their DOM structures differ.

### Technical manual

The [Wasm trial](../wasm-parser/README.md#technical-manual-and-worker-transfer) adds a separate `--manual` comparison for 1,280 short sections with code, lists, links, tables and Unicode text. It uses the same clocks and renderer rotation as `--large`. Use `SCORRO_MANUAL=1` with the playground reopen driver for its immediate Find check. The summary rejects mixed inputs. The regular Meridian report and the published comparison stay unchanged.

## Reproduce

Use the repository's pinned pnpm and Node 24 or newer on Linux. No desktop application or external Markdown is loaded by the renderer benchmark. Build tools and benchmark dependencies stay outside the shipping app.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm bench:readers
pnpm scorro:build
pnpm exec node bench/competitive/playground.mjs > test-results/reader-comparison/playground.jsonl
pnpm exec node bench/competitive/fixtures.mjs test-results/reader-comparison/inputs
```

The first benchmark writes `test-results/reader-comparison/results.json`. Set `READER_SMOKE=1` for a quick check of the small fixture. For a complete repeat, follow the [Obsidian](obsidian.md), [VS Code](vscode.md) and [MarkText](marktext.md) notes on an isolated machine. Save the drivers' JSON lines as `obsidian.jsonl`, `vscode.jsonl` and `marktext.jsonl` beside the other two results. Use only the synthetic data. Run one job at a time.

For the [follow-up comparison](../../docs/performance.md#scorro-and-markdown-it), run `READER_PAIR=1 pnpm bench:readers`. It writes `test-results/reader-comparison/pair.json` separately. Each report gets four rounds of Scorro and markdown-it in alternating order, with three opens per browser process. Print the medians and ranges with `pnpm exec node bench/competitive/summary.mjs --pair test-results/reader-comparison`.

To compare two production builds of Scorro and markdown-it on the large report, use `--large` with [the build comparison](compare-readers.mjs). It uses the current build for markdown-it and tries all six reader orders once. Each open gets a fresh Chromium process. Both build directories must contain the renderer harness for the same input. See [the desktop typography measurements](results/desktop-type/) for the control and results.

```sh
pnpm exec node bench/competitive/compare-readers.mjs --large test-results/before-renderers test-results/reader-comparison/site > test-results/reader-comparison/large.jsonl
pnpm exec node bench/competitive/compare-readers.mjs --large --summary test-results/reader-comparison/large.jsonl
```

For a separate diagnostic, use `--reuse` with one production build. Each of six fresh pairs opens the same large document. The ordinary run parses during the measurement. The other completes `loadDocument` before starting the clock and passes the model to `mountPage`. Both runs check the content, scrolling and native Find. The difference includes preview and scheduling effects. Never count a pre-parsed run toward the cold-open target.

```sh
pnpm exec node bench/competitive/compare-readers.mjs --reuse test-results/reader-comparison/site > test-results/reader-comparison/reuse.jsonl
pnpm exec node bench/competitive/compare-readers.mjs --reuse --summary test-results/reader-comparison/reuse.jsonl
```

To check the large-document target, supply the [immediate native Find runs](results/desktop-type/#reproduction) after `--native`. This optional check exits with status 1 unless the candidate’s Complete DOM median beats both the prior Scorro build and markdown-it, and neither Find median exceeds the prior Scorro result. It compares sample medians on the same host. Also review individual timings, visible positions and the number of slower searches before adopting a change.

```sh
pnpm exec node bench/competitive/compare-readers.mjs --large --summary test-results/large-1.jsonl test-results/large-2.jsonl --native test-results/native-1.jsonl test-results/native-2.jsonl
```

For a separate comparison with the same prose fonts preloaded, run the following. After module setup, both pages explicitly load the regular, medium and semibold weights of IBM Plex Serif before starting the timer. This isolates line layout with those fonts available. Code and equation fonts can still load during rendering. The normal paired run retains each reader’s original font behavior.

```sh
READER_FONTS=1 pnpm bench:readers
pnpm exec node bench/competitive/summary.mjs --fonts test-results/reader-comparison
```

The [short report follow-up](../../docs/performance.md#compact-prose-messages) uses twelve additional alternating pairs at 80 chapters, with one open per fresh browser. This checks how often the smaller timing difference holds across pairs. It keeps the same content, scroll and search assertions. Summarize these samples separately from the three-size run.

```sh
READER_SMALL_PAIR=1 pnpm bench:readers
pnpm exec node bench/competitive/summary.mjs --small-pair test-results/reader-comparison
```

```sh
pnpm exec node bench/competitive/summary.mjs test-results/reader-comparison
# Alternatively summarize the checked-in samples.
pnpm exec node bench/competitive/summary.mjs
```

For the [startup comparison](../../docs/performance.md#worker-startup-and-first-layout), repeat those twelve pairs with the clock starting before the dynamic renderer imports. Scorro can start a blank parser worker and request reader fonts when the surface module loads. The loaded comparison allows that work to begin before timing. The startup comparison charges it to the open. Neither measures launching Chromium or loading the common harness and styles. The timestamp after renderer setup separates import time from frame gaps during the open. A worker can still be starting when setup returns.

```sh
READER_STARTUP=1 pnpm bench:readers
pnpm exec node bench/competitive/summary.mjs --startup test-results/reader-comparison
```

To compare two playground builds, save the first optimized `dist-playground` directory outside the build target. Build the second with `pnpm scorro:build`, then run the following with the path to the saved directory. This alternates the order of the two builds over four rounds on the large report. Each turn uses a fresh Chromium process and measures the first file open and two reopens.

```sh
SCORRO_BASELINE=test-results/before pnpm exec node bench/competitive/playground.mjs > test-results/playground-pair.jsonl
```

For a paired comparison of shorter documents, use `SCORRO_NOTES=1` with the baseline directory. This measures three opens per turn at 32 and 80 chapters, with the same content checks and no scrolling or search.

```sh
SCORRO_NOTES=1 SCORRO_BASELINE=test-results/before pnpm exec node bench/competitive/playground.mjs > test-results/notes.jsonl
```

Add `SCORRO_CHOOSER=1` to the notes command to click the Open local file button first. Playwright supplies the file as soon as the chooser opens. Both versions start the clock on the file input change. The chooser trial allows the worker to start during the click and excludes the time spent choosing. The normal notes trial sets the input directly.

For the separate [browser Find experiment](../../docs/performance.md#small-reports-and-browser-find), use the same pair of optimized playground builds. Each turn opens the large report once and waits five seconds after checking the content. The timer then measures Chromium’s `window.find`, centering the match and verifying its selection and position after two frames. It records the largest renderer’s lifetime RSS high-water mark at ready, after waiting and after search. The ordinary renderer comparison still searches immediately after scrolling.

```sh
SCORRO_BROWSER_FIND=1 SCORRO_BASELINE=test-results/before pnpm exec node bench/competitive/playground.mjs > test-results/browser-find.jsonl
```

## Measurement boundaries

**Renderer harness.** Vite produces a separate optimized bundle. Each eligible renderer gets one turn in each position of a rotating order per size. Each turn launches a new browser and opens the same document three times. First opens include fresh renderer caches and any work deferred until a file is opened. Reopens reuse the tab, clear the previous surface and retain normal module caches. They do not include closing the previous document. The OS file cache is not flushed.

Scorro uses Sidelit's `mountPage`, worker and progressive layout. The two conventional pipelines use synchronous rendering and one HTML insertion. The benchmark strips frontmatter on both. Markdown-it uses footnotes and the VS Code math plugin. The unified pipeline uses remark-parse, GFM, remark-math, remark-rehype, rehype-katex and rehype-stringify. These are specific configurations, not limits on the libraries. The Markdown is generated locally and never supplied by a URL or file picker in this harness. Crepe mounts the real read-only `Rich` component after `sourceReason`. The two bigger reports are outside the existing Read limit and have no Crepe timings.

**First prose** is elapsed time until an animation callback observes the first paragraph with visible geometry. It includes any forced layout for that check. It estimates the opportunity to read, not the time pixels reached a display. Scorro can show provisional text. Footnotes and links may still be incomplete. **Complete DOM** includes a rendering opportunity after the final append in the renderer harness. Scorro can defer offscreen layout on constrained devices, heavy inputs and rapid switches. The measurement does not require every glyph to have been painted.

**Font-ready frame** records elapsed time from the same start through the existing content assertions, `document.fonts.ready` and the following animation callback, before scrolling. This includes time spent checking content and any relayout when the requested fonts replace fallback glyphs. The raw `fontsLoading` flag records whether any font in the document was loading when the DOM clock stopped. It cannot identify a specific font or prove which glyphs were painted. Older samples omit both fields.

**Scroll** reports the largest gap between animation callbacks during a scripted scroll. The renderer harness requests 48 steps of 180 CSS pixels and checks displacement. Background scheduling and software rendering affect the result. **Find** in the renderer harness uses Chromium's text search, centers the matching paragraph and checks the selected range after two frames. This can force layout in deferred regions. Application Find uses the actual reader controls where available.

**Peak MiB** is the highest single Chromium renderer's lifetime resident high-water mark from Linux `/proc`. The renderer harness samples it after the Find check. It includes earlier work in that process, including browser initialization, and excludes other processes. It cannot measure total app RAM, retained JS heap, or the incremental cost of a file. Peak values for reopens are cumulative. See the individual app notes for sampling boundaries.

**Scorro playground.** The optimized browser playground starts on the included example. The clock starts on the file input's change event after Playwright transfers the bytes and before the app decodes them. A new file name forces a new session. Completion here is the first frame observing the ready reader. We check the final reference and section, table and equation counts before scrolling. Find times input in the open search box to the first frame with the last reference in the viewport. The three sizes rotate across three rounds with a fresh browser per size per round. Renderer memory is sampled on readiness.

## Browser Find after scrolling

The [progressive desktop layout results](../../docs/performance.md#progressive-desktop-layout-and-native-find) include [all samples and commands](results/native-layout/) for the comparison against `19cc8f9`.

The [follow-up measurements](../../docs/performance.md#native-browser-find-after-scrolling) cover two different search timings. The [renderer comparison](results/browser-find/pair.json) calls native Find immediately after scrolling. The [playground comparison](results/browser-find/idle.jsonl) waits five seconds before searching the large report. It alternates the previous playground build with the updated reader.

Use the [same reproduction steps](#reproduce) for new runs. To check the fixture hashes and print medians and ranges from the recorded renderer run, use `pnpm exec node bench/competitive/summary.mjs --pair bench/competitive/results/browser-find`.

The [paragraph preparation trials](results/paragraph-staging/) tested overlapping DOM construction with worker parsing. When combining several native Find runs, the summary shows each run alongside the pooled median. It warns if every run was slower despite a passing pooled result. The original performance thresholds still use the unrounded, pooled medians.

### Tracing native Find

Build the diagnostic mode separately from the timed comparison. Vite drops the timing marks and the optional pause in the normal build. The [driver](trace-find.mjs) runs one fresh process per size and renderer and one more for Scorro with five seconds between scrolling and Find. It keeps the content, selection and visibility checks. No browser search API is wrapped.

```sh
pnpm exec vite build --config bench/competitive/vite.config.ts --mode find-trace --outDir ../../test-results/reader-comparison/trace --emptyOutDir
pnpm exec node bench/competitive/trace-find.mjs > test-results/reader-comparison/trace.jsonl
```

Open the resulting `trace/*.json.gz` files in Chromium DevTools Performance. Each JSON line groups renderer main-thread spans by the mark that starts the phase. Each pair gives milliseconds and event count. Nested spans of the same name count once toward time. Different categories overlap. Shaping is part of layout. Idle tasks can include style and layout.

- `open-start` runs to the first authoritative append. It can include a preview, worker startup, parsing, transfer and the first render. A synchronous renderer can finish the whole document here.
- `drawing`, when present, covers subsequent appends through readiness. `ready` runs to Complete DOM. `complete` includes the content checks and the wait for fonts and the next frame. `FunctionCall` measures main-thread callbacks and can overlap browser work. Spans crossing a mark contribute only their time inside each phase.
- `HandlePostMessage` measures main-thread message handlers. `workerMessages` measures the parser worker's handlers, including work between pauses. `messageOverlapMs` is wall time when handlers on both threads were in progress. This estimates overlap without wrapping the worker or reading the input. It includes scheduling delays and excludes worker startup.
- `scroll-start` covers the scripted scroll and return. `scroll-end` covers any additional wait.
- `find-start` covers the synchronous native call. Subtracting style and layout gives an upper bound on text search that includes selection, automatic reveal and any scheduling delays.
- `find-return` covers selection verification and centering. `center-end` includes two animation frames and the final geometry check. Paint spans exclude time waiting for frames and GPU presentation.

Use the untraced pair command for headline numbers. Keep the [original samples](results/browser-find) separate from [the desktop layout trials](results/native-layout).

## Scorro main at 7c40476

[Raw samples](results/scorro-7c40476.json) · [Interactive comparison](https://scorro.mostlyheath.com/benchmarks/)

On December 26, 2026 we ran the paired renderer commands below with the engine and harness from [7c40476](https://github.com/mostlyheath/sidelit/tree/7c40476969a47265f0ad5055fb3f81d4cefd089f). The Chromium version, Linux kernel, CPU model, core count and three fixture hashes match the 0.1.0 run. Each cell gives **Scorro / markdown-it** first-open medians in milliseconds across four fresh browsers per renderer.

| Report | First visible paragraph | Complete DOM | Browser Find |
| --- | ---: | ---: | ---: |
| 171,569 bytes | 19 / 148 | 231 / 165 | 33 / 37 |
| 900,799 bytes | 29 / 446 | 596 / 453 | 53 / 75 |
| 2,747,713 bytes | 32 / 1,324 | 1,645 / 1,337 | 173 / 196 |

On the large report Scorro’s first-open Browser Find ranged from 148 to 180 ms. The complete DOM took 1,620 to 1,846 ms. The [desktop layout traces](../../docs/performance.md#progressive-desktop-layout-and-native-find) explain why doing layout earlier can reduce search time. The two Scorro builds ran on different days, so compare each with its own markdown-it measurements.

## Scorro 0.1.0

[Raw samples](results/scorro-0.1.0.json) · [Interactive comparison](https://scorro.mostlyheath.com/benchmarks/)

Measured on Linux in Chromium 159.0.8154.6 with eight logical CPUs (AMD EPYC-Milan). Figures below are medians in milliseconds for the first open in four fresh browsers per renderer and size. Each cell gives **Scorro / markdown-it**. The raw file also includes two reopens per process, the range of timings, content counts, machine details and fixture hashes.

| Report | First visible paragraph | Complete DOM | Browser Find |
| --- | ---: | ---: | ---: |
| 171,569 bytes | 24 / 180 | 187 / 191 | 36 / 35 |
| 900,799 bytes | 45 / 539 | 269 / 550 | 444 / 84 |
| 2,747,713 bytes | 56 / 1,493 | 713 / 1,500 | 1,250 / 232 |

The clock starts after loading the modules, with input already in memory. Scorro can prepare a worker and fonts during module loading. It shows provisional text while parsing. The complete DOM measurement waits for the last append and another frame. It can still exclude offscreen layout. Browser Find uses `window.find` near the end of the report and waits for the result to come into view. This costs more on Scorro’s larger documents with deferred layout. It does not time the package’s own `reader.find`.

Use the harness and engine from [d7ba62b](https://github.com/mostlyheath/sidelit/tree/d7ba62bf1af1c761cbf342108d1e5904aab299c4) for the recorded run. The Markdown engine implementation is unchanged in the 0.1.0 packaging commit. Run on an otherwise idle machine. The comparator uses markdown-it 14.3.4 with footnotes and KaTeX. The synthetic data has regular sections and repeated formulas, so avoid generalizing these numbers to other documents, hardware or applications.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
READER_PAIR=1 pnpm bench:readers
pnpm exec node bench/competitive/summary.mjs --pair test-results/reader-comparison
```

To summarize just the published samples on the packaging commit, including their ranges and reopens:

```sh
samples=$(mktemp -d)
cp bench/competitive/results/scorro-0.1.0.json "$samples/pair.json"
pnpm exec node bench/competitive/summary.mjs --pair "$samples"
```
