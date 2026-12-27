# Scorro engineering progress

## Production baseline

The starting point on 27 December 2026 was `ad7c76c` on GitHub main. The running bb plugin reported 0.1.0 from the local extension path. That identifier alone cannot establish the loaded script revision. The saved control bundle and the initial checkout build differed only in the three experimental CSS changes. Benchmark builds here do not install the plugin, update the hosted downloads or release Sidelit.

[The engine](../packages/engine/README.md) owns immutable revisions, UTF-16 coordinates, search, anchors and the browser surface. [The adapters](architecture.md#resuming-in-scorro) own file access and user actions. bb and Tern can parse independent regions in Rust/Wasm inside the offline worker. JavaScript verifies boundaries and handles rejected syntax. The other readers can use the JavaScript worker. Keep previews provisional, ranges tied to the correct revision, HTML inert, and navigation and refresh under host control. See [safety rules](safety-invariants.md#scorro-reader).

## Opening and rendering

The [bb measurements](../bench/wasm-parser/README.md#isolating-the-three-css-changes) use the real built opener with an in-memory file host on shared Linux. The historical 12-pair control had median ready times of 606 ms fresh and 521 ms repeat on the 600-section manual. Load varies enough that every candidate needs a new paired control. The [competitive benchmark](../bench/competitive/README.md) instead measures preloaded renderers including markdown-it.

- Kept separate selectors for marked blocks and descendants. Across two sets of 30 pairs they reduced median style time for the complete manual by 16% and 21%. Page height, column width and exact native targets matched. Full-open results were mixed. Keep tracking first-frame native Find independently of indexed Find.
- Rejected the small-table border change and scrollbar inheritance. Neither gave a reliable full-reader benefit. Saved all three patches alongside the measurements.
- Earlier font and progress experiments shifted work between frames. Some reduced time inside callbacks but increased time to the exact match. See [rejected scheduling experiments](../bench/wasm-parser/README.md#browser-find-and-animation-frames-in-bb).

## Priorities

1. Reduce the time spent loading the reader and waiting for its worker. Measure asset bytes, first paragraph, model completion, complete DOM, exact native match and indexed query separately. Check ordinary prose as a control. Monitor long tasks and retained memory through repeated switches.
2. Reuse search work while typing and editing. Exercise backspacing, overlapping matches, Unicode, truncation and revision boundaries against fresh scans.
3. Keep streaming code updates local when grammar permits. Compare tree, search ranges, selection, highlighting and unchanged DOM against a full parse. Check the end of a shifted document.
4. Reassess the cost of constructing, packing and decoding rich trees. Compare the current Wasm worker with the JavaScript fallback and markdown-it on mixed manuals and repository guides. Recheck CommonMark, GFM, invalid inputs and exact source ranges before extending native coverage.
5. Confirm on WebKit, the packaged embed, Sidelit and bb/Tern. Linux browser tests cannot establish behavior on a physical Mac. Keep the public API and examples aligned with shipped behavior.

No product decision is pending. Stable release, publishing and infrastructure changes remain separate decisions.
