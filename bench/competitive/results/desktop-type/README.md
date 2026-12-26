# Large desktop documents

December 26, 2026. These measurements use the same shared eight-CPU Linux host, Chromium 159.0.8154.6, 1280 × 860 viewport and 1,280-chapter synthetic Meridian input as the [previous experiment](../eager-dom/). The control is that experiment’s local Scorro build. The [rejected offscreen typography experiment](experiment.patch) is kept here for comparison. It allowed native search destinations to move as the reader approached them. The engine retains full typography on eager pages. To reconstruct the control build, apply [control.patch](control.patch) to a disposable copy of [27f5f4a](https://github.com/mostlyheath/sidelit/commit/27f5f4a0bf878760faa01671fe2896cf06ab6dca) before building the two controls. The patch includes the common timing observations.

## Offscreen typography experiment

- [First comparison](large-1.jsonl) and [repeat](large-2.jsonl) use all six orders of the previous Scorro build, markdown-it and the experimental Scorro build. Each observation uses a fresh browser with modules loaded. Both Scorro builds render the whole DOM, prepare offsets for native Find and keep distant paragraphs laid out. The experimental build reserves full kerning, ligatures and pretty wrapping for groups that the reader has approached. The [measurement boundaries](../../README.md#measurement-boundaries) are the same for all three readers.
- [First immediate search run](native-1.jsonl) and [repeat](native-2.jsonl) use the two production playgrounds. Each build gets four sessions of four opens, alternating build order. The search starts after checking readiness with no preliminary scroll. Searches within a session are correlated.
- [Geometry after reading](visited.jsonl) compares the two playgrounds after scrolling to each group with provisional typography. The check covers every block in three desktop sizes and a narrow viewport. The desktop cases matched once visited. The 390-pixel case had one block with a 73.75-pixel height difference, so the comparison exited with a failure. Unvisited groups can have different line lengths and wrapping. The original comparison still reports those differences when run without the environment variable.

## Final layout experiment

[This separate patch](last-layout.patch) retains full typography. It keeps the resize observer for the last layout delivery when there are unread groups and raises the budget for reading rendered text from two to three milliseconds. The [six fresh triples](last-layout.jsonl) and [eight immediate searches per build](last-layout-native.jsonl) use the same drivers as above. The previous build was faster on post-scroll search in all six comparisons. Both experiments are excluded from the engine.

See [the performance notes](../../../../docs/performance.md#desktop-typography-on-approach) for medians and limitations.

## Reproduction

On the control revision, save these builds outside the next build targets.

```sh
pnpm exec vite build --config bench/competitive/vite.config.ts --outDir ../../test-results/before-renderers
pnpm exec vite build --config vite.scorro.config.ts --outDir ../test-results/before-playground
```

To reproduce the experiment, apply `experiment.patch` to a disposable copy of the control sources. Run the jobs serially with both saved builds present. For the final layout trial, apply only `last-layout.patch`, omit `SCORRO_VISIT=1` and run the comparison once. The control is the implementation retained in the engine.

```sh
pnpm exec vite build --config bench/competitive/vite.config.ts
pnpm scorro:build
for i in 1 2
do
  pnpm exec node bench/competitive/compare-readers.mjs --large test-results/before-renderers test-results/reader-comparison/site > "test-results/large-$i.jsonl"
  pnpm exec node bench/corpus/reopen.mjs dist-playground test-results/before-playground native > "test-results/native-$i.jsonl"
done
pnpm exec node bench/competitive/compare-readers.mjs --large --summary test-results/large-1.jsonl test-results/large-2.jsonl
SCORRO_VISIT=1 pnpm exec node bench/corpus/compare-blocks.mjs test-results/before-playground dist-playground
```

## Verify the two rejected trials

Both commands should exit with status 1. The first trial misses the DOM and immediate Find targets. The second misses the DOM and post-scroll Find targets.

```sh
d=bench/competitive/results/desktop-type
pnpm exec node bench/competitive/compare-readers.mjs --large --summary "$d/large-1.jsonl" "$d/large-2.jsonl" --native "$d/native-1.jsonl" "$d/native-2.jsonl"
pnpm exec node bench/competitive/compare-readers.mjs --large --summary "$d/last-layout.jsonl" --native "$d/last-layout-native.jsonl"
```
