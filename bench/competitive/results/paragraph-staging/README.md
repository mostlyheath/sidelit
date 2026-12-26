# Preparing paragraphs during parsing

These trials on Linux Chromium 159 start with Markdown. The 1,280-chapter report uses Scorro’s JavaScript worker. The Rust trial skips this prose workload. Each experiment uses the stock engine at `28140be` for its own control. Host load varied between runs. Compare builds within a row.

## Approach

The reader can prepare a detached paragraph from the worker’s compact prose representation before the parser finishes checking definitions. The final renderer must verify the link target, install the original click handlers and register the paragraph against the committed document. Unverified text must stay out of the page, selection and search. The preview, browser typography, native Find and measurement boundaries stay unchanged.

- [Immediate preparation](immediate.patch) constructs detached paragraphs while receiving blocks. Work on each batch delays the message that lets the parser resume. The trial beat stock Scorro on Complete DOM in only one of six [rounds](large.jsonl). [Immediate Find](native.jsonl) slowed by 18.5 ms.
- [Preparation after resuming](overlap.patch) lets the worker continue first. The reader spends up to three milliseconds per burst, checking the deadline every sixteen blocks. It skips paragraphs longer than 8,192 UTF-16 units or with over four marks. [Run one](post-large.jsonl) and [run two](post-large-2.jsonl) gave nine wins over Scorro and three over markdown-it in twelve rounds. Post-scroll Find lost eight of twelve pairs. [Immediate search one](post-native.jsonl) overlapped other test work near the end. On the [isolated repeat](post-native-2.jsonl) both builds took 149.5 ms. [Geometry](blocks.jsonl) matched markup and line breaks on all 17,016 blocks. The largest vertical line difference was 0.375 CSS pixels.
- [Indexed preparation](compact.patch) stores one record per eligible block in a sparse array, releases it when used and checks the exact paragraph identity against the committed tree. It skips multiple references before allocating DOM nodes.

## Results

Medians are milliseconds. Complete DOM and post-scroll Find are from the [three-renderer comparison](../../README.md#reproduce). Immediate Find uses the same synthetic text in the playground, with eight searches per build per run. Each fresh Chromium process uses the same viewport, inputs and coverage checks.

| Trial | Rounds | Stock DOM | markdown-it DOM | Trial DOM | Post-scroll Find stock / trial | Immediate Find stock / trial |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Immediate | 6 | 1,255.4 | 1,294.9 | 1,356.3 | 158.3 / 158.4 | 170 / 188.5 |
| After resume | 12 | 1,445.4 | 1,237.8 | 1,257.2 | 164.8 / 166.5 | 172.5 / 163.5 |
| Indexed | 12 | 1,365.0 | 1,226.3 | 1,347.6 | 166.6 / 150.0 | 156 / 155 |

Keep all three variants out of the engine. The version that resumed the worker first reduced the median opening time by 188.2 ms against its control, yet trailed markdown-it by 19.4 ms and cost 1.7 ms in post-scroll Find. Indexed preparation won only six out of twelve Complete DOM pairs against stock Scorro in [run one](compact-large-1.jsonl) and [run two](compact-large-2.jsonl). Post-scroll Find improved, but the pooled median hides a small immediate Find regression in both [run one](compact-native-1.jsonl) (161 to 165.5 ms) and [run two](compact-native-2.jsonl) (150.5 to 154 ms). Differences at this scale on a shared host can be noise.

## Where opening time goes

[Separate traces](overlap-trace.jsonl) show the main thread and parser worker handling messages concurrently for 54.2 ms during the 1,280-chapter open with preparation after resume. The first authoritative append landed 186.5 ms into the trace. The next 1,346.2 ms included 779.4 ms of layout, with 415.9 ms in text shaping. After the last append another 31 ms elapsed before Complete DOM. In the [stock trace](control-trace.jsonl), message handlers overlapped for 28.9 ms, the first authoritative append took 180 ms and the drawing phase included 712.8 ms of layout. More concurrent work did not guarantee an earlier first append. Trace clocks include instrumentation and other host activity. They should stay separate from the comparison above.

## Reproduction

Build the control with the stock engine, using the benchmark sources in this checkout. In a disposable copy apply one patch at a time from this directory. Keep the output directories outside the tracked sources. The example runs the version that starts after resuming the worker.

```sh
d=test-results/staging
mkdir -p "$d"
buildReaders() {
  pnpm exec vite build --config bench/competitive/vite.config.ts --outDir "../../$d/$1" --emptyOutDir
  pnpm exec vite build --config vite.scorro.config.ts --outDir "../$d/$1-pg" --emptyOutDir
}
buildReaders control
git apply bench/competitive/results/paragraph-staging/overlap.patch
buildReaders trial
for n in 1 2
do
  pnpm exec node bench/competitive/compare-readers.mjs --large "$d/control" "$d/trial" > "$d/large-$n.jsonl"
  pnpm exec node bench/corpus/reopen.mjs "$d/trial-pg" "$d/control-pg" native > "$d/native-$n.jsonl"
done
pnpm exec node bench/corpus/compare-blocks.mjs "$d/control-pg" "$d/trial-pg"
pnpm exec node bench/competitive/compare-readers.mjs --large --summary "$d/large-1.jsonl" "$d/large-2.jsonl" --native "$d/native-1.jsonl" "$d/native-2.jsonl"
```

The summary exits with status 1 if any target misses. Run [tracing](../../README.md#tracing-native-find) separately from timing. Applying either of the versions that resume the worker first also adds `tests/scorro-staging.test.ts`.
