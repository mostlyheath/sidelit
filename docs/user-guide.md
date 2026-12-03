# Using Sidelit

[Overview](../README.md) · [Development](development.md)

This guide covers setup, preview controls, requests, and document safety.

- [Install](#download-and-install)
- [Connect Pi and Rex](#pi-and-rex-setup)
- [Preview a development server](#local-development-servers--project-aware-mdx)
- [Use the CLI](#install-the-command-on-path)
- [Controls and shortcuts](#use-it)
- [Document safety](#document-safety)
- [Security boundaries](#desktop-and-content-boundaries)
- [Known limits](#known-limits-and-next-steps)

## Download and install

**[Download the latest macOS release](https://github.com/heath0xFF/sidelit/releases/latest)**

1. Download the `.dmg` under **Assets**, not the source-code archive. Downloads are public; no GitHub account is needed.
2. Open the DMG and drag **Sidelit** into **Applications**.
3. Eject the disk image, then open Sidelit from Applications.

No Node, pnpm, Rust, or terminal command is needed. The universal app includes Apple Silicon and Intel binaries and requires macOS 13 or later. Intel runtime checks are still pending.

Current releases are **ad-hoc signed, not Apple-notarized**. If macOS blocks the first launch, use **System Settings → Privacy & Security → Open Anyway** for Sidelit, only if you trust this download. Do not disable Gatekeeper.

**Upgrading from 0.1.0:** install the new DMG once. Save your work and quit Sidelit before replacing it.

From **0.1.1**, Sidelit checks for updates on startup and once a day while open. Use **Install & Restart** when an update is offered, or **Sidelit → Check for Updates…**. Installation uses the normal Save/Discard/Cancel prompts, checks live drafts, and flushes enabled recovery before it starts. Failed updates keep drafts in memory. Nothing installs or restarts without your confirmation.

Update archives must have a valid signature from Sidelit's release key, bound to the advertised version. Checks and downloads use HTTPS. Only update requests contact GitHub; they do not send document text or paths. Offline editing still works, and failed background checks stay quiet. Your Markdown files remain separate from the app. Turn on Session & Recovery if you want to restore tabs after a restart.

For maintainers, [RELEASING.md](../RELEASING.md) explains the GitHub build and release workflow.

## Visual companion workflow

Sidelit keeps the terminal and editor as the primary development environment:

- Markdown opens for reading in the Crepe rich editor, with GFM tables, tasks, images, links, code blocks, and drawn Mermaid diagrams. The **Read · Edit · Source** switch in the toolbar chooses between reading, rich editing, and Monaco; it starts on **Read**, and a tab or mode change returns to it. MDX shows source beside a live render that updates as you type; a syntax error keeps the last good render on screen. HTML shows the rendered page, with **Source** for its text.
- HTML and MDX open in a bounded preview surface. HTML is sanitized before it enters a sandboxed iframe; page scripts are off until you explicitly enable them.
- Standalone MDX uses the official MDX compiler: JSX, expressions, locally exported components, GFM, highlighted code, and built-in Callout, Card, Badge, and Stack components. Compiled code runs only inside the isolated preview. Imports (including dynamic imports) require a development-server preview; Sidelit does not recreate your framework runtime.
- Choose **Tools → Dev Server…** to connect to a running local URL such as http://localhost:5173. Sidelit does not start or manage that process.
- Select text to reveal **Explain / Review / Change** beside the passage. Inspect an element (the **Inspect** button shows on HTML, MDX, and server pages; Cmd/Ctrl+Shift+I works anywhere) or use **Request** in the toolbar for a document-level request. **Change** asks Pi to edit the file; it is separate from the **Edit** segment of the switch, which edits the page yourself. The composer captures bounded context and sends it to a selected Pi session.

Attached selections remain highlighted while you compose. **Hide** or Escape clears the highlight but retains the request in memory. The toolbar button always reads **Request**; a small mark beside it shows the state, even in a narrow window (at the button's corner). An unsent draft shows a hollow sand ring: click the button to resume it across tab changes and refresh. After delivery starts the mark shows the request instead, including when a receipt is missing. **Discard**, a plain word at the left of the foot, removes an unsent draft. **Copy as prompt** and **Save as note** are under **More**, beside **Send to Pi**. With one connected Pi session the panel shows a line, such as “to Pi · project”; choose it to open the picker, which also holds **Refresh**. With several sessions the picker is there from the start. A request counts as unsent once it has an instruction or a selection; opening the composer with neither and hiding it leaves nothing behind, and Quit asks nothing about it. Before Send, **Use new selection** replaces the attachment without erasing your instruction. After Send, selecting text and choosing Explain, Review, or Change starts a fresh request with an empty instruction. The earlier delivery remains in **Requests**, even if its receipt is uncertain. The panel shows the quote and **Reveal selection**, and the file's name only when the request is about a document that is not on screen. Expand **Attached context** to see the excerpt, how the selection was matched to the source, when it was captured, and the document's path; the **Request Details** switch shows those lines in the panel instead. Shortened excerpts, changed documents and unsaved drafts are disclosed. Sending an earlier captured version requires an explicit choice. There is one active composer at a time. Quick requests are held in memory; **Save as note** saves one locally. Normal Quit, window close, and Install & Restart prompt for unsent requests or unsaved note edits: **Save to Notes**, **Discard**, or **Cancel**. Save to Notes waits for local storage and never sends to Pi. A failed save, full list, or changed request cancels the exit and retains the draft. Unchanged saved notes need no prompt. Force-quit or a crash can still lose a quick draft.

Explain and Review send explicit answer-only instructions, not an edit-permission sandbox. After **Send to Pi**, the panel shows the request as text with its state: sending, queued, received, Pi is working on it, or **Turn ended, not checked**. It means Pi's turn ended and Sidelit has not checked whether the request worked. **New request** starts another. If the session is gone, **Refresh** looks for it again and **Retry delivery** sends the same request. Answers stay in Pi; **Show in Rex** focuses the associated terminal without typing into it.

The core loop is Render, Inspect, Select, Instruct Agent, Refresh. File watchers continue to refresh clean buffers after Pi edits; a dirty draft remains protected by the existing conflict flow.

### Collect notes

1. Select text, inspect an element, or open a document request. Choose Explain, Review, or Change and enter an instruction. **Save as note**, under **More**, saves the note on this computer without sending it; the menu says so under the item.
2. Keep reading. In a window 1000 pixels wide or more, the request and **Notes** open as a column at the right of the document, which makes room for them; in a narrower window, or when the sidebar leaves no room for both, they open over the document instead. Open **Notes** to edit or remove notes and reveal their captured selections; each note's **Edit note**, **Reveal**, and **Remove** show when you point at the note or move focus into it. A project's name heads its notes only when the notes come from more than one project. The heading shows the number of notes, and the limit of 20 only once there are 15 or more. **Save note** writes changes to a saved note; **Cancel changes** leaves its saved version intact. A closed document must be reopened through the normal file-opening flow before reveal.
3. Select notes from one project (or one live-page origin when no workspace is open). Inspect **Exact payload**, choose the intended Pi session (the only connected one is already chosen and shown as a line; a choice is remembered per project), and use **Send 3 to Pi**, where the number is how many notes you ticked, or Cmd/Ctrl+Enter. Change notes need a change instruction. Different projects need separate batches.

The batch reaches Pi as one message, retaining each note's intent and context. Its ID, target and payload are saved before delivery and cannot change during retries. After a lost acknowledgment, **Check receipt** queries Pi without sending; **Retry batch** sends the same message. The list permits only one pending delivery record. **Remove attempted notes** clears that record and its notes so you can send the next batch. It does not cancel work in Pi. A disconnected destination is not silently replaced.

Notes are saved through **Save as note**, **Save note**, or **Save to Notes** when quitting, not while typing in the composer. They survive app exit independently of document recovery. Restored captures need explicit acknowledgment before sending because in-memory document revisions do not prove identity across restarts. Nothing sends on startup. Notes do not grant file access or reopen files automatically.

Storage is local to Sidelit's application-support directory, under `review/notes.json`. It uses private OS permissions and atomic writes, not encryption. Limits: 20 notes, 512 KiB of saved state, and 30 KiB per batch. No document files are changed. Notes remain until removed; **More → Delete all** removes this storage after confirmation. If saving a note fails, the composer keeps the draft and shows the error; retry before leaving it. A force-quit during a save can lose the latest change.

**More → Copy** puts the selected notes on the clipboard as one prompt, the same text Pi would receive, to paste into Claude Code, Codex, or another agent. A single request has **Copy as prompt** under **More**, beside **Send to Pi**. Copying is not a delivery: Sidelit cannot see whether it was sent, notes stay unsent, and changes the agent makes are not tied to the request. Explain and Review prompts still ask the agent not to edit files, but that is an instruction, not a permission boundary.

**More → Export** saves a readable Markdown copy of the notes as a new file you choose, and opens it. It exports the selected notes, or all of them when none are selected. It never overwrites an existing file and does not change or send the notes.

Batch delivery needs the matching Pi extension: run `sidelit setup --pi --skill` from the updated app, then `/reload` in Pi. Older receivers reject batches; the quick-request path remains supported. Acceptance means Pi consumed the message, not that work is complete. There is no automatic resolution or task history.

### Request history

Once a request has been sent in this session, a **Requests** tab appears in the left sidebar. Choose it to see quick requests for the current document or exact live-page URL, newest first. The first time you open the tab it says the list lasts for this app session. Each entry names its request as Explain, Review, or Change. Expand it to read its session, original selection and instruction, reveal the selection when it can still be located, check a receipt, or retry the same frozen delivery. Inspecting history does not discard an unsent draft. Existing document change marks stay until you mark them reviewed.

History stays in memory for this app session only. It holds up to 100 recent requests across documents, removing the oldest finished entries when needed. Pending and uncertain deliveries are kept; if all 100 are pending, new sends wait until Pi finishes one. Saved review-note batches remain in **Notes**, not this list. Answers stay in Pi. A finished turn is not proof that a request succeeded.

### Pi and Rex setup

Sidelit uses Pi's documented extension API, not terminal keystroke simulation. The repository extension creates a user-only Unix socket, validates project and message IDs, and calls Pi's sendUserMessage API. Busy Pi sessions receive a native follow-up message.

Install the bundled extension and agent skill once (no checkout is required):

```sh
sidelit setup --pi --skill --dry-run --json
sidelit setup --pi --skill
sidelit doctor --project /absolute/path/to/project --json
sidelit sessions --project /absolute/path/to/project --json
```

Setup installs versioned resources in Sidelit's user application-support directory and links them into `~/.pi/agent/extensions/sidelit` (or `$PI_CODING_AGENT_DIR/extensions/sidelit`) and `~/.agents/skills/sidelit`. It is idempotent, upgrades unchanged managed installations, and preserves custom or modified installations with a conflict report. Dry-run makes no changes. Run `/reload`, then `/sidelit-status` in the intended existing Pi session; setup never sends terminal input or starts another agent. Development checkouts can still use `pi -e /absolute/path/to/sidelit/extensions/pi-sidelit/index.ts`.

Doctor reports the invoked build, known running builds, installation versus live registration, project matches and a read-only socket health check. It never prompts an agent. Older running apps may report an unknown build: save, quit and reopen the intended bundle. JSON uses `schemaVersion: 1`; exit codes are 0 for success, 1 for setup conflicts or no healthy matching session in doctor, and 2 for invalid arguments or operational errors. Use `--` before a document named `setup`, `doctor`, or `sessions`.

Select text and choose Explain, Review or Change, choose the Pi target, and press **Send to Pi** (Cmd/Ctrl+Enter). General feedback works without a selection. If Pi never starts a request, for example because its login expired, Sidelit reports that after about 10 seconds and offers a retry of the same message. **Queued** or **Received** means submitted as a native follow-up; **Pi accepted the request** appears only after Pi emits its user-message event. It does not mean the work is finished. Retry preserves the message ID and payload so an uncertain delivery cannot inject the same instruction twice.

If the document has unsaved changes, **Include my unsaved changes** sends up to 12 KiB of them with the request, so Pi can see them. It is on by default and you can turn it off. They are not on disk, so an edit from Pi can conflict with your draft; Sidelit keeps the draft and offers Compare.

The request shows when Pi finishes its turn, and the toolbar mark turns to a muted dot, which the request list also shows beside **Turn ended, not checked**. The mark for it is muted, never green. The dot goes hollow once you have opened the request. That does not mean the request succeeded. While Pi has not finished, a small ring turns beside the request; it is the only thing in Sidelit that moves on its own, and it stands still if your system asks to reduce motion. **Delivery failed** and **Delivery uncertain** show in coral. Sidelit then lists the documents in the project that differ from when you sent it, whether Pi changed them or something else did. Choose one to open it with only those changes marked, and **All unreviewed** to also see anything from before. Only documents are listed, not code. Notes batches show this while **Notes** is open. For quick requests, the comparison happens once when Sidelit observes the finished turn, even if another request is open. Notes batches compare when you first see their finished state. Reports are forgotten when the app quits. The native snapshot cache holds at most eight requests and has a memory limit, so older per-request comparisons may be unavailable. This does not remove the document's review marks.

End-to-end example: run `cd ~/code/site && pi` in Rex, open `src/pages/index.mdx` in Sidelit, press `Cmd/Ctrl+Shift+I`, click the navigation element, enter “Make this navigation more compact,” choose `Pi · site`, and press **Send to Pi**. After Pi edits the file, Sidelit refreshes the clean preview automatically.

Rex discovery is read-only. When Sidelit is launched from an environment with Rex available, it uses Rex's documented session inspection and terminal process APIs to find Pi blocks, their working directories, and project association. A Rex-only target is shown as unavailable until the Pi extension is installed. Sidelit never writes into an active terminal as a delivery mechanism.

If Sidelit was launched from Finder and cannot find Rex on PATH, start it from a Rex terminal or make the Rex executable available in PATH. Session discovery is best-effort; select a target explicitly when more than one Pi session matches.

Pi registration works independently of Rex CLI availability. It advertises the inherited `REX_SESSION` / `REX_BLOCK`, Pi session ID, canonical working directory, and busy state. Discovery prefers related project paths, remembers an explicitly selected target per project, and never chooses the first of several matches. No Rex plugin or terminal typing is involved. Verified API baseline: Pi 1.4.0 (`@earendil-works/pi-coding-agent`); older Pi packages may require upgrading.

### Local development servers / project-aware MDX

Start your normal dev server in Rex. Choose **Tools → Dev Server…**, enter a loopback HTTP(S) URL, and open the preview. HMR continues through the server; width/height controls resize the actual viewport. Only `localhost`, `127.0.0.1`, and `[::1]` are accepted. Sidelit's own development origin (`http://127.0.0.1:1420`) is reserved.

Open the project's folder in Sidelit first to scope Pi discovery. A URL alone does not reliably identify a project; without a folder, choose explicitly from the discovered sessions.

For selection and inspection, copy `extensions/preview-bridge/sidelit.js` into the project's public assets and include it **only in development**, for example:

```html
<script src="/sidelit.js"></script>
```

Then enable **Enable inspection bridge** in Sidelit. This shipped bridge handles highlights, text context, keyboard actions, and the handshake; you do not need to implement a messaging protocol. It exposes no native APIs. Pages that disallow embedding through CSP or X-Frame-Options must enable embedding for this workflow. HTTPS with an untrusted development certificate may fail to load. Sidelit does not bypass those protections.

## Install the command on PATH

Copy `Sidelit.app` to `/Applications`, then:

```sh
mkdir -p "$HOME/.local/bin"
ln -s /Applications/Sidelit.app/Contents/MacOS/sidelit "$HOME/.local/bin/sidelit"
export PATH="$HOME/.local/bin:$PATH"
```

Add the export to your shell profile. If a `sidelit` command already exists, inspect it before replacing it.

```sh
sidelit path/to/file.md
sidelit path/to/folder
sidelit --source 'notes/研究 notes.md'
sidelit --find 'some text' notes/plan.md
sidelit --find 'one passage' --note 'Why this matters' --find 'another' notes/plan.md
sidelit --then --find 'a third' --note 'And here' notes/other.md
sidelit --help
sidelit --version
```

Relative paths use the caller's working directory. Each call accepts one path. Use `--` before a name that starts with a dash. Invalid paths return a nonzero status and a useful error.

The Rust executable validates the request, launches a detached GUI process when needed, and waits for a handoff receipt (up to 15 seconds). It returns after the running instance has queued the request, not when that window closes. Repeated calls focus the existing tab. Launch Services file-open events also enter the same queue.

## Agent skill

[`skills/sidelit/SKILL.md`](../skills/sidelit/SKILL.md) is the repository-owned agent skill. It covers Markdown/HTML/MDX previews, safe external edits beside unsaved human drafts, development-server limitations, and connecting an existing Pi session. It uses the standard Agent Skills format and needs no extra runtime. The skill and the Pi receiver extension are separate: the skill guides the agent; the extension enables delivery.

From this checkout, install it in the shared skill directory:

```sh
mkdir -p "$HOME/.agents/skills"
ln -s "$PWD/skills/sidelit" "$HOME/.agents/skills/sidelit"
```

Do not replace an existing skill without checking it. Agents that use a separate skills directory can link the same folder there. Restart the agent or reload its skills; in Pi, use `/reload`, then `/skill:sidelit`.

## Use it

- **File → Open File… / Open Folder…** use native dialogs. The welcome page has both as buttons.
- The toolbar holds the sidebar button, **Request**, the **Read · Edit · Source** switch, and a field that opens the command palette. Other buttons show when they apply: **Inspect** on HTML, MDX, and server pages, **Notes** once there are saved notes, and **Save** when there is something to save or a conflict to resolve. **Open File** and **Dev Server** are off the toolbar; their switches in **View → Show** bring them back. Every one of them is still in the menus and the palette: **File → Open File…**, **Tools → Dev Server…**, **Tools → Inspect Element**, **Tools → Notes**, **Tools → Search in Files…**, **Tools → Compare with Commit…**, and **Tools → Check Links…**. Theme, text size, and the interface font are under **View**.
- **File → New File… / Save As…** use a native save dialog and require a new filename. New File creates an empty Markdown file. Save As opens a saved copy and keeps the original draft.
- **Quick Open** (`Cmd/Ctrl+P`) searches supported document filenames and paths within the current workspace. Use the arrow keys and Enter to open a match. Large searches report incomplete results; narrow the query.
- Click a file in the sidebar. Folders expand on demand. `.git`, `node_modules`, `target`, `dist`, `build`, `.next`, and `.cache` are excluded.
- The file tree is one Tab stop. Inside it, Up and Down move between rows, Right opens a folder or steps into it, Left closes it or goes to its parent, Home and End go to the first and last row, and Enter or Space opens the row. The tab strip is one Tab stop too: Left and Right move between tabs, Home and End go to the first and last, and Enter or Space opens the tab. Close a tab with `Cmd/Ctrl+W`. Tab leaves the list; it does not step through every row.
- Resize the sidebar by dragging its edge, or focus the edge and press the arrow keys. The toolbar button collapses it. In a window under 860 pixels wide the sidebar closes by itself; the toolbar button opens it again. It reopens by itself when the window widens, unless you had closed it.
- When there are more tabs than fit, the strip scrolls to the tab you switch to or open, and a clipped edge fades. Switching tabs never changes a document.
- Tabs keep their unsaved drafts. A sand dot marks an unsaved change, a hollow sand ring a file that changed on disk, a sand diamond a conflict, a coral diamond a file that is unavailable, and an accent dot a document that changed since you last reviewed it. The same mark shows beside the file in the sidebar. A conflict or a changed file says its words in the bar under the tabs. A tab's close button shows on the active tab, on hover, and when the tab has focus. Changed words in a changed passage are underlined with dots, Find matches are outlined, and the current match is filled.
- **Read** is a reading view for Markdown (choose **Edit** to enable Crepe editing) and an isolated preview for HTML/MDX. Markdown supports CommonMark/GFM headings, lists, tasks, tables, quotes, links, images, and code. HTML/MDX previews include text selection, element inspection, local image/CSS asset resolution, and viewport controls.
- During **Compare** the Read, Edit, Source switch shows **Source**, since a comparison is a diff of source text. The Changes line in the bar shows the passage as plain text, without list, heading, or emphasis marks.
- **Source** is Monaco, with line numbers, wrapping, find/replace, and undo/redo. The strip at its right edge shows only while changes are marked. It loads only when Source or Compare first opens. In Source, Cmd/Ctrl+K opens the command palette, so the editor's own Cmd/Ctrl+K key combinations are not available.
- **Save** is explicit. The toolbar shows **Save**, filled, when there is something to save, and **Save Merged** while a conflict comparison is open. A file that changed on disk shows a plain **Save** until you compare. When the document is clean there is no Save button. Pressing Cmd/Ctrl+S on a clean document does nothing to the file. While a request or Notes is open the button is held, with the reason as its hover text, as the key and the menu item are. Optional recovery writes a separate checkpoint, never an automatic save over your Markdown files.
- **Check for Updates** is in the native Sidelit menu. An update offers **Install & Restart**; it never silently restarts an editor with a draft.
- **View → Theme** offers **System**, **Stillwater Deep**, **Stillwater Light**, **Stillwater**, **Fold Dark**, and **Fold Light**. New installations open in Stillwater Deep, and System follows the OS between Stillwater Deep and Stillwater Light. The Stillwater themes match the [terminal themes of the same names](https://github.com/mostlyheath/stillwater): an indigo-slate ground, frost focus and links, and an orchid cursor. Fold Dark and Fold Light are the amber themes earlier versions called Dark and Light. A theme you already chose is kept. HTML/dev-server content retains its own styling.
- HTML/MDX refreshes keep your reading position using a visible content anchor with a pixel fallback, including up to eight separately scrolled containers. The bounded in-memory cache also survives switching tabs or Read/Source. Scroll restoration yields to your input; deleted/restructured anchors fall back to coordinates. Development-server reloads use the same behavior when the bridge is enabled and the route is unchanged. View state does not persist across app restarts.
- Rendered text uses **IBM Plex Sans**. Source, inline code, code blocks, and Compare use **Inconsolata**. Both fonts are bundled locally, including IBM Plex Sans italics; no network or font installation is needed.
- **View → Interface Font** chooses the font for menus, buttons, and labels: **IBM Plex Sans**, the default, or **System**. It is kept on this device like the theme, takes effect at once, and does not change the document's font, its text, or the open editors.
- **View → Full Width** removes the line-length limit. By default, paragraphs, headings, lists, and quotes in the rendered page stay about 76 characters wide and centered in the pane, while tables, code blocks, and diagrams use the whole width. The choice is kept on this device like the theme, takes effect at once, and does not change the document or the open editors. It applies to the MDX preview too.
- Use **View → Text Size** (**Increase**, **Decrease**, **Reset to 16px**) to set document text size from 12–28px. The setting is shared across editing modes and retained across launches; it does not change Markdown, undo history, or the shell's text size.

### The command palette and the Show switches

**View → Command Palette…** (Cmd/Ctrl+K) opens one text field over a list of every action in the menus. Each row shows the action, the menu it is in, and its key. Type words from the name or the menu, in any order, to narrow the list. Up and Down move. Return runs the highlighted row. Esc closes the palette and puts the cursor back where it was. It works in Read, Edit, and Source, and a request or Notes panel that is open stays as it was. It does not search documents; Quick Open does that.

An action that does not apply is listed dimmed, with the reason under it. Choosing it does nothing.

**View → Show** holds six switches, all off by default. Each is kept on this device. They change only what is drawn, never a document or an editor.

- **Status Bar**
- **Request Details**
- **Toolbar: Open File**
- **Toolbar: Dev Server**
- **Toolbar: Inspect**
- **Toolbar: Notes**

A switch brings back what the quiet default leaves out, in place:

- **Status Bar** shows the file path, the save state with its words, and the line endings all the time. Without it the bar is absent on a normal day. Typing never brings it: the Save button and the tab's dot say a draft is unsaved, and the bar under the tabs says a file changed on disk. It appears, for as long as it applies, for an update, the frontmatter and fidelity notes, a file with CRLF line endings, an "Updated from disk" notice, and an unavailable file.
- **Toolbar: Open File** and **Toolbar: Dev Server** put those buttons back.
- **Toolbar: Inspect** shows Inspect on every page, not only HTML, MDX, and server pages.
- **Toolbar: Notes** shows the Notes button when there are no saved notes.
- **Request Details** shows, in place, how a selection was matched to the source, when it was captured, the document's full path, and the session's Rex id. Without it they are under **Attached context** and in a request's details.

In the palette each switch reads "Show …" or "Hide …". **Show Everything** turns all six on. **Show Less** turns all six off.

Every action is in a native menu, with its key where it has one. The menu bar shows the current theme, font, and mode with a check mark, and greys out what does not apply (while a dialog is open, most items; while a request or Notes is open, everything except the few that serve the panel, so Save, Save As, and Close Tab wait until it is closed, and so does the toolbar's Save button): a tool that needs a document while none is open, **Edit** for an HTML page, **Find Next** while Find is closed. This list is also in **Help → Keyboard Shortcuts**.

| Action | Menu | Key |
| --- | --- | --- |
| Check for Updates… | Sidelit | None |
| Quit Sidelit | Sidelit | Cmd/Ctrl+Q |
| New File… | File | Cmd/Ctrl+N |
| Open File… | File | Cmd/Ctrl+O |
| Open Folder… | File | Cmd/Ctrl+Shift+O |
| Quick Open… | File | Cmd/Ctrl+P |
| Save | File | Cmd/Ctrl+S |
| Save As… | File | Cmd/Ctrl+Shift+S |
| Close Tab | File | Cmd/Ctrl+W |
| Session & Recovery… | File | None |
| Undo | Edit | Cmd/Ctrl+Z |
| Redo | Edit | Cmd/Ctrl+Shift+Z |
| Command Palette… | View | Cmd/Ctrl+K |
| Show Sidebar | View | Cmd/Ctrl+Shift+E |
| Read | View | Cmd/Ctrl+1 |
| Edit | View | Cmd/Ctrl+2 |
| Source | View | Cmd/Ctrl+3 |
| Switch Between Read and Source | View | Cmd/Ctrl+Backslash |
| Find in Document… | View | Cmd/Ctrl+F |
| Find Next | View | Cmd/Ctrl+G |
| Find Previous | View | Cmd/Ctrl+Shift+G |
| System | View → Theme | None |
| Stillwater Deep | View → Theme | None |
| Stillwater Light | View → Theme | None |
| Stillwater | View → Theme | None |
| Fold Dark | View → Theme | None |
| Fold Light | View → Theme | None |
| Increase | View → Text Size | Cmd/Ctrl+Plus |
| Decrease | View → Text Size | Cmd/Ctrl+Minus |
| Reset to 16px | View → Text Size | Cmd/Ctrl+0 |
| IBM Plex Sans | View → Interface Font | None |
| System | View → Interface Font | None |
| Full Width | View | None |
| Refresh Preview | View | Cmd/Ctrl+Shift+R |
| Status Bar | View → Show | None |
| Request Details | View → Show | None |
| Toolbar: Open File | View → Show | None |
| Toolbar: Dev Server | View → Show | None |
| Toolbar: Inspect | View → Show | None |
| Toolbar: Notes | View → Show | None |
| Search in Files… | Tools | Cmd/Ctrl+Shift+F |
| Compare with Commit… | Tools | None |
| Check Links… | Tools | None |
| Inspect Element | Tools | Cmd/Ctrl+Shift+I |
| Request… | Tools | Cmd/Ctrl+Shift+A |
| Notes | Tools | None |
| Dev Server… | Tools | None |
| Next Change | Tools | F8 or Cmd+Ctrl+Down |
| Previous Change | Tools | Shift+F8 or Cmd+Ctrl+Up |
| Next Walkthrough Stop | Tools | F9 or Cmd+Ctrl+Right |
| Previous Walkthrough Stop | Tools | Shift+F9 or Cmd+Ctrl+Left |
| Keyboard Shortcuts | Help | None |
| Send the request | In a request | Cmd/Ctrl+Enter |
| Choose the Pi session | In a request | Cmd/Ctrl+Shift+T |
| Dismiss inspection or a selection, hide the request, or close Find | Any editor or panel | Esc |
| Close the focused tab (Backspace too) | On a tab | Delete |
| Bold | In rendered text | Cmd/Ctrl+B |
| Italic | In rendered text | Cmd/Ctrl+I |
| Find in Source | In Source | Cmd/Ctrl+F |
| Replace in Source | In Source | Cmd/Ctrl+Alt+F |

One sidebar workspace is active at a time. Opening the first file uses its parent folder. Files outside that root become standalone tabs. Explicit Open Folder replaces only the sidebar root, not the open drafts.

## Document safety

Each open file has one canonical text buffer, a disk snapshot and SHA-256 hash, a revision, and an optional pending external version.

- Opening, focusing, changing tabs or modes, and no-op Save do not rewrite a file. Crepe does not serialize its initial document into the buffer.
- A real rich edit can normalize supported syntax: list markers, whitespace, tables, or fences. **Arbitrary Markdown round trips are not byte-perfect.** Use Source for exact syntax control. Undoing back to the loaded rendered document restores its original Markdown bytes.
- YAML (`---`) and TOML (`+++`) frontmatter stays byte-for-byte unchanged while you edit the rendered body. Use Source to edit metadata. Math, raw HTML, comments, footnotes, and `:::` blocks stay byte-for-byte unchanged when you edit around them. Raw HTML and math show as plain text, without running or being laid out, and comments stay hidden. Reference links become inline links on the first edit, with the same targets. Code fences with metadata, unclosed frontmatter, byte-order marks, non-web link schemes, and documents over 256 KiB use Source with an explanation. Source stays selected until you explicitly change mode.
- UTF-8 and uniform LF/CRLF are supported. Rich edits preserve uniform CRLF. Mixed line endings can normalize after an edit.
- A clean buffer refreshes after an external change, and the changed passages are marked. They stay marked across later changes until you choose **Mark reviewed**. See [Reviewing changes](#reviewing-changes).
- A dirty buffer keeps its draft and shows **Compare**, **Reload from Disk**, and **Save Copy**. Reload asks before discarding a draft.
- In Compare, the disk pane is read-only and the draft pane is editable. Use a change arrow to take that part of the disk text, or edit the draft directly. Keyboard users can focus an arrow and press Enter or Space. **Save Merged** checks the exact reviewed disk version before writing. A newer external change stops the save; use **Refresh disk pane** to review it first.
- Save Copy requires a **new** file name. It opens the saved draft in a new tab, then reloads the original from current disk. A failed or cancelled copy does not resolve the conflict. If the original is unavailable or gains newer edits while copying, those edits remain in memory.
- Every Save re-reads disk, even before a watcher event arrives. A hash mismatch prevents overwrite. Saves use a synced temporary file in the same directory followed by replacement. No-op Save does not change the file's modification time.
- Directory watchers survive atomic rename saves and report deletion/recreation. notify's maintained debounce helper coalesces chunked/duplicate events. A writer that pauses longer than the debounce interval can expose an intermediate version; a later event refreshes it again.
- Own saves are recognized by content identity, not a time-based event blackout. Stale reads and save replies cannot replace newer drafts.
- Close and Quit block new UI actions while checking live document revisions. A changed draft or an unfinished Save stops the close rather than using an old approval. App exit also checks unsent requests and unsaved note edits. Discard consent does not delete the request if a later confirmation is canceled or the update fails; a successful Save to Notes remains saved even if exit is canceled.

Optimistic checks are **not a filesystem lock**. An arbitrary writer can still race the final check and replacement. Keep version control or backups for important work.

### Mermaid diagrams

Fenced `mermaid` blocks draw offline with [Pele](https://github.com/obsidianmd/pele) inside the rich editor and in MDX previews, and their source stays unchanged. In the rich editor, Pele runs in the app's main window with links and images off, and its output is sanitized.

- Use the block's toggle to switch between the diagram and its code. A failed diagram shows an error, and the surrounding prose stays visible.
- Diagrams follow the theme. Links, external images, custom icons, and math renderers are not enabled.
- Each diagram is limited to 20,000 source characters, 500 flowchart edges, and 1,000,000 SVG characters. These bounds are not a CPU time limit, so an extremely complex diagram can stall the whole window. MDX previews also render at most 32 diagrams per page.
- Pele uses its own layout; it does not promise the same appearance as Mermaid.js.

Try [samples/Diagrams.md](../samples/Diagrams.md).

### Session and crash recovery

Recovery is **off by default**. Turn it on in **File → Session & Recovery…**, which says in one sentence what recovery does and keeps the limits under **Details**. **Delete saved recovery data** appears whenever a recovery file is on disk, even one Sidelit cannot read. It keeps the latest tabs, active file, workspace, modes, drafts, and their disk baselines. Originals still require an explicit Save.

- Checkpoints start every 500 ms. Slow writes keep only the newest waiting checkpoint. Close and Quit also flush the final state. Edits after the last successful checkpoint can be lost in a crash; write failures show an error.
- At the next launch, choose Restore session and approve folder access in the native dialog. Current disk contents are checked again. Changed or missing files do not replace recovered drafts.
- Only the latest checkpoint is kept. It expires after seven days without an update; expired data is removed when the app next checks recovery. Limits are 100 tabs, 64 MiB of session data, and 16 MiB per document.
- On macOS, data is under `~/Library/Application Support/app.sidelit.desktop/recovery/`. Files use private OS permissions but are **not encrypted**. Turn recovery off to delete saved data. An explicitly discarded draft is not included in the final checkpoint.
- Recovery is not version history or a backup. It does not retain undo stacks or comparison snapshots. Without recovery, unsaved drafts exist only in memory.

## Desktop and content boundaries

Rust owns dialogs, path authorization, filesystem access, watching, and external URL opening. Custom commands check canonical path grants; they do not rely on plugin filesystem scopes. Grants last for the app session. Selecting a file permits browsing its parent; links outside authorized folders ask for native approval. The tree does not follow symlinks.

Local PNG, JPEG, GIF, and WebP images are loaded through a bounded Rust command. Non-regular files, including named pipes, are rejected. Image reads do not hold the shared service lock. Paths must stay in an authorized folder. Remote images, SVG, and arbitrary `file:` webview access are disabled. Put images beside your document and use relative Markdown paths.

Raw HTML and MDX are never executed in Sidelit's privileged webview. Rich Markdown paste is restricted to the editor's schema. Rust accepts only HTTP, HTTPS, mailto, and confirmed local document links. New webview windows are denied. The main webview CSP allows bundled scripts/workers, inline editor styles, and scoped image data, not remote script origins or `unsafe-eval`.

Static previews are served from a memory-only custom protocol, not `srcdoc` (which would inherit the privileged page's CSP). They use an opaque-origin iframe with no same-origin, top-navigation, pop-up, or native API permission. HTML scripts are disabled unless explicitly trusted for that document. Standalone MDX and read-only Markdown diagram previews execute their compiled rendering code only in this sandbox; Markdown is compiled as Markdown, not MDX expressions. Network access remains blocked. Script execution can still consume CPU, so do not preview hostile MDX or enable hostile HTML scripts.

Local CSS (including bounded imports), images, SVG image data, fonts, and explicitly trusted local scripts pass through canonical Rust path grants. Stylesheet-relative URLs resolve from the stylesheet, not the document. Asset directories are watched alongside document directories. Missing or unauthorized assets surface warnings. Static previews are bounded to 256 asset references, 128 watched asset directories per open document, 24 MiB of expanded assets, and 32 MiB of prepared HTML; larger applications belong in a development server. Static previews cannot fetch arbitrary local files or make network requests; module dependencies and framework behavior belong in a development server.

Dev-server frames retain their separate HTTP origin for ordinary JS/HMR and forms; they receive no Tauri capabilities. Parent messages require the opened frame, expected origin, per-mount token, and bounded validated context. A page can supply context, never deliver agent instructions or invoke native commands. Source lines derived from a unique text match are marked **possible**, not exact; compiled DOM usually has no reliable source mapping.

Pi uses `/tmp/sidelit-pi-<uid>/` (0700 directory, 0600 socket/registration). No TCP listener, cloud service, or account is needed. Receipts are recorded in the Pi session for deduplication across extension reloads. They prove consumption, not successful completion; if Pi discards a queued instruction, it may remain **received**. The same ID will not resubmit a discarded queue entry; compose a new instruction deliberately. Receipt persistence follows Pi's own session-storage settings.

## Known limits and next steps

- Undo/Redo use the current editor's own history, including rendered code blocks and the editable Compare pane. The native Edit menu and keyboard shortcuts use the same route. Search fields keep their own text history; read-only comparison panes cannot undo the draft. History is editor-local: rich history resets on tab/mode remount, and a disk reload clears either editor's history. Monaco retains its model history until a rich edit or disk reload resets it. There is no cross-mode undo contract or recovered undo history.
- Files and local images are limited to 16 MiB. Large documents use Source. Quick Open is limited to 200 matches, 50,000 entries, depth 64, and a two-second traversal budget. Hard links are not deduplicated. Atomic replacement preserves basic permissions, not all extended metadata or hard-link relationships.
- Standalone MDX supports local components and expressions, but not imports, JSX supplied by an external application, dynamic asset expressions, framework routing, or module loading. Use a development server for these. Static HTML module imports, remote assets, fetch, and nested frames are intentionally restricted; use a server for ordinary application development.
- WebKit can redact HTML runtime error details in an opaque-origin frame. Sidelit reports that a page script failed; use the project development server for fuller debugging. MDX compilation errors retain the compiler's explanation.
- Development-server inspection requires a small page-side bridge; Sidelit does not inject JavaScript into arbitrary remote applications. The bridge is intentionally limited to selection/element context, shortcuts and bounded scroll restoration, and does not expose native commands. Remote page scripts and dependencies remain the responsibility of the development server.
- Markdown's existing raster-only image policy is unchanged. Static HTML/MDX support SVG as inert image data, not embedded SVG documents with privileges. Remote static-preview assets are blocked. Workspace restoration requires recovery to be enabled. Windows bridge support is not implemented (Unix sockets/permissions).
- macOS signing/notarization, Linux packaging, screen-reader use, narrow-window layouts, and native dialog edge cases need more coverage.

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

## Finding your way around

The sidebar has three views:

- **Files** is the folder tree. If the folder is in a Git repository, documents show `M` for changed or `A` for new since the last commit, and folders holding changes get a dot.
- **Outline** lists the current document's headings. Choose one to go there.
- **Changed** lists documents changed since the last commit. Opening one from here marks what differs from that commit. Deleted documents are not listed.

Links open other documents in tabs and follow heading anchors, so `other.md#setup` and `#setup` both work, using GitHub's anchor rules.

**Tools → Check Links…** lists local links in the current document that point at a missing file or a missing heading, including unsaved changes. Choose one to go to it. Web and email links are not opened or checked, and links outside the folders Sidelit may read are reported as not checked rather than looked up.

**Tools → Search in Files…** (`Cmd/Ctrl+Shift+F`, or **Contents** in Quick Open) finds text inside the workspace's Markdown, HTML, and MDX files, ignoring case. Choose a result to open the document at that text. It shows up to 200 matching lines, 20 per file, skips files over 2 MiB and folders like `node_modules`, and says when results are limited.

An agent or script can point you at a passage with `sidelit --find "some text" path/to/file.md`. It opens the file and marks the first match, ignoring case if there is no exact match. A match must sit within one paragraph or block. If nothing matches, Sidelit says so.

Adding `--note`, or several `--find`s, starts a walkthrough: the bar below the document shows each stop's note, with the arrows (**Previous stop**, **Next stop**; ⇧F9 and F9, or ⌃⌘← and ⌃⌘→ on a keyboard without function keys), and **Done**. `--then` adds stops to the current walkthrough, including from another document, without moving you. A request holds up to 20 stops, and a walkthrough up to 50. A new walkthrough replaces the old one, and a walkthrough is not saved across restarts. Notes are shown as plain text.

⌘F opens Find in the rich editor. It ignores case and finds text across bold and italics. Enter or ⌘G goes to the next match, ⇧Enter or ⇧⌘G to the previous, and Esc closes it. Selected text fills the field. It also searches code blocks, which it outlines. Find does not see drawn math or raw HTML, and it stops counting at 1,000. Source has its own ⌘F. An HTML preview has no Find, so use Source.

A failure is shown as a plain sentence and what to do next, with the system's own text under **Details**. Something that is not a failure, such as a missed `--find` or a copy saved while your draft was kept, appears as a quiet notice, not an error. Messages float above the status bar; when several wait, the bar says how many, steps through them with **Previous** and **Next**, and has **Dismiss** and **Dismiss all**.

Changes, a walkthrough, and Find share one bar below the document, with one pair of up and down arrows (named Previous change, Next match, and so on, for a screen reader). Bars that arrive and go (these, a conflict, and the status bar) sit at the bottom edge of the pane, so the top of the document does not move when one appears; the pane gets shorter from the bottom, and Find and walkthroughs scroll their match clear of the bars. The preview bar of an HTML, MDX, or server page stays at the top; its **Details** button opens width and height, and for HTML what trusting a page allows. When more than one is active, a switch at the left of the bar says which one the buttons step; F8 and F9 still step Changes and the walkthrough, and ⌘G and Enter in the field still step Find, and each selects what it stepped. The arrows are off when there is no other change, stop, or match. When a file differs from your draft, a conflict bar sits above the others with **Compare** (the main action), **Reload from Disk**, and **Save Copy**; it reads Conflict, Changed on disk, or File unavailable, the same as the mark. The update notice, the frontmatter note, and the reason a page is held in Source appear in the status bar at the bottom.

## Math

While reading Markdown, `$E=mc^2$`, `$$x+y$$`, and paragraphs that are only `$$ … $$` are drawn as math. Edit shows the source again, and the file never changes. Money and shell variables such as `$5` and `$HOME` stay text, because an opening `$` cannot be followed by a space or digit and a closing `$` cannot be preceded by a space or followed by a letter or digit. Math is drawn from the Markdown source, so `\{`, `\\`, and `\,` work, and `\$x\$` stays text. Text like `$HOME$` still looks like math and is drawn as it. Markdown formatting inside math, such as `$a*b*c$`, is read as emphasis first, so that math stays text.
