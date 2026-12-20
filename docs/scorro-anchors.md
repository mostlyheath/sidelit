# Scorro passage anchors

A host can keep a question and its answer attached to separate passages. Each end has its own evidence and resolution. Only the reader can confirm a replacement or decide whether an answer still holds. Keep those decisions alongside the original evidence.

## Capture and restore

```ts
import {
  createAnchor, findMatches, inspectAnchor, parseDocument, readAnchor, resolveAnchors,
} from "@sidelit/scorro";

const original = parseDocument({ id: "lab", revision: "a", text: "The interval was 73 seconds." });
const selection = findMatches(original, "73").matches[0];
const anchor = selection && createAnchor(original, selection);
if (!anchor) throw new Error("Cannot map this selection to source");

const saved = JSON.stringify(anchor);
const decoded = readAnchor(JSON.parse(saved));
if (decoded.status === "ok") {
  const revised = parseDocument({ id: "lab", revision: "b", text: "The interval was 37 seconds." });
  const [result] = resolveAnchors(revised, [decoded.anchor]);
  if (result.status === "modified") {
    const review = inspectAnchor(revised, decoded.anchor);
    // review.reasons includes "quote". The candidate covers "37".
  }
}
```

Supply a stable document ID and a revision that changes whenever the input changes. A different document, a partial parse and a closed document all prevent attachment. Scorro trusts the host to issue those identities and protect stored records. Shape validation alone cannot authenticate evidence or establish what an unavailable original said.

`readAnchor` accepts a parsed JSON value. It returns a frozen copy of known fields on `ok`, `invalid` for malformed data or `unsupported` with the unrecognized version number. Retain the original serialized record, including unknown fields, for round trips and recovery. Bound input size before parsing JSON. IDs, headings, quotations and nearby text can be private. Keep them out of telemetry and logs.

## Resolution

`resolveAnchor` returns one compact decision. `resolveAnchors` returns the same decisions in input order for a collection, including mixed revisions and identities. `inspectAnchor` adds reason codes and at most two source-verified candidate locations. A candidate list can be empty or incomplete. Its order conveys no preference.

| Status | Host action |
| --- | --- |
| `unchanged` | Reveal the verified match at its original source ranges. |
| `moved` | Reveal the verified match at its new source ranges. |
| `modified` | Offer the candidate for review. Preserve the original quote. |
| `ambiguous` | Leave detached. Even a single survivor of an originally repeated quote is uncertain. |
| `missing` | Keep the original evidence. Check the reason for an invalid record, absent passage, unmappable selection or failed verification. |
| `unavailable` | Wait for the matching document and its complete parse. |
| `unsupported` | Preserve the record for a reader that supports its version. |

On the captured revision Scorro verifies the exact offsets, quote, source, block kind, heading path and context. Across revisions it searches for literal occurrences, including overlaps, and plausible edits in the original kind of block. Multiple occurrences, multiple edited passages and a surviving quote alongside an independently edited passage all prevent attachment. Scorro never uses document order or proximity to resolve a tie.

Inspection identifies changed `quote`, `source`, `context`, `kind` and `heading` evidence. A `range` change alone means a move. Renaming an ancestor requires review. A unique, intact whole block may move deeper under its existing heading path. Edits can be proposed from exact surrounding prose, matching edges of a whole paragraph, or the preserved text around a number in a claim or equation. A number that grows from 123 to 1230 can therefore be reviewed as a complete value.

These checks are literal. A rewrite can lose enough evidence to become missing. A repeated quotation can remain ambiguous even with distinguishable headings. Changes outside bounded context, a different link destination behind unchanged text and a delete followed by an indistinguishable reinsertion can escape detection. A successful resolution makes no judgment about the meaning of a passage.

## Version 1 bounds

- All offsets are half-open UTF-16 code units. A match addresses one block in `blockText`. Source ranges address the original input including frontmatter and CRLF.
- The document ID and revision each need nonblank values of up to 4,096 units. Block kind is bounded to 64.
- A nonblank quote spans up to 4,096 units. The source excerpt joins at most 256 ordered, disjoint spans totaling at most 8,192 units. An equation must be selected as a whole.
- Each side retains up to 64 units of context. The path stores up to six heading titles of up to 160 units each. Clipping avoids splitting surrogate pairs.

## Reproduce the benchmark

Run `pnpm bench:scorro:anchors`. The [fixture](../bench/scorro-anchors.bench.ts) reverses 512 sections and divides their claims equally among moves, edits, deletions and duplicates. It asserts each expected outcome, verifies located text and compares every batch result with independent resolution.

The benchmark reports the median of nine warm runs for each method. Timing includes the transient batch index and excludes parsing, initial capture, rendering and correctness assertions. The synthetic results describe this workload only. Collections with many shared substrings can require more candidate checks.

On 19 December 2026 a shared Linux AMD EPYC-Milan host measured 228.05 ms for individual calls and 14.54 ms for the batch on the 551,824-unit revision (4,096 blocks). An earlier run measured 172.84 ms and 8.81 ms. Both compared every status and position. Treat the timings as observations on this fixture.

For batches of at least eight searches Scorro scans blocks with a transient Aho–Corasick index over necessary substrings. Each search verifies full evidence independently. Batches are split every 512 records to cap index size. The index retains no passages after resolution.

See [passage identity and evidence](document-engine.md#passage-identity-and-evidence), [coordinate tests](../tests/scorro-core-anchors.test.ts) and [review tests](../tests/scorro-anchor-evidence.test.ts).
