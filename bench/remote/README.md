# Remote reading experiments

These Linux Chromium benchmarks use generated inputs only. No installed host or credentials are involved. Install the project's pnpm dependencies and Playwright Chromium, then run from the repository root.

```sh
pnpm bench:remote
RTT_MS=100 MIB_S=100 pnpm bench:remote
SWITCH_ONLY=1 pnpm bench:remote
```

## Transfer and fidelity

[Measurements](transfer.jsonl) from December 24, 2026 on Arthur. Round −1 warms each fixture in snapshot-first order. The table gives the median of the following three rounds, rotating order. Times begin at the first request with the reader bundle loaded. First visible content is approximated by two animation frames after a paragraph is mounted or a PDF raster with verified selectable text is attached. Each PDF open starts its own parser worker. Round −1 includes the first worker startup but does not measure a cold application launch.

| Generated fixture | Strategy | First content at 25 ms RTT, 10 MiB/s | First content at 100 ms RTT, 100 MiB/s |
|---|---|---:|---:|
| 48 MiB scans | Whole | 5,337 ms | 1,220 ms |
| | 1 MiB ranges | 1,753 ms | 950 ms |
| | 64 KiB ranges | 1,252 ms | 979 ms |
| 2.09 MiB atlas | Whole | 426 ms | 314 ms |
| | 1 MiB ranges | 494 ms | 594 ms |
| | 64 KiB ranges | 585 ms | 1,075 ms |
| 880 KiB report, plain opening | Whole | 162 ms | 188 ms |
| | Independent 16 KiB parse | 233 ms | 326 ms |
| | Restricted 4 KiB preview | 53 ms | 119 ms |
| 880 KiB report, late footnote | Whole | 161 ms | 173 ms |
| | Independent 16 KiB parse, incorrect first paragraph | 138 ms | 219 ms |
| | Restricted preview withheld | 199 ms | 298 ms |

The server applies a fixed delay per request and shares a single bandwidth budget across concurrent requests. It holds each response until its simulated transfer completes. The browser checks byte intervals, lengths and a pinned ETag. Inputs are immutable in memory. The simulator excludes connection setup, packet loss, compression, host file checks, base64, Tern and bb. PDF.js may merge multiple adjacent chunks into one request. V1 Sidelit Host serves individual aligned 1 MiB chunks. HTTP request counts here cannot predict the exact number of host messages.

- **PDF** — First and last page raster digests matched the full transfer across both profiles. The scan needed 6.44 MiB for the first page with 64 KiB ranges and 13.01 MiB with 1 MiB ranges. Jumping to the last page brought those totals to 12.38 and 18.01 MiB. The atlas needed every byte before page one. Prioritize an opt-in test with a real pinned host connection for large scans. Keep whole reads for small documents. The 29 ms difference between range sizes on the faster profile is too small to select a universal size from three runs.
- **Markdown** — The independent parse changed the first paragraph when the footnote definition arrived. Reject it. The restricted experiment accepts only a narrowly matched title and plain paragraph. It withheld the ambiguous opening and matched the final paragraph on the plain fixture. It also increased median time to complete the plain report from 687 to 797 ms on the first profile. Two fixtures cannot establish general safety. Keep this preview out of production.
- **Instrumentation** — `chunk` is zero for whole reads. Bytes count completed payloads, requests count starts. `lastMs` includes first-page verification and the jump. `findMs` times a Scorro engine query for a unique end marker after full Markdown rendering. It excludes native UI and network time. Memory is renderer RSS and lifetime high-water mark in KiB, shared across modes within each fixture.

## Rapid switching

[Switch measurements](switch.jsonl) cover five batches of 100 Markdown opens spaced by 20 ms timers. Each batch reuses a reader and alternates generated reports truncated at a complete paragraph near 256 KiB. The test checks the winning revision, first paragraph and Find result. All five winners were correct and 495 superseded opens canceled. One Chromium renderer peaked at 250.6 MiB and retained 194.2 MiB after two seconds idle, up from 107.5 MiB at startup. This is a cancellation stress test. It excludes the host, GPU, other browser processes and native desktop app. Longer runs and whole-process measurements are needed to establish a memory plateau.
