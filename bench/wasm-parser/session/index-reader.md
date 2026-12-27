# One document and a Rust search index

This follow-up to the [mounted reader trial](reader.md) tests two changes. Both are confined to the benchmark build. The installed reader and the public package still use numeric `data-block` attributes.

## Mounted reader results

The [two paired runs](../results/index-reader.jsonl) used the same 7,684-block manual and edit script as the first trial. The current reader used its standard JavaScript update path and numeric DOM attributes. The candidate used the smaller Rust index and private block registry together. Each page performed 10,000 edits and returned 508,600 matches. Every candidate edit and query used the experimental path. Each pair ran in the opposite order from the other.

Median measured work fell from 8.99 to 2.95 seconds, about **3.05× the throughput**. This measures source construction, updates with DOM changes and live search. It excludes opening the file, validation, native Find probes, frame waits and painting. The comparison includes both architectural changes. It cannot determine the contribution of Rust alone.

| Pair | Reader | Work, s | Edit p95, ms | Edit p99, ms | Worst edit, ms | Edits over 16 ms | Frame intervals over 33.5 ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | Current | 9.02 | 3.0 | 8.0 | 60.4 | 13 | 42 |
| 1 | Candidate | 2.84 | 1.8 | 3.2 | 20.1 | 2 | 5 |
| 2 | Candidate | 3.06 | 1.8 | 3.8 | 23.4 | 4 | 8 |
| 2 | Current | 8.97 | 2.8 | 8.0 | 73.2 | 10 | 29 |

The harness yields every ten edits. Frame interval p95 fell from 33.4 to 16.8 ms in both pairs. The browser timer resolves to roughly 0.1 ms, so a recorded zero means a call completed within a tick. Indexed Find p95 was 0.1 ms in all four runs.

| Edit | Current p95 range, ms | Candidate p95 range, ms |
| --- | ---: | ---: |
| Type or backspace | 1.1 | 0.3 |
| List row | 4.5–5.8 | 4.9–6.3 |
| Table row | 3.8–4.6 | 3.5–5.7 |
| Heading | 6.0–8.1 | 3.9–5.4 |
| Paste | 10.2–11.8 | 3.7–4.9 |
| Section | 10.4–11.3 | 3.8–5.1 |

Paste and section edits together accounted for 14 of 23 slow edits on the current path and two of six on the candidate. List row p95 increased in both pairs. Table results were mixed. Both row paths still perform the reader's independent structural checks to preserve live selections.

The candidate attached in 29–55 ms. It reserved **1.19 MiB** of Wasm memory, down from 7.94 MiB in the earlier full-session trial. After the final full-tree comparison and forced collection, the candidate retained 21.50–21.51 MiB of JavaScript heap versus 20.81 MiB for the current reader. Both returned to 20 DOM nodes after disposal. Wasm capacity and JavaScript heap usage are separate measurements. Neither measures total process memory.

The audit checks the full tree after each structural edit, compares source strings and search results after every change, and tests the lifetime of a retained immutable revision. It also scrolls to Station 640, inserts a section above it and checks that the same mounted heading stays within three pixels of its old position while the reading place advances two blocks. Stale matches, moved selections, invalid edits and the fallback to the standard reader have separate checks.

## Native Find

Across the two main pairs, the median of 20 browser-native searches per reader was 76.05 ms for the current reader and 71.15 ms for the candidate. The first pair favored the current reader by 2.05 ms and the second favored the candidate by 5.4 ms.

A [separate 2,000-edit run](../results/index-find.jsonl) measured the first native search while a newly inserted section was still shifting later block numbers, then again after undoing the insertion. Each search started at the top of the manual and had to return the correct source selection near the end of the document.

| Native Find median | Current | Candidate |
| --- | ---: | ---: |
| After insertion, 20 probes | 82.10 ms | 73.30 ms |
| After removal, 20 probes | 86.80 ms | 72.80 ms |
| All 40 probes | 83.00 ms | 73.30 ms |

Neither pooled comparison showed a slowdown. The extra probe run used a single page per version, with the current reader first. Page and machine variation make small differences inconclusive.

## Measuring structural edits

