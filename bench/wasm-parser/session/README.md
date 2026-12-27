# Persistent document trial

Can Scorro keep the document and live search results in Rust between edits, without rebuilding a JavaScript tree on every keystroke? This benchmark uses the optional `session` feature of the [Wasm parser crate](../../../packages/engine/wasm/Cargo.toml). It changes no public API. The standalone page runs in headless Chromium on Linux.

## Reader compatibility

Run `pnpm test:scorro:compat` from the repository root with the workspace dependencies, Playwright Chromium and the Rust `wasm32-unknown-unknown` target installed. It builds the engine and the session module, checks the parser and exercises real reader updates in Chromium.

The [mounted results](../results/reader-conformance.jsonl) cover 694 inputs from the pinned pulldown-cmark 0.13.0 test suites. Each input replaces a paragraph, both as a complete file and between unchanged blocks. The test preserves final newlines, reverses the edit and checks both revisions against a fresh Scorro parse. It verifies the source, tree including positions, headings, mounted block count, three searches, source ranges and rejection of stale navigation.

| Reader | Whole file | Between blocks |
| --- | ---: | ---: |
| Standard reader | 694/694 | 694/694 |
| Rust session with fallback | 694/694 | 694/694 |
| Rust index with fallback | 694/694 | 694/694 |

The oracle is Scorro's existing Markdown behavior. These results measure parity with that behavior. They do not establish compliance with every CommonMark or GFM rule. The Rust module and adapter remain exclusive to this trial.

The [isolated comparison](../results/reader-spec.jsonl) accepted **643 of 694** inputs directly through the Rust session and JavaScript decoder, retaining all 483 previous matches. It also accepted 59,129 of 92,128 generated inputs without a mismatch. Additions include formatted image alternatives, adjacent definitions, Unicode labels, character references, escaped destinations, optional outer table pipes and uneven rows.

The mounted reader applies stricter checks. For example, a local edit cannot safely change a definition used by a distant link. Out of 694 forward replacements between blocks, the index variant published 484 Rust patches. The standard reader handled the other 210. On undo, the index published 573 patches because it can restart from a verified reader revision after a fallback. The full session stays in JavaScript after a decline. See the [adapter](adapter.mjs) and [mounted checks](reader.mjs).

### Performance after the compatibility changes

Each comparison alternates the run order for four pairs of 1,000 edits. The reader searches for `ab` after every edit. Native Chromium Find runs once at the end of each sequence. The edit metric below is the median of four per-run p99 values. Four native probes per build can expose a possible regression but are too few to certify the native Find budget.

With the [experimental block registry](../results/reader-manual.jsonl), the standard reader and index variant measured 8.25 ms and 3.70 ms for edits. Native Find medians were 68.40 ms and 78.75 ms respectively. This exceeded the 10% budget in this sample. Both builds returned 5,860 cumulative matches per run and indexed Find p99 stayed at 0.1 ms.

With [standard DOM attributes on both sides](../results/reader-same-dom.jsonl), median edit p99 was 8.0 ms for the standard reader and 6.4 ms for the index variant. Median cumulative update and search time fell from 901.6 ms to 379.9 ms. Indexed Find p99 remained 0.1 ms. Native Find medians were 66.15 ms and 67.45 ms, a difference of about 2%. Keep the standard attributes for further integration testing.

To reproduce the comparison, build the engine and session module first with `pnpm test:scorro:compat`, then run these commands serially.

```sh
pnpm exec node bench/wasm-parser/session/run-reader.mjs 1000 4 --index --candidate-registry
pnpm exec node bench/wasm-parser/session/run-reader.mjs 1000 4 --index
```

## What the four versions do

| Model | Input for one edit | State kept between edits |
| --- | --- | --- |
| `current` | Construct the next full string in JavaScript | Scorro’s regular immutable document with `updateDocument`, `findMatches` and `sourceRanges` |
| `ranged` | UTF-16 start, end and inserted text | A mutable JavaScript array of blocks parsed with Scorro, block starts and matching ranges |
| `wasmEdit` | Revision, UTF-16 start, end and UTF-8 insertion | Rust source buffer, block trees with local offsets, visible text, source maps, block starts and matching ranges |
| `wasmSnapshot` | Construct, encode and send the next full string | The same Rust state, with the changed range inferred from the common prefix and suffix |

