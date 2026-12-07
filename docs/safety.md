# Document safety, recovery, and boundaries

[Guide](user-guide.md) · [Overview](../README.md)

What Sidelit does to your files, what it keeps, and what the app and its previews can reach.

## Document safety

Each open file has one canonical text buffer, a disk snapshot and SHA-256 hash, a revision, and an optional pending external version.

- Opening, focusing, changing tabs or modes, and no-op Save do not rewrite a file. Crepe does not serialize its initial document into the buffer.
- A real rich edit can normalize supported syntax: list markers, whitespace, tables, or fences. **Arbitrary Markdown round trips are not byte-perfect.** Use Source for exact syntax control. Undoing back to the loaded rendered document restores its original Markdown bytes.
- YAML (`---`) and TOML (`+++`) frontmatter stays byte-for-byte unchanged while you edit the rendered body. Use Source to edit metadata. Math, raw HTML, comments, footnotes, and `:::` blocks stay byte-for-byte unchanged when you edit around them. Raw HTML and math show as plain text, without running or being laid out, and comments stay hidden. Reference links become inline links on the first edit, with the same targets. Code fences with metadata, unclosed frontmatter, byte-order marks, non-web link schemes, and documents over 256 KiB use Source with an explanation. Source stays selected until you explicitly change mode.
- UTF-8 and uniform LF/CRLF are supported. Rich edits preserve uniform CRLF. Mixed line endings can normalize after an edit.
- A clean buffer refreshes after an external change, and the changed passages are marked. They stay marked across later changes until you choose **Mark reviewed**. See [Reviewing changes](reviewing.md#reviewing-changes).
- A dirty buffer keeps its draft and shows **Compare**, **Reload from Disk**, and **Save Copy**. Reload asks before discarding a draft.
- In Compare, the disk pane is read-only and the draft pane is editable. Use a change arrow to take that part of the disk text, or edit the draft directly. Keyboard users can focus an arrow and press Enter or Space. **Save Merged** checks the exact reviewed disk version before writing. A newer external change stops the save; use **Refresh disk pane** to review it first.
- Save Copy requires a **new** file name. It opens the saved draft in a new tab, then reloads the original from current disk. A failed or cancelled copy does not resolve the conflict. If the original is unavailable or gains newer edits while copying, those edits remain in memory.
- Every Save re-reads disk, even before a watcher event arrives. A hash mismatch prevents overwrite. Saves use a synced temporary file in the same directory followed by replacement. No-op Save does not change the file's modification time.
- Directory watchers survive atomic rename saves and report deletion/recreation. notify's maintained debounce helper coalesces chunked/duplicate events. A writer that pauses longer than the debounce interval can expose an intermediate version; a later event refreshes it again.
- Own saves are recognized by content identity, not a time-based event blackout. Stale reads and save replies cannot replace newer drafts.
- Close and Quit block new UI actions while checking live document revisions. A changed draft or an unfinished Save stops the close rather than using an old approval. App exit also checks unsent requests and unsaved note edits. Discard consent does not delete the request if a later confirmation is canceled or the update fails; a successful Save to Notes remains saved even if exit is canceled.

Optimistic checks are **not a filesystem lock**. An arbitrary writer can still race the final check and replacement. Keep version control or backups for important work.

## Session and crash recovery

Recovery is **off by default**. Turn it on in **File → Session & Recovery…**, which says in one sentence what recovery does and keeps the limits under **Details**. **Delete saved recovery data** appears whenever a recovery file is on disk, even one Sidelit cannot read. It keeps the latest tabs, active file, workspace, modes, drafts, and their disk baselines. Originals still require an explicit Save.

- Checkpoints start every 500 ms. Slow writes keep only the newest waiting checkpoint. Close and Quit also flush the final state. Edits after the last successful checkpoint can be lost in a crash; write failures show an error.
- At the next launch, choose Restore session and approve folder access in the native dialog. Current disk contents are checked again. Changed or missing files do not replace recovered drafts.
- Only the latest checkpoint is kept. It expires after seven days without an update; expired data is removed when the app next checks recovery. Limits are 100 tabs, 64 MiB of session data, and 16 MiB per document.
- On macOS, data is under `~/Library/Application Support/app.sidelit.desktop/recovery/`. Files use private OS permissions but are **not encrypted**. Turn recovery off to delete saved data. An explicitly discarded draft is not included in the final checkpoint.
- Recovery is not version history or a backup. It does not retain undo stacks or comparison snapshots. Without recovery, unsaved drafts exist only in memory.

## When Sidelit fails

- **Part of the window.** If the toolbar, the sidebar, the document view, a bar, the request, or Notes stops working, that part says so in its place and offers **Try again**. For the document view, choosing another document or mode tries again too. Your drafts, the tabs, **Save**, and the menus keep working.
- **The whole window.** Sidelit shows an error screen. It lists each document with unsaved changes and offers, for each, **Save** and **Save a copy…**. Save is the ordinary save: it re-reads the file, and if the file changed on disk since your draft began it refuses and says so; then use Save a copy. Save a copy asks for a new file in the native save dialog and never touches the original. Nothing is written until you press a button. **Details** shows the error's name and message. **Reload Window** starts the window again; with unsaved drafts it first asks, naming how many will be discarded. Quit asks the same. An unsent request or an unsaved note edit is lost with the window; the error screen cannot show it. If recovery is on, its last checkpoint is kept as it was and may offer those drafts when the window reopens; edits in the last half second before the failure may not be in it.
- **The log.** Sidelit keeps a log of errors only, never of ordinary use, at `~/Library/Application Support/app.sidelit.desktop/logs/sidelit.log` on macOS, with one older file beside it (`sidelit.log.1`). Each file stops at 256 KiB, and at most 20 entries are written a minute. An entry holds the time, where it happened (the app's window, or Rust), the error's name, at most 300 characters of its message, and stack frames. Text in quotes is removed, home folders are written `~`, and any word of four or more letters in a message that appears in an open document or its path is removed. The files are private to your user account and are not encrypted. Nothing is sent anywhere.
- **Help → Copy Diagnostics** copies plain text for a bug report: Sidelit's version and build, the macOS version and architecture, the theme and View settings and the Show switches, how many documents are open and unsaved and their formats, whether recovery is on, whether the Pi extension and the agent skill are installed and current and whether Rex was found, the log's location, and its last 20 entries. It does not include document text, drafts, selections, requests or notes, or the names or paths of your documents. It only goes on the clipboard; you choose where to paste it. It works from the error screen too.

## Desktop and content boundaries

Rust owns dialogs, path authorization, filesystem access, watching, and external URL opening. Custom commands check canonical path grants; they do not rely on plugin filesystem scopes. Grants last for the app session. Selecting a file permits browsing its parent; links outside authorized folders ask for native approval. The tree does not follow symlinks.

Local PNG, JPEG, GIF, and WebP images are loaded through a bounded Rust command. Non-regular files, including named pipes, are rejected. Image reads do not hold the shared service lock. Paths must stay in an authorized folder. Remote images, SVG, and arbitrary `file:` webview access are disabled. Put images beside your document and use relative Markdown paths.

Raw HTML and MDX are never executed in Sidelit's privileged webview. Rich Markdown paste is restricted to the editor's schema. Rust accepts only HTTP, HTTPS, mailto, and confirmed local document links. New webview windows are denied. The main webview CSP allows bundled scripts/workers, inline editor styles, and scoped image data, not remote script origins or `unsafe-eval`.

Static previews are served from a memory-only custom protocol, not `srcdoc` (which would inherit the privileged page's CSP). They use an opaque-origin iframe with no same-origin, top-navigation, pop-up, or native API permission. HTML scripts are disabled unless explicitly trusted for that document. Standalone MDX previews execute their compiled rendering code only in this sandbox; Markdown is compiled as Markdown, not MDX expressions. Network access remains blocked. Script execution can still consume CPU, so do not preview hostile MDX or enable hostile HTML scripts.

Local CSS (including bounded imports), images, SVG image data, fonts, and explicitly trusted local scripts pass through canonical Rust path grants. Stylesheet-relative URLs resolve from the stylesheet, not the document. Asset directories are watched alongside document directories. Missing or unauthorized assets surface warnings. Static previews are bounded to 256 asset references, 128 watched asset directories per open document, 24 MiB of expanded assets, and 32 MiB of prepared HTML; larger applications belong in a development server. Static previews cannot fetch arbitrary local files or make network requests; module dependencies and framework behavior belong in a development server.

Dev-server frames retain their separate HTTP origin for ordinary JS/HMR and forms; they receive no Tauri capabilities. Parent messages require the opened frame, expected origin, per-mount token, and bounded validated context. A page can supply context, never deliver agent instructions or invoke native commands. Source lines derived from a unique text match are marked **possible**, not exact; compiled DOM usually has no reliable source mapping.

Pi uses `/tmp/sidelit-pi-<uid>/` (0700 directory, 0600 socket/registration). No TCP listener, cloud service, or account is needed. Receipts are recorded in the Pi session for deduplication across extension reloads. They prove consumption, not successful completion; if Pi discards a queued instruction, it may remain **received**. The same ID will not resubmit a discarded queue entry; compose a new instruction deliberately. Receipt persistence follows Pi's own session-storage settings.
