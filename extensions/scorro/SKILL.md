---
name: scorro
description: Open a saved Markdown document for the person to read inside their current bb, Tern or Rex pane.
---

Run this skill directory's `open.py` with the quoted path to the requested Markdown file. In a nested session use `--host bb`, `--host tern` or `--host rex` for the application the person named. Use the direct path to the saved file. Never paste the document into chat or type into an existing pane.

In bb, the user chooses Scorro as the Markdown file opener. If they see the built-in preview, explain **Open with → Scorro** or the Markdown default in **Settings → Files → File openers**. In Tern use a local pane. In Rex the terminal reader supports `/` for Find and `q` to close.

Report the handoff as a request only. If it fails, keep the person in their application and explain the relevant setup in the accompanying README.
