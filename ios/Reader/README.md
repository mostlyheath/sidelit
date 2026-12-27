# The bundled reader

Run from the repository root after `pnpm install --frozen-lockfile`.

```sh
pnpm exec tsc -p ios/Reader
pnpm exec node ios/Reader/build.mjs
pnpm exec playwright install chromium webkit
pnpm exec node ios/Reader/test.mjs
```

The build imports the workspace engine and embeds a classic parser worker for WebKit’s opaque file origin. Xcode copies only `dist/`. It contains one HTML document with bundled fonts, sanitized math and diagram renderers, script pinned by a CSP hash and no document data. No server is involved. The browser tests drive this file offline at 390 × 600 in both reading modes. An existing local WebKit runner can be selected with `WEBKIT_BINARY`.

## Native boundary

Load the file in a fresh, nonpersistent view. Supply Markdown and opaque identifiers as arguments to `window.sidelit(message)`. The [command types](index.ts) define the input. The page accepts no URLs for documents, scripts or media. Only Scorro’s link callback can propose an external web destination. Native code must independently validate the URL and obtain consent before leaving the reader.

Outbound events go to the `reader` script message handler with `v`, `id`, `revision` and `type`. Keep positions and selection anchors as opaque strings in protected storage, scoped to that document and revision. A selected passage without verified source coordinates cannot be highlighted. The web adapter refuses cross-revision restores and marks. Search uses the complete model with up to 10,000 navigable results. Section mode limits native text selection and VoiceOver to the mounted section.

## Measurements

`ready.firstMs` measures from invocation of the reader to two animation callbacks after the first mount, which may be provisional. `ready.readyMs` includes loading the complete model, mounting the requested view, font readiness and applying any initial destination. `visible.visibleMs` measures from the same start to a verified on-screen exact hit after two animation callbacks. These clocks exclude WKWebView creation and the initial native transfer.

[measure.js](measure.js) is an XCTest-only function body. Pass it to `callAsyncJavaScript` with `terms` as an array of unique literal phrases after the view becomes ready. It times subsequent queries until a visible exact highlight and returns only counts and timings. Require one hit per term. It then scrolls the first scrollable section or continuous view for 90 frames at up to 38 CSS pixels per frame. Stalls are intervals longer than 50 ms. A zero frame count means there was no scrollable content in the first nine views. The probe changes the reading position. Run it on a disposable test copy.
