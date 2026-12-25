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
cargo build --manifest-path host/Cargo.toml --locked --release --bin sidelit-host --example bench_ranges
node bench/remote/host.test.mjs
pnpm bench:remote:host
pnpm bench:remote:host --tern
PREFETCH=1 ROUNDS=4 pnpm bench:remote:host --tern
TAIL=1 ROUNDS=4 pnpm bench:remote:host --tern
SLICES=1 ROUNDS=4 pnpm bench:remote:host --tern
```

Each measurement starts a fresh host over private stdio with one generated file, its own runtime and state directories, and a single connection. The [Rust benchmark driver](../../host/examples/bench_ranges.rs) uses the [SDK range reader](../../client/src/pdf.rs) to validate the path, offset, size, opaque revision and encoded payload of each aligned v1 pdfChunk. The browser adapter independently checks every byte against the generated fixture before returning each response. The first two studies above used the earlier JavaScript validator. Compare variants within the same study because the live network and test adapter changed between studies. The browser never chooses a filesystem path. A changed file or revoked test session ends the transfer. The tests include an identical-byte replacement, invalid alignment, a stale validator and cancellation before dispatch and in flight. CI runs these cases against the debug host.

`connectMs` covers process startup and hello separately. `firstMs` begins after the page bundle and host session are ready. `firstBytes` counts received PDF data, excluding HTTP overhead, host JSON and base64. `hostCalls` and `hostBytes` include the last-page jump. The whole response is buffered before forwarding. This experiment uses a test-only adapter, a warm browser page and the real host protocol. It does not measure the installed plugin's gzip snapshot delivery or test live desktop permission prompts. This simulator is independent of the Tern launcher’s private range endpoint.

## Rust SDK and browser scheduling

The [index experiment](tail.jsonl) compared waiting for PDF.js to request the last chunk with starting that read as soon as the first chunk established the revision. Both strategies transferred the same bytes and issued ten browser requests before page one. Starting the index early lost all four paired Tern comparisons on this scan. Median first-page time rose from 6,772 to 9,879 ms. Keep index fetching on demand. The network was variable, with on-demand runs spanning 2,132 to 8,591 ms. These observations do not isolate a change in SDK performance.

The [slice experiment](slices.jsonl) decouples PDF.js request granularity from the host protocol. A 64 KiB browser request expands to the covering 1 MiB host interval. The adapter returns only the requested subarray after the SDK validates every covering chunk. Adjacent requests can fetch the same host block again. No cached bytes bypass revision checks. The scheduler is confined to this benchmark. These measurements predate adaptive Tern delivery.

On the generated 48 MiB scan, the narrower slices won all four live Tern pairs in alternating order. First and last page pixel digests matched. Browser payload excludes protocol overhead. The last two rows include the jump to the last page.

| Median across four opens per mode | 1 MiB browser ranges | 64 KiB browser ranges |
|---|---:|---:|
| Time to page one | 9,428 ms | 3,860 ms |
| Browser requests through page one | 10 | 10 |
| Browser payload through page one | 13.01 MiB | 6.44 MiB |
| Browser payload through last page | 18.01 MiB | 12.38 MiB |
| Host reads and decoded bytes on Arthur | 19 / 18.01 MiB | 21 / 20.01 MiB |

The smaller slices shift work to Arthur while reducing traffic over the Tern connection. The advantage depends on where the adapter runs. If a client connects directly to a distant host, the extra 1 MiB reads may travel over the network too. Keep the choice in the adapter and measure additional layouts before enabling it for user documents. The 1 MiB baseline varied between 5,091 and 12,757 ms during this study. Compare the paired modes here, independently of earlier runs on faster connections.

### Tern launcher comparison

On December 24, 2026, two paired runs opened the same generated PDF in connected Tern browser blocks using an isolated Sidelit Host and `--via sidelit`. The fixture used `paper(12, randomBytes(9 * 1048576))` from [pdf-fixture.ts](../../browser/pdf-fixture.ts). The unreferenced random stream favors early display and tests the handoff independently of decoding large page images. These timings include acquisition, packaging, forwarding and browser startup.

| Order | Delivery | First canvas observed (ms) | Launcher returned (ms) |
| --- | --- | ---: | ---: |
| 1 | auto (ranges) | 1697 | 3432 |
| 2 | snapshot | 2907 | 2995 |
| 3 | snapshot | 4157 | 4235 |
| 4 | auto (ranges) | 1502 | 5935 |

Start the clock immediately before calling the launcher's `show`. Record the first poll that observes Reading or Ready and then the time of return after block release. Polling intervals and the connection affect both measurements. After every return, Next reached page 2 and Find located Observation 7 on page 7. Both ranged runs showed the first page earlier and finished later. These four observations do not establish a crossover size for ordinary reports.

### Bundling page dictionaries

PDF.js checks the last page when opening a document. With a flat page tree, it can read a separate dictionary for each page. The [plates fixture](../pdf/fixtures.mjs) places 12 selectable headings and 12 distinct, compressed grayscale images in a 12,234,407-byte PDF. Every image is referenced. The Tern launcher can include likely dictionary blocks in the opening page, up to 16 additional 64 KiB blocks. Detection is optional. Compressed dictionaries may be invisible to the scan, and an incidental marker may move an unrelated block earlier.

Run from a connected Tern pane with a debug host and matching generated assets. The [driver](launcher.py) starts an isolated host, opens only generated reports, closes its own blocks and prints aggregate timings. Set ROUNDS from 1 to 6 to change the number of pairs.

```sh
cargo build --manifest-path host/Cargo.toml --locked
pnpm scorro:plugins
pnpm exec python3 -I bench/remote/launcher.py
```

On December 24, 2026, three pairs used the same timing boundaries as the launcher comparison above. Both modes used ranges and transferred the full PDF. Only the placement of likely dictionary blocks varied. Bundling reduced range requests per open from 24 to 12. The opening page is separate.

| First mode | Ordinary first (ms) | Bundled first (ms) | Ordinary return (ms) | Bundled return (ms) |
|---|---:|---:|---:|---:|
| Bundled | 3048 | 2860 | 10893 | 7116 |
| Ordinary | 2490 | 2147 | 4285 | 3083 |
| Bundled | 2483 | 1844 | 4247 | 2760 |

The median first observation improved from 2,490 to 2,147 ms. Timings varied with the connection. After each launch the reader turned to page 2 and found Station log 7 on page 7. An additional driver check measured 2,770 and 2,189 ms respectively. The [browser suite](../../extensions/scorro/verify.mjs) compares pages 1 and 7 pixel for pixel with whole delivery in each engine. These measurements cover one layout and do not establish a benefit on all PDFs.

### Page jumps during background delivery

The [embedded browser suite](../../extensions/scorro/verify.mjs) holds responses covering offsets 3,500,000 and 4,500,000 of the plates PDF. Once a response is waiting, the test jumps to page 7 and back to page 1, checking selectable text before releasing the gate. It then verifies all bytes arrived once, the 12-request budget, offline navigation and pixel equality with whole delivery.

On December 24, 2026, the eager completion path in 07c6aa9 passed when holding only page 4. Holding both regions left Chromium displaying “Loading page 7…” until the gate opened. Incremental PDF.js loading let page 7 overtake the blocked transfer. A live Tern check also found the page 7 heading while page 4 was held, then turned to page 8 and found page 7 after launcher exit. The experiment tests independence from unrelated reads. It does not set an upper bound on page-turn latency.

## Packaged Mac PDF handoffs

The manual **Benchmarks** workflow with only `mac_pdf` selected compares the requested branch with `ecbba39`, the last whole-file desktop build. This option fixes the baseline and takes precedence over the Markdown switches. Both builds run on one Apple Silicon runner. No SSH, installed client, saved host or personal document is involved.

```mermaid
sequenceDiagram
    participant D as Benchmark driver
    participant H as Disposable Sidelit Host
    participant A as Packaged desktop adapter
    participant W as WKWebView
    D->>H: Hand off a generated file via the host CLI
    H->>A: Request open on the authenticated loopback connection
    A->>W: Queue the granted PDF
    W->>A: Activate the tab
    loop Requested chunks
        A->>H: Read an aligned offset
        H-->>A: Return a versioned chunk
        A->>A: Record timestamp, offset and total size
        A-->>W: Deliver verified range or completed snapshot
    end
    W->>W: Check heading, wait two frames and sample the chart
    W->>A: Close immediately and cancel pending work
    D->>A: Collect numeric observations after Home
