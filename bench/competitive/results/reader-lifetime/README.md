# Embedded reader lifetime and first screen

Reader revision `f16e70d` against `df1293e`. Local Linux Chromium 159.0.8154.6 on a shared eight-CPU AMD EPYC-Milan VM. The viewport was 1280 × 860, with Node 26.13.0 and pnpm 10.33.2. Runs were serialized. [Performance notes](../../../../docs/performance.md#retained-passages-and-first-screen-rendering) give the results and limitations. Original raw samples in `browser-find/` are unchanged.

## Reproduce

To build the baseline at `df1293e`, bring just the new files `bench/corpus/lifetime.mjs` and `bench/corpus/lifetime/` into that checkout. Save the build from `pnpm exec node bench/corpus/lifetime.mjs /tmp/reader-base build` and a copy of the playground from `pnpm scorro:build` at `/tmp/playground-base`. Run the following on the revised checkout.

```sh
pnpm exec node bench/corpus/lifetime.mjs /tmp/reader-new build
pnpm exec node bench/corpus/lifetime.mjs /tmp/reader-base 200 > /tmp/before.jsonl
SCORRO_CHECK_HEAP=1 pnpm exec node bench/corpus/lifetime.mjs /tmp/reader-new 200 > /tmp/after.jsonl
pnpm exec node bench/corpus/lifetime.mjs /tmp/reader-base 200 > /tmp/before-repeat.jsonl
pnpm exec node bench/corpus/lifetime-summary.mjs /tmp/before.jsonl /tmp/after.jsonl /tmp/before-repeat.jsonl
pnpm scorro:build
pnpm exec node bench/corpus/compare-blocks.mjs /tmp/playground-base dist-playground
pnpm exec node bench/corpus/first-action.mjs dist-playground /tmp/playground-base
READER_PAIR=1 pnpm bench:readers
pnpm exec node bench/competitive/summary.mjs --pair test-results/reader-comparison
SCORRO_STRESS=1 pnpm bench:scorro:reader
pnpm bench:scorro:corpus
pnpm bench:scorro:reopen
pnpm exec node bench/corpus/reopen.mjs dist-playground /tmp/playground-base
SCORRO_CHECK_HEAP=1 pnpm exec node bench/corpus/lifetime.mjs /tmp/reader-new 12 420
READER_SMALL_PAIR=1 pnpm bench:readers
pnpm exec node bench/competitive/summary.mjs --small-pair test-results/reader-comparison
for run in 1 2; do
  pnpm exec node bench/corpus/reopen.mjs dist-playground /tmp/playground-base native
done
for site in /tmp/playground-base dist-playground dist-playground /tmp/playground-base; do
  SCORRO_PROFILE_READS=1 pnpm exec node bench/corpus/find-profile.mjs "$site" 4
done
```

The [lifetime protocol](../../../../docs/scorro-corpus.md#retaining-passages-across-revisions) also works with the JSONL files in this directory. Use `pnpm exec node bench/competitive/summary.mjs --pair bench/competitive/results/reader-lifetime` for the [unmodified competitive comparison](../../README.md#browser-find-after-scrolling).

## Samples

- The four 200-open sessions ran in this order, with other serial experiments in between. `before.jsonl` uses the baseline, `trials/without-preview.jsonl` uses the anchor, DOM and Find changes, `after.jsonl` adds the short preview, and `before-repeat.jsonl` repeats the baseline. Each session has one browser, 200 checked selections and 200 saved anchors. Each checks the node count after disposal. The optional heap assertion was added after these measurements and exercised in `trials/guard.jsonl` on the final reader with 12 medium reports. Timings exclude the final collection. The different sizes share one process and cannot be treated as independent peak measurements.
- `trials/retain.jsonl` and `trials/discard.jsonl` are controls on the baseline using `12 420` with and without a final `discard` argument. `trials/detach.jsonl` repeats retention with the intermediate build. `trials/large.jsonl` uses `8 1280` on the revised reader, which can enter the quick-switch policy on repeated opens.
- `trials/scroll.jsonl` and `trials/adaptive.jsonl` measure one fresh large open per process using `1 1280`, twice in each order. In the adaptive variant an eager desktop scroll listener recorded an 80 ms window. When the previous interval exceeded 21 ms during this window, the next append could add at most 80 blocks instead of 160. The unchanged version remained in production.
- `trials/native.jsonl` is an exploratory paired run of the intermediate build against the baseline with `native` as the last argument to the reopen command. `paired.jsonl` compares the finished reader against the same baseline in both orders for all three [reopen workloads](../../../../docs/scorro-corpus.md#repeated-opens-and-memory). `reopen.jsonl` records the separate single-build repeat.
- `actions.jsonl` measures early indexed Find and Contents jumps through Back and another native search. `pair.json` measures the renderer after scrolling. `stress.txt` and `corpus.json` are the standard playground stress and eight-document corpus runs. The separate `small-pair.json` repeats the small comparison in 12 fresh pairs. The clocks, browser sessions and controls differ across these harnesses.
- For the 24 immediate searches per build, combine the native sessions in `paired.jsonl`, `extra-1.jsonl` and `extra-2.jsonl`. Use the [aggregation snippet](../find-memory/README.md#check-the-immediate-search-numbers) with the directory name changed from `find-memory` to `reader-lifetime`. Do not mix in single-build runs or trials. Session order alternates on each repetition.

## Diagnostics

- `geometry.jsonl` compares every parsed block, excluding batching wrappers and the reader controls. The script checks exact serialized markup, width, paragraph and heading fragment counts and horizontal geometry. It reports the number of blocks with vertical differences and fails on differences of one CSS pixel or more. In `trials/exact-boxes.jsonl` the last four fields count blocks with differences in markup, width, height and any fragment coordinate, respectively. That version read rectangle heights before measuring text and required exact vertical equality too. `trials/automatic-visibility.jsonl` quantifies the differences before the final script began measuring content ranges inside the boxes.
- `trials/coverage-before.jsonl` and `trials/coverage-after.jsonl` use an optional diagnostic getter that records group identity in a WeakSet when the reader asks Chromium for rendered text. It discards the returned text. The coverage count immediately before Find excludes ungrouped opening blocks. The [trace script](../../../corpus/find-profile.mjs) uses CDP to time the native call, additional centering and viewport verification through two frames. It reports elapsed and renderer thread milliseconds, plus layout and style and major or minor collection spans across the full interval. Instrumentation affects scheduling. Keep these timings separate from the unmodified comparison.
- The timed builds preceded a guard that avoids counting equations in a partially appended table, which already ends its drawing slice. The synthetic Meridian tables each fit in one slice. The coverage traces and `corpus-repeat.json` from another `pnpm bench:scorro:corpus` use the final build.
