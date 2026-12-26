# Using Sidelit

[Overview](../README.md) · [Install, and how it works](install-and-how-it-works.md) · [Development](development.md)

This guide follows what you do, in the order you meet it. Rules, limits, and every key are on the pages linked from each part.

## Open a document

Choose **Open a document** on Home to read Markdown or an [original PDF](#read-an-original-pdf). Use **Library** for files and recent reading. Closing the last tab takes you Home.

Markdown opens in Reading View by default. Use **Aa** to adjust the type and page, and **Contents** to revisit sections and marks. For local files, choose **… → Edit** or **… → Source**, then **… → Read** to return. To use the classic workspace, turn off **Settings → General → Open Markdown in Reading View**.

- Use the **File** menu to open a file or folder.
- From a terminal: `sidelit path/to/file.md` or `sidelit path/to/folder`. See [Install, command line, and agent skill](install.md).
- **Quick Open** (Cmd/Ctrl+P) finds a document by file name. **Tools → Search in Files…** (Cmd/Ctrl+Shift+F) finds text inside the workspace.
- The sidebar has Files, Outline, Changed, and Reading. A Requests tab appears after you send a request. Click a file to open it in a tab. Tabs keep their unsaved drafts.
- Right-click (or Control-click) a file or folder in **Files**, or a file in **Changed**, and choose **Reveal in Finder** to show it selected in the Finder. From the keyboard, Shift-F10 on the focused row opens the same menu. A document on another machine has no such menu, since it is not in this Mac's Finder.
- **File → New File…** makes an empty Markdown file. **Save As…** saves a copy and keeps the original draft.
- Any other UTF-8 text file, such as code or configuration, opens read only in **Source**, with highlighting for common languages. Open it with **Open File…**, the `sidelit` command, or a link in a Markdown document (`src/main.rs`, or `src/main.rs#L42` for a line). Read, Edit, Save, Save As, Check Links, and requests are off for it. A change on disk shows at once and is marked. The Files view and Quick Open list only Markdown, HTML, and MDX.

Cmd/Ctrl+K opens the palette: one text field over the actions in the menus. In a preview, click outside the page first, or use the toolbar field. Type words from a name, press Return to run the highlighted row, and Esc to close. An action that does not apply is dimmed, with the reason under it.

**View → Show** has six switches, all off: Status Bar, Request Details, and the toolbar buttons Open File, Dev Server, Inspect, and Notes. In the palette, **Show Everything** turns all six on and **Show Less** turns them off.

More: [Interface in detail](interface.md), [Menus and keys](shortcuts.md).

### When a document arrives

If you have a document or a dev-server page open, a document handed over with `sidelit` opens in the background. A dot marks its tab and the footer briefly names the document. Switch to that tab to see a waiting review or start a walkthrough at its first stop. A new walkthrough replaces the previous one. On the welcome page, the first document opens in front.

### When Sidelit is not in front

When an agent opens a document with `sidelit`, on this Mac or on another machine, and you are working in another app with Sidelit already open, Sidelit does not come forward or take the keyboard. The document opens in a tab in Sidelit's window, where it is, and macOS shows a notification: **A document is ready in Sidelit.**, or **A document from arthur is ready in Sidelit.** for another machine. Requests that come within a moment of each other make one notification, such as **3 documents are ready in Sidelit.** Clicking it is meant to bring Sidelit forward. The notification names no file and shows no text, since a locked screen shows it to anyone. It means the agent asked for the document to be opened, not that anyone has read it.

This holds for a document you open with `sidelit` yourself from a terminal, too: Sidelit cannot tell who ran the command. `sidelit` alone, or with a folder, brings the window forward.

Sidelit comes forward by itself, as it did before 0.12.7, only when no notification can tell you: when you have turned them off or macOS does not allow them, and when Sidelit's window is hidden or minimized. If macOS turns a notification down that Sidelit expected to post, Sidelit comes forward when macOS says so. A document never arrives with nothing to show for it.

The first time, macOS asks whether Sidelit may send notifications. If you say no, Sidelit does not ask again and sends none; you can change it in System Settings → Notifications → Sidelit. To turn them off in Sidelit, uncheck **Sidelit → Notify When a Document Arrives** (also in the ⌘K palette). The choice is kept on this Mac.

## Read Markdown from the clipboard

Copy text, press ⌘K, and choose **Read Markdown from Clipboard**. You can also choose it from **File**.
Each copy opens in its own read-only tab. Use Outline and Find as usual. Pages over 256 KiB or with unsupported Markdown open in Source. The limit is 512 KiB.
Web and email links work. Images show their descriptions. Sidelit keeps no file, reading place, or recovery copy. Close the tab to drop the page.

## Read

Markdown opens in **Read**. The **Read · Edit · Source** switch in the toolbar changes the view. Tables, task lists, images (local PNG, JPEG, GIF, WebP, and SVG files; an SVG draws as a picture only, with its own colors), code, Mermaid diagrams, math, GitHub alerts, footnotes, and a safe part of HTML in Markdown (keys, highlights, line breaks, disclosures, tables, centered blocks) are drawn in place. A diagram is drawn as wide as the text, so a large one is small: point at it and choose **Expand** to open it over the whole window, where you can zoom and pan. HTML and MDX open as a preview. Cmd/Ctrl+F finds text.

A Markdown document over 256 KiB opens in **Source**. Choose **Read** to see it rendered; drawing it can take a few seconds. **Edit** is off for it; change it in Source. A page already in Edit stays in Edit if it grows past 256 KiB. Over 512 KiB, Read is off too.

More: [Review, find, and math](reviewing.md), [Limits and Mermaid](limits.md).

### Retrace a jump

Choose **Go → Back** (⌃⌘←) to return to the place you left, even in another tab. **Go → Forward** (⌃⌘→) takes you to the place you reached. You can also use your mouse’s back and forward buttons over the document.

Sidelit remembers up to 50 jumps in memory. Following a document link, choosing an Outline heading or a search result, and following a footnote in either direction count. Scrolling, switching tabs, Find, walkthroughs, and documents or pointers sent by an agent leave this history alone. Closing a tab drops its places. A new jump after Back clears Forward.

### Pick up where you stopped

Reopen a document and Sidelit scrolls to your place, even after a restart. Read, Edit, and Source each keep a place. A link to a heading or a `--find` request takes you there first. Sidelit counts blocks (lines in Source), so after edits you may land a little above or below the passage. If the block is gone past the end, you start at the top.

Sidelit keeps places for up to 500 documents privately on this Mac, including code and text files. It keeps the path, positions, times, and a fingerprint of the text you saw. Places on another machine last until you quit.

### New since you read it

Choose **Reading** in the sidebar for one list, newest first. A document counts as read after you spend two seconds with its tab active and Sidelit in front.

- **Unread** means someone handed you a document through the `sidelit` command. This includes documents waiting on another machine. Choose one to open it.
- **Changed** means the file on disk differs from the text you saw. That can include your own unsaved edits. Sidelit can check open tabs and files it has permission to read on this Mac.
- **Read on** gives the last date you read the document. After a restart, Sidelit leaves the file alone until it has access. If it needs permission, choosing the row opens a native question naming the file. Allowing it opens the file and gives access to its folder.

Use the × beside a document to forget it and its place, or **Clear List…** to forget them all. From the keyboard, move between rows with Up and Down, then press Right to reach Forget. Open tabs stay open. Forgetting a document still waiting on another machine hides it here until you quit. It stays on that machine’s waiting list.

### Show me

In **Read**, select a claim in a Markdown document and choose **Show me…**. In another open tab on this Mac, select the lines that support it and choose **Use as evidence**. Both actions are also in ⌘K. Use a code or text file in Source, or another Markdown document. If Sidelit can’t tell which lines you selected in Markdown, select them in Source. **Cancel** or Escape stops pairing.

Back in the report, click the file name to fold or unfold the excerpt. Sidelit keeps whole lines (up to 64 KiB) and shows the first 12. **Matches** means the lines are still there. **Moved** gives their new place. **Changed** keeps the old lines when Sidelit can’t find exactly one match. Choose **Find it again** to replace them. **Closed** means Sidelit stopped checking when you closed the other tab. If the claim can’t be located, look for the excerpt at the end of the report.

**Remove** forgets a pair. Closing the report forgets all its pairs. They stay in memory only. Show me works without an agent. It doesn’t yet support other machines, citations supplied by agents, Markdown links to line ranges, asking an agent about a discrepancy, or checking arithmetic.

## Export and print

- **File → Export as HTML…** saves the page as Read draws it in one `.html` file you can send or open in any browser: tables, code, diagrams, math, alerts, footnotes, the HTML Read draws, and local images inside the file. It is always the light theme at page width. It exports the draft as it stands, from Read, Edit, or Source; nothing is saved to the document. The Save dialog chooses where it goes; it will not replace a document that is open.
- The file runs nothing and loads nothing when opened: no scripts, and a rule inside it that lets the browser show only its own images, fonts, and styles. Web and email links stay links. A link to another file reads as its words, since the other file is not in it. A web image is not fetched; it reads as its description, as in Read. Other alphabets than the Latin one draw in the browser's own font.
- **File → Print…** (Cmd/Ctrl+Shift+P) prints the same page, light, without the window around it, keeping code, table rows, diagrams, and pictures whole on a page where it can.
- Both work for a document on another machine, with its images read from there. They are off for HTML, MDX, code and other text files, and a Markdown document over 512 KiB, with the reason in the command palette. A page whose file, with its images inside, would pass 16 MiB is not exported.

## Edit and save

- **Edit** changes the rendered page. **Source** shows the exact text. Frontmatter, raw HTML, comments, math, alert markers, and footnotes stay unchanged when you edit around them.
- To add a link in **Edit**, select the words, press ⌘K, enter the address, and press Return. Escape cancels. You can also type `[this](https://example.com)`. Pasting an address alone inserts plain text. With no text selected, ⌘K opens the command palette.
- A rich edit can rewrite list markers, whitespace, tables, and fences. Use Source when you need exact syntax.
- The **Save** button shows when there is something to save, or when the file changed on disk. Cmd/Ctrl+S on a clean document does nothing to the file.
- Sidelit re-reads the file before every save and never overwrites a change it has not shown you.
- A sand dot on a tab marks an unsaved change.
- Undo and Redo go on working after you switch to another tab and come back, in Edit and in Source, each with its own steps. They are dropped when the file changes under you, when you edit in the other view, and when you close the tab, so Undo never brings back text you were not looking at.

More: [Document safety, recovery, and boundaries](safety.md).

## Ask an agent about a passage

Select text, or press Cmd/Ctrl+Shift+I and click an element on an HTML, MDX, or server page. Choose one:

| Request | Asks the agent to | Example |
| --- | --- | --- |
| Explain | Answer a question about the selection | "Why does this step need a queue?" |
| Review | Report findings and suggestions | "What failure cases does this plan miss?" |
| Change | Make a specific change to the file | "Add the missing retry path." |

Choose where the request goes in the picker, labelled **To**; with one session that can take it, that one is already chosen. Then press **Send to Pi** (Cmd/Ctrl+Enter). The button names what you chose, and reads **Send** until you choose. Change needs an instruction. Explain and Review do not.

When no agent session running in a folder that holds the document can take the request, the panel says so and offers **Set Up Agents…**, which shows what can be connected.

With **Claude Code requests** turned on in **Tools → Set Up Agents…** (or `sidelit setup --claude-requests`), the picker also lists each Claude Code session on this Mac, in any terminal, whose folder holds the document, as **Claude Code · Claude Code hook**. Nothing is typed: Sidelit's hook in that session hands the request to Claude Code between turns, and while a turn runs Sidelit sends nothing and says so. The request then says **Claude Code's hook took it**, **Claude Code started a turn with it**, and **Turn ended, not checked**, and an Explain's or Review's answer shows under it as **Claude Code's answer**. [Claude Code in any terminal](requests.md#claude-code-in-any-terminal) has the rules, and says how the same works for a document from another machine.

The picker also lists Claude Code or Codex running in a Rex pane whose folder holds the document, as **Claude Code · Rex pane** or **Codex · Rex pane**. Choose one and the button reads **Send to Claude Code**. Nothing is installed in the agent: Sidelit pastes the request into the pane and presses Enter, and only while the agent is idle with nothing typed in its input. If it is working, asking a question, or has text in its input, Sidelit types nothing and says why. The request then says **Typed into the pane**, **A turn started in the pane**, and **Turn ended, not checked**; the answer appears in the pane. [The Rex pane route](requests.md#the-rex-pane-route-claude-code-and-codex) has the rules.

- **Hide** or Esc clears the highlight and keeps the request. The toolbar's **Request** button shows a hollow ring while a draft is unsent.
- **More** holds **Copy as prompt** and **Save as note**.
- After sending, the request shows its state: sending, queued, received, Pi is working on it, or **Turn ended, not checked**. Delivery is not completion. Sidelit has not checked whether the request worked.
- If a session is gone, **Refresh** looks for it again, and **Retry delivery** sends the same request once the session is back. **Show in Rex** focuses its terminal when there is one.
- When Pi's turn for an Explain or Review ends, **Pi's answer** shows under the request: Pi's own words, with their headings, lists, tables, and code drawn, which you can select and copy, beside the passage it is about. Links in an answer show where they point and cannot be clicked. Sidelit has not checked them. It is one reply, read only, with nothing to answer back; ask more with a new request. It is kept on this Mac with the request, until you clear the history. A Change's result is the files it changed; Notes batches, older Pi extensions, and agents in a Rex pane keep their answers where they ran. Claude Code reached through its hook gives its answer the same way, named as Claude Code's.
- Sent requests, with the answers to them, stay in the **Requests** tab after Sidelit restarts: they are kept on this Mac, in one private file, until you choose **Clear History…** (in that tab, or in the command palette). A request from before the restart says so, and Sidelit no longer follows it or asks the agent about it. What is kept is what the tab shows, including requests about documents on another machine; never the unsaved changes that went with a request, and never your recovery data, Notes, Copy Diagnostics, or the log.
- Quit, closing the window, and Install & Restart ask about unsent requests and unsaved note edits: **Save to Notes**, **Discard**, or **Cancel**.
- Explain and Review tell the agent not to edit files. That is an instruction, not a permission boundary. Save your work before a Change: the agent reads the file on disk, not your draft. With **Include my unsaved changes** on, a request also carries a diff of your draft, if it is under 12 KiB.

```mermaid
sequenceDiagram
    actor You
    participant Sidelit
    participant Pi as Pi in Rex
    You->>Sidelit: Open a file and select text or an element
    You->>Sidelit: Choose Explain, Review, or Change
    Sidelit->>Pi: Send context and instruction to chosen session
    Note over Pi: Existing session, follow-up queue if busy
    alt Explain or Review
        Pi-->>You: Answer in the terminal
    else Change
        Pi->>Pi: Re-read source and make the requested edit
        Note over Sidelit: Watch file changes on disk
        Sidelit-->>You: Refresh clean preview, or keep draft and show conflict
    end
    You->>Sidelit: Review the result and continue
```

The sidebar's **Requests** tab lists the requests you sent in this session. An answer shows under its request there too: Pi's, and Claude Code's through its hook. An answer in a Rex pane stays in the pane.

More: [Requests, Notes, and Pi in detail](requests.md).

## Review what changed

When Pi, or anything else, changes a file, the changed passages are marked and a bar at the bottom of the document counts them.

- The up and down arrows step through the changes (F8 and Shift+F8).
- **Revert this** puts one passage back in your draft. Nothing is written until you save.
- **More** holds **Compare**, which shows both versions side by side.
- **Mark reviewed** clears the marks. It does not change the file.
- Marks are saved on this computer and come back after a restart.
- When Pi finishes a turn, Sidelit lists the documents that differ from when you sent the request. They changed during the request, not necessarily because of it.
- **Tools → Compare with Commit…** marks what changed since a branch, tag, or commit.

More: [Review, find, and math](reviewing.md).

## Notes

**Save as note** saves a request on this computer without sending it. Open **Notes** to edit, reveal, or remove notes. Tick notes from one project, choose where they go, and press **Send 3 to Pi**, where 3 is the number ticked. The button names what you chose, and reads **Send 3** until you choose. The notes go to Pi as one message. With Claude Code requests on, the picker also lists Claude Code sessions whose folder holds every ticked note's document, and **Send 3 to Claude Code** gives them to Claude Code through its hook, as the same message; anything it says is in its terminal, and Notes lists what changed when its turn ends. **Check receipt** asks without sending. **Retry batch** sends the same message to Pi again; a batch to Claude Code is never sent again, and **Remove attempted notes** clears one Sidelit cannot confirm.

**More → Copy** puts the selected notes on the clipboard as one prompt. **More → Export** saves them as a new Markdown file.

Notes are saved when you choose **Save as note**, **Save note**, or **Save to Notes**, not while you type. Nothing is sent at startup.

More: [Requests, Notes, and Pi in detail](requests.md).

## Give an agent your verdict

An agent can hand you a Markdown plan or report and wait for your verdict, with `sidelit review -- plan.md`, on this Mac or on a machine with the Sidelit host. Any agent that runs commands can do it: Claude Code, Codex, Pi, or a script. The document opens as a handed-over one does, without taking the screen, and a bar below it says who is waiting, such as **Claude Code on arthur is waiting for your review.**

- Select a passage and choose **Note** to write a note on it. **Notes** on the bar lists them, each under the passage it is on; **Note on the whole document** adds one on no passage. Edit or remove them until you send.
- **Approve** sends your approval without your notes. The saved text you see must match the document handed over. If you have an unsaved draft or a newer version is waiting, read the saved version again. If the file changed, ask the agent to hand the new version over for review.
- **Send back with notes** sends your notes with the passages you selected, even if the file changed. It becomes the primary button when you write a note.
- **Dismiss** sends no verdict. The agent asks you in its own terminal.
- You give one verdict. The bar then says what was sent; **Done** takes it away. If it could not be sent, the bar says so and you choose when to try again.
- The agent gets your verdict as its command's output. Nothing is typed into its terminal.
- Notes are kept only in memory, never in Notes, recovery, or the log. Closing the tab, Quit, and Install & Restart ask once, then send no verdict. If the agent stops waiting or the connection to its machine is lost, the bar says so and nothing is sent.

### Plans from Claude Code and Pi, by themselves

With one Mac, Sidelit, and Claude Code or Pi in any terminal (no Rex, no other machine), an agent's plan can open in Sidelit by itself and your verdict goes straight back:

- **Claude Code.** Choose **Tools → Set Up Agents…** and, under **Claude Code plans**, **Turn On** (or run `sidelit setup --claude-hook`). It is off until you do. From then on, when Claude Code in plan mode asks you to approve its plan, the plan opens in Sidelit, and Claude Code's own question stays in its terminal. A verdict in Sidelit answers that question: **Approve** lets Claude Code go ahead with the plan (if the plan's file was edited while it was open, Approve answers nothing, since Claude Code would carry out the plan it sent, not the one you read), and **Send back with notes** gives Claude Code your notes, and it revises the plan. **Dismiss**, closing the tab, or anything else gives no verdict, and you answer Claude Code's question in its terminal as you always did. Sidelit adds one entry to Claude Code's `settings.json` and keeps everything else in it; **Turn Off** (or `sidelit setup --claude-hook --remove`) takes it out. Sidelit checks only that file's `PermissionRequest` hooks: another hook, a permission rule, a project's or managed settings, or a plugin can still answer Claude Code first, and if that file's `permissions.allow` lists `ExitPlanMode`, Claude Code never asks at all, which Set Up Agents tells you. Sessions started after the change use it. If you start Claude Code with `CLAUDE_CONFIG_DIR` set, run `sidelit setup --claude-hook` in that shell instead: Sidelit started from the Dock or Finder does not see that variable and changes `~/.claude/settings.json`. Notes you write with **Approve** do not reach Claude Code, which has no place for them; to send notes, use **Send back with notes**.
- **Pi.** With Sidelit's Pi extension (step 3 of [Set up](#set-up)), Pi has a tool, `sidelit_review`, that hands you a plan or report and waits. Ask Pi to use it, for example "write the plan to plan.md and get my verdict in Sidelit". Pi gets your verdict as the tool's result; with no verdict, it is told that is not approval and to ask you.

On a machine with only the Sidelit host, the same works through the app connected to it, but only when the plan is in the folder the host serves (your home folder unless you chose another): `sidelit-host setup --claude-hook` turns the hook on there. Claude Code keeps its plans in `~/.claude/plans`, and the hook's own copy of a plan goes in your cache folder (`$XDG_CACHE_HOME/sidelit/plans`, else `~/.cache/sidelit/plans`), so with a host serving another folder, a plan does not open. Only Claude Code and Pi have this; any other agent can run `sidelit review` itself.

More: [Reviews for an agent in detail](reviewing.md#reviews-for-an-agent).

## Preview HTML, MDX, and live pages

- HTML and MDX open in an isolated preview. Page scripts in HTML are off until you trust the page.
- MDX shows its source beside a live render. Imports need a development server.
- **Tools → Dev Server…** opens a running page at a `localhost` address. Sidelit does not start the server. To select elements on it, add `extensions/preview-bridge/sidelit.js` to the project during development and turn on **Enable inspection bridge**.
- Open the project folder first so Sidelit can find the right Pi session.

More: [Requests, Notes, and Pi in detail](requests.md#local-development-servers--project-aware-mdx), [Safety](safety.md).

## When a file changes on disk

- A clean document refreshes, and the changed passages are marked.
- A document with unsaved changes keeps your draft and shows a conflict bar with **Compare**, **Reload from Disk**, and **Save Copy**. Reload asks before it discards your draft.
- In Compare, use an arrow to take a part of the disk text, then **Save Merged**.
- Recovery is on unless you turn it off in **File → Session & Recovery…**: after a crash, Sidelit offers your tabs, drafts, and a request you had not sent. The footer says so once, the first time.
- If part of the window stops working, it says so in its place and offers **Try again**; your drafts and Save are not affected. If the whole window stops working, an error screen lets you save each draft. See [When Sidelit fails](safety.md#when-sidelit-fails).

More: [Document safety, recovery, and boundaries](safety.md).

## Read documents on another machine

The Sidelit host lets Sidelit on your Mac read Markdown that lives on another machine, such as a Linux server where an agent writes its reports, and the code and text files those reports point at. It is one small program, `sidelit-host`, that runs on that machine and serves one folder, your home folder unless you choose another. Sidelit on your Mac starts it when it connects; you do not start it yourself.

In this version you can read those documents but not edit or save them. Markdown (`.md`, `.markdown`) opens as a page, and a code or other text file opens as it does on your Mac, in **Source**, read only and highlighted (see [Code and text files there](#code-and-text-files-there)). HTML and MDX do not open from another machine. Images a document names (PNG, JPEG, GIF, WebP, and SVG, up to 16 MiB) are drawn when they are in the document's own folder or below it, or in a folder you allowed; any other image, and every image from a host too old to serve them, shows a line of text saying where it is. An image is read again when its document is, not when only the image changes.

### Install the host

Install it on the other machine, as your own user. It runs on Linux on x86_64 or arm64, and on Apple Silicon Macs with macOS 15 or later:

```sh
curl -fsSL https://github.com/mostlyheath/sidelit/releases/latest/download/install-host.sh | sh
```

The script prints each thing it does. It installs the host in `~/.local/share/sidelit/host/VERSION`, links `~/.local/bin/sidelit-host` and `~/.local/bin/sidelit` to it, and runs `sidelit-host setup`, which installs the agent skill in `~/.agents/skills/sidelit`, where Codex and Pi find it, and, if Claude Code is set up there (`~/.claude` exists), links it in `~/.claude/skills/sidelit` too. A skill of your own already in either place is kept. It never uses sudo or changes your shell profile. If a `sidelit` or `sidelit-host` it did not make is already in `~/.local/bin`, it says so and stops without changing anything. If `~/.local/bin` is not on your PATH, it prints the full paths to use; on a Mac it usually is not. On a Mac that has the Sidelit app, the app reads that Mac's own documents without a host, and its `sidelit` command is already in `~/.local/bin`, so the script stops there and says so.

It checks the download's SHA-256 against `SHA256SUMS.txt` from the same GitHub release, over HTTPS. The host is not signed yet, so this catches a damaged download, not a changed release.

`sidelit-host doctor` says whether a host is running, whether Sidelit is connected, where the links point, and whether the skill is installed.

You do not start the host. When Sidelit connects and finds none running, it starts one in the background, so no tab for it appears in Rex: it briefly opens a tab to start it, which goes as soon as the host is running. When you connect through Rex, Sidelit uses a session named `sidelit-link` for its port forward. On disconnect or quit, Sidelit stops the forward and tries to remove the empty session if it created it. It leaves existing sessions and sessions with other work in place. The host keeps running after you disconnect or quit Sidelit, so it can keep documents an agent hands over while your Mac is away, until the machine restarts or you stop it. `sidelit-host doctor` says that it runs in the background and gives its process id; `sidelit-host stop` stops it, and Sidelit starts it again the next time it connects. A host from Sidelit 0.12.18 or earlier cannot run in the background, so Sidelit still starts one of those in a `sidelit-host` tab, as before, until you update the host on that machine.

To update, run the same line again. The new version is installed beside the old one and the links switch to it. A host that is already running keeps the old version until it is restarted: run `sidelit-host stop`, and Sidelit starts the new one when it reconnects. To install one version, put it after `sh -s --` (on a Mac, a version after 1.0.3: earlier releases have no Mac host):

```sh
curl -fsSL https://github.com/mostlyheath/sidelit/releases/latest/download/install-host.sh | sh -s -- 1.0.1
```

To remove the host, delete its folder and the two links:

```sh
rm -r ~/.local/share/sidelit/host
rm ~/.local/bin/sidelit-host ~/.local/bin/sidelit
```

If setup installed the skill (doctor says `current` for it), remove its links too; its files are in `~/.local/share/sidelit/integrations`, or on a Mac in `~/Library/Application Support/Sidelit/integrations`:

```sh
rm ~/.agents/skills/sidelit ~/.claude/skills/sidelit
```

### Over Tailscale, for a client that has no Rex

This is for a device that cannot run Rex or SSH, such as a phone, which can reach the machine only over your tailnet. **No Sidelit app uses it yet**, so you do not need it today; it is here so the host is ready when one does. It is off, on each machine, until you turn it on there, and only Linux machines can turn it on for now.

```sh
sidelit-host setup --tailnet          # turn it on; --remove turns it off and forgets every device
sidelit-host stop                     # a host that is running keeps what it started with
sidelit-host serve --detach --listen 127.0.0.1:0   # start it again yourself (Sidelit does too, when it connects)
sidelit-host pair                     # prints a one-time code, and the machine's tailnet name and port
sidelit-host devices                  # lists the paired devices
sidelit-host unpair "My phone"        # removes one, and ends its connection at once
```

With it on, the host also listens on this machine's own Tailscale addresses, never on a LAN or public address. A connection is let in only when Tailscale says it comes from another device signed in as you (not a tagged device, and not one shared in from another tailnet), and then only with the token a device was given when it paired with the code; that token works only from that device. The code is good for 10 minutes and for one device, and five wrong tries void it. A paired device can do what the Sidelit app on your Mac can do through Rex, and no more. Up to 8 devices can be paired. `sidelit-host doctor` says whether it is on, how many devices are paired, and whether the host now running is listening there. The details are in the [host protocol](host-protocol.md#devices-on-the-tailnet).

### A host tab from an earlier Sidelit

Sidelit 0.12.18 and earlier started the host in a tab labelled `sidelit-host`, in a Rex session named `Sidelit`, and closing that tab ended the host. That host keeps working as it is: Sidelit finds a running host wherever it runs, and never touches the session named `Sidelit`, its tabs, or its forwards, since that name reads like a project and you may be working in it. To move to a host in the background, update the host on that machine (run the install line again), then close the old `sidelit-host` tab, or run `sidelit-host stop`. The next time Sidelit connects, it starts the new host in the background. If the session named `Sidelit` is now empty and not yours, you can close it. Since Sidelit no longer tidies that session, a port forward an earlier Sidelit left in it stays until then; closing the session closes any forward left in it.

### Connect and open

Each Sidelit client can connect to several hosts. Rex is optional. With **Settings → General → Connections → Use Rex when available** on, Sidelit discovers Rex machines and agent panes. To use SSH alone, turn that setting off, quit and reopen Sidelit. Your current connections stay open until you quit. New CLI processes use the saved choice immediately.

Sidelit keeps your Rex machine list for later. To reach the same server over SSH, [add it separately](#add-a-machine-over-ssh). Any SSH destination you already approved remains available. Pi’s integration and Claude Code’s hooks work independently. **Show in Rex** and requests sent through a Rex pane require Rex.

Sidelit reaches another machine over SSH, or through Rex. Choose **File → Open on Another Machine…**, also in the ⌘K palette. The dialog lists the machines Rex knows and the ones you added over SSH, each with its state in words; one reached over SSH says **Over SSH**. Choose one and Sidelit connects; the first time, it may take a few seconds while it starts the host there. If something is in the way, the dialog says what and what to do next:

- **No machine is added yet**, which is what someone with no Rex sees: install the host on the server (the line above), then add the server (next section). Rex users see their Rex machines instead; if Rex is installed but Sidelit cannot find it, run `sidelit --version` in a Rex terminal, then **Try Again**.
- **The host is not installed** or **too old**: the dialog shows the install line above with a **Copy** button. Run it on that machine yourself; Sidelit does not run it. If a host was already running there, it keeps its old version until you run `sidelit-host stop`. Then **Try Again**.
- **The host is newer than this Sidelit**: update Sidelit with **Sidelit → Check for Updates…**.
- **Not connected**, with the reason Rex or the host gave, or, over SSH, one of these: Sidelit could not reach the machine over SSH (check that `ssh myserver` works in a terminal); Sidelit never types a password or a passphrase for SSH (add your key to the ssh agent with `ssh-add`, or run `ssh myserver` in a terminal once); or Sidelit never answers SSH's question about the machine's host key (run `ssh myserver` in a terminal once and answer it). Then **Try Again**.

Once connected, the dialog lists the folders and Markdown documents the host serves, starting at its folder. Arrow keys move through the list, Return opens, and Left arrow or Backspace goes up a folder; you can also paste a path. The first time you list a folder, or open a document outside a folder you have allowed, macOS shows a Sidelit confirmation that names the machine and the path. Your answer lasts until Sidelit quits.

An agent on that machine can also open a document for you: it runs `sidelit -- report.md`, as it would on your Mac, and the document opens in a tab with any walkthrough it gave. That means the agent asked for it to be opened, not that anyone approved or reviewed it. If Sidelit is not in front, a notification says **A document from arthur is ready in Sidelit.** (see [When Sidelit is not in front](#when-sidelit-is-not-in-front)).

### Add a machine over SSH

Repeat these steps for each server you want to reach over SSH. If `ssh myserver` works in your terminal without asking you anything, Sidelit can use it.

1. Install the host on the server (the line above).
2. On your Mac choose **File → Open on Another Machine…** and **Add a Machine over SSH…**. Type the machine as you give it to `ssh`: a name such as `myserver`, or `me@myserver`, in letters, digits, dots, dashes, and underscores, up to 64 characters. A port, a key file, or a jump host is not part of that name: put it in your `~/.ssh/config` under a name of your own, as you would for `ssh` itself.
3. Sidelit asks once, in its own dialog, naming the machine and what it will run: `ssh MACHINE`, to start and reach the Sidelit host there. After you say yes it remembers the machine, privately, and lists it with the machines Rex lists, marked **Over SSH**.
4. Choose it, then a document. Sidelit connects (the first time it starts the host there), and the document opens as for any machine.

What Sidelit does, and does not do:

- It runs `/usr/bin/ssh` with your own `~/.ssh/config`, as your terminal does, so your aliases, keys, and jump hosts apply. Nothing you type or open goes into a command but the machine's name, and the host's port number.
- Each time it connects it asks the machine for its host (`sidelit-host listening`), starts one in the background if none answers (`sidelit-host serve --detach`), and runs one `ssh -W` that carries Sidelit's connection to the host's port there. It ends when Sidelit does.
- It never types a password or a passphrase and never answers a question about a host key, so `ssh MACHINE` must work in a terminal without being asked: load your key into the ssh agent (`ssh-add`), or run `ssh MACHINE` once and answer. If it does not, the dialog says which.
- Forwards named in your `~/.ssh/config` for that machine (`LocalForward`, `RemoteForward`, `DynamicForward`) are not used by Sidelit's connection, so it neither takes your ports nor fails when a terminal session of yours holds them.
- The server must allow TCP forwarding, which `sshd` does unless its owner turned it off (`AllowTcpForwarding`). If it did not, the dialog says that this is the server's setting.
- A host from before 0.12.21 is too old to start this way: run the install line there, then `sidelit-host stop`.

Everything else is as for any machine: documents, code and text files, images, documents waiting, reviews, and requests to Pi and Claude Code through the host there. Only the Rex pane route, which types into a Rex terminal, is not offered for a machine added over SSH. If you enable Rex and it lists a machine you added, Sidelit uses Rex for it and the dialog says so. **Forget** beside a machine you added removes it from Sidelit's list and disconnects.

With no machine added over SSH, Sidelit never runs `ssh`.

### Documents waiting

If Sidelit is not connected to that machine when an agent hands a document over, say because your Mac is asleep, the host there keeps the request for you instead, and tells the agent it was kept. Nothing opens by itself, then or later. When Sidelit next connects to that machine, the status footer says how many documents are waiting, such as **3 documents from arthur are waiting**, with **Show** and **Dismiss**. **Show** switches the sidebar to that machine, which lists them under **Waiting**, or, when documents wait on more than one machine, to **All machines**, which lists them all first (see [Which machine the sidebar shows](#which-machine-the-sidebar-shows)); **File → Open on Another Machine…**, at that machine, lists them under **Handed over while Sidelit was away**, newest first, each with its name, its folder, when it was handed over, and whether it has a walkthrough. **Open** beside one, a click on its row, or Return opens it, with its walkthrough; it then leaves the list. **Dismiss** beside one removes it without opening it, and **Dismiss All…**, shown when there are two or more, asks first. While documents are waiting, the folders there are listed only when you choose **List the Folders**. Opening or dismissing one removes it for every Mac connected to that machine. Dismissing the notice in the footer only quiets it: the list stays in the dialog, and the notice comes back only when something new arrives. If Sidelit is not in front when it connects to a machine with documents it has not mentioned before, a notification says how many wait, such as **3 documents are waiting on arthur.**

Waiting means the agent asked; it says nothing about whether anyone has read the document. The host keeps the 200 most recent, each file once, in a private file on that machine (`~/.local/state/sidelit/waiting.json`): which file, when, and the walkthrough the agent gave, never the document's text. If no host is running there at all, nothing is kept and the agent is told so.

Sidelit remembers each machine you connected to, by its Rex name or the name you added it under, and connects again when it starts, without holding anything up. To stop that, open the dialog and choose **Forget** beside the machine; it also disconnects. Documents from it that are open keep what Sidelit last read.

### Which machine the sidebar shows

With only this Mac, nothing here changes: the sidebar's heading is your folder's name, as always, and Sidelit never looks for Rex or runs `ssh`. Once you have connected to another machine, the heading becomes the machine switcher: a mark, the machine, its name, a hint, and a chevron. It shows **This Mac** with your folder's name, or the machine with what waits there, such as **arthur 2 waiting**, or its state in words: **Checking…**, **Connecting…**, **Not reachable**. It goes away again when you forget the last machine.

- The sidebar follows the document: choosing a tab from arthur shows arthur, and a tab from this Mac shows This Mac. Nothing is opened, closed, or moved by switching.
- For a machine, **Files** lists what waits from it (documents handed over while Sidelit was away, and reviews an agent is waiting on), the documents open from it, and the folder there you let Sidelit list in **Open on Another Machine…**, if you did. Choosing a document waiting opens it and takes it off the list, as in the dialog; nothing opens by being listed. **Changed** is for this Mac's folder, so it shows only with This Mac.
- Click the switcher, or press **Control-M**, for the menu: **This Mac** and every machine you use, each with its state and what waits, such as **2 waiting · 1 review**, **Nothing waiting**, or **Not reachable**. A machine that cannot be reached says why under its row, with **Retry**; a host that is missing or too old shows the install line with **Copy Install Line**. Arrow keys move through the rows, Return chooses, and Escape, or Tab past its end, closes it. Once the menu's list holds nine entries or more, **This Mac** among them, it opens on a field to find a machine by name.
- **Sidebar shows → All machines** lists what waits on every machine first, newest first, each with its machine's glyph, then the chosen machine's own lists. **This machine** lists only the chosen one.
- **Tint for arthur** gives the chosen machine a colour of your own, or **None**. It colours that machine's glyph in the switcher and the lists, and a small glyph in its tabs' **on arthur**. It is yours, never a state. Sidelit keeps a tint only for the last eight machines you connected to; for one still connected that is no longer among them, the menu says so in place of the colours.
- The footer's **Show** switches the sidebar to the machine with documents waiting, or to **All machines** when more than one has some, with the first one focused. Choosing a machine in the menu also counts as seeing what waits there, so the notice does not stay over its own list.
- The ⌘K palette lists **Show arthur in the Sidebar** for each machine, and **Machine Menu…**.
- A machine that stops answering says so, and its open documents stay listed under **Open**, showing what Sidelit last read. What waited there stays listed too, greyed, with **Not reachable** beside it, and cannot be opened until the machine answers again, when its list is read afresh.

The tint and the **Sidebar shows** choice are kept on this Mac, beside the list of machines you connected to. The folder there is remembered only until Sidelit quits.

### Read an original PDF

Open the PDF to keep its original figures, equations and layout. Use the page number box to jump to a page, or use Page Up, Page Down, Home and End in the reading pane. Use **+** and **−** to zoom and **0** to fit the width.

Press **⌘F** to find selectable text. Enter moves to the next match and Shift+Enter moves back. Escape closes Find. Scans need an existing text layer. **PDF contents** lists the document’s own outline when available. On narrow screens both tools are under **Document actions**.

PDFs scroll continuously by default. Use a mouse wheel, trackpad or touch to move between pages. In the **…** menu, choose **Single page** to turn pages one at a time or **Continuous scrolling** to scroll through the whole document. The classic workspace has a **Scroll** toggle instead. Sidelit remembers your choice for new PDFs. Other open tabs keep their layout.

Select text on a single page to highlight it or add a private note. Open **Highlights and notes** to bookmark the current page or return to a passage. Local marks stay on this device. For a PDF from another machine the marks last until you close its tab. After following an internal reference, choose **Back to page** or press **Alt+Left** to return.

### Send an original PDF

Connect Sidelit to each machine that holds your papers. On that machine run `sidelit -- paper.pdf` from the paper’s folder. Your client can receive papers from multiple machines at once. The tab shows which machine sent it. If you already have another document open, select the new tab to read it. Switching back to the tab reads the file again from the same machine and remembers your page and zoom.

For papers larger than 1 MiB, pages can appear while the rest of the file arrives. Some papers need most of the file to display the first page. Switching tabs stops the transfer. If the file changes during transfer, Sidelit clears the page. Open it again to read the new version.

The limit is 64 MiB. Both the running host and the desktop need PDF support. The [host installer](install-and-how-it-works.md#update-and-remove) updates the bundled skill. Restart the host after upgrading so it serves the new version.

### What a text document there does

It opens in a normal tab that says **on** and the machine's name; the status footer, which shows for these documents, says it too. It opens in Read. Find, the outline, math, diagrams, appearance, zoom, and copying all work. Source shows the text, read only. Edit is off with the reason **On arthur: read only** (with the machine's name). Sidelit never writes a document there.

Explain, Review, Change, and **Request** work when a Pi session of yours on that machine has the document's folder in its project and has Sidelit's Pi extension loaded: run `sidelit-host setup` there (the install line runs it too), then `/reload` in Pi. The request goes through the Sidelit host to that session, and its receipts, **Delivery uncertain** and **Retry delivery** included, mean what they do on your Mac. The picker lists only that machine's sessions, never one on your Mac; with several, you choose. Claude Code or Codex in a Rex pane on that machine, in a folder that holds the document, is listed too, and needs nothing installed there (not for a machine you added over SSH, which has no Rex pane). Claude Code in any terminal there is listed as **Claude Code on MACHINE · Claude Code hook** once you have run `sidelit-host setup --claude-requests` on that machine yourself and started Claude Code there after that: nothing is typed, Sidelit on your Mac never changes Claude Code's settings there, and the request says what it says for Claude Code on your Mac, with **Claude Code's answer** under an Explain or Review ([Claude Code on another machine](requests.md#claude-code-on-another-machine)). Until one can take it, these are off, with why: no Pi session there holds the document, or the host there is older than this needs, in which case the footer offers **Copy Install Line** to run there, followed by `sidelit-host stop` there, since a host that is running keeps its old version; Sidelit starts the new one when it reconnects. A request about a document there carries no unsaved changes, and cannot be saved as a note. When Pi's turn ends, Sidelit lists the documents open from that machine that changed during the request, whether Pi changed them or something else did.

When the document changes on that machine, the page shows the new text with the changes marked against the text you last marked reviewed, or as it was when you opened it. **Mark reviewed** clears the marks. **Revert this** is not offered: there is no draft to revert. That baseline is kept in memory only, never on disk, and goes when the tab closes or Sidelit quits.

These are off, and refused if reached some other way:

- **Save**, **Edit**, recovery checkpoints, session restore, and saved review baselines: nothing of the document is written on your Mac or on that machine.
- **Save As…** saves a copy of the text as Sidelit last read it on your Mac, where you choose in the Save dialog, and opens the copy. The copy is a separate local document; it does not follow changes on the other machine.
- **Compare with Commit**, **Check Links**, Git status, review notes, and **Save as note**: these need the document on this Mac.

Links: a link to another Markdown document on the same machine opens it there, asking first if you have not allowed it; a link to a code or text file there opens it under the rule below; a link to a heading moves to it; a web or mail link opens in your browser. A link to an HTML or MDX page, or to anything that is not a file on that machine, does nothing but say so.

### Code and text files there

A code or other text file on another machine (any UTF-8 file up to 16 MiB that is not Markdown, HTML, or MDX) opens in two ways, and no other:

- **An agent there hands it over**: `sidelit --find 'fn serve' -- src/server.rs` on that machine, as on your Mac. If Sidelit is not connected it waits on the list, like any document.
- **A report open from that machine links to it**, as `[the handler](src/server.rs#L42)`, and the file is in the report's folder or below it, or in a folder you allowed on that machine in **Open on Another Machine…**. It opens at the line, without a question. A link to a file anywhere else says **That file is outside this document's folder and the folders Sidelit may read on that machine.** and opens nothing.

  A link to a hidden file, or into a hidden folder (a name that begins with `.`, such as `.config/tool/settings.toml` from a report in your home folder), is asked about first: macOS shows **Open /home/you/.config/tool/settings.toml from arthur?**, naming the machine and the file as it is on that machine, and says a link in the document you are reading leads there. **Cancel** opens nothing and says nothing more. Only names below the report's folder count, or below the folder you allowed: a report that is itself in `~/.claude/plans` links to `notes.txt` beside it without a question.

It is the file as on your Mac: **Source** only, read only, highlighted, following changes there with the changes marked. **Edit**, **Save**, **Save As…**, requests, notes, and recovery are off for it; a request goes only about Markdown. The folder list in **Open on Another Machine…** still shows folders and Markdown only, and a path you type there opens only Markdown: a code file is never browsed to.

The rule is Sidelit's own, on your Mac. As a second line, the host never serves the usual stores of keys as text, whoever asks:

- anything under a folder named `.ssh`, `.gnupg`, `.aws`, `.azure`, `.kube`, or `.docker`, or under `.config/gh` or `.config/gcloud`, and `auth.json` in a folder named `.codex`;
- files named `.netrc`, `.git-credentials`, `.envrc`, `.npmrc`, `.pypirc`, `.pgpass`, or `.credentials.json`;
- `.env`, any name ending `.env`, and `.env` followed by `.`, `-`, `_`, or `~` (`.env.local`, `.env-staging`), but not `.env.example`, `.env.sample`, or `.env.template`;
- a history file: a name that begins with `.` and ends with `_history`;
- `*.pem` and `*.key`, and a copy of one named with `.bak`, `.old`, `.orig`, `.txt`, or `~` after it;
- an SSH private key such as `id_ed25519`.

That list knows a secret only by its name; it is not what keeps a file private.

Both sides need this version. With an older host, a link to a code file says **The Sidelit host on that machine is too old to open code and text files. Run the install line there again, then sidelit-host stop there; Sidelit starts the new host when it reconnects.** Running the install line again is not enough by itself: a host that is already running keeps its old version until you run `sidelit-host stop` on that machine, and Sidelit starts the new one when it reconnects. If the host there is replaced by an older one while a code file is open, the tab keeps what it last read, the footer says **The Sidelit host on arthur is too old to read this file.** with **Copy Install Line**, and the tab follows the file again by itself once a newer host answers. With an older Sidelit on your Mac, the agent's command says the connected app is too old and nothing is opened or kept; Markdown works as before either way.

### Not connected

If the connection drops, the page stays as it is and the footer says once that Sidelit is not connected and is showing what it last read, with **Reconnect**. Sidelit also keeps trying on its own. When it connects again, each open document catches up with any change made meanwhile, marked as above. Closing the tab stops Sidelit watching the document.

If the document is deleted there, or the machine's host is replaced, by another machine under the same Rex name or by a host serving another folder, its open documents say they are no longer available and show what was last read; **Open Again** asks you, as at first, before reading it from the new host.

## Settings

**Sidelit → Settings…** (⌘,) puts the choices a person makes about how Sidelit looks and behaves in one place. Each change applies at once and is kept on this device.

Use the arrow keys to move between sections. Sidelit remembers the selected section until you quit.

- **General** controls notifications, whether Markdown opens in Reading View, progress, margin marks and remembering your place. Remote positions last until you quit. **Session & Recovery…** shows recovery options and asks before deleting a saved session.
- **Appearance** sets the paper for Home, Reading View and the area around a PDF. The reader’s **Aa** panel offers the same papers. For the editor, choose **System** to follow your Mac or select **Light** or **Dark**. Pick a theme for each. The editor starts in Dark with Stillwater Deep. This section also includes editor width, **Blinking caret** and the six switches from **View → Show**.
- **Fonts** previews the typeface, weight and size used in Reading View. Choose Plex Serif or Plex Sans, adjust spacing and width, and set the alignment. The same controls appear in **Aa**. **Reset reading type** restores automatic sizing and the original typography while preserving paper, progress, margin marks and position preferences. The **Editor font** applies to rich text, classic Read and agent answers. **Code font** covers Source, code blocks and inline code in the editor. **Interface font** covers controls and labels. For these three fonts you can use Sidelit defaults, system fonts or a family installed on your Mac. Code lists only fixed-pitch fonts. If a font is missing, Sidelit uses its own and remembers your choice. Restart Sidelit after installing a font. Exported pages and printing use Sidelit's own fonts.
- **Updates** shows the installed version and lets you choose Stable or Nightly. **Check for Updates…** runs the same action as **Sidelit → Check for Updates…** and shows the result in Settings. Changing the channel leaves the next check to you or the automatic schedule.

You can also choose **View → Appearance** or search for Appearance, Light Theme, or Dark Theme in ⌘K. Each group has its own check mark in View. The Dock icon follows your Mac. If a newer Sidelit saved appearance settings this version cannot read, the panel says so and your changes last until you quit.

When a setting also appears in a menu, changing it in either place updates both. Your documents and undo history stay as they are.

## Set up

1. Download the DMG from the [latest release](https://github.com/mostlyheath/sidelit/releases/latest), and drag Sidelit into Applications. Releases after 0.10.1 are notarized. See [Install](install.md) if macOS blocks the first launch of an earlier one.
2. To use `sidelit` in a terminal, choose **Sidelit → Install Command Line Tool…**. See [Install the command on PATH](install.md#install-the-command-on-path).
3. To connect Pi, choose **Tools → Set Up Agents…**, then **Install**, then run `/reload` and `/sidelit-status` in your Pi session. For a Pi that keeps its files somewhere else, choose **Choose Another Folder…** first; Sidelit remembers the folder. From a terminal, `sidelit setup --pi --skill` does the same. If no session appears, run `sidelit doctor --project .`. See [Pi and Rex setup](requests.md#pi-and-rex-setup). The first time, the welcome page offers both. **Set Up Agents** also turns on Claude Code's plan reviews and requests to Claude Code, each off until you choose it (see [Plans from Claude Code and Pi](#plans-from-claude-code-and-pi-by-themselves) and [Claude Code in any terminal](requests.md#claude-code-in-any-terminal)).
4. Updates: Sidelit checks on startup and once a day. **Sidelit → Check for Updates…** checks now. Nothing installs without your confirmation. After an update, if the Pi extension or skill is from the older Sidelit, the footer says so with **Update…**.

   Choose a channel in **Settings → Updates**. Sidelit remembers it for the next launch and sends nothing about it to a terminal.

   - **Stable** is the default for everyday use. You get fixes for released versions and new features once they’ve been tried in Nightly.
   - **Nightly** lets you try fixes and new features early. Sidelit builds it daily when there are changes. You may encounter bugs or see a feature change before it reaches Stable.

   You can switch back to Stable at any time. The updater only installs newer versions, so if your nightly is ahead of Stable, you’ll keep it until a newer Stable release is available.
