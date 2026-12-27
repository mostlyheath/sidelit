The core entry point parses Markdown and resolves passages without a browser. Use it for small inputs, indexing jobs and tests.

## Compare revisions

Install the [Markdown package](/downloads/#markdown). Save the example as `main.mjs` and run `node main.mjs`.

```js
@node/main.mjs
```

The result is `moved`. The word “four” now belongs to block 1 because another paragraph was inserted above it. For arbitrary text, check both the match and the anchor before continuing.

## Extract an outline

```js
const outline = second.headings.map(({ id, title, depth, block }) =>
  ({ id, title, depth, block })
);
```

The example contains only paragraphs, so the outline is empty. Add `# Observations` followed by a blank line to the beginning of the input to get a heading at depth 1.

## Map back to Markdown

```js
import { sourceRanges, matchSourceText } from "@sidelit/scorro";

const ranges = sourceRanges(first, match);
if (ranges) {
  for (const range of ranges) {
    const value = first.input.text.slice(range.start, range.end);
    const visible = matchSourceText(first, range);
    console.log(value, visible);
  }
}
```

Run this only with the sample text. A rendered selection may map to several spans separated by hidden markup. Never apply those offsets to normalized or edited text.

## Choose a parser

`parseDocument` is synchronous. Bound the work per request and isolate large parses from latency-sensitive code. In a browser use the [worker loader](/render/) or the [reader](/reader/) to avoid blocking interaction.

For repeated revisions, the source build also provides [`updateDocument`](/updates/#update-without-a-browser). It accepts the last complete model and a new snapshot.
