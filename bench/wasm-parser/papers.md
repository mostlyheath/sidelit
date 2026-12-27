# Opening a research supplement

[Scorro Paper](../scorro-report.ts) is a synthetic astronomy supplement. All inputs are reproducible without private research files. Each section includes six paragraphs with varying measurements, numeric citations, emphasis and explicit references to a late catalogue definition. A quarter of the sections wrap paragraphs over four physical lines. Every 24th section adds a table, equation and text fence. The control for this study is `f51dba1`. The builds isolate [prose.ts](../../packages/engine/src/prose.ts), keeping the renderer fixed. Measurements used Chromium 159 and Node 26 on a shared Linux machine with concurrent work on other cores. Times below are paired-run medians in milliseconds. Small samples give limited evidence about tails.

## Complete reader

The [bb driver](bb.mjs) wraps 640 sections with the same opening and closing targets it uses for the manual. This puts the report's metadata after the opening paragraph. Both builds receive 1,113,853 UTF-8 bytes through the in-memory bb file API. The mock reports encoded byte length for repeat opens and refreshes as well as initial loads. Fresh opens use a new page. Repeat opens replace the sandbox and reuse cached plugin assets. Neither includes native file I/O.

The [final run](results/bb-paper-final.jsonl) alternates six pairs of fresh opens and six pairs of repeat opens per document. First text measures insertion of the first paragraph. Native Find runs in the first animation callback after ready and checks the exact selection. Refresh changes the introduction with Find active and checks the retained heading and revised count.

| Input | First text | Ready | Open to native match | Native call | Active Find refresh |
| --- | ---: | ---: | ---: | ---: | ---: |
| Paper, fresh | 379 → 239 | 1,836 → 1,085 | 1,903 → 1,141 | 63 → 52 | 55.5 → 59.2 |
| Paper, repeat | 244 → 199 | 1,557 → 891 | 1,609 → 948 | 57 → 56 | 44.6 → 43.2 |
| Manual, fresh | 254 → 168 | 587 → 619 | 617 → 656 | 25 → 30 | 10.4 → 13.8 |
| Manual, repeat | 133 → 96 | 533 → 543 | 562 → 565 | 21 → 21 | 8.9 → 8.3 |

Paper readiness improved in 12/12 pairs. Its combined p90 fell from 2,063 to 1,133 ms. Manual first text improved in 12/12 but readiness improved in just four. Manual p90 readiness increased from 669 to 716 ms. A fast introduction leaves a longer gap before the rest of that document appears.

In the [initial build](results/bb-paper.jsonl), parsing citation groups and wrapped lines improved readiness in every pair but the first paragraph appeared later in every pair. The opening included an unsupported block. The final preview stops at the blank line after a complete title and introduction, leaving all uncertain content to the worker. In the separate [stage run](results/bb-paper-preview.jsonl), first text fell from 322 to 257 ms for the paper and 217 to 130 ms for the manual. Paper worker completion fell from 988 to 422 ms and drawing started at 512 ms instead of 1,081 ms. The worker completion message precedes model assembly. See [browser coverage](../../browser/scorro-embed.spec.ts) for unresolved links, preview selection, final source ranges and cancellation.

### Indexed Find

[Separate fresh pages](bb-indexed.mjs) issue a query as soon as the control is enabled, or after readiness. The driver verifies the exact highlight in the viewport and rechecks after readiness and two animation callbacks. No native search warms the page. Six alternating pairs per mode.

| Build | Open to hit during opening | Query to hit during opening | Query to hit after ready |
| --- | ---: | ---: | ---: |
| [Parser changes](results/bb-paper-indexed.jsonl) | 1,272 → 601 | 973 → 335 | 17.3 → 11.0 |
| [With earlier preview](results/bb-paper-final-indexed.jsonl) | 1,208 → 608 | 947 → 313 | 19.8 → 11.3 |

The final run reached the opening target sooner in 6/6 pairs. Open-to-hit p90 fell from 1,389 to 705 ms. An early jump prioritizes the destination and can delay the remaining drawing.

[Linux WebKit 27.2](results/bb-paper-webkit.jsonl) reached the opening target in 967 ms instead of 1,897 ms across four alternating pairs. Here the input was entered during opening, but the visible highlight followed readiness in both builds. The median query after readiness fell from 26.5 to 17 ms. This is a small Playwright run, with macOS and physical devices still unmeasured.

[Typing in the mounted reader](bb-typing.mjs) uses the first parser build and separate 640-section paper and station manual inputs. It alternates the six unrelated terms alone with the same terms following eight prefixes of Hawthorn and seven typo corrections. Each page repeats its sequence after an introductory edit with Find still active. Durations sum input through exact visible highlight or verified absence per query. The next-frame stability check falls outside the timer. The sequence includes 東京, μs, absent terms and a truncated dense result. Each control pair checks identical result counts.

| [Six pairs](results/bb-paper-typing.jsonl) | Typing | Correction | Six alone | Six after correction |
| --- | ---: | ---: | ---: | ---: |
| Paper | 22.0 | 9.3 | 46.3 | 33.1 |
| Paper after refresh | 12.5 | 7.5 | 23.4 | 26.9 |
| Manual | 19.2 | 7.6 | 22.2 | 14.4 |
| Manual after refresh | 10.2 | 5.7 | 12.7 | 11.2 |

The initial control pays for cold search. The earlier [core-only slowdown](../corpus/find-typing.md) on unrelated terms after a correction did not recur consistently in the mounted manual. The paper sequence after refresh cost 3.5 ms more at the median. These comparisons test query order within one build.

