# Sidelit architecture

Paths start at the repository root. Use the [safety invariants](safety-invariants.md) for the rules each feature must preserve and the [development guide](development.md#checks) for verification commands.

- [Files and document state](#files-and-document-state)
- [Editors and rendering](#editors-and-rendering)
- [Window and preferences](#window-and-preferences)
- [Requests and reviews](#requests-and-reviews)
- [CLI and integrations](#cli-and-integrations)
- [Host and remote documents](#host-and-remote-documents)
- [Testing and releases](#testing-and-releases)

## Files and document state

### Document buffers and formats

`src/documents.ts`: canonical buffers, baseline snapshots, revisions, pending external versions. `src/open-documents.ts` holds the one store, outside App, so it outlives App. `src/formats.ts`: a document's kind by its name: Markdown, HTML, MDX, or `text`, any other file, shown only in Source and read only (`readOnly` in `documents.ts`, `textWhy` in `availability.ts`); `tests/text-files.test.ts`, `browser/text.spec.ts`.

A remote identity's kind follows its name the same way (SID-100): a code or text file from another machine is `text` (`tests/remote-text.test.ts`, `browser/remote-text.spec.ts`).

### Atomic saves and canonical paths

`src-tauri/src/files.rs`: UTF-8 snapshots, SHA-256, optimistic atomic saves. `read_canonical` and `Place` open a granted canonical path one name at a time from `/` with `openat`, refusing a symlink at every step (`open_beneath`, which the host's `paths.rs` shares); `read_bytes` is for the app's own files only.

### Grants and watchers

`src-tauri/src/service.rs`: path grants, dialogs, directory watchers, narrow commands. Every read after a grant check (documents, images, preview assets, Check Links, search, request captures) goes through `files::read_canonical` or `files::save`.

### Search and checkpoints

`src-tauri/src/search.rs`, `recovery.rs`: bounded workspace file-name and content search and private, validated recovery checkpoints.

### Closing and recovery

`src/closing.ts`, `recovery.ts`: live close approvals and serialized, coalesced checkpoints.

### Reading places and reading list

`src-tauri/src/reading.rs`, `src/reading.ts`: reading places (SID-112), one private versioned file, `reading/places.json` in the app’s data folder (500 local documents, 5 MiB, newest first, never text, a newer file left alone), written after a pause and at Quit. Read and Edit keep the top block and a fraction into it, Source a line and a fraction, with Monaco’s own view state first on a tab switch. Two seconds in front keep the time and SHA-256 of the text on screen. A remote place lives in memory only.

`src/ReadingList.tsx`: the sidebar’s Reading view (SID-113), handoffs still unread (the command’s `handed` in `service.rs`, a host’s, and the machines’ lists of documents waiting), known changes and earlier reads. `reading_changes` checks the grant in memory before any look at a closed file, `open_reading` takes only an index into Rust’s startup list, asks in a native dialog before a new grant, and opens by the saved canonical name. `tests/reading*.test.ts`, `browser/reading*.spec.ts`, `tests/fixtures/compat/reading-1`.

### Clipboard pages

`src/clipboard-page.ts`, `src-tauri/src/clipboard.rs`: **Read Markdown from Clipboard** opens plain text in a read-only `clipboard://N` tab. It has no file or grant. Closing it drops the page. No recovery, reading place, baseline, notes, requests, or evidence.

### Git status

`src-tauri/src/git.rs`: read-only document status and committed text through libgit2, never the `git` command, whose repository config can run programs.

## Editors and rendering

### Rich text and source editors

`src/Rich.tsx`: Crepe transactions; `Source.tsx`: lazy Monaco, local worker, model lifecycle; `source-languages.ts`: the bundled Monaco grammars it highlights by, each loaded the first time a file needs it. `markdown-blocks.ts`: a transaction's Markdown written block by block, kept by node, and checked against a full write before Save; `tests/markdown-blocks*.test.ts` hold it to a full write through random real-editor transactions.

`src/edit-links.ts` handles plain URL paste, typed Markdown links and the link field. With eligible text selected in Edit, ⌘K opens the field for that selection. Otherwise it opens the command palette. See `browser/edit-links.spec.ts`.

### Fidelity, size limits and diagrams

`src/fidelity.ts`: frontmatter preservation and the gate at rich-editor entry, which holds back only what Crepe would lose, and the size limits: past `EDIT_LIMIT` a document opens in Source, Read draws it on request, and Edit is off; past `READ_LIMIT` Read is off too. Read never changes the document (`Rich.tsx` refuses the transaction). In Source past `EDIT_LIMIT`, marks and the outline read lines (`readAs` in `documents.ts`). `tests/crepe-roundtrip.test.ts` holds real Crepe to that; update both together.

`mermaid-block.ts` draws bounded Pele diagrams in Crepe code blocks, and `preview-mermaid.tsx` does so in MDX, without links or images. `mermaid-options.ts` holds the limit, checked on the source before drawing, since a drawing cannot be stopped once it starts. `copied.ts`: what Copy on a code block shows once the code is on the clipboard, drawn by `style.css` from `data-copied` on the button (`browser/copy.spec.ts`).

`DiagramView.tsx`, `diagram-zoom.ts`: **Expand** on a drawn diagram opens a copy of its drawing over the window to zoom and pan; the button is fixed words `mermaid-block.ts` puts after a drawing, and Rich copies the drawing from the page node by node (`browser/diagram.spec.ts`).

### Changes, navigation and reading decorations

`src/changes.ts`, `ChangesBar.tsx`: block-level changes against `Document.review`, marked by decorations in `Rich.tsx` and `Source.tsx`, and the unsaved-changes text attached to requests. `settled.ts`: the changes, the outline, and that text wait for a pause in typing; an action asks `now` for them, never the drawn value. Revert this and Mark reviewed act only when the changes now are the list the bar shows; otherwise they draw the current list and do nothing, so a person acts only on what was shown.

`RequestChanges.tsx` lists what differs when Pi finishes. `headings.ts`, `jump.ts`: outline, anchors, and `--find` pointers; `links.ts`, `ToolDialogs.tsx`: Check Links, Compare with Commit, and the rich editor's unsafe-link filter; `walk.ts`, `WalkBar.tsx`: agent walkthroughs. `find.ts`, `FindBar.tsx`: Find in the rich editor.

`selection-paint.ts`: the rich editor's selection drawn over its text alone, through the CSS Custom Highlight API where it is there, because WebKit's own fill runs out to the pane's edges beside and between blocks; the native selection stays, with a clear fill (`browser/read.spec.ts`). `math.ts`, `math-render.ts`: KaTeX drawn over text while reading.

`github-draw.ts`: GitHub alerts (a word and an icon for the marker) and footnote numbers drawn over the text while reading, as decorations built from fixed strings; `github-syntax.ts` has Crepe's writer keep alert markers and an unmatched `[^x]` bare, and the gate hold back a source that escaped one (`tests/crepe-roundtrip.test.ts`).

`html-allow.ts`, `html-draw.ts`: the allowed part of raw HTML drawn over its source while reading: bare inline pairs such as `<kbd>` by decorations, `<details>` around Markdown blocks as a disclosure whose state the reader holds, and a block complete in itself from its DOMPurify-sanitized, rechecked, rebuilt copy as a widget (`tests/html-*.test.ts`, `browser/html.spec.ts`, `tests/html-cases.ts`).

### Export and print

`src/export-draw.tsx`, `export-page.ts`, `export-style.ts`, `export.css`: File → Export as HTML… and Print…. `export-draw.tsx` draws the draft in an unseen, read-only `Rich` copy (its `copy` prop), waits for its images and math, and draws code and diagrams from the document's code blocks; `export-page.ts` builds the page from that drawing with its own tables of elements and attributes, sanitizes it with DOMPurify, and checks it again (`checkExport`); `export-style.ts` is the light theme, the fonts, and KaTeX's stylesheet with its fonts inside.

`service.rs`'s `export_html` writes the file where the native Save dialog chose, and `print_page` prints the window, which shows only `#sidelit-print` in print (`tests/export-page.test.ts`, `browser/export.spec.ts`).

## Window and preferences

### Application state and editor history

`src/App.tsx`: tabs, workspace, document views, and all state. `Toolbar.tsx`, `Sidebar.tsx`, `StatusFooter.tsx`, `Welcome.tsx`, and `Dialogs.tsx` (every dialog and prompt) take props and callbacks; `key-handler.ts` is the keydown hook, `Icon.tsx` the shared icons. The one `panel-slot` stays in `App.tsx`.

`tests/app-mount.test.tsx` mounts the app on a mocked backend and holds the editors and composer to one mount through appearance, sidebar, and toolbar changes; a test file that mounts the whole app imports it once in a `beforeAll`, so the first test is not timed for loading it. `tests/setup/mutation-observer.ts` runs before every unit test file and has happy-dom's MutationObserver hold its listeners, which a garbage collection otherwise silences.

Route native Undo/Redo to the active editor, not WebKit's undo manager; disk reloads clear editor history. A tab switch keeps it (SID-50): `Rich.tsx` leaves the page, its ProseMirror history (carried to the new editor's schema by `kept-history.ts`), and the page it loaded as, beside the text it showed; `Source.tsx` leaves the Monaco model. Each is used only when the draft is exactly that text on return, else the editor starts fresh.

Closing the tab drops them (`disposeRich`, `disposeSource`, which also clears the model's text so Monaco cannot give its undo steps to a reopened file). Memory only, at most 12 rich editors keep one, and returning is no edit (`changing`), so it never reaches the draft.

### Panel layout

`src/layout.ts`: whether the composer and Notes are a column beside the document or float over it, and when a narrow window closes the sidebar. They render into one slot in `App.tsx`, so crossing the width never remounts them.

### Menus and keyboard actions

`src-tauri/src/menu.rs`, `src/shortcuts.ts`, `availability.ts`, `roving.ts`: the native menus as data, one table of actions and keys that the key handler, Help, and the user guide share (`tests/menu-table.test.ts` holds it to the Rust menu), why an action is off, and one-Tab-stop lists for the tree and tabs.

The desktop Vite build reads [Tauri’s target platform](https://v2.tauri.app/reference/environment-variables/) for key labels. The Mac uses modifier glyphs. Linux and Windows show Ctrl for the primary modifier. The Save state and both directions of each document bar use the same command table as Help. This affects labels only. Browser tests default to the Mac interface. Platform-specific accelerator conflicts still need desktop verification.

### Show switches and command palette

`src/shown.ts`, `command-list.ts`, `CommandPalette.tsx`: the six named Show switches (off by default, one bounded key in localStorage, one reader and one writer), what the ⌘K palette lists from the action table with each action's `whyOff` reason, and the palette itself. It runs entries through `actionRef` in `App.tsx`, the same path as a menu click or key, after it closes. A switch changes only what is drawn.

### Context menus and Finder

`src/Menu.tsx`, `Sidebar.tsx`, `service.rs`'s `reveal_in_finder`: Reveal in Finder (SID-104), the one item of the menu a right-click or Shift-F10 opens on a row of Files or Changed. `ContextMenu` is `Menu`'s popup, roles, and keys opened at a point; the browser's own menu is held back on those rows only.

Rust refuses a remote identity, checks the grant and canonical identity (`reveal_target`, tested apart from the reveal), and hands the canonical path to the opener plugin from Rust, so the window has no opener permission; a `desktop-test` build stops after the checks, and another system than macOS gets a sentence. Its refusals name no file (`browser/reveal.spec.ts`).

### Settings

Sidelit → Settings… (⌘,) opens `src/SettingsDialog.tsx`. General, Appearance, Fonts and Updates share a stable dialog size. Desktop windows put the Show switches beside the appearance controls. Narrow windows stack settings in a single scrolling panel and keep the tabs and Close button visible. General opens first and Sidelit remembers the selected section for the session. Menu actions and settings share setters in `App.tsx`. `Surface.settings` in `availability.ts` keeps those actions available during the dialog. See `browser/settings.spec.ts`.

`App.tsx` owns the reading preferences used by Settings and the workspace reader. Standalone readers own their own preferences. Both use `useReadingPreferences`, `PaperChoices`, `ReadingType` and `ReadingSwitches` in `src/scorro/Appearance.tsx`. The reader captures its passage before a type change from either Settings or Aa. The Fonts tab previews the chosen reading type separately from the editor font stored under the existing `readingFont` key. The reading window puts the Scorro palette on `.app` so `src/reading-workspace.css` can map it to interface colors for the layout and its sibling dialogs. The editor theme stays on the document root. `browser/reading-appearance.spec.ts` pairs opposite themes and checks menus, contrast, keyboard dismissal and reading position. `browser/scorro-pdf.spec.ts` checks paper changes with a PDF open.

Recovery's choice stays in Session & Recovery, which Settings opens, so turning it off keeps its one button.

### Appearance and themes

`src/appearance.ts`: bounded font-size settings and the independent mode, light theme, and dark theme. `resolvedTheme` derives the current theme. `readAppearance` migrates `themePreference` in memory and honors an older app's change. Only a deliberate choice calls `saveAppearance` for the versioned `appearance` and old key through `windowStore`. Unknown theme ids are kept, and a newer record leaves both keys alone. `src/fonts.ts`: saved interface, editor and code fonts checked against this run's list (SID-110).

`style.css` owns every color, one block of roles per theme; `src/themes.ts` reads those blocks for the isolated preview, and `tests/palette.test.ts` holds each theme to the contrast bands. Fonts and OFL notices are bundled offline. The three Stillwater themes take their values from Stillwater's `palette.js`: `src/stillwater/` is a copy of its export, and `node scripts/stillwater-roles.ts ../stillwater` refreshes the copy and the blocks (`tests/stillwater-roles.test.ts`).

The [design guide](../DESIGN.md) describes the desktop conventions and Scorro reading defaults. The [roadmap](../ROADMAP.md) separates the experimental reader from the shipping application.

### Fonts

`src-tauri/src/fonts.rs` lists selectable macOS font families and those with a fixed-pitch regular face for Settings. Other platforms and `desktop-test` builds return empty lists.

### Window frame

The transparent title bar shows the window background set by `src-tauri/src/frame.rs`. Reading View, Home and PDF tabs use the selected paper. Editors use the interface theme. The app sends the current color for `frame-color` and the mode and both chrome colors for the private `frame-appearance.json` cache (version 1). Paper supplies the same color for both appearances. At launch System uses the current macOS appearance. A newer cache is left alone and the old color used. `tests/frame-color.test.ts` holds the first-launch color to `style.css`.

### Error handling and diagnostics

`src/Contained.tsx`, `ErrorScreen.tsx`: a part of the window that fails alone shows a message in its place; when App fails, the error screen lists unsaved drafts with Save, Save a copy, Copy Diagnostics, and Reload Window. `src/error-log.ts`, `src-tauri/src/log.rs`: the bounded, private error log, window errors, and the panic hook. `src/diagnostics.ts`, `src-tauri/src/clipboard.rs`: Help → Copy Diagnostics, through the native pasteboard on macOS. `tests/error-screen.test.tsx` makes parts fail by mocking their modules.

## Requests and reviews

### Selections, previews and delivery

`src/inspection.ts`, `selection-dom.ts`, `SelectionActions.tsx`, `FeedbackComposer.tsx`: bounded selection snapshots, verified highlights, Explain/Review/Change and in-memory request drafts. `review.ts` / `ReviewPanel.tsx` collect saved review notes and export them as Markdown; `prompt.ts` copies a request as the same prompt Pi receives (kept identical to `extensions/pi-sidelit/protocol.ts` by `tests/prompt.test.ts`); `src-tauri/src/review.rs` owns bounded private storage.

Batch IDs, targets, and payloads are saved before delivery; restored captures require acknowledgment. `Preview.tsx` hosts isolated HTML/MDX, including the MDX source-and-render split, and opt-in dev-server inspection; `agents.rs` and `extensions/pi-sidelit/` own local delivery.

### Review baselines and request snapshots

`src-tauri/src/baselines.rs`, `src/baselines.ts`: saved review baselines, so marks outlast a closed tab or restart. `src-tauri/src/requests.rs`: project documents as they stood when a request went out, in memory only.

### Evidence

`src/evidence.ts`, `EvidenceBar.tsx`, `evidence-draw.ts`: Show me (SID-114), a passage in Read paired with lines of another open tab on this Mac. `evidence.ts` finds the lines and matches them only once, `useEvidence` keeps the pairs until their report closes and reads only open documents, and `Rich` draws each excerpt as a widget under its verified quote or, when the passage changed, apart at the end. Never in a draft, a request, or a saved file (`tests/evidence.test.ts`, `browser/evidence.spec.ts`).

### Agent answers

`src/RequestAnswer.tsx`, `AnswerText.tsx`, `answerLine`/`answerStatus` in `request-view.ts`, `Requests.answer` in `requests.ts`: Pi's answer to an Explain or Review under its request, in the composer and the Requests tab, drawn from its Markdown by `AnswerText.tsx` with a fixed list of elements (`tests/answer-text.test.tsx`).

The extension keeps it (`answer` on the Pi link, `answers: true` in the registration), `agents.rs`'s `agent_answer` asks a session here, and `remote/pi.rs`'s `pi_answer` asks through the host (`piAnswer`, `piAnswers` in `hello`, `host/src/pi.rs`); `tests/pi-bridge.test.ts`, `browser/answer.spec.ts`.

### Request history

`src-tauri/src/history.rs`, `src/request-history.ts`: the request history kept across a restart (SID-45). `history.rs` is one private file, `history/requests.json` in the app's data folder (folder 0700, file 0600, temporary file and rename, opened without following a link), with a `version`; Rust bounds it on write and on read (100 requests, 64 KiB an answer, every other string, 4 MiB, the oldest going first), drops an entry it cannot read rather than the file, and refuses to write beside a file it cannot read or a newer Sidelit's.

An entry is what the Requests tab shows: the person's words, the quote and its context, the document (a remote identity too), the target's label, route, agent and machine, the time, the last state it reached, and an Explain or Review's answer with its flags; never the unsaved changes attached (only that there were), the captures of `requests.rs`, a review's verdict, or an unsent draft.

`request-history.ts` is pure (`toSaved`, `fromSaved`, the fixed sentences); `Requests` in `requests.ts` loads it once at startup, writes it after a pause (`HISTORY_DELAY_MS`) only when what is kept changed, and a request only once its delivery has an outcome (before that it may be no more than a draft), once more on Quit and update (`flush`; a failed write is said and does not stop the exit), and clears it (`clear`, behind **Clear History…** in the Requests tab and the action table's `clear-history`, which asks once; a request whose turn is going, and the one the composer holds, stay in the list and are never kept, marked `forgotten`; a file Rust could not read is cleared too, and a newer Sidelit's, or one larger than this version writes, never).

A request read back (`restored` on `SentRequest`) is from before the restart: Rust's memory of what it sent is gone, so it is never followed, checked, asked for an answer, retried, sent again, revealed, or given What changed; its answer is drawn as any is. `tests/request-history.test.ts`, `browser/history.spec.ts`, `history.rs`'s tests, `tests/fixtures/compat/history-1`.

### Review verdicts

`src-tauri/src/verdicts.rs`, `src/verdicts.ts`, `VerdictBar.tsx`: `sidelit review` (SID-101), an agent waiting for the person's one verdict on a Markdown document. On a Mac the command makes a private folder and socket in the temporary folder and passes it with the request; `verdicts.rs` checks it is private and the command's, connects, and takes its closing as the review withdrawn. Through a host it is `reviewRequest` behind the `reviews` capability (`remote/link.rs`, `host/src/reviews.rs`, `docs/host-protocol.md`, "Reviews").

Rust issues each review id, keeps at most 20, replaces one of the same document, assembles the verdict's text from the window's notes (quote and words only), and enforces every bound; `verdicts.ts` is the window's store outside App, `VerdictBar.tsx` the bar in its own slot (`bars.ts`) and the notes in the panel slot. `browser/review.spec.ts`; the host's end-to-end test drives the real command against a stand-in app.

## CLI and integrations

### Command line and file handoff

`src-tauri/src/cli.rs`, `main.rs`: CLI parsing, nonblocking handoff receipts, single instance, macOS file-open events. `cli.rs` also parses `sidelit review` and holds its output and its no-verdict sentences, for both crates.

For ordinary nonempty CLI opens on macOS, [running_mac.rs](../src-tauri/src/running_mac.rs) can write the pinned single-instance plugin's message directly after the existing CLI validation. It checks the peer UID and executable path on the connected socket. If the fast path is unavailable it falls back to launching the bundle. Once writing begins, a failure ends this request to avoid duplicate delivery. The receiving plugin still runs first and uses the usual parser, grants, queue, focus rules and private acknowledgment file. Check socket naming and framing against the plugin source on every upgrade. The [wire and peer tests](../src-tauri/src/running_mac.rs) complement the packaged handoff checks.

### Arrival notifications

`src-tauri/src/arrivals.rs`, `arrivals/mac.rs`: one macOS notification per burst of documents an agent hands over (the `sidelit` command, a host's `openRequest`, a machine connecting with new documents waiting) while the window is not focused. Pure decision and fixed words (a count and a machine label, never a file name, path, or text); posting through UserNotifications only from an app bundle and never in a `desktop-test` build.

The window's switch, **Sidelit → Notify When a Document Arrives** (on by default, `notifyArrivals` in `windowStore`), reaches Rust through `set_notify`; a burst waits for it.

A document that arrives while the window is on screen but not focused leaves it there (`held`, judged before the request is queued; `enqueue_then` and `Sink::queue` take `forward`), and the window comes forward as before whenever no notification can say so: the switch off or unknown, macOS refusing, the window hidden or minimized, or a notification that was not posted after all.

### Integration discovery

`src-tauri/src/integrations.rs`: embedded Pi/skill setup, read-only diagnostics, build identity. Preserve custom installations; never type into a terminal during setup. Setup links the skill for Claude Code where `~/.claude` exists, and `--agent-dir` names the agent folder of a Pi that does not use `~/.pi/agent`, which setup remembers in `integrations/pi-agent-folder` (private, one path; `--agent-dir default` forgets it).

`agent_folder` decides the folder for setup, doctor, the dialog, and Copy Diagnostics: `--agent-dir`, `PI_CODING_AGENT_DIR`, the remembered folder if it still exists, `~/.pi/agent`.

### Setup dialogs

`src-tauri/src/setup.rs`, `src/SetupDialogs.tsx`, `src/setup-notice.ts`: set-up from inside the app. Sidelit → Install Command Line Tool… links `~/.local/bin/sidelit` to the running app, replacing only a link to another Sidelit app the person was shown, never in a `desktop-test` build; Tools → Set Up Agents… shows each place setup writes in `integrations.rs`'s words, installs what is missing or older, and chooses Pi's agent folder in a native dialog in Rust. The window passes no path.

The footer says once per version when something setup installed is from an older Sidelit, and the welcome page offers both until one is used or dismissed (one bounded localStorage key each, read and written only in `setup-notice.ts`).

### Agent skill

`skills/sidelit/SKILL.md`: portable agent instructions for opening documents and safe external edits.

### Review hooks and Pi tool

`src-tauri/src/hooks.rs`: agent hooks that run a review by themselves (SID-101), shared by both crates through `#[path]`. `sidelit hook claude-code` (and `sidelit-host hook claude-code`) is Claude Code's `PermissionRequest` hook for `ExitPlanMode`: it reads the bounded input, reviews the plan file Claude Code names or a private staged copy in the cache folder, and prints allow or deny or nothing.

Setup of the hook, opt-in only (`sidelit setup --claude-hook [--remove]`, `sidelit-host setup --claude-hook`, the Claude Code plans row in Set Up Agents, `integrations.rs`'s `set_hook`), edits Claude Code's `settings.json` by splicing text found with its own JSON scanner, checks the result parses to exactly the expected value, and writes by temporary file and rename.

Pi's `sidelit_review` tool is in `extensions/pi-sidelit/index.ts` (`tests/pi-review-tool.test.ts`); the host's `the_plan_hook_decides_only_for_the_persons_verdict` drives the real hook against a stand-in app. Codex has no hook: its hooks have no plan event (see `VERIFICATION.md`).

### Claude Code requests

`src-tauri/src/claude_link.rs`, `claude.rs`: requests to a Claude Code session running on this Mac, in any terminal, through its hooks (SID-40).

`claude_link.rs` is the hook's side, shared by both crates through `#[path]`: `hooks.rs`'s `command` hands it `SessionStart`, `Stop`, `UserPromptSubmit`, `StopFailure`, and `SessionEnd`; on `SessionStart` and `Stop` it runs in the background (`async`, `asyncRewake`) as a waiter with a private socket and an entry in its folder (`sidelit-claude` in the person's own temporary folder on macOS, from `confstr`, `/tmp/sidelit-claude-UID` elsewhere), and the others record ids and states in the session's turns file.

`claude_sessions.rs` lists the sessions whose folder holds the document, sends one request by the id it listed, follows it, and asks for the answer; it is shared by both crates through `#[path]` too (with `agent_types.rs`, the shapes of a target, a receipt, and an answer), so the host does on its machine exactly what the app does on a Mac. `claude.rs` is the app's: its commands, the grants, and the Notes batch over that.

A debug build takes the hook's folder from `SIDELIT_TEST_CLAUDE_FOLDER`, so a test that runs the real binary never joins the person's own sessions; a release build reads only the real one. Setup is its own choice (`sidelit setup --claude-requests [--remove]`, the Claude Code requests row in Set Up Agents, `integrations.rs`'s `set_requests`), through `hooks.rs`'s settings editing (`Switch::Requests`). `claude/tests.rs` runs the real waiter in a thread; `browser/claude.spec.ts`; `VERIFICATION.md` has the runs against real Claude Code.

For Claude Code on another machine, see `host/src/claude.rs` and `remote/claude.rs` below.

## Host and remote documents

### Host process, installation and shared Rust modules

`host/`: the Sidelit host, a headless process that serves a machine's documents to the app ("host" is the process, "machine" the computer; Rex calls machines hosts). Its own crate with its own `Cargo.lock` and no Tauri, GTK, or WebKit, built static for Linux, and for Apple Silicon Macs.

One binary: `sidelit-host serve` serves Markdown under a root, and to a client that lists `textFiles` in its `hello` any other UTF-8 file there but HTML, MDX, and the known stores of keys (`paths.rs`'s `served` and `secret`, a second line, not the boundary; `docs/host-protocol.md`, "Code and text files") (with `--detach`, in the background, `host/src/detach.rs`: it takes `host.lock` in the socket folder for its life, refuses only a host that answers `listening`, opens the port, ignores SIGHUP and forks before any thread, and returns only once the child has `setsid`, bound the socket, and put its standard streams on `/dev/null`; `doctor` gives its pid from the socket's `status`, and `sidelit-host stop` ends the one process listening on the socket, by its peer's pid, never by name), and the images it names (`image`, base64 in one line), read only, over loopback with a token or over standard input and output, and passes the app's request about a document it serves to a Pi session of the same user on its machine whose project holds it (`host/src/pi.rs`: `piSessions`, `piSend`, `piStatus`; the `piRequests` capability in `hello`), never writing a document; started through a link named `sidelit`, it is the machine's command for agents and hands a document to the connected app over a private Unix socket.

`host/src/waiting.rs`: the one state a host keeps, the list of documents waiting (requests no app took), in `$XDG_STATE_HOME/sidelit/waiting.json`; the rule for it is in `docs/host-protocol.md`, "What a host keeps". It compiles `files.rs`, `cli.rs`, and `pi_link.rs` (the Pi registry and socket rules the app's `agents.rs` uses too) from `src-tauri/src` with `#[path]`, so a change there must build in both crates. `docs/host-protocol.md` is the protocol.

`host/src/setup.rs`: `sidelit-host setup` installs the skill for Codex and Pi (`~/.agents/skills`), when `~/.claude` exists Claude Code (`~/.claude/skills`), and when Pi's agent folder exists (decided as `agent_folder` decides it) the Pi extension, with `integrations.rs`'s rules, copied and held identical by a test (change both together), and `sidelit-host doctor` is read only.

`scripts/install-host.sh`: the release's one-command install (never sudo, never a profile edit, never a `sidelit` it did not link), tested by `scripts/test-install-host.py`; `.github/workflows/host-build.yml` builds the static Linux releases and the Apple Silicon one, in CI and for each release.

### Tailnet devices

`host/src/tailnet.rs`, `host/src/tailscaled.rs`: the host's opt-in listener on the machine's own Tailscale addresses (SID-35), the first step toward a client with no Rex, such as a phone.

`tailscaled.rs` speaks the LocalAPI by hand over its Unix socket (status for the machine's own user and tailnet addresses, whois for each peer), with the pure rules (which addresses count, who may connect) apart from the asking; `tailnet.rs` is the state file (`tailnet.json` beside `waiting.json`), the pairing code, the device gate `protocol::serve_gated` takes in place of the loopback token, the listener, and `setup --tailnet`, `pair`, `devices`, `unpair`.

A debug build reads `SIDELIT_TEST_TAILSCALED` and `SIDELIT_TEST_TAILNET_BIND` so `host/tests/host.rs` can run the real binary against a stand-in `tailscaled`; a release build reads neither. No Sidelit app uses it yet; `docs/host-protocol.md`, "Devices on the tailnet".

### Remote client and transports

The desktop and CLI share [the Rex setting](../src-tauri/src/remote/rex/preference.rs). Each process keeps one choice so live connections keep their original route. With Rex off, native executable lookup stops before scanning PATH, including for Pi discovery, diagnostics and pane actions. The app reconnects only to remembered destinations on the native SSH list. The other labels and tints stay saved. [SSH tests](../src-tauri/src/remote/ssh/tests.rs) exercise a real host with a recording Rex executable in the search path, and [browser checks](../browser/remote-ssh.spec.ts) cover both directions of a restart.

`src-tauri/src/remote/`: documents on another machine, read only, through the Sidelit host there, and requests about them to Claude Code there through its hooks (`claude.rs`: the sessions a host with `claudeRequests` lists for an open remote Markdown document, one request sent once by the target id Rust listed with the prompt checked against it, each of the host's codes said in fixed words and an unknown one taken as possibly sent, status and answer bounded again, in memory only; `claude/tests.rs` runs a scripted host, and the real host with the real waiter) and to Pi there (`pi.rs`: the sessions a host lists for an open remote document, one request sent with the document named by its path there, receipts, and what changed among the documents open from that machine, in memory only; a request about a remote document is refused by every local delivery path, and a local one by these).

`rex.rs` finds and runs the `rex` command (Rex puts it on PATH only in its own terminals, so a `sidelit` run that opens something or prints its version notes `REX_BIN_DIR` in `integrations/rex-folder` for an app started from Finder: private, one path, read only from an owned file in an owned private folder, and never written by `doctor`, `sessions`, or `setup`; machines it lists, the host found with `sidelit-host listening` in the app's own session, labeled exactly `sidelit-link` (a session named `Sidelit` from before is never used or changed), and started when none answers with `serve --detach`, so no tab is left, falling back to `serve` in the pane only for a host that exits 2 for the flag, and the app never stops a host; the port forward under a script that stops it when the app goes); `ssh.rs` is the same three steps over `ssh` for a machine the person added (the destination checks, `Store` for `integrations/ssh-machines`: private, versioned, at most 16, never read or written in a `desktop-test` build, a newer Sidelit's left alone; the fixed commands; and one `ssh -W` child whose standard input and output are one end of a `UnixStream::pair()` that `link.rs` takes once as its connection, `Local::Pipe`, so there is no socket file, no port, and no wrapper script: the child reads end of file and ends when the app does, and a failed connection says why from the child's bounded standard error, `Reach::explain`; `ssh/tests.rs` runs a stand-in `ssh`, asserts every argument, and in one test the real host); `link.rs` is the protocol client, which reconnects, re-arms watches, and asks for each machine's documents waiting; `mod.rs` holds the `remote://MACHINE/PATH` identities, the grants, the lists, and the commands, `remote_image` among them, which judges an image's bytes itself, and `remote_linked`, which grants the code or text file a link in an open Markdown document there leads to, under the same folder rule (`Grants::readable`: Markdown by its own grant or its folder's, a code or text file only by its own, a page never).

`docs/development.md` describes the commands and events.

### Remote documents in the window

`src/remote-id.ts`, `remote.ts`, `RemoteDialog.tsx`: the window's side of documents on another machine.

`remote-id.ts` is pure (identities, state words, links resolved against a remote document, a link to a code or text file being Rust's to open through `remoteLinked`, the remembered machines); `remote.ts` the `Machines` store of states, remembered labels (one bounded localStorage key, `remoteMachines`), and documents whose host was replaced; `RemoteDialog.tsx` File → Open on Another Machine, with each machine's documents waiting and Add a Machine over SSH… (Rust asks the one question; `browser/remote-ssh.spec.ts`); the footer's notice says how many wait (`browser/waiting.spec.ts`).

A remote document is an ordinary `Documents` entry, read only: `api.ts` refuses a remote identity in every local command (and a local path in `remoteImage`), and `documents.ts`, `recovery.ts`, `baselines.ts`, `availability.ts`, and `App.tsx` keep it from edits, Save, checkpoints, saved baselines, notes, and requests to this Mac's Pi; a code or text file there is kept from all of those and from every request, and no Pi session or pane there is asked about it.

A request about it goes only to a Pi session on its machine (`remoteAgentTargets`, `remoteSend`) or a Claude Code session there through its hook (`remoteClaudeTargets`, `remoteClaudeSend`, followed by `remoteClaudeStatus`, where `Unfollowed`'s `later` in `messages.ts` means ask again and change nothing), once one there can take it; `requests.ts` routes by the target's `machine`.

A session there that can take one is never hidden behind why Pi there could not be asked: the reason stands beside it, in the footer (`sessionsThere` and `listedTargets` in `agent-targets.ts`). When nothing there can, the composer names `sidelit-host setup --claude-requests` (`claudeThere` in `remote-id.ts`). `browser/remote.spec.ts`, `browser/remote-pi.spec.ts`, and `browser/remote-claude.spec.ts` fail on any local call with one; `tests/remote-claude.test.ts`.

### Machine switcher

`src/machine-list.ts`, `MachineSwitcher.tsx`, `MachineFiles.tsx`: the machine switcher at the top of the sidebar (SID-102).

`machine-list.ts` is pure: each machine's row in words, the counts, and `remoteMachineLooks` (a tint per remembered machine and Sidebar shows, a key of its own beside `remoteMachines`, kept in `Machines`); the switcher and its menu replace the heading only once a machine is remembered or connected (`switcherShown`), so with one Mac the heading is as before and nothing calls Rex; `MachineFiles.tsx` lists what waits from the chosen machine, what is open from it, and the folder granted there (`Machines.folders`, in memory only), with `RemoteDialog.tsx`'s rows; a machine away keeps its last list greyed (`Machines.away`, from the `away` mark `remote/mod.rs` puts on the list it sends when a link drops).

This Mac's folder tree is drawn by `Sidebar.tsx` in one place under them, hidden while another machine is shown, so it is never mounted again by a switch. Records keyed by a machine's label are read with `own` and kept with no prototype (`byLabel`, `remote-id.ts`). The sidebar follows the active document. Its key, Control-M, has no menu item (`control` in `shortcuts.ts`) and is taken only while the switcher is drawn; `browser/machines.spec.ts`.

### Remote reviews

`host/src/reviews.rs`: the host's side of `sidelit review`: one waiting command and the app's answer, nothing kept.

### Claude Code on the host

`host/src/claude.rs`: requests to a Claude Code session on the host's machine, through its hooks (SID-107): `claudeSessions`, `claudeSend`, `claudeStatus`, and `claudeAnswer` behind the `claudeRequests` capability in `hello` (`docs/host-protocol.md`, "Requests to Claude Code").

It is `claude_sessions.rs` with the host standing where the app stands on a Mac: the document checked as a read is (`Root::opened_here`), the prompt checked again, every refusal a code from one table of the shared sentences (a test fails on a sentence without one), and what it sent kept in memory only. `sidelit-host hook claude-code` is the same hook as the app's, and `sidelit-host setup --claude-requests [--remove]` its switch (`host/src/setup.rs`, with `hooks.rs`'s settings editing); `doctor` says whether it is on.

`host/src/claude/tests.rs`; `host/tests/host.rs` runs the real binary as the hook and as the host.

### Rex panes

`src-tauri/src/panes.rs`, `panes/screen.rs`: requests typed into Claude Code or Codex in a Rex pane, on this Mac or, through `rex --server`, on a remote document's machine. Rust lists the panes whose folder holds the document, names each by an id from its own listing, and builds every `rex` argument; the window passes only that id and the request, and the prompt is checked against the request. `screen.rs` reads each agent's input box from the pane's screen.

`panes/tests.rs` runs a stand-in `rex`; `docs/requests.md`, "The Rex pane route", has the rules for the person.

## Testing and releases

### Desktop isolation

`src-tauri/src/test_window.rs`, `scripts/focus_guard.py`: `desktop-test` builds run unseen and never take focus; the guard fails a run that does. `SIDELIT_TEST_VISIBLE=1` shows the window, and takes focus.

### Browser tests and view checks

`browser/`: Playwright specs for the main flows on the real frontend in headless Chromium. `mock.ts` is the mocked backend: a fake disk, every call recorded, replies that can be held. `drift.spec.ts` fails on a command in `src/api.ts` that is neither mocked nor listed in `NOT_MOCKED`. `views.spec.ts` runs the machine checks of "Checking a view" on every view in `views/views.ts`; a finding fails unless `views/known.ts` lists it, and a listed one that stops occurring fails too. `view-checks.spec.ts` shows each check catching a fault.

`pnpm test:views` runs the other two view configurations in a separate CI job. No test hooks in the app. `scripts/webkit-shot.py`, `webkit-init.mjs`: a picture of the real frontend in WebKitGTK on a headless Linux machine, with the specs' mocked backend, for what Chromium draws differently; for looking, not a test (`docs/development.md`).

### Performance

`bench/`, `browser/*.perf.ts`, `src-tauri/examples/folder-bench.rs`: benchmarks; `docs/performance.md` has the budgets and recorded numbers, and `tests/performance.test.ts` holds them loosely (scaling, and wide misses only).

### Compatibility tests

`scripts/compat.py`, `src-tauri/src/compat.rs`, `host/src/compat.rs`: the `compat` CI job checks this version against the previous release's tag, both ways (SID-25): each release's real writers write every saved format and the other's real readers read it (these test modules do nothing unless their variables are set), the Pi extension and the preview bridge each against the other's messages, and the app's tests of the real host against the previous release's host. A new saved format needs a writer, a reader, and a check there.

A part the previous release cannot join is printed as skipped; `docs/development.md` has the options.

### Versioned formats and command output

`COMPATIBILITY.md`: the promises, the command's flags, exit codes, and `--json` shapes, every saved and exchanged format with its version, and which app and extension versions work together. `src-tauri/src/documented.rs` (tests only, shared with the host's tests) holds the shapes and codes to the page: a test runs the real commands and fails when either changes without it. `tests/fixtures/compat/0.12/` is what 0.12 wrote and sent, made by its own code, and its Pi extension and `sidelit.js`; readers are tested against them.

`src/storage.ts` is the one reader and writer of the window's localStorage, and leaves a newer version's alone; `src/bridge.ts` the preview bridge's format; `ProtocolNotice.tsx` what the composer and Notes say when a session's extension speaks no protocol this app can use.

### Updates and channels

`src-tauri/src/updates.rs`: signed updater commands and the update channels (SID-108): Stable (the default) and Nightly, each with its feed fixed in this code (Stable is `tauri.conf.json`'s endpoint today; Nightly is `releases/download/nightly/latest.json`) and the window sending only the channel's word.

The choice is kept by Rust in `updates/channel.json` in the app's data folder, one private file (0600 in a 0700 folder, written by temporary file and rename, never following a link): versioned JSON `{"version":1,"channel":"stable"|"nightly"}`, absent means Stable, a newer version's file is left alone and read as Stable, and the window says so in Settings; commands `get_update_channel` and `set_update_channel`, and `check_update` takes the channel's word.

A nightly is versioned like `1.0.1-nightly.20261212`, which sorts between 1.0.0 and 1.0.1, so updates never go backwards; on Stable with a nightly installed, a check that finds nothing newer says so instead of "up to date". Only a `desktop-test` build may take an endpoint from config, so `scripts/updater-smoke.py` can point both channels at its own local feed; a release build takes an endpoint from nowhere but the code.

Nightly reuses the archive URL. Before starting Quit for a Nightly offer, `installOfferedUpdate` in `src/App.tsx` refreshes the manifest. A changed version needs another click. A failed check or withdrawn offer stops the install. Rust still verifies the approved version and signature in case the archive changes during Quit. See `browser/update-channel.spec.ts`.

`src-tauri/examples/update-manifest.rs` verifies release signatures and versions; `.github/workflows/release.yml` publishes installers and the update feed.

## Sidelit Reading View

[Scorro](document-engine.md) lives in [packages/engine](../packages/engine/README.md). Sidelit owns the window, [reading view](../src/ReadingView.tsx), controls and navigation. Ordinary Markdown occupies the active document pane. Only an explicit preview from the classic workspace uses a dialog. The input is a snapshot of the current buffer, including unsaved text. Accepting an update replaces that snapshot. Existing save, export, recovery, request and review code still owns the document.

By default, the [direct opening path](../browser/scorro-direct.spec.ts) defers the editor and fidelity check on new and restored Markdown Read tabs. A plain CLI or host handoff follows the same preference. Background tabs wait for activation. [Search in Files](../src/scorro/line-match.ts) matches the selected source line against visible spans and offers Source for hidden syntax. Back restores the originating passage if the revision still matches. Explicit Source, CLI jumps, reviews, conflicts and a recovered request keep their workspace controls. Its temporary `editorPending` state is internal. Recovery stores the ordinary rendered mode. Choosing Edit runs the normal gate against the latest buffer. Switching tabs releases the page and its worker. The annotation writer remains attached to the tab. Closing follows normal save, request and verdict approvals. The last close reveals Home. Home and the Reading list share [reading rows](../src/ReadingList.tsx) for local documents, host handoffs, connection state and progress. Taking a waiting entry remains explicit. Both views use the same grant checks. Remote places stay in memory. A direct visit counts as read only after the full page is ready and foreground time has elapsed.

Both consumers use `src/scorro/Reader.tsx`. The loader owns one worker per input and terminates it on completion or cancellation. Opening a desktop reading tab, loading the reading surface or choosing a playground file can start one empty parser worker in advance. It gets no text until a valid load claims it. An unused worker expires after 15 seconds. The surface also requests the local Plex Serif weights used for prose, headings and emphasis. Above 32,768 UTF-16 units, the [opening preview](#progressive-layout) can appear while the worker starts. Otherwise the worker tries a 1,024-unit preview, extending it to 16,384 if the shorter prefix yields fewer than two complete blocks. [The shared surface](../packages/engine/src/surface.ts) replaces a provisional prefix with the full parse and appends DOM blocks in batches. Indexed search and the outline use the complete model once the surface supports navigation. Settings and Back operate on a block and a fraction of its height. [Reading preferences](../src/scorro/preferences.ts) use a versioned window record. Only an explicit change writes it. Article text, marks and navigation history stay out of that record.

The two readers share [highlights, questions and thoughts](../src/scorro/Questions.tsx), the numbered Contents sidebar and the Aa panel. [Paragraph actions](../src/scorro/ParagraphAction.tsx) use native selection on a registered paragraph. The playground keeps annotations and bookmarks in memory. Local desktop files keep explicit bookmarks in the private annotation record. Remote and clipboard tabs use temporary annotation memory scoped to the tab. They never request a native annotation record or the question library. Links and figures on another machine use the same host grants as the workspace. Clipboard pages have no file resolver. Automatic reading history has its own lifetime.

The [playground](../playground/main.tsx) accepts one browser File at a time and keeps marks in memory. Only the bundled waves sample supplies figure bytes. Its identity comes from the selected sample object. An uploaded copy with the same filename cannot opt into image loading. The production site disallows network connections through its content security policy. See [playground checks](../browser/scorro-playground.spec.ts).

Home and Library share [reading rows](../src/ReadingList.tsx). Display titles come from filenames without opening documents or storing headings. Duplicates keep distinguishing path components. Markdown progress estimates the fraction of blocks read for the saved revision. PDF progress shows page numbers. Offline entries retain their machine labels.

### Original PDFs

A desktop client has one independent link per connected host. For a [PDF handoff](host-protocol.md#pdf-files), the server queues the canonical path. The desktop grants the exact machine and path when accepting the request or taking it from the waiting list. [App](../src/App.tsx) keys the tab by that pair, keeps a foreground draft in place and calls `remote_pdf` only on activation. [The Rust client](../src-tauri/src/remote/pdf.rs) assembles one validated snapshot from that host. No file is staged on the client. Test coverage includes two real hosts sending like-named PDFs to one desktop client in [remote tests](../src-tauri/src/remote/tests.rs) and page rendering, retry and tab switching in [Playwright](../browser/scorro-pdf.spec.ts).

[PdfTrial](../src/PdfTrial.tsx) loads the [PDF.js reader](../src/scorro/PdfReader.tsx) and its local worker on demand. Both clients pass a filename, byte source and size when known to the same viewer. The playground and classic workspace open a modal. The default desktop uses a separate PDF tab with its own live page and zoom level. Switching away disposes its render resources. Returning re-reads the selected file through the existing grant and clamps to the current page count. File → Open and Finder also accept local PDFs. The desktop bridge calls `open_pdf` with the granted canonical path and passes the returned buffer directly to the viewer. See the exact-grant tests in `service.rs`. These snapshots create no editor, watch or recovery entry. After loading, the workspace records the paper in private Reading places. It includes page, count and zoom level only when Remember reading position is enabled. Reopening honors the resume preference and clamps the page to the new document length. After restart, `open_reading_pdf` checks the native list slot and requests approval for that file if needed. The standalone file picker keeps no reading record. The viewer draws one page with a selectable text layer and caps the backing canvas at ten million pixels. Choosing a PDF in the desktop workspace or dragging a single PDF identified by MIME type over the playground starts the parser worker and imports the viewer. When supported, the viewer starts a drawing worker during the classic file picker or playground drag, or once the desktop receives the selected path. The mixed Markdown picker stays lazy. Cancellation, drag exit, page hide, unmount or a 30-second timeout releases both unused workers. Only selection starts the bounded file read. A selection without a prepared worker starts the parser and viewer import alongside that read. PdfTrial hands off the worker and buffer once and releases unclaimed work on close. For PDFs up to 8 MiB the reader supplies the prepared drawing worker only during the synchronous PDF.js document creation call and restores the previous ports immediately. If preparation fails, PDF.js handles drawing worker startup. Larger files release the prepared drawing worker and use the main canvas to avoid copying large images between workers. As soon as the document opens, the reader requests the initial or resumed page so PDF.js can fetch its page data while React lays out the controls. The viewer builds the text layer while the page draws. Only finished views of at most 2.5 million pixels and 1,500 text layer children qualify for reuse. Its document-local cache retains at most two recent views and one prepared next view, keyed by page, geometry and pixel scale. When zooming repeatedly on one page, it keeps the matching fit-width view in one of those two slots. The intermediate canvas stays visible until its replacement arrives, then releases its backing store. At fit width the viewer begins preparing page 2 when page 1 finishes. For files up to 8 MiB, using a prepared page starts preparation of its successor immediately. Other turns wait 120 ms to leave room for zoom or reversal. A matching turn takes over the same drawing even if its raster is unfinished. When that turn is interrupted, a 32 ms delay on uncached destinations gives the reader time to return before discarding the unfinished drawing. A mismatched scale or destination cannot display that frame. Closing cancels pending renders, clears cached canvases, destroys the document and terminates the PDF workers. See [benchmarks](../bench/pdf/README.md) and [PDF tests](../browser/scorro-pdf.spec.ts).

The desktop and playground share [PDF navigation](../src/scorro/PdfNavigation.tsx). Find requests selectable text only after a query. It processes one page at a time, retains offsets for at most 1,000 matches and reports skipped or truncated pages. A range on the displayed text layer locates the active hit without modifying selection or the layer cached for return visits. The outline resolves only internal destinations. Search and outline state disappear when the reader unmounts.

[Internal references](../src/scorro/PdfLinks.tsx) use PDF.js destination data and at most 256 clickable rectangles per mounted page. The reader accepts explicit and named destinations, ignores external and scripted actions, and keeps a 32-entry return history in memory. Back restores the page and normalized viewport coordinates. Alt+Left also returns from a citation.

[PDF notes](../src/scorro/PdfNotes.tsx) use the existing private annotation writer in the desktop workspace. Web Crypto snapshots the bytes before the worker takes ownership. Each mark identifies that revision and one page. Text marks also require an exact quote and context at the saved UTF-16 offsets in the PDF.js text layer. The reader redraws marks outside the cached text layer. An earlier revision remains available in the notes panel with navigation disabled. A local file needs an exact canonical PDF grant. A remote handoff or browser file selection keeps marks for that tab only. The reader never writes to a PDF. [Browser tests](../browser/scorro-pdf.spec.ts) cover replacement, close failure, reopening, separate hosts and citation returns in both layouts.

PDF tabs and the classic desktop dialog share a layout preference that defaults to continuous scrolling. Document actions offers **Continuous scrolling** and **Single page**. Choosing the active layout again keeps the current position. The classic dialog uses a **Scroll** toggle. An explicit choice updates the default for new PDFs, while each open tab keeps its own layout and continuous scroll fraction. The browser playground starts on a single page. During wheel scrolling, crossing a page boundary updates the current page without writing back to the scroll position. The [PDF browser tests](../browser/scorro-pdf.spec.ts) exercise both layouts and scrolling across page boundaries. A remote handoff warms the viewer and workers without requesting document bytes until activation. In continuous mode the opening sheet draws first and schedules its neighbors after the first raster. It measures pages as they arrive and reserves estimated heights for the others. The visible sheet, one preceding sheet and up to three following sheets own their own canvases, each capped at 2.5 million pixels. This mode releases the single-page cache. Moving away from a sheet cancels its pending render when it leaves the mounted window.

For zoom above fit, the [canvas factory](../packages/pdf/src/canvas.ts) waits for PDF.js to confirm worker rendering in the render task’s continuation. PDF.js 6.5.438 presents one completed frame with a single drawImage call on the opaque context. Only that output can transfer its matching full-size bitmap directly to a new canvas. The original canvas remains available for a 2D copy if the WebView rejects the transfer. Fit, main-thread rendering and scratch canvases retain the standard 2D settings. The viewer takes the finished canvas after the raster promise resolves, keeps the text layer independent and releases the bitmap on eviction. Each document can reuse up to two detached bitmap canvases, reset to zero width and cleared with transferFromImageBitmap(null). Even a reset canvas can retain browser resources. The factory keeps only weak references to these spares. A collected canvas, rejected reset or WebView without WeakRef simply causes a fresh allocation. Visible pages and the finished-frame cache retain their normal ownership. Recheck the worker frame contract, rejection test and [zoom comparison](../bench/pdf/README.md#pdf-zoom) on PDF.js upgrades.

The application uses the upstream minified PDF.js worker. The [image conversion](../bench/pdf/README.md#image-decoding-and-rasterization) and [vector path experiments](../bench/pdf/README.md#short-vector-paths) build separate workers entirely under the benchmark output directory. The synthetic font sample is also benchmark-only.

### Technical reading

[Reference previews](../src/scorro/Reference.tsx) draw a bounded excerpt from the parsed document and reuse matching sanitized math. A heading preview can include the first paragraph and its following display equation. It stops before the next heading. An external reference shows its authored label, title and address offline. Only **Open link** invokes the host. When following a passage, the session remembers the exact initiating element and its height in the pane. **Back to citation** and Back recover that occurrence even if several links share a target. The return button lives in the generated footnote label. It contributes no text to the index or selection. Find and marks both use [passage mapping](../src/scorro/passage.ts) around generated labels and math.

The engine associates relative image references with original spans in a document-scoped weak map. Only the desktop host provides [figure loading](../src/scorro/figures.ts). It uses the existing Rust file grant and image checks on every explicit load, serializes requests within a session and permits four visible figures. The image and caption are transient. Replacing a snapshot closes its [zoom view](../packages/engine/src/render-zoom.ts) and discards outstanding results. [Tables](../src/scorro/Tables.tsx) measure overflow near the reading pane. Expansion moves the original grid into a scrollable dialog within its block, preserving the delegated link handler, math copy, selection and inline scroll position. The expanded grid keeps headings in view and pins the first column for modest grids with narrow row labels.

### Resuming in Scorro

[Reader history](../src/reading.ts) uses a separate field in the existing private reading places file. [Position tracking](../src/scorro/resume.ts) begins only after full rendering. It captures movement after a pause and asks the live pane for pending changes before closing or quitting. The Reading list offers **Resume** for a saved local position. This action uses the usual file grant and checks that the path is still active. Clicking the filename retains the ordinary opening behavior. Forget and Clear List remove positions without deleting annotations. Disabling **Remember reading position** suspends new captures and automatic restoration, leaving previous history intact.

A new saved position includes a block count for estimated progress on the same revision. The position includes the block, fractional height, revision and a short fingerprint of the block type and raw Markdown. No source text is stored here. For a long paragraph with matching plain and DOM text the reader can also capture a character on the top line. A late font swap can move that line. The reader measures it again until the user moves. A scroll or selection in the preview takes precedence. Reopening the same revision at the end restores the last screen. On an edit, a block fingerprint must be unique on both sides. A missing or ambiguous position starts at the top. This approximate navigation hint can never attach a mark, grant access or decide a review. See [position tests](../tests/scorro-resume.test.ts) and [restart checks](../browser/scorro-resume.spec.ts).

### Private reading annotations

Desktop [annotation files](../src-tauri/src/annotations.rs) live in a private directory in local app data. Rust verifies an open, granted local Markdown path, rejects staged plans and derives a document ID from the canonical path. The record contains bounded evidence and user writing. It carries no document path or copy of the whole buffer. The revision is a disk snapshot hash for clean text or a tab-specific ID and edit counter for unsaved text. Reopening a path cannot reuse the same edit counter as proof of a match. Moving the file to another path does not transfer its annotations.

[The window](../src/annotations.ts) loads marks on the first Scorro open per tab and keeps the writer alive after leaving the reader. It checks [the complete record](../src/scorro/annotation-data.ts) before showing any mark. A malformed, foreign or newer record leaves the document readable and disables annotation editing. Unknown fields in valid records survive later edits. Only a question can have an answer. Each end is verified independently.

The [question index](../src/question-library.ts) requests summaries on demand. Rust uses the saved local Reading list and private annotation files without opening the source documents. Limits are 16 MiB scanned, 1,024 questions and 512 KiB of question text and IDs. Incomplete results are flagged. A link to another document stores the selected evidence with the question, including its opaque document ID. Forgetting a place removes it from discovery and leaves the annotation intact. Following a link still requires ordinary file access and an unambiguous passage match. The [library test](../browser/scorro-library.spec.ts) exercises the return trip, a failed save, Undo and reopening.

Opening a file, moving between views and opening an empty draft do not save marks. A nonblank draft saves after a 350 ms pause. Changes to kept notes, bookmarks and highlights queue immediately. There is one in-flight write per tab and a newer edit supersedes the pending snapshot. The native writer checks the previous file hash under a directory lock before atomically replacing the record. **Clear annotations** removes notes, highlights and drafts. Removing the last item, including any bookmarks, deletes the file. The [compatibility table](../COMPATIBILITY.md) lists bounds.

Close, Quit, restart and error-screen exits drain pending writes. A failure keeps the latest edits available for retry. Explicitly discarding unsaved changes reloads the saved record. See [writer tests](../tests/scorro-annotations.test.ts), [desktop tests](../browser/scorro-desktop.spec.ts) and [error-screen tests](../tests/error-screen.test.tsx).

Each mark captures a verified selection. On a new revision, [mark painting](../src/scorro/marks.ts) accepts only unchanged or moved matches. The original quote remains visible for uncertain passages, with navigation disabled. [Passage mapping](../src/scorro/passage.ts) separates formula elements from text ranges and skips generated footnote numbers. A formula receives a single background across the expression. Webviews without CSS Custom Highlights get a block marker for prose.

[Bookmarks](../src/scorro/bookmarks.ts) record a verified excerpt and a fractional height within the block. Contents keeps unverified bookmarks available for inspection and removal. [Margin marks](../src/scorro/MarginMarks.tsx) group nearby notes and answers, measuring just the marked blocks around the viewport. Their controls live outside the article. A stale highlight, note, draft or answer can be reattached by comparing the original with a possible match or a new selection and confirming. This updates one endpoint. Undo remains available in the reader for six seconds. See [bookmarks](../browser/scorro-bookmarks.spec.ts), [margin controls](../browser/scorro-margin.spec.ts) and [repair](../browser/scorro-repair.spec.ts).

The [browser adapter](../packages/engine/src/reader.ts) exposes this same surface through `@sidelit/scorro/reader`. Two hosts have separate selections, appearances and lifetimes. Each pending open owns its worker, drawing and observers. Search hits and reading places are revision-specific. Only verified [passage anchors](scorro-anchors.md) can cross revisions. A small string slice can retain its entire source in Chromium. The engine copies each bounded string as UTF-16 units when freezing a new or decoded anchor. Hosts can keep these excerpts after releasing the document. See the [200-open retention test](scorro-corpus.md#retaining-passages-across-revisions). See the [embedding tests](../browser/scorro-embed.spec.ts) and [standalone archive checks](scorro-distribution.md). A preview can span several frames. It announces the provisional stage once on its first slice. Only the complete tree can announce readiness.

For inputs of at least 16,384 UTF-16 units, the [worker parser](../packages/engine/src/parse.ts) looks for blank lines followed by column-one ATX headings. It tries the first boundary even if the opening is short. After sustained prose it tries the very next heading to isolate a short interruption. For consecutive complex sections the target grows from 1,024 units to 16,384 by doubling. It parses through the candidate and checks the final top-level heading at the exact offset. The heading belongs to the next section. Source positions are rebased against the original input.

A single repeated section can reuse a parse within one revision. The section must have identical UTF-16 text and a verified boundary before a plain ATX title. The parsed region including that title must be shorter than 8,192 units. The parser remembers the source once, saves a private unnormalized tree on the second occurrence and clones it on later hits. Each occurrence drops the lookahead heading, rebases its own positions and contributes to definition verification. The actual following title belongs to the next section. The opening, boundary retries and EOF always use fresh parses. Only the EOF parse supplies the root end.

At a verified heading the [prose parser](../packages/engine/src/prose.ts) can emit single-line headings and paragraphs separated by blank lines. It handles plain text, isolated emphasis and explicit references to known labels. On unfamiliar syntax it returns to the last heading, so remark can parse the entire uncertain section in context. A run ends at a heading and the full parser still handles the end of the document.

The worker combines adjacent sections in messages of at most 128 blocks spanning under 32,768 units. An individual oversized block travels alone. The loader requests version 1 of the packed prose format. Each batch can include one Uint32Array with the total block count and records containing the batch index, line, source bounds, heading depth and inline marks. Other blocks remain in order alongside the array. The previous object form still works when either side lacks packed support. The loader reconstructs the nodes from the same revision, preserving UTF-16 positions without copying text or nested positions between threads. Neighboring inline siblings can share a frozen boundary point. Large tables can send rows in advance of the block. Other blocks travel as complete syntax trees. The loader freezes the blocks privately until link and footnote hints match the entire set of parsed definitions. Only the completion message publishes a final tree. On a mismatch the worker resets the pending blocks and retries the entire document. In both paths the worker checks for potential literal URLs and email addresses in decoded text outside link nodes before running GFM’s second autolink pass. The independent preview stays visible during the retry. [Parity tests](../tests/scorro-parser.test.ts) compare full trees, including source positions.

Verified worker paragraphs keep source offsets and simple marks in a private weak map keyed by the frozen paragraph. [Rendering](../packages/engine/src/render.ts) and [block text](../packages/engine/src/document.ts) visit the same UTF-16 intervals directly. Reading `children` materializes the original frozen inline tree once, including exact positions for selection and passage evidence. Headings, previews and general Markdown keep their existing representation. The [parity test](../tests/scorro-search-prose.test.ts) checks links, text, selection and expansion against the full parser.

For [indexed Find](../packages/engine/src/document.ts) the loader records contiguous runs of verified prose within each worker batch. A reset drops these ranges. The renderer skips those runs when collecting definitions, footnotes and equations. None of those constructs can occur in the verified grammar. Link references still resolve against the full set of definitions. Inside this grammar, a run of letters or numbers in visible text survives intact in Markdown. Inline formatting has a space before it and punctuation, space or a line boundary after it. The search can skip a range when the longest query token of two or more letters or numbers is absent from its source, using the same Unicode case folding as the full expression. Every possible match still goes through the existing block text search. The [parity checks](../tests/scorro-search-prose.test.ts) cover hidden labels, decoded entities, marked text and Unicode.

The [table parser](../packages/engine/src/table.ts) masks a long run of data rows with equal-length spaces, retaining line endings, the header, delimiter and first row. It checks that GFM produced a top-level table at that boundary. Unsupported cells or contexts trigger an ordinary parse. The worker can split large tables on row boundaries after 384 cells. Only verified simple rows travel as source offsets and line numbers. The loader reconstructs them from the immutable input, freezes each row and reassembles the table. The surface appends around 768 cells per frame to one native table, always completing the current row. When the last row is small and contains only plain or emphasized text, the browser can use its intrinsic column widths from the first batch. That row stays collapsed and inert until its turn. This prevents late reflow for many sequential ID columns. Another row can still be wider. Search maps document offsets to individual cells before scrolling. The [corpus](scorro-corpus.md) checks the complete tree and every rendered row.

[Math rendering](../packages/engine/src/render-graphics.ts) shares a per-renderer template budget of 262,144 UTF-16 units between exact duplicates and numeric variants. KaTeX computes the full markup for each new expression. To reuse a sanitized layout, the generated markup must match outside entire digit-only text nodes. The renderer clones a private template, verifies the text boundaries and writes digits as text. Other layouts use the ordinary sanitizer. Eager drawing yields at a block boundary after 15 equations or the usual time limit, whichever comes first, once it has covered the preview.

### Progressive layout

When a local Markdown open prefers Scorro, [Sidelit](../src/App.tsx) can start fetching the reader module and styles while the native file read runs. [ReadingView](../src/ReadingView.tsx) waits for the dialog to open before mounting a resolved reader so the pane can take focus. The module cache contains no document. The normal load error boundary still offers Source.

On eligible desktop panes the [surface](../packages/engine/src/surface.ts) can handle the first 1,024 UTF-16 units of a long document before the worker delivers any messages. The [prose preview](../packages/engine/src/prose.ts) accepts at most 24 completed, blank-line-separated blocks with at least one paragraph. It requires another block to withhold, rejects definitions and treats simple unresolved labels as literal text. Other openings take the worker path. The preview is provisional, with no navigation, live links, annotation anchors or figure references. A superseded revision cannot publish its queued preview. See [parser parity](../tests/scorro-parser.test.ts) and [replacement tests](../browser/scorro-embed.spec.ts).

The [renderer](../packages/engine/src/render.ts) uses `textContent` for a single nonempty text child, leaving the browser to create the same native text node. It assigns block and heading attributes directly. For the equation budget, it checks the syntax tree before asking the DOM for a live collection of formula elements. Ordinary marked paragraphs keep their original text, emphasis and link nodes.

The worker waits for the loader to acknowledge each group of four block batches, yielding sooner for dense rows. Cancellation terminates the worker. The [surface](../packages/engine/src/surface.ts) replaces a preview in one paint and keeps at least its blocks and the opening 24 blocks as direct children for range transfer. Later paragraphs can start a group. All blocks remain mounted. Use `blocksOf(article)` for block indices. Scroll tracking locates the visible group before measuring its children. The final append reports ready without waiting for any background task.

From 512 blocks, browsers with scroll anchoring, automatic content visibility and intrinsic sizing support two layouts. Both target 7 ms of DOM construction per slice. This excludes style, layout and paint.

- **Desktop.** A visible page with idle callbacks, a fine primary pointer, a viewport at least 760 CSS pixels wide, a pane at least 560 pixels wide and more than 4 GiB of reported memory (or no memory hint) can lay out real lines as the document grows. Groups of up to 96 blocks use CSS containment. Once the next paragraph starts at least 24,576 source units into an eager group, it begins another group. That leaves room for an 8,192-unit paragraph within the rendered-text budget. A run of other block types can still exceed the budget. Splitting only at paragraphs avoids changing how adjacent margins collapse. Appends yield to animation frames after up to 160 blocks, around 49,152 UTF-16 code units or 15 equations, allowing for the initial preview and indivisible blocks. During drawing, a ResizeObserver can start reads of rendered text from up to eight groups in two milliseconds after the browser lays them out. It disconnects on the final append, reflow or cancellation. Idle callbacks can catch up on up to 16 groups in five milliseconds. Both paths share a cursor, skip groups over 32,768 units, check the budget between reads and discard the strings. This prepares browser text offsets without keeping a second copy of the article.
- **Deferred.** Constrained devices, reports above 16,384 blocks or with any block over 8,192 units, and quick switches retain automatic visibility and estimated heights. Groups hold up to 24 blocks. Timer slices can append up to 160 direct children or 1,280 blocks. With a preview onscreen the first fragment can accumulate up to 32 ms of slices before replacement. Jumps prepare the destination and up to 24 preceding blocks, including the last screen before ready. Eligible desktop panes can measure the first child of up to six groups spanning at most 8,192 units each in a 12 ms idle slice. Narrow or low-memory devices skip speculative work.

**Wrapping in deferred groups.** The short prose preview uses the desktop size, pointer and memory checks even without idle callbacks. On such desktops with intersection observation and pretty wrapping support, distant groups initially use ordinary paragraph wrapping on screen. This limits synchronous work when WKWebView lays out skipped groups for native Find. The first direct blocks keep pretty wrapping. Intersection observation prepares nearby groups. A passive scroll handler locates the visible groups and a screen on either side by their outer boxes on the first scroll and after each half screen of cumulative movement. This covers abrupt jumps before the next intersection delivery. Keyboard focus and explicit navigation prepare their destinations immediately. The surface tracks the small set of prepared destination rows for the current mount. Another jump updates only the rows entering or leaving the set. Once promoted, a group retains pretty wrapping until replacement. Only unvisited groups have provisional line breaks. Print always uses the usual paragraph style. See [the measurements and limitations](../bench/engines/mac-wrapping.md) and [interaction checks](../browser/scorro-wrapping.spec.ts).

On Mac, [Sidelit's reader](../src/scorro/Reader.tsx) lets WKWebView lay out every third batch among the first 600 children during construction of a desktop reading tab. This requires deferred wrapping, at most 16,384 blocks and known block lengths no greater than 8,192 UTF-16 units. Prepared batches stay laid out when promoted to pretty wrapping. Reverting to automatic visibility on promotion changed line breaks in the [geometry trial](../bench/engines/mac-representation.md). The [interaction test](../browser/scorro-mac-probe.spec.ts) checks promotion and the low-memory cutoff. The embedded engine has no Mac dependency.

**Selection and highlights.** Large desktop articles try inheriting selection colors from the article. The surface compares the computed foreground and background on a real passage with the article. It restores the explicit descendant rule if this check fails, including when the host has a universal selection rule. Math keeps its separate transparent selection. The [Find panel](../src/scorro/Find.tsx) and [annotation layer](../src/scorro/marks.ts) scope CSS custom highlight styles to the blocks with ranges and their descendants. The ranges still determine the exact painted characters. See [measurements](performance.md#peak-memory-and-native-search-variability) and [nested formatting tests](../browser/scorro-citations.spec.ts).

**Navigation during drawing.** Find accepts a query during indexing. It waits for the final model and a navigable surface to report matches or create a Back entry. On eligible desktop panes with at most 16,384 blocks, each at most 8,192 UTF-16 units, and at most 128 cells in each top-level table, the first append of the final model enables indexed jumps. This also applies on quick switches. Elsewhere navigation starts at ready. Contents, bookmarks, links and saved positions use the same signal. A scroll or selection in the preview still takes precedence over automatic [resume](../browser/scorro-resume.spec.ts). Questions, local figure loading, table controls and the ready callback wait for the final append.

An early jump beyond the mounted blocks reserves the rest of the page in source order with empty groups estimated at four lines per block. Only that first distant jump pays for the placeholders. `prepareDestination` draws the requested group and its neighbours before measurement. Call it before indexing `blocksOf(article)`, which can have gaps while drawing. Each group holds up to 24 blocks, 8,192 units or five equations, allowing for an indivisible block. Background drawing fills up to seven groups per frame on eager pages or 48 per task on deferred pages, subject to the time and layout budgets. Scroll anchoring compensates as estimates become real paragraphs. Dragging the scrollbar can request other groups. Copy synchronously completes groups intersecting the selection before native copy or equation serialization. This can make an early Select All and Copy expensive. The original nodes and selection endpoints stay mounted. Replacement cancels pending fills and removes the listeners. Native browser Find can only search text already mounted. See [early interaction measurements](performance.md#navigation-before-the-final-append).

For reports over 524,288 UTF-16 units, replacing a report during drawing or within three seconds of readiness without a short scroll or text selection favors deferred layout for another open in the next three seconds. A single long jump can be a quick lookup. The same signals start idle measurement on a deferred large report. The standalone reader uses its scroll element as the key. Sidelit passes a stable object across React session replacements. Only a timestamp passes between revisions. Both idle paths check the remaining budget between reads and stop with less than 3 ms left. One read can overrun. Replacement cancels pending work.

A change to reading dimensions or type in a navigable desktop reader invalidates offscreen line breaks. `prepareReflow` switches the existing groups to automatic visibility, keeping their sizes of up to 96 blocks and preparing the current passage. After 750 ms without another change, idle callbacks can measure one group at a time with at least 10 ms remaining. This avoids forcing a complete reflow on each slider movement. A theme change alone leaves the layout policy intact.

See the [navigation and device tests](../browser/scorro-reader.spec.ts), [standalone reader tests](../browser/scorro-embed.spec.ts) and [Find measurements](performance.md#progressive-desktop-layout-and-native-find). The [selection registry](../packages/engine/src/render-anchor.ts) maps revisions weakly to their mounted blocks. An old DOM element held by a host cannot keep the entire document alive through this registry.

The article handles link activation through one pair of listeners. Each renderer recognizes only the links it created. Contents finds the current heading by binary search and moves the location marker in place. On wide fine-pointer screens, the [outline](../src/scorro/Contents.tsx) groups up to 32 heading buttons for automatic visibility, initially estimating 44 pixels per row. Once navigable, it lays out two groups per frame unless the browser reports at most 4 GiB of memory. Closing the outline cancels the next frame. All buttons remain mounted for keyboard navigation. See [frame measurements](performance.md#navigation-before-the-final-append) and [navigation tests](../browser/scorro-contents.spec.ts).

Opening [Contents](../src/scorro/Contents.tsx) focuses the current heading when available. Up, Down, Home and End move focus before Enter follows the chosen heading. [Document actions](../src/ReadingTools.tsx) uses the same keys and returns focus to its trigger on Escape. The Markdown workspace moves Bookmark and Focus into that menu below 680 CSS pixels and gives the title a separate row at 520 pixels and below. [Toolbar tests](../browser/reading-toolbar.spec.ts) cover touch targets, draft continuity and keyboard navigation.

`playground/main.tsx` supplies a sample or text decoded from a chosen file. It asks before switching away from highlights, question drafts and passage pairs. It has no Tauri bridge. For tests, see `tests/scorro-*.test.ts`, `browser/scorro-*.spec.ts` and the [reading trial](reading-trial.md).
