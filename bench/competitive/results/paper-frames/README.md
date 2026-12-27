# Frame intervals and Find in research papers

These comparisons use synthetic papers, Chromium 159.0.8154.6 and a shared Linux machine. Reader measurements used CPUs 2–5. The starting engine was `7ee05ab`. The charts for 0.1.0 use different inputs. Each number below is a median. Compare the two builds within each run. Background load varied considerably.

## Opening and browser Find

[One diagnostic trace](trace-before.jsonl) of the 2,229,848-byte paper showed 777 ms of layout during drawing, including 416 ms shaping lines. The native Find call itself then occupied 182 ms without another layout event. The longest frame interval was 93 ms. Tracing adds overhead. Use untraced comparisons for latency.

[The standalone reader](../../page.tsx) starts with modules and input in memory. Completion includes a frame after the final append. The longest interval and nearest-rank p95 are computed per open across animation callbacks. The stall count includes intervals over 50 ms. The reader checks 1,280 sections, 7,680 citations, 7,680 links, 54 equations and 54 tables, waits for fonts, scrolls for 48 frames and returns to the start. Native measures the synchronous `window.find` call. Visible includes centering, two frames and an exact visible selection check. All times are milliseconds.

| Run | Pairs | First paragraph | Complete | Longest interval | p95 interval | Stalls | Longest scroll interval | Native | Visible |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [Short first append](short-start.jsonl) | 8 | 23.5 → 22.6 | 1,407 → 1,322 | 64.6 → 58.4 | 48.9 → 47.6 | 2 → 2 | 24.0 → 22.6 | 140 → 127 | 150 → 138 |
| [Confirmation](short-confirm.jsonl) | 10 | 23.8 → 24.5 | 1,413 → 1,321 | 74.6 → 62.2 | 47.1 → 45.6 | 2 → 1.5 | 29.2 → 23.5 | 155 → 135 | 167 → 150 |
| [Integrated, concurrent test load](all.jsonl) | 8 | 37.0 → 30.9 | 1,853 → 1,573 | 83.1 → 87.3 | 61.2 → 54.8 | 7.5 → 4 | 31.4 → 26.9 | 167 → 185 | 185 → 200 |
| [Integrated repeat](all-repeat.jsonl) | 12 | 29.5 → 32.4 | 1,617 → 1,618 | 82.3 → 80.5 | 55.6 → 54.9 | 3 → 4 | 29.1 → 29.4 | 156 → 174 | 168 → 190 |
| [Integrated, browser suites finished](all-alone.jsonl) | 16 | 29.9 → 32.1 | 1,628 → 1,493 | 83.3 → 82.9 | 52.6 → 55.3 | 3 → 3 | 28.0 → 27.5 | 158 → 148 | 167 → 166 |

The first two runs combine packed multiline paragraphs with a smaller first append. This gives selection style checks and the next append room in the opening frame. The longest interval improved in 7/8 and 5/10 pairs, completion in 5/8 and 8/10, the native call in 4/8 and 7/10. Long frames remain. The change does not establish a general browser search speedup.

Across the three integrated runs completion improved in 26/36 pairs, the longest interval in 18/36 and the synchronous native call in 15/36. In the final run, with the other browser suites finished, 12/16 opens finished earlier. Both builds still had a median of three long intervals. Native Find was slower in the first two integrated runs and the last run showed almost identical time to visible selection. Count the completion improvement. Keep native latency and stalls open as performance issues.

Three earlier six-pair trials explain the choice.

- [Pacing all batches](paced.jsonl) lowered the within-open p95 from 55 to 47 ms but lengthened completion from 1,506 to 1,740 ms and the maximum interval from 69 to 73 ms.
- [Compact multiline paragraphs alone](compact.jsonl) cut completion from 1,622 to 1,478 ms. The maximum rose from 70 to 79 ms.
- [Pacing later batches as well as the first](steady.jsonl) with compact paragraphs increased completion from 1,528 to 1,732 ms. The maximum rose from 66 to 70 ms.

## Immediate Find and repeated switches

[The playground driver](../../../corpus/reopen.mjs) uses two fresh sessions per build, four opens per session with alternating revisions. Session order reverses in the second round. File handoff through the ready poll and native Find through exact visibility are separate clocks. Combined sums the two for each open, excluding the intervening memory sample. The indexed path types into the reader during opening, verifies the final paragraph and waits 800 ms before switching. Memory comes from Chromium and Linux renderer RSS. After replacement, the driver forces collection and checks retained DOM and JavaScript heap.

On the 1,280-section paper with in-memory file transport the native-to-visible median changed from 174 to 152 ms in [one run](short-start-native.jsonl) and 152 to 178 ms in [the repeat](short-confirm-native.jsonl). The repeat measured 1,974 → 1,884 ms combined. First-ready JavaScript heap fell from 20 to 17 MiB in both. Four-open renderer peaks went in opposite directions.

The 2,400-section paper has 4,187,210 bytes and over 21,000 blocks. These runs use temporary files on disk. The desktop reader defers layout above 16,384 blocks.

