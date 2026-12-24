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

## Ownership and opening stages

The [selectable AppKit reader](mac-text-view.md) compares sequential layout, noncontiguous layout and TextKit 2 in a standalone Mac window. It checks distant search, a full-length selection, accessibility text and cancelled replacements. Run `python3 bench/engines/mac-text-view.py modern` on a Mac with a 2× display for two 100-visit runs. The explicit `demo` mode opens a generated report in the foreground.

The [December 24 rendering study](mac-surface.md) measures the cost of mounting blocks in WKWebView. The [standalone Mac benchmark](mac-surface.md#from-markdown-to-pixels-in-one-process) runs the same Scorro parser and indexed search in JavaScriptCore, drawing the requested passages with Core Text. It tests raw Markdown and a precomputed block representation separately.

The [checkpoint study](mac-checkpoints.md) separates the opening write from the footprint already present at each request. It adds the reverse mixed order, private record verification and a WebContent diagnostic that pairs VM regions with finalizer delivery. The stage summary now reports first-visit, median and worst active peaks alongside the whole-session maximum.

The [follow-up on physical pressure and latency](mac-pressure.md) records ten-visit collection traces without heap snapshots, optional graph capture, the worker reuse control, file transport diagnostics and the 40- and 100-visit Mac comparisons. Keep build IDs with the raw files because the experiments reuse disposable bundle identifiers.

The [December 23 investigation](mac-representation.md) includes the Linux inspector runs, minimal native search control and large-first Mac diagnostics. It links the raw paired, geometry, lifetime and matched-return samples and gives commands to rerun them. Use the Linux probe for JavaScript ownership and the Mac process family for physical memory.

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

Run `pnpm exec playwright test --config bench/engines/playwright.config.ts` from the repository root after installing WebKit. These interaction tests exercise the Mac probe on a mock file service, Find dismissal, paragraph selection by pointer and touch, and Shift+F10 followed by Tab. WebKit can clear the native selection when focus enters a button. The keyboard test checks that the selected passage survives moving between actions and reaches the question draft. Run this separately from timing workloads.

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

Run **Benchmarks** manually with **Compare packaged Sidelit** checked. The job builds the selected ref and a baseline in separate folders on one Apple Silicon runner. The baseline defaults to the public Nightly tag. Set `mac_baseline` to a full commit ID to isolate a particular change. Check both commit IDs in the log. Only the JSON results go into the `scorro-mac` artifact. The job has read-only repository access and no release step.

Select `mac_switching` to include the packaged comparison and eight longer sessions. The job summary shows observed peaks, switches and searches starting at or above 500 MiB, strict latency pass counts and worst times. A missed target is reported. Incomplete sessions or different fixtures invalidate the comparison. Run the same sequence locally with both binaries set, then pass only the three new files in chronological order.

```sh
python3 bench/engines/mac-lifetime.py extended
python3 bench/engines/mac-lifetime.py mixed
python3 bench/engines/mac-lifetime.py mixed-reverse
python3 bench/engines/mac-lifetime.py --budget extended.json mixed.json reverse.json
```

Substitute the printed `test-results/scorro-mac/lifetime-*.json` paths. The 40-visit order is candidate, baseline, baseline, candidate. The two 100-visit comparisons run in opposite orders, baseline first and then candidate first. Each mixed session uses 70 small, 20 medium and 10 large visits. Each process ends with 15 seconds at Home. Keep hosted and physical machines separate.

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
- Indexed Find times the toolbar click to focus and the first frame with the focused input separately. Search begins with a synthetic whole-query input. Native Find begins at `window.find` and includes centering. Both record synchronous work and time through two animation frames, checking the exact final reference inside the pane. The probe then returns to the opening paragraph and measures the longest frame gap over 30 programmatic scroll steps.
- After the indexed scroll test, return to the top and wait one second. Open and dismiss the bar twice, first via the toolbar and then via a synthetic Meta+F event on the pane. These are repeat opens with a warm panel path. The shortcut measures the reader handler and excludes OS event delivery.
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

### Isolating Find panel work in Linux WebKit

Run `pnpm build`, then `pnpm exec node bench/engines/panel.mjs` with Playwright WebKit installed. This diagnostic uses the production frontend with a mock file service. It changes one thing at a time on a page with the panel fix. The [Linux observations](results/panel-linux.jsonl) used WebKit 27.2 and deferred layout. Each synchronous panel time ends after a microtask, and each frame time ends at the next animation callback. These clocks differ from the Mac probe.

On the large report, removing the hidden paragraph control and reading article width cost a median 398 ms over three attempts. Removing an extra hidden sibling while leaving the control in place cost 0 ms at this clock's resolution. Adding and removing extra pointer listeners failed to reproduce the stall. The control now stays mounted, hidden and disabled while Find is open. This keeps the scroll pane from becoming the last child. The listeners and resize observer remain attached until disposal.

An unused rule with `.unused:is(:hover,:focus-within) .icon` raised median synchronous panel time to 115 ms, compared with 5 ms using separate hover and focus selectors. Neither rule matched anything. We split three such rules in the app, keeping specificity and appearance unchanged. These interventions isolate two triggers in Linux WebKit. The Mac comparison measures their combined effect.

A separate delay affected the first frame on fresh Linux pages. On the 172 KB report a single trial took 1,662 ms with normal styles and 136 ms with the panel shadow removed. Changes to overflow, corner radius, isolation, transform and fixed positioning each took over 1,700 ms. A second open with normal styles took 24 ms. Keep the shadow pending measurements on a foreground Linux desktop with hardware acceleration. The test does not identify the graphics operation responsible.

### Mac Find panel comparison

[Run 51221831093](https://github.com/mostlyheath/sidelit/actions/runs/51221831093) compared the exact pre-fix build `1cb9cb1ee080c73ad2e1b3094393e72f358d595c` with `1053ed9f2fbfebdffeecab220803963ff86cfc5f` on one GitHub-hosted virtual M1 with 7 GiB RAM, macOS 15.8.3 and a 1024 × 653 webview at scale 1. The candidate's probe ran against both builds. The only application changes were keeping the paragraph control mounted behind panels and splitting hover and focus selectors. The [48 raw visits](results/mac-1053ed9.json) all used ungrouped layout. Fixture hashes, unchanged document bytes, focus guards, search results, dismissal and return checks passed.

Each pair gives median milliseconds before / after. Each search cell has two observations per build. The first three timing columns end at the first frame with a focused Find input. The indexed total adds that visit's immediate toolbar and query intervals, including two frames and verification. It excludes a human typing pause. The native path ran in separate app processes without the panel.

| Report | Visit | Immediate toolbar | Settled toolbar | Synthetic Meta+F | Indexed query | Indexed total | Native |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 172 KB | First | 29 / 26.5 | 23 / 16 | 24 / 15.5 | 38 / 34.5 | 67 / 61 | 34 / 35.5 |
| 172 KB | Reopen | 17.5 / 15.5 | 20 / 17 | 17.5 / 17.5 | 27 / 36 | 44.5 / 51.5 | 29.5 / 26 |
| 901 KB | First | 58.5 / 25.5 | 74.5 / 22 | 64 / 17.5 | 33.5 / 26.5 | 92 / 52 | 51 / 51 |
| 901 KB | Reopen | 58 / 22 | 50.5 / 19 | 47.5 / 16.5 | 33.5 / 28.5 | 91.5 / 50.5 | 57 / 56.5 |
| 2.75 MB | First | 168.5 / 58 | 162 / 47 | 157.5 / 38 | 67 / 60.5 | 235.5 / 118.5 | 128.5 / 134 |
| 2.75 MB | Reopen | 151.5 / 53 | 165.5 / 47 | 156 / 41 | 58.5 / 54.5 | 210 / 107.5 | 120.5 / 148 |

On the largest first visits the immediate toolbar click to `focusin` fell from 122 to 9.5 ms. After searching, returning, scrolling and waiting a second, the same interval fell from 123 to 10.5 ms. The original delay survived settling and most of the improvement came before focus. The remaining interval between focus and the next frame needs separate profiling. The indexed input dispatch itself took 11 and 21 ms in both builds. The four candidate native Find measurements were 137 and 131 ms on first visits, then 121 and 175 ms on reopens. This sample supports a faster panel on large documents. It cannot establish consistent sub-200 ms native Find.

Opening medians and maximum frame gaps below combine the four visits per build and visit type across the two workloads.

| Report | Visit | First prose | Ready | Worst opening gap | Worst scroll gap |
| --- | --- | ---: | ---: | ---: | ---: |
| 172 KB | First | 427 / 435.5 | 642.5 / 653.5 | 59 / 51 | 24 / 29 |
| 172 KB | Reopen | 135.5 / 132.5 | 270.5 / 260 | 26 / 36 | 36 / 69 |
| 901 KB | First | 149 / 154.5 | 991 / 1,048.5 | 77 / 61 | 23 / 21 |
| 901 KB | Reopen | 128 / 132 | 903.5 / 1,019 | 63 / 63 | 23 / 63 |
| 2.75 MB | First | 165.5 / 170 | 4,587 / 5,271 | 160 / 159 | 24 / 24 |
| 2.75 MB | Reopen | 170.5 / 223.5 | 4,119 / 5,352 | 179 / 195 | 30 / 42 |

Large reopens need follow-up. In the native sessions alone, median readiness rose from 3,888 to 5,332 ms. In the indexed sessions it fell from 5,431.5 to 5,352 ms. Small indexed reopens and all three worst reopen scroll gaps also warrant a repeat. Measure foreground presentation, real keyboard input and combined memory on a physical Mac before judging those differences. The later keyboard selection fix was outside this comparison.

### Physical Mac on 22 December 2026

The [48-visit comparison](results/mac-239b50c.json) used the same driver on a physical 12-core Apple M2 Pro, 16 GiB RAM, macOS 27.2.1, WebKit framework 22625.2.8.11.9, built-in Retina display, 1180 × 800 webview at scale 2, AC power and low power mode off. Refresh rate was unrecorded. Use the packaged procedure above with baseline `1cb9cb1` and candidate `239b50c` (public main, including the keyboard selection fix). Both builds used Xcode 27.2, Node 26.14.0, pnpm 10.33.2 and Rust 1.100.1. GitHub's virtual Mac and this machine differ in hardware, OS and viewport. This WKWebView supports scroll anchoring but lacks idle callbacks, so the reader deferred offscreen layout on **every** visit.

Each pair gives median milliseconds before / after. Search has two samples per build and visit type. Opening and scroll columns combine both workloads, four samples per build. The last column gives maximum frame gaps. All focus, byte, result and navigation checks passed.

| Report | Visit | First prose | Ready | Toolbar frame | Indexed total | Native | Worst scroll gap |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 172 KB | First | 359.5 / 360.5 | 424.5 / 415 | 37.5 / 21.5 | 61.5 / 39.5 | 51.5 / 54 | 19 / 19 |
| 172 KB | Reopen | 100.5 / 117 | 124 / 126.5 | 16.5 / 17.5 | 49.5 / 50 | 49 / 49 | 20 / 19 |
| 901 KB | First | 105 / 98 | 188 / 181 | 22.5 / 4.5 | 52 / 26.5 | 202 / 201 | 33 / 27 |
| 901 KB | Reopen | 109.5 / 104 | 185 / 180.5 | 24.5 / 5.5 | 51.5 / 23 | 203.5 / 206 | 26 / 29 |
| 2.75 MB | First | 120 / 119 | 341.5 / 340 | 63 / 6 | 91.5 / 27 | 618.5 / 619.5 | 38 / 41 |
| 2.75 MB | Reopen | 128.5 / 119 | 342 / 347.5 | 63 / 5 | 76 / 26 | 608.5 / 610 | 39 / 43 |

On the largest first visits, time to focus was already short (2.5 / 2 ms). The improvement came between focus and the next frame. Settled toolbar time fell from 103 to 24.5 ms and the synthetic shortcut from 64.5 to 17 ms. Both indexed queries on main dispatched in 5 ms and verified in 28 and 14 ms. The worst opening gap was 67 ms for both builds. Large reopen readiness was close here, while the maximum scroll gap was again a little longer. These background sessions cannot establish tail latency or actual foreground presentation time.

#### Layout experiments

For a separate diagnostic, set the same two binary paths and run each command serially from the repository root. The [trial script](mac-trial.py) consolidates the probes used for these runs. Keep only complete sequences of 8, 4 and 4 sessions respectively. These experiments neither change production code nor contribute samples to the paired comparison.

```sh
python3 bench/engines/mac-trial.py layout
python3 bench/engines/mac-trial.py memory
python3 bench/engines/mac-trial.py preparation
```

The [layout trial](results/mac-239b50c-layout.json) opens only the large report, so the first visit pays for first reader load. Each condition ran twice in forward and reverse order on the candidate. Cells show first visit / reopen medians in milliseconds except for maximum opening gaps. Search times exclude the separately recorded preparation or reading interval and include the unmodified native call, centering, two frames and exact visible match check.

| Condition | First prose | Ready | Worst opening gap | Call alone | Through verification |
| --- | ---: | ---: | ---: | ---: | ---: |
| Immediate | 385 / 111.5 | 653.5 / 331 | 83 / 66 | 590 / 576 | 611.5 / 606.5 |
| Wait five seconds | 380 / 112.5 | 674 / 338.5 | 63 / 66 | 613 / 605.5 | 631.5 / 616.5 |
| Prepare eight groups per frame during that wait | 388.5 / 118.5 | 663.5 / 338 | 88 / 65 | 94 / 103 | 111 / 117 |
| Force visible layout and containment from launch | 395 / 114 | 1,432 / 929.5 | 348 / 150 | 66 / 65 | 86.5 / 77 |

Waiting alone did not pay down deferred layout. Changing the 521 groups to visible with content containment after readiness took 1,264–1,279 ms through a frame callback, with a maximum 38 ms gap during the wait. Find then verified in 104–118 ms. This does **not** meet the immediate-search goal. The experiment changed both visibility and containment and did not measure input during preparation. Forcing visible layout from launch hurt readiness and opening gaps. Neither intervention ships.

#### Physical footprint

The [separate memory pass](results/mac-239b50c-memory.json) sampled one six-visit session per build and mode. Observed peaks were 575.1 / 566.2 MiB for indexed and 663.7 / 637.3 MiB for native, before / after. The [large-only preparation pass](results/mac-239b50c-preparation.json) sampled the same five-second wait without preparation, with preparation twice, then without it. Session medians from 3.5–4.7 seconds after starting the sampler were 284.4 and 287.4 MiB without preparation, 360.3 and 372.9 MiB with it. Even a reader who never searches would pay for that additional layout while it stays resident.

The sampler sums macOS `ri_phys_footprint` for the exact app path and newly observed WebKit processes with the same responsible process, including WebContent, GPU and Networking. This is approximate attribution. It uses an OS-specific responsibility lookup, can miss short peaks or reused processes and can include shared work. The longest sampling gap across both passes was 292 ms. No process identifiers, user paths or document text are retained. These few sessions cannot establish a memory improvement or long-term retention behavior.

The [follow-up memory experiments](mac-footprint.md) separate WebContent layout costs from native recovery checkpoints, measure partial preparation, and compare up to 100 opens and closes in one app process.

The [paragraph wrapping study](mac-wrapping.md) isolates the remaining cost of native Find in WKWebView. It includes a check of the final line breaks after jumping into every group and a faster memory sampler for rapid document switching.

The [navigation follow-up](mac-navigation.md) measures early, middle and final native matches, repeated indexed edits and rapid switching with a common deadline for returning from search.

The [recovery and memory study](mac-lifetime.md) aligns the native Find and Close events with process footprints and checkpoint writes. It includes a control with recovery off in a disposable profile, checks of the stored text and longer switching trials with recovery enabled.

The [closed page experiment](mac-owners.md) tracks the reader, model and detached elements alongside unrelated objects created at different times. It includes reading without Find, two ways of clearing detached content and searches with a common deadline for returning.
