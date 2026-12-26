# Desktop batches and font loading

December 26, 2026. Chromium 159.0.8154.6 on a shared Linux host with eight logical AMD EPYC-Milan CPUs, 1280 × 860 viewport. The previous engine is [27f5f4a](https://github.com/mostlyheath/sidelit/commit/27f5f4a0bf878760faa01671fe2896cf06ab6dca). The new engine keeps eager layout and rendered-text reads on eligible desktop opens. The [scheduler](../../../../docs/architecture.md#progressive-layout) varies append size using the elapsed time between frames. The worker transfers packed buffers and the renderer creates fewer temporary objects.

## Measurements

- The [standard comparison](pair.json), [repeat](pair-repeat.json) and [preloaded prose fonts](fonts.json) use identical input hashes, four rounds of alternating reader order and three opens per session. Only the preloaded run explicitly waits for IBM Plex Serif weights 400, 500 and 600 on both pages. Equation and code fonts can still load during a run.
- The [direct Scorro comparison](versus.jsonl) and [repeat](versus-repeat.jsonl) each alternate the previous and updated builds over six pairs per size, one open per fresh browser. Use the shared fields across both builds. The earlier benchmark predates the new font observations.
- The [immediate native Find trial](native.jsonl) and [repeat](native-repeat.jsonl) each use two sessions per playground build with four large opens per session. The build order reverses between sessions. The driver searches after checking that the article is ready, without scrolling first.
- [Block comparison](geometry.jsonl) checks markup, wrapping, line fragments and block sizes against the previous playground. This forces layout and runs separately from the timing trials.

A separate experiment started the first two appends at 160 blocks, increasing the cap in steps of 64 up to 320. It reduced the median worst opening gap in the smallest report from 46 to 38 ms. On the large report it raised [post-scroll Find](ramp/versus.jsonl) from 150 to 174 ms and [immediate Find](ramp/native.jsonl) from 166 to 190 ms. These trials are excluded from the results for the implementation above.

The [benchmark guide](../../README.md#measurement-boundaries) defines the clocks. Complete DOM still ends one rendering opportunity after the final append. Font-ready frame is a separate observation after coverage checks, font loading and a frame. Its difference from Complete DOM includes the time spent verifying content. Neither clock measures physical presentation.

## Reproduce

On the previous revision, save the production renderer and playground builds outside the next build targets.

```sh
pnpm exec vite build --config bench/competitive/vite.config.ts --outDir ../../test-results/before-renderers
pnpm exec vite build --config vite.scorro.config.ts --outDir ../test-results/before-playground
```

The original playground control was built for the documentation site from the same sources. On the updated revision, run the following jobs serially on an otherwise idle machine.

```sh
READER_PAIR=1 pnpm bench:readers
READER_FONTS=1 pnpm bench:readers
pnpm scorro:build
pnpm exec node bench/corpus/reopen.mjs dist-playground test-results/before-playground native
pnpm exec node bench/corpus/compare-blocks.mjs test-results/before-playground dist-playground
pnpm exec node bench/competitive/compare-readers.mjs test-results/before-renderers test-results/reader-comparison/site > test-results/reader-comparison/versus.jsonl
```

The commands below summarize both standard runs together, the preloaded run and both direct comparisons. For a single new run, use `--pair` in place of `--pair-repeat`, replace the directory with `test-results/reader-comparison` and omit the second JSONL argument.

```sh
pnpm exec node bench/competitive/summary.mjs --pair-repeat bench/competitive/results/eager-dom
pnpm exec node bench/competitive/summary.mjs --fonts bench/competitive/results/eager-dom
pnpm exec node bench/competitive/compare-readers.mjs --summary bench/competitive/results/eager-dom/versus.jsonl bench/competitive/results/eager-dom/versus-repeat.jsonl
```