- [Short first append and compact paragraphs](short-start-limit-native.jsonl) brought ready from 950 to 858 ms but immediate native Find rose from 1,720 to 1,836 ms. The smaller append only affects eager layout.
- [Eager layout through 24,576 blocks](eager-limit-native.jsonl) versus the short-start build cut native Find from 1,850 to 398 ms. Ready rose from 925 to 3,005 ms, combined from 2,713 to 3,377 ms and first-ready peak from 223 to 425 MiB. [Indexed jumps](eager-limit-early-switch.jsonl) improved from 1,043 to 554 ms. Rejected due to upfront cost.
- [Extending indexed jumps alone](navigate-limit-early-switch.jsonl) through 24,576 blocks brought time to the last result from 881 to 479 ms. [Native Find](navigate-limit-native.jsonl) changed from 1,772 to 1,674 ms. Keep the smaller limit for eager layout.
- [Reading group innerText](prime-limit-settled.jsonl) instead of measuring the first child during deferred idle work increased native Find after five seconds from 1,465 to 1,995 ms. This was a pilot with two single opens per build. Keep the geometry read.
- [All changes against the original engine](all-limit-early-switch.jsonl) brought indexed lookup from 1,098 to 583 ms. Every new result was visible during drawing. [Ready](all-limit-native.jsonl) changed from 955 to 851 ms, native Find from 1,864 to 1,780 ms and combined from 2,947 to 2,705 ms. Session peaks were 1,151 and 1,123 MiB. Treat the native difference cautiously given the other runs. See [capacity measurements](../../../corpus/capacity/README.md).

### Follow-up idle work

Two more small pilots each used two single opens per build, five seconds of animation frames after ready, and then native Find. Both start from `b204b18`. Only for documents with 16,385–24,576 blocks, the [first trial](promote-limit-settled.jsonl) set each eligible group's inline `contentVisibility` to `visible` and `contain` to `content` in place of the deferred geometry read. Visible search rose from 990 to 1,309 ms and the maximum idle interval rose from 35 to 46 ms. The [second trial](twelve-limit-settled.jsonl) retained the geometry read and raised the deferred group cap per callback from six to twelve within the same 12 ms deadline. Search changed from 1,151 to 1,232 ms and the maximum idle interval from 39 to 43 ms. Neither change ships. Reproduce with the 2,400-section command below and `settled` in place of `native`.

## Linked bibliography

[The parser study](../../../corpus/parse-paper.mjs) adds 960 late numeric definitions to 320 sections for 609,335 bytes. Each process checks complete trees with positions, outlines and Find during four warmups. It times synchronous parsing and the first indexed search for Hawthorn in eight alternating pairs. [First run](../../../corpus/bibliography-normal.jsonl) medians were 418 → 115 ms to parse and 6.40 → 0.56 ms to search. [Reverse starting order](../../../corpus/bibliography-reverse.jsonl) gave 494 → 127 and 8.06 → 0.50 ms. The comparison includes multiline packing and shortcuts. The 1,024-definition hint limit and full-document verification still apply.

## Reproduction

Run from the checkout root with dependencies and Chromium installed. In a disposable copy use the same benchmark files for both builds. Build the control using the engine and PDF sources from `7ee05ab` and the candidate using this revision. Keep each output in a separate directory. Substitute `before` for `after` in the two build commands for the control. No benchmark build is installed.

```sh
x=test-results/stalls
q=bench/competitive
taskset -c 2-5 pnpm exec vite build --config "$q/vite.config.ts" --outDir "../../$x/after"
taskset -c 2-5 pnpm exec vite build --config vite.scorro.config.ts --outDir "../$x/play-after"
PAIRS=8 taskset -c 2-5 pnpm exec node "$q/compare-readers.mjs" --paired --paper "$x/before" "$x/after" > /tmp/frames.jsonl
PAIRS=8 pnpm exec node "$q/compare-readers.mjs" --paired --paper --summary /tmp/frames.jsonl
for mode in native early-switch; do
  SCORRO_PAPER=1 SCORRO_CHAPTERS=2400 SCORRO_DISK_INPUT=1 taskset -c 2-5 pnpm exec node bench/corpus/reopen.mjs "$x/play-after" "$x/play-before" "$mode" > "/tmp/$mode.jsonl"
done
pnpm exec node "$q/results/paper-frames/summary.mjs" /tmp/native.jsonl /tmp/early-switch.jsonl
taskset -c 2-5 pnpm exec node bench/corpus/parse-paper.mjs 8 7ee05ab --case=bibliography --reverse > /tmp/bib.jsonl
pnpm exec node bench/corpus/paper-summary.mjs /tmp/bib.jsonl
```

For the smaller playground case omit the chapter and disk variables. For the diagnostic, add `--mode find-trace` to the standalone build and pass its output directory to `pnpm exec node bench/competitive/trace-find.mjs --paper`. The [paced](paced.patch), [steady](steady.patch) and [short-start](short-start.patch) patches each apply separately to the control surface. All except paced use the new multiline prose code. The short-start implementation now reuses the equivalent desktop length check. Numeric shortcuts, glyph reuse and PDF changes were added after these isolated comparisons. Use the matching PAIRS value when summarizing saved standalone samples.
