# Review, find, and math in detail

[Guide](user-guide.md) · [Overview](../README.md)

How changed passages are marked, how to give an agent your verdict, how to find your way around a workspace, and how math, alerts, footnotes, and HTML in Markdown are drawn.

## Reviewing changes

When a file changes on disk, such as after Pi edits it, a bar below the document counts the passages changed since you last reviewed it.

- In the rich editor, changed blocks get a bar in the margin, changed words are highlighted, and removed passages appear struck through. Source and MDX mark whole lines. An HTML page has no marks, so **Next** switches it to Source.
- The up and down arrows (**Previous change** and **Next change**; ⇧F8 and F8, or ⌃⌘↑ and ⌃⌘↓ on a keyboard without function keys) step through the changes.
- **Revert this** puts one passage back in your draft and **Undo revert** takes that back. Nothing is written until you save.
- **More** holds **Compare**, which shows both versions side by side, and **All unreviewed** when it applies. **Mark reviewed** clears the marks; it does not change the file.
- Your own saved edits stay marked too, until you mark them reviewed.
- Marks are saved on this computer, so they come back when you reopen the document, even after a restart. That keeps a private copy of the version you last reviewed until you choose **Mark reviewed**. Files over 2 MiB are not saved, and saved marks expire after 90 days or once 200 documents have them. A comparison started from **Changed** is not saved.
- **Tools → Compare with Commit…** marks what changed since any branch, tag, or commit, such as `main`, `v0.8.0`, or `HEAD~3`. It reads Git directly and never runs Git programs or writes anything. If the document already has marks, choose **Mark reviewed** first; a comparison never replaces marks you have not reviewed. Like a comparison from **Changed**, it is not saved.
- Rewritten syntax that reads the same is not marked: `-` and `*` bullets, `_` and `*` emphasis, heading styles, table padding, fence characters, and reference links turned into inline links. So Pi changing only those shows no bar, and neither does a first rich edit's rewriting. Git and **Compare** still see the bytes. Files over about 2 MiB, MDX, and HTML compare by line.

## Reviews for an agent

`sidelit review [--from NAME] [--timeout SECONDS] [--json] -- PATH` hands a Markdown file over and waits until you give one verdict on it, then prints the verdict and exits. It is how an agent asks "is this plan right?" and waits for the answer without anything being typed into its terminal. The same command works on a Mac and on a machine with the Sidelit host; there it reaches the Sidelit app connected to that machine.

