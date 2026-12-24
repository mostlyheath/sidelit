# Scorro for bb

Build from the Sidelit checkout using the [host guide](../scorro/README.md). This plugin includes a file opener and an agent skill. Its sandboxed reader receives one saved snapshot through bb's file API. Line targets, unsupported files and unavailable locations use bb's preview. Use **Refresh document** to reread ordinary Markdown without replacing the frame. The adapter checks the selected host, root and path before and after each read. PDFs and private tmpfs snapshots require reopening. There is no local server, separate editor or Sidelit installation.