## Standalone reader

[The production browser comparison](../competitive/compare-readers.mjs) uses the complete 2,229,848-byte supplement without the bb wrapper. It starts with loaded modules and rotates all six orders of Scorro before, markdown-it with plugins, and Scorro after. All three must render 1,280 sections, 7,680 catalogue links, 7,680 citations and 54 tables and equations each. The first paragraph must be visible. Complete includes an animation opportunity after the last append. Native Find follows scrolling and ends with an exact visible selection. Frame gap is the median of each open's longest frame interval.

| Run | First paragraph | Complete | Frame gap | Native Find |
| --- | ---: | ---: | ---: | ---: |
| [Parser](results/paper.jsonl) | 48 → 33 | 2,510 → 1,428 | 57 → 71 | 151 → 158 |
| [Repeat](results/paper-check.jsonl) | 47 → 29 | 2,957 → 1,616 | 74 → 76 | 160 → 170 |
| [With earlier preview](results/paper-final.jsonl) | 41 → 25 | 2,282 → 1,585 | 57 → 79 | 150 → 166 |

All 18 pairs improved first text and completion. In the final six pairs the longest frame interval grew in every pair and median scroll gap grew from 22.8 to 26.2 ms. Native Find after scrolling took longer in four pairs. This schedule differs from the first-frame call in bb. Markdown-it in that run took 1,361 ms to first text, 1,405 ms to completion and 187 ms for native Find. Scorro displayed text earlier in all six pairs and completed sooner in two. Keep measuring time to first content, responsiveness and time to completion separately.

## Synchronous model

[The core comparison](../corpus/parse-paper.mjs) uses a numbered variant with 320 sections and compares the complete nested tree, positions and headings in warmup. It checks match equality in every pair. Search starts on a fresh model. The other inputs are the unchanged Meridian report and the host protocol and user guide from the control commit.

| Input | [8 pairs](../corpus/parse-paper.jsonl) | [20 pairs, reversed](../corpus/parse-paper-check.jsonl) | [24 pairs per process](../corpus/parse-paper-isolated.jsonl) | Isolated first Find |
| --- | ---: | ---: | ---: | ---: |
| Numbered paper | 394 → 38 | 346 → 36 | 308 → 39 | 5.93 → 1.48 |
| Report | 29.5 → 23.7 | 21.2 → 25.9 | 24.2 → 25.8 | 0.35 → 0.36 |
| Host protocol | 49.3 → 56.9 | 48.0 → 53.6 | 43.6 → 38.9 | 0.56 → 0.54 |
| User guide | 39.1 → 47.9 | 36.2 → 39.8 | 46.3 → 42.9 | 0.56 → 0.47 |

The mixed runs alternate build order and interleave workloads after one warmup. Both guides slowed down in both mixed runs. Separate processes with four warmups reversed that effect, while Meridian still took 1.6 ms longer. Keep both schedules. The paper gain is repeatable. It does not predict the cost of equation-heavy articles, linked bibliographies or irregular guides.

## Reproduction

Use identical locked dependencies and the same benchmark sources for both builds. In a disposable copy based on `f51dba1`, take the new `bench/scorro-report.ts`, `bench/competitive/page.tsx` and benchmark drivers. Build the control, then replace only `packages/engine/src/prose.ts` with the paper implementation and rebuild to separate paths. The earlier parser runs predate numbered headings and stopping a preview at the first unsupported block. Keep the output directories outside the source tree or under test-results. Use a fresh temporary output directory for each comparison.

```sh
# For each build, set OUT to a different absolute temporary directory.
pnpm scorro:plugins
mkdir -p "$OUT"
cp extensions/bb-plugin-scorro/dist/app.js "$OUT/app.js"
pnpm exec vite build --config bench/competitive/vite.config.ts --outDir "$OUT/site"

# Set BEFORE and AFTER to the corresponding absolute directories.
export SCORRO_CANDIDATE="$AFTER/app.js"
b=bench/wasm-parser
taskset -c 2-5 pnpm exec node "$b/bb.mjs" 6 "$BEFORE/app.js" --first-frame --repeat --cases=paper,manual
taskset -c 2-5 pnpm exec node "$b/bb.mjs" 6 "$BEFORE/app.js" --first-frame --repeat --cases=paper,manual --stages
taskset -c 2-5 pnpm exec node "$b/bb-indexed.mjs" 6 "$BEFORE/app.js" paper
WEBKIT_BINARY=/path/to/playwright-webkit-launcher taskset -c 2-5 pnpm exec node "$b/bb-indexed.mjs" 4 "$BEFORE/app.js" paper
taskset -c 0,1 pnpm exec node "$b/bb-typing.mjs" 6
taskset -c 2-5 pnpm exec node bench/competitive/compare-readers.mjs --paper "$BEFORE/site" "$AFTER/site"
taskset -c 6 pnpm exec node bench/corpus/parse-paper.mjs 8 f51dba1
taskset -c 0 pnpm exec node bench/corpus/parse-paper.mjs 20 f51dba1 --reverse
for input in host guide report numbered; do
  taskset -c 0 pnpm exec node bench/corpus/parse-paper.mjs 24 f51dba1 --case="$input"
done
```

Redirect stdout per run to JSONL. Pass a file to `bb-summary.mjs` for opens or indexed jumps, `compare-readers.mjs --paper --summary` for standalone runs, or [paper-summary.mjs](../corpus/paper-summary.mjs) for typing and core runs.
