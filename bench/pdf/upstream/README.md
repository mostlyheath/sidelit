# Opaque DeviceGray images in upstream PDF.js

[SID-149](https://linear.app/steppe-ai/issue/SID-149/maintain-targeted-pdfjs-performance-improvements-upstream) · [Mozilla base revision](https://github.com/mozilla/pdf.js/commit/89c957dbc795793b7d6b5b98f305b9e1b4ef45c8) · [Contribution guide](https://github.com/mozilla/pdf.js/wiki/Contributing)

The [pull request](https://github.com/mozilla/pdf.js/pull/22804) and [upstream enhancement request](https://github.com/mozilla/pdf.js/issues/22803) cover the [two-file prototype](https://github.com/mostlyheath/pdf.js/commit/a19f2a2804b51cf1027ba10eecadf7bbce173f80). The issue and commit disclose Codex’s role. Follow the [human self-review guidance](https://firefox-source-docs.mozilla.org/contributing/ai-coding.html) before requesting peer review.

For the grayscale reproduction apply only [devicegray.patch](devicegray.patch). The [direct path experiment](paths.md) uses an independent clean build. It changes src/core/image.js and test/unit/image_spec.js. [PR.md](PR.md) is the proposed submission text. These instructions reproduce the original proposal. The Sidelit worker now includes [a backport](../README.md#devicegray-backport) of Mozilla’s [merged implementation](https://github.com/mozilla/pdf.js/pull/22865).

## Reproduction

From the Sidelit root with dependencies installed, use a fresh temporary directory. This run used Linux, Node 26.13.0 and pnpm 12.18.0 for the PDF.js checkout. The temporary pnpm lock derives from Mozilla's package-lock.json. Keep it out of the patch.

```sh
export LAB=$(mktemp -d)
export PDFJS="$LAB/pdf.js"
export HERE="$PWD/bench/pdf/upstream"
git init -q "$PDFJS"
git -C "$PDFJS" fetch --depth=1 https://github.com/mozilla/pdf.js.git 89c957dbc795793b7d6b5b98f305b9e1b4ef45c8
git -C "$PDFJS" switch -c pack-devicegray FETCH_HEAD
(
  set -e
  cd "$PDFJS"
  pnpm import
  pnpm install --ignore-scripts --frozen-lockfile --config.node-linker=hoisted
  pnpm exec gulp generic
  cp -r build/generic/build "$LAB/control"
  pnpm exec vitest bench --run --config test/benchmarks/vitest.config.mjs test/benchmarks/images.bench.js --reporter=verbose
  git apply --check "$HERE/devicegray.patch"
  git apply "$HERE/devicegray.patch"
  git diff --check
  pnpm exec gulp generic
  pnpm exec gulp lint
  pnpm exec vitest bench --run --config test/benchmarks/vitest.config.mjs test/benchmarks/images.bench.js --reporter=verbose
)
pnpm exec node bench/pdf/upstream/spec.mjs "$PDFJS"
```

The [four repeat pairs](gray.txt) use the verbose benchmark command with `-t 'DeviceGray \(issue7891'` appended. Alternate stock and candidate order for each pair, running one process at a time in two checkouts of the pinned commit with identical dependencies. Use the mean column for each process. The Vitest benchmark replays decoded image data with a stub canvas. It excludes page parsing and browser rendering.

The focused test runner uses the upstream Jasmine boot script and loads only image, image_resizer, image_utils and colorspace specs. Install Playwright Chromium, Firefox and WebKit with their system dependencies first. Set PDF_BROWSER to chromium, firefox or webkit to run the focused specs in one engine. The timing driver supports chromium (default) and firefox. WEBKIT_EXECUTABLE optionally selects a local WebKit launcher.

## Browser measurements

Set PDF_PAPER to a local copy of [the public paper](https://arxiv.org/pdf/2611.34147). The driver checks its SHA-256. Omit the variable to skip the paper when exploring locally. The archived summary expects all five inputs.

```sh
export BUILD="$PDFJS/build/generic/build"
ROUNDS=12 pnpm exec node bench/pdf/upstream/run.mjs "$LAB/control" "$BUILD" "$PDFJS" > "$LAB/render.jsonl"
PROFILE=1 ROUNDS=8 pnpm exec node bench/pdf/upstream/run.mjs "$LAB/control" "$BUILD" "$PDFJS" > "$LAB/profile.jsonl"
CASES=gray,masked,rgb ROUNDS=16 pnpm exec node bench/pdf/upstream/run.mjs "$LAB/control" "$BUILD" "$PDFJS" > "$LAB/repeat.jsonl"
CASES=masked ROUNDS=32 pnpm exec node bench/pdf/upstream/run.mjs "$LAB/control" "$BUILD" "$PDFJS" > "$LAB/masked.jsonl"
CASES=masked ROUNDS=16 pnpm exec node bench/pdf/upstream/run.mjs "$LAB/control" "$LAB/control" "$PDFJS" > "$LAB/identical.jsonl"
PDF_BROWSER=firefox CASES=masked,scan ROUNDS=12 pnpm exec node bench/pdf/upstream/run.mjs "$LAB/control" "$BUILD" "$PDFJS" > "$LAB/firefox.jsonl"
PDF_BROWSER=firefox CASES=masked,scan ROUNDS=8 PROFILE=1 pnpm exec node bench/pdf/upstream/run.mjs "$LAB/control" "$BUILD" "$PDFJS" > "$LAB/firefox-profile.jsonl"
pnpm exec node bench/pdf/upstream/summary.mjs
```

The last command verifies the archived samples. To summarize a fresh run, save the eight verbose benchmark rows in "$LAB/gray.txt" using the [archived format](gray.txt) and pass "$LAB" as the final argument to summary.mjs. Each pair alternates build order in a fresh browser context per build. Timing starts with the PDF bytes available and a ready worker, then includes loading the document, getting page one and rendering at 1.5×. Canvas dimensions, RGBA and text item digests are checked after timing. Profile runs wrap PDFImage.createImageData in the served worker and include bitmap construction. The RGB page has two overlapping image calls so its image time is omitted. No Sidelit rendering code runs.

The scan is one generated page with a 2048 × 3072 grayscale image. The other fixtures come from PDF.js test/pdfs. Gray uses issue7891_bc0.pdf, masked uses bug1868759.pdf and RGB uses issue11931.pdf. The [first comparison](render.jsonl), [profile](profile.jsonl) and [follow-up](repeat.jsonl) stay separate. The follow-up selected the three inputs whose initial page medians increased.

The [isolated masked page](masked.jsonl) was selected after two higher medians on that fixture. See the [results table](results.md) for all runs. The measurement named masked is a full render of that page in isolation. The last column counts pairs in which the second variant took less time, regardless of execution order.

The [identical-build run](identical.jsonl) passes the same control directory twice. The candidate label in those rows denotes the second copy of stock. Use it to check how much a measured difference can fluctuate without a code change. The [Firefox render](firefox.jsonl) and [Firefox image profile](firefox-profile.jsonl) use the same scan and masked page as Chromium. Output digests must match within each pair. Engines can differ in canvas rasterization.
