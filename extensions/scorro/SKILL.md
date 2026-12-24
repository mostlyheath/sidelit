---
name: scorro
description: Open a saved Markdown document or PDF for the person to read inside their current bb, Tern or Rex pane.
---

Run this skill directory's `open.py` with the quoted path to the requested file. In a nested session use `--host bb`, `--host tern` or `--host rex` for the application the person named. Use the direct path to the saved file. Never paste the document into chat or type into an existing pane.

In bb, the user chooses Scorro as the Markdown and PDF file opener. If they see the built-in preview, explain **Open with → Scorro** or the file default in **Settings → Files → File openers**. In Tern run on the machine that holds the file, inside its connected Tern pane. In Rex the Markdown-only terminal reader supports `/` for Find and `q` to close.

For an explicit Sidelit Host read, add `--via sidelit` in Tern or bb. Use a direct .md, .markdown or .pdf file inside the served root. The bb route requires Linux and briefly stages the snapshot in private tmpfs. After denial or an uncertain result, never switch routes or retry automatically.

For an explicitly requested refreshable Markdown session in Tern, use `--host tern --via sidelit --session` with one to 16 explicit, distinct .md or .markdown paths. Include only files requested by the person. The active file gets change notices and needs manual refresh. The foreground launcher must stay running and expires after ten minutes. Ordinary bb Markdown opens support manual refresh. Staged bb snapshots are one-shot. For an explicitly requested Sidelit Host session in bb with Scorro already configured as the Markdown opener, use `--host bb --via sidelit --session` with one .md or .markdown file. Never print or share the temporary ticket.

Tern chooses PDF delivery automatically. Leave `--delivery auto` in place unless the person requests `snapshot` or `ranges`. A visible first page can precede completion. Allow the launcher to finish.

Report the handoff as a request only. If it fails, keep the person in their application and explain the relevant setup in the accompanying README.
