# Requests, Notes, and Pi in detail

[Guide](user-guide.md) · [Overview](../README.md)

The guide shows the steps. This page holds the rules: what a request carries, how delivery is reported, what Notes saves, and how Sidelit finds Pi.

## Formats and the request panel

How each format opens, and how a request is made and sent:

- Markdown opens for reading in the Crepe rich editor, with GFM tables, tasks, images, links, code blocks, and drawn Mermaid diagrams. The **Read · Edit · Source** switch in the toolbar chooses between reading, rich editing, and Monaco; it starts on **Read**, and a tab or mode change returns to it. MDX shows source beside a live render that updates as you type; a syntax error keeps the last good render on screen. HTML shows the rendered page, with **Source** for its text.
- HTML and MDX open in a bounded preview surface. HTML is sanitized before it enters a sandboxed iframe; page scripts are off until you explicitly enable them.
- Standalone MDX uses the official MDX compiler: JSX, expressions, locally exported components, GFM, highlighted code, and built-in Callout, Card, Badge, and Stack components. Compiled code runs only inside the isolated preview. Imports (including dynamic imports) require a development-server preview; Sidelit does not recreate your framework runtime.
- Choose **Tools → Dev Server…** to connect to a running local URL such as http://localhost:5173. Sidelit does not start or manage that process.
- Select text to reveal **Explain / Review / Change** beside the passage. Inspect an element (the **Inspect** button shows on HTML, MDX, and server pages; Cmd/Ctrl+Shift+I works anywhere) or use **Request** in the toolbar for a document-level request. **Change** asks Pi to edit the file; it is separate from the **Edit** segment of the switch, which edits the page yourself. The composer captures bounded context and sends it to a selected Pi session.

Attached selections remain highlighted while you compose. **Hide** or Escape clears the highlight but retains the request in memory. The toolbar button always reads **Request**; a small mark beside it shows the state, even in a narrow window (at the button's corner). An unsent draft shows a hollow sand ring: click the button to resume it across tab changes and refresh. After delivery starts the mark shows the request instead, including when a receipt is missing. **Discard**, a plain word at the left of the foot, removes an unsent draft. **Copy as prompt** and **Save as note** are under **More**, beside **Send to Pi**. With one connected Pi session the panel shows a line, such as “to Pi · project”; choose it to open the picker, which also holds **Refresh**. With several sessions the picker is there from the start. A request counts as unsent once it has an instruction or a selection; opening the composer with neither and hiding it leaves nothing behind, and Quit asks nothing about it. Before Send, **Use new selection** replaces the attachment without erasing your instruction. After Send, selecting text and choosing Explain, Review, or Change starts a fresh request with an empty instruction. The earlier delivery remains in **Requests**, even if its receipt is uncertain. The panel shows the quote and **Reveal selection**, and the file's name only when the request is about a document that is not on screen. Expand **Attached context** to see the excerpt, how the selection was matched to the source, when it was captured, and the document's path; the **Request Details** switch shows those lines in the panel instead. Shortened excerpts, changed documents and unsaved drafts are disclosed. Sending an earlier captured version requires an explicit choice. There is one active composer at a time. Quick requests are held in memory; **Save as note** saves one locally. Normal Quit, window close, and Install & Restart prompt for unsent requests or unsaved note edits: **Save to Notes**, **Discard**, or **Cancel**. Save to Notes waits for local storage and never sends to Pi. A failed save, full list, or changed request cancels the exit and retains the draft. Unchanged saved notes need no prompt. Force-quit or a crash can still lose a quick draft.

Explain and Review send explicit answer-only instructions, not an edit-permission sandbox. After **Send to Pi**, the panel shows the request as text with its state: sending, queued, received, Pi is working on it, or **Turn ended, not checked**. It means Pi's turn ended and Sidelit has not checked whether the request worked. **New request** starts another. If the session is gone, **Refresh** looks for it again and **Retry delivery** sends the same request once its session is reachable. Answers stay in Pi; **Show in Rex** focuses the associated terminal without typing into it, and shows once Pi has the request and the session has a Rex terminal.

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

For Pi, Sidelit uses Pi's documented extension API, not terminal keystroke simulation. The repository extension creates a user-only Unix socket, validates project and message IDs, and calls Pi's sendUserMessage API. Busy Pi sessions receive a native follow-up message.

Install the bundled extension and agent skill with **Tools → Set Up Agents…** (no checkout is required). The dialog lists each place setup writes with its state (not installed, current, from an older Sidelit, or yours), and one button installs or updates everything that is not current or yours. It shows Pi's agent folder, with **Choose Another Folder…** and **Use the Default**. After an app update, the footer says when the extension or skill is from the older Sidelit, with **Update…**. Or, from a terminal:

```sh
sidelit setup --pi --skill --dry-run --json
sidelit setup --pi --skill
sidelit doctor --project /absolute/path/to/project --json
sidelit sessions --project /absolute/path/to/project --json
```

Setup installs versioned resources in Sidelit's user application-support directory and links them into `~/.pi/agent/extensions/sidelit` and `~/.agents/skills/sidelit`, and, when `~/.claude` exists, `~/.claude/skills/sidelit` for Claude Code. For a Pi started with another agent folder, choose it in the dialog or add `--agent-dir DIR` to setup (Pi's own name for it): the extension then goes in `DIR/extensions/sidelit`. The folder must exist. Setup remembers it, privately, in `integrations/pi-agent-folder` in Sidelit's application-support folder, so later runs of setup, doctor, and the dialog use it; `--agent-dir default` or **Use the Default** forgets it. The order is: `--agent-dir` for one run, then `PI_CODING_AGENT_DIR`, then the remembered folder if it still exists (setup says when it does not), then `~/.pi/agent`. It is idempotent, upgrades unchanged managed installations, and preserves custom or modified installations with a conflict report. Dry-run makes no changes. Run `/reload`, then `/sidelit-status` in the intended existing Pi session; setup never sends terminal input or starts another agent. Development checkouts can still use `pi -e /absolute/path/to/sidelit/extensions/pi-sidelit/index.ts`.

