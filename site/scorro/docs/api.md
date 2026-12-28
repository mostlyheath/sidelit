Use @sidelit/scorro for DOM-free operations and @sidelit/scorro/reader for a mounted browser reader. The following reference covers the 0.1.0 archives.

## Document model

```ts
type ScorroInput = { id: string; revision: string; text: string };
type ScorroMatch = { block: number; start: number; end: number };
```

`parseDocument(input)` returns a `ScorroDocument` with the input snapshot, an mdast `root`, an array of `headings` and an optional `partial` flag. Treat the model as immutable. A heading contains `id`, `title`, `depth` and `block`. Blocks index `root.children` from zero, including definitions that may have no visible text.

| Core export | Behavior |
| --- | --- |
| `SCORRO_LIMIT` | Maximum input length, 4,194,304 UTF-16 units. |
| `SCORRO_QUERY_LIMIT` | Maximum trimmed query length, 4,096 units. |
| `plainText(node)` | Projects an mdast node to plain text. |
| `blockText(doc, block)` | Returns the text used for matching in that block. |
| `findMatches(doc, query, limit?)` | Returns matches, `truncated` and optional `tooLong`. Defaults to 1,000 matches. |

Core matches carry no revision. Keep them with their original document. Offsets use half-open UTF-16 ranges within `blockText`. A range from 2 to 5 includes positions 2, 3 and 4.

## Source mapping

`sourceRanges(doc, match)` returns verified `{ start, end }` ranges in the original input, including any leading frontmatter in the coordinate system. It can return several ranges or undefined. Use each range separately to avoid including hidden syntax.

`matchSourceText(doc, range)` maps a literal source hit to visible text within a single run. It returns undefined for hidden syntax, partial documents or unverifiable ranges. [See a round trip](/node/#map-back-to-markdown).

## Anchor functions

| Core export | Result |
| --- | --- |
| `createAnchor(doc, match)` | A version 1 `ScorroAnchor` or undefined. |
| `readAnchor(value)` | Parsed JSON checked as `ok` with anchor, `invalid`, or `unsupported` with version. |
| `resolveAnchor(doc, anchor)` | A [resolution](/anchors/#handle-the-result) with a match, a candidate or status alone. |
| `resolveAnchors(doc, anchors)` | One resolution per anchor in input order. |
| `inspectAnchor(doc, anchor)` | Resolution, reasons and at most two candidates in document order. |

Pass the complete model to resolve an anchor. If no document is available, the resolution functions also accept undefined. An anchor includes the ID, revision, kind, heading path, match, source ranges, quote, repetition flag, surrounding text and source evidence.

## Reader options

`createReader(host, options?)` returns a `ScorroReader`. Use an empty HTMLElement in the current document and import `@sidelit/scorro/page.css`. `prepareReader()` optionally warms up the parser and fonts.

- `label` sets the accessible region name. The default is “Reading pane”.
- `onState(state)` receives `id`, `revision`, `stage`, `drawn` and optional `total`. The counts refer to blocks. See [loading stages](/reader/#progressive-loading).
- `onLink(link)` receives `id`, `revision`, `href`, `label` and optional `block`. The host authorizes navigation.
- `theme`, `font`, `fontSize`, `width` and `lineHeight` use the [appearance options](/appearance/).

## Reader methods

| Member | Contract |
| --- | --- |
| `open(input, signal?)` | Promise of the final document. Replaces the previous open. |
| `document` | Read-only current model. Undefined until ready or after close. |
| `find(query, limit?)` | Like core search, with ID and revision on each match. |
| `goTo(block)` | Jump to a block. Returns success as a boolean. |
| `reveal(match)` | Show a reader match. Returns false for stale identity or invalid bounds. |
| `selection()` | Capture the active selection as an anchor when possible. |
| `revealAnchor(anchor)` | Resolve and scroll only for unchanged or moved text. Returns the resolution. |
| `location()` | A reader place with ID, revision, block and fraction, or undefined. |
| `restore(place)` | Return to a saved position. Returns false for stale identity. |
| `setAppearance(options)` | Apply a partial update. Invalid dimensions throw RangeError. |
| `close()` | Cancel work and release the current revision. |
| `dispose()` | Close and remove the mounted DOM. The instance cannot reopen. |

Building from `main`? You can also [open an existing document](/reader/#reuse-a-document-on-main) in another reader.

For custom surfaces, see [loader and renderer](/render/).

## Source build on main

The [source build](/updates/#build-from-source) adds early navigation, section views and [incremental updates](/updates/). The 0.1.0 archives above predate these features.

The `onState` callback receives an optional `navigable` flag. When true, the reader supports `find`, `reveal`, `goTo`, `revealAnchor`, `location` and `restore`. See [search during opening](/navigation/#search-during-opening). The document and selection APIs still require readiness.

| Method | Contract |
| --- | --- |
| `reader.open(doc, signal?)` | [Reuse a complete model](/reader/#reuse-a-document-on-main) from the same Scorro instance. Each reader owns its own page. |
| `createSectionView(host, doc, options?)` | Import from `@sidelit/scorro/reader`. Mount [one section](/navigation/#read-one-section-at-a-time) of a complete model. Accepts reader options except `onState`, plus an optional starting `block`. |
| `reader.update(input, signal?)` | Returns a promise for the completed revision. Keeps verified unchanged blocks mounted or falls back to `open`. |
| `updateDocument(previous, input)` | Synchronously returns an immutable model. Pass a complete Scorro model and the next full snapshot. |
| `validMatch(doc, match)` | Checks block and text bounds in a complete model. If either ID or revision is present, both must match the document. |
| `matchTarget(doc, match)` | Returns text and local offsets. A match inside a table cell also includes zero-based `cell.row` and `cell.col`. Invalid matches and ranges spanning cells return `undefined`. |

The section view exposes `range` (start inclusive, end exclusive), `find`, `reveal`, `goTo`, `selection` and `dispose`. Search covers the whole model. Selection and browser Find cover the mounted section only.

Import `updateDocument`, `validMatch` and `matchTarget` from `@sidelit/scorro`. Keep the original model with any unbound core match. A range can fit another revision even when it points to different words.
