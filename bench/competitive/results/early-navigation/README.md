# Navigation before the final append

22 December 2026 on a shared eight-CPU AMD EPYC-Milan Linux host, Chromium 159.0.8154.6 at 1280 × 860, Node 26.13.0, pnpm 10.33.2. Runs were serialized. See the [performance discussion](../../../../docs/performance.md#navigation-before-the-final-append) and [earlier native Find investigation](../native-layout/).

## Reproduce

Use `pnpm scorro:build` and save copies of `dist-playground` at `19cc8f9` (original), `2a3a7fb` (progressive desktop layout), and `a36d7ca` (early jumps with an on-demand outline). Replace the paths below with those directories. Run the following on the updated checkout.

```sh
pnpm scorro:build
pnpm exec node bench/corpus/first-action.mjs dist-playground /tmp/progressive
pnpm exec node bench/corpus/first-action.mjs dist-playground /tmp/on-demand-outline contents
pnpm exec node bench/corpus/reopen.mjs dist-playground /tmp/original early-switch
READER_PAIR=1 pnpm bench:readers
pnpm exec node bench/competitive/summary.mjs --pair test-results/reader-comparison
SCORRO_STRESS=1 pnpm bench:scorro:reader
pnpm bench:scorro:corpus
pnpm bench:scorro:reopen
```

- `actions.jsonl` compares the progressive layout to the current implementation. The [first-action harness](../../../corpus/first-action.mjs) uses the production playground, with a fresh browser per action and build in AB then BA order. The demo and fonts load first. Milliseconds start at the file input change for the 2.75 MB report. The harness opens the panel at the first enabled frame. It dispatches the full query once the field appears or clicks the final enabled Sources entry as soon as possible. This excludes human typing and scrolling through the outline.
- `prose` is the first observed paragraph fully inside the viewport. `drawing` and `ready` are first frame observations of the two stages. `requested` marks the frame sending the input or clicking the heading. `visible` includes checking the exact paragraph or heading rectangle in the scroll pane. These measurements use frame callbacks and geometry, so they do not measure actual display scanout. `worstGap` is the largest frame interval through at least 150 ms past ready. `drift` is the largest absolute displacement in CSS pixels since the target first became visible.
- After checking source order, exact text and visibility at completion the harness clicks Back and verifies the opening. It clears any selection, including a collapsed caret left after the search box, and times an independent `window.find` through centering, two frames and visibility verification (`native`). Contents stays open in that workload. `peak` is the maximum Linux renderer high-water mark in MiB through this second search.
- `outline.jsonl` isolates the last change to Contents against the on-demand outline. The rest of the reader is identical. `early-switch.jsonl` compares rapid indexed lookups to the original layout. Each of four files opens through Playwright, with Find requested as soon as the new article appears. `visibleMs` includes Playwright file transfer, waiting for enabled controls, filling the query and checking the exact match in the viewport. `stage` is sampled after that check. The harness closes Find, waits 800 ms and samples memory before moving on. Only the final teardown forces collection.
- `pair.json` uses the [production renderer protocol](../../README.md#browser-find-after-scrolling). Summarize it with `pnpm exec node bench/competitive/summary.mjs --pair bench/competitive/results/early-navigation`. `stress.txt`, `corpus.json` and `reopen.jsonl` retain the established reader measurements. All of these still wait for the complete DOM before searching. Stress and corpus used the on-demand outline build. Neither opens Contents.

## Exploratory runs

`trial/pair.json` and `trial/actions.jsonl` are the first production comparison before the copy, equation budget, scrollbar and final-screen safeguards. `trial/deferred-outline.jsonl` repeats the action runs at `a36d7ca`. Each compares to the same baseline as its corresponding final measurement.

`trial/experiments.jsonl` holds one sample per action per prototype. Only compare broad effects. Trial 0 used the progressive layout. Trial 1 reserved passages after a jump and continued eager layout. Trials 2–5 switched the unfinished groups to automatic visibility and timer slices. Trial 3 added a source length limit. Trial 4 accepted queries during indexing and grouped outline rows. Trial 5 also measured native Find after Back. Trial 6c kept eager layout and cleared the selection before the second search. Early prototypes sampled the first paragraph by presence and time at frame entry. The production harness additionally checks visibility and includes the final geometry check in the result time.
