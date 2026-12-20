# Direct allocation of short paths

This [source patch](direct-paths.patch) is an experiment against [Mozilla revision 89c957d](https://github.com/mozilla/pdf.js/commit/89c957dbc795793b7d6b5b98f305b9e1b4ef45c8). Start from the unmodified revision. Keep it separate from the grayscale contribution.

PDF.js builds a path in scratch storage while parsing. When painting it, the evaluator normally allocates two new buffers to save the coordinates and bounds. The patch copies that scratch data directly into two Float32 views of one block, dropping the intermediate allocations and the final packing pass. It still creates both views per path. The first path in a block contributes the transferable. Flushing resets the block before the next chunk. The optimizer can still transform each path and its bounds in place.

Each chunk starts at 512 bytes on the first eligible path and grows to 2, 8 and finally 16 KiB per block. A surviving view can keep a whole block alive. Empty paths, paths longer than 64 elements, non-streaming lists and public operator lists retain the original behavior. Tests cover detachment across chunk boundaries, transformed adjacent paths, mixed path lengths and public access.

## Reproduction

Use the [upstream setup](README.md#reproduction) through the first generic build and control copy, before applying any other patch. Use the same dependencies for both builds. The unit test server needs node_modules/jasmine-core available at the top level. Use hoisted dependencies, or link the installed Jasmine core inside the temporary dependency folder when using isolated pnpm dependencies.

```sh
(
  set -e
  cd "$PDFJS"
  git apply --check "$HERE/direct-paths.patch"
  git apply "$HERE/direct-paths.patch"
  git diff --check
  pnpm exec gulp generic
  pnpm exec gulp lint
)
pnpm exec node bench/pdf/upstream/spec.mjs "$PDFJS" --paths
export CONTROL="$LAB/control" DIRECT="$PDFJS/build/generic/build"
PDF_CYCLES=3 PDF_ROUNDS=2 pnpm exec node bench/pdf/upstream/paths.mjs "$CONTROL" "$DIRECT" > "$LAB/chromium.jsonl"
PDF_BROWSER=firefox pnpm exec node bench/pdf/upstream/paths.mjs "$CONTROL" "$DIRECT" > "$LAB/firefox.jsonl"
pnpm exec node bench/pdf/upstream/path-summary.mjs "$LAB/chromium.jsonl" "$LAB/firefox.jsonl"
```

For the separate fidelity run, set PDF_PAPER to the [pinned paper](../README.md#reproduce). Run the following from Sidelit.

```sh
for browser in chromium firefox; do
  PDF_BROWSER="$browser" PDF_PATHS=1 ROUNDS=1 pnpm exec node bench/pdf/upstream/run.mjs \
    "$CONTROL" "$DIRECT" "$PDFJS" > "$LAB/$browser-fidelity.jsonl"
done
```

The [driver](paths.mjs) uses the same generic API and renderer for both workers. It checks equality of the two display builds except for the random internal event identifier. Each process loads the same atlas bytes once, starts both workers and warms page one. It follows the [sustained itinerary](../sustained.mjs) with a 350 ms pause before each set, 1,248 px fit width and three zoom levels. It measures from the page request through raster and text extraction, checking the final record on every page. It releases the previous page on a page change, renders every fit anew and uses no Sidelit cache, UI, DOM text layout or speculative work. Compare variants within this test. Absolute times cannot be compared directly to the Sidelit route.

The driver checks both workers at each jump and verifies termination on close. Linux Chromium reports renderer RSS and high-water marks through the final half-second settling period. Firefox supplies timings only. No garbage collection is forced. PDF_ROUNDS adds pairs in alternating order. The fidelity run compares full RGBA at 1.5× and 2× plus the text items for page one of each document and page two of the pinned paper. Only this run inspects worker messages. It counts the underlying buffers and their byte lengths once per message to the drawing worker.

## Measurements

The [navigation results](path-results.md) include [two Chromium pairs](paths-chromium.jsonl) in opposite order and [one Firefox pair](paths-firefox.jsonl). Chromium peak renderer memory fell by 81 and 76 MiB over 300 turns. After 300 turns the RSS differences were 74 and 62 MiB. Memory continued to grow during the sessions. Median turns improved by 0.9 ms in both pairs. Firefox took 1.5 ms longer per median turn over 100 turns. Median zoom was slower in all three pairs, by 10.6 and 3.2 ms in Chromium and 6 ms in Firefox.

The [Chromium](paths-chromium-fidelity.jsonl) and [Firefox](paths-firefox-fidelity.jsonl) comparisons matched at both scales for eight pages per engine. Both observed the same buffer counts. The table shows total backing storage, including unused capacity. These counts exclude the cost of managing each buffer.

| Page | Paths | Buffers stock → direct | Bytes stock → direct |
| --- | ---: | ---: | ---: |
| Single rectangle | 1 | 2 → 1 | 68 → 512 |
| Atlas | 1,501 | 3,002 → 12 | 102,068 → 119,808 |
| Research paper page 1 | 4 | 8 → 1 | 464 → 512 |
| Research paper Figure 1 | 53 | 106 → 6 | 10,296 → 21,504 |

Treat the result as a memory improvement on a path-heavy synthetic workload. A small path count can make the unused capacity expensive relative to the input. Profile the second render of the same page before proposing this change upstream. It reuses the operator list, so the zoom timings alone cannot attribute the slowdown to parsing.

## Mozilla PR #22751

[Issue #22740](https://github.com/mozilla/pdf.js/issues/22740) already tracks per-path transfer overhead. [PR #22751](https://github.com/mozilla/pdf.js/pull/22751) by aksbhaskar packs the paths at flush time. It includes long paths and requests for the public operator list. The [upstream comment](https://github.com/mozilla/pdf.js/pull/22751#issuecomment-7892542490) uses the issue attachment. Our local atlas results cover the author's diff at 7168d9a applied to 89c957d. Both changed files matched the PR’s Git blob IDs after application. The original CAD workload in #22740 and this synthetic atlas have very different path counts.

The [two pairs](pr22751.md) used 100 turns per session. Stock and patched ran in alternating order. The [fidelity comparison](pr22751-fidelity.jsonl) used the same eight pages at both scales. All pixel and text digests matched. The atlas page had the same 102,068 bytes of path data in two buffers instead of 3,002. The PR's zoom medians were mixed across the two runs.

To reproduce, apply only that PR's diff to the clean control source. Verify the blobs for src/core/operator_list.js and test/unit/evaluator_spec.js start with fd0be61adb882 and bc4bafcb6e833 respectively, then build generic and point PR_BUILD to its build directory.

```sh
PDF_VARIANT=pr22751 PDF_ROUNDS=2 pnpm exec node bench/pdf/upstream/paths.mjs "$CONTROL" "$PR_BUILD" > "$LAB/pr22751.jsonl"
pnpm exec node bench/pdf/upstream/path-summary.mjs "$LAB/pr22751.jsonl"
PDF_PATHS=1 ROUNDS=1 pnpm exec node bench/pdf/upstream/run.mjs "$CONTROL" "$PR_BUILD" "$PDFJS"
```