Doctor reports the invoked build, known running builds, installation versus live registration, project matches and a read-only socket health check. It never prompts an agent. Older running apps may report an unknown build: save, quit and reopen the intended bundle. JSON uses `schemaVersion: 1`; exit codes are 0 for success, 1 for setup conflicts or no healthy matching session in doctor, and 2 for invalid arguments or operational errors. Use `--` before a document named `setup`, `doctor`, or `sessions`.

Select text and choose Explain, Review or Change, choose the Pi target, and press **Send to Pi** (Cmd/Ctrl+Enter). General feedback works without a selection. If Pi never starts a request, for example because its login expired, Sidelit reports that after about 10 seconds and offers a retry of the same message. **Queued** or **Received** means submitted as a native follow-up; **Pi is working on it** appears only after Pi emits its user-message event. It does not mean the work is finished. Retry preserves the message ID and payload so an uncertain delivery cannot inject the same instruction twice.

If the document has unsaved changes, **Include my unsaved changes** sends them with the request, as a diff, so Pi can see them. If the diff is over 12 KiB, it is left out. It is on by default and you can turn it off. They are not on disk, so an edit from Pi can conflict with your draft; Sidelit keeps the draft and offers Compare.

The request shows when Pi finishes its turn, and the toolbar mark turns to a muted dot, which the request list also shows beside **Turn ended, not checked**. The mark for it is muted, never green. The dot goes hollow once you have opened the request. That does not mean the request succeeded. While Pi has not finished, a small ring turns beside the request; it is the only thing in Sidelit that moves on its own, and it stands still if your system asks to reduce motion. **Delivery failed** and **Delivery uncertain** show in coral, with one sentence of what to do (check the receipt, or retry with the same message ID) and the system's own text under **Details**. Sidelit then lists the documents in the project that differ from when you sent it, whether Pi changed them or something else did. Choose one to open it with only those changes marked, and **All unreviewed** to also see anything from before. Only documents are listed, not code. Notes batches show this while **Notes** is open. For quick requests, the comparison happens once when Sidelit observes the finished turn, even if another request is open. Notes batches compare when you first see their finished state. Reports are forgotten when the app quits. The native snapshot cache holds at most eight requests and has a memory limit, so older per-request comparisons may be unavailable. This does not remove the document's review marks.

End-to-end example: run `cd ~/code/site && pi` in Rex, open `src/pages/index.mdx` in Sidelit, press `Cmd/Ctrl+Shift+I`, click the navigation element, enter “Make this navigation more compact,” choose `Pi · site`, and press **Send to Pi**. After Pi edits the file, Sidelit refreshes the clean preview automatically.

Rex discovery is read-only. When Sidelit is launched from an environment with Rex available, it uses Rex's documented session inspection and terminal process APIs to find Pi blocks, their working directories, and project association. A Rex-only Pi target is shown as unavailable until the Pi extension is installed. Sidelit types into a terminal only to send a request you chose to Claude Code or Codex in a Rex pane, and only while that agent is idle with nothing typed; it never types into Pi, and setup never types into a terminal. See [The Rex pane route](#the-rex-pane-route-claude-code-and-codex).

If Sidelit was launched from Finder and cannot find Rex, run `sidelit --version` in a Rex terminal once: Sidelit remembers where Rex keeps its `rex` command. Session discovery is best-effort; select a target explicitly when more than one Pi session matches.

