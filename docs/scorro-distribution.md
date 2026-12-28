# Verify the Scorro package

Scorro and Scorro PDF have experimental APIs. [Download the packages](https://scorro.mostlyheath.com/downloads/) or build from source. The local checks build and test fresh archives. The website deployment and registry publication are separate operations. Neither changes the desktop app or its update channel.

## Test a fresh archive

Run from the repository root with the workspace dependencies and Playwright Chromium installed.

```sh
pnpm --dir packages/engine smoke
```

The command runs `pnpm pack`, creates an independent project in the system temporary directory and installs the archive with `pnpm install --offline --ignore-scripts`. It uses the workspace's versions of TypeScript and Vite. The pnpm store and registry metadata cache must already contain those tools and Scorro's dependencies. A fresh machine may need an initial connected install of the [example consumer](../packages/engine/README.md) to populate the cache.

The [consumer](../packages/engine/scripts/consumer.ts) uses the public package imports with no workspace aliases or custom Vite plugins. The smoke test exercises each layer of the package.

- A strict TypeScript build with NodeNext module resolution, including Markdown math types.
- A DOM-free import, parse, anchor round trip and resolution of a moved passage from the ESM root in Node.
- A DOM-free paragraph update and a browser update that keeps the original heading mounted without starting another worker.
- A Vite production build with a relative base and a Vite development server, both exercised in Chromium with requests restricted to the local server.
- A separate parser worker and a lazy diagram renderer. Vite may warn about the size of the Pele chunk, which loads on demand.
- Worker parsing of HTML entities, a search and reveal, Plex Serif and KaTeX fonts, a rendered Pele diagram and reader disposal.
- The packaged license files and generated worker dependency notices.

The temporary project is removed after the check. This tests local hosting with a warm pnpm cache. An air-gapped installation still needs a copy of the required dependencies. Other bundlers and browsers have separate compatibility requirements.

## Keep and test an exact archive

```sh
out="$PWD/test-results/packaging"
mkdir -p "$out"
pnpm --dir packages/engine pack --pack-destination "$out"
pnpm --dir packages/engine smoke "$out/sidelit-scorro-0.1.0.tgz"
```

Pass an absolute archive path because pnpm runs the script from `packages/engine`. The [package README](../packages/engine/README.md) covers embedding the reader in a new project.

## What the build ships

The workspace resolves TypeScript sources directly. The `prepack` script builds `dist/`, and pnpm applies `publishConfig.exports` to the packed manifest. Consumers receive ESM, declarations and styles for the root, `/reader`, `/loader`, `/render` and `/page.css` entry points. The parser worker is bundled with a DOM-free character decoder so a Vite consumer needs no special resolver settings. The host build processes the module worker URL, CSS imports, local font assets and lazy diagram import. Ship the complete host build output together.

Scorro's MIT license is in `LICENSE`. The archive includes Plex, Inconsolata, KaTeX and Pele notices in `licenses/` and Vite's generated notices for bundled parser code in `dist/worker-licenses.md`. Include these alongside the host's own third-party notices when distributing the built application.

## Build the Scorro site and both packages

Use Node 24 or later, pnpm 10, zip, unzip, tar and Chromium. Run these commands at the repository root. The PDF check installs any dependencies missing from the pnpm cache. The Markdown check also permits downloads in CI.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm scorro:site
downloads="$PWD/test-results/scorro-site/downloads"
pnpm --dir packages/engine smoke "$downloads/sidelit-scorro-0.1.0.tgz"
pnpm --dir packages/pdf smoke "$downloads/sidelit-scorro-pdf-0.1.0.tgz"
pnpm exec node scripts/scorro-examples-smoke.mjs
pnpm exec node scripts/scorro-site-smoke.mjs
```

## Deploy the documentation to Cloudflare

[Scorro documentation](https://scorro.mostlyheath.com/) is a static Cloudflare Worker. Edit the Markdown pages in `site/scorro/docs/` and their navigation in `scripts/scorro-docs.mjs`. The [examples](https://scorro.mostlyheath.com/examples/), [benchmarks](https://scorro.mostlyheath.com/benchmarks/) and [playground](https://scorro.mostlyheath.com/playground/) use the same page template. Their Markdown embeds the named controls from `site/scorro/widgets.mjs` with a `widget` code fence.

The [architecture guide](../site/scorro/docs/architecture.md) and Markdown guides embed diagrams from `site/scorro/diagrams.mjs` the same way. Keep their colors in `diagrams.css`. The template inlines `theme.js` before the stylesheets to apply the saved preference or follow the system. The site smoke test checks the theme picker, the playground and the illustrated revisions against the built engine.

For a new benchmark snapshot, run the [paired comparison](../bench/competitive/README.md#reproduce) and save the complete `pair.json` in `bench/competitive/results/` with the measured commit in its filename. Keep the release samples intact. Update the chart, build selector, download list, docs and smoke test together. The smoke test checks the chart against both downloadable datasets.

Use the release build for deployment. The ordinary build tests the current checkout, which may have unreleased code under the same package version. The release build restores both original 0.1.0 tarballs from the pinned Git commit in `scripts/scorro-downloads.mjs` and verifies their checksums. Keep the archived `archive/scorro-pages` branch reachable. In a shallow checkout, fetch that branch first. The examples ZIP is built from the current manifests so it uses the new domain.

With the Cloudflare CLI (`cf`) authenticated to the account for mostlyheath.com, run these commands from the repository root.

```sh
pnpm scorro:release-site
pnpm exec node scripts/scorro-site-smoke.mjs
pnpm exec node scripts/scorro-examples-smoke.mjs
(cd site && cf deploy ../test-results/scorro-site --dry-run)
```

Review the staged files in `test-results/scorro-site`. The following deployment publishes that directory to the domain in `site/cloudflare.config.ts`. Run both live checks afterward from the same checkout without rebuilding. The site check compares the served pages, search index, checksum manifest and downloads with the staged bytes. It also checks section links across pages. The examples check installs the packages from their public URLs.

```sh
(cd site && cf deploy ../test-results/scorro-site)
pnpm exec node scripts/scorro-site-smoke.mjs https://scorro.mostlyheath.com/
pnpm exec node scripts/scorro-examples-smoke.mjs --live
```

## Publish to the npm registry

These packages use independent versions from Sidelit. The API is experimental through 0.x. A package version does not change the anchor schema. Validate stored anchors with `readAnchor`, keep unknown records and use a new schema version for incompatible changes.

Use an account with write access to the `@sidelit` scope. Publish the **same archives** verified above. Compare them with the public SHA256SUMS before publishing. Each archive can be rehearsed with `--dry-run`. A successful rehearsal does not verify account access.

```sh
pnpm whoami --registry=https://registry.npmjs.org/
pnpm publish "$downloads/sidelit-scorro-0.1.0.tgz" --access public
pnpm publish "$downloads/sidelit-scorro-pdf-0.1.0.tgz" --access public
```

Check each registry version and compare its tarball digest with the corresponding tested download before advertising a bare package name. Publishing these libraries does not require a Sidelit desktop release.
