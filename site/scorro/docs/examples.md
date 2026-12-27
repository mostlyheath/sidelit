Move a highlighted sentence between revisions, then try the same reader in a browser, React component or server script.

## Follow a passage

Insert a paragraph above the highlight. Scorro checks the original quote and its context to find the same passage. Delete the quote to see how the reader handles a missing match.

```widget
passage
```

The live demo uses [incremental updates](/updates/) from the source build. The downloadable projects below use 0.1.0. Read about [passage anchors](/anchors/) to handle changes that need review.

## Keep a table selection

Select **Harbour**, then add a station above it. Watch the source offset change as the selected cell moves down. Remove the station to move it back.

```widget
rows
```

This example uses the [source build](/updates/#keep-a-selection-in-a-list-or-table). Offsets count UTF-16 units from the start of the Markdown.

## Stream a code sample

The first chunk ends halfway through a word. Choose **Append chunk** to finish the word, add a second line and finally close the code fence. Watch the Find count as each revision arrives.

```widget
stream
```

[Use an async iterable](/updates/#stream-markdown) to connect the same reader to an application that produces Markdown.

## Run an example

Choose a project to see its install command and entry point. The browser examples use Vite. The server example runs without a DOM.

```widget
examples
```

[Download all four projects](/downloads/scorro-examples-0.1.0.zip) · [Setup instructions](/quickstart/) · [Checksums](/downloads/SHA256SUMS.txt)
