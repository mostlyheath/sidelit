A reader manages one visible Markdown revision at a time. Keep the instance mounted when you change text, switch documents or adjust type.

## Identity and limits

Give each logical document a stable `id`. Give every change to its exact text a new `revision`, including unsaved edits. For example, two files named notes.md in different folders need distinct IDs. Use opaque identifiers to keep file paths out of saved notes.

Both fields must be nonblank strings of at most 4,096 UTF-16 code units each. The text limit is 4,194,304 UTF-16 units, measured by JavaScript’s `text.length`. Keep the original available if the reader cannot open it.

## Progressive loading

```js
import "@sidelit/scorro/page.css";
import { createReader, prepareReader } from "@sidelit/scorro/reader";

const reader = createReader(document.querySelector("main"), {
  label: "Report",
  onState({ stage, drawn, total }) {
    document.querySelector("output").textContent =
      total == null ? stage : stage + " " + drawn + "/" + total;
  },
});
document.querySelector("input").addEventListener("click", prepareReader);
```

This assumes an empty, sized `main`, a file input and an `output` for progress. Calling `prepareReader()` on picker intent overlaps startup with file selection. It sends no document to the worker.

The reader starts at `loading`. Large files may show a `preview` before `drawing` finishes. Definitions may be unresolved and a table can still be filling in. A successful open reaches `ready`. On `failed`, show a fallback.

With the 0.1.0 archive, wait for `open()` to resolve before searching. A [source build can search during drawing](/navigation/#search-during-opening) when `onState` reports `navigable`. In both builds, wait for readiness before reading `reader.document` or capturing a selection.

For long [research papers](/benchmarks/#large-research-papers), the source build can show a title and introduction while the worker handles a table or equation that follows. A number like `[17]` can appear as text in that preview and become a link once Scorro sees the bibliography. Use the complete document for citation targets and source ranges.

## Change the text

Use `open` with a fresh revision on 0.1.0. The source build on `main` also supports [incremental updates](/updates/) to keep unaffected blocks mounted while paragraphs, headings, lists or tables change.

## Reuse a document on main

The [source build](https://github.com/mostlyheath/sidelit/tree/main/packages/engine) lets two readers share one immutable document. The downloadable 0.1.0 package still requires Markdown input on each open.

```js
const model = await reader.open(input);
await secondReader.open(model);
```

Supply the original result of `open`, `loadDocument` or `parseDocument` from the same instance of Scorro. Each reader draws its own page and handles links independently. The second open skips parsing and the preview. Scorro rejects previews and copied or serialized models before replacing the current document. Release the model when you finish with its text.

## Cancellation and teardown

```js
async function show(input, signal) {
  try {
    return await reader.open(input, signal);
  } catch (error) {
    if (error.name !== "AbortError") throw error;
  }
}
```

Pass an AbortController’s signal to cancel pending work. Opening a replacement cancels the previous pending open. Guard asynchronous file reads in your own code too. An old read that finishes late can otherwise start a new open.

Call `close()` when clearing the current document. Call `dispose()` on unmount. Release references to old models, anchors and selections when closing private content.

## Content and links

Scorro displays raw HTML as text. It can render Markdown tables, math, footnotes and supported diagrams. Images show descriptions by default. A low-level host can authorize [local figures](/render/#local-figures). Without a link handler, links appear as text. See [navigation](/navigation/) to opt in.

## Code highlighting from source

The [source build](/updates/#build-from-source) can color fenced code as it approaches the viewport. Put a language such as `rust`, `ts` or `python` after the opening backticks. Ship the generated grammar chunks with your app for offline use. The reader keeps the original text available for search and copying.

Unknown languages, blocks over 32,768 UTF-16 units and browsers without the required highlighting APIs fall back to plain text. Mermaid fences still render as diagrams.
