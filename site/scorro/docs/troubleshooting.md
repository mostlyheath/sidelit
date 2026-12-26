Start with the smallest working example, then compare the failing document, host layout and network requests. Use a synthetic sample when reporting an issue.

## Installation fails

Use the [versioned archive URLs](/downloads/) and pnpm 10. If a project still points to GitHub Pages, replace the dependency URL and run `pnpm install` to update the lockfile. A local archive still needs its dependencies in your cache or registry. Extract the examples outside an existing workspace.

## The reader is blank

1. Inspect the host before calling `createReader`. Remove any child nodes, including whitespace, and give it a measurable height.
2. Import the correct package’s `page.css`. Check computed styles on the scroll container.
3. Serve the Vite build over HTTP or HTTPS. Confirm that worker requests return JavaScript and the site allows same-origin module workers.
4. Catch the rejection from `open()`. Check the ID, revision and input length against the [limits](/reader/#identity-and-limits).

## Links or highlights do nothing

Supply `onLink` and check for `block !== undefined` before following a local link. For highlights, wait for readiness and capture a single block while the selection is still active. Use `inspectAnchor` to examine resolution reasons. Never silently attach an ambiguous match.

## Search misses text

Check `truncated` and `tooLong`. Search the visible text in a single block and leave out Markdown formatting characters. Use `matchSourceText` for a literal range in the original input. Discard results belonging to an earlier revision.

## PDF text is missing

Confirm the PDF stylesheet loaded. Try a document with a known text layer. Some PDFs contain only scanned images. For a blank canvas, check the one-based page number, positive host width and file size. Dispose old frames on replacement.

## Report a problem

[Open an issue](https://github.com/mostlyheath/sidelit/issues) with the package version, browser, build tool, steps to reproduce and expected result. Leave out private files, paths, saved anchors and request credentials.
