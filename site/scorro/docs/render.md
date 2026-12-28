Use the lower-level modules if your app owns the scroll container, schedules drawing or provides a custom toolbar. The standard reader handles these details for you.

## Load in a worker

```js
import { loadDocument, prepareParser } from "@sidelit/scorro/loader";

prepareParser();
const controller = new AbortController();
const doc = await loadDocument({
  id: "journal", revision: "1", text: "# Log\n\nDay one.",
}, controller.signal);
```

`prepareParser()` optionally starts an empty worker. `loadDocument(input, signal, onPreview?)` resolves with the final document. Call `controller.abort()` to cancel. If you supply a preview callback, replace any provisional model on completion. Never use provisional definitions to authorize navigation or store annotations.

## Open short prose

With a [source build from main](/updates/#build-from-source), try `proseDocument` when you expect a short report made of headings and paragraphs. This synchronous check can return a complete document. Pass the original input to the mounted reader when it returns `undefined`.

```js
import { proseDocument } from "@sidelit/scorro/loader";
import { prepareFonts } from "@sidelit/scorro/reader";

prepareFonts();
const input = { id: "journal", revision: "1", text: "# Log\n\nDay one." };
await reader.open(proseDocument(input) ?? input);
```

Use the [quickstart](/quickstart/) to mount `reader`. You can call `prepareFonts()` before the text arrives. The shortcut declines uncertain syntax and documents over 131,072 UTF-16 units, 3,072 blocks, 128 headings or 2,048 inline marks. The 0.1.0 download uses `reader.open(input)` directly.

## Preview long prose from source

For a custom surface, the [source build](/updates/#build-from-source) exports `previewDocument(input)` from `@sidelit/scorro/loader`. It can return a provisional opening synchronously for text longer than 32,768 UTF-16 units. It returns `undefined` when it cannot supply a preview. Always load the full model. Replace the preview before enabling navigation, selection or annotations.

Custom renderers can use `visitParagraph(node, doc.input.text, visit)` from `@sidelit/scorro` to read compact paragraph runs. Fall back to walking `node.children` if the function returns `false`.

## Render blocks

Continue with the loaded `doc`. Use a sized `<main class="scorro"></main>` as the host.

```js
import "@sidelit/scorro/page.css";
import { createRenderer, installMathSelection } from "@sidelit/scorro/render";

const page = document.createElement("article");
page.className = "scorro-page";
document.querySelector("main").append(page);
const renderer = createRenderer(doc, {
  container: page,
  signal: controller.signal,
});
const stopSelection = installMathSelection(page);
doc.root.children.forEach((_, i) => page.append(renderer.renderBlock(i)));
```

`renderBlock(index)` returns the completed HTMLElement synchronously. For large tables, pass a second argument `deferRows(append)` and schedule calls to `append()` while it returns true. Stop scheduling when the page is replaced.

`targetBlock(fragment)` returns a local block index or undefined. An optional `onLink(href, element)` receives explicit activations. Let your host decide whether the destination is allowed.

## Selection and media

`selectionAnchor(page, doc)` verifies a selection against its original rendered block. `installMathSelection(page)` returns a disposer. When removing the page, call `stopSelection()`, abort the controller and remove the DOM. `expandMedia(button, copy, kind, signal?, caption?)` opens an enlarged copy of a figure or diagram. Pass `"figure"` or `"diagram"` as the kind.

## Local figures

`imageSource(doc, element)` returns a relative reference and optional title for eligible original image elements. Remote URLs, clones and mismatched revisions do not qualify. Treat the reference as untrusted input. Your app must authorize the actual file and stay within its allowed root.

## Manage a surface

The `@sidelit/scorro/reader` entry also exports these helpers for custom readers.

| Function | Use |
| --- | --- |
| `mountPage(page, view, input, status, follow?)` | Mount a progressive page and return its disposer. Status includes stage, optional doc and error. Follow receives href, label, optional block value and origin. |
| `blocksOf(page)` | Access elements by block index. |
| `prepareDestination(page, block)` | Prepare a target before accessing an undrawn block. |
| `place(view, page)` | Read the block and fraction at eye level. |
| `reveal(view, page, place)` | Jump to an existing place. |
| `observePosition(view, page, onChange?)` | Track reflow and optional position and progress updates. Call the returned disposer. |
| `matchRange(doc, match, element)` | Resolve a DOM Range when possible. |
| `scrollToMatch(view, element, range?)` | Scroll to a range or its enclosing block. |
