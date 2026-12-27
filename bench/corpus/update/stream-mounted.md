# Streaming into a visible code block

From the repository root, run the [mounted benchmark](stream-mounted.mjs) with the control available in Git.

```sh
taskset -c 6,7 pnpm exec node bench/corpus/update/stream-mounted.mjs 12 f51dba1
```

Two Vite builds share the same parser and search code. The control takes `surface.ts`, `render.ts`, `render-anchor.ts` and `render-code.ts` from `f51dba1`. Each fresh Chromium page opens 96 Meridian chapters and a 24,540-unit analysis script. The reader jumps to the script, loads fonts and any syntax colors, searches for 東京 and selects an identifier inside the sample. Each of the next twelve animation frames appends a line containing 東京 to the unfinished script. This uses complete Markdown snapshots. The final TypeScript input contains 230,084 UTF-16 units. The plain-text case uses the same code with a different fence language.

The script checks the indexed count and revision after each update, then the final text, one parser worker, the original selection and its exact source offset. A separate native Find must select the final call at its expected source offset. The control replaced the selected code element in every series. Every new build kept the original text node, quote and source offset. [Browser tests](../../../browser/scorro-stream-mounted.spec.ts) also cover keywords and Find matches spanning text nodes, split surrogate pairs, CRLF, altered DOM, the node limit and reopening beyond 32,768 units.

## Measurements

Times are milliseconds on shared Linux with Chromium 159. Each run discards a warm-up pair, then alternates order for 12 pairs per language. Main thread, layout and style use Chromium thread-time counters around the entire series, including frame alignment. Layout and style are subsets of main-thread work. Settled time runs from the first append through the frame following the last update and any final keyword coloring. Native Find runs separately afterward. Each raw `steps` entry holds the update, active query and frame interval in that order. Frame p95 uses nearest rank over 144 intervals per build and language. Other columns show medians across 12 series.

| Run | Language | Main thread | Layout | Settled | Frame p95 | Native Find |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| [First](stream-mounted.jsonl) | TypeScript | 216.08 → 205.55 | 71.93 → 49.44 | 246.80 → 258.90 | 24.90 → 25.80 | 24.80 → 21.50 |
| First | Plain text | 181.64 → 168.50 | 85.22 → 67.86 | 216.65 → 216.40 | 23.10 → 24.50 | 24.45 → 22.90 |
| [Confirmation](stream-mounted-check.jsonl) | TypeScript | 239.79 → 210.58 | 75.16 → 47.10 | 260.10 → 265.40 | 24.10 → 21.40 | 37.55 → 22.65 |
| Confirmation | Plain text | 192.85 → 176.45 | 89.35 → 66.23 | 216.55 → 216.10 | 22.60 → 23.30 | 28.45 → 23.95 |

The first run used the same append strategy with its helper in the renderer. The confirmation moves it inside the code painter module to avoid a new public export. Layout took less CPU time in 20 of 24 pairs, then 24 of 24. Active Find medians stayed at 0.1 ms, near the clock resolution. Native Find varied substantially. TypeScript settled later at the median in both runs and plain-text frame p95 increased. The consistent gains are lower layout cost and preservation of the selected passage. These results do not establish faster end-to-end delivery.

## Implementation limits

The initial experiment appended directly to one large text node. That preserved the selection but made the mutation itself expensive in Chromium. The reader now keeps up to 128 direct text nodes in the original code element. After that it appends into the last one. It keeps surrogate pairs together and maps both ends of syntax highlights across leaves. A visible sample gets a fresh syntax pass because later text can reinterpret earlier tokens. Offscreen samples still defer coloring. The [model limits](stream-code.md) are unchanged. Editing earlier text, changing language, replacing the expected DOM or exceeding the fragment budget can still replace the block or reopen the document.
