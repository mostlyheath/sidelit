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

## Packaged Mac comparison

Run **Benchmarks** manually with **Compare packaged Sidelit** checked. The job builds the selected ref and the source behind the public Nightly tag in separate folders on one Apple Silicon runner. Check both commit IDs in the log. Only the JSON results go into the `scorro-mac` artifact. The job has read-only repository access and no release step.

On a Mac with Node 24, install with `pnpm install --frozen-lockfile` and build the candidate as follows.

```sh
pnpm tauri build --bundles app --features desktop-test --config '{"identifier":"app.sidelit.scorro-b","productName":"Scorro Check B"}'
export SIDELIT_TEST_BINARY="$PWD/src-tauri/target/release/bundle/macos/Scorro Check B.app/Contents/MacOS/sidelit"
pnpm bench:scorro:mac
```

For a paired run, build the baseline separately with identifier `app.sidelit.scorro-a` and name `Scorro Check A`. Set `SIDELIT_BASE_BINARY` to the absolute path to its executable before running the candidate's command. Follow the [background test procedure](../../docs/development.md#desktop-smoke-tests). Keep port 4445 free, use only disposable test profiles and never distribute these builds.

The [driver](../../scripts/scorro-mac.py) runs the baseline, candidate, candidate and baseline in order, then repeats with new app processes for native Find. Each process opens and closes each of the three public reports twice, in increasing size order. The second visit reads the same file again. The driver checks unchanged bytes after each close. Results accumulate in `test-results/scorro-mac/`. Compare only files with `complete` set to true. Two runs per build per mode are a smoke check. Keep visits separate and repeat on idle hardware before drawing conclusions about outliers.

- `launchToDriverHome` includes app startup, a 500 ms WebDriver connection delay during navigation, session setup and polling until Home. It is an upper bound with coarse polling. All document measurements start after this step.
- The [probe](mac.js) starts the opening clock just before the CLI request, including driver return, process launch, handoff and local reads. It records the first frame with the opening paragraph in the reading pane, readiness and the longest frame gap. Only the smallest report gets a fresh app process.
- Indexed Find times the toolbar click to the input separately. Search begins with a synthetic whole-query input. Native Find begins at `window.find` and includes centering. Both record synchronous work and time through two animation frames, checking the exact final reference inside the pane. The probe then returns to the opening paragraph and measures the longest frame gap over 30 programmatic scroll steps.
- These release-mode test apps use real Rust and WKWebView. The transparent window uses forced focus and disables occlusion detection. Frame callbacks cannot establish on-screen presentation time. Confirm real keyboard handling, trackpad scrolling, VoiceOver, typography and combined app and WebKit memory in a separate foreground trial. The installed Nightly never exposes this test driver.

### Apple Silicon results on 22 December 2026

[Run 51216532156](https://github.com/mostlyheath/sidelit/actions/runs/51216532156) compared the source of Nightly 1.1.1-nightly.20261222 (`84c1672`) with `86ee75a` on a GitHub-hosted virtual Apple M1 with 7 GiB RAM, macOS 15.8.3, and a 1024 × 653 webview at scale 1. The [raw report](results/mac-86ee75a.json) contains all 48 visits. The first attempt timed out when WebDriver queried Home during launch. We excluded that entire run and repeated the comparison with a connection delay and retry for the read-only poll. Application code was unchanged.

Both builds used ungrouped layout on every visit. WKWebView reported support for content visibility and intrinsic size and lacked both idle callbacks and CSS scroll anchoring. [The surface](../../packages/engine/src/surface.ts) requires scroll anchoring to batch blocks safely. This explains why the desktop and Linux WebKit workloads exercised different layout policies. Browser version, OS, hardware and the interaction also differ.

Each cell shows Nightly / candidate in milliseconds. For each visit type, search columns give the midpoint of **two** measurements per build, with separate app processes for indexed and native Find. The panel column covers the toolbar click until the input is present. The indexed column starts at query input. Both search columns include two animation frames and result verification.

| Report | Visit | Find panel | Indexed | Native |
| --- | --- | ---: | ---: | ---: |
| 172 KB | First | 31 / 25 | 57.5 / 36 | 35.5 / 41 |
| 172 KB | Reopen | 23.5 / 23 | 61.5 / 45.5 | 31 / 29.5 |
| 901 KB | First | 69 / 58 | 62.5 / 30 | 77 / 57.5 |
| 901 KB | Reopen | 103 / 73 | 55.5 / 43.5 | 78.5 / 63 |
| 2.75 MB | First | 216.5 / 202 | 88 / 48.5 | 224 / 159.5 |
| 2.75 MB | Reopen | 176.5 / 180 | 75 / 53.5 | 193.5 / 178.5 |

On the largest report, candidate native Find took 155 and 164 ms on first visits, 163 and 194 ms on reopens. Four visits cannot establish consistent tail latency. Synchronous indexed input dispatch took 12–15 ms. Opening the panel took 169–235 ms. Adding the panel and query intervals within each visit gave 223–278 ms, excluding any pause to type. Profile panel opening separately, including whether work left at readiness delays its first frame.

The following opening medians and worst frame gaps combine the four visits per build and visit type across the two workloads. The opening clock includes the CLI handoff. The first report in each process also pays for the first reader load. The scrolling test runs after returning from Find.

| Report | Visit | First prose | Ready | Worst opening gap | Worst scroll gap |
| --- | --- | ---: | ---: | ---: | ---: |
| 172 KB | First | 395.5 / 417.5 | 677.5 / 638.5 | 76 / 62 | 28 / 26 |
| 172 KB | Reopen | 166 / 135 | 330 / 284 | 46 / 48 | 32 / 40 |
| 901 KB | First | 168 / 121 | 1,171.5 / 948.5 | 80 / 69 | 25 / 27 |
| 901 KB | Reopen | 202 / 165 | 1,195 / 1,169.5 | 73 / 69 | 41 / 33 |
| 2.75 MB | First | 219.5 / 192 | 5,897.5 / 6,051.5 | 185 / 177 | 50 / 57 |
| 2.75 MB | Reopen | 286 / 265.5 | 6,632.5 / 6,192 | 232 / 192 | 62 / 42 |

Small-report first prose and native Find, large-report first readiness and several worst gaps were slower in this sample. Large indexed reopens alone also had slower median first prose (248.5 / 320.5 ms). Repeat on physical hardware before attributing these differences to a code change. All focus guards, fixture hashes, document byte checks, result and return checks passed. Process memory, real Cmd+F, initial file launch from Finder and foreground presentation remain unmeasured.