Pi registration works independently of Rex CLI availability. It advertises the inherited `REX_SESSION` / `REX_BLOCK`, Pi session ID, canonical working directory, and busy state. Discovery prefers related project paths, remembers an explicitly selected target per project, and never chooses the first of several matches. No Rex plugin or terminal typing is involved for Pi. Verified API baseline: Pi 1.4.0 (`@earendil-works/pi-coding-agent`); older Pi packages may require upgrading.

### The Rex pane route: Claude Code and Codex

A request can also go to Claude Code or Codex running in a Rex pane. Nothing is installed in the agent: Sidelit types the request into the pane through the `rex` command, as the same prompt **Copy as prompt** gives, and presses Enter. This is the only time Sidelit types into a terminal. It never types into Pi, which keeps its own link, and setup never types into a terminal.

Where it goes. The picker lists, beside Pi's sessions, each pane whose program Rex reports as Claude Code or Codex and whose folder holds the document, with the program's name and "Rex pane". For a document on this Mac, only this Mac's panes; for a document from another machine, only that machine's panes (through `rex --server MACHINE`), where the prompt names the document by its path there. A live page goes to panes whose folder holds its project. A pane running Pi is not listed again, since Pi's own session already is. Another agent Rex reports is listed and cannot be chosen: Sidelit cannot read its input, so **Copy as prompt** is the way to reach it. When more than one destination matches, nothing is chosen until you choose.

When it types. Rust looks at the pane again just before typing, and types nothing unless all of these hold:

- the pane runs the same program, with the same process, command, and folder, as when the list was made, and that folder still holds the document;
- the program reports, through Rex's program status, that it is idle or that its turn is done, for its own process, and reports nothing blocked (a permission, a question, a login). A program that reports no status, or one Sidelit does not know, is treated as not ready: Enter could answer a question Sidelit cannot see. A program that is working on a turn is not typed into either;
- the pane has bracketed paste on, so a line break in the request cannot send it early;
- its input box is empty, as read from the screen: Claude Code's box between its two rules and Codex's line after `›` must hold nothing but the dim placeholder. If Sidelit cannot find the box, it types nothing.

Each refusal says why and ends with "so nothing was typed"; the request stays unsent, to send again when the pane is ready.

What it types. The prompt is checked in Rust against the request (its ID, document, selection, and instruction) and an Explain or Review prompt must keep "without editing files". Control characters are removed (every C0 but line feed and tab, DEL, and every C1, so `ESC [ 201 ~` cannot end the paste early and a carriage return cannot press Enter), and a prompt over 48 KiB is refused. It goes as one bracketed paste through Rex's paste event, never as keystrokes. Sidelit then waits about half a second, reads the pane again (same program, still idle, nothing blocked, and the box now shows the paste), and only then presses Enter, as its own write of one carriage return. If any of that fails, the text is in the box and Enter was not pressed; the window says so.

What it says. **Typed into the pane** once Enter was pressed; **A turn started in the pane** when the program reports it is working; **The pane is asking you something** when it reports a question or permission; **Turn ended, not checked** when it reports its turn done. Rex cannot tie a turn to a request, so none of these says the agent read, did, or finished the request, and answers appear in the pane, not in Sidelit. When the program in the pane changes or ends, Sidelit stops following it and says so. **What changed** lists documents that differ after the turn, as for Pi, whether the agent changed them or something else did.

When it may already be there. If Rex did not answer the paste or the Enter, the request may be in the pane's box, or sent. The request says **May be in the pane** and offers **Type it again** only after you tick "I looked at the pane; it is not there". Sidelit never types a request a second time on its own, and refuses one already typed.

Only requests take this route. Notes batches still go to Pi only. **Show in Rex** focuses the pane only when you choose it; typing never focuses or moves anything. Nothing typed, no request text, and no document name or path reach the error log or Copy Diagnostics.

### Local development servers / project-aware MDX

Start your normal dev server in Rex. Choose **Tools → Dev Server…**, enter a loopback HTTP(S) URL, and open the preview. HMR continues through the server; width/height controls resize the actual viewport. Only `localhost`, `127.0.0.1`, and `[::1]` are accepted. Sidelit's own development origin (`http://127.0.0.1:1420`) is reserved.

Open the project's folder in Sidelit first to scope Pi discovery. A URL alone does not reliably identify a project; without a folder, choose explicitly from the discovered sessions.

For selection and inspection, copy `extensions/preview-bridge/sidelit.js` into the project's public assets and include it **only in development**, for example:

```html
<script src="/sidelit.js"></script>
```

Then enable **Enable inspection bridge** in Sidelit. This shipped bridge handles highlights, text context, keyboard actions, and the handshake; you do not need to implement a messaging protocol. A project that copied an older `sidelit.js` must copy the current one for ⌘K to open the command palette from inside its preview. It exposes no native APIs. Pages that disallow embedding through CSP or X-Frame-Options must enable embedding for this workflow. HTTPS with an untrusted development certificate may fail to load. Sidelit does not bypass those protections.