The [diagnostic build](profile.mjs) adds five timestamps around the block reindexing phases. It excludes edits that keep the block count unchanged. The following means cover 16 early edits per version, each with about 7,673 blocks from the edit to the end of the page. Each diagnostic run used 1,000 edits on the same generated manual in Linux Chromium 159.0.8154.6.

| Reader | Check ownership, ms | Adjust targets, ms | Splice and renumber, ms | Update heading IDs, ms |
| --- | ---: | ---: | ---: | ---: |
| [JS, numeric attributes](../results/session-profile.jsonl) | 0.33 | 0.18 | 5.67 | 0.20 |
| [Full Rust session, numeric attributes](../results/session-profile.jsonl) | 0.41 | 0.13 | 5.39 | 0.16 |
| [JS, registry](../results/session-registry.jsonl) | 0.23 | 0.16 | 0.18 | 0.15 |
| [Full Rust session, registry](../results/session-registry.jsonl) | 0.22 | 0.13 | 0.16 | 0.16 |

The reader already keeps a private record of each mounted block, its owner and its current number. The [registry experiment](registry.mjs) reads positions from that record during scroll tracking and background layout. It still checks ownership and renumbers entries in memory. Complete blocks carry a constant `data-scorro-block` marker so moving a suffix leaves its DOM attributes alone. Provisional blocks retain their original numeric attribute.

The benefit is available to either parser. An application querying numeric `data-block` selectors would have to change how it locates blocks. Any release of this behavior should preserve the existing default and give embedders an explicit choice. In the trial each page runs one configuration for its entire lifetime.

## Reusing the reader's tree

The first Rust session parsed the entire source again after the reader opened and reserved 7.94 MiB of Wasm linear memory. The [smaller index](../../../packages/engine/wasm/src/session/index.rs) starts with the initial matches from Scorro, the block count and one printable ASCII query. It retains the revision and sorted triples of block number, visible start and visible end. The reader owns the source, tree, heading metadata and Markdown source mapping.

For each change the [adapter](adapter.mjs) locates a bounded region using the reader's immutable block offsets. It reuses the previous region during repeated typing. It sends the updated region of at most 8,192 UTF-16 units to Rust as UTF-8. Rust parses the replacement, rescans its visible text, removes obsolete matches and shifts later hit positions when the block count changes. The reader takes the packed replacement tree synchronously before the next Wasm call. Rust releases the temporary fragment. This trades slightly more input per edit for avoiding a second full document and parse at startup.

A stale revision, invalid coordinates or a hit count above 1,000 cannot partially replace the Rust index. Unsupported replacements retire the index. The standard reader handles that edit and the next edit can seed a fresh index from the published document. The adapter accepts Rust hits only for the exact model committed to the page. This integration accelerates the fixed query `ab`. Other searches use the standard reader. See the [compatibility checks](README.md#reader-compatibility) for the tested Markdown inputs.

## Reproduce

Build with the [session feature](README.md#reproduce). Run the following serially from the repository root. Each pair uses fresh reader pages and the timing runs reverse their order in round two.

```sh
trial=bench/wasm-parser/session
out=test-results/scorro-session
pnpm exec node "$trial/run-reader.mjs" 1000 1 --profile > "$out/profile.jsonl"
pnpm exec node "$trial/run-reader.mjs" 1000 1 --profile --registry > "$out/registry.jsonl"
pnpm exec node "$trial/reader-summary.mjs" "$out/profile.jsonl" "$out/registry.jsonl"
pnpm exec node "$trial/run-reader.mjs" 100 1 --index --candidate-registry --audit --rust-first > "$out/index-audit.jsonl"
pnpm exec node "$trial/run-reader.mjs" 10000 2 --index --candidate-registry > "$out/index-reader.jsonl"
pnpm exec node "$trial/reader-summary.mjs" "$out/index-reader.jsonl"
pnpm exec node "$trial/run-reader.mjs" 2000 1 --index --candidate-registry --shift-find > "$out/index-find.jsonl"
pnpm exec node "$trial/reader-summary.mjs" "$out/index-find.jsonl"
```

Use `--registry` for both pages or `--candidate-registry` for only the Rust page. Use `--index` alone to retain the numeric DOM attributes with the smaller Rust index. The profile, audit and extra native search probes affect the timings and are excluded from the main performance comparison.
