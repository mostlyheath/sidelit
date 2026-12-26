# Shared Scorro parser and document reuse

December 26, 2026. Shared Linux host, Node 26.13.0 and Chromium 159.0.8154.6. See the [performance notes](../../../../docs/performance.md#shared-scorro-parser-and-document-reuse) for interpretation.

## Synchronous parser

Run the [parser comparison](../../../scorro-sync.bench.ts) from the repository root. [Raw results](sync.jsonl) include one warmup followed by six measured permutations for each input. The reference parses and freezes the whole file as the previous public API did. Each run checks the complete Scorro model and Find output against the reference. Find searches for a single passage near the end. Walking the tree with `plainText` forces lazy inline nodes to materialize. The total covers all three operations.

The separate markdown-it clock ends after tokenization with the renderer comparison’s footnote and math plugins. Tokens are a different output from Scorro’s immutable, navigable model. The benchmark checks the target text in the tokens. It makes no assumption that they encode the same Markdown semantics.

```sh
SCORRO_CHAPTERS=1280 pnpm exec vitest run --config bench/vitest.config.ts bench/scorro-sync.bench.ts
```

## Chromium

The normal comparison uses [the same control](../desktop-type/control.patch) as the desktop typography experiment. See [the build instructions](../desktop-type/#reproduction). Both controls and the candidate start with source text. The [first six rounds](large.jsonl) and [repeat](repeat.jsonl) include all six orders of the three builds, using fresh processes for each open. The [first immediate searches](native.jsonl) and [repeat](native2.jsonl) each use two sessions per build with four opens per session. Opens in the same session are correlated. The command with `--native` exits with status 1 because the Complete DOM target remains open.

[Reusing the model](reuse.jsonl) is a separate six-pair experiment on one build. Each pair starts a fresh browser for each variant. Pre-parsing happens before the clock for the second variant. This measures what an application with an existing document can skip. It also changes the opening screen and scheduling, so the difference cannot be attributed entirely to parsing.

```sh
d=bench/competitive/results/shared-parser
pnpm exec node bench/competitive/compare-readers.mjs --reuse --summary "$d/reuse.jsonl"
pnpm exec node bench/competitive/compare-readers.mjs --large --summary "$d/large.jsonl" "$d/repeat.jsonl" --native "$d/native.jsonl" "$d/native2.jsonl"
```
