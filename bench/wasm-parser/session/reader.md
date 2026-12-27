# Rust patches in the mounted Scorro reader

The [model experiment](README.md) measures a mutable document and one active search. This follow-up keeps the actual Scorro reader, immutable JavaScript revisions, DOM, outline, anchors and native selection handling. Only the disposable benchmark build connects a Rust session.

For the subsequent experiments with lower memory use and fewer DOM changes, see [One document and a Rust search index](index-reader.md).

## Results

In [two paired runs](../results/session-reader.jsonl) on Linux Chromium 159.0.8154.6, the hybrid reader used **55% less measured time** for 10,000 edits and live searches. The median total went from 9.12 s to 4.11 s. Both runs returned 508,600 hits per reader. All 20,000 candidate edits and queries used the Rust session.

The pairs ran in opposite order. Times below are milliseconds. Search p95 was 0.1 ms in all four runs, about one browser timer tick.

| Pair | Reader | Work | Edit p50 | Edit p95 | Edit p99 | Worst edit | Edits over 16 ms | Native Find median |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | Current | 9,168.5 | 0.4 | 2.9 | 8.3 | 76.8 | 17 | 80.80 |
| 1 | Rust session | 4,501.1 | 0.1 | 2.1 | 7.2 | 19.9 | 10 | 82.85 |
| 2 | Rust session | 3,723.4 | 0.1 | 1.8 | 5.7 | 19.8 | 4 | 65.10 |
| 2 | Current | 9,073.6 | 0.5 | 2.8 | 7.9 | 71.4 | 13 | 73.00 |

Across 2,000 frame intervals per reader, 72 exceeded 33.5 ms on the current path and 35 on the hybrid path. Native Find took 76.55 ms and 74.00 ms respectively at the pooled median of 20 searches per reader. One pair favored each version. This sample cannot rule out a small regression.

| Edit | Current p95 across the two runs, ms | Rust session p95, ms | Rust session edits over 16 ms |
| --- | ---: | ---: | ---: |
| Type | 1.1–1.3 | 0.4 | 1 |
| Backspace | 1.1–1.2 | 0.4 | 1 |
| List row | 3.7–5.2 | 3.4–6.0 | 1 |
| Table row | 3.6–5.0 | 2.8–5.0 | 1 |
| Heading | 7.6–8.6 | 3.4–5.2 | 0 |
| Paste | 10.5–10.7 | 9.6–11.2 | 7 |
| Section | 8.8–10.0 | 7.8–9.6 | 3 |

Typing and backspace improved consistently. List and table performance was mixed. Paste and section changes accounted for 10 of 14 slow hybrid edits. Both can renumber thousands of later DOM blocks. Measure that work separately before changing how the reader identifies blocks.

**Cost of the second model.** Attaching Rust took 67–84 ms after opening. Both readers retained about 20.8 MiB of JS heap after the final full-tree check and forced collection. The candidate also reserved 7.94 MiB of Wasm linear memory. Neither measure includes all browser memory. All four runs returned to 20 DOM nodes after disposal. A production design should avoid parsing and storing the full document twice.

## How the trial works

The [driver](run-reader.mjs) uses a Vite plugin to redirect two imports inside `reader.ts` to the [trial adapter](adapter.mjs). Both versions use the same build. The control takes the standard code paths. The candidate opens the same complete document and attaches an additional Wasm session. The measured attachment includes fetching the module, instantiating it, parsing the manual again and indexing the initial query.

1. The harness supplies the same [UTF-16 edit ranges](changes.mjs) to both versions. The control splices the source string and calls `reader.update`.
2. The candidate sends just the revision, range and inserted text to Rust. Rust returns the block index, number of removed blocks, source boundaries, line displacement and the replacement tree. Its node offsets are relative to the changed region. The bridge copies the region from Wasm memory and reuses the unchanged prefix and suffix of the input string during typing bursts.
3. The reader publishes a new immutable document. A single plain text change uses the existing text-node update. Structural changes go through Scorro’s fragment, outline and page patching machinery. List and table rows still need independent verification before any mounted row is reused.
4. The live literal query `ab` reads matches from Rust for the attached revision only. Other queries, explicit limits and unsupported results use Scorro’s search. When Rust declines an edit, the adapter retires the session and applies that edit and subsequent ones through the standard reader.

This tests the combined effect of the edit API, string reuse, Rust parsing and indexing. It does not isolate the effect of the language. The candidate is limited to the generated manual and the model experiment’s supported syntax. Arbitrary files, concurrent requests, canceled loads and module startup failures need additional coverage before a production integration.

## Measurement and checks

The [page](reader.mjs) uses the same 7,684-block manual and edit script as the [sustained reader benchmark](../../../docs/scorro-corpus.md#sustained-editing). Nine out of ten changes are typing or backspace. Every tenth edit yields to an animation frame. Work time sums source construction, the reader update including DOM mutations, and a reader search. It excludes validation, waiting for animation frames and native Find. Frame intervals include validation and browser scheduling. They measure the ten-edit bursts, not individual input-to-paint latency.

Every edit checks identity and hit count. The two runs in each pair compare checksums of block and visible offsets per thousand edits. Every hundred edits the harness checks match source ranges and resolves a saved anchor near the end of the manual. Every thousand edits it invokes Chromium’s `window.find`, checks the selected source range and revision, and compares the entire document text, headings and tree to an independent edit replay and fresh parse. It also rechecks an old snapshot and rejects its match on the live page. Reopening the page, launching another worker or silently routing the active search to JavaScript fails the candidate run.

The separate audit compares every candidate search to Scorro, checks the Rust and JavaScript sources on every edit and runs a full parse after each structural change in the first cycle. A small pane exercises selections across emoji and table row edits, stale and invalid edits, and a rejected Markdown edit followed by another edit and search. The control and candidate both release the reader and check heap and DOM retention after disposal.

## Reproduce

Build the session Wasm module using the [model instructions](README.md#reproduce). From the repository root run these commands serially with Playwright Chromium installed.

```sh
trial=bench/wasm-parser/session
out=test-results/scorro-session
pnpm exec node "$trial/run-reader.mjs" 100 1 --guards
pnpm exec node "$trial/run-reader.mjs" 100 1 --audit > "$out/audit.jsonl"
pnpm exec node "$trial/run-reader.mjs" 10000 1 > "$out/first.jsonl"
pnpm exec node "$trial/run-reader.mjs" 10000 1 --rust-first > "$out/reverse.jsonl"
pnpm exec node "$trial/reader-summary.mjs" "$out/first.jsonl" "$out/reverse.jsonl"
```

The arguments specify edits and paired rounds. A single process with multiple rounds alternates order. Use `--guards` for only the short pane checks. The summary defaults to the checked-in results.
