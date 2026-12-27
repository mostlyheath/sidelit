Use reader search for matches tied to the open revision. Browser Find only sees text that has reached the DOM.

## Find and reveal

After `await reader.open(input)`, run a literal, case-insensitive search.

```js
const result = reader.find("four", 100);
if (result.tooLong) {
  throw new RangeError("Shorten the query");
}
const [first] = result.matches;
if (first) reader.reveal(first);
```

The query is trimmed. Empty input returns no matches. The maximum is 4,096 UTF-16 units. The default result limit is 1,000. If `truncated` is true, avoid reporting the count as a complete total. Search stays within a block.

`reveal` rejects matches from another revision. If precise positioning is unavailable for generated content, the reader can scroll to the containing block.

## Search during opening

With a [build from source](/updates/#build-from-source), you can open a report at a search result. Wait for `onState` to report `navigable`. At that point Find can search the whole model, even if the reader is still drawing the page. Some documents first become navigable at `ready`.

For large research papers, use this indexed path for your app's Find box. Browser Find can pause while it lays out offscreen paragraphs. On desktop panes that support early navigation, Scorro can now jump during drawing on papers with up to 24,576 top-level blocks. Individual blocks over 8,192 UTF-16 units or top-level tables over 128 cells delay navigation. Check the signal at runtime since viewport size and device capabilities also matter.

This example jumps once so the final drawing event won't pull someone back after they scroll. Start with an empty, sized `main` as in the [quickstart](/quickstart/).

```js
import "@sidelit/scorro/page.css";
import { createReader } from "@sidelit/scorro/reader";

let pending = true;
const reader = createReader(document.querySelector("main"), {
  onState({ navigable }) {
    if (!pending || !navigable) return;
    pending = false;
    const [hit] = reader.find("Harbour").matches;
    if (hit) reader.reveal(hit);
  },
});
await reader.open({
  id: "log", revision: "1",
  text: "# Field log\n\nWind rising.\n\n## Harbour\n\nHigh tide.",
});
```

For a search box, keep the latest query while loading. Before the model is available, `find` returns an empty list with `truncated: true`. Wait for navigation to become available before reporting “no matches”. The 0.1.0 archive can use the [after-open example](#find-and-reveal).

## Read one section at a time

For a citation preview or a search result pane, a [source build](/updates/#build-from-source) can mount only the part a person is reading. `createSectionView` accepts a completed document from the same Scorro instance. It keeps the full search index, heading IDs, footnotes and link definitions. The continuous reader stays available for scrolling through the entire paper.

**Label the scope in your app.** Browser Find, assistive technology, text selection and printing see only the mounted section. Provide a whole-paper Find box backed by `view.find`, controls for adjacent sections and a way to open the continuous reader before printing or using browser Find across sections.

```js
import "@sidelit/scorro/page.css";
import { loadDocument } from "@sidelit/scorro/loader";
import { createSectionView } from "@sidelit/scorro/reader";

export async function inspectPaper(host, input, query, signal) {
  const doc = await loadDocument(input, signal);
  signal.throwIfAborted();
  const view = createSectionView(host, doc, { label: "Paper section" });
  const [hit] = view.find(query, 1).matches;
  if (hit) view.reveal(hit);

  return {
    doc,
    previous: () => view.goTo(view.range.start - 1),
    next: () => view.goTo(view.range.end),
    find: text => view.find(text),
    reveal: match => view.reveal(match),
    close: () => view.dispose(),
  };
}
```

Use an empty, sized host and an AbortSignal. Each move replaces the visible section if necessary. Save any selection anchor before leaving it. The range uses original block numbers and excludes `end`. A move past either end returns `false`.

To switch to the full paper, retain the completed `doc`, call `view.dispose()`, then create a continuous reader in the empty host and await `reader.open(doc)`. This reuses the parse. Reveal the chosen match again if needed. Dispose the reader when finished.

Headings at levels one and two begin sections. Long sections split between blocks after at most 64 visible blocks or about 16,384 UTF-16 units. A single table, list or paragraph stays intact and can exceed that budget. The view renders synchronously and omits invisible link definitions. For a new revision, dispose the old view and pass the new complete model to a fresh view.

## Keep Find open across edits

On the source build, keep the query string and call `reader.find(query)` again after each [completed update](/updates/). Use the new matches for navigation. A heading insertion can move a hit to a different block even when the words stay the same.

Scorro can narrow a complete search as you type, reuse a short list of candidate blocks when you correct a suffix, and rescan changed blocks after an edit. An unrelated query or a truncated result can require a full scan. [See the measured typing and correction times](/benchmarks/#typing-and-correcting-a-query).

## Headings and links

Each heading has a title, depth, fragment ID and block index. Use its block, even if hidden definitions precede it.

```js
const results = reader.document?.headings.find(h => h.id === "results");
if (results) reader.goTo(results.block);
```

To enable local links, supply this option to `createReader`. Block zero is valid. The host decides how to handle other destinations. Validate scheme, origin and permissions before opening anything external.

```js
const reader = createReader(host, {
  onLink({ href, block }) {
    if (href.startsWith("#") && block !== undefined) {
      reader.goTo(block);
    }
  },
});
```

## Resume reading

```js
const saved = reader.location();
reader.close();
await reader.open(input);
if (saved) reader.restore(saved);
```

The position records a block and a fraction through it, plus ID and revision. Keep the last valid position when `location()` returns undefined. `restore` returns false for another revision. For a passage that should follow edits, [capture an anchor](/anchors/).
