Install Scorro 0.1.0 from versioned archives. Both packages include TypeScript declarations and have experimental APIs.

## Markdown

[Download @sidelit/scorro 0.1.0](/downloads/sidelit-scorro-0.1.0.tgz) for browser reading, search, passage anchors and server-side parsing.

```sh
pnpm add https://scorro.mostlyheath.com/downloads/sidelit-scorro-0.1.0.tgz
```

## PDF

[Download @sidelit/scorro-pdf 0.1.0](/downloads/sidelit-scorro-pdf-0.1.0.tgz) for PDF.js rendering, selectable text and workers.

```sh
pnpm add https://scorro.mostlyheath.com/downloads/sidelit-scorro-pdf-0.1.0.tgz
```

## Examples and measurements

[Download the examples ZIP](/downloads/scorro-examples-0.1.0.zip) for Vanilla JS, React, Node and PDF. Follow the [quickstart](/quickstart/) to run them. The example manifests use the new download host. If you have an older copy, reinstall from the URLs above and update your lockfile.

[Compare browser timings](/benchmarks/) or download the raw samples for [main at 7c40476](/downloads/scorro-7c40476.json) and [release 0.1.0](/downloads/scorro-0.1.0.json). The benchmark measures first text, complete DOM and browser Find on generated reports with modules already loaded. Repeat the test with representative documents before choosing an engine.

## Check your download

Save [SHA256SUMS.txt](/downloads/SHA256SUMS.txt) alongside your downloads. On Linux run the following from that directory. Check for an OK result for each file you downloaded.

```sh
sha256sum --check --ignore-missing SHA256SUMS.txt
```

On macOS, run `shasum -a 256` followed by the filename and compare the output with its line in the manifest.

## Redistribution

Keep the MIT license and applicable third-party notices from each package. For Markdown these include IBM Plex, Inconsolata, KaTeX, Pele and the bundled parser worker. For PDF keep the PDF.js Apache 2.0 license and worker notices. Review the [build notices](/third-party.md) and the [playground dependencies](/playground/reader/third-party.md).
