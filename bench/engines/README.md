# Scorro across browser engines

Run the same production pages in Playwright Chromium, WebKit and Firefox. The two workloads use separate processes so the first search cannot prepare the second one. The historical [renderer comparison](../competitive/README.md) remains isolated.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install --with-deps chromium firefox webkit
pnpm bench:scorro:engines
# Longer local sample, rotating the first engine between rounds
SCORRO_ROUNDS=3 pnpm bench:scorro:engines
```

Run on an idle machine with no concurrent benchmarks. Each invocation writes `test-results/scorro-engines/results.json` and `report.md`. Save both files before repeating. The [benchmark workflow](../../.github/workflows/bench.yml) runs one round on Linux and keeps the files as an artifact. CI checks correctness and records timings. It has no pass threshold for timing on shared runners.

Each round uses 80, 420 and 1,280 sections of the [public Meridian report](../scorro-report.ts). For each size and workload, each browser opens a fresh page and then reopens in the same page. The first browser rotates by size and round. Page errors, missing content or an offscreen reference fail the run. Only use a file with `complete` set to true. The raw data includes browser version, platform, viewport, fixture hash, the layout observed after each action and relevant browser features. Browser process startup and disk reads are outside the timed intervals.

| Workload | Start | Measured result |
| --- | --- | --- |
| [Native](../competitive/page.tsx) | Mount the original text with the module loaded | First visible prose, DOM completion, worst opening and scroll gaps, then unmodified `window.find`, centering and two frames through the exact visible reference |
| [Indexed](../corpus/lifetime/reader.js) | Open the document in an independent embedded reader | First prose, readiness and gaps with movement during drawing. Search, reveal and check the visible result after a frame. Verify the selected source and revision after disposal. The second input is revised and each includes a revision suffix. |

The indexed clock starts at the reader API call. App keyboard dispatch and the input event have separate clocks. The raw native and indexed results describe different interactions. Keep first opens and reopens separate. The report uses the middle observation or midpoint for medians and nearest ranks for p95 and p99. With a single sample every statistic is the same. Collect many independent sessions before interpreting upper percentiles. Use the [Linux Chromium memory workload](../../docs/scorro-corpus.md#repeated-opens-and-memory) for renderer RSS and retention. Cross-engine memory is currently unmeasured.

## First observations

The [initial run](results/initial.json) used the engine at `92bf8e7` with the then-local lab script. The [repeat](results/linux.json) used `c188fd2` with capability and layout recording. Both ran serially on the same Linux VM. WebKit’s missing Ubuntu libraries were extracted into a temporary directory, and a temporary copy of its launcher included that directory in the shared library search path. The browser binary was unchanged. Playwright's system package check was skipped on this machine after providing the libraries locally. CI uses the standard installation above.

The following measurements come from the repeat on the largest report. Times are milliseconds. Each pair gives the first open and one reopen. Gaps are first-open maxima in the native workload.

| Browser | First prose | Complete | Opening gap | Scroll gap | Native Find | Indexed visible |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Chromium 159 | 38 | 2,271 | 84 | 34 | 233 / 195 | 24 / 10 |
| Firefox 159 | 26 | 2,135 | 101 | 30 | 182 / 234 | 30 / 19 |
| WebKit 27.2 | 57 | 1,209 | 126 | 130 | 2,339 / 2,313 | 53 / 72 |

This WebKit build lacked idle callbacks and used deferred layout. Chromium and Firefox used eager layout for all native runs and deferred the medium and large indexed reopens under the quick replacement policy. The [layout rules](../../docs/architecture.md#progressive-layout) use features and device hints. The initial WebKit native measurements on this report were 2,884 and 2,448 ms. These two runs show a problem worth isolating. They cannot establish a regression, an engine ranking or installed app performance.

## Desktop checks

The [Linear milestone](https://linear.app/steppe-ai/project/sidelit-1x-01fd506cf871/overview#milestone-8fbd094a-fc40-4709-a60a-c34bda468430) tracks the separate native trials. Run a packaged test build on Apple Silicon WKWebView, Windows WebView2 and Linux WebKitGTK as each port becomes available. Record OS and webview version, CPU, GPU, memory, scale, refresh rate and power conditions. Include cold launch, user input to visible indexed result, Contents during drawing, Back, resize, switching and the combined process memory footprint. Keep the [human trial](../../docs/reading-trial.md) for typography, assistive technology, real keyboard and pointer behavior and physical phones. Publish only aggregate measurements from public inputs.

## WebKit layout experiment

After the production run, use `pnpm exec node bench/engines/idle-trial.mjs` on the same checkout. This diagnostic builds an alternate bundle that moves the idle callback availability check from desktop eligibility to idle scheduling. The existing observer can still read rendered text after layout. This change also affects preview and navigation eligibility. The experiment measures the whole policy and cannot assign the difference to any one of those mechanisms. No product code or production benchmark is modified.

The [alternating trial](results/idle-trial.jsonl) used two processes per build and size, with one first open and one reopen in each. The order was original, experiment, experiment, original. All four original observations per size used deferred layout and all four experimental observations used eager layout. Cells give the median across four observations in milliseconds, original / experiment. Each gap is the longest frame interval in that operation.

| Report | First prose | Complete | Opening gap | Scroll gap | Visible native Find |
| --- | ---: | ---: | ---: | ---: | ---: |
| 901 KB | 55.5 / 106.5 | 433.5 / 1,175 | 92 / 135.5 | 77.5 / 90 | 820 / 95.5 |
| 2.75 MB | 67.5 / 90.5 | 829.5 / 3,498.5 | 81.5 / 123 | 89 / 80 | 2,215.5 / 230 |

We rejected the eager policy. It moved substantial work into opening, and the four large Find calls through visibility still took 211–271 ms. Check the actual desktop webviews before trying a smaller amount of preparation between paints. Keep preview eligibility separate in the next comparison. Memory and indexed Find were unmeasured in this diagnostic.