- **Who and where.** The bar names who waits as the agent named itself with `--from` (up to 40 characters), or "An agent", and the machine when it is another one.
- **Notes.** While a review waits, a selection in that document offers **Note**, in a document on another machine too. A note keeps the passage as it was when you chose Note, even if the file changes later; the agent gets at most 600 characters of it, cut with an ellipsis. A note on the whole document has no passage. Up to 100 notes of up to 2,000 characters each.
- **What the agent gets.** For **Approve**, `# Review: approved`; for **Send back with notes**, `# Review: changes requested`, then each note under its quoted passage, and a line saying the quotes are from the document it handed over. Sidelit writes that text, not the window, and refuses to send more than 64 KiB: shorten the notes and send again.
- **No verdict.** **Dismiss**, closing the tab, Quit, Install & Restart, and Reload Window on the error screen all end the review with no verdict, after asking once where there is a question. The agent's command exits 1 and says why; agents are told that no verdict is never approval. A newer review of the same document replaces the older, whose command gets no verdict; your notes carry over.
- **More than one Sidelit.** When more than one Sidelit is connected to the agent's machine, each gets the review. The first verdict is the one the agent gets, and the others' bars say it was given elsewhere. Dismissing it in one leaves it waiting in the others.
- **When the agent goes.** If its command times out (an hour by default) or is stopped, or the connection to its machine is lost, the bar says it is no longer waiting and nothing can be sent.
- **Claude Code's plans.** `sidelit setup --claude-hook` (or **Turn On** under **Claude Code plans** in **Tools → Set Up Agents…**; on a machine with the host, `sidelit-host setup --claude-hook`) adds one entry to Claude Code's `settings.json` (in `CLAUDE_CONFIG_DIR`, or `~/.claude`): a `PermissionRequest` hook for `ExitPlanMode` that runs `sidelit hook claude-code`, with a timeout of 86,400 seconds. When Claude Code asks you to approve a plan, the hook reviews it as `sidelit review --from 'Claude Code'` would, waiting up to 86,340 seconds, a minute less than Claude Code waits for it. It reviews the plan file Claude Code names when that file holds exactly the plan Claude Code passed; otherwise it writes the plan to a private file in your cache folder (`~/Library/Caches/Sidelit/plans` on a Mac, `~/.cache/sidelit/plans` elsewhere), which it removes when the review ends or the hook is stopped; a copy left by a hook killed outright is removed by a later run once it is more than 25 hours old. **Approve** answers Claude Code's question with yes, passing the plan on unchanged. **Send back with notes** answers no, with the review as the reason, so Claude Code revises the plan. Anything else (no verdict of any kind, an error, input it does not understand) answers nothing, and Claude Code asks you in its terminal. While the review waits, Claude Code waits too. Setup keeps every other setting, leaves a file it cannot read as plain JSON (or a link) alone and says so, adds nothing when another `PermissionRequest` hook could answer `ExitPlanMode` (one with no matcher, `*`, a pattern, or `ExitPlanMode` among its names), since that hook could allow a plan whatever you do in Sidelit, and `--remove` takes out only its own entry. Lines it adds end as the file's do. Removing gives back the file byte for byte when nothing else changed in it since, except that an empty `hooks` or `PermissionRequest` you had before goes with the entry; every other key and value stays. The file is replaced by a new one, as editors do: its mode is kept, but it is then owned by you, and extended attributes and ACLs on it are not kept. `sidelit doctor` says whether it is on. Sidelit started from the Dock or Finder does not see a shell's `CLAUDE_CONFIG_DIR`, so **Set Up Agents** always changes `~/.claude/settings.json`, and names that file in full. If you start Claude Code with `CLAUDE_CONFIG_DIR` set, turn the hook on with `sidelit setup --claude-hook` in that shell, which changes the `settings.json` there.
- **Pi's tool.** Sidelit's Pi extension gives Pi a tool, `sidelit_review`, with a path and an optional short label. It runs `sidelit review --from 'Pi' --json` (or `Pi: LABEL`) with Pi's stop signal, so stopping Pi withdraws the review. Pi gets the review's text, or a sentence saying there was no verdict, that no verdict is not approval, and to ask you.
- **Bounds.** At most 20 reviews wait in a window; a further one is refused at once. A review is never kept for later: with no Sidelit app connected, the command ends at once.
- **Privacy.** Notes are in memory only, and the verdict travels only over a private socket on this Mac or the host's connection. Neither is written to disk, the error log, or Copy Diagnostics.

## Finding your way around

The sidebar has three views, and a Requests tab once you have sent a request in this session:

- **Files** is the folder tree. If the folder is in a Git repository, documents show `M` for changed or `A` for new since the last commit, and folders holding changes get a dot.
- **Outline** lists the current document's headings. Choose one to go there.
- **Changed** lists documents changed since the last commit. Opening one from here marks what differs from that commit. Deleted documents are not listed.

Links open other documents in tabs and follow heading anchors, so `other.md#setup` and `#setup` both work, using GitHub's anchor rules.

**Tools → Check Links…** lists local links in the current document that point at a missing file or a missing heading, including unsaved changes. Choose one to go to it. Web and email links are not opened or checked, and links outside the folders Sidelit may read are reported as not checked rather than looked up.

**Tools → Search in Files…** (`Cmd/Ctrl+Shift+F`, or **Contents** in Quick Open) finds text inside the workspace's Markdown, HTML, and MDX files, ignoring case. Choose a result to open the document at that text. It shows up to 200 matching lines, 20 per file, skips files over 2 MiB and folders like `node_modules`, and says when results are limited.

An agent or script can point you at a passage with `sidelit --find "some text" path/to/file.md`. It opens the file and marks the first match, ignoring case if there is no exact match. A match must sit within one paragraph or block. If nothing matches, Sidelit says so.

Adding `--note`, or several `--find`s, starts a walkthrough: the bar below the document shows each stop's note, with the arrows (**Previous stop**, **Next stop**; ⇧F9 and F9, or ⌃⌘← and ⌃⌘→ on a keyboard without function keys), and **Done**. `--then` adds stops to the current walkthrough, including from another document, without moving you. A request holds up to 20 stops, and a walkthrough up to 50. A new walkthrough replaces the old one, and a walkthrough is not saved across restarts. Notes are shown as plain text.

⌘F opens Find in the rich editor. It ignores case and finds text across bold and italics. Enter or ⌘G goes to the next match, ⇧Enter or ⇧⌘G to the previous, and Esc closes it. Selected text fills the field. It also searches code blocks, which it outlines. Find does not see drawn math or the text of an HTML block; it sees text between inline tags such as `<kbd>`, and text inside a closed `<details>`, which it opens. It stops counting at 1,000. Source has its own ⌘F. An HTML preview has no Find, so use Source.

