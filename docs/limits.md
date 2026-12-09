# Limits and Mermaid

[Guide](user-guide.md) · [Overview](../README.md)

Sizes, counts, and things Sidelit does not do.

## Mermaid diagrams

Fenced `mermaid` blocks draw offline with [Pele](https://github.com/obsidianmd/pele) inside the rich editor and in MDX previews, and their source stays unchanged. In the rich editor, Pele runs in the app's main window with links and images off, and its output is sanitized.

- Use the block's toggle to switch between the diagram and its code. A failed diagram shows an error, and the surrounding prose stays visible.
- A diagram is drawn as wide as the text. **Expand**, which shows over its bottom right corner when you point at it or reach it with Tab, opens it over the whole window. It opens with the whole diagram in view, up to twice its size.
  - **Zoom:** the − and + buttons or the `-` and `+` keys, a pinch, or Control- or Command-scroll, which zoom about the pointer, from 10% to 800%. **Fit** (`0`) shows the whole diagram again, and **Actual size** (`1`) the size its text has in the document.
  - **Pan:** scroll, drag, or the arrow keys.
  - **Close:** Escape or the × button.
  - It shows the diagram as it was when you opened it, and changes nothing in the document. It is in Read and Edit; a diagram in an MDX preview has no Expand yet.
- Diagrams follow the theme. Links, external images, custom icons, and math renderers are not enabled.
- Each diagram is limited to 20,000 source characters, 500 flowchart edges, and 1,000,000 SVG characters. These bounds are not a CPU time limit, so an extremely complex diagram can stall the whole window. MDX previews also render at most 32 diagrams per page.
- Pele uses its own layout; it does not promise the same appearance as Mermaid.js.

Try [samples/Diagrams.md](../samples/Diagrams.md).

## Known limits

- Undo/Redo use the current editor's own history, including rendered code blocks and the editable Compare pane. The native Edit menu and keyboard shortcuts use the same route. Search fields keep their own text history; read-only comparison panes cannot undo the draft. History is editor-local: rich history resets on tab/mode remount, and a disk reload clears either editor's history. Monaco retains its model history until a rich edit or disk reload resets it. There is no cross-mode undo contract or recovered undo history.
- Files and local images are limited to 16 MiB. A file that is not Markdown, HTML, or MDX opens only if it is UTF-8, and only read only in Source. A Markdown document over 256 KiB opens in Source; Read draws it on request, and Edit is off; the limit applies when Edit is chosen, so a page being edited stays in Edit as it grows. Over 512 KiB, Read is off too, and a page shown rendered goes to Source. In Source over 256 KiB, change marks and the outline read lines rather than Markdown: a rewritten line is marked even when it means the same, and the outline lists only `#` headings outside code fences, with their inline marks as written. Two changes far apart in a large document are marked as one, because a comparison between them is bounded. Quick Open is limited to 200 matches, 50,000 entries, depth 64, and a two-second traversal budget. Hard links are not deduplicated. Atomic replacement preserves basic permissions, not all extended metadata or hard-link relationships.
- Standalone MDX supports local components and expressions, but not imports, JSX supplied by an external application, dynamic asset expressions, framework routing, or module loading. Use a development server for these. Static HTML module imports, remote assets, fetch, and nested frames are intentionally restricted; use a server for ordinary application development.
- WebKit can redact HTML runtime error details in an opaque-origin frame. Sidelit reports that a page script failed; use the project development server for fuller debugging. MDX compilation errors retain the compiler's explanation.
- Development-server inspection requires a small page-side bridge; Sidelit does not inject JavaScript into arbitrary remote applications. The bridge is intentionally limited to selection/element context, shortcuts and bounded scroll restoration, and does not expose native commands. Remote page scripts and dependencies remain the responsibility of the development server.
- Markdown images are local PNG, JPEG, GIF, WebP, and SVG files; an SVG draws as an image only, so its scripts, links, and external references do nothing, and a `.svg` file that is not an SVG document shows its description. Static HTML/MDX support SVG as inert image data, not embedded SVG documents with privileges. Remote static-preview assets are blocked. Workspace restoration requires recovery to be enabled. Windows bridge support is not implemented (Unix sockets/permissions).
- Export as HTML writes at most 16 MiB, the same as the largest file Sidelit reads, and refuses a larger page rather than leave part of it out, stopping as soon as the images it has read pass that. Most of that is images, which go in as base64 (a third larger than the files). The page's fonts go in as their Latin subsets, about 175 KB of base64; KaTeX's only when the page has math, and only the ones it uses. Text in other scripts falls back to the reader's system fonts. The text size is 16px whatever the window's. A disclosure exports as open or closed as the reader left it; the file's reader can open it. Export and Print draw the page again in a copy of the reader out of sight, which can take a few seconds for a large page. Printing runs through the system's print panel, which has been tested only in Chromium's print emulation, not in WKWebView.
- macOS signing/notarization, Linux packaging, screen-reader use, narrow-window layouts, and native dialog edge cases need more coverage.
