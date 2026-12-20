# Use grayToRGBA for opaque 8-bit DeviceGray bitmaps

Refs #22803.

Reuse `grayToRGBA` to write opaque pixels in one pass. This applies only to complete, unscaled 8-bit DeviceGray images with default decoding on the OffscreenCanvas path. Masks and forced RGBA keep their existing paths.

The existing `issue7891_bc0.pdf` benchmark went from 1.220 to 0.485 ms (median of four process means on Linux, Node 26.13.0, stub canvas). Full-page timings varied. The masked RGB control `bug1868759.pdf` bypassed the shortcut but had a higher median in three runs. The isolated comparison split 16/32 at 132.0 → 136.8 ms.

```sh
pnpm exec vitest bench --run --config test/benchmarks/vitest.config.mjs test/benchmarks/images.bench.js --reporter=verbose -t 'DeviceGray \(issue7891'
```

Added browser tests for all 256 samples, inversion, color-key transparency and truncated input. Generic builds, lint and 11 image benchmarks passed. Chromium and WebKit each passed 64 focused specs with five Firefox-only cases pending. The full regression and integration suites remain unrun.

OpenAI Codex generated the code and tests, ran the benchmarks and assisted with this description.
