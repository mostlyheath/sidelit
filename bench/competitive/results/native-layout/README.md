# Chromium native Find on progressive pages

Measured 22 December 2026 on one shared Linux VM with eight logical AMD EPYC-Milan CPUs. Chromium 159.0.8154.6, Node 26.13.0, pnpm 10.33.2. Benchmarks ran one at a time. See [results and limitations](../../../../docs/performance.md#progressive-desktop-layout-and-native-find) and [renderer methodology](../../README.md#reproduce).

## Production runs

`before/` is a fresh baseline at `19cc8f9`. The final production runs use the revised layout in `a6945af`. The separate historical [browser-find](../browser-find/) samples are unchanged. Each production pair file includes fixture hashes, process order, load, content counts and all 72 opens. Summarize from the repository root.

```sh
pnpm exec node bench/competitive/summary.mjs --pair bench/competitive/results/native-layout/before
pnpm exec node bench/competitive/summary.mjs --pair bench/competitive/results/native-layout
pnpm exec node bench/competitive/summary.mjs --pair bench/competitive/results/native-layout/trial
pnpm exec node bench/competitive/summary.mjs --small-pair bench/competitive/results/native-layout/trial
```

To repeat, save the output of `pnpm scorro:build` from the starting revision in a separate directory as well as running the renderer pair on that revision. Run these commands on the updated revision. Replace the last path with the saved playground directory.

```sh
READER_PAIR=1 pnpm bench:readers
pnpm exec node bench/competitive/summary.mjs --pair test-results/reader-comparison
SCORRO_STRESS=1 pnpm bench:scorro:reader
pnpm bench:scorro:corpus
pnpm bench:scorro:reopen
pnpm exec node bench/corpus/reopen.mjs dist-playground /tmp/sc-base-pg
```

- `stress.txt` contains the reader benchmark output for indexed Find and Back. `corpus.json` is the eight-document production corpus report.
- `reopen.jsonl` contains the three playground sessions. `paired.jsonl` repeats these in before/after then after/before order. Native sessions search without the scroll sequence. Settled sessions wait five seconds from ready. Switch sessions jump with indexed Find and wait 800 ms per document. See the [measurement boundaries](../../../../docs/scorro-corpus.md#repeated-opens-and-memory).
- `switch.jsonl` is an additional paired run with the final `switch` argument before adding background measurement after a type change. No type changes occur in that test.
- `trial/` records the first full desktop prototype. It used a two-second switch window and did not defer layout again on a type change. `trial/small-pair.json` uses `READER_SMALL_PAIR=1 pnpm bench:readers`. The summary's paired wins count refers to DOM completion.

## Diagnostics

`trace.jsonl` contains main-thread phase measurements from the [diagnostic build](../../README.md#tracing-native-find). Apply just the trace instrumentation in `ad91f4a` to reproduce the baseline trace. Each line describes one fresh browser. Tracing adds overhead. Raw DevTools traces are generated locally.

`experiments.jsonl` contains exploratory measurements on the large report. These used temporary substitutions in isolated diagnostic bundles. They are directions for investigation, excluded from production medians. The following describes the probes so they can be repeated without relying on minified variable names.

- `work` is extra synchronous work between the opening checks and scrolling. Include it when judging an approach. `sync` covers native Find, `center` the selection check and explicit centering, `paint` the interval through two frames, and `second` a second synchronous search from the top. `quick` shortened scrolling to one step. `md` selected markdown-it.
- `floor` and `floor2` tried overriding automatic visibility with visible layout (`eager`), adding containment (`contain`), simplifying text wrapping and letter spacing (`plain`), disabling wrapping, changing kerning or substituting monospace. The geometry probes read the first child's bounding box per group (`read`), or a Range around each group or the whole article. `text` and `textGroup` read rendered text for the article or each group.
- `css` varied inherited selection styles (`sel`), the universal box rule (`base`) and forcing six groups visible per batch before reading their text (`promote`).
- `early` and `post` tried eager groups during drawing, optionally keeping a deferred prefix of the indicated block count (`start`). They read text at idle (`prime`) or before the next append (`post`). `release` and `cool` restored automatic visibility after reading. `raf` used animation frames, `cap` set the append limit, `inherit` omitted the per-group custom property and `bigger` increased the group limit to 48.
- `v1-d` and `contain` tested eager groups with the initial direct children still deferred, removing containment, clipping and removing the remaining automatic visibility (`noauto`). `long` used 48 blocks per group and `more` raised the append limit to 240. `v2-d` and `batch` used visible layout throughout with timer or frame scheduling. `large` raised the group limit to 96. `v3-d` used frames with 160 blocks per append and groups of up to 96.
- `trial/caps.jsonl` varies the desktop append limit in the first full prototype. `trial/offsets-*.jsonl` alternates the same prototype with a build omitting only the idle `innerText` read (`skip`). `primed` counts reads before scrolling, `totalReads` through the visible result.
- `trial/reflow.jsonl` changes the article size to 22 then 25 px at the top after the normal search. `stock` keeps full layout. `defer` switches groups to automatic visibility in the same task as the first size change. `before` switches two frames earlier. `layout` measures the first size assignment through an article height read, `visible` includes preparation and two frames. `measure` waits five seconds after the second change, starting a single group per idle callback after 750 ms with 10 ms remaining. `i` counts groups, `worst` is the longest measurement and `gap` the largest frame gap while waiting. `afterFind` includes the second search, centering and two frames.
