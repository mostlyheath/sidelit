# Editing tables and mapping Markdown

## What changed

The Scorro reader can stage a header and just the changed body rows for a verified table edit. It checks the complete grid, including the registered wrapper, row and column of each cell. It compares unchanged source rows at both ends of the replacement. Overlapping matches can indicate duplicate rows, so the reader rebuilds the table when row identity is ambiguous. A header or alignment change also requires a rebuild.

The narrower render applies to tables with at least four body rows whose retained cells still match the expected simple text and alignment. Rich retained rows use a full DOM comparison. A changed row receives new cell identities. The browser tests check a live selection in another row, moved and cloned cells, alignment, and the number of rows the renderer creates.

The experimental Wasm adapter uses its decoded table directly, avoiding a second TypeScript parse of the rows. The engine still verifies the header and positions before reusing DOM. The standard reader needs no Wasm module.

## Table workload

[Each page](tables.mjs) starts with a four-column, 48-row aligned table and performs 500 edits. The workload alternates a change with its inverse. It includes cell replacements, row insertion and deletion, full row replacement, strong emphasis and typing. The changed row rotates. Every edit includes an indexed search for `ab`. The harness checks hit counts, source spans, rendered text, an untouched cell selection and round trips. It yields every ten edits.

[Before](../results/table-base.jsonl) uses the engine and adapter from `3b6c190` with the new driver. [After](../results/table-final.jsonl) uses the optimized staging path. Both versions use numeric DOM attributes. Each measurement ran two pairs in opposite order within the pair sequence on Linux Chromium 159.0.8154.6. Work sums elapsed time for updates, DOM mutations and indexed search. It excludes the checks, frame waits and initial open.

| Reader | Median work before | Median work after | Edit p95 before | Edit p95 after | Edits over 16 ms before / after |
| --- | ---: | ---: | ---: | ---: | ---: |
| Standard reader | 865.7 ms | 713.3 ms | 2.7–3.5 ms | 2.5–2.6 ms | 6 / 1 |
| Rust index | 951.1 ms | 781.6 ms | 3.4–3.8 ms | 2.6–3.6 ms | 6 / 2 |

Both readers used about 18% less measured time. The standard reader was faster overall on this workload. The small sample and host variability limit the precision of comparisons.

In a separate instrumented pair, total time constructing the replacement DOM dropped from 256.3 to 40.4 ms for JS and from 252.0 to 38.1 ms for Rust. The `phases` array in the [before](../results/table-profile.jsonl) and [after](../results/table-profile-final.jsonl) records contains total staging time followed by the remaining time in the successful row patch. Layout reads, validation and applying changes still cost time. A [mixed 1,000-edit run](../results/table-manual.jsonl) also exercised the manual, anchors and native Find.

## Compatibility

The [mounted checks](../results/table-compat.jsonl) cover 13 replacements and their reversals in each Rust mode. They compare the tree, headings, source, live results and exact Markdown offsets to a fresh Scorro parse. They require the original heading and table to remain mounted. Cases include strikethrough, blockquotes with soft wraps, thematic breaks, lists, escaped punctuation, common named entities, empty cells and escaped pipes in text and inline code.

The [fixture check](../spec.mjs) uses 694 inputs from the pinned pulldown-cmark suites and strips one final newline to form a replacement region. It checks the decoded incremental tree against Scorro and the Rust visible text against that tree. The [prior session](../results/table-prior-spec.jsonl) matched 114 inputs and disagreed on 12. Its list text could join separate blocks without a newline. The [updated session](../results/table-new-spec.jsonl) matched all 153 accepted inputs and declined 541. These are coverage counts for the experimental region parser. The ordinary Scorro parser remains available for unsupported input, including task lists. The result does not establish general CommonMark or GFM conformance.

## Reproduce

Build the [session module](README.md#reproduce) first. Run from the repository root with Playwright Chromium installed.

```sh
pnpm --dir packages/engine build
pnpm exec node bench/wasm-parser/spec.mjs --session
trial=bench/wasm-parser/session/run-reader.mjs
pnpm exec node "$trial" 100 1 --compatibility --registry
pnpm exec node "$trial" 500 2 --tables=48 --index
pnpm exec node "$trial" 500 1 --tables=48 --index --profile
pnpm exec node "$trial" 1000 1 --index --candidate-registry
```

The table driver accepts two to 60 body rows. For a previous session binary, pass its Wasm file path after `--session`. Mismatched fixtures produce a nonzero exit status and list the individual case names.
