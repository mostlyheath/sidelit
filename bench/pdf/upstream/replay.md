# Redrawing a cached PDF page

The [scheduling patch](replay.patch) targets the PDF.js display layer at 89c957d. The renderer already has the cached operator list. With a complete list and no operation filter, the main thread can send the execution request as a microtask. The existing animation frame schedule remains in place for new operators, hidden documents, filtering and main-thread drawing. The patch leaves onContinue in control of when the render can resume.

## Reproduction

Follow the [direct path setup](paths.md). Keep the clean generic build in CONTROL and save the direct allocation build before rebuilding. Apply the scheduling patch on top of direct allocation. It also applies independently to the clean source tree.

```sh
export DIRECT="$LAB/direct" REPLAY="$LAB/replay"
cp -R "$PDFJS/build/generic/build" "$DIRECT"
(
  set -e
  cd "$PDFJS"
  git apply --check "$HERE/replay.patch"
  git apply "$HERE/replay.patch"
  pnpm exec gulp generic
  pnpm exec gulp lint
)
cp -R "$PDFJS/build/generic/build" "$REPLAY"
(cd "$PDFJS" && TESTING=true TZ=UTC pnpm exec gulp generic)
pnpm exec node bench/pdf/upstream/spec.mjs "$PDFJS" --replay
pnpm exec node bench/pdf/upstream/replay-check.mjs "$DIRECT" "$REPLAY"
for browser in chromium firefox; do
  PDF_BROWSER="$browser" PDF_ROUNDS=2 pnpm exec node bench/pdf/upstream/paths.mjs \
    "$CONTROL" "$DIRECT" "$REPLAY" > "$LAB/replay-$browser.jsonl"
  PDF_BROWSER="$browser" PDF_PATHS=1 ROUNDS=1 pnpm exec node bench/pdf/upstream/run.mjs \
    "$CONTROL" "$REPLAY" "$PDFJS" > "$LAB/replay-$browser-fidelity.jsonl"
done
PDF_CYCLES=3 pnpm exec node bench/pdf/upstream/paths.mjs "$CONTROL" "$DIRECT" "$REPLAY" > "$LAB/replay-long.jsonl"
pnpm exec node bench/pdf/upstream/path-summary.mjs "$LAB/replay-chromium.jsonl" "$LAB/replay-firefox.jsonl" "$LAB/replay-long.jsonl"
pnpm exec node bench/pdf/upstream/zoom.mjs "$CONTROL" "$REPLAY" > "$LAB/zoom.jsonl"
pnpm exec node bench/pdf/upstream/zoom-summary.mjs "$LAB/zoom.jsonl"
```

Set PDF_PAPER for the two fidelity runs only to include the research figure. The [focused check](replay-check.mjs) counts frame requests and worker messages on a single document, tests cancellation before execution and compares pixel digests after zooming, filtering and fitting. The main-thread fallback repeats the same test with worker rendering disabled. Timing runs use no probes.

The [navigation test](paths.mjs) uses the same direct-allocation parser and drawing worker for direct and replay. Only the display module differs. The [Chromium](replay-chromium.jsonl) and [Firefox](replay-firefox.jsonl) runs use opposite orders in the second round. The [longer run](replay-long.jsonl) covers 300 adjacent turns in each Chromium process. Compare the [navigation summary](replay-results.md) with the separate output checks in [Chromium](replay-chromium-fidelity.jsonl) and [Firefox](replay-firefox-fidelity.jsonl).

## Isolated zoom

The [zoom test](zoom.mjs) keeps the same atlas page warm in each of four PDF.js instances within one browser. It interleaves their execution order over twelve cycles to reduce bias from changes in system load. Each cycle redraws at 125%, 150%, 200% and fit. Times cover rendering to a new canvas. There is no text extraction, UI, scrolling, or physical display measurement. Full canvas readback for all four scales follows the timed runs. [Raw samples](zoom.jsonl) and [summary](zoom.md) cover both browsers.

The bitmap variant adds a diagnostic change to the replay build in memory. It binds a bitmap renderer before PDF.js presents the completed frame, then transfers ownership of the bitmap. The isolated results include both the direct allocator and the scheduling experiment. Neither is needed by [Sidelit’s adapter](../../../src/scorro/pdf-canvas.ts), which works with the unmodified dependency.

The scheduling change alone gave mixed results. In the 300-turn Chromium session, zoom medians were 56.6 ms for stock, 58.9 ms with direct allocation and 53.2 ms with the extra scheduling change. Firefox and the [full reader](../results/replay.md) did not reliably benefit. Keep the scheduling change confined to the benchmark.
