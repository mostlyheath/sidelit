# Where the physical Mac uses memory

These are background diagnostics from 22 December 2026 on the [physical M2 Pro](README.md#physical-mac-on-22-december-2026), 16 GiB, macOS 27.2.1, 1180 × 800 at scale 2. The public 2.75 MB Meridian report is the first and only document. No fixture text, local paths or process identifiers are recorded. The competitive benchmark is unchanged.

**The extra layout memory belongs to WebContent.** Preparing the entire document added 64 MiB at the last pre-search sample. The change we kept affects a separate cost in native session recovery. After 100 opens and closes, total footprint ten seconds after the last close fell from 370.5 to 271 MiB. Median checkpoint latency was 52–53 ms on both builds. Immediate native Find on the large report still took about 615 ms.

## Reproduce

Use the [packaged Mac procedure](README.md#packaged-mac-comparison) with two disposable desktop-test bundles. Build the control at `e84a0e6` and the intermediate streaming build at `e80e98b` or the final comparison build at `0bb4c40`. Use the latest [driver](mac-footprint.py) for both. Run serially on AC power with low power mode off. Each argument launches a fresh isolated app process. Keep the window in the background and port 4445 free.

```sh
# Layout experiments on the control only
SIDELIT_TEST_BINARY="$SIDELIT_BASE_BINARY" python3 bench/engines/mac-footprint.py
SIDELIT_TEST_BINARY="$SIDELIT_BASE_BINARY" python3 bench/engines/mac-footprint.py \
  read0 read100 read50 read75 read80 read85 read85 read80 read75 read50 read100 read0
SIDELIT_TEST_BINARY="$SIDELIT_BASE_BINARY" SCORRO_VISITS=3 python3 bench/engines/mac-footprint.py read80 read100
SIDELIT_TEST_BINARY="$SIDELIT_BASE_BINARY" SCORRO_VISITS=3 python3 bench/engines/mac-footprint.py quiet0 quiet80 quiet100
SIDELIT_TEST_BINARY="$SIDELIT_BASE_BINARY" python3 bench/engines/mac-footprint.py read_document open_document status_payload status_raw

# Save the outputs from each process. Reverse build order on repeat.
for app in "$SIDELIT_TEST_BINARY" "$SIDELIT_BASE_BINARY"; do
  SIDELIT_TEST_BINARY="$app" python3 bench/engines/mac-footprint.py save_session
  SIDELIT_TEST_BINARY="$app" SCORRO_VISITS=100 python3 bench/engines/mac-footprint.py churn0
done
pnpm bench:scorro:mac
python3 bench/engines/mac-footprint.py --summary test-results/scorro-mac/footprint-*.json
```

[Raw data](results/mac-footprint/) uses the same JSON fields with compact whitespace. Run the summary on those files on any platform. The control build ID ends in `5088`. Candidates were built from local patches on that revision, so the prefix in their IDs still says `e84a0e6`. The intermediate build ends in `6820` and matches `e80e98b`. The final one ends in `7577` and matches the application code at `0bb4c40`. Here bundle B was the control and A the candidate.

Each phase contains three sequential OS readings. Each row gives milliseconds since Home followed by physical footprint bytes for the app, WebContent, GPU and Networking, using [the same attribution](README.md#physical-footprint) as the earlier memory pass. Use the median of the three sums for total MiB and the median of a column for a process. Individual medians need not add up. Stage measurements miss short peaks. Footprint includes allocator and browser caches and cannot identify live objects.

## The cost of preparing native Find

After readiness the probe waits one second, samples, processes eight groups per frame, samples after a further 400 ms, then samples after three more seconds of reading. The [budget trial](results/mac-footprint/budgets.json) reserves at least 1.6 seconds from the start of preparation before that 400 ms pause for every budget, including zero. It reads the first child's bounding box in each selected group in document order with no CSS changes. The native clock starts after that last sample and includes the unmodified call, centering, two frames and exact visible result verification. It excludes all preparation. Values below are midpoints of two visits in opposite orders.

| Groups prepared | Preparation ms | Total before Find MiB | WebContent MiB | Find ms |
| --- | ---: | ---: | ---: | ---: |
| 0% | 17.5 | 285.9 | 190.4 | 605.5 |
| 50% | 549.5 | 323.4 | 230.1 | 350 |
| 75% | 816.5 | 342.2 | 248.4 | 216.5 |
| 80% | 883.5 | 334.2 | 243.7 | 187 |
| 85% | 933.5 | 338.1 | 246.9 | 167 |
| 100% | 1,101.5 | 350.2 | 254.9 | 84.5 |

Even zero waits one frame. The extra 64.3 MiB for full preparation tracks WebContent (+64.5 MiB). The app stayed at 65.9 MiB. The earlier roughly 80 MiB estimate sampled earlier in the session. Preparing 416 of 521 groups saved only 16 MiB total relative to full preparation, with variation in GPU and WebContent. The [repeat](results/mac-footprint/repeat.json) gave 186, 183 and 183 ms at 80%, compared with 84, 83 and 83 ms at 100%. This is settled search on one fixture. It gives no guarantee about immediate search or interruptions.

The [single-pass experiments](results/mac-footprint/phases.json) found similar costs for explicit visibility with containment (347 MiB), visibility alone (352 MiB) and geometry reads (351 MiB). Restoring the original CSS still used 351 MiB and Find rose to 548 ms. In [three visits without searching](results/mac-footprint/quiet.json), ten seconds after the final close total footprint was 307, 304 and 302 MiB at 0%, 80% and 100%. The premium was clear while reading. There was no similar premium in those three final snapshots. None of these layout policies ships.

## A separate cost in recovery

In a [short switching run](results/mac-footprint/churn.json), the app process alone reached 187 MiB with no Find or preparation. The 80% arm took longer per open, so it cannot control for timing. To isolate the cause, open the same granted report once and make 40 calls in batches of four with no UI changes. [Reading or opening](results/mac-footprint/ipc.json) ended at 67.5 and 65.3 MiB. Sending a session containing both the clean draft and disk text to a read-only [status call](results/mac-footprint/status.json) ended at 167.5 MiB as JSON and 65.3 MiB as bytes. This command ignores its arguments. Real checkpoints also validate, probe the previous record, encode, sync and replace it.

| Experiment | App after 40 saves, MiB | Build suffix |
| --- | ---: | --- |
| [Control](results/mac-footprint/session.json) | 371.5 | 5088 |
| [Stream output only](results/mac-footprint/stream.json) | 295.3 | 6273 |
| [Also decode only the version from a full input buffer](results/mac-footprint/header.json) | 277.5 | 6464 |
| [Stream both directions](results/mac-footprint/reader.json) | 165.2 | 6559 |
| [Streaming version with compatibility fallback on the same file](results/mac-footprint/final.json) | 164.2 | 6820 |

Transport alone was misleading. A rejected prototype sent the same JSON encoded as UTF-8 bytes to a typed Rust decoder. With the original storage path it ended at [374.6 versus 370.3 MiB](results/mac-footprint/bytes.json) for bytes versus JSON. With streaming it ended at [163.4 versus 164.1 MiB](results/mac-footprint/reader-bytes.json). The prototype and its `save_bytes` command are absent from the final build. The normal JSON command and on-disk format stay unchanged.

The intermediate build checks the previous version with a 64 KiB buffered reader and skips draft values. Unusual records such as duplicate version fields fall back to the existing bounded JSON value check. Writes go through a 64 KiB buffer into the private temporary file with the encoded size cap enforced before replacement. Recovery still keeps the current session, including the draft and disk baseline. Native footprint still grew over the 40 calls.

## Repeated opens and closes

`churn0` opens the fixture through the CLI, verifies the first paragraph and ready reader, waits one frame plus 100 ms, samples while open, closes from the toolbar, and samples 200 ms after Home. The last check runs about ten seconds after the final close. Recovery is on. There is no Find or speculative layout. The first pair ran [control](results/mac-footprint/long.json) then [streaming prototype](results/mac-footprint/reader-long.json) with `SCORRO_VISITS=36`. The second ran the [streaming build](results/mac-footprint/candidate100.json) then [control](results/mac-footprint/control100.json). A later [100 visits with direct comparison](results/mac-footprint/compare100.json) used the same control for reference. Each row describes one process.

| Visits | Build | Max while reading MiB | Max after close MiB | Max app after close MiB | Total after 10 s MiB | App after 10 s MiB | Median reopen prose / ready ms | Worst opening gap ms |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 36 | Control | 560.4 | 567.2 | 239.8 | 405.9 | 209.9 | 95 / 329 | 70 |
| 36 | Prototype | 494.2 | 463.0 | 97.8 | 289.0 | 90.5 | 97 / 330 | 71 |
| 100 | Control | 568.2 | 567.1 | 239.3 | 370.5 | 169.4 | 96 / 329 | 83 |
| 100 | Streaming | 491.1 | 432.0 | 94.2 | 280.1 | 80.1 | 97 / 328 | 74 |
| 100 | Direct comparison | 500.0 | 437.0 | 96.6 | 271.0 | 69.5 | 97 / 328 | 90 |

After 100 visits the final build used 99.5 MiB less than the control at the late check. The native app used 99.9 MiB less and WebContent was 176.0 / 176.4 MiB. The maximum opening gap was 7 ms longer on the final build. No page wrapper or last group remained reachable through the 100 pairs of weak references at that point in any of the three runs. Each entry in `reachableLate` gives the wrapper's child count or null, then whether its last group was still reachable. An earlier three-visit quiet trial recorded wrapper reachability only. The 36-visit prototype still had one empty wrapper and its tracked group at the late check. No collection was forced. These checks cannot diagnose a leak or prove a bound for other workloads, especially many simultaneously open dirty drafts.

## Checkpoint latency

A second pass timed each `save_session` invocation through its reply inside WKWebView. It excludes WebDriver polling, the initial read and memory sampling. The initial [control](results/mac-footprint/time1.json) and [repeat](results/mac-footprint/time4.json) had median calls of 53 and 52 ms. The two streaming sessions ([first](results/mac-footprint/time2.json), [second](results/mac-footprint/time3.json)) both took 76 ms. Each used 40 sequential calls with fresh app processes in control, candidate, candidate, control order. The [control repeat without timing](results/mac-footprint/control.json) also ended at 371.3 MiB. These are full recovery writes including IPC and sync, separate from saving the document itself.

A [digest experiment](results/mac-footprint/digest.json) compared the SHA-256 of the previous successful write with the bytes on disk before falling back to the normal version check. Two sessions took 80 and 81 ms per call at the median. It was discarded.

The [final direct comparison](results/mac-footprint/compare.json) serializes the previous in-memory record into a 64 KiB buffer and compares each chunk with a bounded read of the existing file. Only a complete match through EOF skips parsing. On any difference it rewinds the same file and runs the full version probe. It stores no new copy of the session and never trusts just a timestamp, path or length. Editing the last field, even after many matching chunks, still protects a newer version. External changes and the first write without a prior in-memory record can still require a full read.

This brought the median checkpoint call to 52 and 53 ms, with maxima of 57 and 56 ms. The app ended at 168.2 and 164.7 MiB after 40 saves. Those two runs came after the other trials, in fresh processes on the same machine. Earlier samples without `invokeMs` include WebDriver polling and OS sampling in their elapsed time. Use only the instrumented calls to compare latency.

## Paired reader check for streaming

The [48 visits](results/mac-e80e98b.json) use the production Mac timing driver. Each cell shows control / streaming (`e80e98b`) in milliseconds. Prose and readiness are medians of four visits, indexed toolbar through result and native Find of two each. Gaps are maxima across the four visits. All visits used deferred layout.

| Report | Visit | First prose | Ready | Indexed total | Native | Opening gap | Scroll gap |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 172 KB | First | 362 / 358.5 | 415.5 / 409.5 | 47.5 / 46.5 | 56 / 51.5 | 42 / 50 | 19 / 20 |
| 172 KB | Reopen | 95 / 108 | 124.5 / 119 | 51 / 50 | 50 / 49.5 | 23 / 28 | 19 / 19 |
| 901 KB | First | 102 / 106.5 | 177.5 / 181 | 24.5 / 31 | 203 / 202.5 | 41 / 40 | 25 / 24 |
| 901 KB | Reopen | 97.5 / 112 | 176.5 / 179 | 14 / 33.5 | 203.5 / 198.5 | 44 / 35 | 28 / 20 |
| 2.75 MB | First | 114.5 / 125 | 336 / 342.5 | 19 / 28 | 620 / 616 | 64 / 66 | 49 / 40 |
| 2.75 MB | Reopen | 124 / 111 | 336 / 331 | 28.5 / 36.5 | 606.5 / 607.5 | 66 / 65 | 36 / 43 |

Several indexed totals rose, especially medium reopens. On large first visits toolbar and synchronous input dispatch medians stayed at 5 and 5.5 ms in both builds. The difference appeared in waiting for frames. These sample sizes cannot distinguish scheduling noise from a regression. Native Find remains well above 200 ms on large documents.

Run `python3 bench/engines/mac-trial.py memory` separately. The [sampled peaks](results/mac-e80e98b-memory.json) over one six-visit session per workload per build were 579.5 / 559.9 MiB indexed and 616.3 / 626.1 MiB native. Longest sampling gap was 275 ms. There was no consistent short-session peak reduction.

## Final paired reader check

The [second 48-visit check](results/mac-0bb4c40.json) compares the same control with `0bb4c40` under the same protocol. Both comparisons passed unchanged fixture bytes, exact visible results, dismissal, return and focus checks. All visits used deferred layout.

| Report | Visit | First prose | Ready | Indexed total | Native | Opening gap | Scroll gap |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 172 KB | First | 359 / 361 | 417.5 / 417 | 36.5 / 42 | 52 / 56.5 | 52 / 47 | 19 / 19 |
| 172 KB | Reopen | 96.5 / 97.5 | 116.5 / 126 | 49.5 / 49.5 | 50 / 48 | 28 / 26 | 21 / 21 |
| 901 KB | First | 101.5 / 111 | 178.5 / 183 | 25.5 / 33 | 200.5 / 204 | 42 / 38 | 29 / 28 |
| 901 KB | Reopen | 96 / 109.5 | 179 / 181.5 | 24.5 / 31.5 | 199.5 / 202.5 | 42 / 38 | 31 / 28 |
| 2.75 MB | First | 119.5 / 112 | 337 / 340 | 34.5 / 39.5 | 615 / 618 | 66 / 65 | 40 / 47 |
| 2.75 MB | Reopen | 124 / 121.5 | 339.5 / 337 | 36 / 37.5 | 613 / 607 | 66 / 66 | 41 / 42 |

Large first-open toolbar and synchronous indexed dispatch medians were 5.5 ms each on both builds. Indexed totals on the two larger reports were again higher on the candidate. Medium first prose and large scroll gaps also warrant a longer repeat. This test cannot establish parity or tail latency. The visible result checks are inside WKWebView and exclude foreground presentation, real keyboard input and assistive technology.

The [final peak sample](results/mac-0bb4c40-memory.json) was 608.9 / 541.9 MiB indexed and 648.0 / 621.9 MiB native. WebContent accounted for most of each difference. The longest sampling interval was 282 ms. These one-session figures moved between runs even on the same control. The stronger evidence is for lower native app footprint across repeated checkpoints and closes. The WebContent cost of preparing layout remains.

## Recovery verification

The unchanged `scripts/desktop-smoke.py` passed on the final isolated build in the background. The first attempt stopped at its editor welcome icon check because the benchmark profile started in Reading View. For the rerun, turn off **Open Markdown in Reading View** in the disposable profile before starting the editor suite. Restore its default before timing the reader again. The suite verified a dirty checkpoint, process crash, restart, conflict-safe restore with simulated native approval, and deletion after opting out. The focus guard recorded 788 checks, zero focus steals and no visible test windows.
