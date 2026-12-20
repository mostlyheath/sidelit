# Scorro

Scorro reads Markdown in a browser. The host supplies text, a stable document ID and a revision that changes with the text. It owns navigation, persistence, permissions and the reading surface. Scorro needs no editor, desktop APIs or AI service.

This private workspace package exports TypeScript source and styles for Vite. The API is experimental. The local archive has no precompiled JavaScript or declaration bundle.

## Try the package outside Sidelit

From the repository root after `pnpm install --frozen-lockfile`, pack into an empty directory outside the workspace. These commands use pnpm 10, TypeScript 6 and Vite 8.

```sh
demo=$(mktemp -d)
pnpm --dir packages/engine pack --pack-destination "$demo"
cd "$demo"
echo '{"name":"scorro-demo","private":true,"type":"module","packageManager":"pnpm@10.33.2"}' > package.json
pnpm add ./sidelit-scorro-0.0.0.tgz
pnpm add -D vite@8.3.4 typescript@6.0.3
```

Create these three files in the demo directory.

**vite.config.ts**

```ts
import { defineConfig } from "vite";

export default defineConfig({
  // Use the DOM-free character decoder inside the Markdown worker.
  resolve: { conditions: ["worker", "module", "browser", "development|production"] },
  // Let Vite transform the worker URL, while prebundling its dependencies.
  optimizeDeps: {
    exclude: ["@sidelit/scorro"],
    include: ["unified", "remark-parse", "remark-gfm", "remark-math"]
      .map(name => "@sidelit/scorro > " + name),
  },
  worker: { format: "es" },
});
```

**index.html**

```html
<!doctype html>
<html lang="en">
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Scorro demo</title>
  <body class="scorro">
    <article class="scorro-page"></article>
    <script type="module" src="/main.ts"></script>
  </body>
</html>
```

**main.ts**

```ts
import "@sidelit/scorro/page.css";
import type { ScorroInput } from "@sidelit/scorro";
import { loadDocument } from "@sidelit/scorro/loader";
import { createRenderer, installMathSelection } from "@sidelit/scorro/render";

const input: ScorroInput = {
  id: "example",
  revision: "1",
  text: "# Inputs &amp; outputs\n\nChoose $x_i$ first.\n\n~~~mermaid\ngraph TD\nA --> B\n~~~",
};
const page = document.querySelector<HTMLElement>(".scorro-page")!;
const controller = new AbortController();
const { signal } = controller;
const dispose = installMathSelection(page);

async function read() {
  try {
    const doc = await loadDocument(input, signal);
    if (signal.aborted) return;
    const renderer = createRenderer(doc, { signal });
    page.replaceChildren(...doc.root.children.map((_, i) => renderer.renderBlock(i)));
  } catch {
    if (!signal.aborted) page.textContent = "Could not open this document.";
  }
}
void read();

window.addEventListener("pagehide", event => {
  if (event.persisted) return;
  controller.abort();
  dispose();
  page.replaceChildren();
});
```

Check the source types and serve the production build.

```sh
pnpm exec tsc --noEmit --strict --target es2022 --module esnext --moduleResolution bundler --types vite/client main.ts
pnpm exec vite build
pnpm exec vite preview
```

You should see “Inputs & outputs”, a typeset subscript and a diagram with two nodes. The worker, fonts and diagram code load from the local build. Run `pnpm exec vite` for development.

## Integrating a reader

- Optionally call `prepareParser()` from `@sidelit/scorro/loader` as you open a file picker or mount a reader. It starts one empty worker. The next valid load takes it, or it expires after 15 seconds. A worker that received text is never reused.
- Use one abort controller per revision. Abort on replacement or unmount and guard against stale results. For a large report, mount blocks in batches. The optional third argument to `loadDocument` receives a provisional opening view. Replace it with the complete result. References, headings and even block boundaries can change between the two.
- Prefer `loadDocument` for long reports. Its worker can parse verified sections separately to limit temporary Markdown tokens. For simple prose the worker sends source ranges and inline boundaries, which the loader expands against the original input. It still returns a complete immutable tree. Documents without suitable headings, long individual blocks and unusual reference definitions can still require whole-file parsing.
- The root entry also exports synchronous `parseDocument`, which uses the whole-file parser. The input limit for both paths is `SCORRO_LIMIT` UTF-16 code units. Keep a source view available on failure.
- The index in `doc.root.children` identifies a block in this revision. `doc.headings` maps outline entries to blocks. `findMatches(doc, query)` returns half-open UTF-16 ranges within `blockText(doc, block)`. Check `truncated` before displaying totals.
- `sourceRanges` maps supported selections to offsets in the original text. `createAnchor` captures a single quotation and its context for `resolveAnchor` in a later revision. Retain unresolved evidence and ask the reader to confirm modified candidates. Anchors can contain private source text.
- The renderer leaves navigation to the host. Pass `onLink` to authorize and handle destinations, using `targetBlock` for local fragments. When all blocks share a parent, pass `{ container: page, signal, onLink }` so two listeners serve every link. Abort the signal on disposal. A new renderer on the same container replaces the old binding. Omit `container` for independently mounted blocks.
- The stylesheet uses a `.scorro` ancestor and a `.scorro-page` article. Override `--sc-size`, `--sc-leading` and `--sc-width` on the reading surface.

## Licenses

Scorro is [MIT licensed](LICENSE). The archive includes notices for [IBM Plex Serif](licenses/IBM-Plex-Serif-OFL.txt), [IBM Plex Sans](licenses/IBM-Plex-Sans-OFL.txt), [Inconsolata](licenses/Inconsolata-OFL.txt), [KaTeX](licenses/KaTeX-LICENSE.txt) and [Pele](licenses/pele-LICENSE.txt). The stylesheet resolves fonts through the installed dependencies. Preserve the applicable notices when distributing the resulting assets.
