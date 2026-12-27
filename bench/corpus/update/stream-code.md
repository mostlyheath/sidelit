# Appending to fenced code

[Run the benchmark](stream-code.mjs) from the repository root with Node 26, pnpm and the controls available in Git. These timings cover the synchronous model and Find. The [Chromium tests](../../../browser/scorro-stream-code.spec.ts) separately check worker startup, inert text, selection, navigation and DOM identity.

```sh
taskset -c 7 pnpm exec node bench/corpus/update/stream-code.mjs 12 ad7c76c
taskset -c 5 pnpm exec node bench/corpus/update/stream-code.mjs 12 1d34e6e --long
```

Each run rotates the six orderings of the control, current and full parse twice after one discarded warmup. Only the incremental module varies between the two update paths. Both share the bounds fix, document representation and search. Each round starts with 48 Meridian chapters, a TypeScript fence and an active query for 東京. It appends 12 lines containing that term, checks hit counts, the exact last source offset and first block identity, then compares the final model with a complete parse. Each raw sample is a pair of update and Find times in milliseconds.

## Short samples

[Initial](stream-code.jsonl) and [second](stream-code-check.jsonl) runs at the first streaming milestone used an empty code body. The open fence at EOF took 5.54 → 0.24 and 5.48 → 0.24 ms per update. Confirmation p95 fell from 14.96 to 0.64 ms. A closed sample followed by a paragraph took 0.60 → 0.26 ms per update in confirmation.

## Crossing the structural limit

The extended trial starts with 8,100 or 24,000 UTF-16 units of code. The control can already reuse blocks on the first few updates of the smaller sample. All variants receive the same full text. In this trial only a pure append of up to 8,192 units to an existing, isolated final code block can exceed the ordinary 8,192-unit region size. The entire new fence must fit in 32,768 units and pass the simple scanner. The fallback for other large changes remains a full parse.

| Sample | Median update ms | p95 update ms | Median 12 updates including Find ms | Full rebuilds with Find ms |
| --- | ---: | ---: | ---: | ---: |
| [Crossing](long.jsonl) | 8.42 → 0.56 | 19.52 → 1.02 | 103.41 → 7.32 | 123.71 |
| [Confirmation](long-check.jsonl) | 8.22 → 0.61 | 20.72 → 2.10 | 105.32 → 9.38 | 134.82 |
| [Long](long.jsonl) | 16.91 → 1.30 | 31.97 → 2.69 | 221.43 → 16.88 | 250.37 |
| [Confirmation](long-check.jsonl) | 14.74 → 1.05 | 34.07 → 1.57 | 179.94 → 14.30 | 207.97 |

Per-update medians and nearest-rank p95 pool 144 edits per method in each run. The sequence columns use 12 independent totals. These were shared Linux runs with browser tests on other CPUs. For the two long trials the candidate module was supplied to the same Vite build from a temporary copy during testing. The checked-in command loads it directly. The 32,768-unit cap bounds rescanning and copying. Each update still reads the complete changed fence, and syntax coloring and layout may dominate a mounted reader.
