# Scorro engineering progress

## Production baseline

The latest verified code in this series is [`fe94821`](https://github.com/mostlyheath/sidelit/commit/fe94821f717876f58e17a69c2b7ce2f287b0bd71). Use that commit as the control for the next comparisons. The public 0.1.0 archives and the December 26 chart on the documentation site are separate snapshots.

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
- `e379490` added optional PDF parser preparation while a file picker is open.
- `60f38e1` retained in-code selections through verified appends to a mounted code sample.
- `7ee05ab` accelerated papers with numeric citations and soft breaks and shortened the path to the first readable introduction.
- `92fcb23` released decoded PDF pages when navigating while preserving mounted frames and same-page zoom.
- `3313be4` broadened safe reuse of sanitized KaTeX layouts.
- `b204b18` packed multiline paragraphs and verified numeric shortcuts and enabled earlier indexed navigation in large deferred papers.
- `09e42ad` accelerated verified bibliography runs while preserving exact source positions.
- `fe94821` added opt-in section views that use the whole model for search, navigation and links.

## Local Deep Research reports

[The four-report study](../bench/corpus/sections/README.md) uses private exports in place of a generated paper. Only measurements and code are tracked. The largest file had 9,305 blocks and a long bibliography. The first browser comparison reused a Vite output directory and was discarded. The corrected controls check the emitted parser and the worker actually loaded.

- All 48 synchronous parse pairs improved with whole-tree parity checked for every report. On 2.74 MB the confirmation measured 2,368 → 1,030 ms.
- The continuous reader reached an indexed phrase in the last 1% of the three largest exports sooner in 28/30 pairs. On the largest, six pairs showed 2,621 → 1,607 ms and 352 → 281 MiB opening peak. Four repeat pairs showed 3,397 → 1,838 ms. Native Find after eight jumps remained near a second and the smallest report showed little change.
- Section view reached the first hit sooner in 36/40 pairs against the updated reader. All 40 reduced opening peak. Keep this opt-in for passage panes. Browser Find and printing see only the mounted section. A later switch to the complete reader can erase the savings. No device or release limit changed.

## Follow-up on frame intervals, Find and memory

[The paper comparisons](../bench/competitive/results/paper-frames/README.md) use `7ee05ab` as the control. Two isolated trials lowered the median worst frame and post-scroll native Find time. In 36 integrated pairs across different loads, 26 finished sooner, 18 reduced the longest interval and only 15 improved the synchronous native call. In the final 16 pairs completion fell from 1,628 to 1,493 ms. The median stall count stayed at three and visible browser Find changed from 167 to 166 ms. Aggressively shrinking all batches raised time to completion. Keep the smaller opening append for large desktop papers. The trace separates shaping and layout during opening from the synchronous native call after scrolling.

- **Indexed lookup.** Keeping deferred layout but enabling bounded jumps through 24,576 blocks cut file handoff to exact result from 881 to 479 ms in the pilot and 1,098 to 583 ms in the full comparison. Browser Find near the file limit still took 1,780 ms immediately after ready. Raising the eager layout cap instead cost more in time to ready than it saved in native Find and nearly doubled first-ready memory. Two [idle work pilots](../bench/competitive/results/paper-frames/README.md#follow-up-idle-work) also failed to improve native Find after five seconds.
- **Bibliographies.** Worker prose format 2 keeps soft breaks and known numeric shortcuts compact. Older consumers receive expanded blocks where necessary. Median parse time on 960 definitions fell from 418 to 115 ms and from 494 to 127 ms in a second run. The full definition check, original source and exact positions remain authoritative.
- **[Equation-heavy papers](../bench/corpus/equations/README.md).** On 420 equations with similar layouts, Chromium ready fell from 2,084 to 1,628 ms and from 1,643 to 1,450 ms. Native Find took 8–12 ms longer. WebKit was mixed. Numeric and unique-label controls showed no reliable speedup.
- **[Scanned PDFs](../bench/pdf/scans/README.md).** Peak memory improved in 20/20 pairs. On the 60 MiB scan the median fell from 407 to 359 MiB. The single-frame zoom route improved while navigation and retaining two zoom frames were mixed. Reopening earlier pages can require another decode.
- **[Capacity](../bench/corpus/capacity/README.md).** Temporary builds measured up to 8.35 MB Markdown and 97.23 MiB PDF. A single native lookup reached 783 MiB median renderer peak on the largest Markdown input. Even within current limits four native lookups can reach 1.1 GiB. Exact PDF ranges reduce peak growth but can slow navigation. Keep the current limits.

## Large research papers

[The Markdown study](../bench/wasm-parser/papers.md) compares isolated parser and preview changes against `f51dba1`. The synthetic astronomy supplement varies citations and measurements and includes late links, Unicode, equations, tables and fences. These results do not cover every academic format.

- The 1.11 MB bb paper reached its last indexed target in 608 ms instead of 1,208 ms in Chromium and 967 ms instead of 1,897 ms in Linux WebKit. Fresh Chromium first text fell from 379 to 239 ms and readiness from 1,836 to 1,085 ms. The first attempt made first text slower. The final reader can show an isolated heading and introduction before the next complex block. Numeric shortcut definitions still take the ordinary Markdown path.
- On the 2.23 MB standalone paper, all 18 pairs improved first text and completion. In the final six pairs median first paragraph fell from 41 to 25 ms and completion from 2,282 to 1,585 ms. The longest frame interval increased from 57 to 79 ms and native Find after scrolling from 150 to 166 ms. Markdown-it finished in 1,405 ms and showed its first paragraph at 1,361 ms. The manual control in bb got earlier first text but showed mixed completion times.
- The isolated numbered paper model fell from 308 to 39 ms. Both repository guides were slower in mixed runs and faster in isolation. The isolated plain report took 1.6 ms longer. [Mounted typing](../bench/wasm-parser/papers.md#indexed-find) did not consistently reproduce the manual's unrelated-query slowdown. After refreshing the paper, six unrelated queries following correction cost 3.5 ms more than the same six alone.
- [PDF preparation](../bench/pdf/research/README.md) reads no bytes before selection. On a synthetic 1,200-page, 50.8 MiB file with a 350 ms picker pause, selection to first page improved in 47/48 Chromium and 12/12 WebKit pairs. Immediate selection saw little benefit. Local range reads saved memory but delayed opening and remain experimental. Limits remain 4,194,304 UTF-16 units in the Markdown core, 4 MiB of Markdown in bb and 64 MiB in the PDF opener.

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

- [Mounted code](../bench/corpus/update/stream-mounted.md) retained selections in every confirmation series. Layout CPU over 12 visible appends fell from 75 to 47 ms for TypeScript and 89 to 66 ms for plain text. TypeScript took 5 ms longer to settle. Up to 128 text nodes share the original code element. Visible samples still require a fresh grammar pass.

- [Long streamed code](../bench/corpus/update/stream-code.md) can now cross the ordinary structural limit on a verified append. At 24,000 units the confirmation median dropped from 14.74 to 1.05 ms per edit, with p95 falling from 34.07 to 1.57 ms. This still rescans the bounded fence. It leaves the general fragment parser and non-append edits at the original limits.
- [Four paired memory runs](../bench/wasm-parser/README.md#retained-memory-when-switching-files) across eight file switches showed stable DOM counts and no remaining workers after Find. Used JS heap after closing the pane settled at 13.65 MiB in both builds, with the host and plugin still loaded.
- Rejected two [cold Find experiments](../bench/corpus/find-typing.md#cold-text-projection). Projecting short groups directly saved 8–16% on the isolated manual. The mounted LF reader showed no indexed benefit and slower native calls. No change to production text projection.
- The [streaming example](../site/scorro/docs/examples.md#stream-a-code-sample) uses the source build. It shows an incomplete word becoming searchable inside an unfinished code fence. The [integration guide](../site/scorro/docs/updates.md#stream-markdown) covers serialization, cancellation and UTF-8 decoding. The documentation site passed at 1,280, 390 and 320 pixels. The four existing examples passed in isolated local installations. The public 0.1.0 archives predate incremental updates.
- The [eight-character typing sequence](../bench/corpus/find-typing.md) ran 2.5–3.9× faster across two 60-pair core runs. Correcting a typo ran over 150× faster. Six unrelated queries immediately following correction in the manual slowed from 5.69 to 7.38 ms in the confirmation. The isolated control improved. Investigate that ordering effect in a mounted reader.
- [Streamed code](../bench/corpus/update/stream-code.mjs) now stays local for bounded, top-level fences at EOF. Fixed a lookup past the end of a previously shifted revision. [First run](../bench/corpus/update/stream-code.jsonl) and [confirmation](../bench/corpus/update/stream-code-check.jsonl) used 12 balanced rotations of 12 edits on a 103,077-unit Meridian snapshot. Per-update median fell from 5.54 to 0.24 ms and from 5.48 to 0.24 ms. Confirmation p95 fell from 14.96 to 0.64 ms. Median time for 12 updates with active Find was 83.88 → 3.52 ms, versus 81.33 ms for full rebuilds. Closed samples also improved, from 0.60 to 0.26 ms per update. This measures model and search time only. Reproduce with `taskset -c 7 pnpm exec node bench/corpus/update/stream-code.mjs 12 ad7c76c`. Only the incremental module varies between update paths. The baseline shares the bounds fix and search implementation. The [browser test](../browser/scorro-stream-code.spec.ts) checks worker count, selection, inert code and navigation.

## Verification and remaining gaps

The bibliography and section view changes passed type checking, 1,571 unit tests with five skips, 61 Chromium reader tests, generated comparisons, six 694-case Chromium conformance runs and revision guards. The packed engine passed development and production smoke tests. The bb and Tern checks passed in Chromium and WebKit, along with 17 plugin tests and site checks at 1,280, 390 and 320 pixels. The real report measurements cover Chromium on Linux. Timing on a physical Mac remains unverified.

The follow-up passed type checking, 1,567 unit tests with five skips, generated region and session comparisons, six 694-case Chromium runs, revision guards, 137 Chromium reader and PDF tests, bb and Tern verifiers in Chromium and WebKit, 17 plugin tests and site smoke tests at 1280, 390 and 320 pixels. Tests ran on Linux. No Mac app or physical device tests ran.

The earlier paper work passed type checking, a 1,558-test unit run with five skips, and 81 focused tests after the final preview change. The generated comparisons, six 694-case Chromium conformance runs, revision guards, 109 Chromium integration tests and the Chromium and WebKit bb and Tern verifiers passed. The packed engine passed development and production smoke tests. The local site passed at 1,280, 390 and 320 pixels. The PDF example also ran against the 0.1.0 archive.

In the earlier headless Linux baseline, the full unit run passed 1,549 tests with five skips. Type checking, 29 Rust parser tests with the session feature, the generated region and session comparisons, six sets of 694 browser conformance cases, packed delivery and position tests passed. The final bb and Tern artifacts passed the Chromium and WebKit verifiers. The locally packed engine passed development and production consumer checks.

The broader Sidelit and playground Chromium suite passed 216 of 217 cases before the final fixes. The failed paragraph test exposed a button disappearing during late layout changes. Reproduced it with a resize, then traced a queued scroll event arriving at the same position. The control now rechecks the hovered paragraph on resize and hides when the reading pane actually moves. The [paragraph suite](../browser/scorro-paragraph.spec.ts) passed three repetitions including real scroll, keyboard, touch and Find dismissal. A separate 60-test confirmation covered paragraphs, embedded readers, streams, questions and technical content.

The timings use a shared Linux host. The file API in bb tests serves in-memory text. Native host I/O, long sessions, a physical Mac and installed app performance remain unverified. These changes are on main. No hosted archive, website or installed plugin was explicitly updated.

## Priorities

1. **Separate browser search from layout costs.** Measure per-group idle progress, skipped groups and native Find after actual scrolling on 2,400-section papers. Record all frame intervals, renderer memory and time to exact selection. Compare against a plain DOM with equivalent block and inline boundaries to estimate the browser cost. Keep the small-device and quick-switch safeguards.
2. **Measure longer reading sessions.** Profile reference indexing over repeated section changes. Compare the default and section views with actual scrolling and assistive technologies. Keep the complete reader for whole-paper selection and printing. Repeat the capacity and PDF range studies on a physical Mac and lower-memory devices before changing any ceiling.
3. **Reduce remaining interaction costs.** Profile the complete syntax pass after an append and measure cancellation under sustained input. Compare the mounted typing sequence after multiple refreshes with cold and warm controls. Check retained memory across repeated switches including superseded previews.

Use the four real exports for future reader decisions. Stop a tuning pass once repeated comparisons show no material gain in time to the passage, stalls or memory, or when the next gain costs fidelity. Require clear gains on representative documents before expanding the default surface. Use generated fixtures for boundary conditions.

For each candidate, repeat alternating pairs in a fresh run. Compare first text, full readiness, native and indexed search latency and time from open to the exact target. Include irregular repository guides and check retained memory over longer sessions. Confirm promising results in WebKit and on a physical Mac. Keep the existing parser differential, fallback, source range and security checks.

No product decision is pending. Stable release, publishing and infrastructure changes remain separate decisions.
