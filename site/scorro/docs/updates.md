Keep a live preview open while someone edits Markdown. Give Scorro the complete new text and a new revision. It checks which blocks changed and keeps the rest of the page in place when it can.

**Available from source on `main`.** The [0.1.0 downloads](/downloads/) predate `reader.update` and `updateDocument`. Use `reader.open` with that release. [Try a paragraph insertion](/examples/#follow-a-passage) in the live demo.

## Build from source

From a checkout of [Sidelit](https://github.com/mostlyheath/sidelit), run these commands with Node 24 or later and pnpm 10. Install the resulting archive by local path in your app. The filename still says 0.1.0, so keep this build separate from the public archive.

```sh
pnpm install --frozen-lockfile
mkdir -p test-results/local
pnpm --dir packages/engine pack --pack-destination "$PWD/test-results/local"
```

For the [PDF source features](/pdf-api/#range-input-from-source), run `pnpm --dir packages/pdf pack --pack-destination "$PWD/test-results/local"` from the same checkout. Each package works independently.

## Update a browser reader

Start with an empty, sized `main` element as in the [quickstart](/quickstart/). Use one ID for the document and a different revision for every text change, including unsaved changes.

```js
import "@sidelit/scorro/page.css";
import { createReader } from "@sidelit/scorro/reader";

const reader = createReader(document.querySelector("main"));
const id = "field-notes";
await reader.open({ id, revision: "1", text: "# Log\n\nWind rising." });

const current = await reader.update({
  id,
  revision: "2",
  text: "# Log\n\n## Weather\n\nWind rising.",
});
const weather = current.headings.find(h => h.id === "weather");
if (weather) reader.goTo(weather.block);
```

The heading moves the existing paragraph down one block. Refresh your outline from the returned model. Run `reader.find` again for current matches. Old matches and reading places belong to the previous revision. Save a [passage anchor](/anchors/) when you need to find the same words again.

## What stays mounted

A small prose edit can change just the affected characters. Scorro can also insert, replace or remove paragraphs, headings, lists and tables. It updates heading IDs, link destinations and later source positions. A successful in-place update emits one `ready` event.

The structural check accepts isolated regions separated by blank lines. Each side normally allows up to 16 blocks and 8,192 UTF-16 units. [Appending to code](#stream-markdown) has a separate limit. The model can have up to 32,768 top-level blocks. Simple headings and prose can update synchronously. A worker handles richer fragments.

When Scorro cannot verify the boundaries or dependencies, it reopens the document and resets the scroll position. For example, deleting the paragraph between two lists can turn them into one list. Changes to reference definitions and documents with registered local figures also use a full reopen.

## Follow a passage across revisions

Compare **Add text** with **Add heading**. Watch the paragraph’s block index and source line change. The [passage anchor](/anchors/) helps your app decide when to restore the highlight and when to request review.

```widget
revisions
```

## Keep a selection in a list or table

For simple changes inside a tight dash list or a pipe table, Scorro can keep unchanged rows mounted and preserve a selection in a different row. Leave the table header and alignment line intact. The shortcut checks up to 128 physical lines and a table budget of 256 cells including the delimiter line. Richer edits can still use a worker. If duplicate rows make the edit ambiguous, capture a [passage anchor](/anchors/) before updating and check its resolution afterward.

[Try the table example](/examples/#keep-a-table-selection). The selected word moves to a later source offset when you insert a row above it. Always read the new range from the current revision.

## Handle rapid edits

Pass an optional AbortSignal to `reader.update(input, signal)`. While a fragment is parsing, the last complete revision stays interactive. A newer valid update, an open or a close cancels pending work. Ignore `AbortError` and handle other failures. If you read files asynchronously, check the revision before submitting a result that might have arrived late.

## Stream Markdown

[Step through a code sample](/examples/#stream-a-code-sample). A top-level code fence can stay open at the end of the file. The reader can patch a simple backtick or tilde fence within the structural limits above. When appending to an existing final fence, one update can add up to 8,192 UTF-16 units and bring the fence to 32,768 units including delimiters. Longer samples, edits to earlier lines and changes that introduce another block can reopen the page.

Pass an async iterable of decoded strings to this function. Each call starts a new document with its own ID. Await each update so the next chunk cannot cancel the previous revision. For a fast producer, batch tokens into chunks before yielding them.

```js
async function showStream(reader, id, chunks, signal) {
  let text = "";
  let revision = 0;
  for await (const chunk of chunks) {
    signal.throwIfAborted();
    if (!chunk) continue;
    text += chunk;
    const input = { id, revision: String(++revision), text };
    if (revision === 1) await reader.open(input, signal);
    else await reader.update(input, signal);
    const { matches, truncated } = reader.find("Harbour");
    console.log(matches.length, truncated);
  }
}
```

Give the producer the same abort signal so it can stop while waiting for data. Abort the old stream before opening another file. For UTF-8 byte streams, use a streaming decoder such as `TextDecoderStream` to keep characters intact across chunk boundaries. Dispose of the reader when its host is removed.

For an eligible append to the last code block, the source build can keep a selection in the unchanged part of the sample. The reader still scans the changed fence. For longer responses, measure syntax coloring and layout in your application alongside the [model update timings](/benchmarks/#streaming-code).

## Update without a browser

```js
import { parseDocument, updateDocument } from "@sidelit/scorro";

const first = parseDocument({ id: "log", revision: "1", text: "# Log\n\nCalm." });
const next = updateDocument(first, {
  id: "log",
  revision: "2",
  text: "# Log\n\n- Calm\n- Clear",
});
```

Pass the original complete model from the same instance of Scorro. Both models remain usable. The core function runs synchronously, including a full parse if needed. See [update timings](/benchmarks/#updating-an-open-document) for the browser workload.
