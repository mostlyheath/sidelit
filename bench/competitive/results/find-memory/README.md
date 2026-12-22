# Peak memory and native search variability

Measured on 22 December 2026 on one shared eight-CPU AMD EPYC-Milan Linux VM with Chromium 159.0.8154.6, 1280 × 860, pnpm 10.33.2 and Node 26.13.0. All performance runs were serialized. See the [results](../../../../docs/performance.md#peak-memory-and-native-search-variability) and [previous experiments](../early-navigation/).

## Reproduce the production runs

Save the output of `pnpm scorro:build` at `84c1672` outside the build directory. Substitute that path for `/tmp/sc-84c-pg` below. On the revision with the reader from `c793103` and the accompanying benchmark scripts, run the following from the repository root.

```sh
pnpm scorro:build
pnpm exec node bench/corpus/reopen.mjs dist-playground /tmp/sc-84c-pg
READER_PAIR=1 pnpm bench:readers
pnpm exec node bench/competitive/summary.mjs --pair test-results/reader-comparison
SCORRO_DISK_INPUT=1 pnpm exec node bench/corpus/reopen.mjs dist-playground /tmp/sc-84c-pg switch
pnpm exec node bench/corpus/first-action.mjs dist-playground /tmp/sc-84c-pg
pnpm exec node bench/corpus/reopen.mjs dist-playground /tmp/sc-84c-pg early-switch
SCORRO_STRESS=1 pnpm bench:scorro:reader
pnpm bench:scorro:corpus
pnpm bench:scorro:reopen
for run in 1 2; do
  pnpm exec node bench/corpus/reopen.mjs dist-playground /tmp/sc-84c-pg native
done
```

- `paired.jsonl` compares four consecutive indexed lookups, four immediate native searches and one native search after five seconds at rest, each in a fresh process. The [reopen harness](../../../../docs/scorro-corpus.md#repeated-opens-and-memory) runs both build orders. The `native` entries from this file and `extra-1.jsonl`, `extra-2.jsonl` make up 24 immediate searches per build. Each repetition has its own round numbers. Count every observation. Each group of four opens shares one process and one lifetime peak.
- `early-switch.jsonl` requests indexed Find while each of four documents is opening, closes Find and waits 800 ms before the next open. This time starts before the Playwright file transfer and includes interactions. `stage` is checked when the final reference is visible.
- `disk.jsonl` repeats just the switching workload with temporary paths to the same generated documents. The historical default uses Playwright buffers. The transfer itself can contribute to the renderer peak, especially before replacement of an already drawn file.
- `pair.json` uses the [unmodified renderer protocol](../../README.md#browser-find-after-scrolling). Summarize with `pnpm exec node bench/competitive/summary.mjs --pair bench/competitive/results/find-memory`. Compare to `../early-navigation/pair.json`. Those two renderer runs were at different times. The playground runs alternate builds directly.
- `actions.jsonl` covers [early Find and Contents](../early-navigation/README.md#reproduce) followed by Back and a separate native search. `stress.txt`, `corpus.json` and `reopen.jsonl` are the standard single-build stress, eight-document and repeated-open tests. The single-build samples are separate from the alternating comparison.

## Diagnostic trials

The files in `trials/` retain exploratory measurements on copies of the production playground. They are excluded from the production samples. To repeat the probes, open the two variants of the 1,280-section report in alternating order as in `bench/corpus/reopen.mjs`. Each series starts a new browser at open 1. Use the default buffer transfer unless marked `disk`. Instrument only the diagnostic build.

- `first`, `ready` and `gap` come from animation frames beginning with the file input change. `height` is article height. `groups` counts mounted batches. `count` and `prime` count calls and cumulative milliseconds through the native getter for `innerText` on batches before search. No returned text is saved. `prep` is additional work under test just before search. `sync`, `center` and `frames` cover the call, centering, then two frames through verification. `find` covers all three. `cpu` is the CDP Performance TaskDuration delta across the evaluation, which includes instrumentation and can include other main-thread tasks. It cannot isolate CPU time in the matching algorithm.
- Use CDP Memory.getDOMCounters and Runtime.getHeapUsage for nodes, JS and Blink heap, plus the largest renderer's Linux resident and high-water values. All memory values are MiB. `transfer` is sampled immediately after Playwright supplies the input, `readyMem` at full DOM readiness and `after` after search. The transfer observation can include work in the change handler.
- `trace-and-css.jsonl` starts with five opens at the baseline using devtools.timeline, blink.user_timing, blink_gc and v8 tracing, with performance marks bracketing the untouched native call. Sum main-thread Layout and UpdateLayoutTree spans and separately MajorGC and MinorGC spans starting inside the marks. `totalGC` also includes opening. The remaining trials compare defaults, paragraph font kerning (auto or none), overflow wrapping (break-word), ordinary wrapping instead of pretty, those three changes combined with auto kerning, removal of batch containment, omitting idle reads or reading the entire article just before search. Include `prep` when judging that last trial.
- `before-append.jsonl` compares idle reads alone with up to two groups in two milliseconds before each append. `transport.jsonl` compares buffers and disk paths, moving selection styles to the article, pre-wrap, break-spaces, nowrap, optimizeSpeed, sans-serif and disabling ligatures. Typography variants are probes only.
- `teardown.jsonl` uses the pre-append prototype. `dataset` sets block attributes directly. `styles` also uses inherited selection. `cool` reapplies automatic visibility after reading each batch. `deferread` applies it from the start. `flush` reads the pane height after removal, `retire` hides the old page and reads the pane height before removal, and `clear` empties each old batch separately.
- `paint.jsonl` probes removing custom highlight rules (`nohigh`), additionally removing selection and universal reader styling (`minimal`), or moving the three custom highlight rules to the article with (`hlAll`) or without (`hl`) moving selection too. `scoped.jsonl` uses the new block-local highlight rules and selection fallback with pre-append reads.
- `scheduling.jsonl` holds the style changes fixed and compares idle alone, a ResizeObserver reading up to eight groups in two milliseconds after layout, and the pre-append experiment (`m6`) in both orders. The production observer disconnects at the final append. Idle callbacks can finish remaining groups.
- `outline-1.jsonl` and `outline-2.jsonl` each use `pnpm exec node bench/corpus/first-action.mjs /tmp/outline-experiment dist-playground contents`. Here `before` is the revised production build. For the experimental build read and discard `innerText` from the last frame’s two newly visible groups of heading buttons before revealing the next two in `src/scorro/Contents.tsx`. Schedule one final frame to read the last groups.
- `profile.jsonl` comes from `pnpm exec node bench/corpus/find-profile.mjs dist-playground 10`. The [diagnostic script](../../../corpus/find-profile.mjs) records ten consecutive opens in a single Chromium process. The wall and thread fields use performance marks in Chromium tracing. Thread time is omitted if unsupported. The call includes Chromium’s own scrolling, and centering is the additional explicit scroll. Presentation runs through the viewport check after two frames. Layout includes UpdateLayoutTree. Layout and GC each count the union of recorded renderer main-thread spans starting between the first and last marks. The trace adds overhead and can change the collection schedule.

## Check the immediate-search numbers

Run from the repository root. The median uses the two middle values and rounds once. `collected.peak` is the kernel's lifetime high-water mark, which survives collection.

```sh
pnpm exec node --input-type=module <<'JS'
import { readFileSync } from 'node:fs'
const runs = ['paired', 'extra-1', 'extra-2'].flatMap(name =>
  readFileSync('bench/competitive/results/find-memory/' + name + '.jsonl', 'utf8')
    .trim().split('\n').map(line => JSON.parse(line)))
const median = values => {
  const sorted = values.toSorted((a, b) => a - b)
  const i = sorted.length / 2
  return Math.round((sorted[i - 1] + sorted[i]) / 2)
}
for (const build of ['before', 'after']) {
  const sessions = runs.filter(r => r.build === build && r.mode === 'native')
  const first = sessions.map(r => r.opens[0])
  const reopens = sessions.flatMap(r => r.opens.slice(1))
  const times = [...first, ...reopens].map(o => o.nativeMs).sort((a, b) => a - b)
  const peaks = sessions.map(r => r.collected.peak)
  console.log(build, {
    first: median(first.map(o => o.nativeMs)), reopen: median(reopens.map(o => o.nativeMs)),
    median: median(times), slowestTwo: times.slice(-2), over300: times.filter(t => t > 300).length,
    readyRSS: median(first.map(o => o.ready.rss)), firstPeak: median(first.map(o => o.after.peak)),
    sessionPeak: median(peaks), range: [Math.min(...peaks), Math.max(...peaks)]
  })
}
JS
```
