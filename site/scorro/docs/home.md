Scorro is a reading engine for Markdown and PDF. Embed a reader in your app, show the first paragraphs while a long document loads, and find a highlighted passage again after an edit.

## Choose a starting point

- **[Read Markdown in the browser](/quickstart/)** — Mount a reader with a few lines of JavaScript. Try headings, math and a local link.
- **[Read a report in bb](/bb/)** — Open a saved file beside a conversation and keep searching as the report changes.
- **[Update an open document from source](/updates/)** — [Step through a code stream](/examples/#stream-a-code-sample) and watch Find pick up a word split across chunks.
- **[Keep a highlight across edits](/anchors/)** — Save a selection, reopen a revision and check whether the quote moved.
- **[Display a PDF](/pdf/)** — Give someone a local file picker and a page with selectable text.
- **[Parse on the server](/node/)** — Extract an outline or locate a passage without a browser.

## How Scorro works

```widget
layers
```

For Markdown, you supply the source text, a document ID and a revision. Scorro draws blocks as they become available. With the source build you can [jump to a search result while the page is still drawing](/navigation/#search-during-opening). Once the document is ready you can capture a selection.

A note can survive a layout change because Scorro records the selected words and where they came from in the source. [Try inserting a paragraph](/examples/) above a highlight. Then remove the quote and watch what happens to the note.

The PDF package uses PDF.js to draw pages from an authorized file. You can use either package independently. Passage anchors work with Markdown. [Explore both paths in the architecture guide](/architecture/).

## What your app owns

Your app picks files, decides which links to follow and stores reading positions and notes. Scorro runs locally. It needs no account or document service. The [playground](/playground/) lets you try the reader with a sample or your own file. Save any work you need elsewhere before leaving the playground.

## Versions and license

Start with the [0.1.0 downloads](/downloads/) for the quickstart and four example projects. Both TypeScript packages ship as MIT-licensed ES modules with experimental APIs. The interactive demos and playground use a newer build from the repository. [Compare the available features](/downloads/#which-build-do-i-need) before copying a source-only example.

Looking for an app to read in? See [Scorro in Sidelit and other apps](/architecture/#where-you-can-read).
