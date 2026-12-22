# From Markdown to a navigable model

The baseline is `2171f4d`. The engine changes are in `163607a` and the preview notification fix is in `4d575ad`. All sessions ran serially on the same shared eight-CPU EPYC-Milan Linux VM with Node 26.13.0, pnpm 10.33.2 and Chromium 159.0.8154.6. Timing varied substantially. Use the [performance notes](../../../../docs/performance.md#worker-messages-and-navigation) for interpretation. The [original browser Find samples](../browser-find/) are unchanged.

Build the baseline with `pnpm scorro:build` and save its `dist-playground` as `/tmp/sc-217-pg`. Run on the updated checkout with the same dependencies and browser.

```sh
pnpm scorro:build
SCORRO_PROFILE_READS=1 pnpm exec node bench/corpus/find-profile.mjs /tmp/sc-217-pg 6
pnpm exec node bench/corpus/model-profile.mjs dist-playground /tmp/sc-217-pg 4
pnpm exec node bench/corpus/worker-profile.mjs dist-playground /tmp/sc-217-pg 12
READER_PAIR=1 pnpm bench:readers
pnpm exec node bench/competitive/summary.mjs --pair test-results/reader-comparison
pnpm bench:scorro:parser
SCORRO_STRESS=1 pnpm bench:scorro:reader
pnpm bench:scorro:corpus
pnpm bench:scorro:reopen
pnpm exec node bench/corpus/reopen.mjs dist-playground /tmp/sc-217-pg
pnpm exec node bench/corpus/compare-blocks.mjs /tmp/sc-217-pg dist-playground
pnpm exec node bench/corpus/lifetime.mjs /tmp/nav-final build
SCORRO_CHECK_HEAP=1 pnpm exec node bench/corpus/lifetime.mjs /tmp/nav-final 200 > /tmp/after.jsonl
pnpm exec node bench/corpus/lifetime-summary.mjs /tmp/after.jsonl
# After the preview notification fix
pnpm scorro:build
pnpm exec node bench/corpus/first-action.mjs dist-playground /tmp/sc-217-pg
for run in 1 2; do
  pnpm exec node bench/corpus/reopen.mjs dist-playground /tmp/sc-217-pg native
done
```

The [renderer harness](../../README.md#measurement-boundaries) starts with an input string. The [playground workloads](../../../../docs/scorro-corpus.md#repeated-opens-and-memory) use file inputs. Their clocks and process peaks are separate.

## Diagnostics

- [Native traces](trials/trace-before.jsonl) time six consecutive native searches on the original playground. The script checks text and visibility. Script, event, layout and paint spans after centering may overlap. Thread ticks and elapsed time differ. The coverage counter tracks rendered-text reads without retaining their result.
- [Model traces](trials/model.jsonl) measure a real file input through the first observed drawing state. Each fresh browser switches between three files at drawing. File order rotates each round and build order reverses. The standard input uses the large Meridian report. The unique input numbers each repeated dawn sentence. The prose control uses 2,400 headings and marked paragraphs. Only this diagnostic wraps the worker and DOM methods. It records the worker request, completion handler return, article replacement and drawing state relative to file change. The blocks field counts direct children at replacement, including groups. Active worker time includes posting and excludes pauses waiting for resume. Thread ticks count CPU across those same bursts through the last complete reply, excluding module startup and the final send. Handler time on the page overlaps worker parsing. Do not add overlapping intervals.
- [Short opening](trials/short-opening.jsonl) and [ordinary opening](trials/full-opening.jsonl) are earlier runs without thread tracing, six pairs each. The short experiment capped the first authoritative eager desktop pass at the number of preview blocks. The ordinary pass also introduced partial sharing of frozen points and negotiation of the wire format. The corresponding early actions are [short](trials/short-actions.jsonl) and [ordinary](trials/full-actions.jsonl). These comparisons used different sessions. Switching to deferred layout, browser scheduling and environmental load can all affect elapsed time.
- The [isolated worker test](worker.jsonl) loads each production worker as a module from a loopback server, then times from construction through the complete message in a blank page. Each sample starts a fresh worker without a preview. The six build orders repeat twice. The `legacy` build uses the revised parser with object messages. The `after` build requests packed prose. Each verifies block count against its peers and the root EOF against the input. The measured interval includes structured cloning, message dispatch and backpressure. It excludes page rendering and main-thread expansion and freezing. The prose control uses a separate generated text. These timings cannot substitute for visible navigation.

## Which revision each trial measures

The [first comparison](trials/pair.json) and [model traces](trials/model.jsonl) predate a refinement letting the outer inline span reuse its starting point even when it has nested text. They also predate the fallback to ordinary parsing on platforms without structuredClone. The [earlier full-opening action test](trials/full-actions.jsonl) and its model trial also predate additional packed-record length checks. The [repeat comparison](pair.json), stress, corpus, reopen, geometry and lifetime runs include those changes. The renderer comparison, actions, reopen, stress and lifetime tests have no tracing wrappers.

The [early actions](actions.jsonl) and additional native runs ([first](native-1.jsonl), [second](native-2.jsonl)) include the subsequent change to notify an embedder of the preview only once even if rendering it takes several frames. The revision leaves timing boundaries, layout and native search unchanged. The [initial paired run](paired.jsonl) includes switching and settled controls. Combine its native rows with the additional native runs to summarize six processes and 24 searches per build. Take the median of all 24 elapsed values and report the slowest value individually. Count process peaks once per session. Exclude the separate [single-build reopen run](reopen.jsonl).

The [untimed geometry comparison](geometry.jsonl) forces layout at 1,280 pixels for all three sizes and 390 pixels for the short report. It checks individual block markup, widths and line fragments. Positions are relative to each block. The [200-open session](after.jsonl) cycles sizes, scrolls during drawing, verifies every indexed result and retains one passage per revision. It requests collection only after disposal.
