# Find across short and long paragraphs

The baseline is `91ddb40` and the updated engine is `3bc2350`. All runs used the same shared eight-CPU EPYC-Milan Linux host, Chromium 159.0.8154.6, Node 26.13.0 and pnpm 10.33.2. See [performance notes](../../../../docs/performance.md#native-find-and-paragraph-length) for interpretation.

## Reproduction

Build `91ddb40` with `pnpm scorro:build` and save its `dist-playground` as `/tmp/hunt-base`. Run these commands serially from the revised checkout with the same dependencies. Leave `SCORRO_LONG_PARAGRAPHS` unset except where shown. The [renderer comparison](../../README.md) always uses the original three reports. Both production comparisons verify the visible result after centering and two animation frames. Playground sessions include a file open and the full reader. The renderer harness starts with the input string and scrolls before Find.

```sh
pnpm scorro:build
SCORRO_PROFILE_READS=1 pnpm exec node bench/corpus/find-profile.mjs /tmp/hunt-base 6
SCORRO_PROFILE_READS=1 pnpm exec node bench/corpus/find-profile.mjs dist-playground 6
READER_PAIR=1 pnpm bench:readers
pnpm exec node bench/competitive/summary.mjs --pair test-results/reader-comparison
SCORRO_STRESS=1 pnpm bench:scorro:reader
pnpm bench:scorro:corpus
pnpm bench:scorro:reopen
pnpm exec node bench/corpus/compare-blocks.mjs /tmp/hunt-base dist-playground
pnpm exec node bench/corpus/reopen.mjs dist-playground /tmp/hunt-base
for run in 2 3; do
  pnpm exec node bench/corpus/reopen.mjs dist-playground /tmp/hunt-base native
done
pnpm exec node bench/corpus/lifetime.mjs /tmp/hunt-lifetime build
SCORRO_CHECK_HEAP=1 pnpm exec node bench/corpus/lifetime.mjs /tmp/hunt-lifetime 200 > /tmp/switches.jsonl
pnpm exec node bench/corpus/lifetime-summary.mjs /tmp/switches.jsonl
```

The [first lifetime run](trials/lifetime.jsonl) overlapped the end of the host unit tests. The [repeat](lifetime.jsonl) ran alone. The host tests were also finishing during the boundary diagnostic, which we use only to verify search behavior. The competitive renderer, stress, corpus, traces and paired sessions were run serially with no other test suites running.

Save the first renderer `pair.json` separately before repeating the renderer comparison and summary. Combine the native rows of [the paired run](paired.jsonl) with the two additional native runs to get 24 immediate searches per build. The separate [single-build run](reopen.jsonl) is excluded. Each session’s memory peak is counted once, after all four searches. The benchmark requests collection only for the final teardown check. The trace harness wraps the rendered-text getter when the coverage flag is enabled and records references in a weak set. It does not retain returned text.

The [paragraph control](../../../corpus/find-report.mjs) joins the six observation paragraphs in each section with one space. It retains their words, marks, links and the original search target. The two revisions still alternate in each four-open process. Each invocation of the paired native workload runs in both build orders. The first paired run and both long traces used the same input transform before the scripts added the `longParagraphs` output field.

```sh
for build in /tmp/hunt-base dist-playground; do
  SCORRO_LONG_PARAGRAPHS=1 SCORRO_PROFILE_READS=1 pnpm exec node bench/corpus/find-profile.mjs "$build" 4
done
for run in 1 2 3; do
  SCORRO_LONG_PARAGRAPHS=1 pnpm exec node bench/corpus/reopen.mjs dist-playground /tmp/hunt-base native
done
SCORRO_LONG_PARAGRAPHS=1 pnpm exec node bench/corpus/compare-blocks.mjs /tmp/hunt-base dist-playground
```

## Exploratory controls

```sh
pnpm exec node bench/corpus/find-structure.mjs /tmp/hunt-base stock,short,tiny,joined,unmarked,real,all,stock 7
pnpm exec node bench/corpus/find-structure.mjs /tmp/hunt-base stock,pre,isolation,stock,pre,stock 8
pnpm exec node bench/corpus/find-structure.mjs /tmp/hunt-base stock,spacing,all,stock 4
```

These diagnostics replace the article contents with a fresh copy for each variant and read rendered text before timing repeated searches. Some variants intentionally destroy content, semantics or typography. The scale and styles trials predate the boundary check. The check searches across the first adjacent pair of paragraphs with no separator, one or two spaces and one or two newlines. A positive result for the inline layout is a false match.

- `short` and `tiny` truncate text nodes over 40 UTF-16 units to 20 and one respectively. `joined` replaces every five adjacent blocks in each group with plain text in one paragraph. `unmarked` removes paragraph markup while preserving the text.
- `real` uses inline paragraphs with two real line feeds. `all` also puts headings inline and uses generated line breaks. `pre` changes whitespace handling. `isolation` adds layout containment to individual paragraphs.
- `spacing` approximates a discarded production experiment with explicit paragraph roles and an empty pseudo-element shifted down by the paragraph gap. The production experiment inserted the separators as the paragraphs mounted, only in eligible desktop groups. The [inline sample](trials/inline.jsonl) used this shift. The [earlier sample](trials/inline-top.jsonl) and [traces](trials/inline-top-trace.jsonl) instead used a top-aligned pseudo-element with a line height of the normal leading plus the gap. The original builds of these rejected variants are not retained.