The [Rust session](../../../packages/engine/wasm/src/session.rs) validates a replacement before changing state. It reparses the affected blocks, updates subsequent starts and reuses matches from unaffected blocks. Source positions inside a block stay local until results are requested. All four models return a fresh packed array of five integers per hit, including block number, visible start and end, and absolute source start and end. The Wasm paths copy those results into JavaScript. The JavaScript range model also reparses only the changed region and keeps the latest revision. It stores source strings per block, while Rust splices a contiguous UTF-16 buffer. Both still update later block offsets in linear time.

This comparison tests a narrow contract. The production API supports retaining earlier documents, arbitrary Markdown and queries, an outline, anchors and other document metadata. The two range models can skip work needed by that API. Their timings cannot isolate the effect of the implementation language.

## Workload and checks

The [shared edit script](../../corpus/update/edits.mjs) starts with 7,684 blocks and 287,849 UTF-16 units in a 1,280-station technical manual. Each cycle types 46 characters, removes 44, then makes and reverses changes to a list, table, heading, paragraph and section. The edit site rotates through the beginning, middle and end. A live literal search for `ab` gains one lasting hit per cycle. The driver derives replacements before starting the page, as an editor with transaction ranges could do.

The [browser harness](trial.mjs) compares every hit and source span against the current engine after each edit in a separate correctness pass. It checks the whole source, block count, top-level kinds, boundaries and visible text at open, after the first edit, after each structural edit in the first cycle, every thousand edits and at the end. Each timed run also checks the total hit count and a checksum of the returned records. There is no rendering, worker, painting or browser-native Find in this test. For those reader results see [sustained editing](../../../docs/scorro-corpus.md#sustained-editing).

## Results

On this workload, keeping state in Rust and sending edit ranges delivered **23× the throughput of the regular API** and **6.1× the throughput of the JavaScript range model**. The JavaScript range model alone improved throughput 3.8× over the regular API. Sending the entire source to the same Rust session on every edit took about three times as long as the regular API.

[Four rounds in Chromium 159.0.8154.6](../results/session.jsonl) each ran all four versions on fresh pages with rotating order. Each version returned 508,600 hits per 10,000 edits. Open includes Wasm fetch and instantiation when applicable, plus the initial parse and search. Loop time includes the result checksum. Per-edit percentiles cover the update and copying out all matches and source spans. Values are medians across rounds except for the worst edit and count over 16 ms, which cover all 40,000 edits per version.

| Model | Open ms | Loop ms | Mean µs/edit | p95 ms | p99 ms | Worst ms | Over 16 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `current` | 834.1 | 6,971.6 | 697.2 | 1.15 | 4.10 | 68.2 | 163 |
| `ranged` | 836.1 | 1,832.7 | 183.3 | 0.40 | 1.15 | 17.0 | 2 |
| `wasmEdit` | 127.4 | 302.6 | 30.3 | 0.10 | 0.20 | 7.5 | 0 |
| `wasmSnapshot` | 118.0 | 21,118.5 | 2,111.9 | 2.90 | 3.80 | 21.9 | 7 |

The page timer resolves to about 0.1 ms. The mean uses elapsed loop time divided by edit count. Individual short edits often register as zero. An [earlier run](../results/session-pilot.jsonl) before the guards for unrepresentable results recorded one 23.4 ms Rust range edit. These measurements do not establish a frame guarantee.

| Model | Retained JS heap above empty page, MiB | Wasm linear memory capacity, MiB |
| --- | ---: | ---: |
| `current` | 10.35 | 0 |
| `ranged` | 10.24 | 0 |
| `wasmEdit` | 0.45 | 7.94 |
| `wasmSnapshot` | 1.00 | 9.63 |

Heap measurements use the median change in Chromium’s `Runtime.getHeapUsage().usedSize` after a forced collection with the session and edit script still live. Wasm capacity includes allocator space and unused pages. Neither figure measures total process memory.

## Garbage collection

In [two diagnostic runs](../results/session-gc.jsonl) of 2,000 edits each, 13 of the 14 regular Scorro edits longer than 16 ms overlapped a main-thread V8 garbage collection. The longest collection lasted 51.5 ms. The Rust range version still had three minor collections in the JavaScript host. Its source and block data live in Wasm memory, but the host creates views, passes strings and copies results.

| Model | Minor collections | Major collections | Total recorded GC ms | Edits over 16 ms | Of those, overlapping GC |
| --- | ---: | ---: | ---: | ---: | ---: |
| `current` | 79 | 13 | 684.8 | 14 | 13 |
| `ranged` | 164 | 0 | 224.6 | 2 | 1 |
| `wasmEdit` | 3 | 0 | 13.2 | 0 | 0 |
| `wasmSnapshot` | 146 | 2 | 249.9 | 3 | 3 |

The driver sums complete `MinorGC` and `MajorGC` events on the marked page thread during the loop. It excludes the forced collections used for heap measurement. The marks and per-edit timestamps have limited precision. Overlap indicates a possible contributor to a spike. It cannot establish how much of an edit was spent collecting garbage. Tracing changes timing, so these runs are separate from the throughput measurements.

## Limits and reader integration

This is an isolated experiment for the generated manual. It assumes blank-line separators, simple inline syntax and a single active printable ASCII query. The result format supports up to 1,000 contiguous matches. The Rust version declines stale edits, unsupported hit shapes and regions over 8,192 UTF-16 units or 16 blocks. Its parser and local boundary checks do not cover general Markdown. Unsupported edits fail the benchmark. There is no recovery path for real documents here.

The [mounted reader trial](reader.md) delivers changed blocks to the existing reader. It checks source offsets, retained revisions, outline and anchor behavior, then measures frame intervals, native Find and memory with the DOM mounted. It also exercises a handoff to the normal reader after a declined edit. This prototype still keeps both document models.

The [single-document follow-up](index-reader.md) keeps just the active search index in Rust between edits and tests the cost of renumbering mounted blocks.

The [table editing and compatibility trial](tables.md) measures changing individual cells and rows, checks the lifetime of selections and compares the session parser with Scorro on pinned Markdown fixtures.

## Task lists, links and emphasis

The [expanded check](../results/links-spec.jsonl) matched **274 of 694** isolated inputs, including all [153 previously accepted](../results/table-new-spec.jsonl). Rust declined the remaining 420 inputs or the decoder could not recover exact values. The check compares the entire tree with Scorro, including UTF-16 positions, visible block text and the index's hits for `a`. It removes one trailing newline to simulate a replacement. These counts describe the experimental session's coverage on this sample. The public package still uses JavaScript.

The session now recognizes nested and loose tasks, underlined headings, titled links, angle-bracket autolinks and more literal emphasis markers. It can read full, collapsed and shortcut references when their single-line definitions are in the same input. Definitions contribute no searchable text. Editing a definition or an unresolved label hands control back to Scorro so links in untouched blocks can change. Ambiguous delimiter runs, unsupported label syntax and unsafe source boundaries also trigger fallback.

The [comparison script](../spec.mjs) separately generates 53,988 combinations of delimiters, task prefixes, titles, destinations and reference labels, including a seeded run of punctuation inside words. All 25,920 accepted cases matched. The [mounted browser checks](../results/links-compat.jsonl) require 21 replacements and their reversals in each Rust mode to preserve the surrounding DOM. They also check task selections, table link navigation and separate handoffs after definition changes.

In a [1,000-edit Chromium check](../results/links-manual.jsonl) the Rust index handled every patch and search. Both readers returned 5,860 cumulative hits and matched checksums. Search p99 was 0.1 ms in each. Two Rust-assisted edits exceeded 16 ms, with a maximum of 25.2 ms. The standard reader's maximum was 11 ms. This single pair also varies DOM bookkeeping and cannot establish a speedup or a latency bound.

After building the session module below, run these checks from the repository root.

```sh
pnpm --dir packages/engine build
pnpm exec node bench/wasm-parser/spec.mjs --session --generated
pnpm exec node bench/wasm-parser/session/run-reader.mjs 100 1 --compatibility --guards --index --registry
pnpm exec node bench/wasm-parser/session/run-reader.mjs 1000 1 --index --candidate-registry
```

## Code, whitespace and nested blocks

The [session results](../results/code-spec.jsonl) include **416 exact matches out of 694** pinned fixtures. These preserve all 274 matches from the preceding run and add 142. The other 278 inputs still require fallback. Each accepted input must match the JavaScript tree, the full Rust session's top-level boundaries and visible text, and the index's search hits. These are sample counts for isolated regions. They do not measure the share of edits that will work in a particular application.

Rust stores the actual whitespace before each block and uses the parser's literal spans for fenced and indented code. This keeps quote markers, container indentation and fence metadata out of visible text while preserving whitespace that belongs to the code. CRLF inputs use a temporary LF parse with offsets translated back to the original UTF-16 source. The decoder reconstructs language and metadata only when it can recover their values directly.

The generated structure suite combines LF and CRLF with nine container layouts, hard breaks, tabs, blank lines, fence lengths and indentation. Of 17,334 generated inputs, 12,274 matched exactly and 5,060 were declined. The earlier generated suite now matches 26,943 of 53,988. Neither suite found a mismatch among accepted inputs.

The [mounted checks](../results/code-compat.jsonl) cover 35 edits and their reversals in each Rust mode. Separate cases require a handoff when a fence is incomplete or when indented code could merge with a list or another code block. The ordinary reader also handles uncertain transitions between nested containers, unsupported tab expansion and standalone carriage returns.

In [one mixed 1,000-edit run](../results/code-manual.jsonl), the index handled every patch and search. Both paths returned 5,860 cumulative hits, with search p99 at 0.1 ms. Native Find took 87.4 ms for the standard reader and 89.9 ms for the index variant. One probe per path cannot establish a trend. The run uses the same commands as the preceding comparison.

## Inline code and highlighting

The [session comparison](../results/syntax-spec.jsonl) retained all 416 previous matches and added 14 for **430 of 694** pinned inputs. The remaining 264 require fallback. The session verifies the parser's normalized code against the source before retaining literal backticks, padding boundaries and physical line endings. The generated code span suite accepted 1,006 of 1,440 inputs with no mismatches. Both Rust modes passed [38 mounted edits and reversals](../results/syntax-compat.jsonl).

Highlighting runs in the reader independently of the parser. In [one mixed run](../results/syntax-manual.jsonl) with highlighting enabled, both readers reported 5,860 cumulative hits and a search p99 of 0.1 ms. The Rust index handled all 1,000 patches and searches, with edit p99 of 2.4 ms and a maximum of 5.7 ms. The single native Find probes took 63.6 ms for the standard reader and 68.8 ms for the index variant. This run also varies DOM bookkeeping and does not isolate the cost of highlighting.

## Literal HTML

The [session comparison](../results/html-spec.jsonl) matched **483 of 694** pinned inputs, preserving all 430 earlier matches and adding 53. The other 211 inputs need fallback. A separate generated suite combined tags, comments, raw text and declarations with surrounding Markdown and LF or CRLF. Of 5,040 cases, 3,795 matched and 1,245 were declined. No accepted case differed from the JavaScript tree, visible text or search results.

HTML stays searchable literal text. Raw text and comments can cross blank lines, so edits require a terminator within the region. The trial declines uncertain boundaries, including a mixed-case closing tag when the parser continues past it and a standalone inline tag on a lazy list or quote continuation. The [mounted checks](../results/html-compat.jsonl) cover 43 edits and their reversals per Rust mode. The checks also verify that a script and an image remain text and that open comments and raw text trigger fallback.

In [one 1,000-edit run](../results/html-manual.jsonl), both paths returned 5,860 cumulative hits with search p99 at 0.1 ms. The index variant handled every patch and query. Its edit p99 was 3.8 ms and its maximum was 10.1 ms. The standard reader measured 7.8 ms and 37.2 ms respectively. The variant also changes DOM bookkeeping. This comparison cannot attribute the difference to Rust alone.

## Reproduce

Run serially from the repository root with the workspace dependencies, Playwright Chromium and the `wasm32-unknown-unknown` Rust target installed.

```sh
crate=packages/engine/wasm/Cargo.toml
trial=bench/wasm-parser/session
out=test-results/scorro-session
cargo fmt --manifest-path "$crate" --check
cargo test --locked --manifest-path "$crate" --features session
cargo clippy --locked --manifest-path "$crate" --features session --all-targets -- -D warnings
cargo build --locked --manifest-path "$crate" --features session --release \
  --target wasm32-unknown-unknown --target-dir "$out/cargo"
pnpm exec node "$trial/run.mjs" 10000 4 > "$out/session.jsonl"
pnpm exec node "$trial/summary.mjs" "$out/session.jsonl"
pnpm exec node "$trial/run.mjs" 2000 2 --trace > "$out/session-gc.jsonl"
pnpm exec node "$trial/summary.mjs" "$out/session-gc.jsonl"
```

The first argument is the edit count in multiples of 100, up to 10,000. The second is the number of rounds. Use zero rounds to run only the correctness pass. The summary script defaults to the recorded throughput results.
