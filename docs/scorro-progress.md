# Scorro engineering progress

## Production baseline

The latest verified code in this series is [`d17d67b`](https://github.com/mostlyheath/sidelit/commit/d17d67b4e9a417b43f9e0a1e142154115796a3f5). Use that commit as the control for the next comparisons. The public 0.1.0 archives and the December 26 chart on the documentation site are separate snapshots.

The starting point on 27 December 2026 was `ad7c76c` on GitHub main. The running bb plugin reported 0.1.0 from the local extension path. That identifier alone cannot establish the loaded script revision. The saved control bundle and the initial checkout build differed only in the three experimental CSS changes. Benchmark builds here do not install the plugin, update the hosted downloads or release Sidelit.

[The engine](../packages/engine/README.md) owns immutable revisions, UTF-16 coordinates, search, anchors and the browser surface. [The adapters](architecture.md#resuming-in-scorro) own file access and user actions. bb and Tern can parse independent regions in Rust/Wasm inside the offline worker. JavaScript verifies boundaries and handles rejected syntax. The other readers can use the JavaScript worker. Keep previews provisional, ranges tied to the correct revision, HTML inert, and navigation and refresh under host control. See [safety rules](safety-invariants.md#scorro-reader).

## Milestones on main

- `e4f40a2` isolated the CSS changes and kept the highlight selectors.
- `01477fe` added streamed code updates and Find refinement.
- `1d34e6e` extended offline worker coverage to CRLF and added exact opening jumps.
- `c093a66` measured the standalone and embedded workers against markdown-it.
- `5bbb1e9` added the streaming playground and integration example.
- `0084b6d` recorded memory through file switches and rejected two text projection experiments.
- `0cd4894` recorded the decoder tradeoff and added position tests.
- `829ade1` kept longer fenced code appends local within explicit size limits.
- `d17d67b` kept paragraph selection available through a late resize or a queued scroll event at the same position.

## Opening and rendering

The [bb measurements](../bench/wasm-parser/README.md#isolating-the-three-css-changes) use the real built opener with an in-memory file host on shared Linux. The historical 12-pair control had median ready times of 606 ms fresh and 521 ms repeat on the 600-section manual. Load varies enough that every candidate needs a new paired control. The [competitive benchmark](../bench/competitive/README.md) instead measures preloaded renderers including markdown-it.

- Rejected [caching nearby line positions](../bench/wasm-parser/README.md#reusing-nearby-line-positions). Median table and nested decoding improved 13–24% but both paired reader runs had slower median completion and indexed Find.
- [The two production workers](../bench/wasm-parser/README.md#comparing-the-two-shipping-workers) on the standalone surface show a tradeoff. The offline parser cut completion time on the 1,280-section manual by 37–43% but added around 30 ms to first content. Markdown-it completed sooner in 8/12 comparisons with the offline worker. Both Scorro variants showed the first paragraph much earlier. Keep the standalone default while isolating the startup penalty.
- [CRLF and mixed endings](../bench/wasm-parser/README.md#windows-line-endings-and-indexed-jumps) now reach the existing Rust offset map in the offline worker. On the Windows manual, repeat readiness fell from 739 to 547 ms in confirmation. Opening to the visible indexed target fell from 688 to 433 ms in Chromium and 1,052 to 695 ms in WebKit. A query issued after readiness took 1–1.5 ms longer, and refresh regressed in one run. The native call itself varied. A lone CR still uses JavaScript.
- Kept separate selectors for marked blocks and descendants. Across two sets of 30 pairs they reduced median style time for the complete manual by 16% and 21%. Page height, column width and exact native targets matched. Full-open results were mixed. Keep tracking first-frame native Find independently of indexed Find.
- Rejected the small-table border change and scrollbar inheritance. Neither gave a reliable full-reader benefit. Saved all three patches alongside the measurements.
- Earlier font and progress experiments shifted work between frames. Some reduced time inside callbacks but increased time to the exact match. See [rejected scheduling experiments](../bench/wasm-parser/README.md#browser-find-and-animation-frames-in-bb).
- Rejected the [minified entry trial](../bench/wasm-parser/results/bb-minify.jsonl). Building the two Markdown UI entries as IIFEs instead of ES libraries reduced the bb startup script from 572,982 to 429,806 bytes. In eight alternating pairs (`--first-frame --repeat --cases=manual,prose`, CPUs 4 and 5), fresh ready time rose from 780 to 827 ms for the manual and 282 to 338 ms for prose. Reproduce with the [build patch](../bench/wasm-parser/minify.patch) against the streaming and query changes, omitting the per-query lookup in `findMatches` that landed after the trial. Host load was high. Recheck in isolation before revisiting.

## Reusing an open document

- [Long streamed code](../bench/corpus/update/stream-code.md) can now cross the ordinary structural limit on a verified append. At 24,000 units the confirmation median dropped from 14.74 to 1.05 ms per edit, with p95 falling from 34.07 to 1.57 ms. This still rescans the bounded fence. It leaves the general fragment parser and non-append edits at the original limits.
- [Four paired memory runs](../bench/wasm-parser/README.md#retained-memory-when-switching-files) across eight file switches showed stable DOM counts and no remaining workers after Find. Used JS heap after closing the pane settled at 13.65 MiB in both builds, with the host and plugin still loaded.
- Rejected two [cold Find experiments](../bench/corpus/find-typing.md#cold-text-projection). Projecting short groups directly saved 8–16% on the isolated manual. The mounted LF reader showed no indexed benefit and slower native calls. No change to production text projection.
- The [streaming example](../site/scorro/docs/examples.md#stream-a-code-sample) uses the source build. It shows an incomplete word becoming searchable inside an unfinished code fence. The [integration guide](../site/scorro/docs/updates.md#stream-markdown) covers serialization, cancellation and UTF-8 decoding. The documentation site passed at 1,280, 390 and 320 pixels. The four existing examples passed in isolated local installations. The public 0.1.0 archives predate incremental updates.
- The [eight-character typing sequence](../bench/corpus/find-typing.md) ran 2.5–3.9× faster across two 60-pair core runs. Correcting a typo ran over 150× faster. Six unrelated queries immediately following correction in the manual slowed from 5.69 to 7.38 ms in the confirmation. The isolated control improved. Investigate that ordering effect in a mounted reader.
- [Streamed code](../bench/corpus/update/stream-code.mjs) now stays local for bounded, top-level fences at EOF. Fixed a lookup past the end of a previously shifted revision. [First run](../bench/corpus/update/stream-code.jsonl) and [confirmation](../bench/corpus/update/stream-code-check.jsonl) used 12 balanced rotations of 12 edits on a 103,077-unit Meridian snapshot. Per-update median fell from 5.54 to 0.24 ms and from 5.48 to 0.24 ms. Confirmation p95 fell from 14.96 to 0.64 ms. Median time for 12 updates with active Find was 83.88 → 3.52 ms, versus 81.33 ms for full rebuilds. Closed samples also improved, from 0.60 to 0.26 ms per update. This measures model and search time only. Reproduce with `taskset -c 7 pnpm exec node bench/corpus/update/stream-code.mjs 12 ad7c76c`. Only the incremental module varies between update paths. The baseline shares the bounds fix and search implementation. The [browser test](../browser/scorro-stream-code.spec.ts) checks worker count, selection, inert code and navigation.

## Verification and remaining gaps

On headless Linux, the full unit run passed 1,549 tests with five skips. Type checking, 29 Rust parser tests with the session feature, the generated region and session comparisons, six sets of 694 browser conformance cases, packed delivery and position tests passed. The final bb and Tern artifacts passed the Chromium and WebKit verifiers. The locally packed engine passed development and production consumer checks.

The broader Sidelit and playground Chromium suite passed 216 of 217 cases before the final fixes. The failed paragraph test exposed a button disappearing during late layout changes. Reproduced it with a resize, then traced a queued scroll event arriving at the same position. The control now rechecks the hovered paragraph on resize and hides when the reading pane actually moves. The [paragraph suite](../browser/scorro-paragraph.spec.ts) passed three repetitions including real scroll, keyboard, touch and Find dismissal. A separate 60-test confirmation covered paragraphs, embedded readers, streams, questions and technical content.

The timings use a shared Linux host. The file API in bb tests serves in-memory text. Native host I/O, long sessions, a physical Mac and installed app performance remain unverified. These changes are on main. No hosted archive, website or installed plugin was explicitly updated.

## Priorities

1. **Close the gap between first text and readiness on ordinary LF manuals.** Run the [bb opener](../bench/wasm-parser/README.md#opener-methodology) on fresh and repeat opens with `manual`, `crlf` and `prose`. Use separate `--stages` and `--trace-layout` runs to measure asset delivery, worker startup and layout. The worker completion message precedes model assembly. Time assembly separately before deciding whether to change the transfer format. Test the largest measured cost first. The offline worker already cuts full manual completion in the standalone comparison, but costs about 30 ms at first text. Check whether an earlier preview can recover that time without parsing the same section twice or trusting unresolved definitions.
2. **Protect Find in the mounted reader.** Replay the [typing and correction sequence](../bench/corpus/find-typing.md) in a real bb frame, then run the six unrelated terms. Measure input to exact visible highlight before and after refresh. Compare with unrelated terms alone. Include a dense query and a Unicode query. Keep a separate native run so one search cannot warm layout for the other.
3. **Measure what a person sees during a stream.** Append across the 8,192 and 32,768 unit boundaries with syntax coloring on and off. Track frame gaps, worker count, active Find and selection in the unchanged prefix. The model now takes about 1 ms per edit at 24,000 units. Profile rendering before increasing the limit or replacing the highlighter.

For each candidate, repeat alternating pairs in a fresh run. Compare first text, full readiness, native and indexed search latency and time from open to the exact target. Include irregular repository guides and check retained memory over longer sessions. Confirm promising results in WebKit and on a physical Mac. Keep the existing parser differential, fallback, source range and security checks.

No product decision is pending. Stable release, publishing and infrastructure changes remain separate decisions.
