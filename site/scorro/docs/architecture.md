Scorro has two independent readers. Your app supplies Markdown text or PDF bytes and decides which files and links someone can open.

```widget
routes
```

## From Markdown to a page

Give the [Markdown reader](/reader/) a document ID, a revision and the source text. The parser turns headings, paragraphs, lists and tables into blocks. The document model keeps each block connected to its position in the original Markdown.

The [renderer](/render/) draws blocks as they arrive. Scorro can show the start of a long report while a worker is still parsing the rest. For short reports, a [source build](/render/#open-short-prose) can sometimes produce a complete model before starting a worker.

## Find a passage again

Imagine highlighting **the river** inside `Follow **the river**.` The asterisks take space in the source but disappear in the reader. Scorro maps the visible selection back to the Markdown so your app can save a [passage anchor](/anchors/).

When the text changes, give the reader a new revision. [Find](/navigation/) searches the current text. An anchor uses the saved words and their surroundings to check whether a passage still belongs to the same context. [Try changing the heading](/anchors/#follow-a-passage).

## From PDF bytes to a page

The [PDF viewer](/pdf/) uses PDF.js to draw each page on a canvas. When a page includes usable text, the viewer overlays a selectable text layer. A scanned page can have an image alone. Markdown passage anchors apply only to the Markdown reader.

## What your app owns

Your app controls access to files, chooses how to handle links and stores notes and reading positions. You can also [parse Markdown on a server](/node/) to extract an outline or resolve anchors without mounting a reader.

## Where you can read

The same engine runs in several apps. Each one decides what happens to your document and notes.

- **[Sidelit for Mac](https://github.com/mostlyheath/sidelit#read-a-paper)** opens Markdown and PDFs. Edit local Markdown in the workspace. Local annotations persist separately from the file. Marks on remote documents last until you close the tab.
- **[Sidelit Reader for iOS](https://github.com/mostlyheath/sidelit/blob/main/docs/ios-progress.md)** is in internal testing. Import Markdown from Files or receive a snapshot from a paired Sidelit Host. Read offline and keep notes with that copy. A revised report arrives as a separate copy. The iOS reader supports Markdown only.
- **[bb](/bb/) and [Tern](https://github.com/mostlyheath/sidelit/blob/main/docs/scorro-remote.md#tern-walkthrough)** open saved Markdown and PDFs beside a conversation. The [Rex terminal reader](https://github.com/mostlyheath/sidelit/tree/main/extensions/scorro) supports Markdown only.
- **[The browser playground](/playground/)** lets you try both formats without installing an app. Copy out anything you want to keep before you leave.
