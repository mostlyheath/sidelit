# Verification

## Scorro opening, Find and streamed code (2026-12-27)

- Through `d17d67b`, Linux passed type checking, 1,549 unit tests with five skipped, 29 Rust parser tests and six browser conformance runs of 694 examples each. The [line-ending differential](bench/wasm-parser/results/region-crlf.jsonl) added 1,096 CRLF and mixed cases. All 832 accepted cases matched the JavaScript tree and source positions. The others used fallback.
- The first broad Chromium run passed 216 of 217 tests. After fixing the disappearing paragraph control, a 60-test confirmation and three repetitions of the [paragraph suite](browser/scorro-paragraph.spec.ts) passed. Chromium and WebKit verified the built bb and Tern readers with simulated hosts. The packed engine passed development and production checks.
- See the [engineering record](docs/scorro-progress.md) for the paired measurements and limitations. These runs did not exercise a physical Mac or an installed app.

## Rex session cleanup (2026-12-26)

On headless Linux, a private Rex server passed `real_rex_only_removes_an_empty_session_it_created`. A separate trial kept a live terminal, a renamed session, a borrowed session and another active tunnel. Killing just the forwarding process left an away tunnel. Rex marked it orphaned after about a minute, and the wrapper's retry removed it and the empty session.

`real_rex_reaches_a_real_machine` passed with two isolated Rex servers on the same Linux machine and a temporary Sidelit host. The desktop link opened a Markdown file and received a change through the forward. Disconnect left no sessions or forwards on the test server. All 19 standalone client tests passed, including the host isolation, reconnect and watch cases.

Type checking, 1,405 frontend tests and 82 Chromium remote and settings tests passed. Desktop Rust formatting, locked check, 417 tests and four manifest tests passed. The final remote rerun passed 97 tests. The packaged Mac app and a live Mac-to-Linux connection were not tested.

## Scorro local open and native Find follow-up (2026-12-23)

- The [physical Mac results](bench/engines/mac-pressure.md) compare incremental builds with `f9790f5`. The [ownership probe](bench/engines/collection.mjs) separately observed Linux WebKit with and without Heap notifications. The graph probe still found all five live targets and saw all five disappear during a post-Close snapshot.
- The M2 Pro passed the release-mode snapshot digest and UTF-8 response tests. [Packaged byte checks](bench/engines/results/pressure/snapshot.json) covered JSON, binary and postMessage, including verification of the reader revision after reopening. Both geometry runs matched on 8,966 paragraphs. The preloading prototype passed the isolated packaged editor smoke suite with editor-first temporarily selected, including conflict and crash recovery. The final low-memory guard has a separate [browser test](browser/scorro-direct.spec.ts).
- Linux passed type checking, production build, 1,397 frontend tests with five skipped, 56 Chromium open, save, reader, layout and wrapping tests, and the Home test under a Linux build target. The first 56-test run was interrupted after 53 results and the complete rerun passed. All 29 Mac driver tests passed.
- Both Rust formatting checks and the locked desktop check passed. Desktop tests passed 412 plus four manifest tests, five ignored. The shared file module also passed the host's locked Clippy check and 119 unit and 67 integration tests.

## Scorro performance investigation (2026-12-23)

- Compared isolated desktop-test builds against `ae310dd`. The [results and raw data](bench/engines/mac-representation.md) separate background WKWebView, Linux browser engines and the embedded reader. All three performance targets remain open.
- On the M2 Pro, both release-mode handoff tests passed. The packaged editor smoke test passed through save, conflict and crash recovery with the disposable profile set to editor-first. The default reading Home lacks the editor welcome tile the script expects. Use a resolved absolute binary path for the process identity check after the simulated crash. Restored the reading default before the reader trials.
- Linux passed type checking, production build, 1,395 frontend tests (five skipped), 179 Chromium Scorro tests, 81 additional opening, reading and safety tests, and the focused Mac layout cases. Chromium exercised the macOS, Linux and Windows build flags. All nine WebKit interaction tests passed on rerun after a timeout selecting the second paragraph. The independently packed engine passed both production and development consumer smoke tests.
- Rust formatting and locked desktop checks passed. The locked desktop test rerun with two threads passed 410 tests plus four manifest tests, with five ignored. The first run had a Rex startup failure. The Mac benchmark and isolated-app Python tests passed. No installed app, release or updater was changed.

## Sidelit 1.1.0 release candidate (2026-12-21)

- The [installed Nightly trials](docs/reading-trial.md) led to ordinary remote Markdown opening in Reading View, closing the document in one step, transferring original PDFs and enabling continuous scrolling by default.
- The [last 1.0.5 Nightly](https://github.com/mostlyheath/sidelit/actions/runs/50899869845), `1.0.5-nightly.20261221.3`, built from `f8f3948`. Checked the annotated tag, all nine published asset digests, the eight listed checksums, the Apple Silicon manifest, archive signature and signed version. The 1.0.4 Stable release and asset digests remained unchanged.
- The [compatibility job](https://github.com/mostlyheath/sidelit/actions/runs/50899838825) compared that commit with 1.0.4 in both directions. It read 13 shared app formats and two host formats, checked preferences, Pi and preview messages, and passed 92 tests against the older host and 85 against the new one. The 1.0.4 harness has no annotation format.
- Two isolated instances of the published Nightly Linux x86_64 host each served a different `paper.pdf` over loopback. A protocol test client received both CLI handoffs even with a newer text-only connection to each host. The original PDF and a synthetic three-chunk payload matched byte for byte.
- On Linux with the 1.1.0 versions, TypeScript, the production build, formatting and Clippy passed. Frontend tests passed 1,378 with five skipped. Rust passed 410 desktop and example tests with five ignored, plus 185 host tests. Two focused Chromium runs passed 109 and 30 checks with the mock desktop bridge, including dirty drafts, recovery, annotation conflicts, PDF navigation, SSH, restored tabs and stale update offers.
- These runs did not exercise a live Mac upgrade, native dialogs or an interactive connection from the packaged Mac client to the new hosts.

## Reading across windows and PDFs (2026-12-20)

- Chromium passed 886 browser and view checks on Linux. The two CI shards run the same Chromium project in parallel, each with its own failure report. The desktop Rust tests passed on a Linux machine with the WebKit development packages. The other Linux machine passed 185 host tests but lacked GLib development files for the desktop crate.
- The production frontend with a mock desktop bridge passed 56 focused browser checks. We captured 97 states each in Chromium and Linux WebKit, including Settings, the reading menus, desktop and phone widths, and all four papers. The [resume test](browser/scorro-resume.spec.ts) includes a line shift without an article resize. Native window controls, VoiceOver and the feel of trackpad scrolling still need macOS testing.
- The [reading session benchmark](browser/reading-session.perf.ts) runs a synthetic Markdown report and PDF through the desktop interface. With three fresh Chromium sessions per width, median time from typing the query to highlighting the last page was 256 ms at 390 px and 241 ms at 1280 px, including the 180 ms typing delay. These timings exclude native file and network access.
- Against the previous playground at `0f0c84c`, the [PDF fidelity check](bench/pdf/README.md) matched 56 canvas dimensions, pixel digests and text digests across the brief, atlas, scans and reference paper. In three paired runs on the reference paper, median desktop-width open changed from 464 to 512 ms and phone-width open from 456 to 363 ms. Renderer peak stayed within 1 MiB at both widths. These short, variable runs do not establish a speedup.

## Remote PDF handoff (2026-12-20)

- Two independent host processes each received a `sidelit -- paper.PDF` command and queued to one Rust client. [The tests](src-tauri/src/remote/tests.rs) compared every byte, including a three-chunk transfer, and checked grants before and after a waiting entry was taken. The [host suite](host/tests/host.rs) exercised client selection, incompatible clients, size, header and credential exclusions. The focused client suite also passed against a 1.0.0 host with PDF support absent.
- Chromium passed 70 tests covering [PDFs](browser/scorro-pdf.spec.ts), [direct reading](browser/scorro-direct.spec.ts) and [agent setup](browser/setup.spec.ts). The browser used a mock bridge and synthetic PDFs. It checked page text and canvas pixels, a same-name tab on each server, a failed read followed by retry, and the reading paper color sent to the native frame. A real Mac with two updated servers still needs a dogfood pass.
- On Linux, TypeScript, production build, frontend tests (1,374 passed, five skipped), both Rust formatting checks, desktop check and tests (406 passed including examples, four ignored), host Clippy and tests (185 passed) and [installer cases](scripts/test-install-host.py) passed. The installer tests used temporary homes and local release fixtures including invalid Nightly versions and checksums. The real test binary installed the bundled skill.

## Reading workspace (2026-12-20)

- On Linux, 84 distinct Chromium tests passed across the focused runs. [Markdown](browser/scorro-direct.spec.ts) and [PDF](browser/scorro-pdf.spec.ts) cover closing the last tab, Escape, local and remote files, native approval for recent documents, PDF page and zoom, and Edit → Read → PDF → Edit with Undo intact.
- In WebKit at 390 and 1280 px, the production frontend and mocked host opened [Aliasing.md](samples/Aliasing.md), rendered math, loaded the figure only on request and switched to Source and back. Closing the document returned to Home. The compact header fit the filename and remote status. The installed Mac app and a live host still need a check.
- TypeScript, production build, frontend tests (1,374 passed, five skipped), desktop Rust formatting, check and tests (398 passed, four ignored, plus four updater tests) passed.
- The [entry benchmark](browser/scorro-direct.perf.ts) used the production frontend in Chromium and a mocked native bridge. These are medians in milliseconds from the open request, alternating five fresh windows per path per generated report. Editor first mounts the editor and then opens Reading View. First blocks measures DOM availability, not screen paint. Neither measure includes launching the application.

| Report | Direct first blocks | Editor first, first blocks | Direct ready | Editor first, ready |
| --- | ---: | ---: | ---: | ---: |
| 64 chapters, 137,305 bytes | 269 | 1,510 | 363 | 1,561 |
| 420 chapters, 900,799 bytes | 276 | 895 | 466 | 1,131 |

## Markdown handoffs and Read (2026-12-20)

- Reproduced a waiting remote document opening in the workspace when the tab in front closed. The [regression test](browser/scorro-direct.spec.ts) passed after routing that first visit through the same reader choice as clicking the tab.
- On Linux, 94 distinct Chromium checks passed across the focused runs covering handoffs, remote documents, clipboard, recovery, Scorro on desktop and the Reading sidebar. The production frontend in WebKit at 390 and 1280 px opened the [Aliasing sample](samples/Aliasing.md) through a mocked host. It rendered inline math, requested the figure only on demand and returned from the read-only workspace through Read. The installed Mac app still needs a live host check.
- TypeScript, production build and frontend tests passed (1,374 passed, five skipped). Desktop Rust formatting, check and remote tests passed (85 passed, one ignored). Host formatting and Clippy passed.

## Default reading and consecutive PDF turns (2026-12-20)

- On Linux, checked a fresh preference store, saved opt-out, explicit Source, handoffs, reviews, returning to a dirty editor and a PDF opened over an existing Scorro session. Chromium used the real frontend and mocked native bridge. The 67 reader tests passed across the focused runs. The welcome view, setup and command coverage checks passed too.
- The TypeScript check, production build and frontend suite passed (1,372 passed, five skipped). Desktop Rust formatting, check and tests passed (398 passed, four ignored), plus the four updater tests. Host formatting, Clippy and 184 tests passed. The native PDF test covers exact grants, path privacy, size, format and symlink rejection.
- [Forward turns](bench/pdf/results/forward.md) improved both 100-turn pairs with higher peak RSS and mixed zoom timings. [All 100 comparisons](bench/pdf/results/forward-fidelity.jsonl) matched for dimensions, pixels and selectable text at 390 and 1280 px. Native Finder, dialogs and installation still need a Mac.

## PDF zoom memory (2026-12-20)

- The [one-page test](bench/pdf/results/zoom-memory.md) compared five zoom cycles at each width, with separate sampling before and after collection. A sixth cycle checked pixels at every scale after collection. In [two 100-turn pairs](bench/pdf/results/reclaim.md), weak references reduced peak Chromium renderer memory by 50–61 MiB and live memory after collection by 125–163 MiB. The application never triggers collection.
- The production build and type check passed. The unit suite passed 1,372 tests with five skipped. All 22 Chromium PDF and playground tests passed, including a new check that Chromium can collect both retired bitmap canvases and zoom again with the same PDF open. [Seven PDFs at two widths](bench/pdf/results/reclaim-fidelity.jsonl) matched dimensions, RGBA and selectable text across 100 samples.
- [Zoom timings](bench/pdf/results/reclaim-zoom.md) compare the new reader with the original 2D build in Linux headless Chromium, Firefox and WebKit. Narrow WebKit remained mixed. macOS and physical phones were outside this run.

## PDF zoom and upstream results (2026-12-20)

- The [upstream comparison](https://github.com/mozilla/pdf.js/pull/22751#issuecomment-7892542490) uses the issue attachment. For the local atlas, verified the changed source blobs, two alternating [100-turn pairs](bench/pdf/upstream/pr22751.md) and all eight [page comparisons](bench/pdf/upstream/pr22751-fidelity.jsonl) at two scales.
- The [scheduling experiment](bench/pdf/upstream/replay.md) passed the focused upstream Jasmine case in Chromium, Firefox and WebKit, ESLint on the three touched files and four separate checks for scheduling, cancellation, output and fallback across Chromium and Firefox. Full upstream tests remain unrun. The experiment stays in the benchmark.
- The [zoom test](bench/pdf/README.md#pdf-zoom) matched pixels for every measured engine and viewport at all four scales. It checked the return to the cached canvas on every cycle. The [seven-PDF comparison](bench/pdf/results/final-fidelity.jsonl) matched dimensions, RGBA and selectable text for 100 samples. Browser tests use the production frontend with a mock bridge for benchmarks and Vite for UI tests. No native Mac or physical phone measurements.
- Type checking, Vite production build, 21 Chromium PDF and playground tests and 1,372 unit tests passed with five skipped. The unit suite used a workspace temporary directory after the system temporary volume hit a quota. The transfer rejection test verifies original pixels, bitmap release and reuse on a different page. The [100-turn trace](bench/pdf/results/pair.md) records higher live memory with similar peak and post-close usage.

## Direct PDF path allocation (2026-12-20)

- The [source patch](bench/pdf/upstream/direct-paths.patch) applied cleanly to 89c957d. Both generic builds and upstream lint passed. Chromium 159, Firefox 159 and WebKit 27.2 each passed 32 focused Jasmine specs including four new cases. Full upstream integration and regression tests remain unrun.
- The [generic builds](bench/pdf/upstream/paths.md) completed 1,400 turns across six sessions. All 32 RGBA comparisons and 16 text comparisons matched across Chromium and Firefox, including the original Figure 1. Firefox memory and native hardware were outside this test.
- The [Sidelit tests](bench/pdf/results/direct.md) completed another 900 turns including the earlier batching control. All 100 [fidelity comparisons](bench/pdf/results/direct-fidelity.jsonl) matched stock. The boundary check verified all 1,501 atlas paths and a single rectangle. The release dependency and app were unchanged by this experiment.

## PDF vector path transfers (2026-12-20)

- The [worker boundary check](bench/pdf/path-check.mjs) verified 1,501 matching paths with 3,002 → 2 backing buffers on one atlas page. All four transfer tests passed, including the 256 KiB limit and mixed transfers. The [fidelity run](bench/pdf/results/path-fidelity.jsonl) matched 100 canvas dimensions, full RGBA digests and selectable text digests across seven PDFs and two viewport widths.
- The [sustained tests](bench/pdf/results/path.md) exercised 2,000 adjacent turns, 200 jumps, 600 zoom-ins and 200 returns to fit across eight Linux Chromium sessions. Both workers exited after each close and reopen cycle. These measurements use the production frontend with a mocked bridge. The experimental parser is confined to the benchmark. Native macOS, physical phones and other browsers remain untested for path batching.

## Sustained PDF reading (2026-12-20)

- The [Chromium sessions](bench/pdf/results/sustained.md) covered 1,300 adjacent turns, 130 jumps, 390 zoom-ins and 130 returns to fit width across 11 sessions, including the baseline, cache change, repeat and worker diagnostics. The reader closed and reopened in each session. All PDF workers stopped after both closes and collected DOM counts returned below baseline. Renderer RSS stayed elevated on the vector atlas. These are Linux browser measurements with a mocked desktop bridge, including a 390 px viewport. Native macOS and physical phone memory remain unmeasured.
- TypeScript, the production Vite build and all 20 PDF and playground browser tests passed. A new test verifies the original fit-width canvas is reused and intermediate zoom canvases release their backing stores. Vitest passed 1,372 tests with five skipped. The summary reproduced the archived report and rejected a missing turn, wrong fit size, missing memory checkpoint and excess post-close nodes.

## Upstream PDF.js grayscale conversion (2026-12-20)

- The [two-file patch](bench/pdf/upstream/devicegray.patch) passed git apply --check on a clean checkout of 89c957d. Both generic builds and all 11 upstream image benchmarks passed. The candidate passed gulp lint. The focused image, image_resizer, image_utils and colorspace suites passed in Chromium and WebKit, each with 64 passes including four new cases and five Firefox-only cases pending.
- Firefox 159 passed all 69 focused specs, including all four new cases. All 220 [stock versus patch pairs](bench/pdf/upstream/results.md) across Chromium and Firefox matched on canvas dimensions, pixel digests and text item digests. Another 16 Chromium pairs compared identical stock builds to estimate timing variation. The summary reproduced the archived report and rejected mismatches in browser version, input hash, rendered output and variant order. Full upstream regression and integration suites and native macOS remain untested.

## Opaque PDF soft masks (2026-12-20)

- The [soft mask experiment](docs/performance.md#opaque-pdf-soft-masks) ran 24 timing, 12 profiling and 12 fidelity sessions with matched workers in Linux Chromium and the mocked desktop bridge. All 44 canvas and selectable text comparisons matched at 1280 and 390 px. A one-pixel change at the end of the mask changed the canvas digest at both widths. These are browser viewport tests. Native and physical phone performance remains unmeasured.
- Regenerating the timing and profile summaries reproduced both reports and the previous grayscale profile byte for byte. The experiment leaves the shipped worker unchanged.

## Font preparation and image conversion (2026-12-20)

- The [font and raster experiments](docs/performance.md#font-warmup-and-grayscale-rasterization) covered 20 isolated font extractions, 20 viewer warmup sessions, 32 viewer timing sessions, 14 raster profiles and ten fidelity sessions. All 13 generated fonts and the normalized text digest matched. All 35 canvas and text comparisons matched. The experimental worker reproduced the previous WebKitGTK Figure 1 screenshot exactly.
- Both workers passed all 19 Chromium PDF and playground tests including a ramp covering 256 gray values, inversion and soft masks. TypeScript and both production builds passed. Vitest passed 1,372 tests with five skipped. The isolated build script reproduced the experimental parser byte for byte. The final desktop and playground builds matched their pre-experiment outputs byte for byte. No native macOS or physical phone timings were collected.

## Embedded font processing (2026-12-20)

- The [font measurements](docs/performance.md#embedded-pdf-fonts) covered 20 isolated text extractions, 20 desktop opens for the arithmetic trial, 24 sessions for the text scheduling trial and four diagnostic sessions. All generated font digests and text digests matched in the isolated runs. All 12 diagnostic opens and reopens produced the expected first-page font counts.
- Both experimental changes were removed. The desktop and playground production builds matched the preceding first-page builds byte for byte. No new native macOS or phone tests were run.

## PDF first page rendering (2026-12-20)

- The [first page comparison](docs/performance.md#pdf-first-page-rendering) used 30 timed desktop frontend sessions, eight diagnostic sessions and ten fidelity sessions against `dac7d10`. All 35 canvas and text checks matched. WebKitGTK reproduced the previous Figure 1 screenshot byte for byte after a simulated PDF drop.
- TypeScript and both frontend builds passed. Vitest passed 1,372 tests and skipped five. All 18 Chromium PDF and playground checks passed, including cancellation, renderer startup failure and early release for large files. The desktop bridge was mocked. No native macOS or physical phone timings were collected.

## PDF initialization during file selection (2026-12-20)

- The [desktop picker comparison](docs/performance.md#pdf-initialization-during-file-selection) covered 18 timed Chromium sessions and ten separate fidelity sessions. All 35 canvas and text checks matched. WebKitGTK opened the paper via a simulated drag and drop and produced a byte-identical screenshot of Figure 1.
- Both production builds and TypeScript passed. Vitest passed 1,372 tests and skipped five. All 16 Chromium PDF and playground tests passed, including picker cancellation, expiration, ownership transfer and drag exit. Native macOS picker timing remains unverified.

## Worker startup and rapid navigation (2026-12-20)

- The [third PDF pass](docs/performance.md#pdf-worker-startup-and-rapid-turns) compared 48 timing sessions, 12 separate instrumented sessions and 16 fidelity sessions with the previous production build at `be8f076`. All 56 canvas and text comparisons matched. The WebKitGTK screenshot of Figure 1 matched the previous capture byte for byte.
- TypeScript and both production frontend builds passed. Vitest passed 1,372 tests and skipped five. Fourteen Chromium PDF and playground checks passed, including interrupted navigation, read failure and file size enforcement. The PDF flow also passed on the desktop production frontend with the mocked bridge. No native macOS or physical phone measurements were made.

## PDF page preparation (2026-12-20)

- The [second pass](docs/performance.md#pdf-page-preparation-and-frame-gaps) covered 48 alternating baseline and candidate sessions, 12 sessions comparing the public paper with PDFSinglePageViewer, and 16 separate sessions for fidelity. All 56 comparisons matched. The Linux WebKitGTK capture of Figure 1 also matched the previous screenshot byte for byte.
- TypeScript, both production builds and ten focused Chromium tests passed. Vitest passed 1,372 tests with five skipped. The new tests verify reuse of the detached next page and release of both workers when closing during its draw.
- No physical Apple device was tested. Frame gaps over 100 ms remain possible on cold open.

## PDF performance (2026-12-20)

- [96 timed browser sessions](bench/pdf/results/README.md) and 16 separate fidelity sessions covered four documents at two widths. All 56 canvas and text comparisons matched. The PDF.js reference passed both viewport smoke tests. The Markdown parser benchmark passed with the shared memory sampler.
- TypeScript, both production builds and 1,372 unit tests passed with five skipped. A concurrent desktop build reloaded the Vite playground during two browser checks. Both traces recorded a new document request within 13 ms of each other. Running the eight focused checks twice with the build finished gave 16 passes.
- The optimized production playground displayed the two timelines in Figure 1 on page 2 with text in WebKitGTK. Native macOS and physical phone measurements remain open.

## Reading library, direct opening and original PDFs (2026-12-20)

- Linux TypeScript checks and both production builds passed. Vitest passed 1,372 tests with five skipped. Desktop Rust formatting, check, strict Clippy and 401 tests passed with four ignored.
- All 116 selected Chromium checks passed across Scorro, Reading and bridge coverage. The production frontend also passed the three desktop library and PDF checks with the mocked native bridge. The [entry benchmark](docs/performance.md#direct-opening-in-scorro) records five runs per route and size.
- The [public playground](https://mostlyheath.github.io/sidelit/) served the two-wave sample and loaded a 12,000-paragraph file locally in Chromium at 390 and 1,280 CSS pixels. Neither the remote image nor a relative reference matching the bundled plot triggered a request. The deployment contained the browser bundle and licenses only.
- [Figure 1 on page 2](https://arxiv.org/pdf/2611.34147#page=2) showed both timelines in the public viewer at both widths. The locally served production build also drew the figure and exposed the labels to the text layer in WebKitGTK. A packaged macOS build, Safari and physical phones remain unverified.

## Technical reading (2026-12-20)

- On Linux, TypeScript passed and Vitest passed 1,369 tests with five skipped. Both production builds and the isolated Scorro archive passed. The archive ran under strict NodeNext and in Chromium against both development and production servers. The desktop Rust formatting check, locked check and 395 tests passed with four ignored.
- All 91 selected Chromium checks passed in the reader and drift suites. The [citation checks](browser/scorro-citations.spec.ts) return to the second of two identical markers after resizing, preview a typeset equation in the margin and search and mark text inside a footnote. The [figure](browser/scorro-figures.spec.ts) and [table](browser/scorro-tables.spec.ts) checks cover stale images, hostile SVG, keyboard navigation, selection and copied text.
- One earlier stress run lost the reading position when a new revision replaced a [fully annotated report](browser/scorro-capacity.spec.ts). The reader now captures the old pane before replacement and ignores stationary scroll notifications during startup. The [immediate replacement check](browser/scorro-resume.spec.ts) exercises both conditions. The original intermittent trigger was not isolated.
- The [corpus](docs/scorro-corpus.md) passed all 24 opens. Across eight workloads the median time to first text ranged from 49 to 161 ms and full readiness from 119 to 508 ms. The list workload still recorded a 100 ms median longest task. This benchmark excludes native image reads.
- Inspected [Two waves, one recording](samples/Aliasing.md) at desktop and phone widths in the production frontend with the mock bridge. Native WKWebView, physical phones, VoiceOver and the installed Nightly remain unverified for this pass.

## Returning to a report (2026-12-20)

- Type checking and both production builds passed on Linux. Vitest passed 1,366 tests with five skipped. The desktop Rust suite passed 395 tests with four ignored, plus formatting, locked check, Clippy and the 14-format compatibility round trip. No shared host modules changed.
- All 133 selected Chromium tests passed across the reading, navigation, settings, recovery, update and drift suites. They cover close and Quit, an interrupted restoration, rewrapping a long paragraph with delayed fonts, Forget, denied access, margin actions and explicit reattachment of a question, answer, thought, highlight or draft.
- In the production frontend, two synthetic Meridian reports each carried 256 questions, 128 highlights and 128 bookmarks. Both reopened at block 3,247, then followed it to 3,248 after inserting a paragraph. Distinctive passages retained all 512 matches. Repeated context left all 512 available for review without rewriting the record. The [mixed case](browser/scorro-capacity.spec.ts) checks both outcomes in one document.
- All 24 [corpus opens](docs/scorro-corpus.md) passed in the production playground. Median time to first text ranged from 46 to 156 ms. The list fixture recorded a 117 ms long task. These timings exclude native storage and the full annotation workload.
- Desktop browser checks use the real frontend with a mocked native bridge. The packaged Mac restart, native WebKit selection, VoiceOver and physical phone [trial](docs/reading-trial.md) remain open.

## Private Scorro annotations (2026-12-19)

- Type checking and both production builds passed on Linux. Vitest passed 1,357 tests with five skipped. The 55 Scorro and drift Chromium tests cover reopening an edited file with marks and linked answers, resuming a draft after Quit, retrying failed writes, resolving a conflict, deleting one record and selecting whole paragraphs by pointer, keyboard and touch.
- The desktop and host crates passed formatting and Clippy checks. The desktop suite passed 392 tests with four ignored. The host passed 184 tests. Native cases cover owner-only storage, simultaneous writers, symlinks, version checks and refusal to overwrite damaged records.
- All 24 [corpus opens](docs/scorro-corpus.md) passed in the production playground. Median time to first text ranged from 47 to 120 ms across eight inputs. The list fixture recorded a 90 ms long task. The playground timings exclude native annotation storage.
- In a production frontend preview, the reader reopened with a thought, a linked answer and a highlighted equation. Chromium uses a mocked native bridge. The [reading trial](docs/reading-trial.md) still needs a packaged Mac restart and physical phone testing.

## Scorro reading interface (2026-12-19)

- Type checking and both production builds passed. Vitest passed 1,352 tests with five skipped. All 45 Scorro Chromium tests passed on Linux. New cases cover returning to the same tab, clearing private marks on tab close, answering a question from a different paragraph, recovering a moved highlight, withholding a missing link and restoring appearance after a reload.
- All 24 [corpus opens](docs/scorro-corpus.md) passed. Across eight inputs, median time to first text ranged from 38 to 118 ms. The table had the slowest median readiness at 543 ms. These measurements cover the production playground.
- The desktop tests use a mocked native bridge. Phone widths in Chromium do not cover the on-screen keyboard, native selection handles or Safari. Mac and phone trials remain open. See the [reading trial](docs/reading-trial.md).

## Scorro table, math and memory pass (2026-12-19)

- Linux type checking and both production builds passed. Vitest passed 1,341 tests with five skipped. All 39 Scorro Chromium tests passed, including release of a closed revision with a live paragraph and cancellation of delayed layout.
- All 24 [corpus opens](docs/scorro-corpus.md#full-engine-pass-on-19-december-2026) passed. [Paired measurements](docs/scorro-corpus.md#paired-rendering-results) compared six opens per build per workload against `8b6ab5a`. Table and equation fixture hashes matched the original corpus. Renderer tests compare numeric variants with independently sanitized output and cover copying during a partial table append.
- The [reopen benchmark](docs/scorro-corpus.md#repeated-opens-and-memory) completed 12 sessions. Switching with Scorro Find used less peak memory in both rounds. Immediate native search still reached 928 MiB in one updated session. Only the final teardown check requested garbage collection.
- The repacked archive passed strict NodeNext checks, DOM-free passage resolution and both Vite smoke tests with a warm offline cache. The starter built and rendered in Chromium at 390 and 1,280 CSS pixels. Vite still warns about large chunks including lazy-loaded Pele. Native Mac and physical phone checks remain open.

## Scorro reading corpus, passage matching and package (2026-12-19)

- Linux type checking, the app and playground production builds, 1,338 Vitest tests and 37 Scorro Chromium tests passed. Five unit tests were skipped. The [embedding tests](browser/scorro-embed.spec.ts) cover independent readers, cancellation, failure recovery, links, reflow, a distant table cell and stale revision rejection.
- The [corpus](docs/scorro-corpus.md) passed eight full-tree comparisons, the budget test and 24 Chromium opens. The [anchor benchmark](docs/scorro-anchors.md) verified all 512 results against individual resolution and the known changes in the fixture.
- The optimized worker check delivered 3,843 blocks with preview disabled. The 2,740,033-unit stress report reached 11,691 blocks on four opens. First blocks appeared at 92 ms on the first open and 99 ms at the warm median. Full readiness took 551 and 522 ms respectively. The largest frame gap across those opens was 57 ms.
- The [archive check](docs/scorro-distribution.md) passed with a clean, offline, warm-cache install, strict NodeNext type checking, a DOM-free import and anchor round trip, and stock Vite development and production servers in Chromium. The example built and rendered at 390 and 1,280 CSS pixels. Vite warned about large bundles including the lazy Pele chunk. Native Mac and physical phone trials remain open.

## Scorro worker startup and first layout (2026-12-19)

- Type checking, both production frontend builds and 33 Scorro Chromium tests passed on Linux. Vitest passed 1,319 tests with five skipped. New coverage checks that an unused parser receives no text, expires, recovers from failure and belongs to only one revision. Browser tests cover file selection, preview replacement and preserving a draft through a blocked worker and retry.
- The [startup and loaded trials](docs/performance.md#worker-startup-and-first-layout) each completed 12 alternating pairs. Both summaries reproduced from the saved samples. The chooser and direct-input comparisons covered 96 additional playground opens. The optimized worker and four-open stress checks passed. Native Mac and physical phone timing remain unmeasured.

## Scorro compact prose messages (2026-12-19)

- Type checking, the production frontend and playground builds, and all 32 Scorro Chromium cases passed on Linux. Vitest passed 1,317 tests with five skipped.
- Reconstructed trees matched whole-file parsing including source positions for eight generated sizes, four local reports and 5,760 varied paragraphs. Worker tests cover mixed messages, frozen positions and discarding pending prose after a false definition.
- The [renderer and file-picker comparisons](docs/performance.md#compact-prose-messages) covered 72 renderer opens, 24 additional first opens of the short report and 72 playground opens. The additional pairs favored markdown-it on small-file completion. The optimized worker and reader stress checks passed. Mac and physical phone timing remains unmeasured.

## Scorro shorter reports and browser search (2026-12-19)

- Type checking and both production frontend builds passed on Linux. Vitest passed 1,316 tests with five skipped. All 32 Scorro Chromium cases passed, including backward selection across preview replacement, idle layout limits and cancellation.
- Streamed trees matched whole-file parses including positions on eight generated sizes and four local reports. A separate comparison passed on 5,760 varied paragraphs. The optimized parser and reader stress checks passed.
- The [renderer and playground comparisons](docs/performance.md#small-reports-and-browser-find) covered 72 renderer opens, 48 shorter file opens and eight searches after five seconds of reading time. Idle layout increased peak memory before search. Native Mac and physical phone performance remain unmeasured.

## Scorro prose parser (2026-12-19)

- Type checking and both production frontend builds passed. Vitest passed 1,313 tests with five skipped. The 31 Scorro and six update-channel cases passed in Chromium.
- Full syntax trees, including positions, matched the existing parser across the three generated reports, four local reports and a separate check with 5,760 varied generated paragraphs. Tests exercise heading boundaries, both line endings, ambiguous syntax and the longer preview retry.
- All 72 opens in the [paired renderer comparison](docs/performance.md#scorro-prose-parser) passed the content, scroll and search assertions. The optimized worker and stress checks passed. The local comparison used 16 fresh Chromium sessions. Native Mac and phone timing remains open.

## Scorro section delivery and drawing (2026-12-19)

- The TypeScript check, production frontend and playground builds passed on Linux. Vitest passed 1,309 tests with five skipped. All 31 Scorro Chromium cases passed, including native search near the end of a long report.
- The streamed tree matched the whole-file parse on all three generated reports and four local reports, including node positions. Worker tests cover invalidating pending blocks after a false definition in a fence.
- The [paired comparisons](docs/performance.md#scorro-and-markdown-it) completed 72 renderer opens and 24 playground opens. The optimized parser and stress benchmarks also passed. A separate stress run recorded a 99 ms gap. Native macOS and phone performance remain unmeasured.

## Scorro frame investigation (2026-12-19)

- The type check, frontend builds, optimized parser benchmark and both sizes of the [reader benchmark](docs/performance.md#investigating-frame-gaps) passed on Linux. Vitest passed 1,308 tests with five skipped. All 30 Scorro Chromium browser cases passed together.
- New checks cover worker acknowledgments and cancellation, copying formulas across layout groups, and returning to a question in a distant group. The offline HTML found the final reference in all 3,843 blocks. WebKitGTK held positions during Contents, Find and Back at 390 and 1280 px on its full-layout path. Native Mac and phone frame timing remains unmeasured.

## Scorro Markdown worker (2026-12-19)

- Type checking, the desktop frontend build, the playground build and both [optimized benchmarks](docs/performance.md#parser-peak-memory) passed on Linux. Vitest passed 1,307 tests with five skipped. The section parser matched the whole-file syntax trees and positions on the public fixture and four full local reports.
- All 29 Scorro Chromium tests passed together. An earlier run timed out waiting for the desktop report to finish drawing. The large-file test now checks the first heading, completion and final reference separately. WebKitGTK also opened the public report and held distant Contents, Find and Back positions at 390 and 1280 px.
- A fresh consumer installed the archive, passed strict TypeScript checking and ran development and production builds with browser requests restricted to the local server. The offline HTML rendered math and found the last reference in the 3,843-block report without a network connection. Physical phone and macOS measurements remain outstanding.

## Scorro reader performance pass (2026-12-19)

- The type check, both frontend builds and the [optimized Chromium benchmark](docs/performance.md#optimized-reader-comparison) passed. Vitest passed 1,296 tests with five skipped. The build still warns about large chunks.
- All 29 Scorro Chromium tests passed across runs. One desktop readiness check timed out while drawing the large report on a repeat run. After narrowing the polling selector to the reader surface, all 11 desktop cases passed with the same timeout. Added coverage for long-distance jumps, upward scrolling and cross-block native selections at 390 and 1280 px.
- WebKitGTK used full layout at both widths. Contents, Find, Back and continuous upward scrolling kept the target steady. The standalone HTML opened a local Markdown file and rendered math offline in Chromium. Native macOS and physical phone memory use remain unmeasured.

## Scorro trial on the 1.0.4 working tree (2026-12-19)

Headless Linux, based on `c3a60de`. This records development checks for the [reading trial](docs/reading-trial.md). The release version and default reader are unchanged.

- The frozen pnpm install, type check, desktop frontend build and playground build passed. Vitest passed 1,291 tests with five skipped. Vite warned about large chunks, including the lazy diagram renderer.
- All 568 cases in the Chromium project have a passing result across runs. The first run was interrupted after 525 passes and five failures. Three traces recorded a live App update. Two recorded an outdated optimized dependency while two Vite servers shared a cache. All 77 cases in the follow-up passed, including the five failures, every remaining case, all 27 Scorro checks and related palette tests. The playground now has its own dependency cache. Both servers loaded and reloaded together without changing the desktop cache.
- The packaged TypeScript source installed into a fresh consumer outside this workspace. Strict type checking, a Vite build, local worker, fonts, math, diagram and teardown passed with external browser requests blocked in development and production.
- Both Rust format checks, desktop check, host Clippy and Rust tests passed. There were 380 desktop tests and four example tests, plus 184 host tests. Four environment-specific tests were ignored.
- The optimized frontend opened Scorro in Chromium and WebKitGTK under the desktop CSP. These checks used the mocked host. Native macOS, packaged desktop checks, physical phone interaction, VoiceOver and the extended views matrix remain unverified. See [performance](docs/performance.md#scorro-reading-trial) for the multi-open memory cost.

## The packaged smoke scripts against 1.0.0 (2026-12-14 morning Central)

All seven passed on slarti (Apple M2 Pro, macOS 27.2.1) against a `desktop-test` bundle of this branch, which reports `Sidelit 1.0.0`: `hook-smoke.py`, `claude-smoke.py`, `remote-smoke.py` (with the real 1.0.0 host), `feedback-smoke.py`, `desktop-smoke.py`, `review-smoke.py`, and `companion-smoke.py` (with the real Pi). The focus guard was on for each.

The first runs failed only where the scripts predated changes since 0.12.32, never on the app: a document handed over now waits in a background tab while another is in front (quiet arrivals), the changes bar says "since this request was sent", the Reading view follows Changed in the sidebar, and the welcome tile follows the window's theme. After a handoff the scripts now visit its tab as a person would (`visit` in `scripts/desktop_app.py`), except for a `--then` stop, which leaves the person where they are. Not run again: `updater-smoke.py` (last on 0.12.30) and `upgrade-smoke.py` (0.9.1 and 0.10.0 to 0.12.32, 2026-12-12).

## The owner's checks on their own Mac, before 1.0 (2026-12-11 evening Central)

Done by the owner on zaphod, their own Mac, with the released 0.12.32 and then the nightly `0.12.33-nightly.20261212`, built from the same app code. These are the parts the smoke scripts above leave out.

- **The arrival notification.** With Sidelit open behind another app, a document handed over from a Linux machine's host made one notification. The window stayed behind, and the document waited in a tab.
- **Print to PDF.** A sample report with an alert, a table, inline and block math, a Mermaid diagram, code, a local image, and a web image printed through File → Print… → Save as PDF. Everything was drawn in the PDF.
- **Export as HTML.** The same report, exported through the native Save dialog and opened in Safari, drew as it does in Sidelit.
- **Links from a document on another machine, through a real Rex connection.** Four links opened: one in the same folder, one in another folder, a text file in a hidden folder, and a web page. The second and third each asked first in the native confirmation.
- **A request to Claude Code on another machine, through its hook.** An Explain was sent to Claude Code running in a Rex tab on that machine. The hook took it, the turn ran, and the answer came back beside the passage. The owner could not tell the listed sessions apart, and a request meant for the bb thread they were in went to another session. The first part of the fix, folders and turn times in the picker, is in 1.0 (SID-122).
- **Switching to Nightly.** Settings → Updates → Nightly → Check for Updates… installed the nightly over 0.12.32.
- **The Dock icon** in light and dark.

Not checked by hand: a Claude Code session on the Mac itself, SSH machines, and printing to paper.

## Requests through Codex hooks (SID-39, 2026-12-12 UTC)

Stopped at the [delivery check](docs/codex-hooks-findings.md). Real Codex CLI 0.177.3 on Linux, with a temporary home, test hooks and a loopback stand-in for the model. An asynchronous `Stop` exiting 2 left the terminal idle. A synchronous one held for three seconds let the person type a draft and continued under the same turn id, with no second `UserPromptSubmit`. A regular new turn did give the submission and `Stop` the same ids and the latter the answer.

Both `codex queue` and the app server reached an idle terminal without typing. They also ran prompts after the terminal closed. A fresh client saw the thread still loaded and idle two seconds after a clean exit and started a turn. Two messages queued for an unloaded thread ran on resume. There is no Codex request hook in Sidelit. The Mac and its default daemon remain untested.

## Updating from 0.9.1 and from 0.10.0, with packaged apps on a Mac (SID-57, 2026-12-12)

Run on slarti (Apple M2 Pro, macOS 27.2.1) with `scripts/upgrade-smoke.py` and three ad-hoc signed `desktop-test` bundles that share one identifier, `app.sidelit.upgrade-check`, so they share one profile: the app's data folder and its WebKit storage. The old two are built from worktrees at `v0.9.1` and `v0.10.0`, and the current one from `main` at 0.12.32. Each run clears that profile once. The old app then sets the theme to Stillwater, the text to 17px, recovery off, and, in 0.10.0, Full Width. It saves an Explain note on a paragraph, and the document changes on disk so a change is marked. Then it quits. The current app opens the same document on the same profile and must show all of it: the preferences in storage and on the page, recovery still off (today's default is on, so a lost choice would show), the one change mark, and the note with its quote and words in Notes. After it quits, `review/notes.json` and the review baseline must read exactly as the old app left them.

Both passed: 0.9.1 → 0.12.32 on the first run, and 0.10.0 → 0.12.32 on the second. The first try at 0.10.0 stopped at its first step, before anything was saved, because one WebDriver request timed out while the window loaded and the script's wait did not ask again after a timeout. It asks again now. The focus guard was on for every launch.

This stands in for an update: the same data read by the next version, in the packaged app. The updater's own replacement of the bundle is `updater-smoke.py`'s check (last run on 0.12.30). Not checked here: restoring a saved draft from an old version's recovery checkpoint, which `tests/fixtures/compat/` covers in CI, and Undo history, which is never kept.

## Plans, requests, remote reading, history, Export and Print in WKWebView (2026-12-12 UTC)

All five checks below passed on slarti against the v0.12.32 `Sidelit Feature Check.app` bundle built with `desktop-test`. They ran one at a time on port 4445. Each reported `focusStolen` 0 and `visibleWindows` 0. The scripts send the events the native menus send and leave agent setup alone.

- `hook-smoke.py` ran the bundle's own `hook claude-code` for four `PermissionRequest` events. Approve returned allow with the exact input. Send back returned deny with the whole review, including the note, and the private staged plan folder disappeared. Dismiss exited 0 with empty stdout and the dismissal reason on stderr. For the last review the script paused the hook, clicked Approve, waited for Sending, changed the file, then resumed the hook. It printed only the fixed warning on stderr. This checks the plan hook and the local review socket with synthetic events.
- `claude-smoke.py` played Claude Code on this Mac. The window listed the session started by `SessionStart`. Explain and a one-note batch each made the waiting hook exit 2 with exactly the prompt on stderr. After `UserPromptSubmit` and `Stop` the window showed “Turn ended, not checked” and the Explain answer. `SessionEnd` retired the waiter. The release hook used the Mac's private registry. No live Claude Code, settings installation, or request to a session on another machine was exercised.
- `remote-smoke.py` listed one machine in Open on Another Machine. A stand-in `rex` ran the app's commands locally against the real v0.12.32 macOS `sidelit-host`, built from `host/`, and reported the host's loopback port as the forward. The window opened a waiting Markdown file read only, drew its PNG, refreshed after an edit on disk, and opened a second file handed over with `sidelit -- doc.md` while connected. Forget stopped the forward. This leaves a real Rex connection and the native confirmation for a new path to check.
- `feedback-smoke.py` gave its fixture Pi an answer and left another turn going. After a process restart with recovery off, Requests showed the saved quote and answer and marked the unfinished turn “Closed before it ended”. The restored rows offered no delivery controls. During inspection and two polls the store made no status, answer, change-list, or send calls. The history write and read were real.
- `desktop-smoke.py` used the Save As simulation pattern. Python wrote the HTML the app generated from an unsaved draft. Its bytes began with Rust's `EXPORT_PREFIX`, its image and fonts were inline, and WKWebView drew the image and loaded one embedded WOFF2 font in a scriptless frame with no external loads. At `api.printPage()`, the hidden `#sidelit-print` held the same page. Both Rust commands open native dialogs even in `desktop-test`, so the native Save dialog and export write, `print_page`, the system print dialog, and paper or PDF output remain unchecked.

Three additional runs on slarti interrupted the scripts while the app or hook was still waiting. A stopped Claude Code waiter exited cleanly and its entry, turns file, lock and socket were gone. Interrupting a paused plan review removed the temporary folder holding its socket and handoff receipt. After a failure with the first remote document open, the host stopped and the next launch had no `smoke-mac` in its remembered machines.

SSH machines and the arrival notification are outside these checks. A `desktop-test` build never reads or writes `integrations/ssh-machines` and never posts the notification.

## 0.12.32 on a Mac: the smoke scripts and the benchmarks (2026-12-12)

Run on slarti (Apple M2 Pro, macOS 27.2.1) against a `desktop-test` bundle built from v0.12.32 (`Sidelit Feature Check.app`, ad-hoc signed), one script at a time, with the focus guard on. `desktop-smoke.py`, `feedback-smoke.py`, and `review-smoke.py` passed on their first run. `companion-smoke.py` failed at the development server: it turned **Toolbar: Dev Server** on by sending the switch's menu action, which toggles, and the test app's window storage still held the switch on from the run on 0.12.29, so it turned it off. The script now sends the action only when the button is not there, as `review-smoke.py` does for Notes, and then passed all thirteen of its checks with the real Pi runtime. Every run: `focusStolen` 0, no visible window. `updater-smoke.py` was not run again; its last pass was on 0.12.30. The benchmarks ran on the same machine afterwards, with nothing else of Sidelit's running; the numbers are in `docs/performance.md`.

Not checked: the title bar's color (SID-63). `screencapture` from a Rex pane on slarti fails ("could not create image from display") without Screen Recording permission, which only a person at that Mac can grant, and the WebDriver screenshot is the page alone, not the native frame behind it.

## The packaged-app smoke scripts, run on a Mac for the first time (SID-10, 2026-12-10)

Run on slarti (macOS 27.2.1, arm64) against a `desktop-test` bundle built from v0.12.28 (ad-hoc signed, `Sidelit Feature Check.app`), one script at a time, with the focus guard on: `desktop-smoke.py`, `feedback-smoke.py`, and `review-smoke.py` pass, each with `focusStolen` 0 and no visible window. None had ever passed before. They had been written against labels and selectors that moved in the quieter interface, and had not been run since 2026-12-03. What was wrong was the scripts, not the app:

- A failed run left a recovery checkpoint in the test app's own data folder, and recovery is on by default now, so the next start asked to restore it and held every action behind that dialog. Each script now clears the test bundle's `recovery` and `history` folders first (`fresh_profile` in `scripts/desktop_app.py`; it refuses any identifier but a test bundle's). `review-smoke.py` turns recovery off at the start because it restarts the app several times; recovery is checked in `desktop-smoke.py`, which now expects it already on.
- `focus_guard.py` read `lsappinfo` as macOS used to print it. On macOS 27 it printed a block (`bundleID="…"`, `pid = N`), so the check for the app being frontmost could never match, and the visible-window check stopped on a parse error. It reads both forms now, so the guard sees a real front app (`test_desktop_app.py` holds the parsing).
- Stale checks: the sun icon on the theme control (gone from the toolbar; removed, nothing replaces it); raw HTML in Read is drawn for the part `html-allow.ts` allows, so the check is for no script, no handler, and no image with a source; the user guide no longer holds `$HOME` and `$PWD`, so the dollar-sign check looks for `$XDG_CACHE_HOME` in inline code; the Save As failure's text is under the message's Details; a whole-document request names its file in the composer's heading; `Requests` appears only once a request has an outcome; the Notes session line has to be waited for before it is clicked; the request panel's delivery controls are measured apart from Notes'.
- `feedback-smoke.py` could no longer answer receipts through `api.feedbackStatus`: `Requests` keeps the functions it was built with. The script now finds the store through React, as `desktop-smoke.py` finds Monaco, and answers status, changes, and answer there.

The same three ran again that day against a bundle built from 0.12.29 (`Sidelit 0.12.29`, which has Settings): `desktop-smoke.py` and `feedback-smoke.py` passed; `review-smoke.py` stopped once near its end, when the WebDriver server answered one read with a 500 just after the app restarted, and passed when run again. That read now waits and asks again.

`updater-smoke.py` ran on 2026-12-11 against 0.12.30, with a disposable key and a local feed, and passed: a missing feed, Cancel keeping the draft, a signed version mismatch and a corrupt archive refused, a failed install keeping the discarded draft, Save before install, the real bundle replaced, launch through a symlinked command, restart after that command's path was deleted, and no update to the same version; `focusStolen` 0. Its first run, on 0.12.29, timed out because it asked for an update every second and the overlapping checks stacked failures over the result; each ask now has time to finish.

`companion-smoke.py` ran on 2026-12-11 against the 0.12.29 test bundle, after Pi 1.7.0 was installed on slarti with Homebrew at the owner's word, and passed on its first run: the real Pi runtime with the offline fixture model and its own temporary agent folder, and all thirteen of its checks (the sandbox's script opt-in, no IPC or parent access, assets and their watcher, scroll restoration, selection, a busy Pi's follow-up and acknowledgment, a live agent edit refreshing at the reading position, real MDX, and the development bridge); `focusStolen` 0. With it, all five packaged-app smoke scripts pass on a Mac.

## Claude Code on another machine, through the Sidelit host (SID-107)

Built on 2026-12-10 on arthur, headless Linux. One real Claude Code session on Linux has run the host's hook, from the entries `sidelit-host setup --claude-requests` wrote, with a stand-in speaking for the app (the real run below). Nothing of it has run on a Mac, in the packaged app, or in WKWebView, and nothing against a real remote machine through Rex. Otherwise the hook and the host ran as the real `sidelit-host` binary in private folders, with a stand-in process where Claude Code would be; the app's Rust ran against that binary with the real waiter, and against scripted stand-in hosts on loopback; the window ran only on the mocked backend in headless Chromium.

**A real run**, 2026-12-10 on arthur, made after the builder's: Claude Code 2.1.341 with Haiku, logged in as usual, interactive in a private tmux server, in a scratch project whose trust question was answered there. The debug `sidelit-host` of this branch, copied to a private folder, ran `setup --claude-requests` into a private configuration folder, and Claude Code was given that file only through `--settings` (its own settings were not changed). The hooks' folder was private too (`SIDELIT_TEST_CLAUDE_FOLDER`). A stand-in for the app spoke the protocol to `sidelit-host serve --stdio` with the scratch project as its root.

- `SessionStart` armed a waiter: folder 0700; entry, turns file, lock, and socket 0600; the entry said `answers` and `batches`.
- `hello` listed `claudeRequests`. `claudeSessions` for the report listed one session, not busy, with the project's folder.
- An Explain: `claudeSend` answered `taken`. Claude Code showed "Stop hook feedback" and started a turn by itself. `claudeStatus` went `started`, then `settled` (revision `ended.1.…`) after 3 seconds. `claudeAnswer` gave Claude Code's two sentences, the same words as in its terminal. Nothing was edited.
- A second request 1.5 seconds after the first, while the turn was open: `claude_working`. The first sent again: `claude_already`. Neither reached Claude Code.
- A Change, through a host started afresh: `taken`, `started`, `settled` after 4.5 seconds. Claude Code changed the one word asked for and nothing else. `claudeAnswer` for it: `claude_not_from_here` (a Change has none).
- That fresh host knew nothing of the Explain the earlier one had sent (`claude_not_from_here` for its status and its answer): a host keeps what it sent in memory only. The turns file recorded the Explain as `final` once the Change's turn ended.
- No prompt or answer text was in the hooks' folder, the host's state or runtime folders, or its home. The host's standard error was empty in both runs.
- `/exit` removed the entry and the socket. `/tmp/sidelit-claude-1001` never existed.

**The same run again, after the review's fixes**, on the final code, with one host for the whole run: the Explain was `taken`, `started`, and `settled` after 3 seconds, and its answer came back; a second request while the turn was open was `claude_working`, and the first sent again `claude_already`; the Change was taken and made the one-word change. After the Change's turn ended, `claudeStatus` for the Explain said `final`, and the host still gave its answer. No prompt or answer text was on disk, and the host's standard error was empty.

This shows a real Claude Code reading the entries `sidelit-host setup` wrote, running the host's hook, and starting a turn from its exit 2. It does not show the app: the stand-in spoke for it.

**What I decided, none of it confirmed by the owner.**

- The capability is `claudeRequests`, listed in `hello` by a host that can pass requests to Claude Code. The messages are `claudeSessions`, `claudeSend`, `claudeStatus`, and `claudeAnswer`, within protocol 1. The app lists no capability of its own for this: the host answers only what it is asked.
- **The app asks; the host does not push.** The window already follows a request in a 1.5-second loop, and follows a Pi request on another machine by asking through the host. The same loop asks `claudeStatus`: each tick until the turn ends, each fourth tick (about 6 seconds) while a settled request is not final, and it stops at final. A push would have the host keep a watch on every followed request for every connected app and arm it again after each reconnect, and the app would still have to ask once after a reconnect to learn what it missed; asking is one short line each way and a read of one small file on the host. Invariant 24's rule is kept as it is: the revision moves when the request's record does, the window asks for the answer again only then, and following stops at final. While the machine is away the request keeps what it shows and is asked again (`Unfollowed` with `later`), never marked lost for that.
- What moved into shared modules: `src-tauri/src/claude_sessions.rs` is everything of `claude.rs` that lists, sends, follows, and takes an answer (with its fixed sentences), compiled into both crates with `#[path]`, and `agent_types.rs` the three shapes it returns (`AgentTarget`, `DeliveryAck`, `Answer`), which `agents.rs` re-exports. `claude.rs` keeps the Tauri commands, the grants, and the Notes batch. No behaviour of the Mac app changed: its 40 `claude` tests pass unchanged. `hooks::Takes`, which told the host's hook to ignore the five events, is gone, since both programs now take them.
- The host answers in codes, never sentences (`host/src/claude.rs`, one table from the shared sentences to codes, and a test that fails when a sentence has none). The app says each code in fixed words of its own, naming "that machine" and "there", and takes a code it does not know as a request that may have been taken.
- The host keeps what it sent in memory only, as the app does on a Mac: the last hundred requests, and the answers it took from a hook before sending the next request through it. So after `sidelit-host stop` or an update there, a request sent before can no longer be followed, and the window says so in a fixed sentence.
- With requests off on that machine nothing is listed and nothing is said, as on a Mac. The one place the window names the switch is the sentence it already shows when nothing on that machine can take a request, which now ends: "Claude Code running on MACHINE in a folder that holds it can take it too, in any terminal, once you have run sidelit-host setup --claude-requests there." It is words, not a button, and the app has no message that could change settings there.
- `sidelit-host setup --claude-requests` and `--claude-hook` are separate choices, refused together. When a host of another version is running, the result's notes say so and name `sidelit-host stop`, since only a host from this version on passes requests.
- A debug build of either program takes the hooks' folder from `SIDELIT_TEST_CLAUDE_FOLDER` (as the host already takes Pi's registry from `SIDELIT_TEST_PI_REGISTRY`), so the tests that run the real binary never touch `/tmp/sidelit-claude-UID`. A release build does not read it.
- Requests go only about Markdown there, as for Pi there. Notes do not go to Claude Code on another machine.

**Tests, each of which fails without its change.**

- `host/src/claude/tests.rs` (4): listing for a served document (a session whose folder holds it, one whose folder does not, one a newer Sidelit made, one with a turn open, a code file and a path outside the root refused); nothing said of an unusable folder while requests are off there; one request once by the listed id, each refusal of a prompt (too long, a marker, control characters, not the request's own), followed to final, with the answer cut and flagged, a Change with none, and the hooks' folder holding no prompt or answer text; and every sentence having a code.
- `host/tests/host.rs`: `a_request_reaches_claude_code_here_through_the_hosts_hook_and_is_followed_to_its_answer` runs the real binary as the hook for all five events, by both of its names, and as the host, with a stand-in app on its connection: an Explain to its answer, a refusal while a turn is open, a Change, the same request refused a second time, a failed turn, final, the session's end, a session no person is at and a subagent's event doing nothing, a client that never asks hearing nothing, no state file and nothing new in the served folder, and the host's standard error empty. `setup_turns_requests_to_claude_code_on_only_when_asked_and_doctor_says_so` runs setup and doctor in a private home: plain setup adds nothing, `--claude-requests` adds the five entries, doctor says on, `--remove` gives the file back byte for byte. `the_commands_print_and_return_what_compatibility_md_says` holds doctor's `claudeRequests` to the page.
- `src-tauri/src/remote/claude/tests.rs` (4): a scripted host (listing, one send by the listed id, a local document and another machine's refused, the reply and the answer bounded again, an answer asked only for an Explain or Review sent to that session); only a refusal this Sidelit knows says nothing was sent; a host from before this is asked nothing and lists nothing; and one request through the real host to the real waiter and back with its answer.
- `tests/remote-claude.test.ts` (13) and `browser/remote-claude.spec.ts` (8): the picker lists Claude Code there beside Pi there and never this Mac's; a send, its states, and the answer as text; requests off there and an older host list nothing; Notes offers no Claude Code on another machine; and an `afterEach` that fails on any local command called with the remote identity.

**A run with a stand-in for Claude Code**, 2026-12-10 on arthur: the debug build of the host copied to a private folder; private `HOME`, `CLAUDE_CONFIG_DIR`, `XDG_RUNTIME_DIR`, and `XDG_STATE_HOME`; the hooks' folder private too, through `SIDELIT_TEST_CLAUDE_FOLDER`; a `sleep` process where Claude Code would be; each hook run by `/bin/sh -c` with exactly the command setup wrote into the settings, and the events' JSON as Claude Code's documentation gives it; a script speaking the host protocol to `serve --stdio`. It shows the build's own parts working together outside the test harness, and nothing about Claude Code.

- `doctor` before: plan hook off, requests off. Plain `setup` left the settings file as it was. `setup --claude-requests` exited 0 with "Claude Code requests: added; Claude Code sessions started from now on can take requests from Sidelit", and the settings held the five events, each running `'…/bin/sidelit-host' hook claude-code`. `doctor`: "Claude Code requests: on".
- After `SessionStart`: the entry held `answers`, `batches`, `folder`, `oldest`, `pid`, `sessionId`, `socketPath`, `v`, and `waiter`, and nothing else. `hello` listed `piRequests`, `piAnswers`, `reviews`, `textFiles`, `claudeRequests`. `claudeSessions` for a document in the project gave one session: `label` "Claude Code", `busy` false, `answers` true, `projectRoot` the project.
- Explain: `claudeSend` answered `{"delivery":"hook","id":"e1","status":"taken"}`; the waiter exited 2 with nothing on standard output and exactly the prompt on standard error. `claudeStatus`: `taken`; after `UserPromptSubmit`, `started`. A second request sent while that turn was open: `claude_working`. After `Stop`: `settled`, `final` false. `claudeAnswer`: `answered`, with the text the `Stop` event carried.
- Change: taken, and the next waiter exited 2 with exactly its prompt. `claudeAnswer` for it: `claude_not_from_here`. The same request sent again: `claude_already`. After the next turn's `Stop`, the Explain was `settled` with `final` true and its answer was still given.
- The hooks' folder was 0700 and its entry, turns file, lock, and socket 0600; no file in it held a word of a prompt or an answer. After `SessionEnd` (exit 0, silent), `claudeSessions` gave none. The host's standard error was empty, its state folder empty, and the served folder as it was. `setup --claude-requests --remove` gave the settings back byte for byte, and `doctor` said off.
- The run's folder was removed. `/tmp/sidelit-claude-1001` did not exist before or after, and the host that was already running on this machine was not asked, signalled, or stopped.

**After review**, 2026-12-10. An independent review of the branch found seven things, all low, and tests it missed. Each is changed on the branch with a test that fails without it.

- Following cost a `rex hosts` subprocess for every look, and never slowed for a machine that was gone. A look now goes on the live link to that machine's host, and Rex is asked whether it still lists the machine only when no link is live (`reachable` in `remote/mod.rs`; the Pi route's status the same way, its answer left as it was, since it is asked once when a turn ends). After 13 looks in a row that could not reach the machine, about 20 seconds, the window asks every fourth tick and says "Sidelit cannot ask MACHINE about this request now. It will ask again when MACHINE is back.", until one look succeeds; it never says the request was not taken. A settled request is still followed to final, at the fourth-tick pace. `a_look_at_a_request_asks_rex_nothing_while_its_link_is_live`, the Pi route's status in `a_request_about_a_remote_document_reaches_only_a_pi_session_on_its_machine`, three tests in `tests/remote-claude.test.ts`, one in `tests/feedback.test.tsx`, and one in `browser/remote-claude.spec.ts` on fake timers.
- An ask for the answer that came while one was on its way was dropped, so the older message could stay. It is remembered and made once when the first returns. Tested for this Mac's route and another machine's, in `tests/remote-claude.test.ts` and, with held replies, in `browser/claude.spec.ts` and `browser/remote-claude.spec.ts`.
- The empty picker named `sidelit-host setup --claude-requests` to a host that might refuse it. Rust now says with the connected state whether the host listed `claudeRequests`, and for one that did not the composer says "Claude Code in any terminal on MACHINE needs a newer Sidelit host there. Run the install line there again, then sidelit-host stop there; Sidelit starts the new host when it reconnects." Both cases in `tests/feedback.test.tsx` and `browser/remote-claude.spec.ts`.
- The hooks' folder in `/tmp` on Linux. When it is another user's, doctor, Set Up Agents, and the picker say to ask its owner or an administrator to remove it (`claude_folder_others` from a host). And a waiter, which already wakes every second, touches its own entry, turns file, lock, socket, and folder about every 12 hours without following a link, so the system's tidying of temporary folders does not take them; this is in the shared `claude_link.rs`, so it holds on a Mac too. `the_folder_holds_every_socket_path_and_is_said_unusable_when_not_ours`, `a_waiting_hook_keeps_its_files_times_fresh_without_following_a_link`, and `with_requests_off_here_a_folder_that_cannot_be_used_is_not_spoken_of` (the host's). No test waits 12 hours: the test sets the interval to zero. That the times survive a real `systemd-tmpfiles` or macOS clean was not watched.
- `sidelit-host doctor` said "setup mends them" of entries plain `sidelit-host setup` never touches; it names `sidelit-host setup --claude-requests`. And `--claude-requests --remove`, in the host and the app, took out another copy's entries: it now takes out only those that run this program (links resolved) and setup's own whose program is gone, and with only another existing copy's there changes nothing and names that copy's path. No test held the app to the old behaviour, so the rule is the same in both programs; Set Up Agents keeps its Turn Off button and shows Rust's sentence. The plan hook's removal is unchanged. `removing_requests_takes_out_this_copys_entries_and_never_another_copys_that_is_there`, `the_hosts_remove_leaves_another_copys_requests_and_doctor_names_the_command_that_mends`, and a case in `browser/setup.spec.ts`.
- `docs/host-protocol.md` said a host sends a request id at most once; it now says for as long as the host remembers it (its last hundred sends, until it stops), and that the app never replays a request.
- `host/src/main.rs`'s comment said the hook never exits 2.
- Tests the review missed, in the host's end-to-end test: a second app sending a request id the first sent gets `claude_already`; a link to the document and a file that is not Markdown are refused in `claudeSessions` and `claudeSend`. The tests' folder for the hooks is now `/tmp/sl-NAME`, removed with each test's place, so a socket's path has room under a Mac's 103 bytes; that it does on a Mac is for CI to show.

**Checks**, each run alone on arthur after the review's changes: `pnpm check` clean; unit 86 files, 1121 tests; browser 400 passed; views 156 passed; `src-tauri` fmt and clippy clean, 303 passed, 4 ignored, and the example's 4; `host` fmt and clippy clean, and clippy for `aarch64-apple-darwin` clean, 98 unit and 57 with the real binary; `scripts/test-install-host.py` all cases passed. `hooks::tests::a_sweep_keeps_a_locked_copy_however_old` failed once in a run of the hooks tests alone while these changes were being made, the known flake, and passed in the full run.

**Not verified.**

- With a real Claude Code, only the real run above shows anything: on Linux, a session set up by `sidelit-host setup --claude-requests` ran the host's hook on its events and started a turn from the waiter's exit 2, with a stand-in speaking the protocol where the app would. The app itself has not sent a request to a real Claude Code through a host, and that run was made before the review's changes.
- Anything on a Mac: both crates' tests there (CI runs them), the packaged app, WKWebView, and a Mac as the other machine, where the hooks' folder comes from `confstr`.
- A real machine through Rex: the app's link to a real host carrying these messages, a machine going away and coming back while a request is followed, and an installed host from 0.12.21 still running when a newer app connects (a scripted host without the capability stands in for it).
- The paces over a real link: about 6 seconds for a settled request, and about 20 seconds before the window says a machine cannot be asked, are from the loop's arithmetic and the tests, not from a watch on a real machine.
- The 12-hour refresh against a real clean of temporary files, and a folder in `/tmp` that really is another user's (the test uses `/`, which is root's).

## Code and text files from another machine (SID-100)

Built on 2026-12-10 on arthur, headless Linux. Nothing of it has run on a Mac, in the packaged app, or in WKWebView, and nothing against a real remote machine through Rex: the host ran as its real binary in the tests' private folders, the app's Rust ran against that binary and against scripted stand-in hosts on loopback, and the window ran only on the mocked backend in headless Chromium.

**The rule, as decided.** The app's rule is the boundary, as it is for images. A code or other text file on another machine (any name that is not Markdown, HTML, or MDX) opens only when an agent there handed it over (`openRequest`, or the person taking it from the list of documents waiting), or when a Markdown document open from that machine links to it and it is in that document's folder or below, or in a folder the person granted there; checked before the host is asked and again on the canonical path it returns. Listing is as it was: folders and Markdown, and the native confirmation opens Markdown only. The host refusing known stores of keys is a second line.

**What I decided, none of it confirmed by the owner.**

- The capability is `textFiles`, listed in `hello` by a host that serves such files and by an app that shows them. No new message: `open`, `read`, `watch`, `openRequest`, and the waiting list carry the new paths.
- The stores the host withholds (code `withheld`), by name alone, ASCII case ignored, on the resolved path: any part `.ssh`, `.gnupg`, `.aws`, `.kube`, `.docker`; a file `.netrc`, `.git-credentials`, `.env`, `.env.*`, `*.pem`, `*.key`; and an SSH private key (`id_*` with no extension, or `id_rsa*`, `id_dsa*`, `id_ecdsa*`, `id_ed25519*`, never `*.pub`). Markdown is served wherever it lies, as before, so an older app sees no change.
- HTML and MDX from another machine are refused, not shown as text: they are pages on the Mac, there is no preview of one from a machine yet, and one name should not mean a page here and source text there. The command says "HTML and MDX files do not open from this machine; Markdown, code, and text files do" (exit 2), the host answers `not_supported`, and the window refuses a link to one itself.
- An app from before this is served, sent, and listed Markdown only, exactly as before: it is never sent a code file's `openRequest` (it would answer `refused`), and an entry for one is not on the list it is given, nor can it `take` it. With apps connected and none that lists `textFiles`, the command exits 1 with "the connected Sidelit app is too old to open code and text files from this machine; nothing was opened or kept", and nothing is kept, since no connected app could ever list it.
- With no app connected, a code file is kept on the list like a Markdown one (same entry shape, `waiting.json` stays version 1) and listed later only to an app that lists `textFiles`.
- The host reads a code or text file before it sends or keeps the request, so the agent is told at once of one that is not UTF-8 or is past 16 MiB (exit 2), rather than the person finding out.
- A link to any other file from a remote Markdown document (a picture, a name with no extension) now goes to Rust, which decides; before, the window refused it with "Only links to Markdown…". A picture is answered by the host as not UTF-8, and the window says "Sidelit could not open that file on MACHINE." with the host's sentence under Details. Only Rust's two sentences (outside the folders, host too old) are said as they are.
- Save As… is off for a remote code file, as it is for a local one, although it is on for remote Markdown.
- Docs name the versions from before this as "0.12.20 or earlier"; no version was bumped.

**Tests.**

- Host, unit (`host/src/paths.rs`): `a_code_or_text_file_is_served_only_to_a_client_that_takes_them`, `secret_stores_are_withheld_by_name`, `a_secret_store_is_refused_for_text_and_markdown_is_as_before`.
- Host, the real binary (`host/tests/host.rs`): `a_code_file_is_served_watched_and_refreshed_for_a_client_that_takes_them` (open, read, watch, `changed`; `not_supported` for a client that does not list the capability, and for HTML and MDX for one that does; `withheld`, `not_text`, `too_large`; `list` unchanged); `a_code_file_goes_only_to_an_app_that_takes_them_and_waits_only_for_one` (the older app is sent nothing and the command exits 1 with its sentence, nothing in the waiting file; with no app the file is kept, the older client's list and `take` do not have it, the newer client's do); `command_hands_the_request_to_the_app` drives the real `sidelit --find … -- src/server.rs` against a stand-in app that lists `textFiles`; `command_refuses_what_it_cannot_open_without_naming_it` holds each new sentence and exit code; `the_skill_quotes_the_commands_own_messages` holds the skill to them.
- App, Rust (`src-tauri/src/remote/tests.rs`, against the real host binary and scripted hosts; `link/tests.rs`): `a_code_file_an_agent_hands_over_opens_reads_and_is_watched` (the real command hands it over; it is read and watched; no Pi target for it; the file beside it stays closed, also after its folder is granted; `remote_choose`'s check refuses a code file; a page is refused whatever the host says); `a_linked_code_file_opens_only_under_the_images_folder_rule` (in the folder and below, with the line and query dropped; outside both refused; into a granted folder allowed, by the link or by a link on that machine; out of the root; a page, Markdown, and anything off the machine; the host's own refusals in the app's words; and no link from a code file, a local path, another machine's document, or a closed one); `a_host_without_the_capability_hands_over_and_serves_markdown_only` (the stand-in older host is asked for no code file, and one it names in an `openRequest` or on its list is refused); `a_linked_file_is_checked_before_the_host_is_asked_and_after_it_answers` (a host that answers with a canonical path outside the folder, of another kind, with a wrong hash, or past the bound grants nothing); `a_code_file_is_taken_only_from_a_host_that_serves_them`.
- Window, unit (`tests/remote-text.test.ts`, 14 tests): the kind by name for a remote identity; Source only and read only in the store; no edit, no Save; never in a checkpoint, a restored session, or a saved baseline; the reasons for Read, Edit, Save, Save As, and requests, whatever Pi session is there; no Request, Inspect, or Save button; `#L42`; every local command refusing the identity with nothing invoked; the link kinds; `remoteLinked` refusing a local document; and the two sentences held to `remote/mod.rs`. The kind-by-name test and the store's gates pass without this change (they were already true of any name and any remote identity); they are there to keep them so. `tests/remote.test.ts` has the changed link expectations.
- Browser (`browser/remote-text.spec.ts`, 7 tests, on fake machines extended in `mock.ts` with `remote_linked`, the per-file grant, and a host from before text files): a code file handed over opens in Source at the passage, read only, highlighted, with every route to an edit, a save, or a request doing nothing; a change there is marked in memory only; a link from a report to `src/server.rs#L42` opens at line 42 with one `remote_linked` call and no question; a link outside the folder says its sentence and grants nothing; a link to a page is refused without asking Rust; the older host says its sentence; a code file waiting is listed, taken, and then listed as open. After each test: no local command was called with a remote identity (recovery is on in that spec, so a checkpoint, a baseline, a note, and a request to this Mac's Pi are each one), nothing was written, and no Pi session or pane was asked about the code file. The view "code file on another machine" is new in `browser/views/views.ts` and passes the machine checks in all four settings, with nothing added to `views/known.ts`.

I did not run each test against the code from before its change. What I saw fail on the way: the host's `hello` expectation and the skill's quoted sentences before they were updated, the two browser tests of the link sentences before the window said them as they are, and the older `remoteLink` expectations.

**Checks**, each run alone on arthur at the branch's last code commit:

- `pnpm check`: clean.
- `NODE_OPTIONS=--no-experimental-webstorage pnpm test`: 85 files, 1095 tests passed.
- `BROWSER_PORT=5253 pnpm test:browser`: 383 passed. `BROWSER_PORT=5253 pnpm test:views`: 156 passed.
- `src-tauri`: `cargo fmt --check` clean; `cargo clippy --all-targets --locked -- -D warnings` clean; `cargo test`: 293 passed, 4 ignored, and the example's 4.
- `host`: `cargo fmt --check` clean; `cargo clippy --all-targets --locked -- -D warnings` clean; `cargo test --locked`: 92 unit and 55 with the real binary passed.
- `python3 scripts/test-install-host.py`: all cases passed.

**Not verified.** Anything on a Mac: both crates' tests there (CI runs them), the packaged app, WKWebView, and Monaco's drawing of a remote file in it. A real machine through Rex: the app starting a real host with the capability, a real agent's `sidelit -- main.rs`, and a real older app or older host on the other side (each older side is a stand-in in the tests: a client that lists no `textFiles`, a scripted host that lists none). An installed host from 0.12.20 still running when a new command reaches it: read from the code (`not_supported` becomes "the Sidelit host cannot open this file"), not run. No picture of the window in WebKitGTK was taken. Nothing of mine was left running: the tests stop their own hosts, and I started no other.

**After review**, the same day. An independent review of the branch found no way past the Rust boundary, and six things to fix. All six are fixed on the branch (`a63db51` the host, `7aa118c` the app and the window, then the install script and these documents), with the tests the review found missing.

1. *The remedy for an older host was wrong.* It said to run the install line again; a host that is already running keeps its version, and the app starts one only when none answers. Read again in `ThroughRex::reach` and `Link::supervise`: when the host ends, the link retries, `sidelit-host listening` finds none, and the app starts the installed one. So every such sentence now ends "then sidelit-host stop there; Sidelit starts the new host when it reconnects.": `TEXT_TOO_OLD` (was `LINK_TOO_OLD`), the Pi sentences in `remote/pi.rs` (`too_old`, `extension_newer`), the answers sentence (`hostOlder`), and the dialog's words for a host too old to connect to say the same step. The skill, the guides' tables, and `COMPATIBILITY.md` follow, and `install-host.sh`, which already said a running host keeps its old version when it switched a link, now names the command by its full path and says it stops nothing itself (`scripts/test-install-host.py`). `tests/remote-text.test.ts` holds the window's sentences to one ending and to Rust's. Not run against a real machine.
2. *A link to a hidden file opened without a question.* `linked` now asks, through `remote_choose`'s dialog, when a part of the path below every folder that admits it (the document's folder, or one the person allowed) begins with `.`, where the link points or where the host says it leads. It asks after the host resolved the link, as `remote_choose` does, so the question names the canonical path; Cancel returns nothing and the window says nothing; after a yes the document, the folder rule, and the host are checked again. `a_link_to_a_hidden_file_is_the_persons_to_allow`: a hidden part directly, nested, a hidden file's name, a percent-encoded dot, a plain name the host resolves to a hidden place, the answer no, a hidden link that leads outside (refused with no question), the document's own folder being hidden (`~/.claude/plans`, no question), a granted hidden folder, and a yes given after the document was closed. `a_yes_to_a_hidden_file_grants_nothing_on_a_host_that_took_the_label_meanwhile`: the label reaches another host while the question is up, and the person opens the same report there before answering. Decided here: with several folders that admit a path, the question is asked only when each of them leaves a hidden part, since a hidden folder the person allowed by name was their choice.
3. *The host's list of stores was short.* Added as decided, with the three `.env` examples served; `secret_stores_are_withheld_by_name` is one table of every rule, withheld and served, that fails when a list gains a name without a row, and `a_secret_store_is_refused_for_text_and_markdown_is_as_before` puts real files of the new names through the checks `open`, `read`, and `watch` make.
4. *`remote_image` took an open code file as its document.* It takes Markdown only; asked for beside a code file it answers in a fixed sentence and the host is sent no `image` (`a_linked_file_is_checked_before_the_host_is_asked_and_after_it_answers`).
5. *A code file's path went to a host that did not list `textFiles`*, from `open`, `read`, `watch`, and the watches armed again after a reconnect. `link::asked` now gates all four on the connection's own `hello`. `a_code_file_is_not_named_to_a_host_that_comes_back_older` swaps a scripted host for an older one of the same machine and folder while a code file and a report are open and watched: the report's watch is armed again and it reads; the code file is refused in the one sentence by `read`, `watch`, `open`, and a link; nothing the older host was sent names it; and a third host that lists the capability has its watch armed again. In the window the tab keeps its last text, is marked unavailable, and the footer says "The Sidelit host on arthur is too old to read this file. Showing what Sidelit last read." with **Copy Install Line**, until a read succeeds (`browser/remote-text.spec.ts`). It is not shown as lost, because **Open Again** asks about Markdown only and could never bring a code file back.
6. *The window and Rust disagreed on a name.* `formatForPath` lowered with `toLowerCase`, which turns the Kelvin sign into `k`; it now lowers ASCII letters only (`asciiLower`), and `isMarkdownName`'s pattern, which has no `u` flag, already did. Tested with the Kelvin sign, `İ`, `ı`, and `ſ`.

`tests/remote-text.test.ts` now has 17 tests and `browser/remote-text.spec.ts` 10. Also added: percent-encoded and backslash references to `linked` (`%2e%2e`, `.%2e`, `..\`, and `%2f..%2f`, which is refused as not a clean path), against the scripted host and the real one, and in the host's tests that a second `hello` cannot turn on `textFiles`. With the three fixes in Rust taken out together, the four tests of them failed; put back, they passed.

Checks after the review, each run alone on arthur at `7aa118c` with the install script's change: `pnpm check` clean; unit 85 files, 1098 tests; browser 386 passed; views 156 passed; `src-tauri` fmt and clippy clean, 296 passed, 4 ignored, and the example's 4; `host` fmt and clippy clean, 92 unit and 55 with the real binary; `scripts/test-install-host.py` all cases passed. One run of the app crate's tests failed in `hooks::tests::a_sweep_keeps_a_locked_copy_however_old`, which this branch does not touch; it passed alone and in the next full run.

Still not verified: everything in **Not verified** above; the native question for a hidden file, which only the packaged app shows (the tests answer it through the function's own parameter, and the browser's mock answers for it); and `sidelit-host stop` followed by the app starting a newer host, on a real machine.

## Notes to Claude Code through its hook (SID-106)

Built on 2026-12-10 on arthur, headless Linux. Nothing of it has run on a Mac, in the packaged app, or in WKWebView; the Notes panel's side (the picker, the reasons, the receipts, What changed) ran only against the mocked backend in `browser/notes-claude.spec.ts` and the view "Notes, sent to Claude Code" in `browser/views/views.ts`, and in `tests/review-panel.test.tsx` with a mocked `api`.

**Tests.** `claude::tests` sends a batch through the real waiter (`a_batch_of_notes_goes_once_through_the_real_waiter_with_exactly_its_prompt_and_is_followed_to_final`: the exact prompt reaches the hook, once; no answer is held or asked for; the record goes taken, started, ended, and final after a later turn), refuses before anything reaches the session (markers, past 48 KiB with "Send fewer notes at once", a folder that holds only some of the documents, a running turn, and an older waiter, told by its entry having no `batches`), and holds a batch to its notes' documents (never about another machine; an unopened, ungranted one is refused). `the_batch_prompt_the_window_builds_is_the_one_rust_takes` reads `tests/fixtures/claude-notes/`, whose `prompt.txt` `tests/prompt.test.ts` holds identical to both `src/prompt.ts` and the Pi extension's `promptFor`. `review::tests` writes a Claude batch's record as version 2. `tests/review.test.ts` drives the store: attempt saved with its route before sending, notes locked as for Pi, followed until final, a refusal that says nothing was sent taken back, and an uncertain batch never sent again, not even by Retry or after a restart.

**A real run**, Claude Code 2.1.341 with Haiku, interactive in a private tmux server (`tmux -L sid106`), in a scratch project folder under the session's scratchpad, its trust question answered there; the five hook events given only through `--settings` with a temporary file naming a copy of this branch's debug `sidelit` (plus a logging hook beside each), every `CLAUDE*` and `REX_*` variable unset. A stand-in app (a Python script doing what `claude.rs`'s `send_notes` does: read the entry, check the folder holds every note's document, that the entry says `batches`, and that no turn is open, then send once) sent a batch of three notes about `plan.md`, built by `src/prompt.ts`'s `promptFor`: an Explain, a Review, and a Change (1,818 bytes).

- The entry said `"batches": true`; folder 0700, entry, turns file, lock, and socket 0600.
- Before sending: the batch's prompt with `intent` `edit`, and a plain prompt with `intent` `batch`, were each `invalid`, and nothing reached Claude Code.
- The batch: `taken`. Claude Code showed "Stop hook feedback" and started a turn; `UserPromptSubmit` carried the whole batch prompt. The turns file went `started`, then `ended` with `stops: 1` and no holder, after 12 seconds.
- Claude Code answered the Explain and the Review in its terminal without editing, and made the one Change (the last paragraph became one sentence); the rest of the file was unchanged.
- Sent again with the same id: no waiter while the turn ran (its socket was gone), and to the next waiter `duplicate`. `answer` for the batch: `notHeld`.
- `/exit` removed the entry and socket; the turns file and lock, which the next hook would have removed, I removed with the folder. Nothing of the trial was left running. No plan file was written.

One Haiku turn in all.

**Not verified.** A Mac, the packaged app, and the app's own Rust sending to a real Claude Code (the stand-in did the app's part; `claude::tests` runs the app's code against the real waiter). A real waiter from 0.12.19 refusing a batch: the app never sends one, since such a waiter's entry has no `batches`; the old waiter's own `invalid` for `intent` `batch` is read from its code, not run.

**After two reviews.** An independent review of `26f6136..d937c5f` found no way for a batch to reach Claude Code twice and none for a possibly delivered batch to become unsent notes, and five faults the other way: notes never sent ended up locked as possibly delivered, and some words and docs were wrong. The builder's session ended part way through the fixes; the main session finished them. A second review, by Codex, of those fixes then found that the new take-backs rested on the window behaving well (two native calls at once, a send list that forgets after 100, a reply the app did not know counted as a refusal, a `duplicate` later read as not taken, a reused process id). The rule is now Rust's own, and each case has a test:

- **One send per saved record.** `review.rs` tracks the one delivery record for Claude Code first saved since the app started, and only when a read just showed the file held none. `claude_send_notes` claims it before anything else; a second claim, a claim of an earlier run's record, and a claim of one not on disk are refused, and such a send sends nothing and takes nothing back (`review::tests::a_record_for_claude_code_is_claimed_by_one_send_and_taken_back_only_at_its_stage`).
- **A record is taken back only at the stage that proves it,** and the refusal says nothing was sent only once the record is gone from the file: never claimed (`claude_notes_unsent`, for a batch the window saved and then did not send because the save failed or a document changed; `tests/review.test.ts`, "takes back a batch it saved and then never handed to Rust"); refused by the send that claimed it; or proven not taken on Check receipt after that send was over.
- **Proven not taken** means all of: this app is done with the write; the waiter it wrote to still answers on the same socket (a waiter takes one connection at a time in the order they connected, records a request before replying, and ends once it takes one, `claude_link::Waiter::serve`); and the turns file has no record of the batch, within an hour of the write and with fewer than its 20 records, so none can have been let go. Anything else says Sidelit cannot tell (`claude::tests::an_unsure_batch_is_said_not_taken_only_when_the_waiter_it_went_to_proves_it`).
- **Only a refusal this app knows says nothing was sent.** A reply with a status it does not know, or none, is uncertain; `duplicate` marks the request as taken, so it is never later read as not taken (`claude::tests::only_a_refusal_this_app_knows_says_nothing_was_sent`). Whether anything could have reached the session travels as a value beside the sentence (`Refusal.nothingSent`), never read from its words.
- **Words.** After an uncertain send Notes shows Rust's sentence, never one that says to try again. A batch Rust has no record of (after a restart, or past its last 100 sends) is said as that, for one the hook took and for one that was uncertain, never as not having gone. Session files that cannot be read while following say so, with nothing about whether the batch was sent.
- Four doc statements that did not match the code are corrected.

Left as it is: a quit or crash between saving the record and sending cannot be told from a send whose answer was lost, so after a restart such a batch stays an attempt, and **Remove attempted notes**, which removes the notes too, is the way out. The fixes after the second review were not reviewed again.

## The host in the background, without a Rex tab (SID-105)

Built on 2026-12-09 on arthur, headless Linux. Nothing of it has run on a Mac: not the host's `--detach` (`fork`, `setsid`, `getsid`/`getpgid` in its test, and `ps -o tty=` reading `??` there are written for macOS but unrun), and not the app's connect path against a real remote machine.

**Tests.** The host's detached tests run the real binary with a private `XDG_RUNTIME_DIR` and `XDG_STATE_HOME`, and each makes a `Stopper` before its first assertion, which stops the place's hosts by process id (the one its socket names, and any whose command line names the place's own root), passed or not. `a_detached_host_outlives_the_terminal_that_started_it` runs the app's start script, read from `rex.rs`, under a pseudo-terminal of its own (the shell leads the session, the terminal is its controlling one), with the debug build's `SIDELIT_TEST_DETACH_PAUSE_MS` holding the child 800 ms before `setsid`; the shell exits and the test closes the master. With neither the SIGHUP ignore nor the handshake, the host died in every run (three of three); with the ignore and no handshake, the command returned before the pause ended. `a_detached_start_refuses_only_a_host_the_app_can_reach` puts stand-ins on the socket; `two_detached_starts_at_once_leave_one_host` releases two starts through a barrier eight times (without the lock, the first round left two hosts); `stop_ends_only_the_host_on_its_own_socket`; `a_detached_host_closes_what_it_inherited` (before the change, the pipe it inherited never ended). The app's `rex/tests.rs` runs `START` itself under `/bin/sh` against a stand-in `sidelit-host` (exit 0 and 1: one try in the background; exit 2: the old `serve` in the pane; not installed: 127, nothing else tried), and the stand-in `rex` holds the session label, a session named `Sidelit` left untouched, and the closing of an ended host pane but not a live one.

**A real trial**, with the real `rex` on arthur (its local server, which is what `rex --server=arthur` reaches from a Mac) and this branch's debug `sidelit-host`, in sessions of my own (`sid105-trial`, `sid105-trial-old`), made as the app makes its own (`rex new LABEL --window LABEL --json -- true`). The start script, copied from `rex.rs`, ran exactly as the app runs it (`rex run -s SESSION --label sidelit-host --focus=false --json -- sh -c START`), except that `env HOME=… PATH=… XDG_RUNTIME_DIR=… XDG_STATE_HOME=…` came first, so that this branch's binary came before the installed one and the host used a private socket, state folder, and root under the scratch folder. The real host on arthur was not asked, signalled, or touched.

- With this branch's host: `rex run` returned at once. 1.5 seconds later the pane was gone: `rex block call … process` said `block target … not found`, and `rex block ls` listed no blocks. Rex removes a `rex run` pane (without `--keep-open`) whose program has ended, so the pane closes itself and the app's `close_if_ended` finds nothing to close. `sidelit-host listening` with the private environment answered with the port and token; the socket's `status` said `"detached": true` and the pid. `ps`: parent 1, process group and session both its own pid, no terminal (`?`), cgroup `user.slice/user-1001.slice/session-2.scope` (not Rex's). `rex block close` on the pane said not found (exit 3); `rex kill` closed the session (exit 0). Afterwards the host still answered `listening` with the same port and token, 11 seconds after it started. Then I stopped it by its pid with SIGTERM (before `sidelit-host stop` existed); `listening` then exited 1.
- With the installed 0.12.8 host (from before `--detach`), its binary first on `PATH`, another private socket and state folder: it said its usage sentence for `--detach` in the pane, exit 2, and the script `exec`ed `serve --listen 127.0.0.1:0` in the same pane, which stayed, with `process` naming `sidelit-host` as its child; `listening` answered with version 0.12.8. So the app's check finds a live child and leaves that pane. Closing that pane myself ended that host, as a tab always did. I closed the session.
- Left running: nothing of mine. `pgrep -a sidelit-host` afterwards listed only the real host, pid 2547.

**After review**, the same day: the detach sequence ignores SIGHUP before `fork` and waits on a pipe until the child has called `setsid`, bound the socket, and redirected its descriptors; the child closes every descriptor it inherited past standard error but its own; `--detach` refuses only a host that answers `listening`, under a start lock (`host.lock`) it holds for its life; and `sidelit-host stop` replaces `pkill -x sidelit-host` everywhere, since that also ended a waiting plan hook.

A second real trial with that build, as the first (`rex new sid105-trial2 …`, then `rex run … -- env … sh -c START`): `rex run` returned in 64 ms; 1.5 s later `rex block call … process` said the block was not found and `rex block ls` was empty; `rex kill` closed the session (exit 0). The host still answered `listening`; doctor said "It runs in the background, as process 541050, with no terminal or tab. To stop it: sidelit-host stop." Its descriptors were /dev/null on 0 to 2, `host.lock`, the root folder, its two listening sockets, and the connections of my own questions; nothing it inherited. `sidelit-host stop` with the private environment printed "Stopped the Sidelit host, process 541050." and exited 0; the process was gone, `listening` exited 1, and a second `stop` exited 1. Afterwards `pgrep -a sidelit-host` listed only the real host, pid 2547.

**After the second review**, 2026-12-10: a host started with `--detach` writes its process id into `host.lock` once it holds it, and `stop` and `doctor` read it only while the lock is held, so a detached host that a plain `serve` took the socket from is found and stopped (`stop_finds_a_host_in_the_background_the_socket_no_longer_reaches`, real binary: a detached host, a plain `serve` that takes the socket and is stopped by its pid, a new `--detach` that exits 1, doctor's `unreached` line, `stop` exit 0 naming the hidden host's pid, then a `--detach` that starts; without the change it failed at doctor's `unreached`). `stop` waits for the signaled process to be gone (ESRCH, or a zombie), not for the socket to change hands, and says it could not stop process N when the signal is refused (`stop_returns_only_once_the_process_is_gone`: a stand-in that lets go of the socket at once on SIGTERM and ends 1.5 s later; before the change `stop` returned while it still ran). Doctor says "To stop it: sidelit-host stop." for a host that listens but does not answer (unit test). `a_hang_up_before_the_host_leaves_the_group_ends_nothing` sends SIGHUP to the starter's process group in the middle of the debug pause, before the child's `setsid`, and requires exit 0 and an answering host; with the ignore reverted (`SIG_DFL`) it failed three of three, since the terminal test's shell cannot exit while the starter waits. The docs say a detached host that does not answer is never taken over, since it holds the lock, and that `sidelit-host stop` ends it. A refused signal (EPERM) was not provoked in a test: the socket's peer and the lock's process are both checked to be this user's first.

**Left as it is.** The app no longer tidies a session labeled `Sidelit`, so an orphaned forward an earlier app left there stays until that session is closed; closing it closes any forward in it, and the user guide says so. Two of the second review's items are known and left: a connect that could wait on a host whose accept loop is wedged and whose backlog is full (the commands' connects have no timeout of their own; making that happen needs both); and a starter run with descriptors 0 to 2 closed, which Rust's runtime reopens on `/dev/null` before `main`, so the child's `dup2` onto them never lands on a socket or the lock.

**Not verified.** macOS at all (above). Whether a host in the background survives the machine's user session ending: on Linux under systemd it is in the login session's scope, and with `KillUserProcesses=yes` logind would stop it at logout, as it would have stopped a Rex tab's; arthur's Rex server keeps the session alive, and nothing here changes that. The app's connect path through a real Rex to another machine (`real_rex_reaches_a_real_machine` is ignored and was not run). Doctor's new lines were checked by unit test and by hand against a detached host, not against an older host's `status`, which the code reads as having no pid.

## Requests to Claude Code in any terminal, through its hooks (SID-40)

Built on 2026-12-09 on arthur, headless Linux. Nothing of it has run on a Mac, in the packaged app, or in WKWebView; the window's side (the picker, the receipts, the answer, the Set Up Agents row) ran only against the mocked backend in `browser/claude.spec.ts`, `browser/setup.spec.ts`, and a view in `browser/views/views.ts`.

**Finding the route.** Claude Code 2.1.340 (2.1.341 for the later sessions), `claude --model haiku`, interactive in a pseudo-terminal of a private tmux server, in a temporary project folder whose trust question was answered there, hooks given only through `--settings` with a temporary file (its own settings were not changed). The cross-session inbox socket did nothing with a plain line, with or without its auth line; its frame format is not documented, so it is not used. A command hook under `SessionStart` and `Stop` with `async` and `asyncRewake` is the route: when it exits 2, Claude Code starts a turn in the idle session at once with its standard error, shown in the terminal as "Stop hook feedback" and then the answer. The model receives it inside a `<task-notification>` and a `<system-reminder>` that says `Stop hook blocking error from command "Stop": PROMPT` (`"SessionStart:startup"` from the first waiter). `UserPromptSubmit` fires for it with a fresh `prompt_id`, and the turn's `Stop` carries the same `prompt_id` and `last_assistant_message`, the whole answer. Found by trial with a stand-in waiter, before the build:

- A request delivered while a turn runs is folded into that turn: `UserPromptSubmit` fires again with the running turn's `prompt_id`, and the turn's answer mixes both. So the waiter refuses while a turn is open (`working`), and a request recorded inside a running turn is `joined`, with no answer of its own.
- Esc fires no hook at all (no `Stop`, no `StopFailure`), so the turn stays open until the next one starts, which marks the request `interrupted`. Plan mode's `ExitPlanMode` question declined with Esc likewise fires no `Stop`.
- Background task completion runs a `UserPromptSubmit` and `Stop` of its own.
- 23,014 and 97,118 characters were delivered whole, with no cut at 10,000. The bound is Sidelit's own, 48 KiB, as for a pane.
- A waiter timeout of 20 seconds: Claude Code sends SIGTERM, shows nothing, and starts no turn. 2,200,000 did not fire at once. The shipped timeout is 86,400 seconds (a day); a session idle longer than that is listed as not waiting until its next turn ends.
- `/clear`: `SessionEnd` (reason `clear`) for the old session id, then `SessionStart` (source `clear`) with a new id in the same process; the old waiter stays alive unless retired, so a newer waiter retires the older. `--resume`: `SessionStart` (source `resume`) with the same session id. `/exit`: Claude Code sends SIGTERM to its waiters, then runs `SessionEnd` (`prompt_input_exit`). SIGKILL of Claude Code orphans the waiter, which lives on; so each waiter checks every second that its Claude Code (`CLAUDE_PID`) still runs, and the app lists only sessions whose Claude Code runs.
- Text the person was typing stays in Claude Code's input while a request runs.

**The built hook, real runs.** This branch's debug `sidelit`, copied to a folder of its own and named in settings written as `setup --claude-requests` writes them (plus a logging hook beside each, to see the events), with Claude Code 2.1.341 and Haiku, and a stand-in app (a Python script speaking the socket protocol `claude.rs` speaks: list the entries, send, read the turns file, ask for an answer). One session, then a resumed one, then one with a short timeout:

- An Explain to the idle session: `taken`; Claude Code answered in the terminal; the turns file went `taken`, `started`, `ended` with the holder; the answer came back whole from the waiter. Entry, turns file, lock, and socket all 0600 in the 0700 folder; neither file held any text of the request or the answer.
- A Change: taken; Claude Code edited the file; the request ended with no holder (a Change has no answer).
- Two in a row: the second sent as soon as the first's turn ended; both taken and answered. The first answer was gone from the hook once its waiter delivered the second (the stand-in had not asked for it). So the app now takes an answer the waiter holds before sending the next request through it, and keeps it (unit-tested in `claude/tests.rs`; the stand-in does not do this).
- Text typed into the input and not submitted: the request was taken and answered, and the typed text stayed in the input.
- A request while a typed turn ran (150 lines about rivers): `working`, nothing sent. Sent again when the turn ended: taken and answered. (Two typed turns ended in under 3 seconds and took the request after them; that is the same rule.)
- Esc during a request's turn: no hook fired; the request stayed `started` and the turn open, and no waiter was left, so nothing could be sent (the app says the session may be working, asking, or stopped). The next typed turn marked it `interrupted` and armed a waiter again, which took the next request.
- A prompt of exactly 48 KiB (49,152 bytes): taken and delivered whole (the model saw every byte). One byte more: `tooLong`, and nothing reached Claude Code.
- Plan mode: an Explain was taken and answered as usual.
- `/clear`: a new session id in the same process, the old waiter retired, one waiter left; the app names the new session by a new id, so a choice made before says the session changed.
- `/exit`: the waiter was stopped and `SessionEnd` removed the entry and the socket; the turns file and lock stayed until the next hook removed them (it did, on the next start).
- `--resume`: the same session id, a new process, a new entry; it took a request and answered.
- SIGKILL of Claude Code: its waiter ended within a second and removed its socket; the entry stayed, naming a process that is gone, which the app does not list; the next hook removed it.
- A 20-second waiter timeout with the built hook: Claude Code stopped the waiter, which removed its socket and exited with nothing; no turn started, and the session stays listed as not waiting.

- After the hand-over was built (a newer waiter takes over the answers the older holds): an Explain answered, then a turn typed at once, before anything asked for the answer; the typed turn's waiter took the answer over and gave it whole when asked.

**After review.** The same setup, with every `CLAUDE*` and `REX_*` variable of the session the trials were run from unset before starting Claude Code (it had leaked into the first `-p` runs):

- Another `Stop` hook of the person's that blocks once (`{"decision": "block", "reason": …}`), beside Sidelit's, on an Explain's turn: `Stop` fired twice with the same `prompt_id`, `stop_hook_active` true both times (true already on the first, since the turn was itself woken by hook feedback), and no `UserPromptSubmit` between them; the second carried only the last message of the run. A request sent between the two `Stop`s (the blocked turn running a 12-second command): taken by the waiter the first `Stop` armed, then a `UserPromptSubmit` with the same `prompt_id`, and the turn's last message answered both. Before the fix the second request was recorded `started` and got that message as its own answer, and the first kept the first `Stop`'s message. With the fix, the same run: the second request `joined`, then `joinedEnded`; the first request's answer was the last message of the run.
- `claude -p "say hi"` with the requests hooks: 32 seconds before the fix (Claude Code waited 30 seconds after `Stop` for the day-long waiter, then ran `SessionEnd`), 6 seconds with no hooks, 2 seconds with the fix; the fix left no folder, entry, socket, or process. Its hooks see `CLAUDE_CODE_ENTRYPOINT=sdk-cli` and `CLAUDE_CODE_SESSION_ATTENDED=0` and no controlling terminal; an interactive session's see `cli` and `1` (also no controlling terminal, so that is not a test).
- A subagent in an interactive session (started by the Agent tool, in the background): `SubagentStart` and `SubagentStop` (with `agent_id`) fired, never `Stop` or `SessionStart`, so no waiter was armed or retired for it; its hand-back started a turn of the main session with a fresh `prompt_id`. The hook also does nothing for any event that carries `agent_id`.

About 23 Haiku turns in all. Claude Code itself wrote one plan file under `~/.claude/plans` in a plan-mode trial; it was removed afterwards.

**Automated.** `claude_link.rs`'s tests (a newer waiter taking over the older one's answers within the bound of 4 and 256 KiB, and nothing taken from a socket that is not ours; the real waiter in a thread with stand-in processes for Claude Code: delivered once, its turn followed, its answer held; nothing handed over while a turn runs and a request goes once; what is not one clean, bounded request refused; each way a turn ends kept; a compacting `SessionStart` alone leaving a turn running; an answer cut at 64 KiB on a character and flagged; only a private folder of ours used and no link followed; a newer turns file left alone; what a gone Claude Code left swept and nothing else; other events handed back). `claude/tests.rs` (the app's side against the real waiter: listed only where the folder holds the document, with why one cannot take a request; sent once, followed, answered; nothing sent in a turn, without a waiter, past the bound, outside the folder, or to a changed session; what became of a turn with no answer; a reply used only when whole, ours, and about the request). After review, each with a test that failed first (a compile failure where the fix adds what the test names): a `joined` request settled with its turn and an `unstarted` one never said not to have been sent; a `Stop` recorded after the next turn began still ending its request with its answer; a turn whose end another hook blocked followed as the run above showed; nothing done for print mode, the SDKs, or a subagent; a failed last turn said in the picker; newer and unreadable files never changed or removed; Claude Code's markers refused by the window (`browser/claude.spec.ts`), the app, and the waiter; Update leaving another copy's requests byte for byte (`integrations.rs`); the folder's socket-path arithmetic, where it is on each system, and the sentence when it cannot be used (`browser/setup.spec.ts`), which the picker shows only while this app's request entries are on and the composer otherwise never mentions Claude Code requests (`claude/tests.rs`, `browser/claude.spec.ts`). `host/tests/host.rs`: the host's hook given each of the five events does nothing and exits 0. `hooks.rs`'s tests for the five events' entries beside other hooks, each switch coming and going without the other, a missing entry mended. Both crates' COMPATIBILITY.md tests, the host's exit codes, `integrations.rs`'s `setup --claude-requests` with doctor. `tests/requests.test.ts` and `tests/request-view.test.ts` for the window's store and words.

**After a second review**, each with a test that failed first (a compile failure where the fix adds what the test names): a settled request followed until a later turn ends, with `final` and a revision from `claude_status`, the answer asked again and What changed taken again when the revision moves, and polling stopped at final (`claude/tests.rs`'s `a_settled_request_is_followed_until_a_later_turn_ends…`, through a blocked `Stop`, a late `Stop` after the next prompt, and `unstarted` then `joined`; `browser/claude.spec.ts`, the answer replaced after a second `Stop` and "stopped" becoming an answer, both failing on the old window); the typed turn that failed, which leaves the wait from before (`a_typed_turn_that_failed…`, passing before as after, since only words changed); requests the person never turned on said nothing of, and a folder that cannot be named given its own words and never a destination (`claude/tests.rs`, `browser/claude.spec.ts`, including Pi's lookup error still said); markers read loosely in the window (`tests/agent-targets.test.ts`, `tests/feedback.test.tsx` for one only in the unsaved changes), the app, and the waiter; a hook that panics printing nothing (`hooks.rs`, in a child process of the test binary, and `host/tests/host.rs` with the real host, through a debug-only switch); the older waiter asked once more for its answers (`claude_link.rs`, a stand-in that hangs up once); and the words for an answer no longer held and for a request no turn started with. A panic inside the plan hook ends with the documented exit 1 (nothing printed), not 0; the request events end with 0.

**Not verified.** A Mac (where the folder is now in the person's own temporary folder from `confstr`; its code was compiled for `aarch64-apple-darwin` through the host crate, not run) and the packaged app; the app's own `claude.rs` against a real Claude Code (only the stand-in spoke to real waiters; `claude.rs` spoke to real waiters only in tests); Claude Code reading a `settings.json` setup wrote (only `--settings`); `CLAUDE_CONFIG_DIR` for an app started from Finder; a session idle past the day-long timeout, and a Mac sleeping meanwhile; a request whose turn asks a permission question (it counts as a running turn, so later requests wait); `StopFailure` from a real API error (unit-tested only); `/compact` (unit-tested only); several sessions in one folder with real Claude Code; Claude Code's own hook output limit for standard error past 97,118 characters (Sidelit refuses past 48 KiB anyway); another `Stop` hook of the person's that wakes the session itself (only one that blocks was tried); a blocked turn's two `Stop`s were 12 seconds apart in the run, so the window follows a settled request until it is final and asks again when its revision moves (tested against the mock and the real waiter, not watched against a real Claude Code).

## A machine switcher in the sidebar (SID-102)

Built on 2026-12-09 on arthur, headless Linux. Nothing of it has run on a Mac, in WKWebView, against a real Sidelit host, or through Rex to another machine; Control-M was pressed only in Chromium, never on a Mac keyboard, where macOS or an input method could take it first.

Checked in headless Chromium on the mocked backend: `browser/machines.spec.ts` (the sidebar following the active tab between this Mac and arthur, a document waiting taken only on a click, the menu by Control-M with each machine's words and Retry under one not reachable, arrows through rows and Retry, Escape back to the control, a folder listed only after Rust's confirmation in the dialog, a machine going away keeping its open documents, All machines newest first, a tint on the switcher, rows, and tab, the palette's machine entries, and a newer Sidelit's choices left as they are), the updated `browser/waiting.spec.ts` (Show switches the sidebar and focuses the first document waiting), and `browser/remote.spec.ts`, whose "someone who never connects" now also checks the heading is the folder's name with no switcher, Control-M does nothing, the palette lists no machine, and no `remote_` command is called. Four views in `browser/views/views.ts`. Unit tests: `tests/machine-list.test.ts`, the tint contrast case in `tests/palette.test.ts`, and a case in `tests/app-mount.test.tsx` holding the editors to one mount through the switcher, a tint, and Sidebar shows.

Looked at in WebKitGTK through `scripts/webkit-shot.py`, in Stillwater Deep and Light at 752, 1003, 1504, and 3008 (`~/.cache/sidelit-try/shots/switcher-*.png`): one Mac only, a machine chosen with documents waiting, the menu with one machine not reachable and one without a host, All machines, and tinted machines. Found and fixed after looking: names in the waiting rows cut to a few letters beside their folder and time (now two lines), tints not reaching glyphs in the sidebar's rows and tabs (an inherited icon colour), swatches wrapping in a narrow menu, and a right-pointing chevron on a control that opens downward.

After an independent review, eight faults were fixed, each with a test that failed before its fix (run without the change, then with it): focus taken again whenever the sidebar was drawn again after Show; Show marking every machine's documents seen while showing one (it now shows All machines when several have some, and choosing a machine marks only its own); Help listing Control-M to someone with one Mac and under the wrong heading; no view marked pressed when Files stood in for Changed; a machine named `constructor`, `toString`, `valueOf`, or `hasOwnProperty` reading a property of every object (unit tests); a tint picker that did nothing for a machine no longer remembered; the menu left open after Tab past its end; and this Mac's folder tree mounted again, its open folders closed, on each switch of machine. Also built from the specification, which the first version left out: a machine that stops answering keeps its last list of documents waiting, greyed, with its state in words and not to be chosen, until it gives a list again. For that, `remote/mod.rs` marks the empty list it sends when a link drops `away`, held by `remote::tests`; `cargo test`, `clippy`, and `fmt` for `src-tauri` pass. Looked at again in WebKitGTK: the away list, the menu, and All machines (`switcher-away-*.png` and the others, retaken). The view checks' hover pass now skips an element that went away, since the menu closes when an earlier hover's focus leaves it; so the menu's views check less of the menu's hover and Tab order than before, which `browser/machines.spec.ts` covers by key.

Rebased onto Reveal in Finder (0.12.16): this Mac's rows keep the Reveal menu in the tree's fixed place, under All machines too, and a row from another machine, waiting, open, or greyed, opens no Sidelit menu and leaves the browser's own alone (`browser/machines.spec.ts`). Looked at in WebKitGTK with the switcher in the sidebar (`switcher-reveal-deep-1003.png`).

A second review found seven faults, each fixed with a test that failed before its fix: Tab never reached another machine's rows, since this Mac's hidden tree held the list's one stop (`src/roving.ts` no longer counts a row inside `[hidden]`; `tests/roving.test.tsx` and `browser/machines.spec.ts`); a forgotten machine's list coming back greyed for good after its disconnect (unit test and browser test); Rust marking a list `away` when an ask for it merely failed or timed out on a live link (now only a dropped link says so, and a failed ask sends nothing; `remote::tests`); the menu opening on This Mac whatever was shown, so Return at once switched to it; tints of machines an older Sidelit forgot surviving in the saved key (unit tests, a newer key and an unreadable remembered list left alone); and the Reveal in Finder menu staying open over this Mac's hidden tree when a document from another machine turned the sidebar. The guide now says the menu's find field appears at nine entries, This Mac among them, as the code does; a test holds eight and nine (it passes on the code, and fails with the threshold the old guide described). Checked again on arthur with Rex's environment removed: `pnpm check`; `pnpm test` (84 files, 1057: `tests/tab-strip.test.tsx` timed out once under load and passed alone); `pnpm test:browser` (352); `pnpm test:views` (150); `src-tauri` fmt, clippy `-D warnings`, `cargo test --locked` (244 and 4, 4 ignored). No file the host crate compiles by `#[path]` changed, so its checks were not run.

Not verified: how counts behave across a Mac's sleep or a network drop (they come from the one link per machine that `remote/link.rs` already keeps, whose only change is the `away` mark), and launch time with several remembered machines.

## Reveal in Finder on a sidebar row (SID-104)

Built on 2026-12-09 on arthur, headless Linux. Nothing here ran on a Mac or in WKWebView: the Finder actually showing the file has not been seen. The macOS branch of `reveal_in_finder` (the opener plugin's `reveal_item_in_dir`, which calls NSWorkspace) was not compiled here either; CI's macOS job is the first to build it.

In headless Chromium on the mocked backend (`browser/reveal.spec.ts`, 8 tests): a right-click on a file row in Files opens Sidelit's menu with the one item **Reveal in Finder**, focused, and the browser's own menu held back; choosing it makes exactly one `reveal_in_finder` call with that file's path and no other backend call, no document write, and gives focus back to the row. The same for a folder row (which neither opens nor closes) and a file row in Changed. Shift-F10 and the menu key on a focused row open it at the row; Arrow keys stay on the item, Enter chooses it, Escape closes it with focus back on the row and nothing else closed. A click elsewhere closes it and chooses nothing; a right-click on another row moves it there. A right-click on the workspace heading, the view switch, the document, the toolbar, or an Outline row opens no Sidelit menu and leaves the browser's. Opened at the window's right and bottom edges at 900 by 480, it stays inside the window. A refusal shows in the window's usual place, without the path, and nothing goes to the error log. `tests/remote.test.ts` holds `api.reveal` to refusing a remote identity before anything is invoked; `tests/app-mount.test.tsx` holds the editors and the tree to one mount through opening and closing the menu. Rust unit tests (`service::tests::reveal_*`): a path not granted is refused, as are a sibling, a parent, `..` out of the grant, a link that leads out of it, and a remote identity, each with a sentence that names no path; a granted file and a granted folder pass, and the test opens nothing (`reveal_target` is checked apart from the reveal). A `desktop-test` build stops after the checks; that build was not made.

The view "sidebar Files, a row's menu" runs the view checks in both themes at 1280 and 720. The keyboard check counts a menu's items as reached by Shift-F10 and the arrow keys (`REACHED_OTHERWISE` in `browser/views/checks.ts`), since Tab leaves a menu and closes it.

Looked at in WebKitGTK (`scripts/webkit-shot.py`, display :37): Stillwater Deep at 1003 by 700 from a right-click, Stillwater Light at 1003 by 700 from Shift-F10 (below the row), and Deep at 1003 by 500 at the bottom-right corner, where it sat 8 px inside both edges (`~/.cache/sidelit-try/shots/reveal-*.png`).

Checked on arthur, with Rex's environment removed: `pnpm check`; `pnpm test` with Node's web storage off (1019, 82 files); `pnpm test:browser` (316: 315 passed, and `remote-pi.spec.ts`'s dropped-connection test failed under load and passed when run again alone); `pnpm test:views` (142); `src-tauri` fmt, clippy `-D warnings`, `cargo test --locked` (223 and 4, 4 ignored). The host crate was not changed and its checks were not run.

## Plans that open by themselves: Claude Code's hook and Pi's tool (SID-101, part 2)

Built on 2026-12-09 on arthur, headless Linux. Nothing of it has run on a Mac, in the packaged app, in WKWebView, or through Rex; the app's side (Set Up Agents' Claude Code plans row, `set_claude_hook`) ran only against the mocked backend in `browser/setup.spec.ts` and in Rust unit tests.

**Claude Code, a real run.** Claude Code 2.1.340, logged in as usual, given the hook only through `--settings` with a temporary file (its own settings were not changed), in plan mode, against a private `sidelit-host` built from this branch in private `XDG_RUNTIME_DIR` and `XDG_STATE_HOME` folders, its hook run as the `sidelit` link to that host, with a stand-in app (a short Python client over the host's loopback connection, speaking the host protocol as the app does) giving each verdict:

- `claude -p --permission-mode plan`: Claude Code does not offer `ExitPlanMode` in print mode at all (the model looked for it and said it was not there), so the hook never ran. In print mode there is nothing for the hook to answer.
- Interactive, in a pseudo-terminal: the hook ran when Claude Code asked to approve the plan. It reviewed Claude Code's own plan file (`planFilePath`, under `~/.claude/plans`), which held exactly the plan, so nothing was staged. Changes requested: Claude Code showed "Denied by PermissionRequest hook" with the review's text, revised the plan as the note asked (it added the step the note named), and called `ExitPlanMode` again, which reached the stand-in as a second review of the same file. Approve: "Allowed by PermissionRequest hook", "Approved Claude's plan", and Claude Code went on. Dismiss: the hook printed nothing and Claude Code's own "Would you like to proceed?" stayed, waiting for the person.
- Claude Code draws its own question in the terminal while the hook waits, so the person can still answer there. Not tried: answering in the terminal first. What Claude Code then does with the hook, and so with the review in Sidelit, is not known; Claude Code's documentation does not say. The guide says only that the question stays in the terminal and that a verdict in Sidelit answers it.

**Pi, a real run.** Pi 1.7.0 in print mode (`pi -p --no-session`), `PI_CODING_AGENT_DIR` a temporary folder holding only this branch's extension and a model list for a local model, the same private host and stand-in. The tool's plain JSON-schema parameters were accepted. The model called `sidelit_review` with a path and a label; the stand-in saw `from: "Pi: hello plan"`. Changes requested came back as the tool's result, verbatim, and the model said the plan was not approved. Dismiss came back as the no-verdict sentence (in that run's earlier wording, since changed to contain "no verdict is not approval; ask the person"), and the model said it would not treat the plan as approved and asked. Approve and a stop signal were not run with a real Pi; both are unit-tested.

**Automated.** `hooks.rs` unit tests in both crates (only Approve allows, input unchanged; input it does not read left alone; staging private and removed; settings edits keep bytes and keys across layouts and are undone byte for byte; unreadable, linked, and taken files left alone). `host/tests/host.rs`: the real hook binary against a private host and stand-in app (Approve, changes, Dismiss, staging, another tool, bad input, no app), and `sidelit-host setup --claude-hook` with doctor. Both crates' COMPATIBILITY.md shape tests run `setup --claude-hook`. `tests/pi-review-tool.test.ts` for the Pi tool. A unit test for the review folder moving to `/tmp` when the temporary folder's path is too long for a socket.

**Codex: nothing shipped.** Its hooks documentation (developers.openai.com/codex/hooks) has `PermissionRequest` only for shell commands, `apply_patch`, and MCP tools, and no event for a plan. `Stop` carries `permission_mode` (which can be `plan`) and `last_assistant_message`, and can continue the turn with a reason, but nothing says that message is a plan, so a hook there would guess. Hooks must also be trusted by hash. A real run would have needed Codex's credentials in a temporary `CODEX_HOME`, which this work does not read, so the contract could not be confirmed by a run either.

**Not verified.** A Mac; the app's own `sidelit hook claude-code` (the app binary was built and unit-tested, never run as a hook); Claude Code reading a `settings.json` setup wrote (only `--settings` was used); Claude Code's behaviour past its 86,400-second hook timeout; `CLAUDE_CONFIG_DIR` for an app started from Finder, which does not see a shell's environment, so Set Up Agents writes to `~/.claude` there.

## Copy says Copied

Built on 2026-12-09 on arthur, headless Linux. Not run on a Mac or in WKWebView.

In headless Chromium on the mocked backend (`browser/copy.spec.ts`, 2 tests): Copy on a code block puts the code on the clipboard, the button then reads **Copied** in its own box without changing size, stays shown with the pointer away, and goes back after a moment; a second copy says it again; a copy the browser refuses says nothing; and no document write is made. Looked at in WebKitGTK at 1003 wide in Stillwater Deep. The word is in the strongest text color, 7:1 or better on the button in every theme, computed from `style.css`. The rise itself (0.18 s) was not watched: a still picture cannot show it. Pi's answer's Copy and the footer's Copy Install Line take the same color and rise when they change to Copied; that was not looked at.

## Expand on a diagram: zoom and pan over the whole window

Built on 2026-12-09 on arthur, headless Linux. Not run on a Mac or in WKWebView.

In headless Chromium on the mocked backend (`browser/diagram.spec.ts`, 3 tests, and the view "a diagram opened larger" in the view checks, both themes at 1280 and 720): Expand shows on a drawn diagram and not on one that could not be drawn; the view opens with the whole drawing in the pane and larger than the column allowed; the buttons and the `+`, `-`, `0`, and `1` keys zoom, and zoom stops at 10% and 800%; Control-scroll zooms with the point under the pointer staying under it; a plain scroll, a drag, and the arrow keys pan; Escape and Close close it and the focus returns to Expand; it works from Edit and by keyboard; and through all of it no document write is made, the tab is not marked changed, and the file on disk is unchanged. The exported page has no button (`browser/export.spec.ts`). `tests/diagram-zoom.test.ts` holds the arithmetic, and `tests/mermaid.test.tsx` that the button is fixed words after a drawing only, which a diagram's label cannot write.

Looked at in WebKitGTK (`scripts/webkit-shot.py`) at 720, 1003, and 1504 wide in Stillwater Deep: the button on the page, a wide flowchart opened to fit, and a small sequence diagram opened at twice its size. At 720 a shallow diagram's Expand lay under the block's Copy; the drawing's box now has a least height, and the button was measured clear of the tools there.

Not checked: a trackpad pinch. WebKit on a Mac reports it as gesture events, which neither Chromium nor WebKitGTK here sends, so that path has run nowhere; Command- or Control-scroll and the buttons do not depend on it. Stillwater Light was checked by the view checks only, not looked at. A diagram in an MDX preview has no Expand.

## `sidelit review`: an agent waits for the person's verdict (SID-101, steps 1 and 2)

Built on 2026-12-09 on arthur, headless Linux. None of it has run on a Mac, in WKWebView, with a real agent, or through Rex to another machine.

End to end on the host, as Rust tests in `host/tests/host.rs`: the real `sidelit-host` built from this branch, started in private temporary `XDG_STATE_HOME`, `XDG_RUNTIME_DIR`, and root folders, the real `sidelit review` link, and stand-in clients over the host's loopback connection. Shown: a verdict with two notes (exit 0, the `--json` line, held to `COMPATIBILITY.md`), Approve as Markdown, a verdict whose first line does not match refused, a second verdict refused, Dismiss (exit 1, its sentence), a 5-second timeout (exit 1 between 5 and 9 seconds, the client told it was withdrawn), the command killed (the client told), the client disconnecting (exit 1, "lost"), the client's bound (`too_many`), no host and no client (exit 1 at once), a client that does not list `reviews` (sent nothing, exit 1 at once, nothing on the list of documents waiting), a stand-in host from before reviews (exit 1 at once, "too old"), and invalid requests (exit 2, never naming the file). With two and three clients: the review goes to every client that takes reviews and not to an older one; the first verdict ends it for the others, which are told `answered`; a dismiss ends it for that client only, and the command gets no verdict once all have dismissed or one dismissed and the other disconnected; a client that connects while it waits is sent it and can give the verdict.

The Mac's side (the private socket the command makes, the app's check of it, and the app starting for a review) has Rust unit tests only (`verdicts::tests`); the command against a running app was not run, since that needs the app.

The window, in headless Chromium on the mocked backend (`browser/review.spec.ts`, 5 tests, and two views in `browser/views/views.ts`): notes on a passage and on the whole document, quotes kept when the file changes on disk, Send back with notes off until there is a note, Approve, a failed send retried only on a click, Dismiss, the agent stopping, closing the tab (the prompt's answer is dispatched), and a review on another machine with only Note offered and the link lost. Looked at in WebKitGTK through `scripts/webkit-shot.py`: the bar and the notes in Stillwater Deep and Light at 752, 1003, 1504, and 3008 (`~/.cache/sidelit-try/shots/review-*.png`). Found and fixed: the notes panel showed when it was meant to be hidden.

Checked on arthur, with Rex's environment removed: `pnpm check`; `pnpm test` with Node's web storage off (1010, 81 files; one earlier run failed `tests/tab-strip.test.tsx`'s late-tab test once, which passed alone and in the next full run); `pnpm test:browser` (298: 296 passed, and two, `pane.spec.ts`'s typed-nothing test and `remote-pi.spec.ts`'s dropped-connection test, failed under load and passed when run again alone); `pnpm test:views` (138); `src-tauri` fmt, clippy `-D warnings`, `cargo test --locked` (217 and 4, 4 ignored); the host's fmt, clippy `-D warnings`, `cargo test --locked` (50 and 32); `python3 scripts/test-install-host.py`. The browser suite and the views ran before the change to several clients; the host's and the app's Rust tests, `pnpm test`, and the review and drift specs ran after it.

The close prompt sits inside the app, which is inert while a close asks. A modal dialog inside an inert element was tested in WebKitGTK and can be hit and focused there, so the person can click it in WebKit; Chromium refuses the pointer click, which is why the spec dispatches it.

After review, fixed with a test each that failed before: notes carried to a newer review when Rust ends the older first (`tests/verdicts.test.ts`); a command's folder accepted under another TMPDIR; a newer review of a document whose verdict is being sent not taken, and Dismiss checking and removing in one step; verdicts with C0 (but line feed and tab), DEL, or C1 refused by the host and never printed by either command, with 64 KiB of quotes or backslashes held to both line bounds and the host's cap of 20 tested; a client sent the review late told `answered` before it said `queued`; the receipt of an app from before reviews; and `--timeout 5` ending in about five seconds on both commands (the Mac's receipt wait as a unit test only).

The handoff receipt had the same fault as the review's folder: the app wrote it only when the file sat in the app's own temporary folder, so a command with another TMPDIR got no reply, for a review and for an ordinary handoff. The app now checks the file itself (named as a receipt, a regular file of this user's that no one else can open, opened without following a link, never created), tested in `main.rs` with a file under another folder, a link, a file others can read, a wrong name, and a missing file.

Two cursors in Edit, reported by the owner from a Mac on 2026-12-09: Crepe draws the caret as an element in its outline color and hides the native one, and `style.css` had set the native caret's color again, so both showed. The native caret is hidden again while Crepe draws its own, which takes the theme's cursor color (`browser/save.spec.ts`, which fails without the rule). Checked in Chromium by computed style only; not looked at in WebKit, where a caret needs a focused window.

Not checked: anything on a Mac; a real agent waiting on the command; the window against a real host; Quit, update, and Reload on the error screen with a review waiting (covered by code reading only).

## The README's pictures (after 0.12.12)

The README was rewritten for a first-time reader, and its one picture, a capture of the packaged 0.3.0 app, was replaced by three of the current interface: a walkthrough of a report from another machine, Pi's answer beside a request, and marked changes.

- The pictures are the real frontend on the browser suite's mocked backend, drawn in headless Chromium at 1440×900 and twice that in pixels, over a sample report written for them. The README says so under the first picture.
- They are not captures of the packaged app. The title bar, the native menus, and anything WKWebView draws differently are not in them, and none was taken on a Mac.
- `tests/documents.test.ts` opens the new README in the rich editor without changing its bytes.
- Each claim in the README was checked against the user guide, the getting-started page, and `docs/safety.md`. Sending to Claude Code or Codex in a Rex pane is described as it shipped in 0.12.11; it is still untried on a Mac.

## Pi's answer beside its request (0.12.12)

Built on 2026-12-09 on arthur, headless Linux. None of it has run on a Mac, in WKWebView, or through Rex to another machine.

Changed: the Pi extension keeps the text of Pi's last message in the run an Explain or Review started, in memory, at most 64 KiB, and gives it on its socket (`answer`; `answers: true` in its registration). The app asks a session here (`agent_answer`) or through the Sidelit host (`remote_answer`, host message `piAnswer`, capability `piAnswers`) once the turn ends, and shows it under the request in the composer and the Requests tab as plain text, read only, in memory only. Invariant 21 is new; the "Answers stay in Pi" rule in `ROADMAP.md` is rewritten.

Real Pi 1.7.0, in RPC mode with the extension from this branch, the offline fixture model (`tests/fixtures/pi-provider.ts`), and a private agent folder and project, over the real socket: the registration said `answers: true`; an Explain settled and its answer was "Fixture complete.", the final text and not the tool-call message before it; a Change after it had `none`; the Explain's answer was unchanged after the Change's turn; an unknown ID got the receipt error. Not run: a real model, a real Pi behind the real host (the host's tests use a stand-in Pi), and the window against either.

Looked at in WebKitGTK through `scripts/webkit-shot.py` with the mocked backend: the answered composer in both Stillwater themes at 752, 1003, 1504, and 3008, and a cut answer at 1504. Found and changed: floating (752, and 1003 with the sidebar open), the answer's own bounded box scrolled inside the request's scrolling body and showed four lines; floating, the body is now the one scroller. The cut line sat against the clipped text; it has a gap now. The Requests tab was checked in Chromium only, by the view checks.

Checked on arthur, with Rex's environment removed: `pnpm check`; `pnpm test` with Node's web storage off (1003, 80 files); `pnpm test:browser` (288); `pnpm test:views` (134; a first run made while WebKit pictures and a second Playwright run loaded the machine, past its file-watcher limit, failed six views none of which show an answer, and all 134 passed when run again alone; `browser/pane.spec.ts`'s retype test failed once in that load and passed 15 times after); `src-tauri` fmt, clippy `-D warnings`, `cargo test --locked` (209 and 4, 4 ignored); the host's fmt, clippy `-D warnings`, `cargo test --locked` (48 and 30); `python3 scripts/test-install-host.py`.

Reviewed after the build by a second reader with no part in it (Codex's weekly limit was nearly spent), who read the whole change and ran nothing. Nothing found that leaks text, names a session or machine the window should not, or misleads an older extension, host, or app. Found and fixed, each with a test in `tests/pi-bridge.test.ts`: a last assistant message with no text (a tool call, or one that failed) erased the answer the run had given; a turn stopped with Escape or ended by an error was shown as a finished answer (it is now flagged `stopped`, and the window says so); a message from another extension after Pi finished speaking started a turn that could replace the answer; and requests Pi took together (follow-up mode `all`) gave the first none (they now share the one reply). A failed `piAnswer` said the request "may have reached Pi"; it now says the host got no answer it could read. Left: `pi_answer`, like `pi_status`, does not check that the connected host is the one the request went through, so a replaced host can be asked by ids it never saw, and says it has none. After these changes the real Pi 1.7.0 run above was repeated with the same results, and every check ran again: 1006 frontend tests (one run in five failed once, in a test not named in the output kept; four runs after passed), 289 browser tests, 134 view checks, 209 and 4 Rust tests of the app, 48 and 30 of the host. `tests/tab-strip.test.tsx`'s late-tab test waited up to 10 s inside a 5 s test; the test now has 15 s.

Not checked: anything on a Mac; a request to Pi on another machine through Rex; Pi's answer after `/reload` (the extension forgets it, and the window says Pi left no answer for Sidelit to show).

## Requests typed into Claude Code or Codex in a Rex pane (0.12.11)

Built on 2026-12-09 on arthur, headless Linux (SID-41). None of it has run on a Mac or in WKWebView; the window was checked in headless Chromium against the mocked backend only.

Changed: Explain, Review, Change, and a general request can go to Claude Code or Codex in a Rex pane whose folder holds the document, on this Mac or, through `rex --server`, on a remote document's machine (`panes.rs`; commands `pane_targets`, `pane_send`, `pane_status`, `pane_focus`). Rust checks the pane again just before typing (same program and folder, its own program status idle or done with nothing blocked, bracketed paste on, an empty input box read from the screen), pastes the cleaned prompt as one Rex paste event, reads the pane again, and only then writes Enter. The window says Typed into the pane, A turn started in the pane, The pane is asking you something, or Turn ended, not checked. The no-edit words of Explain and Review no longer name Pi. The user guide's "Sidelit never writes into an active terminal as a delivery mechanism" is rewritten (see `docs/requests.md`, "The Rex pane route"), and invariant 20 is new.

What Rex does was tried first, in a scratch session of panes made for it, with a stand-in agent, one real Claude Code 2.1.340 (two prompts), and one real Codex 0.171.0 (one prompt); see `ROADMAP.md`, "What Rex really does". End to end: `panes::tests::end_to_end_through_real_rex_into_a_stand_in` (ignored by default) ran three times through the real `rex` into scratch panes running `scripts/pane-standin.py`, which reports itself as Claude Code (the last after the review, under the name `claude`, with the paste on `rex`'s standard input): the listing found the pane, one paste of the cleaned hostile text (ESC, CR, ETX, DEL, and CSI removed) and one separate Enter reached it, a second send without the person's word was refused, and the status went typed, started, settled. Not tried: `rex --server` to another machine, and anything on a Mac.

Then the finished route was run into real agents on arthur, each in a scratch Rex session made for it, with `panes::tests::end_to_end_through_real_rex_into_a_real_agent` (new, ignored by default; it types one request that asks for the one word ok):

- Claude Code 2.1.340, on Haiku, showing its folder-trust question, where Enter would have chosen "No, exit": listed as Claude Code, and refused with "It is waiting on a question or a permission in its pane", nothing typed.
- The same Claude Code at its empty prompt: pasted and entered once, a second send refused, and the status went typed, started, settled. Claude Code answered "ok".
- The same Claude Code with two words typed in its input: refused as "Something is typed in its input already", and the words were left as they were.
- Codex 0.171.0 showing its "Update available" question, whose first choice runs an installer on Enter: it reports no status there, so it was refused with "It reports no status Sidelit can read", nothing typed.
- The same Codex at its empty prompt: pasted and entered once, typed, started, settled. Codex answered "ok".

That is Rust's `Panes::list`, `send`, and `status` through the real `rex` on Linux, not the window, not a Mac, and not `pane_send`'s check of the prompt against the request, which the unit tests hold.

Checked on arthur, with Rex's environment removed: `pnpm check`; `pnpm test` with Node's web storage off (994, 80 files; `tests/tab-strip.test.tsx`'s observer test timed out in two of four full runs under load and passed alone and in the other two); `pnpm test:browser` (273: 272, and the one that failed, an export test that counted `pane_targets` as a local command with a remote path, passed after it was taught otherwise); `pnpm test:views` (130); `src-tauri` fmt, clippy `-D warnings`, `cargo test` (204 and 4, 3 ignored, after the review below); the host's `cargo test` (48 and 29), since the skill it embeds changed.

A Codex review found eleven things. Fixed and tested: a machine's label that Rex resolves to its own local server would have listed and typed into a pane on this Mac (now refused at listing and before the paste, by comparing Rex server instances); a program that only reported `app=claude-code` was taken for Claude Code (now its name must be `claude`, or `codex`); the paste mode and status were read before the slower screen read (now last, just before the paste, and the status again just before Enter); text after the marker outside a framed box counted as the paste shown (now Claude Code's box must be framed and show `[Pasted text #`, and Codex's first line must be the prompt's); two sends at once to one pane or with one request id could both pass the checks (now one at a time); status records past 256 were dropped (now not ready); the request went to `rex` in its arguments, readable by any process (now on its standard input); a prompt naming a JSON key twice could read back as the request (now refused); an idle-to-idle status update ended the turn, and a question in a child record was not shown while following (now a turn ends on `done` or `error`, or `idle` after one was seen running, and any blocked record says it is asking); some refusals before the paste lacked "so nothing was typed" and left the request as uncertain; the real-Rex test trusted the given block (now it types only into a pane whose status is titled `pane-standin`, and empties its log first). Left, and said in `docs/requests.md`: Rex has no write that holds only while a state lasts, so a question that appears between the last read and Enter (a fraction of a second) could still get the Enter.

Not checked: on a Mac with a release build, into Claude Code and Codex in Rex panes on the Mac and on another machine.
## The reading page, looked at in WebKit (0.12.10)

Built on 2026-12-09 on arthur, headless Linux. After 0.12.9, `scripts/webkit-shot.py` was used to look at the window in WebKitGTK 2.52 for the first time: a document holding every kind of block Read draws, in both Stillwater themes, at 752, 1003, 1504, and 3008 wide; Source; the request composer; the command palette; Find; the welcome page; the waiting-documents dialog; and a document of wide tables, long code lines, and blocks inside list items.

Found and changed:

- A code block in Read looked like an editor: the stripe of a caret's line on its first line, a fold arrow beside it, and an empty band above the code where its language and Copy wait for the pointer. In Read those are gone: the language is a label, not a menu (choosing another would be an edit, which Read refuses), and it sits with Copy over the block's top right corner. Edit is unchanged.
- A table followed directly by a code block, or one code block by another, had 4px between them (Crepe's margin) and read as one block. At the top level of the page they now keep a paragraph's 12px. Inside a list item nothing changed: everything there is 4px apart.

Found and left: a one-line code block shows the line number 1.

Nothing else looked wrong. `webkit-shot.py` now draws from a data store of its own that it throws away: a run that set the light theme had chosen the next run's theme through WebKit's kept localStorage.

Checked: `browser/read.spec.ts` (in Read no stripe, no visible fold gutter, no band, and a language that takes no click; Copy shows under the pointer; Edit has all four); `pnpm check`, `pnpm test`, `pnpm test:browser`, `pnpm test:views`.

Not checked: WKWebView on a Mac.

## A selection drawn over its text, and Open beside a waiting document (after 0.12.8)

Built on 2026-12-09 on arthur, headless Linux. The owner tried 0.12.8 on their Mac the same night: the arrival banner showed, the window stayed behind, and a request reached Pi on arthur. They sent a picture of a selection across a heading and a list in Read: bands of the selection color ran out to the pane's edges beside the list and after the heading, while the list's own lines were marked tightly.

Cause: WebKit fills the gaps beside and between selected blocks out to the edges of the selection's root, here the scrolling pane, and a list item's content is a flex item, which WebKit treats as a root of its own, so nothing was filled inside the list. Chromium fills none of this, which is why the browser suite never showed it.

Changed: where the CSS Custom Highlight API is there, the rich editor's native selection keeps its range and loses its fill (`::selection` is clear under `:root[data-selection="drawn"]`), and `src/selection-paint.ts` draws the same range as a highlight, which paints text and nothing else. The highlight's colors are the theme's `--selected` and `--text`, read when they can have changed and written as one rule in a constructed stylesheet; if that rule does not parse, the attribute is not set and the native fill stays. Nothing is added to the page.

Also changed: each document waiting in File → Open on Another Machine… has an **Open** button beside **Dismiss**. The owner closed the dialog meaning to open one: a row opened on a click, and nothing said so.

Seen in WebKit, not only Chromium: `scripts/webkit-shot.py` (new) loads the real frontend in WebKitGTK 2.52 under GTK's Broadway display, with the specs' mocked backend. With the change off, the picture shows the owner's bands; with it on, the selection covers the heading's words and each list line's words and nothing else. WebKitGTK is not WKWebView, and the picture was of an unfocused window.

Checked: `browser/read.spec.ts` (the highlight holds the selected text, the native fill is clear, the rule is there, nothing is added to the page or written, a selection that ends or lies outside the editor is not drawn); `browser/waiting.spec.ts` (Open on each row opens it as choosing the row does); `pnpm check`, `pnpm test`, `pnpm test:browser`, `pnpm test:views`.

Not checked, on a Mac: the selection in WKWebView itself, in Edit as well as Read; a selection that includes a picture or a diagram, which no longer shows a tint over it; and the highlight's color after a theme change with text still selected.

## Requests to Pi on another machine (after 0.12.7)

Built on 2026-12-09 on arthur, headless Linux (SID-37). None of it has run on a Mac or in WKWebView; the window was checked in headless Chromium against the mocked backend only.

Changed: Explain, Review, Change, and a general request about a document opened from another machine go to a Pi session on that machine, through the Sidelit host there (`piSessions`, `piSend`, `piStatus`; `hello` lists `capabilities: ["piRequests"]`; protocol stays 1). The host lists and sends only to sessions of its own user whose project holds a document it serves, under the app's registry rules (`pi_link.rs`, shared by `#[path]`). The app captures what was open on that machine in memory only, names the document by its path there, sends no unsaved changes, and keeps request IDs, receipts, and Retry as on this Mac. `sidelit-host setup` installs the Pi extension where Pi keeps its agent folder; `doctor` reports it and the session count. A host of 0.12.6 or earlier is named with the install line, and nothing is asked of it.

Checked on arthur: `pnpm check`; `pnpm test` with Node's web storage off (985, 79 files); `pnpm test:browser` (268); `pnpm test:views` (130); `src-tauri` fmt, clippy `-D warnings`, `cargo test` (179, 2 ignored, and 4; 180 after 0.12.7 was merged in); host fmt, clippy, `cargo test` (48 and 29); `scripts/test-install-host.py`, with a stub and with the static musl build; the static musl release build. Browser and view runs had Rex's environment removed.

End to end on arthur, in a temporary HOME: the static host's `setup` installed the extension; a real Pi 1.7.0 (`--mode rpc`) with it registered; `doctor` counted one session; `hello` listed `piRequests`; `piSessions` listed the session for a served document; `piSend` was received and a retry was received again; `piStatus` answered (failed/none, since that Pi had no model); a path outside the root was `denied`; the host wrote nothing to standard error. The temporary folder was removed.

A Codex review found nine things. Fixed and tested: a root renamed and replaced let `piSend` pass a path in the replacement (now `opened_here`); a host that took the label during a send could receive the request (the app pins one connection, and revokes grants before a new one is handed out); `send_feedback`'s message could name `op: status` and skip its checks; `piStatus` reached sessions of unrelated projects (host bounds it to sessions overlapping its root; the app asks only for requests it sent); Close Tab and Quit offered Save to Notes for a remote request; a newer extension there pointed at Check for Updates instead of the host; tests registered stand-ins in the real `/tmp/sidelit-pi-UID` (now a private registry, read only by a debug host); a browser test raced the receipt poller. Not changed: a definite refusal on the first send (`no_session`, unreachable) stays an attempt with Retry, as it does for a session on this Mac.

Not checked: on a Mac with a release build against a real host and Pi on another machine.
## A document that arrives does not take over the screen (after 0.12.6)

Built on 2026-12-09 on arthur, headless Linux. None of it has run on a Mac.

Why: the owner tried 0.12.6 on their Mac on 2026-12-08. macOS asked its permission question and delivered the notification to Notification Center, but showed no banner, because the request had already brought Sidelit forward and macOS shows no banner for the app in front. The owner's words: "i don't want sidelit to take over the screen."

Changed: a document that arrives (the `sidelit` command on this Mac, or a host's `openRequest`) while the window is on screen but not focused no longer brings it forward. The request is queued and the tab opens as before; the notification says so. `arrivals::held` is the rule, judged before the request is queued, and the window comes forward as it did whenever no notification can say so: the switch off or not yet known, macOS having refused the last one, the window hidden or minimized, a build that cannot post, and a notification that was asked for and not posted (macOS refused, or the switch was turned off meanwhile), in which case it comes forward when macOS answers. A folder, `sidelit` alone, a launch, a file opened from Finder, a link, and a document taken from the list of documents waiting bring the window forward as before.

Checked: `arrivals::tests::stays_behind_only_when_a_notification_can_say_so` (each condition alone brings it forward); the host-request test in `remote::tests` now records each request's `forward` (forward with no notification, behind with one, forward when focused); `cargo clippy -D warnings`, `cargo test` (171 and 4). `arrivals/mac.rs` type-checked for `aarch64-apple-darwin` in a scratch crate.

A review by Codex found five things. Fixed: the notification was counted as posted before macOS said it took it, so one macOS failed to add would have left a document behind and unannounced (posted is now what the add's completion handler says); a run outside an app bundle (`pnpm desktop` on a Mac) held every arrival for the length of a burst before coming forward, since only posting checked the bundle (`holds` now asks the same question); the getting-started guide promised a background tab on a launch, which always comes forward; the release notes gave a time for the fallback that a long burst or macOS's first question exceeds. Left: `refresh_waiting` in `remote/link.rs` holds its list's lock while the window is asked whether it is focused, which was so before this change and blocks only another refresh of the same machine.

Not checked, on a Mac with a release build: with another app in front and Sidelit's window visible, an agent's `sidelit -- some.md` leaves the keyboard where it is, opens the tab, and shows a banner; clicking the banner brings Sidelit forward (the click has never been tried); with the switch off, or notifications off for Sidelit in System Settings, the window comes forward; with the window minimized, it comes forward. Whether the tab draws while the window is behind another app on a display where it is fully covered is also untried: WebKit may hold drawing until it is seen, which changes nothing the person can see.

## A notification when a document arrives (after 0.12.5)

Built on 2026-12-08 on arthur, headless Linux (SID-99). None of it has run on a Mac: no notification has been seen, macOS's permission question has not been asked, and nobody has clicked one.

Changed: when an agent hands Sidelit a document while its window is not focused, Sidelit posts one macOS notification. It covers the `sidelit` command on this Mac (the single-instance handoff, and the request a launch carries), a Sidelit host's `openRequest`, and a machine that connects with documents waiting that this run has not announced (by entry id, so a reconnect is quiet). A document the person takes from the list, opens with File → Open, or opens from Finder is not announced, and neither is a folder. Whether the window was focused is judged as each request arrives, before queueing it brings the window forward; a request that came while it was focused is not counted. `src-tauri/src/arrivals.rs` collects arrivals into a burst that ends 1.5 seconds after the last one or 4 seconds after the first, then posts one notification if the switch is on. If Sidelit has come to the front by then, macOS shows no banner for it (no delegate is set), which is meant to cover a request that did bring the window forward. The words are fixed: "A document is ready in Sidelit.", "A document from MACHINE is ready in Sidelit.", "N documents are ready in Sidelit." (from more than one place, no machine), "N documents are waiting on MACHINE.", or "on N machines". MACHINE is a Rex label `label_ok` accepts, otherwise "another machine"; nothing that holds a file name, path, or text reaches a notification, and `Notice` is made only by `words`. Posting is `arrivals/mac.rs`: UserNotifications (`UNUserNotificationCenter`), asking for alert permission each time, which macOS answers at once after the first question, so a refusal posts nothing and is never asked again. When macOS answers, the switch is read again, so turning it off while the first question is open posts nothing. It returns early outside an app bundle (`pnpm desktop`), is not compiled into a `desktop-test` build, and is a no-op on Linux. **Sidelit → Notify When a Document Arrives**, also in the palette, is on by default; the window keeps it in `windowStore` (`notifyArrivals`) and sends it with `set_notify`. A burst waits for the window's answer, at most 15 seconds, so a launch with the switch off posts nothing. Notifications of one kind replace each other in Notification Center.

`tauri-plugin-notification` 2.8.1 was read and not used: on macOS its desktop side posts through `notify-rust` and `mac-notification-sys`, which use the deprecated `NSUserNotificationCenter`, and its `request_permission` always answers Granted without asking. It would also bring `zbus` into the Linux build.

Checked: `arrivals::tests` (8: the words for each case and count, the rule that a hostile machine name never reaches the text and every word is fixed, one notification per burst and its timing, nothing when switched off, waiting for the window's answer, a count of documents waiting that follows the list during a burst, documents waiting announced once each and bounded); `remote::tests` now hold that a queued `openRequest` is announced by machine with the window's focus from before it was queued, a refused one is not, and one taken from the list is not; `tests/menu-table.test.ts`, `tests/appearance.test.ts`; `browser/notify.spec.ts` (on by default, off from the menu, still off after a reload, back on from the palette). `arrivals/mac.rs` compiled and passed clippy for `aarch64-apple-darwin` in a scratch crate with the same dependencies; it has never been linked or run.

Run on arthur: `pnpm check`; `pnpm test` with Node's web storage off (977); `pnpm test:browser` (262, before the review's fixes; `notify`, `drift`, and `waiting` specs again after, 11); `pnpm test:views` (130); `cargo fmt --check`, clippy with `-D warnings`, and `cargo test` for `src-tauri` (170, 2 ignored, and 4), also with Rex's environment removed. The host crate is untouched.

A review by Codex found six things. Fixed: a request's own bring-forward made the burst's later focus check drop it, and a host's request was judged after queueing had already brought the window forward (focus is now taken before queueing, and not again); a count of documents waiting stayed as it was when another Mac took or dismissed them during the burst; turning the switch off during macOS's first question still posted once the person allowed it; a folder counted as "a document"; `browser/notify.spec.ts` could press ⌘K while the window was still starting. Not changed: the remote tests' sockets under `TMPDIR` can pass the Unix path limit in a long temporary folder, as they could before this change.

Not checked, and worth two minutes on a Mac with a release build (not `pnpm desktop`, which posts nothing): with another app in front, run `sidelit -- some.md` in a terminal; macOS should ask once whether Sidelit may send notifications, then show "A document is ready in Sidelit."; click it and see whether Sidelit comes forward. Run three in a row and see one notification. Turn the menu item off and see none. Say no to macOS in a fresh install and see none, and no second question. Clicking: no delegate is set, so the click is macOS's default action for an app's notification, which should activate Sidelit; that has not been seen. If the window was minimized, activation may not restore it. A banner is not shown while Sidelit is the frontmost app, by macOS's rule without a delegate; Sidelit posts only when its window is not focused, so that case is the window not being key while Sidelit is in front.

## Rex found from an app started in Finder (after 0.12.4)

Built on 2026-12-08 on arthur, headless Linux (SID-97). None of it has run on a Mac. The owner reported it on a Mac with 0.12.4: File → Open on Another Machine… said Sidelit could not find Rex, while `rex hosts` in a Rex terminal listed three machines.

Cause: Rex names its command's folder in `REX_BIN_DIR` and on PATH only in terminals it opens. An app started from Finder has neither, and Rex's Mac app keeps `rex` in none of the fixed places Sidelit looked.

Changed: a `sidelit` run in a Rex terminal that opens something or prints its version notes that folder in `integrations/rex-folder` when the usual places would not reach the same `rex`, and forgets it when they would. The search is `REX_BIN_DIR`, that folder, PATH, then the usual places. The dialog says to run `sidelit --version` in a Rex terminal and try again. Pi session discovery finds Rex the same way.

Checked:

- `remote::rex::tests`, four new: the search order; a folder Finder would miss is remembered and followed when it moves; nothing is written for a folder without a runnable `rex`, a path that is not full, or a `rex` the usual places already reach, directly or through a link; a remembered folder is forgotten once they do; and the note is read only from an owned plain file no one else can write, in an owned private folder, never through a link.
- The built command in a made-up home, with a stand-in `rex` that records its calls: `doctor`, `sessions`, and `setup --dry-run` in a "Rex terminal" wrote nothing; `--version` wrote the note (file 0600, folder 0700); then `sessions` with no Rex environment and a bare PATH ran the stand-in, ahead of the real `/usr/bin/rex`.
- A Codex review of the first version found that the note was read without checking who owned it, that `doctor` and a dry run wrote it, that a stale note was never cleared, and that a home that is not a full path was accepted. All four are fixed and tested above.
- `browser/remote.spec.ts` holds the dialog's new words.

Not checked: on a Mac. Where Rex's Mac app keeps `rex` is not known, so the app does not look inside it; a person who has never run `sidelit` in a Rex terminal still sees the dialog once, with the one command that fixes it.

## Versions on every format, and COMPATIBILITY.md (after 0.12.4)

Built on 2026-12-08 on arthur, headless Linux, at a load of 14 to 22 from other agents' runs (SID-24, SID-26). None of it has run on a Mac, in WKWebView, or against a real Pi.

Changed: every format Sidelit saves or exchanges has a version, listed in `COMPATIBILITY.md`; one with none is read as 0.12 wrote it. Readers pass over fields they do not know and keep them on rewrite in the notes, the recovery checkpoint's top level, the Pi link's requests, the Show switches, and the host's list of documents waiting. Notes, review marks, recovery data, and the window's preferences (now behind a `storageFormat` key, read and written only through `src/storage.ts`) from a newer version are not read, rewritten, or deleted: the window says so in one sentence where they would have shown, and Copy Diagnostics adds "Left alone, saved by a newer Sidelit: …" with formats and a count, never a path. The Pi extension names `protocol` and `oldestProtocol` in its registration and ping; the app checks them before each send and in `doctor`, sends nothing to an extension it cannot use, records no attempt, and says which side to update, with Set Up Agents… for an older extension. Requests carry `v` only to an extension that named a protocol, since 0.12's knows a resent request by its exact bytes. `sidelit.js` and the window send `v: 1`; a newer bridge is not acted on and the preview says so. Setup writes `.format: 1` into the package manifest. The handoff receipt was left without a version.

Where it meets 0.12.4 (rebased on `release-0.12.4`): recovery data from a newer Sidelit is not taken for "never chose", so recovery is not on by default with it, nothing is written over it, and Session & Recovery cannot turn recovery on; Turn off still deletes it and keeps the folder, so off is remembered. The footer's notice that recovery is on is not made due then, and shows only while recovery is on, so the one sentence that the data was left alone is all the window says. That notice's key now goes through `src/storage.ts`. The checkpoint's `unsent` stays in version 1: 0.12.3 refuses a checkpoint with it and offers to delete it rather than misreading it, a version 2 would be refused the same way, and 0.12.4 already writes it under 1; from this version readers pass over unknown fields, `unsent`'s included. `tests/fixtures/compat/0.12.4/recovery/session.json` is written by `checkpoint` (`recovery::tests::write_0_12_4_fixture`, ignored, run once) and read back and rewritten unchanged by a test. `COMPATIBILITY.md` says the window's own calls to Rust (Export as HTML, Print, `restart_after_update`) and exported pages have no version.

`COMPATIBILITY.md` has the seven promises, every flag, exit code, and `--json` shape, the formats, which app and extension versions work together, a proposed retirement rule, and the undecided list of what 1.x does not promise.

Tests: `recovery::tests::newer_recovery_data_is_not_never_chose_and_turns_nothing_on`, `a_checkpoint_0_12_4_wrote_with_an_unsent_request_is_read_and_kept`, and the recovery notice case in `tests/compat-window.test.ts` hold where the two changes meet. What 0.12 wrote and sent, made by its own code, is in `tests/fixtures/compat/0.12` with its Pi extension and `sidelit.js`, and is read by `review`, `baselines`, `recovery`, `log`, `frame`, `integrations`, `agents`, and the host's `waiting` tests, by `tests/compat-window.test.ts`, `tests/pi-bridge.test.ts` (0.12's extension against this app's messages, and this extension against 0.12's), and `tests/bridge-version.test.ts`. Newer data is held untouched in each store's tests; `browser/protocol.spec.ts` holds the composer's notice. `src-tauri/src/documented.rs` holds the page: tests run `sidelit setup`, `doctor`, `sessions`, and every `sidelit-host` command and the host's `sidelit` in each case the page names, and fail when a field or exit code changes without it.

Checked after the rebase on `release-0.12.4`, with this machine otherwise quiet: `pnpm check`; `cargo fmt --check` for both crates; clippy with `-D warnings` for `host`; `cargo test` for `src-tauri` (158, 2 ignored, and 4) and `host` (38 and 28); `python3 scripts/test-install-host.py`; `pnpm test` (975); `pnpm test:browser` (260 of 261: `export.spec.ts` "exports the draft as it stands from Edit" failed once and passed alone, in its file, and five times repeated); `pnpm test:views` (130).

A review by Codex found nine things. Fixed, with tests: a newer notes file, mark, or checkpoint past this version's read bound was treated as damaged, so Delete all, Mark reviewed, or pruning could remove it (each is now read only for its version, up to 256 MiB); a checkpoint from a newer Sidelit written while this one ran was written over; the host's list could pass its bound through a large field inside an entry, and `take` sent fields only the file holds; removing attempted notes, and a receipt saying Pi never started, dropped fields this version does not know; a session whose extension was replaced after the list was made was refused by Rust only after the window recorded the attempt (Rust now checks before capturing or sending, and takes back a Notes batch saved for that send); a receipt in a newer protocol was read, and `sidelit.js` acted on a newer window's messages; the 0.12 log fixture was ignored by `.gitignore`. Not a fault: the recovery fixture's age, since the tests set `savedAt` to now.

Not checked: any of it on a Mac; a real Pi with the new extension; the `runningApps` entries of `doctor`, whose shape the page shows but no test produces; `health` for an unreachable session.

## Recovery on by default, and two stale approvals at Quit (after 0.12.3)

Built on 2026-12-08 on arthur, headless Linux, shared with other agents' test runs (SID-30, SID-96). None of it has run on a Mac, in WKWebView, or in the packaged app: Rust was tested on Linux, the window on the mocked backend in happy-dom and headless Chromium.

Changed (SID-30): recovery is on unless the person turned it off. `recovery.rs` tells the cases apart without a new field: a file says what it says; no file in the private `recovery/` folder means off, which is what every earlier Sidelit left when recovery was turned off; no folder means this copy never chose, so recovery is on and `recovery_status` reports `byDefault`. Turning recovery off deletes the file and keeps (or makes) the folder. A copy that never turned recovery on before 0.12 is on after the update. The footer says once "Recovery is on, so unsaved work comes back after a crash." with **Session & Recovery…** and Dismiss; `src/recovery-notice.ts` keeps it in one localStorage key (`due`, then `seen`), since Rust can tell only until the first checkpoint. A checkpoint now holds the unsent request or unsaved note edit (`unsent`, left out when there is none, so a checkpoint without one is the file 0.12 and earlier write and read): never the draft text a request may carry, a request only with its document's tab, a note edit with its document closed too, never a document on another machine, and checked by `agents::validate_note` in Rust; one that fails is left out and the drafts kept. Restore puts it back in the composer as a draft; a restored request needs **Send the captured version** before Send to Pi, and nothing is sent or saved. Before a request goes to Pi a checkpoint without it is written. The startup dialog names it. Invariant 12 is rewritten.

Changed (SID-96): `install_update` installs without restarting; the window checks the approved drafts, request, and notes again, then calls the new `restart_after_update`, which refuses unless an update was installed in this run. If something changed during the download, Sidelit stays open and says the update is installed and applies the next time it opens (on macOS the plugin replaces the bundle on disk, so the next launch is the new version; not seen on a Mac). Install & Restart again does not download again. Quit during a startup restore waits for it, at most 10 seconds, then asks about the restored drafts, and writes the final checkpoint so a draft discarded there does not come back. Quit before a restore began still quits at once; the saved session stays on disk.

Tests: `recovery::tests` (default on, off remembered across a restart, a 0.11 folder without a file stays off, the unsent request kept and checked, left out past the session limit), `updates::tests`; `tests/recovery.test.ts`, `tests/recovery-notice.test.ts`, `tests/session-dialog.test.tsx`; `tests/quit-stale.test.tsx` (a change during the install by typing and by another program, Quit during a restore, a restore that never finishes, a restored request before Notes loads; each failed before its fix); `browser/recovery.spec.ts` (6: the notice once, turning off through it and staying off after a reload, an unsaved draft and a half-written request back after a reload with nothing sent or saved, a note edit back, on-then-off stays off). Screenshots of the footer notice and Session & Recovery in Stillwater Deep and Light at 1003 and 1504 px were looked at.

A review by Codex found six things. Fixed with tests: a draft discarded at Quit during a slow restore came back; a restored request waited for Notes and could miss the checkpoint and Quit's question; a crash during delivery could bring a request back as unsent; a note edit with its document closed was not kept; a request could push a session past 64 MiB and cost the drafts their checkpoint. The sixth (the patch "reverting" 0.12.3) was main moving during the work; the branch is rebased on it.

Checked, at a load of 10 to 13 on 4 cores: `pnpm check`; `pnpm test` with Node's web storage off (892; 3 timed out while the views ran and passed alone); `cargo fmt --check` and `cargo test` for `src-tauri` (130, 1 ignored, and 4); for `host` (the skill text changed), fmt, clippy with `-D warnings`, and tests (36 and 26); `pnpm test:browser` (249 passed, 2 failed: `document in Source` in two views, Monaco timeouts that passed run alone); `pnpm test:views` (130).

Not checked: any of it on a Mac. The startup restore dialog under a real click in WKWebView: it sits in the window while the window is `inert`. In Chromium a modal dialog there takes a real mouse click (`browser/recovery.spec.ts` forces one past Playwright's own inert check), and the Quit question has always been shown the same way, but nobody has clicked this one on a Mac. A real update download and the restart that follows.
## Export as HTML and Print (after 0.12.3)

Built on 2026-12-08 on arthur, headless Linux, shared with other agents' test runs (SID-54). None of it has run on a Mac: not the native Save dialog, not WKWebView's print panel, and not the exported file in Safari.

Changed: **File → Export as HTML…** draws the draft as it stands in an unseen, read-only copy of the reader, builds the page from that drawing with its own tables of elements and attributes, sanitizes it with DOMPurify, checks it again, and writes one `.html` file where the native Save dialog chooses: light theme, page width, images as `data:` URLs, the Latin subsets of the page's fonts and the KaTeX fonts it uses inside, under a Content Security Policy that allows only inline style and `data:` images and fonts. Web images and links to other files read as their words. Past 16 MiB it is refused; image reads are counted as they arrive, so a page naming a large image many times stops before anything is built. `export_html` writes only a page that begins with the policy, never a document open or granted in Sidelit, never through a link, and takes a name that was free only while it is free. **File → Print…** (Cmd/Ctrl+Shift+P) puts the same checked page in the one part of the window that prints and calls the webview's `print()`. Both are off, with the reason, for HTML, MDX, code, and a page past the Read limit; both work for a document on another machine.

Tests: `service::tests::export_suggests_the_documents_name_and_writes_only_a_new_or_closed_html_file`; `tests/export-page.test.ts` (every case in `tests/html-cases.ts` exported inert, links, styles, images, footnotes, disclosures, nine kinds of Pele diagram and KaTeX copied whole, the check refusing what a failed sanitizer passes, the file's prefix held to Rust's); `tests/availability.test.ts`; `browser/export.spec.ts` (the sample report opened from disk offline in a fresh Chromium with every request refused and counted: it draws, requests nothing, logs no error; the draft from Edit; Print under print emulation and `page.pdf()`; the hostile HTML and SVG cases; a page past the limit; the reasons in the palette; a document on another machine).

A review by Codex found four things. Fixed: a link swapped in at the chosen name between the check and the write could have redirected the write (only the folder is resolved now; the rename replaces a link); a name free when checked could be taken by another file before the write (it is created only while free); the size bound came after building and serializing the page; the command wrote any HTML the window sent. Not fixed: an existing file changed after the Save dialog asked to replace it is replaced, since the dialog's question was about that name.

Checked, at a load of 8 to 15 on 4 cores: `pnpm check`; `pnpm test` (942; `tests/tab-strip.test.tsx` and `tests/documents.test.ts` timed out under load and passed alone); `pnpm test:browser` (253, one view check timed out under load and passed alone; `browser/export.spec.ts` and `browser/svg.spec.ts` again after the review's fixes); `pnpm test:views` (130; four failed while a second Playwright run removed their output folder, and passed alone); `cargo fmt --check` and `cargo test` for `src-tauri` (126, 1 ignored, and 4).

Not checked: printing in WKWebView (that `print()` opens the panel, that only the page prints, page breaks, and the light colors on paper); the native Save dialog's suggested name and its replace question; the exported file in Safari or WebKit (Playwright's WebKit lacks system libraries on arthur).

## Set-up from inside the app (after 0.12.2)

Built on 2026-12-08 on arthur, headless Linux, shared with other agents' test runs (SID-28). None of this has run on a Mac: not the native menu, not the folder dialog, and not the bundle's own path as `current_exe` gives it.

Changed: **Sidelit → Install Command Line Tool…** links `~/.local/bin/sidelit` to the running app's command. It says what is there first: nothing (Install), this app's link (nothing to do), a link to another Sidelit app, meaning a target ending in `.app/Contents/MacOS/sidelit` whose bundle's `Info.plist` names `app.sidelit.desktop` or is gone (Replace, naming the old target, by a temporary link renamed over it after checking again), or anything else (kept; move it aside yourself). Rust replaces only the link the person was shown. A `desktop-test` build, or an app macOS runs from `AppTranslocation`, refuses with a reason. The dialog shows the PATH line for a shell profile, with Copy. **Tools → Set Up Agents…** lists Pi's agent folder and each place setup writes, with its state from `integrations.rs` (not installed, current, from an older Sidelit, yours), and one button installs or updates what is missing or older; Rust installs nothing if the folder it shows has changed since. **Choose Another Folder…** asks in a native dialog in Rust and remembers the folder; **Use the Default** forgets it. Setup remembers the folder in `integrations/pi-agent-folder` beside the installed integrations (folder 0700, file 0600, temporary file and rename, 4 KiB at most, one absolute path; a link or folder there is neither replaced nor removed). `sidelit setup --agent-dir DIR` remembers DIR, `--agent-dir default` forgets it, and `--dry-run` remembers nothing and gives each place's state. The order for Pi's agent folder, in `agent_folder`, used by setup, doctor, the dialog, and Copy Diagnostics (which gives only where the folder came from): `--agent-dir`, `PI_CODING_AGENT_DIR`, the remembered folder while it exists (otherwise setup says it is gone), `~/.pi/agent`. The footer says once per app version when the Pi extension or skill is from an older Sidelit, with **Update…** (opens Set Up Agents; installs nothing) and Dismiss. The welcome page offers both dialogs until one is used or the offer is dismissed. Both actions are in the menu table and the palette, with no keys.

Tests: `integrations::tests` for the folder's order, remembering and forgetting through setup, the private bounded file, every state the dialog shows, installing only what is missing or older, keeping a changed package and a skill of the person's own, and refusing when the folder changed; `setup::tests` for each state of the command line link, replacing only the link shown, keeping a file, a folder, the host's link, and another program in an `.app`, and the `AppTranslocation` refusal. In the window: `tests/setup-notice.test.ts`, `browser/setup.spec.ts` (15), and four new views. Screenshots at 1003 and 1504 px in Stillwater Deep and at 1003 in Light were looked at.

A review by Codex found seven things. Fixed: any link ending in `.app/Contents/MacOS/sidelit` counted as another Sidelit, so another program's command could be replaced; a link or folder at the remembered file's name would have been replaced or removed; Install resolved the folder again, so a folder gone since it was shown sent the extension to `~/.pi/agent`; a failed install still said to run `/reload`. Not fixed: setup follows a symlinked parent such as `~/.local/bin` or `~/.agents/skills`, as `sidelit setup` always has; between the last check and the rename a file put at the name would be replaced, as in `install`; "from an older Sidelit" means a package setup made that differs from this app's, which after a downgrade is a newer one, and Update would put the older back.

Checked, on a machine other agents had at a load of 12 to 28: `cargo fmt --check` for both crates, clippy with `-D warnings` for `host`, `cargo test` for `src-tauri` (124, 1 ignored, and 4) and `host` (36 and 26); `pnpm check`; `pnpm test` (861, before the review's fixes, and the 66 in the six files they touch after); `pnpm test:browser` (235, 1 skipped, 5 failed: the welcome view's one-sentence check, fixed by dropping the offer's label and passing since; a comparison view that passed run alone twice; and two that fail on `origin/main` here too, Compare in `conflict.spec.ts` and the 300 KiB document in `large.spec.ts`); `pnpm test:views` (120, 8 failed, none of them the new views, all timeouts in Monaco, comparison, and MDX views; run again with two workers, 7 of those passed, and `document in Source` fails on `origin/main` here as well).

Not checked: any of it on a Mac or in WKWebView. Whether the folder dialog can be told to show hidden folders (the dialog tells the person to press Command-Shift-Period). A Finder-launched app does not see `PI_CODING_AGENT_DIR` from a shell profile, so the dialog and `sidelit setup` in a terminal can name different folders when it is set.
## Code and other text files, read only (after 0.12.2)

Built on 2026-12-08 on arthur, headless Linux (SID-52). None of it has run on a Mac, in WKWebView, or in the packaged app: Rust was tested on Linux, the window on the mocked backend in headless Chromium.

Changed: any UTF-8 file up to 16 MiB that is not Markdown, HTML, or MDX opens in Source, read only, from File → Open File… (the dialog no longer filters), the `sidelit` command, or a link in a Markdown document (which asks first outside the granted folders, as before). The command reads the file once before handing it over, so a file that is not UTF-8 or is too large is refused in the terminal. In the window it is a document kind of its own (`text` in `formats.ts`): edits are ignored and Save refused in `Documents`, Rust's `save_document` refuses it too, and it never enters a checkpoint, a saved baseline, or a request's capture. Read, Edit, Save, Save As, Check Links, Inspect, and requests are off with their reasons; Find in Source, `--find`, walkthroughs, change marks on refresh, and Compare with Commit work as for Markdown in Source. It has no outline. A link's `#L42` goes to that line. Source highlights 26 languages with Monaco's own grammars, each a chunk loaded the first time a file needs it; JSON and TOML show as plain text. The built frontend grew from 12,579,683 to 12,686,852 bytes (26 more chunks); the Source chunk grew by 4.7 KB. The tree, Quick Open, Search in Files, and the Changed list still list only Markdown, HTML, and MDX. The host's own `sidelit` command still takes Markdown only.

Tests: `cli.rs` (code files, `--find` on one), `service.rs` (opens when granted, refused when not UTF-8, over 16 MiB, a folder, or outside the grants; never saved; not captured by a request), the host's command refusing a `.rs` file with and without `--find`; `tests/text-files.test.ts` (the kind, Source only, edits and Save, a change on disk, no checkpoint or saved baseline, no outline, line anchors, every reason); `browser/text.spec.ts` (`--find` lands on the line, highlighting, Read and Edit off with reasons, typing and Save change nothing, a change on disk is marked, a link opens a `.rs` and a `.yaml` after Rust's confirmation); a new view, "code file in Source". Screenshots of a `.rs` and a `.yaml` at 1003 and 1504 px in Stillwater Deep and Light.

A review by Codex found four things, fixed with tests: a name that only starts with a dot (`.html`) was a document in the window but not in Rust, so it could preview or render; Save As was on for a code file behind a server preview; a request captured open code files, and `store_baseline` would keep one; a line anchor past the end landed on the last line.

Checked, after rebasing on 0.12.2, on a machine other agents held at a load of 18 to 28 on 4 cores: `pnpm check`; `cargo fmt --check` for both crates; `cargo test` for `src-tauri` (115, 1 ignored, and 4); clippy with `-D warnings` and `cargo test` for `host` (36 and 26); `python3 scripts/test-install-host.py`. `pnpm test` with Node's web storage off: 863 of 865, the other two timing out under the load and passing alone (and all 865 passed before the rebase, at a load of 10). `pnpm test:browser`: 212 passed, 1 skipped, 11 failed, every one a first Monaco or composer load over its timeout; all 11 passed run again, and the whole suite passed before the rebase (221, 1 skipped). `pnpm test:views`: 121 passed and one first Monaco load timed out, which passed run again.

Not checked: any of it on a Mac: the native Open dialog without a filter, the command's terminal refusal, highlighting and read-only Monaco in WKWebView, and the size of large code files in Monaco there.

## Images in a document on another machine (after 0.12.0)

Built on 2026-12-08 on arthur, headless Linux, shared with other agents' test runs (SID-95). None of this has run on a Mac, in WKWebView, in the packaged app, or through the real `rex`: the host and the app's Rust side were driven for real on Linux, the window on the mocked backend in headless Chromium.

Changed: the host answers a new request in protocol version 1, `image`, with an image's canonical path, its type by extension, and its bytes in base64 in one line (PNG, JPEG, GIF, WebP, and SVG inside the root, read beneath the held root without following links, at most 16 MiB). The app's `remote_image` resolves a reference against an open remote document as `local_asset` does a local one, asks only for an image in the document's folder or below it or in a folder the person allowed, checks the canonical path the host answers with the same way, and types the bytes itself (an SVG through `svg::check`, others by their first bytes). The grant rule is assumed, not confirmed by the owner. The window draws Markdown images and images in drawn HTML through it, four at a time, shows one only once it loads, and keeps the line `Image on MACHINE: description` on any failure, a host from before images included. Images are read again when their document is read again (a change there, a reconnect, Refresh), not watched.

Tests: the host's unit tests (base64, a folder swapped for a link before an image is read) and an integration test on the real binary (served, a link inside the root answered with its target, wrong type, a folder, too large, outside the root, a link out, a relative path, no path in any error). In `src-tauri`, against a real host: an image needs its document open; a relative PNG, a JPEG named `.png`, and an SVG load; an SVG that is not one, a `.png` holding SVG text, other types, and a missing file are refused; a reference, a link, or a folder link leading out of the document's folder is refused until that folder is allowed, then loads; web, `//host`, `data:`, and `file://host` references, a local path, and a closed document are refused. `browser/remote.spec.ts`: a PNG and an SVG drawn from Markdown and from HTML; outside the folders, a web image, and bytes the page cannot draw keep the line; a host from before images keeps it for every image; images are read again when the document changes there; no local command sees a remote identity. A review by Codex found six issues; fixed: no limit on images asked at once, a broken image replacing a drawn one, and one document's change reloading another's images. Not fixed: the host reads and sends an image that a link leads out of the allowed folders before the app refuses it (the bytes go no further than Rust); a grant checked just before a reconnect to a replaced host can send that host an image path, as `open` and `read` already can; decoding cost within 16 MiB is not bounded beyond what the webview does.

Checked: `cargo fmt --check` and clippy for `host`; `cargo test` for `host` (33 and 26) and `src-tauri` (110 and 4, 1 ignored); `pnpm check`; `pnpm test` (859, with Node's webstorage off); `pnpm test:browser` (209, 1 skipped; in an earlier run under load, `large.spec.ts` and one view timed out and passed alone); `python3 scripts/test-install-host.py`.

Not checked: any of it on a Mac or in WKWebView; a real chart from an agent over a real Rex forward, and how long a 16 MiB image takes over it.

## Quit checks again after the baseline wait, and the comparison closes cleanly (after 0.12.0)

Built on 2026-12-08 on arthur, headless Linux (SID-90, SID-82). None of it has run on a Mac.

SID-90. Quit checked its approvals twice, then waited for pending baseline writes and went ahead on the old approval, so a document that changed during that wait (a watcher refresh or a typed edit) went unseen. It now checks again after the wait, for Quit and for Install & Restart alike. The error screen's Quit and Reload Window wrote the final checkpoint and then left without looking again; they now confirm that what is unsaved is still what was asked about. Other awaits read: Close (checks after the choice, after the save, and again before removing the tab), the request confirmation and the Save to Notes step (checked after each), the session checkpoint in Quit (already checked after), Reload from Disk, and Save. `tests/quit-stale.test.tsx` mounts the app, holds a baseline write, and changes the document during the wait, once by a disk refresh and once by an edit, for Quit and for Install & Restart; both stop with “The session changed during Quit. Try again.”, and the same tests fail without the new check. `tests/error-screen.test.tsx` holds the final checkpoint and edits a draft during it.

SID-82. Closing the comparison after Save Merged left an unhandled “no diff result available” in 17 runs in 20 (the `fixme` test, run twenty times). The cause was Sidelit's cleanup, not only Monaco: it disposed the comparison's original model as the diff editor closed, but Monaco disposes the editor's view model a tick later (`_deferredDiffModelRefDisposals`), and until then it can still be computing. A computation that finds its model gone gets nothing from the diff worker and throws. Disposing the editor first, or calling `setModel(null)` first, did not help; keeping the model did (6 of 6). Emptying the kept model on close traded that for a different unhandled error (a line range error, 4 runs in 20), so Source now keeps the compared model untouched and disposes it with the document (`disposeSource`); a later comparison sets its text again. The cost is that a document's last compared version stays in memory until its tab closes. No handler hides anything: the fixture's list of ignored page errors is gone, and the `fixme` is a test that runs five Save Merged rounds in one page (marked slow for a busy machine).

Checked: that test 20 of 20 in a row (`--repeat-each 20`) after 17 of 20 failing before; `pnpm check`, `pnpm test` (with and without Node's web storage), and the whole browser suite, counts in the commit report. Not checked: the packaged WKWebView, where Monaco's worker timing may differ; a real baseline write that is slow; the Rust side, which did not change.

## Granted files opened one folder at a time (after 0.12.0)

Built on 2026-12-08 on arthur, headless Linux (SID-93). None of it has run on a Mac.

Changed: a file read after a grant check is opened by its canonical path from `/`, one name at a time with `openat` and `O_NOFOLLOW`, so a folder above it swapped for a symlink between the check and the read is refused rather than followed (`files::open_beneath`, `open_canonical`, `read_canonical`). That covers opening and reading documents, images, preview stylesheets, scripts, images, and fonts, linked documents read by Check Links, files read by Search in Files, and documents captured for a request. Save opens the document's folder that way once, then reads and compares the hash, writes and syncs a temporary file, renames it over the document, and syncs the folder, all relative to that held folder; Save a Copy, New, and Save As take a new name in the same way, replacing nothing. A refused Save is a conflict with no snapshot, as a failed read was before. On Linux the folders on the way are opened with `O_PATH`; on macOS they are opened to read, so a folder that can be searched but not read now refuses its files. The host's own walk beneath its root is now this one. Identities, hashes, and snapshots of ordinary files are unchanged; a path granted through a symlink was made canonical at grant time and still opens.

Not changed: listing a folder (the tree, file-name search, the walk behind Search in Files and request captures) still reads it by path after checking it, so the same swap can show the names in a folder outside the grant, though no file there is read and no path there opens. Check Links and request captures still ask by path whether a file exists, so a swap can report that of one outside. Watching is by path, so a swap can watch a folder outside, which only sends the window a bare "something changed", and the read that follows is refused. Git status, through libgit2, reads by path. Recovery checkpoints, saved baselines, and review notes are the app's own files in its own data folder, not under a grant, and are unchanged.

Tests: `files::tests` swap a folder for a link between the check and the read, Save, and a write, and hold that the outside file is neither read nor written and no temporary file is left there; that a save whose folder was already held writes into that folder and keeps the file's permissions; and that taking a new name never replaces. `service::tests` do the same between `Service::document`, `image_target`, and `local_asset` and the reads that follow them, for a document's Read and Save, an image, and a preview's stylesheet and image.

A review by Codex found no descriptor leak and two things fixed here, without new tests: the host opened its root by path after checking it, so the same swap at startup could hold another folder under the root's name (it now opens it as above), and a macOS volume that refuses `RENAME_EXCL` with `ENOTSUP` now falls back to a hard link, as `ENOSYS` and `EINVAL` did. Not fixed, all as before this change: Save's final rename replaces whatever is at the name by then, so an external write between the hash check and the rename is lost (POSIX has no rename that compares); a process that can write in the folder can replace the temporary file before the rename; a temporary file whose removal fails after a failed Save is left, silently. Also as noted above: listings by path, the existence checks in Check Links and request comparisons, and folders on macOS that must be readable, not only searchable (`O_SEARCH` would avoid that, untried).

Checked: `cargo fmt --check` for both crates, clippy with `-D warnings` for `host`, and `cargo test` for `src-tauri` (111, 1 ignored, and 4) and `host` (35 and 25). `folder-bench` before and after, run in turn, on a machine other agents had at a load of 13 to 20 on 4 cores, so the numbers mostly measure the load: listing and file-name search were unchanged, within budget either way; content search for 200 matches took 503 to 680 ms before and 384 to 1268 ms after (fastest 503 before, 384 after), over its 300 ms budget as it already was; the 256 KiB open stayed at 0.2 ms. Content search reads each folder's files beneath the folder, opened once, rather than walking from `/` for each file. Nothing in the window changed, so `pnpm check` and `pnpm test` were not run.

Not checked: any of it on a Mac, where the folders on the way are opened to read rather than with `O_PATH`, the no-clobber rename is `renameatx_np` with `RENAME_EXCL`, and whether opening a protected folder such as Documents to read asks the person anything the old path-based open did not (the app already lists and watches the folders it opens). The Rust tests run there in CI.

## Documents handed over while Sidelit was away (after 0.11.1)

Built on 2026-12-08 on arthur, headless Linux, shared with another agent's test runs (SID-92). None of this has run on a Mac, in WKWebView, in the packaged app, or through the real `rex`: the host and the app's Rust side were driven for real on Linux, the window on the mocked backend in headless Chromium.

Changed: when an agent runs `sidelit` on a machine with the host and no app takes the request (none connected, or none answering in 3 seconds), the host keeps it in `~/.local/state/sidelit/waiting.json` (folder 0700, file 0600, temporary file and rename under a lock; paths, times, and the request's own fields, never text; 200 entries and 8 MiB at most, each path once) and the command prints `sidelit: no Sidelit app is connected to MACHINE; kept for when one connects` or `sidelit: the Sidelit app did not answer in time; kept in case it was not opened` and exits 0. With no host running, or an app that refused, nothing is kept and the old messages and exit 1 stand. New protocol messages within version 1: `waiting`, `take`, `dismiss`, and the event `waitingChanged`; a host without them answers `unknown_op`, which the app takes as no list. `sidelit-host doctor` counts the documents waiting. The app asks for each machine's list after `hello` and after each change, and opening one grants and queues it as an `openRequest` does. The window's status footer says how many are waiting, with Show and Dismiss; Open on Another Machine lists them under "Handed over while Sidelit was away", to open with their walkthroughs or dismiss, one or all. Nothing opens by itself. In the "host not installed" state, Copy and Try Again now share one row.

Tests: the host's unit tests (the store: bounds, the duplicate rule, a newer or broken file, a file others could write, permissions, leftovers; a late queued answer) and integration tests on the real binary with real sockets and temporary state folders (kept and bounded and surviving a restart, a newer and a broken file, take and dismiss seen by a second client, a client that never asks, the command's words and exit codes, doctor's count, nothing about a document on standard error, and the skill's quoted messages held to the binary's). In `src-tauri`, against a real host: the list on connect, a change event, take granting and queuing with stops, dismiss, another client dismissing, a disconnect, a host without the list, and a burst of changes asking a few times. In the window: `tests/waiting.test.ts`, `tests/frame.test.ts`, `browser/waiting.spec.ts` (9), and two new views. A review by Codex found seven issues; fixed with tests: a list file not the user's own was believed, a host killed mid-write left a second copy, a queued answer arriving just as the host stopped waiting was lost, and every change event started a thread; fixed without a test: a `take` answered by a host the label then left could still grant. Not fixed: two hosts of one user share the list and each tells only its own clients; set-aside unreadable files are kept, not counted.

Checked: `cargo fmt --check`, clippy as CI runs it, and `cargo test` for `host` (57) and `src-tauri` (101, 1 ignored); `pnpm check`; `pnpm test` (777); `pnpm test:browser` (189, 1 skipped), with `drift.spec.ts`; `python3 scripts/test-install-host.py`. Every command in the skill's host section was run against a real host with and without a stand-in app.

Not checked: any of it on a Mac. Whether a Mac that sleeps leaves its connection open long enough for requests to go unanswered rather than unconnected, and how the person meets a request their app queued on waking. The notice and the dialog in WKWebView and at the window widths the person uses, beyond the 1003 px screenshots.

## Local SVG images drawn (after 0.11.1)

Built on 2026-12-08 on a headless Linux host, arthur, against the browser mock in Chromium only (SID-48). Nobody has seen it in the packaged app on a Mac, or in WKWebView.

Changed: `image_data` reads a `.svg` file under the grants and 16 MiB bound PNG and JPEG have, and returns its bytes unchanged as a `data:image/svg+xml` URL, which the Markdown image view and an image drawn from raw HTML set as an `<img>`'s `src`, in Read and Edit. Rust first refuses a file that is not an SVG document: not UTF-8, not well-formed XML, with a DTD, with an entity other than XML's five, or without one `svg` root in the SVG namespace (`src-tauri/src/svg.rs`). It does not strip or refuse scripts, handlers, links, or external references: in an image neither engine runs, loads, or follows them, and a list of what to refuse would be a sanitizer to keep up. An SVG that gives no width or height draws at its `viewBox` size, capped by the column, rather than at 300 by 150; one with neither draws at 300 by 150. Its own colors stay in every theme. The CSP is unchanged: `img-src 'self' data:` already allowed the URL. `samples/Readme.md` shows a diagram from `samples/assets/flow.svg`.

Tests: `src-tauri/src/svg.rs` and `service.rs` hold the type check, the viewBox size, granted and ungranted folders, a symlink out, remote and `//host` references, a `.svg` that is PNG bytes or HTML, a DTD, a `.svgz`, and a file over 16 MiB. `browser/svg.spec.ts` serves six hostile files through the mock: a `<script>`, an `onload` and `onclick`, `<image href>` and `<use href>` to a remote host, an `<a href>` and a `javascript:` link, a `<foreignObject>` holding HTML with a script, frame, and image, and a remote stylesheet, `@import`, font, and paint server. Each draws as an image in Read and Edit; hovering, clicking, and double-clicking each sets no flag, opens no dialog or window, sends no request off the page, calls no `open_link`, and leaves the URL as it was; only `<img>` elements carry the files, and none of their markup or text is in the page. A plain page shows the same files do run and reach out when parsed as markup. Sizes, a refused file, and a remote SVG, which shows the usual failure text, are checked at 1003 px. The round-trip corpus gains SVG images in Markdown and raw HTML.

A review by Codex found one defect, fixed with a test: checking resolved every element's namespace prefix against each binding in scope, so a 16 MiB file naming the oldest of 120 bindings on every element took 29 seconds in a debug build; only the root's is read now. Its note that the hostile test attached its observers after the first draw was right too; the test draws the page again under them. Not taken up here: a process that can write to a folder above an image can swap it for a symlink between the grant check and the open, since `O_NOFOLLOW` covers only the last component. That is so for every image and asset already, and needs opening relative to a held directory across `files.rs`. (Closed for reads and Save after 0.12.0; see "Granted files opened one folder at a time".)

Checked: `pnpm check`, `pnpm test` (826), `cargo fmt --check`, `cargo clippy --all-targets -D warnings`, `cargo test` (72 and 4), `pnpm test:browser` (153, one skipped as on main), and the README views in all four settings.

Not checked: any of it on a Mac or in WKWebView, where WebKit is documented to treat an SVG in an `<img>` as an isolated image document with scripting and external loads off, as Chromium does; Playwright's WebKit could not run on this host without system packages.

## The safe part of raw HTML drawn (after 0.11.1)

Built on 2026-12-08 on a headless Linux host, arthur, against the browser mock in Chromium only (SID-47). Nobody has seen it in the packaged app on a Mac, or in WKWebView.

Changed: in Read, a bare pair of `kbd`, `sub`, `sup`, `mark`, `u`, `ins`, `del`, `s`, `small`, `b`, `i`, `em`, `strong`, or `code` in one paragraph hides its tags and wraps the text between in that element by a decoration, and `<br>` is a line break. `<details>` and `</details>` standing as blocks around Markdown become a disclosure button with `aria-expanded`, opened by pointer, Enter, or Space; `<details open>` starts open, and which are open is the reader's, held by document path outside the document, kept across a read from disk. Find, and stepping to a change, open the closed ones around where they go, once per step. `<div align>` around blocks aligns them. A block complete in itself is checked by a tokenizer, sanitized by DOMPurify with the tags and per-tag attribute checks in `src/html-allow.ts`, read again node by node, and built with `createElement` from the list's own names; its links have no `href` and go to `open_link`, its images load through `image_data`. Unpaired, misnested, attribute-carrying, unclosed, or unlisted HTML stays text. `<kbd>` is a key on the raised fill, `<mark>` the warning fill, and an HTML table looks like a Markdown one.

Found on the way: Crepe already keeps every tag byte for byte through edits around and between them; nothing needed the gate. A Markdown table cell with `<br>` is re-padded on an edit in the table, as any table is. Text in a one-block HTML element cannot be found with Find.

Tests: the Crepe round-trip corpus gains each drawn form and `samples/Readme.md`, kept exactly through an edit elsewhere, through text typed inside each form, and through random transactions by the block-by-block writer. `tests/html-allow.test.ts` and `tests/html-draw.test.ts` hold the list, the checks, the limits, and what is drawn; `tests/html-cases.ts` lists about fifty unsafe inputs (script, handlers, `javascript:` and `data:` URLs, frames, objects, forms, style, SVG and MathML, base, meta refresh, link, remote images, clobbering, malformed and deep markup, noscript, template and namespace mutation, split inline pieces). `browser/html.spec.ts` reads them all as one page in Chromium, clicks and hovers what is drawn, and finds no script run, dialog, request off the page, navigation, or element or attribute off the list; it runs the real sanitizer on each case. It also holds that no tag of the sample shows in Read, the disclosures by pointer and key, Find inside a closed one, keys in Read changing nothing, and Edit showing the source. A review by Codex found five defects, fixed with tests: a `//host` image or link became a UNC path on Windows before the folder check (Markdown images too; fixed in Rust), nested disclosures marked each block once per level, images from HTML had no count limit, the opening-tag pattern tried overlapping whitespace runs, and the check before the sanitizer used JavaScript's whitespace rather than HTML's.

Checked: `pnpm check`, `pnpm test` (824), `cargo test`, `pnpm test:browser` (150, one skipped as on main), and the new view in `pnpm test:views`.

Not checked: any of it on a Mac or in WKWebView, whose parser DOMPurify runs on there, VoiceOver on the disclosures, and the Rust host check on Windows.

## GitHub alerts and footnotes drawn (after 0.11.1)

Built on 2026-12-08 on a headless Linux host, arthur, against the browser mock in Chromium only (SID-49). Nobody has seen it in the packaged app on a Mac, or in WKWebView.

Changed: in Read, a quote whose first line is only `[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, or `[!CAUTION]`, in any case, with something after it, shows the kind's word and icon in place of the marker; a footnote reference is a raised number, numbered by first reference, that leads to its note, and the note's arrow leads back to the first reference, by pointer or by Enter and Space. A note nothing refers to keeps its label; `[^x]` with no note stays as written in the secondary tone. All of it is decorations and widgets built from fixed strings and numbers (`src/github-draw.ts`); Edit draws none of it, as with math. The alert keeps the quote's neutral rule, and the icon's color (periwinkle, mint, orchid, sand, coral) only repeats the word.

Found on the way: Crepe's writer escapes every `[` in text, so the first rich edit anywhere wrote `> [!NOTE]` as `> \[!NOTE]`, which GitHub no longer draws as an alert, `[^x]` with no note as `\[^x]`, and a two-space break after a marker as `\`. A remark plugin (`src/github-syntax.ts`) now writes markers, quotes that only look like alerts, and unmatched `[^x]` bare where remark cannot read them as anything else, and the break as two spaces. The gate holds back a source that escaped a marker, in any form, or escaped a reference to a note that exists. Still rewritten, reading the same: a note's continuation lines are indented four spaces, a note that starts on the next line is joined to its label, a list straight after a marker gets a blank quote line before it, and an escaped `\[^x]` with no note is written bare.

Tests: the Crepe round-trip corpus gains alerts, footnotes used once and twice, a reference with no note, a note nobody refers to, and `samples/Notes.md`, each kept exactly through an edit elsewhere and driven through random transactions by the block-by-block writer (which also types `^` and `[!NOTE]` now). Edits inside an alert and inside a note keep the marker, its break, the labels, and the indentation. `tests/github-draw.test.ts` holds what is drawn; `tests/changes.test.ts` marks an alert whose kind changed. `browser/alerts.spec.ts` holds that no alert shows its marker in Read, Edit shows it, a reference leads to its note and back, and keys and clicks in Read change nothing. The view checks visit the sample in all four settings with no findings. A review by Codex found five defects, fixed with tests: an alert written only in entities passed the gate, labels were matched by JavaScript case rather than GFM's (final sigma), a page of very many references could exceed the argument limit while drawing, the gate's check was quadratic in repeated escapes, and a reference typed in Edit was not numbered in Read.

Checked: `pnpm check`, `pnpm test` (777), `pnpm test:browser` (141, one skipped as on main), and the new view in `pnpm test:views`.

Not checked: any of it on a Mac or in WKWebView, VoiceOver on the references and the way back, and GitHub's own rules, which were taken from its documentation as remembered: the marker in any case, alone on the quote's first line, with content after it, and only at the top level. The rich editor cannot change a footnote label; Source can.
## Documents on another machine in the window (after 0.11.1)

Built on 2026-12-08 on arthur, headless Linux, shared with another agent's test runs (SID-89, step 5). None of this has run on a Mac, in WKWebView, in the packaged app, or against a real host through the real `rex`: every check below drives the real frontend on the mocked backend.

Changed: File → Open on Another Machine… (also in the ⌘K palette) lists the machines Rex knows with each one's state in words, connects, says plainly when Rex is missing, no machine is listed, the host is not installed or too old (with the install line and Copy; the app runs nothing there), newer than the app, or not connected and why, and lists the folders and Markdown the host serves by keyboard, with a field for a path. Rust's native confirmation is the only question. An agent's request from a host opens its document with its walkthrough. A document there is a normal tab that says "on" and the machine, with the footer showing; it opens in Read, Edit is off with "On arthur: read only", Source is read only, and Save, recovery, session restore, saved baselines, notes, requests, Compare, Check Links, Git, and Inspect are off in `availability.ts` and refused in the code path (`api.ts` refuses a remote identity in every local command). Save As keeps a copy on this Mac through the native Save dialog. Images show a line naming the image and the machine. A change there refreshes the page with marks against the baseline in memory; Mark reviewed works. A drop keeps the page with one footer line and Reconnect; reconnecting catches up. A replaced host marks its documents unavailable, with Open Again. Machines connected to are remembered by label in one localStorage key and reconnected after startup without waiting. A new Rust command, `open_web_link`, opens http, https, and mailto links from a document with no local path.

Tests: `tests/remote.test.ts` (identities, links, remembered machines, state words, the store, availability, menu state, history, the toolbar, and the api guard) and `tests/remote-mount.test.tsx` (the app on a mocked backend, in Read and in Source: no remount through appearance, a change there, a drop, or a reconnect; Edit, Save, requests, Compare, and Check Links refused by menu and key; no local command called with a remote identity; no remote document in a checkpoint). `browser/remote.spec.ts` covers opening by request with a walkthrough and from the dialog by keyboard and by path, every dialog state, Read, Edit off, Source read only, a change marked and marked reviewed, a drop, Reconnect, catching up, a replaced host, a remembered machine reconnecting at start and being forgotten, a slow machine not holding up local work, links, each refused action, Save As, and closing the tab; after every test it fails on any local call with a remote identity and on any document write. The view checks visit the dialog listing machines, with the host not installed, and listing a folder, and a document there connected, changed, and not connected; the dialog was given one height so a list arriving moves nothing. A review by Codex found five defects in the window, fixed with tests that failed before: Open Again kept a replaced host's text, a document deleted there looked current, a watch asked for during a drop was never armed again, a stale failed read could mark a reopened document unavailable, and a path with a line break escaped the window's guards (the store and `api.ts` still refused it). Monaco also named a remote document as a local file; it now has a scheme of its own, with no test. Not fixed: a host under the same label, machine name, and folder counts as the same host in Rust, so its grants carry over; the host has no identity of its own to tell them apart.

Checked: `pnpm check`, `pnpm test` (770; `tests/tab-strip.test.tsx` timed out under load and passed alone), `pnpm test:browser` (173 before the review's tests; four view checks of the composer and Notes timed out at a load average of 14 and passed alone), `browser/remote.spec.ts` (26) with `drift.spec.ts`, and `cargo test` for `src-tauri` (98, 1 ignored) and `host` (46), and `pnpm test:views` (112). With `TMPDIR` set deep inside the checkout, one Rust test in `remote` fails because the Unix socket path grows past its limit; it passes with the usual `TMPDIR`.

Not checked: any of it on a Mac. Whether `open_web_link` opens the browser from the packaged app. How the native confirmation from `remote_choose` looks and reads beside the dialog. Whether a reconnect after sleep or a network change reaches the window as the mock's `remote-state` events do. Scrolling position across a refresh is kept by the editor replacing its text in place, as for a local reload; no test measures it for a remote document.

## Read past 256 KiB, and line marks in Source (after 0.11.0)

Built on 2026-12-08 on a headless Linux host, arthur (AMD EPYC-Milan, 4 cores), shared with another agent's benchmarks; load averages of 1.4 to 11 (SID-88). Nobody has seen any of this in the packaged app on a Mac, or in WKWebView.

Changed: a Markdown document over 256 KiB still opens in Source, without a parse. Read now draws it on request, after the fidelity gate, which keeps its reasons; Edit is off, and the toolbar, the native menu, the palette, and the keys say why in one sentence. The limit for Edit is checked when Edit is chosen; a page already in Edit stays there as it grows. Past 512 KiB Read is off too, and a page shown rendered that grows past it goes to Source. In Source past 256 KiB, change marks, the outline, and the unsaved-changes text read lines; no Markdown parse follows typing there. Read parses, since its marks sit on rendered blocks. Choosing Read on a large document the gate keeps in Source says why.

Found and fixed on the way: in Read (at any size), a code block's own editor kept its keymap, so Backspace at the start of a one-line code block turned it into a paragraph, and the draft changed. The rich editor now refuses every document change while it is not editable, except its own replacement from the draft and Crepe's automatic trailing paragraph. `browser/read.spec.ts` presses keys in Read in a paragraph, a code block, and a table, and failed before the fix.

Measured (docs/performance.md, "Past 256 KiB"): in Source, opening 1 MiB took 648 ms and 8 MiB 848 ms; a key press 20 and 31 ms; the work after a pause none over 50 ms at 1 MiB and 85 ms at 8 MiB. Read drew 300 KiB in 2.7 s and 512 KiB in 4.1 s (5.3 s at a load of 10); 1 MiB took 9.6 s and 2 MiB 21 s, measured once each with the limit raised, which set the limit for Read at 512 KiB.

Tests: `tests/app-mount.test.tsx` opens a 300 KiB document in Source, reads it, holds Edit off by button, key, and menu, switches Source, Read, Source with a clean and a dirty draft, changes appearance without a remount, and shows marks and the outline in Source with no call to the Markdown parser (it fails when Source parses). `tests/documents.test.ts`, `tests/menu-table.test.ts`, and `tests/headings.test.ts` hold the store, the reasons, and the line outline. `browser/large.spec.ts` opens a 300 KiB document in Source, reads it rendered, and finds Edit off with its reason in the toolbar and the palette. The view checks visit it in Read. A review by Codex found four defects that are fixed with tests that failed before: Switch Between Read and Source did nothing behind a server preview, a page pasted past 512 KiB stayed rendered, Read on a large gated document said nothing, and the line outline took a backtick line with a backtick in its info string for a fence.

Not checked: any of it on a Mac or in WKWebView, where drawing times differ. The limits count characters, not bytes, so a document of 180,000 CJK characters (about 527 KiB on disk) counts as 176 KiB. Two changes far apart in a large document are marked as one, by lines as by passages, because the comparison between them is bounded. In Source past 256 KiB a rewritten line is marked even when it means the same, and the outline leaves out setext headings and headings in quotes or lists. A conflict comparison that is typed into past 256 KiB while the page is rendered still parses after a pause.

## Markdown written block by block (after 0.11.0)

Built and measured on 2026-12-08 on arthur, headless Linux, shared (SID-87). [docs/performance.md](docs/performance.md#writing-markdown-block-by-block) says how it works.

Changed: the rich editor keeps each top-level block's Markdown by its node and writes only the blocks a transaction made (`src/markdown-blocks.ts`). The draft still comes only from a real editor transaction. A list, quote, or footnote right after a list is written with the blocks before it; a document holding any other kind of block is written in full. Before Save or Save a Copy, and when the editor closes, the last draft written block by block is compared once with a full write. If they differ, the full write becomes the draft as an edit, that editor writes in full from then on, and one line with no text goes to the error log. A review found that pressing Enter twice at the end of a document lost the second empty line on Save, on main as well; that is fixed, with a browser test.

Tests: 4,020 random real-editor transactions over the Crepe round-trip corpus and 36 generated documents, each compared with a full write byte for byte (about 20 s in two files, run in parallel); removing either exception fails them. Unit tests cover the fall-backs, idle warming, a changed serializer, the check finding a difference, and Save reading the corrected draft.

Measured: `pnpm bench:browser`, taken in turns three times each at a load average of 2.2 to 2.8: the key press in 256 KiB with changes marked went from a median of 211 ms to 70 ms, over 60 keys each (budget 33 ms). A profile puts Markdown at 1 ms of the key.

Checked: `pnpm check`, `pnpm test` (728; `tests/tab-strip.test.tsx` failed once under load, as before, and passed when rerun), `pnpm test:browser` (132), `pnpm test:views` (96), and `pnpm bench:browser`.

Not checked: no Mac numbers, and none in WKWebView or a release build. The check before Save has never found a difference outside the test that forces one, so the correction path has run only in unit tests. Idle warming uses `setTimeout` slices, not timed in WebKit. Under happy-dom, each replacement of the editor's state (`replaceText`, and milkdown's `replaceAll` before it) keeps about 5 MB that garbage collection does not free; whether a browser keeps it is not known.

## What a key press costs in a large document (after 0.11.0)

Profiled and measured on 2026-12-08 on a headless Linux host, arthur (AMD EPYC-Milan, 4 cores), shared, at a load average of 1 to 5 (SID-87). [docs/performance.md](docs/performance.md#where-a-key-press-goes) has where the time goes.

Changed: two style rules no longer restyle the whole document on each key (an `:nth-child(… of …)` rule in `style.css`, and Crepe's `:has()` toolbar rule, which Rich.tsx now takes from `src/crepe-toolbar.css`); the unsafe-link filter looks only at the part an edit changed before comparing whole documents; code block decorations skip the inside of paragraphs while editing and keep each block's column count; and a reload from disk keeps the nodes of blocks that did not change, so ProseMirror no longer compares the whole document on each later key. Nothing changed in how the draft is updated. Tests: the filter against the full check over 400 random edits, the replacement against milkdown's `replaceAll` with the real editor, the theme files against Crepe's, and browser tests for the first block's margin with widgets before it, the toolbar hiding behind a link tooltip, and code block marks while editing.

Measured: in `pnpm bench:browser`, taken in turns three times each, the key press in 256 KiB with changes marked went from a median of 239 ms to 218 ms (budget 33 ms). Writing the whole document as Markdown is now about 70% of a key.

Checked: `pnpm check`, `pnpm test`, `pnpm test:browser`, `pnpm test:views`, `pnpm bench:browser`.

Not checked: no Mac numbers, and none in WKWebView or a release build; the style costs are Chromium's, and WebKit's `:has()` and `:nth-child(of)` invalidation may differ.

## A performance budget (after 0.10.3)

Built on 2026-12-07 and 2026-12-08 on a headless Linux host, arthur (AMD EPYC-Milan, 4 cores), shared and loaded: the load average was 7 to 16 throughout (SID-21). [docs/performance.md](docs/performance.md) has the budgets and the full table.

Measured: in a generated 256 KiB Markdown document, change detection, the outline, the unsaved-changes text, stepping through 200 changes, the fidelity gate, and Check Links (`pnpm bench`, Node); opening the document to the first frame with its text and the key press to the next frame while typing (`pnpm bench:browser`, headless Chromium with the mocked backend); in a folder of 50,000 documents, listing, file-name search, content search, and opening a 256 KiB file with its hash (`folder-bench`, release build on ext4, through the real `search.rs` and `files.rs`); and the largest diagrams within the new limit.

Changed: changes, the outline, and the unsaved-changes text now wait until typing pauses for 250 ms, instead of running in every keystroke; any other change of text works them out at once. Stepping, Revert this, Mark reviewed, an outline click, and attaching unsaved changes to a request work them out from the current text when the drawn ones are behind. Revert this and Mark reviewed then act only if the changes are still the list the bar showed; if typing changed the list, the bar shows the new one and nothing happens until the next press. Stepping goes on from where the selected change is now, and an outline click goes to the same heading (by level, text, and which of those it was) in the outline as it is now. Tests in `tests/app-mount.test.tsx` and `tests/feedback.test.tsx` show each, and that typing does no change or outline work until one computation after the pause. Five of them fail on the App before this work; eight more, added after a review found Revert this, Mark reviewed, stepping, and outline clicks acting on a list typing had changed, fail on the first version of it. Timing in those tests uses fake timers, so a slow machine cannot pass the pause between a keystroke and a check. An HTML outline counts lines once rather than from the start for each heading, held to the old output on 400 generated pages. Each Markdown text is parsed once for all its readers. Content search passes over a file without the query before folding it line by line. A diagram nested more than 8 groups deep shows its source and "This diagram is too large to draw." instead of drawing.

Missed, by the median, with a load average of 2 to 5: a key press in 256 KiB (232 ms against 33), the work after a pause (370 ms against 100), opening 256 KiB (2.4 s against 1 s), every whole-document computation in Node (4 to 6 times), and a content search with no match (731 ms against 300). With a load of 8 to 11 the same runs were about a third slower. Crepe writes the whole document on each transaction (invariant 2), which is about half the keystroke; the work after a pause still blocks the main thread once.

Checked: `pnpm check`, `pnpm test`, `cargo fmt`, `cargo clippy --all-targets -D warnings`, `cargo test`, and `pnpm test:browser` three times. The browser suite showed a race in the request spec under load (Pi's status reply, polled every 1.5 s, replaced the receipt before the spec looked). It failed twice in seven runs on this branch and not in four on main; the race is in the spec on both, and this branch may make it likelier. The spec now holds the reply until the receipt is seen, and passed 32 runs. The read spec failed once at a load of 16 and passed the next 20 runs. After rebasing onto the view checks, the 127-test suite passed twice in three runs; the third failed once in "changed on disk · Deep 1280", where typing into the editor lost a character at a load of 13, and that view and the comparison then passed 24 repeated runs. In `pnpm test`, `tests/tab-strip.test.tsx` "watches a tab that opens after the strip mounted" fails about one run in six under load, on main as well.

Not checked: no Mac numbers, and none in WKWebView, which lays out and runs JavaScript differently from Chromium; the numbers here are from a loaded machine and moved by up to a third between runs. The diagram limit was measured on generated diagrams only, and the nesting count is its own reading of statements, not Pele's parser; it errs toward drawing, so an unusual source can nest deeper than it counts, within the character and edge bounds.

## View findings fixed (after 0.10.3)

Done on 2026-12-08 on a headless Linux host (SID-83, SID-84), against the browser mock in Chromium only. The six gap findings and four of the six slow findings are gone from `browser/views/known.ts`; two slow findings, one empty finding, and one left-alone finding remain.

- A dialog's paragraph has a 12px margin (it was the browser's 13.5px), and every checkbox a 0 margin (it was 3px), so Chromium and WebKit draw the same; the Select note checkbox keeps 4px above it, beside the note's first line. A tree row keeps its 12px plus 16px a level; the gap check allows that one indent, with a self-test.
- The palette, Quick Open, Search in Files, and Check Links sit 12% of the window from the top, at most 96px, instead of centred. The result list of Quick Open and Search in Files is a fixed height, empty or full, so the Close button stays put. At 1280×860 Quick Open went from 378 high at top 241 to 546 high at top 96; at 720×480 its top moved from 51 to 58. Check Links sits at the same top and is as tall as what it lists, so its note and Close button still move down when links that need attention arrive: a fixed list would leave a blank box when every link works. Those two findings stay listed.
- The session row in the composer is 28px high as a line and as the picker (the picker was 29, the line 24), and a waiting status line in a dialog is as tall as the text that replaces it, so the composer's footer and Quick Open's Close button no longer move when answers arrive.

Not seen on a Mac: any of this in WKWebView. The taller empty lists, the dialogs sitting higher, and the checkbox spacing have not been looked at by a person.

## Checking a view, by machine (after 0.10.3)

Built on 2026-12-07 on a headless Linux host (SID-74). `browser/views.spec.ts` makes seven of the eleven checks in "Checking a view" on the real frontend in headless Chromium, against the browser mock. Nothing in `src/` or `src-tauri/` changed for it, and no pixels are compared.

Views (40, in `browser/views/views.ts`): welcome; a document in Read, Edit, and Source, and Read with every Show switch on; the sidebar's Files, Outline, Changed, and Requests (with and without the switches), and Files, Outline, and Changed with nothing in them; Quick Open, with results and with none; Search in Files; the Command Palette; the selection actions; the composer for the whole document, with a quote (with and without the switches), sent, and settled; Notes, with and without the switches, and with none; the Changes bar; Find; changed on disk; the comparison; an HTML preview; the MDX split; the close prompt for unsaved changes; Session & Recovery; Keyboard Shortcuts; a walkthrough; Check Links; Compare with Commit; Dev Server; and the status footer.

Configurations: Stillwater Deep and Stillwater Light, at 1280×800 and at the 720×480 minimum, with the bundled IBM Plex Sans as the interface font. `pnpm test:browser` runs every view in Deep at 1280 and Light at 720, on every pull request; `pnpm test:views` runs Deep at 720 and Light at 1280, as a second CI job beside it. Leaving a view alone is checked once per view, in Deep at 1280.

What each check measures, and what it cannot:

- **Text sizes.** The computed font size of every visible text in the chrome against the `--text-*` sizes in `src/style.css` and the document size. It reads what Chromium computes, so a size WebKit computes differently is not seen.
- **Gaps.** Every computed padding and margin, and flex and grid gaps, against the spacing scale `tests/spacing.test.ts` uses, with its exemptions for the editors. Percentages, keywords, and negative margins are skipped, as the static test skips them. It sees each box's own spacing, not the distance between two boxes.
- **Contrast.** Each text in the chrome against the fill under it, laying translucent fills over the ones beneath, with the bands from `tests/palette.test.ts`: 4.5:1 for text, 3.5:1 for hint text on a panel or raised fill. Faint and disabled text is skipped, as the bands skip it. Text over an image, a gradient, or a shadow is measured against the flat fill behind it.
- **Hover and keyboard.** The pointer goes over each control and each element a `:hover` rule reveals from (two rows of each kind in a list); whatever appears is then looked for on keyboard focus of the controls near it. Tab then walks the view: every button, link, field, and control must be reached, a one-stop list (`useRoving` in `App.tsx`) counts as reached at its stop, and two kinds reached by keys rather than Tab are listed in `REACHED_OTHERWISE` with how. In an editor or a preview frame, Tab is not pressed (it would type); focus moves on to the next control. Hover that changes only a color is not measured.
- **Empty.** Six views with nothing in them: one sentence and at most one primary button.
- **Slow.** Eight views drawn with a backend answer held: on release, no element already drawn moves or changes width by more than half a pixel. Only the topmost moved element of a group is named.
- **Left alone.** Playwright's clock runs ten seconds forward; then any running or repeating animation but the running mark, and any element that moved, is named. CSS and Web Animations are seen; something a script moves on a timer is seen only if it moved.

`browser/view-checks.spec.ts` shows each check catching a fault put into a real view: a 13px label, a 7px gap, a dimmed label and a translucent toolbar, a button shown only on hover beside one also shown on focus, a button Tab cannot reach, a second sentence and a second primary button, a late element that pushes the tree down, and a spinning mark beside the running mark. It also checks that the known list fails both ways.

Known findings (`browser/views/known.ts`), by kind; each is to fix or decide (the gap findings and most of the slow findings the first run made were fixed afterward, above):

- Slow, 2: in Check Links the note and the Close button move down when links that need attention arrive.
- Empty, 1: welcome has three text blocks, its sentence and then the terminal hint and command.
- Left alone, 1: in changed on disk the rich editor has focus and its drawn caret blinks.

No text size, contrast, hover, or keyboard findings were made in any view or setting.

Run times here, 4 cores: `pnpm test:browser` (128 tests: the flows, the self-tests, and 96 view runs) took 3.8 minutes with Playwright's default 2 workers on a quiet host, and 5.5 and 5.1 minutes in two more runs while another checkout's suite shared the host. All three passed, with no retries. `pnpm test:views` (96 runs) took 4.4 minutes, also with 2 workers. CI runs the two as separate jobs, side by side.

Not covered: the error screen and the per-part "stopped working" messages, which appear only when rendering fails; the update prompt and the integrations setup; native menus, dialogs, and the title bar; WKWebView, where sizes, checkbox margins, and caret drawing may differ; the other themes; and the four checks that need eyes (blur it, follow the edges, take each effect away, find every color). Contrast inside the rendered page, Monaco, and preview frames is not measured; those are the document's colors, held by `tests/palette.test.ts`.

## An error screen, a log, and Copy Diagnostics (after 0.10.3)

Built on 2026-12-07 on a headless Linux host (SID-20).

What was built: the documents store moved out of `App.tsx` into `src/open-documents.ts`, so it outlives App. Inner boundaries (`src/Contained.tsx`) around the toolbar, sidebar, document view, the bars, the request, and Notes show one line and Try again in place of a part that fails; App and its state stay up. An outer boundary around App (`src/ErrorScreen.tsx`) shows the error screen: each unsaved document with Save (the same `Documents.save`, so Rust re-reads disk, compares the baseline hash, and replaces atomically) and Save a copy… (the existing `save_copy` command and its native dialog, which grants only the new path), Details with the error's name and message, Copy Diagnostics, and Reload Window, which asks before discarding drafts. Quit from the menu or the window's close button asks the same there. Rust keeps the error log (`src-tauri/src/log.rs`): 256 KiB and one rotated file, private, 20 entries a minute, every field capped and cleaned, and a panic hook. Window errors and unhandled rejections are logged and do not show the screen. Help → Copy Diagnostics is in the action table, the native menu, and the palette.

Checked: `pnpm check`, `pnpm test`, `cargo fmt --check`, `cargo clippy -D warnings`, and `cargo test`. `tests/error-screen.test.tsx` mounts the app on a mocked backend and makes parts fail by mocking their modules: a failing document view keeps the tabs and the draft, and Save sends the draft with the baseline hash; a failing sidebar leaves the editor mounted once; when App fails, the screen lists the draft, Save goes through the same save and a conflict is not overwritten, Save a copy calls the native dialog command and never saves the original, Reload and Quit ask with the count and ask again if a draft changed in between, and the menu leaves only Quit and Copy Diagnostics on. One test opens a document whose path, text, draft, selection, and request carry a sentinel, raises errors that mention it (in App's own render, on the window, and as a rejected promise), copies diagnostics before and after App fails, and finds the sentinel, the file name, and the home folder in neither the copied text nor anything sent to the log; with the frontend's word filter removed the test fails. `tests/diagnostics.test.ts` holds the copied text for a sample session, the stack parsing, and the frontend's rate limit. In Rust, `log::tests` show the log never passing its bound across 300 large entries, a burst counted rather than written, quotes and home folders removed, private permissions, and a panic written with its location. `tests/app-mount.test.tsx` still holds the editors and composer to one mount.

Not checked: nothing was seen in the packaged app, on a Mac or anywhere; the error screen and the in-place messages have not been looked at. The native save dialog from the error screen was not opened. The panic hook was run in a unit test, not in a real crash of the app. The log's location on macOS is from Tauri's `app_local_data_dir`, not observed. Whether WKWebView's stacks match the frame pattern for WebKit was read from its format, not seen.

Review fixes, the same day: an unsent request or note edit is held outside App (`src/held.ts`, written from an effect) and shown on the error screen with Copy its text, and Reload and Quit ask about it with the drafts and check it again after the question. Before Reload or Quit the screen writes a final recovery checkpoint without the discarded drafts, when recovery is on and startup had finished; a failed write keeps the screen up once. The list shows drafts that became unsaved after the failure. Reload and Quit, including from the menu and the window's close button, refuse while the Save a copy dialog is open. The tree's keys follow the sidebar's new element after Try again (`useRoving` takes the element; the tab strip is not inside a `Contained`, and the panel slot is App state, so neither needed it). The request and Notes messages show only while their panel is open, in the panel's own class, so they float or sit in the column like the panel. The word filter also takes the unsent request, saved notes, and sent requests, and scrubs the error's name; frames lose a URL's query and fragment; Rust keeps the part to letters and spaces. The log refuses a symlinked folder and a file that is not regular (symlink, FIFO), opens with `O_NOFOLLOW`, and deletes rather than keeps an old file already past the bound. Copy Diagnostics and Copy its text go through a new `copy_text` command (`/usr/bin/pbcopy` with `LC_CTYPE=UTF-8`, 64 KiB, off the main thread; an error elsewhere) and fall back to the page's clipboard. Tests: `tests/error-screen.test.tsx` adds the unsent request's row, copy, and question; the final checkpoint without the discarded draft, and the failed write that stays once and then goes on; a draft unsaved after the failure; the save dialog refusing the button, the menu's Quit, and the close request; the tree's tabindex and Arrow Down after Try again; Notes failing while closed and then open in `.review-panel`; separate sentinels for the document, the selection, and the request instruction, each in an error's message and name; and the fallback copy. `log::tests` adds a symlinked file, a FIFO, a symlinked folder, an oversized old file, and the part's letters; `clipboard::tests` the cap at a character boundary.

Not checked after the fixes: the pasteboard write was not seen on a Mac; whether `pbcopy` keeps `…` and `→` with `LC_CTYPE=UTF-8` is from its documentation, not observed. The final checkpoint was checked against the mocked `storeSession`, not Rust's `save_session` validation.

Weaker than it looks: the frontend's word filter is best effort. It drops words of four or more letters that appear in an open document, its path, the unsent request, saved notes, or sent requests, but not shorter words, nor words from a dev-server page. The hard guarantees are Rust's: no quotes' contents, no paths outside stack frames, every field capped, home written `~`. Saved notes and sent requests reach the filter through App's effect, so a note saved in the last render before a failure may be missing from it. A checkpoint is not written when the window failed before startup finished, so recovery may then offer drafts that Reload discarded.

## A browser-level test suite (after 0.10.3)

Built on 2026-12-07 on a headless Linux host (SID-19). `pnpm test:browser` runs the real frontend, served by Vite, in headless Chromium with Playwright, against the mocked backend in `browser/mock.ts`. The Crepe and Monaco editors are real. CI runs it on `ubuntu-latest` on every pull request.

Covered, one spec per flow:

- Open: a document from the sidebar tree and another from Quick Open, in two tabs; each was read, nothing was written.
- Read: Read, Edit, Source, and back to Read leave a clean document clean (invariant 1). A no-op Save sends the text and hash it read, and no bytes are written.
- Request: a selection offers Explain, Review, and Change; each opens the composer with the quote; a request goes to the one Pi session with the document's identity captured at selection (invariant 15); a finished turn reads “Turn ended, not checked” and nothing claims success (invariant 16); hiding the composer keeps the draft.
- Changes: an external change to a clean document shows the Changes bar; stepping moves between changes; Mark reviewed clears it and deletes the saved baseline (invariant 17); reverting edits the draft only, and nothing is written until Save (invariant 16).
- Save: typing marks the tab dirty; Save sends the baseline hash (invariant 4) and clears the mark; an edit made while a held Save is in flight stays dirty (invariant 5).
- Conflict: an external change keeps a dirty draft (invariant 3); a Save without comparing is refused and writes nothing (invariant 4); Compare shows both versions; Save Merged keeps the draft against the reviewed disk hash, and does not overwrite a disk version that arrived after the comparison opened (invariant 11); Reload from Disk takes the disk version only after the person discards the draft.
- A drift guard fails when `src/api.ts` gains a command that is neither mocked nor listed in `NOT_MOCKED` with a reason.

Each test also fails on an uncaught error in the page or on a command the mock does not handle. Each flow was shown to fail once by breaking what it asserts: a write on open, a text change on a mode switch, a no-op Save that sends changed text, a different turn-ended phrase, a hidden request dropped, a save on revert, a stale save hash, a save acknowledgment that replaces the buffer, a mock that ignores the baseline hash, Save Merged against the latest disk version, a draft replaced by a disk change, and a command removed from `NOT_MOCKED`.

Numbers: 7 spec files, 22 tests (21 run, 1 `fixme`, since fixed), about 35 seconds for the whole run here with 4 workers, including the preview runtime build and Vite start. Three runs in a row passed, and the suite passed four times over in one repeated run.

Found here and fixed after 0.12.0: closing the comparison after Save Merged sometimes left an unhandled rejection from Monaco's diff editor, “no diff result available”. See the entry at the top.

Not covered: the packaged WKWebView app and Safari's engine; native dialogs, menus, and the title bar; the real Rust backend (file grants, watchers, atomic writes, the Pi socket); HTML and MDX previews; Notes, recovery, updates, and Close and Quit approvals. The mock's save follows `files::save` but is not it. No pixel comparisons are made.

## Apple Silicon only builds (after 0.10.3)

Changed on 2026-12-07 on a headless Linux host (SID-23). The release build, the packaged app, and the release workflow were not run.

What changed: the release builds `aarch64-apple-darwin` instead of `universal-apple-darwin`, and checks that the binary is `arm64` and nothing else. `latest.json` lists only `darwin-aarch64`. The minimum macOS is 15, the oldest image GitHub offers on Apple Silicon (`macos-15`), and CI runs on that runner. The README, install page, development page, `RELEASING.md`, and the release notes text say so. The notes name 0.10.3 as the last release with an Intel binary.

Checked on Linux: `pnpm check`, `pnpm test`, `cargo fmt`, `cargo check`, `cargo clippy`, `cargo test` (including a new test that the manifest lists only `darwin-aarch64`), and that both workflow files parse as YAML. I read every `src-tauri/target/` path in `release.yml` from where it is set to where it is used.

Not checked: that `pnpm tauri build --target aarch64-apple-darwin` writes the bundle where the workflow looks (it should, as the old universal target did), that the DMG name from the bundler matches `*.dmg` (the workflow does not name it), that `lipo -archs` prints exactly `arm64` on the release Mac, that the app runs on macOS 15 (older versions were never checked either), and that `latest.json` is accepted by an installed copy. The changed workflow has not run yet; the next release is its first run.

## Stillwater theme values from palette.js (after 0.10.3)

Built on 2026-12-07 on a headless Linux host (SID-72), with a matching change in the Stillwater repository (`palette.js` holds the app roles; `themes/apps/` is their export; a test there holds the tables in `APPS.md` to them).

Checked: `src/style.css` already held every exported value, so no color changed and the script wrote nothing. `tests/stillwater-roles.test.ts` holds the three blocks to the copies in `src/stillwater/`, shows that a changed role changes only its own variables in its own block, and holds the two kept values (the original Stillwater's hint, and error text in the two dark themes) to still differing from the export. Round trip, in scratch copies of both repositories: Deep's navigation changed in `palette.js`, the exporter run, then `scripts/stillwater-roles.ts`; the only lines that changed in `src/style.css` were Deep's `--chrome` and `--sidebar`.

Not checked: nothing here changes what is drawn, so nothing was looked at.

## The title bar in the frame color (0.10.3)

Built on 2026-12-07 on a headless Linux host (SID-63). Not seen: there is no title bar to look at there.

Checked: `cargo check` and `cargo test` (the color parser takes `#rrggbb` and nothing else; the remembered color is read back, and a file that is not one color is ignored). `tests/frame-color.test.ts` holds the first-launch color to the default theme in `style.css`, the window to a transparent title bar with a hidden title, and the app's call to the command's name and argument. `tests/app-mount.test.tsx` switches between Fold Light and Fold Dark on a mocked backend and shows the app asking for each one's frame color without remounting an editor; it does not reach the native command. Read in the window library's macOS code: a transparent title bar shows the window's background color, and the hidden title keeps the window's name.

The window is created in the frame color of the theme in use when Sidelit last ran, or the default theme's on a first launch. With System chosen, a system that changed between light and dark while Sidelit was closed starts in the earlier color until the page loads.

Reviewed once by Codex, which found the launch color (it followed the system, not the saved theme; now remembered) and an overstatement in this section (corrected).

To confirm on a Mac: the title bar and the toolbar are one color in each of the five themes and after a theme change; the window buttons are easy to see on a light theme with the system dark, and the reverse; no flash of another color at launch after quitting in each theme; full screen and the tab-less window look right.

## Views at tiled window widths (0.10.3)

Checked on 2026-12-07 on a headless Linux host (SID-81), in headless Chromium with the real frontend and a mocked Tauri backend, in Stillwater Deep, at 752, 1003, 1504, and 3008 wide and 1100 high: a quarter, a third, a half, and all of a 32-inch 6K display.

Views captured at each width: the welcome page; a document; changes; a selection, the request composer (empty, filled, sent, with a long request, with no session), and a request about the whole document; Notes; the changed-on-disk bar and its comparison; Quick Open and Search in Files; Source; an HTML preview with Inspect; the MDX split; the session and close dialogs; the bottom bar with changes and Find, a walkthrough, a conflict, and an update; messages; Keyboard Shortcuts; the request and Notes columns with the sidebar open and closed; diagrams.

Each capture was also checked by a script for a control outside the window, a control cut by its container, text cut without an ellipsis, a page that scrolls sideways, and a bar taller than one row. About a dozen pictures at each width were read by eye; the rest were checked by the script only.

Found and fixed:

- A long session name in the request panel was cut at the panel's edge with no ellipsis, at every width.
- The session line's hover fill and focus ring were cut on the left by the scrolling box around it.
- In the MDX preview, a callout, a card, and a diagram did not share the prose's left edge in a wide pane.

Found and left as questions in `DESIGN.md` under “Needs agreement”: what a third of the display does when the sidebar is open, and how far apart a bar's controls sit in a very wide window.

Not a fault: at 3008 the page is a 730-point column with about 1,000 points of margin on each side, by decision D5; Source runs each line the width of the pane, as a code editor does.

Not checked: the packaged WKWebView app, tiled beside Rex; hover states; themes other than Stillwater Deep; the scenes the harness could not drive (`82-compare-switch` and `30-dirty` are stale, and `07-selection` needs the sidebar at 752).

## Tables and code blocks on the prose axis (0.10.3)

Built on 2026-12-07 on a headless Linux host (SID-80). `pnpm check` and `pnpm test` pass.

Measured in headless Chromium (real frontend, mocked Tauri backend) in Stillwater Deep at the default text size, with a page that holds a two-column table, a thirteen-column table, a one-line code block, and a code block with a 204-character line. Left edge and width, in points:

| Window | Prose | Small table | Wide table | Short code | Long code |
| --- | --- | --- | --- | --- | --- |
| 752 | 82, 589 | 82, 589 | 82, 589, scrolls | 82, 589 | 82, 589, scrolls |
| 1003 | 324, 597 | 324, 597 | 324, 597, scrolls | 324, 597 | 324, 597, scrolls |
| 1504 | 508, 730 | 508, 730 | 374, 998, scrolls | 508, 730 | 374, 998, scrolls |
| 3008 | 1260, 730 | 1260, 730 | 702, 1845 | 1260, 730 | 737, 1776 |

Before this, at 1504 and 3008 every table and code block was 998 and 2201 wide, and the thirteen-column table broke words in the middle to fit.

Also checked: text sizes 12 and 28; Full Width, where every block takes the page's width as before; a 300-line code block whose longest line is far down keeps one width at every scroll position (it changed width while scrolling when the width came from the page); the diagrams sample; a change bar beside a changed table and code block sits where a paragraph's does and is as tall as the block; Crepe's row, column, and block handles in Edit; a table's distance from the paragraph above it is unchanged; the MDX preview at 1504 and 3008.

A Codex review found that a row handle stayed in the page's gutter when a wide table was scrolled; the handles now scroll with the table. It also found that combining accents were counted as columns, and that the column bound was low enough to stop a code block short of the gutters at small text sizes; both are fixed.

Not checked: the packaged WKWebView app; dragging a row or column in a table that is scrolled sideways. Known: a table wider than the page in the MDX preview still scrolls the whole preview, as before.

## In step with Stillwater for apps, version 4 (0.10.2)

Built on 2026-12-07 on a headless Linux host: spacing on the shared scale, the selection fill on tabs and segments, the focus ring and shapes, the welcome page, empty views, waiting views, color roles, the original Stillwater theme's two grounds, the `App.tsx` split, and Cmd+K from a preview. `pnpm check`, `pnpm test` (593 tests), `cargo fmt --check`, `cargo check`, and `cargo test` (52 tests) pass.

Looked at in headless Chromium (real frontend, mocked Tauri backend; `test-results/design-review/shoot.mjs`), in Stillwater Deep, Stillwater Light, the original Stillwater, and Fold Dark at 1180x790, and the welcome page and narrow composer at 720x480: the welcome page, a document, the sidebar's views, the request composer with and without a Pi session, Notes, Quick Open, the tab strip, and keyboard focus on the mode switch and the request's text box.

Found and fixed: the sidebar's view tabs had been cut to 2-point side padding to fit; the four tabs fit the default sidebar at 4.

Not checked: the packaged WKWebView app, the waiting lines while they show (they pass too quickly in the harness), a focus ring on every control reached with Tab, hover states, and the Fold Light theme. The focus ring on the composer's Send button and on a Details summary at the edge of the composer's scroll area can be cut by that edge. The packaged check on a Mac is still to do.

## Known defects fixed (0.10.1)

- Close Tab asks about an unsent request drafted about that document, with the same prompt and Save to Notes, Discard, Cancel as Quit, then rechecks the request and the tab's revision. A request already sent is not asked about and is not turned into a note. Tests in `tests/closing.test.ts`.
- Opening the request panel as an overlay (no column) scrolls the rich editor or Source once, only as far as the passage needs to clear the panel; `tests/uncover.test.ts` holds the arithmetic. Looked at in headless Chromium at 720 by 480 and 900 by 790 (`test-results/taste-review/build/known/`). Not done: a passage in a preview frame, or one so near the end of the document that it cannot scroll further.
- An MDX paragraph with an image and text keeps the reading width: the preview runtime marks it `data-mixed`. Known case: a paragraph written as explicit JSX `<p>` in MDX is not marked.

## Design rebuild, step 22: inspect the quieter interface (0.10.1)

Captured with the headless harness (real frontend, mocked Tauri backend, Chromium on Linux; Inter stands in for the system font): 30 pictures per configuration, 150 in all, in `test-results/taste-review/build/step22/` (script: `test-results/taste-review/build/step22.mjs`). Stillwater Deep at 1180x790 and 720x480, each with every Show switch off and every switch on; Stillwater Light at 1180x790 with switches off. Views: welcome; Markdown in Read, Edit, Source; unsaved; changed on disk (and its Changes bar); conflict and its comparison; Changes bar and its More menu; Find; walkthrough; request empty, with a quote, sent, settled, failed; Requests tab; Notes; HTML; MDX split; server page with Details; Quick Open; palette empty and with a query; close prompt; Help; update notice. Every 1180 off picture and every 720 picture was looked at; the switches-on and Light sets were sampled.

Found and fixed (CSS only): the Help dialog's Close button was cut off at 1180x790; at 720x480 the floating request and Notes panel was half the window high, which hid the textarea, the failure text and the changed-files list behind a short scroll.

Found and left: the empty band inside a sent, settled or failed request (kept heights, by design); "Delivery uncertain" and "Delivery may be uncertain" on one failed request; the request text shown twice in an opened Requests row; the Help list and the palette show a focus ring on the scroll region; the palette keeps a title, a label and a placeholder; with Request Details on, the path is also in the status bar. The Requests tab picture at 720 is empty because the sidebar is closed at that width (a script limit, not a defect).

None of this was seen in the packaged WKWebView app; it is Chromium on Linux. The packaged check on a Mac is still to do.

## Design rebuild, step 21: words (0.10.1)

- Documentation only. The README is a one-screen summary. The guide follows tasks. Moved whole to new pages: the key table to `docs/shortcuts.md`; install, command line, and agent skill to `docs/install.md`; request, Notes, Pi, and dev-server rules to `docs/requests.md`; toolbar, tabs, and View settings to `docs/interface.md`; review, find, and math to `docs/reviewing.md`; document safety, recovery, and boundaries to `docs/safety.md`; Mermaid and known limits to `docs/limits.md`.
- `tests/menu-table.test.ts` reads `docs/shortcuts.md`; `tests/mermaid.test.tsx` reads the guide's diagram.

## Design rebuild, step 20: bars (0.10.1)

- Code landed, not looked at on a Mac. Checked: `pnpm check` and `pnpm test` (555 pass); new logic is `src/bars.ts`, tested in `tests/bars.test.ts`.
- Measured in headless Chromium against the mocked backend (Inter stands in for the system font), Stillwater Deep at 1180 by 790 and 720 by 480, Light at 1180: the rich editor scrolled to 600 stayed at scroll 600 with the first paragraph at 130 (1180) and 122 (720) when Changes arrived, when Find opened, and when a conflict arrived (the conflict arrived on a dirty draft with a walkthrough up). Source: first line 135 at top 110 (1180) and 52 at 136 (720) stayed through Changes arriving; with a conflict it stayed at 1180 and moved two lines at 720 after a keystroke, which is Monaco keeping the cursor in view in a shorter pane. The pane lost its height from the bottom only. Changes, Find, and a walkthrough with a note are each one row (40px) at 720 by 480; a conflict plus a walkthrough are two rows. A Find match and a walkthrough stop were clear of the bar. The MDX preview bar and the top of the frame did not move at 1180; at 720 the split stacks, so the preview moves. Escape from Find leaves focus in the editor. Pictures are in ignored `test-results/taste-review/build/step20/`.
- Not checked: packaged WKWebView; a screen reader on the regions and arrows; an HTML page (only MDX was looked at); the Details button by keyboard in the real app; the Source strip's look in a real theme.
- Changed, so these are unverified: `scripts/desktop-smoke.py` and `scripts/companion-smoke.py` open the Changes bar's `More` menu to reach `Compare` and `All unreviewed`. The conflict bar's `Compare` is unchanged.
- Known, not fixed: this removes the step 18 known gaps of a Changes or changed-on-disk bar moving the text down; `VERIFICATION.md`'s 0.10.0 second-row defect for Changes with Find is gone (one bar shows one kind at a time).

## Design rebuild, step 19: requests and notes (0.10.1)

- Code landed, not looked at on a Mac.
- Checked: `pnpm check` and `pnpm test`. New logic is in `src/request-view.ts` (the session line or picker, the context lines, a sent request's state, the Notes button's words), tested in `tests/request-view.test.ts`; the views are tested in `tests/feedback.test.tsx`, `tests/review-panel.test.tsx`, and `tests/requests-panel.test.tsx`. No Rust changed, and what is sent to Pi is unchanged.
- Looked at in headless Chromium against the mocked backend, with Inter standing in for the system font, in Stillwater Deep and Light, at 1180×790 and 720×480, with Request Details off and on: the composer empty, with a quote, with several sessions, with the picker opened; a sent request working, settled, failed, and uncertain; the Requests tab; Notes with three notes (at rest, with notes ticked, pointer on a row, focus on a row), from two projects, and with several sessions. Pictures are in `test-results/taste-review/build/step19/` (not committed).
- Measured (headless Chromium, Deep and Light, Request Details off and on): with the pointer or focus on a note row, every row's height and text position were identical to rest (heights 115, 115, 114 at 1180×790). Sending changed nothing: at 1180×790 the panel stayed 420×734 at the same position; at 900×790, where the panel floats, it stayed 420×323 with its top edge at the same y (433) before and after; at 720×480 it stayed 420×240. The document's box and scroll did not change when sending. A settled turn kept the panel's size at 1180 and 720; at 900 the change list adds its rows, as it did before. Focus goes to the state line when sending removes the controls. The sidebar's four tabs at the default 240px sidebar (Files 34, Outline 48, Changed 12 74, Requests 59 px, 1px gaps, 218 of 224 available) show in full on one row, none clipped, at 1180 and at 720 with the sidebar open; with a three-digit count, or a sidebar dragged below about 235px, Requests clips again (it alone shrinks and shows an ellipsis).
- Not checked: anything in packaged WKWebView; whether the four sidebar tabs fit in the real system font (6px were spare with the stand-in font); the pointer hover over a row at 720×480 (the harness pointer did not reach the row there; focus was checked); a screen reader reading the unseen row buttons and the state line; the Requests tab at 720×480 (the sidebar is closed there and the harness did not open it); the `More` menu by keyboard in the real app.
- Changed, so these are unverified: `scripts/feedback-smoke.py` and `scripts/companion-smoke.py` read “Turn ended, not checked” where they read “Pi finished”; `scripts/companion-smoke.py` clicks the session line before choosing a session in the composer (`pick_target`); `scripts/review-smoke.py` opens `More` for `Save as note`, clicks `Reveal` instead of `Reveal selection`, clicks the Send button by its new name (`Send 1 to Pi`), and opens the session line before choosing a session in Notes.
- Known, not fixed: the sent request's text keeps the text box's minimum height, so a short request leaves blank space under it; in a 480-pixel window a long error line scrolls behind the foot, as it did; the sent text scrolls in the box it had, so a long request is not all in view.

## Design rebuild, step 18: the frame (0.10.1)

- Code landed, not looked at on a Mac.
- Checked: `pnpm check` and `pnpm test`. New logic is in `src/frame.ts` (which toolbar items and which status bar show for which facts and switches), tested in `tests/frame.test.ts`, with the Save button held behind a request or Notes like the key and menu.
- Looked at in headless Chromium against the mocked backend, with Inter standing in for the system font: the welcome page, a clean Markdown page, an unsaved one, a conflict, an HTML page, a CRLF file, and an update notice, in Stillwater Deep and Stillwater Light, at 1180 by 790 and 720 by 480, with every switch off and every switch on. The toolbar stayed one row, nothing overflowed sideways, and no empty band was left where the Actions menu, the file-name line, or the footer was removed. Captures are in ignored `test-results/`.
- Not checked: anything in packaged WKWebView; the native menu on a Mac; the palette field and tab close button by pointer and keyboard in the real app; focus after the Save button leaves the toolbar when a save finishes (it is removed from the page, so focus goes to the page).
- Changed, so these are unverified: `scripts/desktop-smoke.py` (no Saved or Actions checks; footer text is not asserted anywhere, and "Changed on disk" is still found in the conflict bar; it checks the palette field instead, and a clean document's no-op save is sent as Cmd-S since there is no button) `scripts/companion-smoke.py` (turns on Toolbar: Dev Server before clicking Dev Server), and `scripts/review-smoke.py` (turns on Toolbar: Notes only when the Notes button is not there yet). None of them could run here.
- The footer sits in the normal layout and covers nothing. It does not appear for plain unsaved, changed on disk, or a conflict (the Save button, the tab's mark, and the bar under the tabs say those); it appears for an update, the frontmatter and fidelity notes, a CRLF file, the "Updated from disk" notice, an unavailable file, and always with the Status Bar switch. Measured in headless Chromium on a 160-paragraph page, at 1180 by 790 and 720 by 480: the first unsaved keystroke changes nothing below the toolbar except the tab's dot (no footer appears; the rich editor's scroll position stayed at 600, the top of the first visible paragraph stayed at 130 at 1180 and 122 at 720, and in Source the first visible line (135 and 52) and its top (110 and 136) did not move; the editor boxes were equal). When the footer does appear from an outside event (measured by turning on Status Bar from the menu while the page was clean), the pane gets shorter from the bottom, and the scroll position and the top of the first visible line stayed the same: rich editor 600 to 600, first paragraph top 130 to 130 (1180) and 122 to 122 (720); Source first line 135 at top 110 to 110 and 52 at 136 to 136, with the Source pane 694 to 668 high at 1180 and 384 to 358 at 720. Toolbar: the sidebar button, Request, the mode switch, and the palette field have identical boxes with no extra items, with Save showing, and with Inspect and Notes switched on, at both widths (the items that come and go sit after Request, Inspect, which changes per page, last, and Save sits left of the palette field). The gap that had opened between Request and Notes was the Request mark slot plus the button's own gap; the slot now adds no width (the button's right padding is 2px wider so the mark stays inside its focus ring), and the gaps between buttons are within 2px of equal. The Requests tab appearing after a request is sent left the sidebar box, the first tree row, and the Files, Outline, and Changed tabs where they were. Not checked on a Mac. The measuring script is in ignored `test-results/`. `tests/frame.test.ts` holds the footer decision, the order, and the placement in the source, not the measurements.
- Known, not fixed in step 18: a Changes or Find bar arriving moves the text down, because the empty bar that held its place is gone (step 20 settles it); the sidebar tabs no longer wrap, so at the narrowest sidebar the Requests tab (and, with a long count, Changed) clips or the row overflows; the Open File and Dev Server buttons shift Request when their own switch is toggled; the palette field can shrink just above 1000px with every switch on when Save Merged widens the toolbar; Inspect moves sideways when Notes appears beside it; a document scrolled to its very end jumps by the footer's height when the footer goes (the pane grows and the browser clamps the scroll); a changed-on-disk bar arriving moves the text like the Changes bar does.
- The empty bar that kept the document bar's height is gone, so Changes, a walkthrough, or Find arriving moves the text down.

## Design rebuild, step 17: switches and the palette (0.10.1)

- Code landed, not looked at on a Mac. Not checked: the native View → Show check marks following a click; Cmd-K in a real Monaco (Source mode takes Cmd-K for the palette, so Monaco's own Cmd-K chords such as folding are not available; chosen to match Plait); Cmd-K from inside an HTML or MDX preview, which does not reach the app; focus returning to Monaco or the rich editor after Esc; an input method confirming a candidate in the palette field. The key handler in `App.tsx` is not mounted by any test, so Cmd-K taking the event before an editor is checked by reading only. What Undo and Redo act on is one function, `historyTarget` in `src/availability.ts`, used by the palette's state and by the code that runs them; it is tested against DOM elements, not in a real WKWebView, Monaco, or Crepe. The native menu cannot know where focus is, so its Undo and Redo still show as available with Notes open or in Read mode, where they do nothing; the palette says so. The palette's availability for every other item is tested equal to the native menu's. The window key handler now ignores keys during input-method composition; not tried with a real input method.

## v0.10.0 the design rebuild

- Steps 1 to 14 of the build order in `DESIGN.md` ship in this version. The sections below record each step and each round of review fixes.
- `pnpm check` and `pnpm test` pass (454 tests). Rust format, clippy with `-D warnings`, and tests pass (49, plus 3 in the update-manifest example), on headless Linux and on the macOS runner in CI.
- New in the release workflow: the built app is started through its launcher, which returns only once the window is built and the menus are installed, and must still be running 10 seconds later. `--version` returns before any of that. This checks that the app starts and stays up, not that the window draws. The first version of this step ran the binary and watched that process; the launcher exits by design, so the step failed and nothing was published.
- **Released without the Mac inspection.** Step 15 has not been done. Nobody has opened the packaged app, the native menus, or the new keys, and no smoke script has been run since they were rewritten for the new labels. The release notes say so.
- Known and shipped: at 720 by 480, Changes with Find, or a walkthrough with a note, takes a second bar row; the toolbar Save button saves with a panel open.
- In this commit: the Trust page scripts checkbox is described by the whole note, including what the bridge can ask for. Not checked with VoiceOver.

## Design rebuild, review fixes for menus, recovery, and small things (0.10.0)

- `pnpm check`, `pnpm test`, `cargo fmt --check`, `cargo check`, and `cargo test` pass. New: in `tests/availability.test.ts`, Save, Save As, and Close Tab are held while the composer or Notes is open, as before step 9, and their native items are greyed then; the native menu greys exactly what the key would ignore (Quit always acts; Undo and Redo are greyed only while the window is busy), and Undo and Redo never reach the document behind a dialog or Notes; in `tests/session-dialog.test.tsx`, Delete saved recovery data shows for a file on disk that cannot be read; in `tests/roving.test.tsx`, focus is handed on after an arrow key moved it and the old tab's deferred blur ran; in `tests/preview.test.ts`, an image alone in a paragraph inside a wrapper is not capped (known case, accepted: a wrapped paragraph with text beside one image is not capped either, since CSS cannot see text nodes).
- Changed on purpose: an earlier commit of this step let Save, Save As, and Close Tab run with a panel open; that is undone, because saving moves the disk baseline, which drops a request's "Include my unsaved changes" attachment and makes its capture stale, and Close Tab would close the document under the request. The toolbar Save button is unchanged: it stays enabled with a panel open and saves. Quit with a dialog open still runs every live approval for drafts, requests, and notes; native Quit bypassing the dialog guard is deliberate, so that the one way out of a stuck dialog keeps its approvals. A new read-only command, `recovery_stored`, takes no path and answers whether a recovery file exists, readable or not. The Trust page scripts explanation is now visible text under the toolbar and lists what the bridge can ask Sidelit to do.
- The `keeps exactly one stop` flake in `tests/roving.test.tsx` was happy-dom's: it keeps each observer's callback only through a `WeakRef`, so a garbage collection ends the observation. With `gc()` forced after mounting, the old test failed every time; 200 runs with `--expose-gc` and the test's strong `WeakRef` pass, and `retry` is gone. The earlier note that `roving.ts` could be at fault was wrong for the flake; the real race (a deferred blur clearing a newer focus) is fixed and tested separately.
- Not checked: the native menu on a Mac (item states follow `set_menu_state`, tested as data only); `Trust page scripts` drawn; the image-only rule drawn in an MDX frame (`:has` needs Safari 15.4); the smoke scripts, which now open the sidebar before measuring Requests at 720 by 480 (`feedback-smoke.py`, `companion-smoke.py`; read, not run).

## Design rebuild, review fixes for the column, reading width, and bar (0.10.0)

- `pnpm check` and `pnpm test` pass. New: a composer test that Refresh still works after an attempt and leaves the frozen target and payload alone (`tests/feedback.test.tsx`); `returnedToBaseline` in `tests/documents.test.ts` (the "disk matches the version your draft started from" notice only when the baseline is still the one the comparison opened on, so not after Save Merged); `tests/selection-dom.test.ts` (a passage that was visible is scrolled back after the window resize and the observer fire in that order; one that was not visible, or that the person scrolled away from, is left).
- Changed: the overlay panels let the delivery section scroll with its foot pinned, so at 720 by 480 after a batch with nine changed files the Send, New request, and Refresh controls stay in view and the file list scrolls (`85-overlay-settled`: delivery 324px of content in 109px, foot inside the panel). Finding 5 and 6 (the `76ch` cap and the MDX cap reaching nested prose) were fixed in the reading-width commit. The two smoke scripts no longer assume the sidebar exists at 720 wide and wait for it to return.
- Not checked: the selection scroll-back in a real WKWebView (the test fakes the rects and the observer, in the order the finding describes); the smoke scripts (read, not run); Retry delivery after the session reconnects (the list refresh is tested, the reconnect needs Pi).

## Design rebuild, step 14: copy and small things (0.10.0)

- `pnpm check` and `pnpm test` pass. New: `tests/session-dialog.test.tsx` (one sentence outside Details, the limits inside it, one primary button in each state, Delete saved recovery data only when data is saved), `tests/changes-bar.test.ts` (the Changes label drops list, heading, quote, task, emphasis, and link syntax), `shownChoice` in `tests/mode-switch.test.ts` (Source during Compare, Edit kept for a conflict comparison being edited), and in `tests/feedback.test.tsx` (Hide has no longer accessible name and its hover text is Hide; the Save as note line shows only on hover or focus; a whole-document request is titled with the document's name).
- Looked at in headless Chromium (Stillwater Deep and Light, 1180 by 790; `01-welcome`, `80-session-*`, `81-composer-note-hint-*`, `82-compare-switch`, `83-whole-document`, `84-dev-server`): the welcome screen with its primary first and a sidebar offering only Open Folder; Session & Recovery at startup with and without saved data and its Details open; the composer quiet and with the Save as note line on focus; Notes with and without its Details; the switch showing Source in Compare (`pressed: Source=true`); a whole-document request titled Welcome.md. The resize handle's wider hit area and `Trust page scripts` hover text were not seen drawn.
- Not checked: packaged WKWebView; the amber themes; the resize handle with a real pointer; `Trust page scripts` in a running HTML preview; VoiceOver on Details and the changed names. `scripts/feedback-smoke.py` was updated to find Hide by its title and the document request by `Whole document`; not run.

## Design rebuild, review fixes for step 9: menus and keys (0.10.0)

- `pnpm check`, `pnpm test`, `cargo fmt --check`, `cargo check`, and `cargo test` pass. New: `tests/availability.test.ts` (Save and the Read/Source key stay available behind a dev-server preview; every native menu action is held while a dialog is open or the window is busy, and while the composer or Notes is open only the actions marked `composing` run, through the one function the key handler and the menu event both use), `tests/roving.test.tsx` (close buttons are out of the Tab order; the rule for which item takes focus when the focused one goes away), and a Rust test that `set_menu_state` refuses a state naming an unknown item.
- Changed: Inspect from a key or the menu only toggles inspection (the toolbar button still puts the panels away). A focused tab closes with Delete or Backspace. The Help submenu is built with Tauri's reserved id so Tauri registers it as macOS's Help menu; the earlier call ran before the menu was installed. The Keyboard Shortcuts dialog states the text size limits, since a native item has no hover text.
- Not checked: the Help menu on a Mac; focus handed on in a real browser (the DOM wiring rides a MutationObserver; see the review fixes for menus, recovery, and small things for why the test that watched it used to flake); the smoke scripts (`updater-smoke.py` now asks again until the result appears; `companion-smoke.py` waits for the theme and compares the frame element), read by eye, not run.

## Design rebuild, reading width without @property (0.10.0)

- `pnpm check` and `pnpm test` pass. New in `tests/preview.test.ts`: neither the editor stylesheet nor the MDX stylesheet registers a property or sets the measure as `76ch`; both build it as a length from the text size (45.6 times the size, which is 76 characters of the reading font); the MDX cap selector reaches prose inside a wrapper such as a section and leaves a list item's, quote's, table cell's, and component's own paragraphs alone; the bridge sets the size the MDX measure is built from.
- Looked at in headless Chromium (`71-width-*`, Stillwater Deep and Light, 2800 by 900, text size 12 and 28, cap on and off, with a heading, paragraphs, bullet, task, nested and numbered lists, a quote, a table, a code block, and change bars). Every prose block started at the same left edge in all four cases (1247 px at 12, 882 px at 28 capped; 503 px with the cap off), markers sat 4 px from their first line, and change bars sat 12 px left of their block. A quote used to start 8.5 px left of the others (content-box padding); it is now border-box. Chromium registers `@property`, so this run cannot show the old failure, but the new rule no longer depends on it.
- Not checked: packaged WKWebView on macOS 13; the MDX preview drawn (string tests only; the `#sidelit-root :is(...) :not(...)` selector and `--doc-size` were not seen in a frame).

## Design rebuild, step 11: reading width (0.10.0)

- `pnpm check`, `pnpm test`, `cargo fmt --check`, `cargo check`, and `cargo test` pass. New: `tests/appearance.test.ts` (only the saved word `true` turns the cap off), and in `tests/menu-table.test.ts` the `full-width` row (in View, no key, always available, checked only while the cap is off), with the Rust menu held to the table as before. The Rust menu gained one check item.
- Looked at in headless Chromium (`71-width-*`, Stillwater Deep and Stillwater Light, 2400 by 1000 and 1700 by 900): text size 12 and 28 with the cap on and off, a list, a task list, a nested list, a numbered list, a table, a code block, and two changed blocks on screen. List markers sat the same distance from their first line in all four cases, change bars sat 12px left of their block in all four, and the table and code block kept the full width. The measure was 547px at 12 and 1277px at 28. At 28 in a pane under about 1400px the cap is wider than the text column, so nothing changes there.
- Not checked: packaged WKWebView (`@property` needs Safari 16.4; without it each block measures `76ch` in its own font and headings become wider than paragraphs); the MDX preview (the stylesheet and bridge change were not seen drawn, and the toggle's message to a live frame was not run); the amber themes; Source and Compare, which the cap does not touch.

## Design rebuild, step 10: a column beside the document (0.10.0)

- `pnpm check` and `pnpm test` pass. New in `tests/layout.test.ts`: the column is an overlay under 1000, is never under 360 or leaves the document under 420, falls back to the overlay when the sidebar leaves no room for both, and the sidebar closes under 860, comes back only if the window closed it, and never reopens one the person closed. No Rust changed.
- Looked at in headless Chromium (`60-column`, `61-column-source`, `62-column-lowsel`), Stillwater Deep and Stillwater Light, at 1180 by 790, 1000 by 700, 999 by 700, and 720 by 480, with the sidebar open and closed, for the composer and for Notes. At 1180 by 790 the composer and Notes were a column (420 and 480 wide) with the selection still on screen, the highlight redrawn at the reflowed position, no shadow, and the same editor element before and after. In Source, Monaco relaid out to the narrower pane with its selection and instance kept. Not column: 1000 with the sidebar open (the sidebar leaves 400 for the column), 999 and 720 (overlay at half the window high).
- Not checked: packaged WKWebView; the overlay covering the selection at 720 by 480 and at 1000 with the sidebar open (the overlay is placed as before there); dragging the window across 1000 and 860 with a pointer, which a headless window cannot do; the amber themes; a long document where the reflow carries the selection out of view (the scroll back is only seen not to be needed in `62-column-lowsel`).

## Design rebuild, step 9: menus and keys (0.10.0)

- `pnpm check` and `pnpm test` pass; `cargo fmt --check`, `cargo check`, and `cargo test` pass. New: `tests/menu-table.test.ts` holds the shortcut table to `src-tauri/src/menu.rs` (every menu item is in the table with the same label and first key, no key is on two actions, the checked items are the ones the window can mark), the keys (Search in Files on `Cmd-Shift-F`, the request on `Cmd-Shift-A`, F8 and F9 with the `Cmd-Ctrl` arrows, the size keys with and without Shift, keys an editor owns left alone), the letters a preview frame passes up against the bridge script, every key and menu label against `docs/user-guide.md`, and when each item is off and checked (`src/availability.ts`). `tests/roving.test.tsx` renders the tab strip and a file tree: one Tab stop, arrows, Home and End, Right and Left in the tree, a click opens, no key with a modifier is taken, the stop survives rows and tabs coming and going, and the tab that keyboard focus lands on is scrolled into view. Rust tests cover the menu as data: unique ids, accelerators in a grammar the menu library accepts (it drops one it cannot parse without saying so), and the checked and enabled state for a given window state.
- Looked at in headless Chromium against the mocked backend (Stillwater Deep, 1180 by 790): Actions with its three document tools, the Keyboard Shortcuts dialog, the tree with a folder opened by Right and focus on its first row, and the tab strip with focus moved to the last tab. Sending `menu-action` events for a theme, the sidebar, Source, and a larger size changed the page the same way the old controls did, and the state the page sent for the menu followed each change (`53-menu-state`).
- **The native menus were not run.** This host is headless Linux. The menu bar was built for Linux by `cargo check` only, and its macOS-only call (`set_as_help_menu_for_nsapp`) is not compiled here. Not seen on a Mac: any menu drawn, a check mark following a change from the toolbar or a key, greyed items, a key equivalent reaching the menu rather than the page, the key equivalents that have no native item (`Cmd-Ctrl` arrows), `Cmd-=` and `Cmd--` as accelerators, `Cmd-\` as an accelerator, the Help menu's search box, and a disabled `Cmd-F` passing through to Monaco in Source. A check item flips itself when clicked; the code sets it back to the window's state after every click, which needs a look. VoiceOver on the tree and the tab strip.
- Also not checked: the smoke scripts. They no longer find the Theme select, the text size buttons, or the old Actions items; they send the `menu-action` event a menu click sends (`desktop-smoke.py`, `companion-smoke.py`, `feedback-smoke.py`, `review-smoke.py`, `updater-smoke.py`), and `desktop-smoke.py` checks the three document tools in Actions. Read by eye, not run.

## Design rebuild, review fixes for steps 5, 12 and 13 (0.10.0)

- `pnpm check` and `pnpm test` pass (379 tests). New: `tests/agent-targets.test.ts` (a session is preselected only when it is the single connected one for the same project; none for a note with no project; a choice the person made survives its session disconnecting), a ReviewPanel test that a refresh keeps a disconnected choice, shows it as unavailable, and leaves Send off with the reason, placement tests for the pane bounds and the fallback below the end of a selection, a Menu test that a resize returns focus to the button, tab-strip tests for a closing neighbour and a tab that opens later, and a Notes test that Export is in the menu and calls its handler and that Delete all asks and does nothing on refusal. `tests/preview.test.ts` changed to state the new rule: a lone session is preselected only with its project root.
- Not checked: any of it in packaged WKWebView, the selection actions at 720 by 480 in the MDX split on a real selection, and Menu focus on resize with VoiceOver.

## Design rebuild, step 7: messages (0.10.0)

- `pnpm check` and `pnpm test` pass. New in `tests/messages.test.tsx`: a known failure becomes a sentence and a next step with the system's text under Details; an unknown failure gets the general sentence, the system's text, and no guessed cause; a `Problem` passes through; a notice is a status with no error class or coral mark and an error is an alert; the bar counts, steps, and dismisses; a delivery failure keeps its details. Changed to state the new behavior: `tests/review.test.ts` (the store's error is a sentence with `errorDetails`) and `tests/mermaid.test.tsx` (selects the source disclosure, since Details is now another).
- Looked at in headless Chromium (Stillwater Deep, 1180 by 790): a known failure with Details open, an unknown failure, and an error with a notice waiting (`47-message-error`, `48-message-unknown`, `49-message-many`). Not looked at: 720 by 480, the light and amber themes.
- Not checked: anything in packaged WKWebView; the smoke scripts, updated by reading to look for `.messages`, `.notice-banner`, and the new update-error sentence; real Rust error texts beyond the ones the table names.

## Design rebuild, step 6: one bar above the document (0.10.0)

- `pnpm check` and `pnpm test` pass. New: `tests/document-bar.test.tsx` holds one Previous and one Next for every kind, the switch (shown only with two kinds, and changing the selection), every action of the old strips still in the bar, the choice of kind and what a newly opened kind selects, the empty bar, and the conflict bar's word and one primary for each of Conflict, Changed on disk, and File unavailable, with the system text under Details. `tests/controls.test.tsx` now reaches the three kinds through the bar.
- Looked at in headless Chromium (Stillwater Deep, 1180 by 790 and 720 by 480): nothing active, Changes, Find, Changes with Find (and switched), a walkthrough, a conflict, and an update notice in the status bar (`40-bar-none` to `46-bar-update`). At 720 by 480 Changes and Find fit one row; Changes with Find and a walkthrough with a note take a second row, so the text moves there when they appear.
- Not checked: anything in packaged WKWebView; the keyboard (F8, F9, ⌘G, Enter, Escape) with the switch on the other kind; VoiceOver on the switch; the smoke scripts, which were updated by reading (`Changed on disk` replaces `The file changed on disk` in `scripts/desktop-smoke.py`).

## Design rebuild, step 13: Notes (0.10.0)

- `pnpm check` and `pnpm test` pass (335 tests). `tests/review-panel.test.tsx` now holds: the project named once above its notes and not in a row; `Copy`, `Export`, and `Delete all` under `More` and nowhere else in the panel, with `Delete all` destructive and still confirmed; the only connected session preselected and a send possible without choosing it; two connected sessions left unchosen and a choice remembered under the composer's key. Two existing tests changed because they encoded the old behavior: one expected Send to stay off until a session was chosen, and two clicked `Delete all saved notes` and `Copy selected as prompt` directly. Unsent-note and exit protection (invariants 11 and 15) were not touched; the closing and review store tests pass unchanged. No Rust changed.
- Looked at in headless Chromium: Notes with two and three notes in Stillwater Deep at 1180 by 790, with the `More` menu open (`10-notes`, `37-notes-more`). The composer and Notes now share `chooseTarget`, `targetKey`, and the remembered-choice helpers in `src/agent-targets.ts`.
- Also looked at: Notes at 720 by 480 in Stillwater Light. One note row shows above the foot there, and the list scrolls; the help line and the foot take most of the height (the standing help line is step 14's). Left to a Mac: anything in packaged WKWebView; Stillwater Deep at 720 by 480. `scripts/review-smoke.py` opens `More` before `Delete all` and no longer expects the session selector to start empty; it was not run. `.github/workflows/release.yml` names `Notes → More → Export` in the release text.

## Design rebuild, step 12: tabs (0.10.0)

- `pnpm check` and `pnpm test` pass (332 tests). New: `tests/tab-strip.test.tsx` renders a strip and holds `scrollIntoView({ block: 'nearest', inline: 'nearest' })` to a call on the active tab each time it changes (opening, switching, the active tab moving after a close), no call when nothing changed, and the stylesheet to a fade on each clipped edge. happy-dom does not lay out, so scrolling itself is not tested there. No document code changed, so tabs still cannot change a document.
- Looked at in headless Chromium: eight tabs at 720 by 480 with the last opened tab active, a fade at the left edge and the active tab fully in view (`36-tabs-clipped`, Stillwater Deep).
- Left to a Mac: anything in packaged WKWebView; the fade at the right edge and at both edges; switching with the keyboard and closing a neighbor in a long strip; `mask-image` on the strip's scrollbar.

## Design rebuild, step 5: composer and selection actions (0.10.0)

- `pnpm check` and `pnpm test` pass (329 tests). New: `tests/menu.test.tsx` holds the `More` menu to a menu button that opens on a click or an arrow onto an item, moves with arrows, Home, and End, closes on Escape with focus back on the button and the key hidden from the panel around it, and keeps an item that is off focusable with its reason. `tests/placement.test.ts` holds the selection actions above the selection when there is room, below it near the top of the pane, never over it, and inside the window sideways. `tests/feedback.test.tsx` holds the composer's foot to `Discard`, `More`, `Save as note`, `Send to Pi` in that order with `Copy as prompt` under `More`, and the foot to no wrapping. No Rust changed.
- Looked at in headless Chromium: the selection actions above a selection, the composer with a long busy session name at 720 by 480 and 1180 by 790, its foot after a failed delivery (`New request`, `Retry delivery`, the Refresh and Check receipt controls), the `More` menu open, Escape returning focus to `More` with the composer still open, Quick Open, the Actions menu, and Notes. Stillwater Deep and Stillwater Light. `Send to Pi` was the last control on its row and ended at the panel's right edge in each. The scenes are `34`, `34b`, `35` in `test-results/design-review/shoot.mjs`.
- Left to a Mac: anything in packaged WKWebView; the selection actions' `below` side on a real selection at the top of a pane (only tested as a function); the `More` menu with a pointer and VoiceOver; the composer in the amber themes. The window-level Escape handler in `src/App.tsx` now ignores Escape from inside an open menu; that was seen in Chromium only. `scripts/desktop-smoke.py`, `companion-smoke.py`, and `feedback-smoke.py` read `Discard` instead of `Discard request` and were not run.
- Dialogs, Quick Open, and the Actions menu take the same raised fill, outline, and floating shadow. A raised standard button sits on a raised panel with only its control outline to set it apart.

## Design rebuild, step 4: marks (0.10.0)

- `pnpm check` and `pnpm test` pass. New in `tests/marks.test.tsx`: each document state and each request state maps to one kind, the toolbar takes the most urgent request, no word for a finished turn claims success, the running ring turns once in 0.9 seconds and is still under Reduce Motion (and is the only animation in the stylesheet), selection keeps its tint while changed words, Find matches, and the current match are drawn apart, selected rows, tabs, and segments have an edge, and the request button reserves its mark slot. `tests/palette.test.ts` holds sand, mint, error, and the accent to 3:1 on paper, chrome, hover, and active, and the new `--outline` role to 3:1 on paper and chrome, in every theme. Tests that read `Needs attention` now read `Delivery uncertain`.
- Added roles `--sand`, `--mint`, and `--outline` to every theme. Stillwater Deep, Stillwater, and Stillwater Light take the Stillwater values; Fold Dark and Fold Light take amber-family values of my own.
- Looked at in headless Chromium: a changed word, a Find match, the current match, and a selection on one page in Stillwater Deep, Stillwater Light, and Fold Dark (`31-three-marks`); the running mark, request states, the tree, and the status bar (`32-marks-states`, `33-marks-settled`); a disk conflict (`12-conflict`).
- Not checked: anything in packaged WKWebView, the ring turning (a still capture cannot show it), Reduce Motion with the real setting, the narrow toolbar's corner mark, or the Monaco change bars in Source. In Fold Dark the sand and accent dots are close in hue. `scripts/feedback-smoke.py` and `scripts/companion-smoke.py` were changed to read the toolbar mark and the new request words and were not run.

## Design rebuild, step 8: empty requests (0.10.0)

- `pnpm check` and `pnpm test` pass (294 tests). New in `tests/closing.test.ts`: one predicate, `hasContent` in `src/inspection.ts`, decides whether a request counts as unsent. An empty whole-document request is dropped when hidden (`dropsWhenHidden` in `src/requests.ts`) and Quit asks nothing about it; a request with only an instruction and one with only a selection each still count, are kept when hidden, and still prompt at Quit. An attempted delivery, and a saved note being edited, are never dropped, and an emptied note being edited still prompts. No Rust changed.
- Looked at in headless Chromium: opening the composer and hiding it returned the toolbar to `Request`; hiding it after typing an instruction showed `Unsent draft`. The scene is `09b-empty-request` in `test-results/design-review/shoot.mjs`.
- Not checked: anything in packaged WKWebView, or the live Quit dialog with an empty composer open. The smoke scripts all start requests from a selection and were not changed for this step.

## Design rebuild, step 3: words (0.10.0)

- `pnpm check` and `pnpm test` pass (289 tests). New in `tests/feedback.test.tsx`: the selection actions read Explain, Review, and Change and send the `edit` intent for Change, and the composer's intents read the same. `tests/prompt.test.ts` still holds `src/prompt.ts` and `extensions/pi-sidelit/protocol.ts` identical, and neither file changed. Tests that named `Add to review`, `Review target`, and the exported `Edit` heading now name `Save as note`, `Notes target`, and `Change`. Rust format, check, and tests pass (43, plus 3 in the update-manifest example); the Rust changes are user-facing strings only (`Notes.md` as the export name and a few error messages).
- Looked at in headless Chromium against a mocked backend: Stillwater Deep with the `Read · Edit · Source` switch on a clean Markdown page, while editing, on an HTML page (Edit off), with the selection actions, a conflict, Notes, and Source; Stillwater Light at 720 by 480 (the switch stays on one line). The scenes in `test-results/design-review/shoot.mjs` were updated to the new labels.
- Review fixes: rich editing starts only from a click on Edit in that document (`EditEntry` in `src/mode-switch.ts`, tested in `tests/mode-switch.test.ts` with the refused-Edit then other-tab sequence); Edit leaves a disk-conflict comparison open; a control that is off for a reason (the mode switch, the bars, the document tools in Actions, Compare in a conflict) takes `aria-disabled` and stays focusable, with its reason read as its description (`src/Btn.tsx`); the Notes session selector is named `Pi session for notes`; `Meeting notes.md` is tested as a valid suggested name; `desktop-smoke.py` leaves rich editing by choosing Read and was not run. Composer, Requests, and Notes buttons that are off only while a step runs still use `disabled`.
- The prompt Pi receives still says `edit files only for an Edit note` in a batch. That is protocol text, not a label, and was left alone as instructed; the person now sees `Change`.
- Not checked: anything in packaged WKWebView. `scripts/desktop-smoke.py`, `companion-smoke.py`, `feedback-smoke.py`, `review-smoke.py`, and `updater-smoke.py` were changed to the new labels and selectors and were not run. Not checked on a Mac: the keyboard path through the switch, hover text on a disabled Edit with a pointer, Edit chosen from Source in the packaged app, and the narrow toolbar with the switch beside Save.

## Design rebuild, step 2: controls and tones (0.10.0)

- `pnpm check` and `pnpm test` pass (287 tests). New: `tests/controls.test.tsx` holds the Changes bar to one primary, the Find field to the shared `field` class, disabled bar buttons to hover text, and the stylesheet to the three button kinds with their opacities, three corners, three type tokens, no leftover `--action` roles, and the interface font as one variable that the document does not share. `tests/appearance.test.ts` covers the interface-font setting (two values, anything else falls back to IBM Plex Sans). `tests/palette.test.ts` no longer checks the removed action roles; it checks paper text on the emphasis and accent fills instead.
- The `--action`, `--action-hover`, and `--on-action` roles are gone from every theme. The primary button is the emphasis fill with paper text; the current Find match is the accent with paper text.
- Looked at in headless Chromium against a mocked backend, with Inter standing in for the System font: Stillwater Deep, Stillwater Light, and Fold Dark in the rendered editor, the Changes bar, the composer, Notes, a disk conflict and its comparison, Quick Open, the close prompt, Find, the update bar at 720 by 480, and the Actions menu with the interface-font choice. List markers stayed aligned with their first lines at 12px and at 28px text. Pressed and focus states were read from the stylesheet, not captured.
- Not checked: anything in packaged WKWebView, or IBM Plex Sans against the real system font there. `scripts/desktop-smoke.py` now clicks Saved as well as Save for its no-op saves, expects a clean document to read Saved, and expects IBM Plex Sans in the toolbar; it was not run. Not checked on a Mac: the pressed look with a pointer, every hover text on a disabled control, the keyboard path through each bar, and the look of the changed type sizes beside the old ones. The Rust checks were not run; no Rust changed.

## Design rebuild, step 1: tokens and themes (0.10.0)

- `pnpm check` and `pnpm test` pass (280 tests). `tests/palette.test.ts` now runs over all five themes: the existing 4.5:1 and 3:1 pairs, the text-tone bands, every color role present in each Stillwater theme, and every preview color equal to the shell's. `tests/appearance.test.ts` covers the new default, System resolving to Stillwater Deep or Light, and saved themes being kept.
- `vite build` succeeds, and the built bundle holds `src/style.css` unminified, which `src/themes.ts` parses at run time.
- Looked at in headless Chromium against a mocked backend, with Inter standing in for the system font: Stillwater Deep and Stillwater Light in the rendered editor, Source, Compare with a disk conflict, the Actions menu, a Mermaid diagram, and the MDX split; Fold Light in the MDX split. The MDX preview followed the shell's theme in each.
- Not checked: anything in packaged WKWebView. `scripts/desktop-smoke.py` was changed to expect System to resolve to a Stillwater theme and was not run. The Rust checks were not run; no Rust changed. Fold Dark's and Fold Light's secondary text moved (to 5.9:1 and 6.6:1) and was not looked at beside the old value. These need a Mac.

## v0.9.1 steadier scrolling and clearer sidebar marks

- `pnpm check` and `pnpm test` pass (264 tests). New tests cover jumps and reveals being claimed once, so a remounted editor or preview does not replay them.
- Rust format, clippy with `-D warnings`, and tests pass (43, plus 3 in the update-manifest example). New tests cover installing only the approved update version, insecure transport staying off unless explicitly `true`, and the committed updater config requiring a public key, signed versions, HTTPS endpoints, and no dangerous flags.
- Rust checks ran on a headless Ubuntu 26.04 host with the packages listed in `docs/development.md`, not on macOS. The release workflow runs them on macOS.
- Not checked in this pass: whether the ghost scroll is gone in packaged WKWebView (the reveal replay and image-size causes were found by reading the code, not reproduced), packaged `desktop-test` smoke runs, and the look of the new folder ring in each theme. These need a Mac.

## v0.9.0 search in files, link checks, any-commit comparisons, copy as prompt

- `pnpm check` and `pnpm test` pass (262 tests). New tests cover the unsafe-link filter (a document that already holds a `javascript:` link stays editable; adding a new one is refused), link extraction and problem reporting, Markdown note export, copied prompts matching `extensions/pi-sidelit/protocol.ts` byte for byte, and Copy selected as prompt sending nothing.
- Rust format, clippy with `-D warnings`, and tests pass (43). New tests cover content search bounds, case folding mapped back to the original text, folder-scoped Git status (including a folder named like a pattern and a sibling sharing its prefix), revision comparisons that reject option-like input, link targets that never report on paths outside the grants (checked before touching the disk and again after resolving symlinks), and suggested export names.
- Rust checks ran on Linux in a container with the Tauri GTK/WebKit libraries, not on macOS. CI and the release workflow run them on macOS.
- Not checked in this pass: packaged `desktop-test` smoke runs, native dialogs (Save for Export, folder watch-limit reporting), clipboard behavior in packaged WKWebView, and the look of the new dialogs. These need a Mac.

## v0.8.0 session-only request history

- `pnpm check` and `pnpm test` pass (254 tests). New tests cover fresh selection requests, unsent-draft protection, frozen retries, lost receipts, background tracking, cached reports, document/page filtering, and bounded history.
- Built the isolated `desktop-test` app. Packaged feedback, companion, and review smoke checks pass; all recorded zero focus steals and zero visible windows.
- Feedback uses test API responses to check Explain → Review → Edit without clearing the previous request, including a lost receipt. Earlier requests settle while a new draft stays intact. Checking a receipt does not send again. An unavailable request snapshot leaves the document's review marks intact.
- Companion uses a real Pi runtime with an offline fixture model and real edit tool. It checks a fresh request after delivery, the current-document history, retained change reports, and draft continuity while inspecting history. Review checks saved-note delivery and live Quit/update approvals.
- Inspected packaged captures in `test-results/ux-review/requests-dark.png` (1180×820) and `requests-light.png` (720×480), plus HTML history captures from companion. Controls fit; the document remains the main work area. These are test-fixture captures, not production request records.
- Release checks: frozen pnpm install, TypeScript, 254 frontend tests, seven test-app cleanup tests, Rust format/check, and 38 Rust tests passed. Packaged smoke checks used an isolated test bundle, not the installed app. Qgenie, Linux, real activation, and the full desktop/updater suites were not checked in this pass. Request history is intentionally lost on app exit; the native before-version cache still has its existing eight-request and memory limits.

## v0.7.1 Stillwater theme

Stillwater is a fourth choice under Actions → Theme, matching the terminal theme of the same name. It is opt-in; new installations still default to Dark, and System still chooses between Light and Dark.

- `pnpm check` and `pnpm test` pass (242 tests). `tests/palette.test.ts` holds Stillwater to the same pairs as Light and Dark, 4.5:1 for text and 3:1 for actions and focus, and checks that the isolated MDX stylesheet agrees with the shell.
- In packaged WKWebView, `scripts/desktop-smoke.py` checks the shell text color, the saved preference, and Monaco's background under Stillwater, and that switching themes does not remount Crepe or Monaco or dirty a document. `scripts/companion-smoke.py` checks that switching does not remount MDX.
- Desktop passed three runs in a row from a clean start, and companion, feedback, and review each passed.
- The `New File tab` timeout was a test race: Discard dismisses the dialog before native Close and the session write finish. The test sent ⌘N while the app was still locked. A held Close response reproduced the dropped command. The test now checks that pending Close blocks New File, then waits for the app to unlock before sending it again.
- The earlier `welcome icon` failures came from a test app left running. Desktop deliberately left its app open, and failure paths had no cleanup. Desktop and companion now reject a running test app and stop their own app on success or failure. Seven Python tests cover this lifecycle. A packaged check also confirmed that both scripts reject an existing app without stopping it, and that an injected failure leaves no app running.
- After these fixes, desktop passed twice and companion passed directly after desktop, with no manual app cleanup. All runs recorded zero focus steals and zero visible windows.
- Inspected Stillwater captures of the rendered editor, Source, Compare with a disk conflict, Actions, a Mermaid diagram, and the MDX split. These are in ignored `test-results/`.
- Release checks at 0.7.1: frozen pnpm install, TypeScript, 242 frontend tests, seven Python cleanup tests, Rust format/check, and 38 Rust tests passed. The ordinary Apple Silicon app and DMG built without `desktop-test`. Packaged smoke checks above ran before the version bump; the release workflow builds the universal artifacts from the tag.
- Not checked: the Stillwater look in a visible window, real activation, or HTML pages, which keep their own styling.

## v0.7.0 background test runs

Packaged test runs used to activate the app and put a window over whatever was in front, which also
made AeroSpace retile. `desktop-test` builds now run as a background process with a transparent,
click-through window. `scripts/focus_guard.py` samples the frontmost app every 0.1 s and lists on-screen
windows at the end of each run.

- Desktop (twice), feedback, review, companion, and updater pass in the background; every guarded run
  recorded 0 frontmost samples and 0 visible windows. Desktop recorded 296 samples in a 39 s run.
- `aerospace list-windows --all` did not list the test window during a run.
- Screenshots still draw with WebKit's occlusion detection off: five captures are 260–370 KB, and the
  compare view, opened to check, rendered correctly.
- Companion passed 14 of 14. Its earlier flake came from the suites, not from background mode: a script
  sent during navigation is lost and held the driver for 30 s, past a 20 s wait. Desktop and companion
  now set a 5 s script timeout and retry.
- Not exercised in background mode: real activation, the Dock, the menu bar, native dialogs, or a window
  really losing focus, because `isKeyWindow` is forced. `SIDELIT_TEST_VISIBLE=1` was not run either.

## v0.7.0 saved marks, request changes, walkthroughs, Find

Marks saved across close and restart; rewritten syntax no longer marked; math drawn from its
Markdown source; documents that changed during a request; `--note` and `--then`; ⌘F in the rich editor.

- `tests/crepe-roundtrip.test.ts` takes real Crepe's rewrite of bullets, emphasis, setext headings,
  rules, fences, tables, and reference links, and confirms only the edited passage is marked.
  `tests/changes.test.ts` holds real changes to being marked, including link targets and code language.
- `scripts/desktop-smoke.py` in packaged WKWebView: marks return after closing a tab and after SIGKILL
  and restart, and do not return once reviewed; a respelled file shows no bar; `\{a\}` draws braces and
  `\$y\$` stays text; walkthrough stops, `--then`, F9, narrow width; Find counts across marks and in
  code, skips drawn math, and leaves the draft and file bytes alone.
- `scripts/companion-smoke.py` with real Pi: a real edit is listed, opens with only that request
  marked, compares with the version when it was sent, and **All unreviewed** brings back earlier marks.
  This suite's long-running flake was the test: it instrumented the page before it loaded, so loading
  wiped its listener. It also read a frame's address while a late watcher refresh could replace it.
  With both fixed it passed 8 of 8 runs under AeroSpace.
- Rust tests cover baseline privacy, misfiled and damaged entries, pruning, added, removed and
  modified documents, and that a capped scan never calls a file new.

Limits: Sidelit cannot tell who changed a file. A folder too large to scan in two seconds is reported
as incomplete. F8 and F9 do not reach the app while focus is inside a preview frame; use the buttons.
A code block's words are marked only once Crepe has mounted it; the block outline always shows.

## v0.6.0 review loop

Changes marked against the last reviewed version or commit, with per-passage revert; unsaved
changes attached to requests; a finished-turn status; `--find`; outline and anchors; read-only
Git status through libgit2; math drawn while reading.

- Measured real Crepe with its Latex feature on: `Price $5 only.` became `\\$5`, `$$E$$` became
  `$E$`, and `$500 and $HOME` rendered as math. It stays off; math is decorations with a stricter
  rule. `tests/crepe-roundtrip.test.ts` holds `$`, inline, and display math byte-exact.
- Found through the packaged smoke test and fixed: Crepe's automatic paragraph after a final
  code block or table counted as an edit once a file had reloaded from disk, so any later
  transaction could mark a clean document unsaved. A `--find` right after a write could be lost
  to a preview reload.
- Unit tests cover change detection and revert round trips, block counts against real Crepe,
  headings and anchors, math rules, draft text, and the bridge's finished state. A Rust test
  sets `core.fsmonitor` and a required clean filter in a repository and confirms neither runs.
- `scripts/desktop-smoke.py` covers each feature in packaged WKWebView. `scripts/companion-smoke.py`
  uses real Pi: finished after a real edit, Show changes, and a draft reaching the model unsaved.

Limits: VoiceOver was not checked. Marks were not tried on a very large document; a difference
too large for block matching becomes one change. Intel is cross-compiled, not run.

## v0.5.0 rich editor for all Markdown

The read-only Markdown preview is gone. Every Markdown file opens in Crepe unless a test
showed Crepe would lose something: fence metadata, plus byte-order marks, unclosed
frontmatter, non-web link schemes, and files over 256 KiB go to Source. Mermaid draws in
Crepe code blocks through Pele, which now runs in the privileged webview with links and images off,
Crepe's DOMPurify sanitizer on its output, and the app CSP blocking scripts. MDX shows Monaco beside its live
sandboxed render. Source selections now reach the Explain/Review/Edit actions with an exact line.

- `tests/crepe-roundtrip.test.ts` runs real Crepe under happy-dom and checks each kept syntax
  byte for byte, both untouched and after a real document transaction elsewhere.
- `scripts/desktop-smoke.py` covers diagrams in the rich editor, invalid diagrams and their toggle, CRLF no-op save
  and rich edits, comments and raw HTML staying inert and byte-exact, the MDX split with live
  updates, the last good render and recovery, and Source selections reaching Explain.
- `scripts/updater-smoke.py` passed: signed install, real bundle replacement, restart, and no
  same-version update.
- On an AeroSpace tiling desktop the companion suite needs `SIDELIT_TEST_FLOAT=1`, and even then
  its wait for the sandbox bridge occasionally times out. Rerun before treating that as a failure.

## v0.5.0 project review fixes

The Pi bridge records a request only after sending and reports `failed` when Pi is idle,
has nothing queued, and has not consumed it after 10 seconds; retries keep the same ID,
target, and payload. Service commands no longer hold the shared lock across disk access,
and saves have their own lock. Stylesheet imports keep `$` sequences literal. DOMPurify and
KaTeX are overridden to patched versions, and CI runs on pushes and pull requests.

- TypeScript, Clippy with `-D warnings`, Rust format, all frontend/bridge and Rust tests,
  and `pnpm audit --prod` (no known vulnerabilities) passed.
- Packaged desktop, feedback, and review smoke tests passed. The desktop test covers
  `$`, inert raw HTML, and no document script execution.
- The real-Pi companion test passed four times on the final bundle with `SIDELIT_TEST_FLOAT=1`. Without it, tiled
  AeroSpace windows failed three different ways, and unmodified `9c0fffc` failed the same way.
- Real Pi with no model configured reported `received`, then `failed` at about 11 seconds,
  and a retry re-sent the request. That run used the socket directly, not the composer UI;
  the composer and batch retry paths are covered by unit tests.

Limits: the lock change has no direct regression test and was not tried on a slow or
hung disk. Monaco and Crepe are running with
override versions they did not pin; the packaged Monaco checks passed. Math and `:::` blocks
show as plain text in the rich editor. VoiceOver was not checked.

## v0.4.2 accents and welcome icon

The welcome screen uses the supplied light/dark SVG icons. Warm amber replaces
violet in Dark; burnt orange replaces it in Light. Shared tokens update actions,
focus, selections, Crepe, and Monaco without changing editor lifecycle. Isolated
Markdown/MDX links, selections, diagrams, and preview-bridge highlights use the
same warm colors. Dark error text is lighter to meet contrast requirements.

- TypeScript, all 144 frontend/bridge tests, and 28 Rust tests passed. Palette checks cover
  normal/hover action labels, selected text, links, errors, and syntax at 4.5:1,
  plus action/focus colors against shell surfaces at 3:1.
- Packaged desktop and feedback smoke tests passed after closing the prior
  isolated test app. The normal app was rebuilt without test instrumentation.
  These package checks ran before the version bump; the release workflow
  rebuilds and verifies v0.4.2.
- Reviewed light/dark welcome captures, wide/dark and narrow/light diagram
  captures, and attached-selection/narrow-feedback captures. Layout, neutral
  surfaces, and syntax colors are unchanged. The design scan reported only
  existing font-size and local-color advisories outside this palette change.
- The welcome icon test checks the current system media choice, then forces
  each picture source to verify both assets. It does not change OS appearance.

VoiceOver, live OS appearance switching, and arbitrary development-server page
colors were not manually checked. The preview bridge uses an amber inner edge
and a dark outer edge so its highlights remain visible on light or dark pages.

## v0.4.1 icon checks

The Fold icon pack is installed without changes to its artwork. The running
macOS Dock icon follows native appearance events; the static bundle icon is
light. Editor theme preferences and document handling are unchanged.

TypeScript, 140 frontend/bridge tests, 28 Rust tests, Cargo check/format, and
the packaged desktop smoke test passed. The icon test loads both ICNS variants
in AppKit and checks light/dark selection. All installed icon assets match the
supplied ZIP, and the test bundle contains the new light icon. The ordinary app
was also built without test instrumentation. These package checks ran before
the version bump; the release workflow rebuilds and verifies v0.4.1.

Live system appearance switching, non-macOS icons, Intel runtime, and older
macOS versions still need manual checks. The signed updater smoke test was not
repeated for this icon-only patch. Finder retains the static light icon.

## v0.4.0 release checks

Saved review notes, batch delivery, request visibility, quit protection, and
HTML-comment previews are included in v0.4.0. The feature checks below record
the implementation passes before the release version was set.

Release checks passed: frozen pnpm install, TypeScript, 140 frontend/bridge
tests, 27 Rust tests, Cargo check/format, and the isolated signed updater test
at v0.4.0. The updater test used a disposable key and its own bundle; it checked
version/signature rejection, failed-install draft retention, real replacement,
and restart without stale CLI paths. It did not touch the installed Sidelit.
Packaged review, feedback, editor, and real-Pi fixture checks passed in the final
feature pass. The macOS release workflow checks universal architectures,
installer signatures, and the signed update feed before publication.

VoiceOver, Intel runtime, and older macOS versions still need manual checks.
Current releases remain ad-hoc Apple-signed, not notarized.

## Quit protection for unsent requests — unreleased

Quit, window close, and update/restart now share live request approvals with
Save to Notes / Discard / Cancel. Save waits for local storage and never sends.
Failed saves leave the app open. Edited saved notes keep their original ID;
unchanged saved notes need no prompt. Discard consent does not erase a request
if another prompt is canceled or exit fails. Attempted deliveries are not saved
as new unsent notes. Cancel receives focus after the modal opens.

- TypeScript, **140 frontend tests**, **27 Rust tests**, Cargo check/format,
  and whitespace checks passed. Unit tests cover storage failures, a full list,
  unavailable storage, changed requests across awaits, and stale approvals.
- Packaged `review-smoke.py` covers hidden drafts, Cancel/Escape, failed save,
  real save/quit/restart, explicit discard, unchanged and edited saved notes,
  unchanged document bytes/mtimes, and no extra delivery. It emits the native
  close event's `request-quit` message; Rust's window-close/exit routing was
  checked in `main.rs`. Update cancellation and failure use a test API, not an
  actual installer. No new native permissions or shipping test hooks were added.
- Packaged feedback and full desktop checks passed. The real-Pi companion test
  passed with its offline fixture model. The ordinary app was rebuilt without
  `desktop-test`; no installed app was replaced and no release was tagged.
- Light 720×480 and dark 1180×820 captures reviewed:
  `test-results/review/quit-unsent-light.png` and `quit-unsent-dark.png`.

Limits: force-quit and crashes can still lose a quick draft. The signed updater
installation test and VoiceOver were not rerun in this pass.

## Request dismissal and draft visibility — unreleased

Escape and Hide now clear the attachment highlight without discarding the
request. The preview also clears its native text selection. An explicit Reveal
selection can show the highlight with the composer closed; Escape clears it.
The toolbar keeps an Unsent draft label visible at narrow widths. It changes to
View request when delivery starts, not when a receipt arrives.

The packaged feedback regression failed on the old build and passed with the
fix. Packaged checks cover rich text, Mermaid previews, saved-note reveal,
reopening the same draft, and the visible label at 720×480. The real-Pi fixture
checks that delivery no longer leaves an Unsent draft label. TypeScript and all
134 frontend tests passed. Screenshots:
`test-results/ux-review/hidden-draft-narrow.png` and
`test-results/mermaid-hidden-draft.png`.

No installed app was replaced. Rust code was unchanged; Rust tests and VoiceOver
were not rerun for this fix. Quick requests still last only until app exit.

## Saved review notes — unreleased

One local list holds up to 20 notes. Add to review and Save note are explicit
local-save actions. Selected notes from one project or live-page origin are sent
as one bounded message. Its ID, target and payload are saved before sending and
kept unchanged for retry. Restarts do not send; acceptance is not completion.

Verified in this pass:

- TypeScript, **134 frontend/bridge tests**, **27 Rust tests** (including updater
  manifest tests), Rust formatting/check, and packaged builds.
- `scripts/review-smoke.py`: actual packaged WKWebView, multi-file capture,
  edit/hide/resume, reveal, explicit target, payload preview, private atomic
  storage, a dropped receipt, restart, identical retry, removal, unchanged file
  bytes and modification times, and controls at 720×480. The receiver is a
  private test socket; no real agent receives these batch requests.
- `scripts/feedback-smoke.py` and the full `scripts/desktop-smoke.py` passed.
  Desktop tests now float their own window under AeroSpace and scroll the lazy
  code editor into view instead of depending on the desktop's layout.
- `scripts/companion-smoke.py` passed with real Pi, its real edit tool, and an
  offline fixture model. It verifies the existing single-request flow. Socket
  unit tests cover one-message batch delivery and deduplication through Pi hooks.
- Wide dark and minimum-size light captures reviewed in-thread:
  `test-results/review/notes-dark.png` and `notes-light-minimum.png`. No new
  dependencies, chat history, automatic resolution, or browser engine was added.
  The new panel title uses the documented type scale; remaining detector
  advisories are in existing CSS outside this change.

Limits: no live-model batch run, Linux, or VoiceOver check. Saved notes are not
encrypted. Batch delivery needs the updated Pi extension and `/reload`.
No installed app or integration was replaced, and no release was published.

## HTML comment previews

Markdown with complete HTML comments now uses the read-only sandbox preview,
not Crepe. Comments stay hidden and unchanged; editing requires Source. Other
raw HTML and unsupported syntax still use Source.

- `pnpm check` and all **119 frontend/bridge tests** passed.
- The isolated packaged `desktop-smoke.py` passed, including comment visibility,
  blocked rich editing, sandbox isolation, Source/Rendered switching, and CRLF
  bytes and modification time unchanged after Save.
- Tests cover inline, multiline, adjacent, and literal code comments; mixed raw
  HTML; unclosed comments; disk refresh; recovery; and dirty-draft conflicts.
- Light and dark captures reviewed in-thread: `test-results/comments-light.png`
  and `comments-dark.png`. No layout or styling changes were needed.
- The actual `../mrmr/PRODUCT.md` passes the read-only preview check unchanged.

No installed app was replaced. Rust unit tests and VoiceOver were not rerun.
The isolated bundle uses `desktop-test` and must not be distributed.

## v0.3.0 — Mermaid previews — 2026-10-24

Pele 1.9.0 renders fenced Mermaid blocks offline in the opaque-origin preview.
Markdown files with diagrams stay read-only in Rendered mode and editable in
Source. The other fidelity checks remain in place. MDX shares the renderer.

Verified in this pass:

- TypeScript, **101 frontend/bridge tests**, **23 Rust tests**, and frontend build.
- Full packaged `scripts/desktop-smoke.py`, with new checks for two diagram types,
  invalid-source fallback, no parent DOM or native API access, live themes and
  font size, narrow layout, CRLF preservation, and no-op Save modification time.
  The test injects its probe through the test transport, not shipping code.
- Unit tests for disabled diagram links/images, inert HTML labels and Markdown
  expressions, source/edge/output limits, the 32-diagram cap, frontmatter,
  mixed unsupported syntax, dirty drafts, and external refresh.
- Wide dark, narrow light, and error-state captures reviewed in-thread:
  `test-results/mermaid-dark.png`, `mermaid-light-narrow.png`, and
  `mermaid-invalid.png`. No separate reviewer was available. The scoped review
  result is **ship**; existing MDX palette drift was not changed.
- Ordinary app bundle rebuilt without `desktop-test` during feature checks.
  Release preparation sets all three manifests and the Cargo lockfile to 0.3.0;
  frozen pnpm install, type checks, all tests, and Rust format/check pass again.
- The README image at `docs/images/sidelit.png` (removed on 2026-12-09, see the
  top of this page) is an actual packaged 0.3.0
  WKWebView capture, with demonstration content and no user documents. It was
  checked at 1180×850 logical pixels and includes embedded capture provenance.
  No installation into `/Applications` was performed.

Limits: full Mermaid syntax compatibility and VoiceOver were not checked.
Pele uses its own layout. Diagram size limits do not impose a CPU time limit;
complex input can still delay rendering.

## v0.2.0 release preparation — 2026-10-23

All manifests and the Cargo lockfile agree on 0.2.0. Frozen pnpm installation,
TypeScript, 89 frontend/bridge tests, Rust formatting/check and 23 Rust tests pass.
`scripts/updater-smoke.py` passed against disposable app bundles and a temporary
signing key: version substitution and corrupt archives are rejected, cancelled
and failed installs preserve the dirty draft, Save precedes installation, and
real bundle replacement/restart succeeds without reusing a deleted CLI path.
The current version is not offered again. The test's editing step now explicitly
enters rich Edit, and its restart assertion checks the empty view rather than old
branding copy. No production key or ordinary running app was used by that test.

## Selection workflow and integration setup — 2026-10-23

Markdown now opens read-only with explicit rich Edit. Selection-adjacent Explain,
Review and Edit open a retained request: Hide/Escape, repeated opening and tab
changes preserve its instruction and original attachment. Capture records the
document version immediately, before the composer opens. Changed or unsaved
context is disclosed; text/element highlights refuse mismatched locations.
Delivery attempts retain their original target, ID and payload. Answers remain
in Pi, with a focus-only Show in Rex action.

Verified in this pass:

- TypeScript check, **89 frontend/bridge tests** and **23 Rust tests**, including
  multi-paragraph anchors, ambiguous/deleted selections, installer dry-run,
  idempotence, upgrades and preservation of modified/extra files.
- Full packaged `desktop-smoke.py`: rich and Monaco input, CodeMirror blocks,
  undo/redo, no-op saves, conflicts, refresh, file lifecycle and crash recovery.
  The suite caught a Crepe read-only transition that did not update embedded
  CodeMirror blocks; a decoration-only node-view refresh fixed it without
  changing canonical text or replacing editor models.
- Packaged `feedback-smoke.py`: selection capture predates composer opening,
  attachment replacement retains Explain, requests survive hiding/reopening and
  tab changes, stale context appears, and reading/selection writes no file bytes.
  The delivery controls remain visible at 720×630 and 720×480. Captures and the
  report are under `test-results/ux-review/`.
- Packaged `companion-smoke.py`: real Pi 1.4 runtime in a separate Rex pane,
  read-only doctor health check, busy-session follow-up, consumption acknowledgment,
  real edit-tool execution and live refresh without losing reading position.
  HTML/MDX/server previews, local assets, script opt-in and sandbox boundaries
  passed. The model is an isolated deterministic offline fixture, not a personal
  model account or the user's existing Pi session.

Setup embeds the matching Pi extension and agent skill in the executable and
installs versioned private resources. Doctor and sessions emit schema-versioned
JSON, distinguish installed from loaded receivers, and do not send instructions.
The installed user's integrations and running ordinary Sidelit were not replaced
or restarted. No Rex plugin, new runtime dependency or terminal typing was added.

The independent reviewer scored all five submitted fixes resolved and returned
**ship for the submitted scope**, including the rebuilt wide/narrow captures.
Rust format/check, skill validation and `git diff --check` passed. The ordinary
release app was rebuilt without `desktop-test`; its build ID is
`0cd57af-1792813685`, and `codesign --verify --deep --strict` passes. Its setup
dry-run reports both existing repo-linked integrations current. Nothing was
pushed or installed into `/Applications`.

Limitations: one active request at a time, held in memory until app exit; no batch
review queue or persisted feedback drafts. Explain/Review are instructions to Pi,
not an agent permission boundary. Source lines remain inferred text matches;
ambiguous or changed attachments require selecting again. Dev-server inspection
requires the updated opt-in bridge. Native accessibility/VoiceOver and focus-only
Show in Rex still need a manual human pass.

## Scroll preservation and Rex styling — 2026-10-23

The preview previously removed/recreated its iframe without preserving view state.
It now keeps the old frame during preparation, captures a bounded scroll snapshot
through the isolated bridge, and restores a visible anchor/offset with a pixel
fallback. This includes up to eight scrolling elements and a 32-document memory
cache. Restoration waits up to two seconds for layout and stops on user input;
it does not restore a different development-server route. Disabling the server
bridge also disables its inspection and keyboard interception.

Verified:

- **82 frontend/bridge tests**, including shell and sandbox syntax-contrast
  regressions, TypeScript check, **20 Rust tests**, Rust format
  check and `git diff --check`.
- Packaged WKWebView: long-page HTML, CSS refresh, 250px of content inserted
  above the reading position, manual refresh, nested scroll position, MDX
  recompilation and local server reload. The same passage stayed within 2px
  of its previous viewport offset.
- A real Pi runtime in a separate Rex pane accepted a busy-session follow-up,
  used its real edit tool, and updated HTML without moving the reading position.
  The model remains the deterministic offline fixture; no personal model account
  or existing agent session was used for this test.
- Full desktop smoke suite: no-op saves, dirty conflicts, merge safety,
  undo/redo, recovery/crash handling, image watching, live font/theme changes
  without editor remounts, and no unhandled JavaScript errors.
- Dark/light, Source, conflict, focus and Actions-panel captures in packaged
  WKWebView at 1180×790 and 720×630, plus the 720×480 minimum window. Captures and
  geometry checks are in `test-results/polish/rex/`; companion captures and logs
  remain under `test-results/companion-*`.
- The repository-owned skill at `skills/sidelit/SKILL.md` now describes all
  supported formats and distinguishes the skill from the Pi receiver extension.
  The skill validator passes. The installed skill on this machine is already a
  symlink to that repository folder.

Rex's current native app was inspected directly; the official Superlogical site
was also checked but uses a different light documentation design. The new shell
adapts the native app's charcoal/violet palette, soft tabs, compact icons and inset
panes. HTML/server document styles remain independent. No dependencies or fonts
were added in this pass. The design hook's only findings were two sandbox aliases
for existing fonts; those exact values were documented and narrowly suppressed.

The independent visual review requested higher syntax contrast. That fix was
recaptured and scored resolved (`ship` for the scored contrast fix), with no
introduced regressions observed in the supplied captures. Palette tests now
enforce at least 4.5:1 for normal shell/editor text and MDX syntax in both themes.
The ordinary app was rebuilt without `desktop-test`; its ad-hoc signature passes
`codesign --verify --deep --strict`. No release publishing or installation into
`/Applications` was performed.

Limitations: view state is not saved across application restarts. Removed,
ambiguous, sticky, virtualized or heavily restructured anchors use best-effort
pixel restoration; layout arriving after the bounded two-second window can still
move content. A development server needs the updated opt-in bridge to participate.
No changes were made to the user's running Sidelit, Rex or Pi sessions.

## Visual companion review — 2026-10-23

Reviewed the previous implementation against the visual-companion brief. Corrected
the MDX whitelist renderer (now real compilation/execution in an isolated frame),
inherited `srcdoc` CSP and frame navigation failures, stylesheet-relative assets,
missing asset watches, ambiguous target selection, overlong macOS socket paths,
and premature claims of Pi acceptance. Added the actual page-side development
bridge, bounded context validation, retry-safe receipts, lifecycle cleanup, and
responsive feedback states. Existing file/save/recovery logic was retained.

Verified on this Mac:

- `pnpm install --frozen-lockfile`, `pnpm check`, and **70 frontend/bridge tests**.
- Rust formatting/check and **20 Rust tests** (17 application + 3 update signature).
- Extension and offline-provider TypeScript against the installed **Pi 1.4.0** types.
- Packaged `app.sidelit.companion-check` WKWebView, not a browser approximation.
- Full `scripts/desktop-smoke.py`: no-op/optimistic saves, rich/source editing,
  undo/redo, source fidelity, dirty conflict protection, merge races, recovery
  crash/restart/deletion, font/theme identity, and nested image refresh without
  changing Markdown. No unhandled JavaScript, CSP, or worker errors.
- `scripts/companion-smoke.py`, launched in its own Rex terminal pane, with an
  **actual Pi runtime and actual edit tool**. The provider is a deterministic
  offline fixture, not a remote LLM. Feedback sent from the composer while Pi was
  busy became a native follow-up, received an acknowledgment, was consumed by Pi,
  edited the temporary HTML, and refreshed the preview. Shutdown removed its
  socket and registration. No personal Pi configuration or account was used.
- HTML scripts off by default; explicit trust; local CSS/SVG and stylesheet
  refresh; configurable viewport; text/DOM selection; real MDX JSX, expressions,
  components, tasks and highlighting; import errors; development-server bridge.
  Local frames had no Tauri globals and could not read the parent document.
  Initial script failures surface even before the inspection handshake; WebKit
  may redact their details because the frame has an opaque origin.
- Packaged captures inspected at 1180px and 720px window widths. The Impeccable
  pass guided compact controls, selection summaries, focus/error states, and
  overflow fixes without replacing the existing visual system. The static
  detector reported no findings; this is not an accessibility certification.

Evidence is in ignored `test-results/desktop-review.log`, `desktop.json`,
`companion-review.log`, `companion-pi-events.json`, and `companion-*.png`.
The test bundles are not for distribution; ordinary builds exclude WebDriver.

An ordinary `pnpm tauri build --bundles app` also passed, with no `desktop-test`
feature. The ad-hoc-signed Apple Silicon app is at
`src-tauri/target/release/bundle/macos/Sidelit.app` (about 16.94 MiB). Build warnings
remain for the large editor chunks and harmless empty MDX dependency directives.
No app installation or release publishing was performed.

Remaining real-world checks: your chosen hosted/local LLM provider, your specific
framework's HMR and embedding policy, native dialog/VoiceOver interaction, Intel,
Linux, and older macOS versions. The real Pi queue/tool/extension lifecycle was
tested; model reasoning and arbitrary framework runtimes were not. Standalone
MDX intentionally rejects imports; project-aware MDX uses an existing server.
No production updater installation or release signing was performed in this pass.

Official API references checked: [Pi extensions](https://pi.dev/docs/latest/extensions),
[MDX compiler](https://mdxjs.com/packages/mdx/), and
[Rex automation](https://www.superlogical.com/rex/docs/automate/server-api), alongside
installed Pi types/implementation and live Rex CLI responses. Rex discovery uses
read-only commands with autostart disabled; delivery never simulates terminal input.

The older sections below are historical measurements, not new performance claims.

## Environment

Checked on Apple M5 Pro, 48 GiB RAM, macOS 26.6.2 (25G83), arm64. Rust 1.95.0, Node 26.8.1, pnpm 10.33.2. The desktop engine was the installed WKWebView, not Chromium.

## Build and automated results

All passed:

- `pnpm check`
- `pnpm test`: **42 tests**, including document safety, close races, recovery writes, fidelity, and appearance
- `cargo fmt --manifest-path src-tauri/Cargo.toml --check`
- `cargo check --manifest-path src-tauri/Cargo.toml`
- `cargo test --manifest-path src-tauri/Cargo.toml`: **12 tests**, including actual files, notify events, recovery, scoped search, and bounded reads
- `pnpm tauri build --features desktop-test` with the isolated `app.sidelit.feature-check` identifier
- `scripts/desktop-smoke.py` with `SIDELIT_TEST_BINARY` set to that isolated bundle
- Final **ordinary** `pnpm tauri build`, with no test feature

The final bundle is `src-tauri/target/release/bundle/macos/Sidelit.app`. Its disk size is about **13.01 MiB**. It uses an ad-hoc signature, not a Developer ID signature or Apple notarization. The build still reports the existing large-editor-chunk warning; Monaco remains lazy-loaded.

### Packaged WKWebView checks

The optional embedded WebDriver plugin drove the packaged app. It is feature-gated out of the ordinary release.

Verified through actual desktop commands and editor DOM input:

- Crepe rendered input and Monaco source input, with edits surviving mode and tab switches.
- Source syntax display, line numbers, wrapping, and find. Selection and source copy/paste event handling were also checked. A separate Crepe check copied selected text to the macOS clipboard successfully, then restored its prior text value.
- Rich bold and Save shortcuts through keyboard events. Native menu key routing still needs a manual pass.
- Source loaded from the local bundle. Monaco workers used `/assets/editor.worker-*.js`; comparison ran without worker errors, CSP violations, or unhandled JS errors.
- Relative local PNG loading. A real rich edit and Save retained the image's original alt text and path. This caught Crepe's optional block-image alt-text conversion; Sidelit now uses Milkdown's standard image schema instead.
- No-op Save preserved fixture bytes and modification time. CRLF remained intact after rich edits. Unsupported body syntax remained in Source. Rich body edits preserved frontmatter bytes, including comments and CRLF.
- Clean-buffer external refresh and read-only review of its prior disk version; dirty-buffer conflict with an editable draft comparison; cancel and confirm Reload.
- Atomic rename, deletion, and recreation observed through directory watches.
- Dirty Close and Quit showed a prompt; Cancel kept the draft. Save on Close wrote the draft.
- Repeated CLI calls reused the same instance and tab. Relative paths from a different caller cwd, spaces, Unicode, and `--source` worked.
- Task, bullet, numbered, nested, wrapped, and two-digit list markers aligned with the first text line. The desktop test checks their geometry to within 0.75 CSS px.
- Light and dark themes were captured. A native resize request did not change the capture's viewport; narrow-window visual testing is therefore **not** claimed.

A separate cold Launch Services check used `open -a <Sidelit.app> /tmp/sidelit-native-check.md`. The Markdown document opened through the native macOS file-open event.

Frontend state tests cover stale reads, edits during Save, late responses after Close, retained pending snapshots after deletion, duplicate opens, unsupported syntax, and draft retention. They also cover reviewed-hash merge saves, restored baselines, frontmatter boundaries, sticky Source mode, parser call frequency, live close approvals, and coalesced recovery writes. Rust tests cover optimistic conflicts, no-op byte/mtime preservation, no-clobber creation, atomic replacement, chunked writes, recreation, path scopes, and symlink escapes.

Test output and captures are written to ignored `test-results/`. The test server on port 4445 was not present after the ordinary release launch.

## Font and theme update

The update was tested in a separate `Sidelit Check.app` with its own application identifier. The normal running Sidelit instance and its drafts were not closed or changed.

Verified in packaged WKWebView:

- IBM Plex Sans and Inconsolata font faces loaded from bundled WOFF2 files. Rendered paragraphs use IBM Plex Sans; Monaco and fenced code use Inconsolata. Font licenses are included in the bundle.
- One Light and One Dark apply to the shell, rendered code blocks, Monaco, and comparison. Source backgrounds match the shell palette. Sun, moon, and system icons render as SVG geometry.
- System preference resolves to the current OS theme. Explicit overrides apply immediately. Theme and font size survived a webview reload. Live OS notifications are handled by `matchMedia`; the machine-wide appearance setting was not changed during tests.
- A− / A+ and keyboard shortcuts update text size without replacing the Crepe or Monaco editor DOM, changing file bytes, or marking clean documents dirty.
- List marker geometry passes at 12, 16, 24, and 28px, including nested/wrapped items and two-digit numbers.
- The full existing desktop smoke test passed with no worker, CSP, or JavaScript errors. Inspected light/dark rendered-code captures and dark Source. The mechanical design check returned no findings.
- A final production build without test instrumentation passed. The isolated test app was closed; the original user window was left running. Restart that window to load the new build.

## Recovery and review update

All six audit findings were addressed. The update also adds the six approved feature groups. Additional regression checks passed:

- Close/Quit approvals use live revisions and reject drafts changed during a delayed save. Closing a dirty background tab leaves a valid active editor.
- Save Copy authorization survives removal of the original parent directory. Native-selected creation rejects existing names and invalid destinations without replacing files.
- Bounded file reads reject FIFOs and directories. Image I/O no longer holds the service mutex.
- Source stays selected after its triggering syntax is removed. Routine renders and Source typing do not run the Markdown safety parser.
- Quick Open searches the authorized workspace, skips symlinks/generated folders, and supports keyboard selection. Traversal limits are covered in Rust.
- Editable Compare accepts individual changes through Monaco's native controls, including disk-only insertions. Enter and Space activation passed; controls were not inside an `aria-hidden` ancestor. A newer disk version blocked Save Merged. Direct draft edits and a final merged save also passed.
- Clean external changes retained their previous disk snapshot for read-only review.
- New File and Save As frontend success, cancel, and error paths passed with simulated native selections. Save As kept the original draft; Rust separately tested actual no-clobber file creation.
- Recovery wrote a real private checkpoint. The test killed its isolated host process, changed a file externally, restarted the app, and restored the saved draft beside the disk conflict. Native restore approval was simulated; CLI grants still authorized the real file reads. Turning recovery off removed the checkpoint.
- Recovery tests covered private permissions, expiration, malformed checkpoints, write coalescing, and waiting for writes before deletion. Original files are not recovery targets.
- Cold startup testing found and fixed a listener-registration race that could consume the first CLI request before initialization. Recovery initialization no longer replaces those listeners.

Packaged smoke output had no worker errors, CSP violations, or unhandled JavaScript errors. Final test-build observations were **0.644 s** cold handoff, **1.157 s** to observed editor readiness (including the 0.5 s test delay), and **0.055 s** warm handoff. These are not production performance benchmarks.

Inspected captures for frontmatter, Quick Open, editable Compare, external-change review, recovery settings, and the restore offer. The existing visual system was retained. The mechanical UI check returned no findings. Native dialog automation was unavailable (`System Events` reported UI scripting disabled); no OS permissions were changed for these tests.

## Rendered width, Undo/Redo, and agent skill

Checked in the isolated `Sidelit Input Check.app` (`app.sidelit.input-check`). The normal running Sidelit instance was left untouched.

- The rendered column has no fixed width cap. Packaged geometry checks confirmed 10% side padding and a 32px minimum gutter in a 300px editor pane. Light/dark captures were inspected. This is not a native narrow-window test; the WebDriver resize limitation still applies.
- Cmd/Ctrl+Z and Cmd/Ctrl+Shift+Z keyboard events, plus `menu-action` events, reached the real Crepe and Monaco histories. These checks do not prove physical macOS menu key-equivalent dispatch.
- Undo/Redo worked in rendered paragraphs, code blocks, Source, and editable disk-change adoption. The read-only disk pane and clean-change review did not edit the draft.
- Returning to the loaded rich document restored its original Markdown, including formatting, frontmatter, and CRLF. Disk refresh reset rich history; Undo did not restore an obsolete disk version. History operations did not save files.
- Quick Open retained its own native text history. Undo in an empty search field could not change the document behind the dialog. A temporary textarea inside Monaco checked the same field-routing boundary without changing the source buffer.
- A direct synthetic Find-widget test exposed a canceled promise in Monaco's WebKit clipboard workaround. The routing test uses the textarea fixture instead; native Find/clipboard interaction still needs a manual pass. The final smoke run reported no worker, CSP, or unhandled JavaScript errors.
- The full desktop smoke test passed, including the real recovery checkpoint, forced termination, restart, conflict-safe restore, and deletion. Restart now waits for the webview to settle before opening its WebDriver session. The script rejects the ordinary application identifier before it can launch or kill an app.
- All 42 frontend and 12 Rust tests, type checks, and Rust formatting passed. An ordinary `pnpm tauri build --ci --no-bundle -- --locked` passed without test features; no running app bundle was replaced. The mechanical UI check reported no findings.
- `skills/sidelit/SKILL.md` passed frontmatter validation. Its CLI syntax matches the existing parser and desktop handoff checks. Local links were installed in `~/.agents/skills/sidelit` and `~/.claude/skills/sidelit`.

These features require v0.1.1 or later; v0.1.0 did not include them.

## Signed updates

The repository and downloads are now public. The updater uses the public GitHub release feed, HTTPS checks/downloads, a committed public key, and signed-version enforcement. The private release key is outside Git and is stored separately in an Actions secret; see `RELEASING.md`.

`python3 scripts/updater-smoke.py` passed against real packaged WKWebViews, with a disposable key and local HTTP feed in a separate test app:

- A missing feed reports an error on a manual check without blocking editing.
- Cancel keeps the draft and the old app. Discard followed by a failed install also keeps the draft in memory and does not change its file.
- An archive with changed bytes is rejected. A valid signature paired with a false new version is also rejected before installation.
- Save completes before a valid update replaces the real test bundle. The updated process starts and recognizes its new version; it does not offer that version again.
- A PATH-symlink CLI launch works. Testing found that a GUI started through the raw symlink could not use Tauri's updater; the CLI now resolves its executable before starting the GUI.
- Restart works after the original CLI file has been deleted. It does not reuse that file argument or the old handoff receipt.

The test builds versions `0.0.0` and the current version, checks their distinct process lifetimes, and removes its app and temporary key. It never uses the release key or replaces the ordinary Sidelit app. Tests wait for the save dialog before selecting Save, so they cannot click the toolbar's Save button instead. Update-offer and progress captures were inspected; no new layout issue was found.

All 42 frontend and 15 Rust tests passed, including release-signature checks for changed bytes, changed claimed versions, altered trusted comments, and invalid signatures. Type and formatting checks passed. The full desktop smoke test also passed with no worker, CSP, or unhandled JavaScript errors (0.473 s handoff, 0.989 s observed readiness, 0.056 s warm handoff on this run). Actual native administrator approval, a quarantined browser download, and Intel runtime remain unverified.

## Visual polish

Checked in the isolated `Sidelit Polish Check.app` (`app.sidelit.polish-check`). No ordinary app bundle was replaced. The changes are limited to the shell, CSS, menu dismissal, tests, and documentation; the editors and file services are unchanged.

Before/after captures use the same fixture, three tabs, sidebar width, and native window sizes. Measured CSS viewports were **1180×790** and **720×630**. AeroSpace was forcing the test window into a tile; floating only that window allowed WebDriver to resize it. This resolves the earlier narrow-window test limitation on this machine.

Visually inspected:

- One Light and One Dark, with long filenames, nested folders, multiple tabs, and neutral selection states.
- Rendered headings, nested/wrapped lists, tasks, two-digit markers, tables, inline code, and fenced code.
- A real unsaved edit beside a watched disk conflict, in both window sizes.
- Actions and its appearance controls, a visible focus ring after Escape, and the panel fitting a **720×480** CSS viewport.
- Source in both themes, with the unsaved indicator and conflict actions retained.

Captures and the local fixture/capture script are in ignored `test-results/polish/`. Compare `before/` with `final/`. Tern screenshots were not available in the request or local repository, so no direct reference-image comparison is claimed.

Passed:

- `pnpm check` and all **58 frontend tests**.
- Rust formatting, `cargo check`, and all **15 Rust tests** (12 app tests plus 3 release-signature tests).
- Isolated packaged build and the full `scripts/desktop-smoke.py` run, including recovery crash/restart/deletion. No worker, CSP, or unhandled JavaScript errors were reported.
- New desktop assertions for Actions staying open during text-size changes, Escape focus return, outside-pointer dismissal, focus leaving the panel, and dismissal on a file action.
- First-heading spacing before and after a real edit, including Crepe's cursor widgets. Existing list geometry checks still pass at 12, 16, 24, and 28px.
- Existing no-op save, editor identity, undo/redo, and fluid-width checks. A separate capture assertion retained the dirty rendered draft, DOM identity, selection, and scroll through a theme change.
- Ordinary `pnpm tauri build --ci --no-bundle -- --locked`, without test instrumentation. The existing large-editor-chunk warning remains.

A mechanical UI scan reported no findings. The test app was closed after the checks. Physical keyboard traversal, native dialogs, VoiceOver, and older macOS/Linux runtimes still need manual verification. No updater install test was repeated for this visual-only change.

## Measured startup and idle use

The following numbers are the **baseline before the font/theme and recovery updates**; process memory and CPU were not remeasured for these changes. Measurements are observations on this Mac, not framework guarantees.

**Ordinary release, one sample document:**

- Cold CLI handoff: **0.187 s**.
- Warm CLI handoff to Source: **0.055 s**.
- Packaged test-build editor observed ready in **1.127 s** on the final run, including a deliberate 0.5 s WebDriver settling delay. This is an upper-bound observation, not an exact first-paint measurement. Earlier test runs observed 0.67–1.08 s by the same method.

`python3 scripts/measure-macos.py` took five process samples, two seconds apart, after five seconds of settling. RSS ranges were:

| Process observed during launch | Rendered | After opening Source |
| --- | ---: | ---: |
| Sidelit host | 104.6–104.8 MiB | 117.4–117.5 MiB |
| WebKit WebContent | 148.7–149.1 MiB | 277.4–277.7 MiB |
| WebKit GPU | 35.7–36.0 MiB | 41.7–41.8 MiB |
| WebKit Networking | 13.2 MiB | 13.3 MiB |

The observed RSS sum was roughly **303 MiB rendered** and **450 MiB with Source loaded**. RSS can include shared pages; it is not an exclusive physical-memory footprint. These were new WebKit processes observed during this app's launch, not a claim that every OS service is exclusively owned by Sidelit.

`ps` sampled idle CPU at **0.0%** for the host, GPU, and networking processes. WebContent samples were **0.0–0.1%** in both modes. CPU time rose about 0.01 s in the eight-second sample span. These short idle samples do not measure editing load or large-document behavior.

Monaco is lazy-loaded, but its memory cost is still material once opened. No lower footprint is claimed.

## Release packaging

A native Apple Silicon DMG was built with `CI=true pnpm tauri build --ci --bundles app,dmg -- --locked`. Its disk-image checksum passed. It was mounted read-only, and its `Sidelit.app`, Applications shortcut, code signature, and executable version were checked. All 54 existing tests passed again.

The release workflow checks version agreement and the source tag before building. Local checks confirmed that `main` and the matching version tag pass; a wrong tag or another branch is rejected. YAML and shell syntax checks passed.

[GitHub Actions run 38310055240](https://github.com/heath0xFF/sidelit/actions/runs/38310055240) passed all tests, built both architectures, verified the installer, and published [v0.1.0](https://github.com/heath0xFF/sidelit/releases/tag/v0.1.0) from commit `4076230`. The published `Sidelit_0.1.0_universal.dmg` is 13,344,897 bytes (about 12.73 MiB).

The actual GitHub download was checked on this Mac: its SHA-256 matched `SHA256SUMS.txt`, its image checksum and code signature passed, and its mounted app contained both `x86_64` and `arm64`. The executable reported `Sidelit 0.1.0`; the bundle identifier and minimum OS were `app.sidelit.desktop` and `13.0`. The Applications shortcut was present. Signing metadata confirmed an ad-hoc signature with no Apple Team ID.

The first CI attempt stopped on an incorrect `lipo` command and published nothing. The check was corrected, then split into one check per architecture for compatibility across Xcode versions.

[Actions run 38323404615](https://github.com/heath0xFF/sidelit/actions/runs/38323404615) published [v0.1.1](https://github.com/heath0xFF/sidelit/releases/tag/v0.1.1) from `f5e4c61`. Its universal DMG is 16,450,180 bytes (about 15.69 MiB); its signed update archive is 16,726,607 bytes. All five assets were downloaded without GitHub authentication. Their checksums passed. The update archive's signature and signed version passed against the committed public key, and the generated manifest matched the downloaded one. The mounted DMG's signature, both architectures, version `0.1.1`, bundle identifier, minimum OS, and Applications shortcut passed again. The ordinary production build also passed without test features.

This does not verify a quarantined browser download or Gatekeeper approval. Releases are ad-hoc signed and not notarized. See [RELEASING.md](RELEASING.md).

## Leftovers (0.10.1)

Small fixes after design steps 17 to 22, looked at only in the headless Chromium harness (Stillwater Deep, 1180x790 and 720x480), not in the packaged app on a Mac.

- A failed or uncertain request shows one state line and one sentence of what to do; the system's text is under Details.
- Find and a walkthrough keep the current match or stop in view when the pane's height changes, if it was in view.
- Compare from the Changes bar moves focus to the comparison's first control. Refresh in a request moves focus to the session line or picker after its lookup.
- A clipped walkthrough note and a clipped session line open out on keyboard focus.
- The palette and Quick Open show one name; their lists are not tab stops, and Quick Open's list holds a whole number of rows.
- The status bar's path is not repeated in the request panel. The "Updated from disk" notice rides in the Changes bar's row.
- A Requests row's details do not repeat its text, and its buttons are plain.
- Find Next and Previous with fewer than two matches, a walkthrough's first Previous and last Next, and Switch Between Read and Source on a page the fidelity gate keeps in Source are unavailable with a reason. Undo and Redo are unchanged.
- Not yet seen on a Mac: any of the above, or focus behavior in WKWebView.

## Not yet verified

- Full native Open/New/Save As/Save Copy dialogs and restore permission dialogs. Desktop tests simulate new save selections and restore approval; they do not prove the native dialogs. Rust creation, authorization, and recovery primitives are tested. Follow the README manual checks.
- Native macOS key-equivalent routing, full clipboard formats, VoiceOver, or other screen readers.
- Linux packaging/runtime, other macOS versions, Intel Macs, Apple notarization, native update administrator approval, or Gatekeeper distribution behavior.
- Long-running stress, very large workspaces/files, network filesystems, power-loss recovery, extended file metadata preservation, and dependency advisories.

## Known risk

The hash check plus atomic replace protects against observed conflicts and partial saves, but is not an interprocess lock. A writer can race the final check. Recovery is on unless turned off, is not encrypted, and is not a backup. A crash can lose edits after the last successful checkpoint. Without recovery, unsaved drafts remain memory-only.

## Sidelit iOS · 2026-12-27

The host passed 120 unit and 78 integration tests, formatting and Clippy. A setup-message change also passed the focused tailnet tests and a static release build. Linux passed frontend type checks, 1,571 tests with five skipped, all 19 client tests, desktop formatting and locked check, and 417 desktop tests plus four manifest tests. Two desktop tests were ignored and four real Rex cases filtered out. The iOS web bundle passed continuous and section tests in both Linux Chromium and WebKit.

Slarti ran 11 XCTest cases including all four private workloads on a dedicated simulator. A subsequent native view test loads a generated report, navigates, rebuilds the protected library and returns to the saved position with no host. Its original standalone UIKit window lacked an active SwiftUI scene environment, so the app withheld the opened receipt. The test now passes the actual window activation state into its SwiftUI hierarchy. The generated suite passed 11 cases with the private workload skipped on that run. See the [evidence and release record](docs/ios-progress.md). The tester confirmed installation on an iPhone via TestFlight. The paired iPhone acknowledged offline storage of the largest real export. The delivery ID and revision matched the queued snapshot. This receipt confirms storage, independently of offline relaunch and reading-position tests.