A failure is shown as a plain sentence and what to do next, with the system's own text under **Details**. Something that is not a failure, such as a missed `--find` or a copy saved while your draft was kept, appears as a quiet notice, not an error. Messages float above the status bar; when several wait, the bar says how many, steps through them with **Previous** and **Next**, and has **Dismiss** and **Dismiss all**.

Changes, a walkthrough, and Find share one bar below the document, with one pair of up and down arrows (named Previous change, Next match, and so on, for a screen reader). Bars that arrive and go (these, a conflict, and the status bar) sit at the bottom edge of the pane, so the top of the document does not move when one appears; the pane gets shorter from the bottom, and Find and walkthroughs scroll their match clear of the bars. The preview bar of an HTML, MDX, or server page stays at the top; its **Details** button opens width and height, and for HTML what trusting a page allows. When more than one is active, a switch at the left of the bar says which one the buttons step; F8 and F9 still step Changes and the walkthrough, and ⌘G and Enter in the field still step Find, and each selects what it stepped. The arrows are off when there is no other change, stop, or match. When a file differs from your draft, a conflict bar sits above the others with **Compare** (the main action), **Reload from Disk**, and **Save Copy**; it reads Conflict, Changed on disk, or File unavailable, the same as the mark. The update notice, the frontmatter note, and the reason a page is held in Source appear in the status bar at the bottom.

## Math

While reading Markdown, `$E=mc^2$`, `$$x+y$$`, and paragraphs that are only `$$ … $$` are drawn as math. Edit shows the source again, and the file never changes. Money and shell variables such as `$5` and `$HOME` stay text, because an opening `$` cannot be followed by a space or digit and a closing `$` cannot be preceded by a space or followed by a letter or digit. Math is drawn from the Markdown source, so `\{`, `\\`, and `\,` work, and `\$x\$` stays text. Text like `$HOME$` still looks like math and is drawn as it. Markdown formatting inside math, such as `$a*b*c$`, is read as emphasis first, so that math stays text.

## Alerts and footnotes

While reading Markdown, a quote whose first line is only `[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, or `[!CAUTION]`, in any case, is drawn as a GitHub alert: the marker is replaced by the kind's word and icon. A quote with more on the marker's line, an unknown kind, the marker after other text, nothing after the marker, or one inside a list or another quote, stays a plain quote, as on GitHub.

A footnote reference `[^label]` is drawn as a small raised number. Notes are numbered in the order they are first referred to, not by their labels. Select a number to go to its note; the arrow beside a note's number goes back to the first reference to it. A note stays where it stands in the file. A note nothing refers to keeps its label and has no number, and `[^label]` with no note stays as written, in a quieter color.

Edit shows the marker again, so it can be changed there, and shows each footnote by its label instead of a number; the rich editor cannot change a label, so change one in Source. Drawing never changes the file. Find does not see a hidden marker.

## HTML in Markdown

Agents often put a little HTML in Markdown. While reading, the safe part of it is drawn and its tags are hidden:

- `<kbd>`, `<sub>`, `<sup>`, `<mark>`, `<u>`, `<ins>`, `<del>`, `<s>`, `<small>`, `<b>`, `<i>`, `<em>`, `<strong>`, and `<code>`, when the opening and closing tag are written without attributes in the same paragraph, and `<br>` as a line break. `<kbd>` looks like a key and `<mark>` like a highlight.
- `<details>` with a `<summary>`, standing as blocks around Markdown, as a disclosure: select the summary, or press Enter or Space on it, to show or hide what it holds. `<details open>` starts open. Which ones are open is yours, kept while the document is open and when it is read again from disk, and never written to the file. Find looks inside a closed one and opens it at the current match, and so does going to a change inside one.
- `<div align="center">` around Markdown blocks centers them.
- An HTML block complete in itself, such as a `<table>`, a `<p align="center">` with an image and links, or a `<dl>`, is drawn from a cleaned copy: only a short list of tags is kept, with only `align`, `colspan`, `rowspan`, `start`, `open`, `title`, and, for links and images, the address, `alt`, `width`, and `height`. A link opens as a Markdown link does. An image loads as a Markdown image does, so only local PNG, JPEG, GIF, WebP, and SVG files in the allowed folders show; a remote image shows its description.

Everything else stays as written: a tag with attributes inside a paragraph, a tag that is not closed or is closed out of order, `<details>` that is never closed, and any block with a tag outside the list, such as a script, a style, a form, a frame, or SVG. A style, class, or id on an allowed tag is left out of the drawing. Text inside an HTML block that is drawn whole cannot be found with Find, as before. Edit shows every tag as text, so it can be changed there, and drawing never changes the file.
