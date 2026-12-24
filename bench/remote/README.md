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

## Live Sidelit Host and Tern

On December 24, 2026, Arthur ran an isolated release host. The connected Tern browser on Zaphod rendered the same generated fixtures through its existing loopback forwarding. [Two paired rounds](tern.jsonl) reversed the order on the second pass. Each cell gives the time to page one in the two rounds.

| PDF | Whole response | 1 MiB ranges | Payload received by page one |
|---|---|---|---|
| 48 MiB scans | 4,677 / 3,619 ms | 1,652 / 1,043 ms | 48.01 → 13.01 MiB |
| 2.09 MiB atlas | 391 / 349 ms | 405 / 382 ms | 2.09 MiB in both modes |

The scan used 49 host calls to open whole. With ranges, opening and jumping to the last page together used 19 calls and 18.01 MiB. The first and last raster hashes matched within each comparison. The atlas needed all three host calls either way. These results favor testing ranges on large scans and retaining whole reads for small files. Two examples do not establish a size threshold.

[Four more paired rounds](prefetch.jsonl) tested fetching 8 MiB up front while retaining 1 MiB alignment for later requests. That reduced the scan's first-page browser requests from ten to eight but increased payload by 1 MiB. The 1 MiB start won all four pairs. First-page medians were 1,575 ms and 2,883 ms respectively. The 8 MiB results include a 10,290 ms outlier. Network conditions were uncontrolled.

### Reproduce

Run from the repository root with the same dependencies as the simulator. The first browser command uses local Chromium. The Tern commands need a connected pane and each opens one temporary browser block beside it. Run these commands sequentially as they rebuild the same benchmark site.

```sh
cargo build --manifest-path host/Cargo.toml --locked --release
node bench/remote/host.test.mjs
pnpm bench:remote:host
pnpm bench:remote:host --tern
PREFETCH=1 ROUNDS=4 pnpm bench:remote:host --tern
```

Each measurement starts a fresh host over private stdio with one generated file, its own runtime and state directories, and a single connection. A test adapter translates PDF.js ranges into aligned v1 pdfChunk calls. It checks the path, offset, size, opaque revision and every byte against the generated fixture before returning each response. The browser never chooses a filesystem path. A changed file or revoked test session ends the transfer. The tests include an identical-byte replacement, invalid alignment, a stale validator and cancellation before dispatch and in flight. CI runs these cases against the debug host.

`connectMs` covers process startup and hello separately. `firstMs` begins after the page bundle and host session are ready. `firstBytes` counts received PDF data, excluding HTTP overhead, host JSON and base64. `hostCalls` and `hostBytes` include the last-page jump. The whole response is buffered before forwarding. This experiment uses a test-only adapter, a warm browser page and the real host protocol. It does not measure the installed plugin's gzip snapshot delivery or test live desktop permission prompts. There is no range endpoint in the shipped reader.
