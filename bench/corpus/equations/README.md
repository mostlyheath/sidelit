# Dense equations in the embedded reader

Run these from the checkout root with Playwright browsers installed. The measurements here used a shared Linux host pinned to CPUs 6 and 7.

```sh
taskset -c 6,7 pnpm exec node bench/corpus/equations/run.mjs 8 dc6b3da chromium > /tmp/eq-chromium.jsonl
taskset -c 6,7 pnpm exec node bench/corpus/equations/run.mjs 4 dc6b3da webkit > /tmp/eq-webkit.jsonl
taskset -c 6,7 pnpm exec node bench/corpus/equations/run.mjs 8 dc6b3da chromium channels > /tmp/eq-check.jsonl
taskset -c 6,7 pnpm exec node bench/corpus/equations/run.mjs 6 dc6b3da webkit channels > /tmp/eq-webkit-check.jsonl
pnpm exec node bench/corpus/equations/summary.mjs /tmp/eq-*.jsonl
```

[The runner](run.mjs) builds two production pages. Only `packages/engine/src/render-graphics.ts` comes from the older revision in the control. The two builds share the other reader code. Each opens each case once to warm up. Measured rounds then alternate build order in fresh 1280 × 860 browser contexts. For a local Playwright WebKit installation, `WEBKIT_BINARY` can point to its launcher.

- **equations** uses the [existing 240-expression corpus](../fixtures.ts). Its station numbers already benefit from numeric template reuse.
- **channels** uses 105 pairs drawn from 15 channels, with 315 inline expressions and 105 display equations. Subscripts, sample sizes and variables change. KaTeX often assigns different metrics to different letters, so even similar expressions can miss the cache.
- **labels** adds a run label with a space and a number to each expression. This exercises layouts that cannot share whole alphanumeric text nodes.

[The page](index.html) times the first animation frame containing math and the completion of `reader.open`. It tracks the longest frame gap through font readiness. After that it hashes the serialized equation DOM, verifies source labels and a selection inside the penultimate formula, then times native Find to the final sentence. Both native and Scorro Find must reach the target. Finally it measures a separate synchronous parse and a full detached render without layout or the reader's per-frame limits. These last two timings are independent of opening time. Every measured formula digest matched the control for its input.

## December 27, 2026

Medians in milliseconds, before → current. The rendering change still runs KaTeX for each new expression. It can clone a private sanitized layout only if all generated markup outside complete ASCII alphanumeric span text nodes matches. Colors, styles, geometry, tags and other text remain part of the key. The shared per-renderer cache budget stays at 262,144 UTF-16 units.

| Browser and case | First math | Ready | Longest gap | Native Find | Parse | Detached render |
|---|---:|---:|---:|---:|---:|---:|
| [Chromium 159](chromium.jsonl), equations | 103 → 113 | 482 → 501 | 39 → 42 | 20 → 20 | 47 → 51 | 60 → 57 |
| Chromium, channels | 115 → 114 | 2084 → 1628 | 56 → 49 | 33 → 46 | 40 → 43 | 492 → 446 |
| Chromium, labels | 112 → 98 | 2242 → 2234 | 59 → 51 | 40 → 44 | 37 → 42 | 633 → 642 |
| [WebKit 27.2](webkit.jsonl), equations | 170 → 129 | 658 → 530 | 56 → 62 | 14 → 12 | 71 → 57 | 59 → 67 |
| WebKit, channels | 166 → 198 | 1413 → 1638 | 65 → 73 | 20 → 31 | 50 → 73 | 371 → 355 |
| WebKit, labels | 185 → 194 | 2051 → 2005 | 64 → 76 | 26 → 29 | 62 → 66 | 508 → 470 |
| [Chromium, channels repeat](chromium-check.jsonl) | 96 → 95 | 1643 → 1450 | 49 → 44 | 32 → 40 | 34 → 36 | 467 → 353 |
| [WebKit, channels repeat](webkit-check.jsonl) | 175 → 154 | 1462 → 1266 | 64 → 58 | 25 → 27 | 53 → 43 | 381 → 305 |

Chromium reached ready sooner for the channel pairs in eight of eight rounds and seven of eight fresh repeats. Native Find took 8–12 ms longer at the median, with seven slower searches out of eight in each run. The other workloads showed little consistent benefit. WebKit results varied. The first four channel pairs favored the control for ready in three rounds. Five of six repeats favored the change, and detached rendering improved on all six repeats. Even the unchanged parse step moved substantially on this shared host. These are synthetic documents in headless Linux browsers. Native app and phone timings remain unmeasured.

[Focused tests](../../../tests/scorro-equation-layout.test.ts) check sanitization frequency, isolation of live changes, whole-equation selection, decoded entities, different styles, blocked commands, and the 500-expression ceiling.
