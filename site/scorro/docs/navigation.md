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