```

[Preparation](mac_prepare.py) instruments both disposable checkouts identically. The [test adapter](mac_fixture.rs) replaces connection discovery with a single private loopback endpoint. The real host CLI, handoff, Rust grants, SDK, binary IPC, PDF.js workers and viewer run normally. The driver uses a fresh host runtime for each session and verifies the generated files after every session. The application source tree and production builds contain no benchmark commands.

[The driver](mac_pdf.py) runs baseline, candidate, candidate, baseline with 20 alternating opens per session. The second pair reverses the fixture order. Count the first visit separately as a cold reader in an already running app with an established connection. Each build starts once with the 48 MiB scan and once with the 2.09 MiB atlas. The workflow logs warm medians and uploads `remote-pdf.json` in the `scorro-mac` artifact after all four sessions succeed.

- `firstPageMs` starts immediately before spawning the host CLI. [The probe](mac_page.js) checks page one's selectable heading and canvas and waits two animation frames. It verifies chart color before accepting the timestamp. This approximates a readable page in the background test window.
- `firstReplyMs`, `bytesAtPage` and `bytesAtClose` use the desktop link's reply timestamps and the length of each distinct aligned chunk. These count PDF payload, excluding Base64 overhead and replies discarded by cancellation. Close counts through the return to Home. Both clocks use the same machine's wall time in milliseconds.
- `peakMiB` sums physical footprint for the app and attributed WebContent, GPU and Networking processes at each sample before taking the peak. Sampling targets 10 ms and includes three seconds after the last close. The driver rejects changes in process ownership and gaps over 250 ms. The host and test driver are outside this total. At Home, the sampler waits up to two seconds for the required processes. If a role remains absent or has the wrong owner, the run records the missing role and keeps the page results. The comparison omits the peak for any build missing either session.

Loopback isolates desktop overhead. Results exclude connection setup, forwarding, bandwidth limits and network delay. Keep these measurements separate from the Linux simulator and from laptop observations.

### First packaged comparison

The [Apple Silicon run](https://github.com/mostlyheath/sidelit/actions/runs/51697717512) compared `ecbba39` and `04d727a` across [80 generated PDF opens](mac-51697717512.json). Each cell below shows whole-file delivery followed by progressive delivery. Cold has one observation per build and fixture. Each warm median covers 19 visits.

| Fixture | Cold first page (ms) | Warm first page (ms) | Warm payload at first page (MiB) |
| --- | ---: | ---: | ---: |
| Scan | 1,113 → 955 | 543 → 352 | 48.01 → 17.01 |
| Atlas | 515 → 490 | 290 → 244 | 2.09 → 2.09 |

The scan opened 191 ms sooner at the warm median and received 31 MiB less payload by that point. All progressive warm scan opens (317–440 ms) finished first-page verification sooner than the fastest whole-file warm scan open (446 ms). The atlas received every byte before display in both builds. Its latency ranges overlapped. These measurements cover an immediate close on loopback. Leaving the tab open still fetches the remaining bytes.

All four sessions lacked an observed WebKit GPU process at Home. The sampler withheld all four peaks. This run supports a latency improvement on the generated scans and leaves the 500 MiB memory target untested.

### Physical Mac comparison

The [physical Mac results](mac-m2-pro-pdf.json) cover the same four sessions on a 12-core M2 Pro with 16 GiB RAM, macOS 27.2.1, on AC power. Both bundles used the same release-mode desktop test configuration and fixture instrumentation as the hosted comparison. Each visit closed immediately after first-page verification. All four sessions reported a complete process family and no focus changes.

| Metric | Whole file, ecbba39 | Progressive, 04d727a |
| --- | ---: | ---: |
| Scan cold / warm median (ms) | 263 / 235 | 192 / 183 |
| Scan warm median payload at page (MiB) | 48.01 | 26.01 |
| Atlas cold / warm median (ms) | 144 / 127 | 145 / 134 |
| Atlas warm median payload at page (MiB) | 2.08 | 2.08 |
| Observed session peaks (MiB) | 854.52, 876.52 | 666.21, 763.71 |

The larger observed peak fell by 112.81 MiB. Both progressive sessions exceeded the 500 MiB goal. The longest sampling gap was 94 ms, so short peaks may be missed. The atlas showed a 7 ms warm regression on this machine. The generators produced slightly different fixture bytes between systems. Compare builds within the same run.

### Desktop scheduling trials on the same Mac

[Four paired trials](mac-m2-pro-trials.json) used the same fixture hashes and the B test bundle built from separate worktrees at 04d727a. The tree name distinguishes the experimental source edits. Each pair ran A/B/B/A with 20 alternating opens per session, scans first for the first two sessions and atlas first for the last two. Each array starts with the cold open. Peak components are simultaneous samples. As above, the host runs on loopback and the driver closes at the first verified page. These trials measure rapid switching, not peak memory after reading an entire document.

| Pair | Tree and change | Scan warm payload medians by session (MiB) | Session peaks (MiB) |
| --- | --- | ---: | ---: |
| 1 | candidate, progressive baseline | 24.01, 25.51 | 669, 696 |
| 1 | demand, turn off automatic fetch above 8 MiB | 23.01, 22.51 | 698, 704 |
| 2 | defer, wait 120 ms to mount neighbors after paint | 30.01, 31.01 | 615, 648 |
| 2 | both, defer plus demand | 13.01, 13.01 | 601, 614 |
| 3 | pace, defer plus 32 ms waits for single blocks for 120 ms after the first multi-block read | 16.01, 16.01 | 597, 543 |
| 3 | lean, pace plus skipping speculative renderer startup for host files | 16.01, 16.01 | 589, 627 |
| 4 | candidate, progressive baseline | 24.01, 25.51 | 702, 759 |
| 4 | final, [bounded desktop scheduling](../../docs/document-clients.md#pdf-range-ownership) | 16.01, 16.01 | 651, 630 |

Disabling automatic fetch alone left substantial work from adjacent pages. Combining the two restrictions saved the most bytes but dropped automatic completion. Skipping worker startup gave mixed results. The retained version preserves completion and limits the pause to likely background reads and offscreen neighbors on large host files.

Across 19 warm visits per fixture per build in pair 4, median scan payload fell from 25.01 to 16.01 MiB. Median first-page times were effectively unchanged at 179 to 180 ms for scans and 132 to 131 ms for atlas. The higher observed peak fell from 759.41 to 650.96 MiB. WebContent alone accounted for 549.4 MiB at that latter peak. Both sessions still exceeded the 500 MiB target. Sampling gaps reached 93 ms in this pair. Compare within pairs given run-to-run variation.
