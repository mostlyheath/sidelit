# Scorro

Scorro is a Markdown reading engine. Give it text, a stable document ID and a revision. It renders the document progressively, locates passages and maps a selection back to the original source. It needs no editor, React, desktop APIs or AI service.

The API is experimental. The local package includes ESM, TypeScript declarations, scoped page styles and a bundled parser worker. It is distributed as a versioned archive.

## Install in a Vite project

```sh
pnpm add https://scorro.mostlyheath.com/downloads/sidelit-scorro-0.1.0.tgz
```

[Documentation](https://scorro.mostlyheath.com/) · [Interactive demo](https://scorro.mostlyheath.com/examples/) · [Vanilla JS, React and server examples](https://github.com/mostlyheath/sidelit/tree/main/examples/scorro) · [Separate PDF package](https://github.com/mostlyheath/sidelit/tree/main/packages/pdf)

## Embed a reader

Use an empty host with a defined height, such as `<main style="height:100dvh"></main>`. In a Vite project with the local archive installed, put this in `main.ts`.

```ts
import "@sidelit/scorro/page.css";
import { createReader } from "@sidelit/scorro/reader";

const reader = createReader(document.querySelector("main")!, {
  onLink({ block }) {
    if (block !== undefined) reader.goTo(block);
  },
});

await reader.open({
  id: "observatory",
  revision: "1",
  text: "# Field notes\n\nSee [Results](#results).\n\n## Results\n\nThe estimate is $x_i$.",
});

const [match] = reader.find("estimate").matches;
if (match) reader.reveal(match);
```

## Update an open document

Available in a local build of this checkout. Call `reader.update(input, signal?)` with the same ID, a new revision and the complete new Markdown. The reader checks the snapshots itself. You can send every revision without computing edit ranges.

```ts
const draft = { id: "log", revision: "1", text: "# Log\n\nThe sky was clear." };
await reader.open(draft);
const next = await reader.update({ ...draft, revision: "2", text: "# Log\n\nThe sky was cloudy." });
const [weather] = reader.find("cloudy").matches;
if (weather) reader.reveal(weather);

await reader.update({
  ...draft, revision: "3",
  text: "# Log\n\n## Conditions\n\nThe sky was cloudy.\n\n- Wind rising\n- Light rain",
});
```

A verified change emits a single `ready` event. A text edit in an isolated paragraph can preserve even the text node. Scorro can also insert, remove or replace isolated paragraphs, headings, blockquotes, thematic breaks, lists and tables. It keeps unaffected blocks mounted and adjusts the outline, fragment links, search index and source positions. Keep the reader's DOM under its control.

Local changes can include task checkboxes and inline links. Task markers stay out of searchable text and selections. Edited links use the same `onLink` callback and destination checks as the original page. If a label might resolve to a definition elsewhere, Scorro reparses the document so a distant link cannot keep a stale destination.

The reader can patch isolated indented code and closed backtick or tilde fences, including code inside lists and quotes. A selection on one line can map back through the container prefix when the full visible line matches the source. A range that spans hidden prefixes may be unavailable. A [streamed top-level fence](https://github.com/mostlyheath/sidelit/blob/main/site/scorro/docs/updates.md#stream-markdown) can stay open at the end of the file. Send the full text with a new revision for each update. The reader can handle simple backtick and tilde samples within the structural limits below without another worker. Unfinished nested fences, Mermaid diagrams and edits that might merge indented code with a preceding list or code block use a full parse.

Inline HTML and self-contained HTML blocks such as comments and paired tags can update in place. The reader displays the markup as literal text and keeps it searchable. When an opening marker might absorb a later paragraph, the reader reparses the document.

After an incremental update, the first read of `doc.root.children` builds the frozen block array for that revision. Individual blocks with shifted source positions are translated as you read them. For a live preview, use `doc.headings`, `reader.find()` and the `total` from the ready event when those give you what you need. They can skip building the array entirely.

To keep a search open across edits, call `reader.find(query)` again after each update. Scorro retains one complete literal search per document and rescans changed blocks when that query runs again. It shifts later matches as blocks move. The index caches up to 1,000 matches and reserves room for 16 additional pending blocks so an edit can still be searched at the limit. Extending a complete query narrows the search to matching and changed blocks. Backspacing and correcting a suffix can reuse up to 128 candidate block numbers in the same revision. Unrelated queries, incomplete results and work beyond those budgets can require a full scan. Always use the new matches for navigation. The same optimization applies to `findMatches` after `updateDocument`.

The structural optimization checks blank-line boundaries and normally handles up to 16 old and 16 new blocks within 8,192 UTF-16 units per side. A pure append of up to 8,192 units to an existing simple code fence at the end of the document can bring the fence to 32,768 units, including delimiters. A longer fence can trigger a full reopen. Simple paragraphs, headings and some row edits can update synchronously. In an existing tight dash list or pipe table, unchanged items and cells can keep their native selections. Richer edits use a worker to parse the changed region while the existing page remains usable. A later valid update, open or close cancels that work. An aborted update rejects with `AbortError`.

An identical snapshot with the current revision returns the current model. Changing its text without changing the revision fails. Changes with uncertain boundaries or dependencies, such as merging two lists, changing definitions or editing documents with local figures, use the ordinary `open` path. This resets the scroll position. Keep a passage anchor for navigation across revisions and obtain fresh search results and reading places after updating.

For a DOM-free host, import `updateDocument(previous, input)` from `@sidelit/scorro`. Pass the original complete model and a full snapshot. The result is immutable and the previous model remains usable. The fallback runs a synchronous parse, so prefer the browser reader for large files on the UI thread.

## Highlight fenced code

Put the language after the opening fence and import `@sidelit/scorro/page.css` as shown above. The reader recognizes case-insensitive names, aliases and extensions such as `rust`, `rs`, `tsx`, `py`, `bash` and `sql`.

~~~markdown
```rust
pub fn answer() -> i32 { 42 }
```
~~~

Scorro loads CodeMirror grammars from your application's bundle as blocks approach the viewport. Keep the generated chunks with your app for offline use. Each block keeps a single text node for Find, selection and copying. Colors follow the reader theme. Mermaid fences still render as diagrams.

Unlabelled and unknown languages stay plain. The same fallback applies if a grammar cannot load or the browser lacks CSS Custom Highlights, StaticRange or IntersectionObserver. To bound work, the reader skips labels over 64 UTF-16 units, blocks over 32,768 units and samples with 4,096 or more colored ranges.

## Reuse a parsed document

In this checkout, `reader.open` and `mountPage` also accept a completed document. For example, two panes can share one immutable model while keeping their own DOM, navigation, link callbacks and cancellation.

```ts
const documentModel = await reader.open(input);
await secondReader.open(documentModel);
```

Pass the original result from `open`, `loadDocument` or `parseDocument` in the same instance of the package. Previews, serialized data and copies are rejected before replacing the current document. Keep using the worker-backed `open(input)` or `loadDocument` for a large file in the browser. Synchronous `parseDocument` blocks its calling thread. Release your reference to the model when finished with its text.

## Try it outside Sidelit

From the repository root with dependencies installed, create a temporary Vite consumer using pnpm 10. If you already have the archive, start with a new project and install that archive directly.

```sh
demo=$(mktemp -d)
pnpm --dir packages/engine pack --pack-destination "$demo"
cd "$demo"
echo '{"name":"scorro-demo","private":true,"type":"module","packageManager":"pnpm@10.33.2"}' > package.json
pnpm add ./sidelit-scorro-0.1.0.tgz
pnpm add -D vite@8.3.4 typescript@6.0.3
echo '<!doctype html><meta name="viewport" content="width=device-width"><main style="height:100dvh"></main><script type="module" src="/main.ts"></script>' > index.html
```

Save the example above as `main.ts`. Run `pnpm exec vite` or `pnpm exec vite build && pnpm exec vite preview`. Vite handles the worker URL, styles, fonts and lazy imports with its default configuration. Serve the complete output directory. Installation needs dependencies available locally or from a registry. Reading works offline once those assets are available.

From the repository root, `pnpm --dir packages/engine smoke` checks a freshly packed archive in an isolated project with a populated pnpm cache.

## Section views for research apps

Use a section view for a result pane that needs whole-document search but displays one part of a completed revision. Use an empty, sized host with the page stylesheet.

```ts
import { createSectionView } from "@sidelit/scorro/reader";

const view = createSectionView(host, doc, { block: 0, label: "Report section" });
const [match] = view.find("measurement", 1).matches;
if (match) view.reveal(match);
```

`view.range` gives the current half-open interval of block indices. Use `view.goTo(view.range.end)` for the next section and `view.goTo(view.range.start - 1)` for the previous one. Invalid jumps return false. Use `view.selection()` before changing sections. Dispose the view before replacing it or mounting the complete document via `reader.open(doc)`.

The whole document supplies definitions and indexed search. Only the visible section is available for native Find, printing, selection and assistive technology. Make that scope clear and provide a continuous reading option. [See the integration guide](https://scorro.mostlyheath.com/navigation/#read-one-section-at-a-time).

## Host responsibilities

- **Identity.** Supply nonblank strings up to 4,096 UTF-16 units for each ID and revision. Change the revision whenever text changes, including unsaved edits. The text limit is `SCORRO_LIMIT` (4,194,304 UTF-16 units). Keep the original source available if opening fails.
- **Loading.** Optionally call `prepareReader()` from the reader entry point on file-picker intent. The empty parser worker expires after 15 seconds. `open(input, signal?)` cancels pending work and resolves with the complete immutable document. While loading, `reader.document` is undefined. The optional `onState` callback receives identity, stage, block counts and a `navigable` flag. A preview can have incomplete definitions. Drawing can include a partially populated table. Wait for readiness before using the outline or saving a selection.
- **Early jumps.** When `state.navigable` is true, `find`, `reveal`, `goTo`, `revealAnchor`, `location` and `restore` can use the full model. This may happen during drawing on desktop. The pane stays busy until the last append. Native browser Find searches only mounted text. Low-level hosts should call `prepareDestination(page, block)` before accessing `blocksOf(page)[block]` while drawing. Earlier jumps can leave gaps in that array until the rest of the article arrives.
- **Navigation.** The host authorizes every destination. Without `onLink`, links render as ordinary text. Scorro renders raw HTML as inert text and shows image descriptions without fetching remote assets. `reader.goTo(block)` takes a block index from `document.headings` or a local link.
- **Local figures.** With the low-level renderer, `imageSource(document, element)` from `@sidelit/scorro/render` returns a relative image reference and optional title for an eligible original paragraph image. It returns nothing for a cloned element, partial document, different revision, linked image or remote address. The host must authorize and load any file itself. A relative path alone does not grant access.
- **Return trips.** The optional follow callback to `mountPage` receives the destination, label, resolved block if available and originating element. A host can use that element to restore focus during the current mount. Never persist the element or use its attributes to authorize navigation.
- **Search.** Check `truncated` and `tooLong` on `reader.find(query, limit?)`. Matches carry revision identity. `reveal(match)` and `restore(savedLocation)` reject stale revisions. Keep a position only when `location()` returns one. Where generated content prevents a precise text range, the reader reveals the containing block.
- **Appearance.** Set `theme` (paper, white, dusk or deep), `font` (serif or sans), `fontSize` in pixels, `width` in ems and unitless `lineHeight` at creation or with `setAppearance`. Pass null to restore a numeric default. Changes preserve the mounted article.
- **Cleanup.** `close()` releases the current revision and leaves the reader reusable. `dispose()` also removes its DOM. A canceled open rejects with `AbortError`. Release any host-held documents and selections when closing private material.

## Keep a passage across edits

Call `reader.selection()` while a native selection is active. It returns a versioned anchor for a supported selection within one block. A selection within one original header or body cell of a complete table can also produce an anchor. Cross-cell, empty, stale or unverifiable selections yield undefined. After opening a later revision, `reader.revealAnchor(anchor)` returns a resolution and scrolls only for `unchanged` or `moved`. Keep the original evidence when the outcome is uncertain.

The DOM-free root entry point exports `readAnchor` for validating stored JSON values, `inspectAnchor` for reviewing reasons and candidate positions, and `resolveAnchors(document, anchors)` for resolving a collection in order. Preserve unfamiliar records. Anchors contain source text and context. Keep them private.

## Lower-level entry points

- `@sidelit/scorro` exposes synchronous `parseDocument`, literal `findMatches`, `blockText`, `sourceRanges` and passage anchors. Match offsets are half-open UTF-16 ranges within one block. `validMatch(document, match)` checks that a range fits the complete model. If the match includes an ID or revision, both must match. Keep unbound `findMatches` results with the document that produced them. `matchTarget(document, match)` returns text and local offsets, with a zero-based `cell.row` and `cell.col` for a single table cell. It returns `undefined` for invalid ranges and matches spanning cells. A renderer can still navigate to the block for a valid cross-cell match. Source offsets refer to the exact input, including frontmatter. For a literal source hit, `matchSourceText(document, { start, end })` returns its verified visible range in a single text run. Hidden syntax, partial documents and unverifiable ranges yield `undefined`.
- `@sidelit/scorro/loader` provides worker-backed `loadDocument(input, signal, onPreview?)`.
- `@sidelit/scorro/render` exposes `createRenderer`, `installMathSelection` and `selectionAnchor` for hosts managing their own DOM. Supply a container and abort signal for delegated link handling. Call the selection disposer on teardown. The page stylesheet expects a `.scorro` ancestor and a `.scorro-page` article.

## Licenses

Scorro is [MIT licensed](LICENSE). The archive includes notices for [IBM Plex Serif](licenses/IBM-Plex-Serif-OFL.txt), [IBM Plex Sans](licenses/IBM-Plex-Sans-OFL.txt), [Inconsolata](licenses/Inconsolata-OFL.txt), [KaTeX](licenses/KaTeX-LICENSE.txt) and [Pele](licenses/pele-LICENSE.txt). The stylesheet resolves fonts through the installed dependencies. Syntax highlighting uses CodeMirror and Lezer packages. Preserve the applicable notices when distributing the resulting assets.

### Opening short prose

`proseDocument(input)` from `@sidelit/scorro/loader` synchronously returns a complete, immutable document for supported paragraphs and headings. It returns `undefined` for uncertain syntax or when the file exceeds 131,072 UTF-16 units, 3,072 blocks, 128 headings or 2,048 inline marks. Keep the ordinary loading path available. A mounted reader can use `await reader.open(proseDocument(input) ?? input)`. Call `prepareFonts()` from `@sidelit/scorro/reader` to warm the fonts alone.

### Alternative text renderers in this checkout

`previewDocument(input)` from `@sidelit/scorro/loader` optionally supplies a synchronous, provisional opening for long prose. A title and complete introduction can appear before a table, equation or wrapped paragraph. Numeric citations in a preview can still resolve to links in the full document. Always load the full document and replace that screen. Do not use the preview for selection, anchors or navigation. `visitParagraph` from the core entry lets a renderer consume compact runs without expanding the tree. Fall back to walking children when it returns false. See [Sidelit’s projection](../../src/scorro/mac-text.ts).
