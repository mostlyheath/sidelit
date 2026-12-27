An anchor records the selected words and evidence from the original Markdown. Use it to decide whether a note still belongs beside the same passage.

## Follow a passage

Try **Add text** and **Add heading**. Both edits move the same words down two lines. A new heading also changes the context, so Scorro asks your app to check the match. Source lines start at 1 and block indices start at 0.

```widget
revisions
```

## Capture a selection

Read the selection while it’s active, before a toolbar or dialog takes focus. For a quick test in an open reader, select a word and run the following in your app.

```js
const anchor = reader.selection();
if (anchor) {
  const record = JSON.stringify(anchor);
  // Store the record alongside the note in private storage.
}
```

Capture requires a verifiable selection inside one block. A selection inside an equation can capture the whole equation. Empty or unsupported selections return undefined. Anchors contain the quote, surrounding text and source. Treat them as private document content.

## Reopen after an edit

```js
import { readAnchor } from "@sidelit/scorro";

async function revisit(reader, next, record) {
  const decoded = readAnchor(JSON.parse(record));
  if (decoded.status !== "ok") return decoded;
  await reader.open(next);
  return reader.revealAnchor(decoded.anchor);
}
```

Use a new revision and the original ID. Handle malformed JSON at the storage boundary. Preserve original records, including unrecognized fields and unsupported versions. The anchor schema version is independent of the package version.

## Handle the result

| Status | What to do |
| --- | --- |
| `unchanged` | Show the note at the verified match. |
| `moved` | Follow the verified match at its new offsets. |
| `modified` | Offer the candidate for review. Keep the original quote. |
| `ambiguous` | Ask the reader to choose the passage again. |
| `missing` | Keep the note accessible without a highlight. |
| `unavailable` | Check the document ID and wait for the full model. |
| `unsupported` | Preserve the record for a compatible reader. |

Only the first two outcomes cause `revealAnchor` to scroll. [Move and remove a quote in the demo](/examples/) or [run the same idea in Node](/node/).

## Review many notes

Use `resolveAnchors(document, anchors)` for an ordered result per input. For a particular note, `inspectAnchor(document, anchor)` supplies a resolution, reasons and up to two verified candidate locations. Compare candidates against the original evidence. Ask for an explicit choice before replacing a stored anchor.
