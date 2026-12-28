# Safety invariants

These are the full rules summarized in [AGENTS.md](../AGENTS.md#safety-invariants). Code and tests refer to them by number. Keep the numbers stable when updating a rule and its tests.

1. [Document integrity](#1-document-integrity)
2. [Draft transactions](#2-draft-transactions)
3. [Dirty drafts](#3-dirty-drafts)
4. [Atomic saves](#4-atomic-saves)
5. [Save acknowledgments](#5-save-acknowledgments)
6. [Rendering and export](#6-rendering-and-export)
7. [Path grants](#7-path-grants)
8. [File watching](#8-file-watching)
9. [Startup](#9-startup)
10. [Appearance](#10-appearance)
11. [Close and Quit](#11-close-and-quit)
12. [Recovery](#12-recovery)
13. [Updates](#13-updates)
14. [Lockfiles and comments](#14-lockfiles-and-comments)
15. [Selections and delivery](#15-selections-and-delivery)
16. [Change tracking](#16-change-tracking)
17. [Review baselines](#17-review-baselines)
18. [Error handling](#18-error-handling)
19. [Compatibility](#19-compatibility)
20. [Rex panes](#20-rex-panes)
21. [Agent answers](#21-agent-answers)
22. [Review verdicts](#22-review-verdicts)
23. [Review hooks](#23-review-hooks)
24. [Claude Code requests](#24-claude-code-requests)
25. [Tailnet access](#25-tailnet-access)

## 1. Document integrity

Mount, focus, mode switch, and no-op Save must not change canonical text or file bytes.

## 2. Draft transactions

Only a real editor document transaction updates the draft. Do not use Crepe's debounced listener for the canonical buffer. The one correction is the check before Save, which replaces a draft written block by block with the full write of the same transaction's document when they differ.

## 3. Dirty drafts

A dirty draft survives every external change and failed operation. Reload requires explicit discard consent.

## 4. Atomic saves

Re-read disk before saving, compare the baseline hash, write and sync a same-directory temp file, then replace. Never overwrite a conflict.

## 5. Save acknowledgments

Save acknowledgments update the baseline, not the current buffer. Read tokens reject stale results. New edits during Save remain dirty.

## 6. Rendering and export

Never execute document HTML or MDX in the privileged webview. Keep the Markdown fidelity gate; HTML/MDX execution belongs only in the opaque-origin sandbox, without native APIs.

### Raw HTML in Markdown

Raw HTML in Markdown stays inert text in Crepe, except what `src/html-allow.ts` lists, which is drawn over its hidden source in Read only, never in Edit: an opening and closing tag from `INLINE_TAGS` written bare in one paragraph, and `<br>`; `<details>` (or `<details open>`) and `</details>`, and `<div>` (or `<div align="…">`) and `</div>`, alone as blocks around Markdown, a disclosure's summary being text and bare inline tags; and a block complete in itself built only of `BLOCK_TAGS`.

A block is bounded before parsing, parsed by DOMPurify with that file's tags and per-tag attribute checks, read again node by node by `checkSanitized`, and built with `createElement` from the file's own names, never `innerHTML`, so document text is only ever text or an allowed attribute's value. Its links have no `href` and go through `open_link`; its images get no document `src` and load through `image_data` (`remote_image` for a remote document), as Markdown's do.

A local SVG image reaches the page only as an `<img>`'s `data:` URL, never as markup, `<object>`, `<embed>`, or a frame; `src-tauri/src/svg.rs` refuses a file that is not an SVG document and otherwise passes its bytes unchanged, since the image context, not a sanitizer, is the boundary. Anything else, anything past the limits there, and anything that fails a check stays inert text.

### Renderers

Pele, KaTeX, and that drawing are the only renderers of document content in the privileged webview: Pele and KaTeX with links and images off and output sanitized with DOMPurify, and scripts blocked by the app CSP as a second line. Keep Crepe's Latex feature off: its parser rewrites `$` and `$$` on save.

### Scorro reader

[Embedded refresh](../extensions/scorro/test_bridge.py) may reread only the active target. Tern switches by index within an explicit launcher list of at most 16 files on one pinned host. Commit a selection only after a verified read. Change checks never advance the accepted hash. Keep private host state, paths and file APIs outside the frame. A changed host, revoked access or invalid reply ends refresh and leaves the last accepted text readable. Never switch authorities. [bb](../extensions/scorro/verify.mjs) rechecks the host ID and root after asynchronous reads. A bb session ticket permits exactly one read of the host-selected path, rotates on success and expires even if used repeatedly. Keep it outside the reader and command arguments. Tern uses rotating request keys and a separate response proof.

[Tern range delivery](../extensions/scorro/test_hosts.py) serves only a frozen copy. Require a separate random key and matching revision, consume each aligned block once and close the temporary listener on completion or expiry. Count inline blocks as consumed before serving ranges. Page markers may influence delivery order only. Only range and session pages may fetch from their own origin. [Reject incomplete transfers](../extensions/scorro/verify.mjs) even after a page appeared. Never retry against another file or authority.

Scorro reads a snapshot of Markdown. Remote and clipboard tabs keep marks in memory only and must never open a local annotation record or link answers to local questions. Its DOM never feeds the serializer, export, print or a save. Leave authored HTML inert. Scorro initially displays only image alternatives. Render only bounded, sanitized math and diagrams. Desktop links require an explicit action. Use `open_link` for local documents and permitted clipboard web addresses. Route remote links through `remoteLink` and the same native grants as the workspace. Discard work for a replaced revision. The partial preview cannot supply an annotation, link destination or figure reference. See `tests/scorro-render.test.ts`, `browser/scorro-technical.spec.ts` and `browser/scorro-desktop.spec.ts`.

Only **Show figure** in the desktop reader may resolve an eligible image. Take the reference from the original renderer element and matching document, never from a DOM attribute. Use `image_data` for local files and `remote_image` for remote files. Clipboard tabs cannot fetch images. See [direct reading tests](../browser/scorro-direct.spec.ts). Allow only image data URLs in an `img`, including in zoom. Discard late replies on replacement. Keep loaded bytes out of copied passages. Previews never request the source or clone its links. A larger table reuses the original grid. See [figure](../browser/scorro-figures.spec.ts), [reference](../browser/scorro-citations.spec.ts) and [table](../browser/scorro-tables.spec.ts) tests.

The playground may draw the bundled sample plot from its own bytes. User-selected Markdown receives no file resolver. [PDF reading](../browser/scorro-pdf.spec.ts) receives bytes only from a local selection or a granted host handoff. Never pass a path or URL to PDF.js. Keep PDF scripting, interactive actions, attachments and remote resources disabled. Only a user-activated internal destination may navigate inside the current PDF. Bind marks to the exact PDF revision and page. Verify text offsets, quote and context before drawing a highlight. Opening or closing a PDF must preserve the active editor and its draft. Map every [PDF Find result](../tests/pdf-find.test.ts) to a nonempty range in the original selectable text, including when case conversion changes the length.

### Export and print

An exported page (`src/export-page.ts`) is a file that runs nothing and loads nothing: it is built from the drawn Read page, element by element, from that file's tables (no script, event handler, frame, object, embed, form, base, meta refresh, `<use>`, `<image>`, `foreignObject`, or SVG link; a style only of plain values, an SVG paint only `url(#id)`), then sanitized by DOMPurify with the same tables, then read again by `checkExport`, and nothing is written when any step fails.

Its images are only `data:image/…;base64` URLs (an SVG stays an `<img>`), its links only `http`, `https`, `mailto`, or a place in the page, any other link reads as its words, and a web image as its description. Its fonts are `data:` URLs inside its stylesheet, and a Content Security Policy in the file allows nothing but inline style and `data:` images and fonts; `export_html` writes only a page that begins with that policy (`EXPORT_PREFIX`), and never follows a link at the chosen name.

Print shows that same checked page in the window, never a new drawing of the document.

### Decorations and fidelity

Math, alert titles, footnote numbers, drawn HTML, a disclosure's open state, change marks, Find, the drawn selection, and a diagram opened larger are decorations or reader state and never enter the document. The diagram opened larger is a copy, node by node, of the sanitized drawing on the page: nothing is parsed or drawn again for it. Project imports require an explicitly opened dev-server origin and opt-in inspection bridge. New fidelity and security cases need tests.

## 7. Path grants

Target only the selected live connection. Never put a targeted request on the shared waiting list. Recheck pending grants against the same connection. Embedded host reads require the same-user socket, a direct allowed path and complete snapshot validation before delivery. Never fall back on refusal. Test with `targeted_requests_are_scoped_to_one_live_connection`, `two_clients_target_independent_hosts_and_grants`, `embedded_reader_fetches_a_private_snapshot_without_taking_handoffs` and `interrupted_snapshot_never_publishes_a_prefix_or_reconnects`.

For host PDFs, require `pdfFiles` on both ends and a separate, exact machine and path grant from the handoff or an explicit take. A folder grant, waiting list or text grant alone never authorizes PDF bytes. Discard incomplete, oversized or mixed revisions. Cancelling a PDF read must retire only its own request and suppress later chunks. Transfer numbers convey no access. See `cancelling_a_stalled_pdf_retires_only_its_request` and `early_and_late_cancels_cannot_claim_another_transfer`. Check authorization before fetching each PDF chunk and before returning a range. Any failed range invalidates the reader and clears already displayed pages. See the [progressive remote PDF tests](../browser/scorro-pdf.spec.ts). Cover replacement with `sdk_reads_out_of_order_ranges_and_invalidates_identical_replacements` and revocation with `revoke_during_any_chunk_never_returns_a_partial_range`. Keep the remote file read-only. See `two_hosts_send_binary_pdfs_to_one_client` and `a_waiting_pdf_is_granted_only_when_taken` in [remote tests](../src-tauri/src/remote/tests.rs).

For native PDF opens, `open_pdf` requires an exact grant for the canonical local PDF. Use `files::read_canonical` with a 64 MiB limit and check the PDF header. Never accept a folder grant alone or register an editor for this snapshot. A saved page grants no access. Private PDF annotations also require an exact grant and a current canonical path. Host and pathless PDF marks stay in the open tab only. Reopen a listed PDF by its native slot with explicit approval when the exact grant is absent. Recheck the slot after approval, validate bytes and grant only that file. Remote positions stay in memory. See `pdf_reads_require_an_exact_grant_and_leave_editor_state_untouched` in `service.rs` and `listed_pdf_needs_exact_approval_and_grants_no_folder` in `reading.rs`.

Native selections, CLI requests, and confirmed links grant paths in Rust. Every custom filesystem command must enforce these grants and canonical identities, and read or write a file it checked only through `files.rs`'s opening of that canonical path, never by a path the system resolves again, so a folder swapped for a symlink after the check cannot lead outside. Capabilities do not enforce custom path scopes.

Any granted UTF-8 file opens; one that is not Markdown, HTML, or MDX is read only, refused by `Documents.save` and by `save_document`, and only ever text in Monaco.

[Question discovery](../src-tauri/src/reading.rs) accepts no path from the window and grants no access. Limit discovery to eligible local Reading entries. Recheck membership and the private record token before linking a question, require an open granted document for new evidence and recheck the token for Undo. Opening a linked document still goes through normal grants. Never guess the location of a changed or ambiguous answer. See [cross-document tests](../browser/scorro-library.spec.ts).

### Remote grants

A remote document is `remote://MACHINE/PATH`, granted in Rust by a host's `openRequest` or `reviewRequest` (the same checks of the path, `clean` and, in `link.rs`, Markdown only for a review and Markdown or, from a host that lists `textFiles`, a code or text file for an `openRequest`, and the same grant and queue), by the person opening it from that host's list of documents waiting (which grants as an `openRequest` does; listing grants nothing, and nothing on the list opens by itself), or by a native confirmation naming the machine, which is for Markdown and folders only.

A code or other text file there (any name that is not Markdown, HTML, or MDX) opens only by a grant of its own: an agent there handed it over (`openRequest`, or the person taking it from the list), or a Markdown document open from that machine links to it and it is in that document's folder or below, or in a granted folder (`remote_linked`), checked before the host is asked and again on the canonical path it returns, under one hold of the grants, as an image is.

When a part of that path below every folder that admits it (the document's folder, or a granted one) begins with `.`, where the link points or where the host says it leads, Rust first asks the person in `remote_choose`'s native dialog, naming the machine and the canonical path, and checks the document, the rule, and the host again after a yes; Cancel opens nothing and says nothing; the parts of the document's own folder or of a granted folder do not count.

A granted folder lets its Markdown open and be listed, never a code file by itself; the window's word alone never grants one; a page there (HTML, MDX) never opens; and the app asks only a host that lists `textFiles`, in `open`, `read`, `watch`, and the watches it arms again, sending any other host nothing about such a file, even one already open (the tab keeps its last text and the footer says why), and bounds the text and checks it is UTF-8 and its hash itself.

### Images and file types

An image is read only for an open Markdown document. The window judges a name's kind by ASCII letters only, as Rust does (`asciiLower`, `formats.ts`). Wherever a running host is too old, the remedy said is the install line and then `sidelit-host stop` there, since a running host keeps its version and the app starts one only when none answers. The host refusing known stores of keys is a second line, not this boundary.

A remote code or text file is `text` in the window: Source only, read only, never edited, saved, checkpointed, given a saved baseline or a note, or the subject of a request to Pi, a pane, or Claude Code; an image it names is read only while it is open and only from its folder or below, or a granted folder, checked before and after the host resolves it; the window names only a machine Rex lists at that moment or one the person added over SSH and Rust remembered, never an address, port, socket, or command, and local and remote commands each refuse the other's paths.

### Machines over SSH

A machine added over SSH is a destination the person typed (`ssh.rs`'s `destination_ok`: 1 to 64 characters, an optional `USER@`, then ASCII letters, digits, `.`, `_`, and `-`, never beginning with `-`, so never an option, a port, a path, or `ssh://`), which Rust checked, refused if Rex lists it, and put to the person in a native dialog that names it and says what Sidelit will run, remembering it only after a yes (`integrations/ssh-machines`); Rust runs `/usr/bin/ssh`, by that path, only for a label in that file that Rex does not list, and every argument is fixed text, that destination, or the host's port as a number (the connection is `ssh -W 127.0.0.1:PORT`, its standard input and output one end of a socket pair the link holds, so nothing is on disk and no port is opened here), with `BatchMode=yes`, no shared connection, and one fixed string as each remote command.

The person's own `~/.ssh/config` applies (aliases, keys, jump hosts), as it does in their terminal: it is theirs, not a document's, which is why this is not the `git` rule; the forwards it names for that machine are not used, since `-W` is a forward of its own. A host reached by SSH is not the host reached through Rex: grants made through one are void when a label moves to the other. What `ssh` says is never passed on to the window, the log, or Copy Diagnostics: a bounded read of its standard error only chooses among Rust's fixed sentences.

No Rex pane is listed for such a machine, and with none added `ssh` is never run.

With Rex disabled, Sidelit never runs its command or remembers its folder. Only explicitly approved SSH destinations qualify for connection. A Rex label alone cannot authorize SSH. A new choice starts with the next process, so a live connection never switches transports because someone changed Settings. See `disabled_rex_is_never_invoked_for_ssh_handoffs_or_agent_discovery` in the SSH tests.

### Remote requests

A request about an open remote document goes to a Pi session on that machine that its host listed for it, by the session id the host gave; the host checks the document as it checks a read and sends only to a running session of its own user whose project holds it, found in the private registry without following a link; or to a Claude Code session there that its host listed for it, by the id the host made, through that session's hook (invariant 24). It never goes to a session on this Mac, nor a local request to another machine.

Nothing is written to a document there by Sidelit; Pi or Claude Code may change files, as on the Mac.

## 8. File watching

Watch directories, not file inodes. Keep watcher guards in application state. Do not use ignore timers for own saves.

Order remote watch requests and closes on each link. Require a positive acknowledgment before recording a watch. If the first change arrives before that acknowledgment, remember one pending notification and release it only on success for the same connection and request. Cancel it on refusal, close or disconnect. See `an_edit_before_the_first_watch_acknowledgment_is_delivered`. During reconnect, check that each watch still belongs to the active connection before rearming it. See `close_during_watch_orders_the_unwatch_after_the_acknowledgment` and `a_dropped_connection_reconnects_and_rearms_its_watches`.

## 9. Startup

Register single-instance first. Queue requests until the frontend drains them. Keep test instrumentation out of ordinary release builds.

## 10. Appearance

Appearance updates must not remount editors, replace models, or write Markdown. Keep list markers aligned at every supported font size.

## 11. Close and Quit

Close and Quit must revalidate live document revisions after awaits. App exit and update/restart also require live approvals for unsent requests and unsaved note edits; failed local note saves must stop exit. Never turn an attempted delivery into a new unsent note. Save Merged must use the explicitly reviewed disk hash, not the latest unseen version.

Automatic Scorro reading positions use private reading history and contain no excerpts. A position fingerprint is only a navigation hint. Bookmarks and annotations need verified passage evidence. An uncertain match requires an explicit choice to reattach. See `browser/scorro-resume.spec.ts` and `browser/scorro-repair.spec.ts`.

Scorro annotations and bookmarks have a separate private writer. Drain it before closing its tab, quitting or restarting. On failure retain the latest changes and block exit until saved or explicitly discarded. Recheck pending writes after asynchronous decisions.

## 12. Recovery

Recovery is on unless the person turned it off, and the footer says so once when it is on without their choice (`src/recovery-notice.ts`). Turning it off deletes the saved session and is remembered (`recovery.rs`: no file in the private folder means off; no folder means never chose). It is bounded, private, and separate from originals.

Recovery data from a newer Sidelit is not read or written, even past this version's bounds, and is not "never chose": recovery stays off while it is there, the window says so, and only the person's Delete or Turn off removes it. Restore requires native path approval. A checkpoint holds the unsent request or unsaved note edit beside the drafts, never the draft text attached to it; restoring puts it back in the composer as a draft, sends and saves nothing, and a restored request must be acknowledged before it is sent.

Discarded drafts, and a request or note edit answered for at Quit, must not re-enter the final checkpoint; disabling recovery waits for writes before deleting it. Documents on another machine and code or other text files never enter a checkpoint or a session.

## 13. Updates

Updates use the same live draft approvals as Quit. They replace only the running app bundle and accept no frontend target path or URL. Never install or restart silently, accept unsigned/version-mismatched updates, expose the private signing key, or sign a test build with it.

Refresh the rolling Nightly offer before Quit. If the offered version has changed, require fresh consent before asking about drafts or downloading it.

## 14. Lockfiles and comments

Keep every lockfile: `pnpm-lock.yaml`, `src-tauri/Cargo.lock`, and `host/Cargo.lock`. Use brief comments only where the reason is not clear from the code.

## 15. Selections and delivery

Capture document identity when selecting, not when opening the composer. Hiding a request must retain it. Replacement requires a user action and preserves intent. Freeze target, ID and payload after delivery starts; receipt is not completion. Quote/element reattachment must fail closed when identity changes. A Scorro table selection needs one original cell at its verified position in the complete grid. Reject cross-cell ranges and cloned or moved cells.

An in-place [reader update](../browser/scorro-embed.spec.ts) must transfer selection ownership only for the updated pane. Recheck the mounted paragraph and its text before changing it. Structural edits must verify ownership of replaced and renumbered blocks, retire removed block identities and suppress canceled worker responses. Matches and reading places from a different revision must fail. Links and newly captured selections carry the new revision. When inserting or deleting rows, verify the original cell coordinates and retire removed cells. Never choose which duplicate row kept a selection by matching text alone.

## 16. Change tracking

Decorations, redraws, and Crepe's automatic trailing paragraph must never reach the draft. Reverting a change edits the draft only; nothing is written until Save. A marked baseline stays until the person marks it reviewed. Pi finishing a turn is not success; say so wherever it is shown. Files that differ after a request changed during it, not necessarily because of it; say that too. Change detection compares what a passage means, so rewritten syntax is never marked; a new block field that changes the page must reach `meaning` in `changes.ts`.

## 17. Review baselines

Saved baselines hold document text: keep them private and bounded, require an open document's path, delete them on Mark reviewed, and never apply them to the draft. A baseline from a newer Sidelit is not read, replaced, deleted, or pruned. Commit comparisons are not saved, and neither is a remote document's baseline: it lives in memory only.

## 18. Error handling

The error screen saves documents only through `Documents.save` or a native Save Copy. Reload and Quit ask before discarding a draft or the unsent request or note edit (held outside App in `held.ts`, written from an effect), check them again after the question, and refuse while the save dialog is open. With recovery on and startup finished, they first write a final checkpoint without the discarded drafts; a failed write stays on the screen once.

The error screen also drains the private annotation writer before reload or Quit. A failed save requires retry or an explicit discard decision. Include private notes and captured passages in error-log redaction.

A new part of the window goes inside a `Contained` without a new key; a ref-attached effect inside one must follow a new element after Try again. Never send document, draft, selection, request, or note text, or a document's name or path, to the error log or Copy Diagnostics; the log stays bounded, private, local, and in a regular file. The Sidelit host follows the same rule on standard error and keeps no log.

The state a host keeps is two files in one private folder: its list of documents waiting (`waiting.json`), and, only when the person turned the tailnet listener on, `tailnet.json` (invariant 25). Each is private to its user (folder 0700, file 0600), bounded (200 entries and 8 MiB; 16 KiB and 8 devices), written by temporary file and rename, and never follows a link.

The first holds paths and the request's own fields, never document text; the second holds whether the switch is on, a fixed port, and for each paired device a label, a date, and the SHA-256 of its token, never a token, a pairing code, or an address. Standard error never holds a token, a pairing code after `pair` printed it, or a peer's address.

## 19. Compatibility

Every saved or exchanged format has a version (absent means 0.12's, 1), readers pass over fields they do not know, and data or messages from a newer version are left alone and reported, never rewritten or deleted; `COMPATIBILITY.md` lists them. Notes from a newer Sidelit are not read, saved over, or deleted. The request history (`history.rs`) is the same: a file from a newer Sidelit is not read, rewritten, or deleted (Clear History included), the window says so once, and Copy Diagnostics names its version.

Recovery data from a newer Sidelit is not "never chose" (invariant 12). A new field does not change a version unless an older reader would misread it: the checkpoint's `unsent` is version 1. Never send to a Pi session whose extension speaks no protocol this app can use, and never record that as a delivery attempt. The handoff receipt alone has no version (see `COMPATIBILITY.md`).

Pi's `sidelit_review` tool and the Claude Code hook's input and output have none of their own either: they rest on `sidelit review`'s documented output and codes and on Claude Code's hook format, and `COMPATIBILITY.md` lists their shapes.

## 20. Rex panes

Only a `sidelit-link` session created for this connection is eligible for automatic removal. Check its original ID, exact label, unchanged revision, empty windows and empty block list, including detached blocks. Preserve borrowed and renamed sessions and any running host. Rex decides which forwards are orphaned. Never force-close a forward that may reconnect. See `real_rex_only_removes_an_empty_session_it_created` and `shutdown_rechecks_the_session_after_closing_only_orphaned_forwards`.

Sidelit types into a terminal only to send a request the person chose to Claude Code or Codex in a Rex pane (`panes.rs`); never into Pi, never during setup, never a Notes batch.

Just before typing, Rust checks the pane again: a program that both reports itself as Claude Code or Codex and is named `claude` or `codex`, the same process and folder as its listing, one send at a time, that folder holding the document, its own program status idle or done with nothing blocked (no status, or one it does not know, is not ready), bracketed paste on, and an empty input box read from the screen.

The prompt is the request's own, with the no-edit words of Explain and Review, without C0 (but line feed and tab), DEL, or C1, bounded, and goes as one Rex paste event, on `rex`'s standard input, never its arguments; Enter is a separate write, only after the pane is read again. A request that may be in a pane is typed again only on the person's word. The window names only a pane id from Rust's last listing for the document's own machine (a label that reaches this Mac's own Rex lists nothing), never a command, block, session, or address.

Say only what Rex shows (typed, a turn started, a question, a turn ended), never that the agent received or did the request. Typing never takes focus.

## 21. Agent answers

Pi's answer to an Explain or Review is one reply to one request, read only: no reply box, thread, or follow-up in Sidelit, and a new question is a new request.

The extension keeps the text parts (never thinking or tool calls) of the last assistant message of the run the request started, up to the next user message or `agent_settled`, at most 64 KiB of UTF-8 cut at a character boundary and flagged, in its memory only, never in a session entry; a later turn never replaces it (a message from another extension after Pi finished speaking ends the run too), a last message with no words does not erase it, a run that was aborted or whose last message failed is flagged `stopped` and the window says so, and a Change or a batch has none.

It says `answers: true` in its registration, and neither the app nor the host sends `answer` or `piAnswer` to a session without it. Rust takes only the session id it listed and the request id, asks only about an Explain or Review it sent to that session, bounds the reply line and the text again, and never logs it; the host passes it on and keeps nothing.

The window asks once when the turn ends and again only on the person's action, draws the answer from its text alone, as the Markdown it is written in (`AnswerText.tsx`: read by the bundled parser and built from that file's fixed list of elements, with no attribute from the text but a list's first number; a link is its words and where it points, never a link; an image, raw HTML, a reference, and every node the file does not name are their own source text; lists and quotes nested past its limit too; a paragraph's line breaks kept; never `innerHTML`; plain text when it cannot be read), keeps it with the request history, in memory and in the history file on this Mac (`history.rs`, SID-45: private, bounded, until the person clears it; a request read back after a restart is never asked about), and never puts it in a checkpoint, a note, Copy Diagnostics, or the error log (its text, and a restored entry's, is among the log filter's sources).

Say that it is Pi's words and not checked (invariant 16). A Rex pane has no answer: Sidelit never reads one from a pane's screen. Claude Code's answer through its hook follows the same rules for the window and Rust, with the agent named as Claude Code, except that the window asks again when the hook reports that same turn ended again (invariant 24).

## 22. Review verdicts

A review (`sidelit review`) gets at most one verdict, and only from the person's click: Approve, or Send back with notes when there is a note. Everything else is no verdict, and the command exits 1, never 0: Dismiss, closing the tab, Quit, update, Reload on the error screen (each asking once, then checking that the reviews waiting are still the ones asked about), the command timing out or being killed, a newer review of the same document, and a lost connection; the bar says which, and a failed send is tried again only on a click.

Through a host, every client that lists `reviews` is sent the review, one that connects while it waits too; the first verdict from any of them is the one, and the others are told it was answered; a no verdict from one ends it for that client only, and reaches the command when no client holds it.

Nothing is typed into a terminal, and nothing is kept for later: a host never puts a review on its list of documents waiting, and with no app taking reviews the command ends at once, as it does for an app or host too old (an app that does not list `reviews` is sent nothing).

Rust issues the review id, takes from the window only that id, the verdict, and the notes (quote and words), assembles the text (first line `# Review: approved` or `# Review: changes requested`, a quote cut at 600 characters with an ellipsis, a closing line saying the quotes are from the document handed over), and refuses rather than cuts past 64 KiB, 100 notes, or 2,000 characters a note; at most 20 wait in a window. The window names no path, address, socket, or command.

On a Mac the reply channel is a socket the command made, 0600 in a 0700 folder of its own in the command's temporary folder (not required to be the app's), connected only after checking both and the peer's user; through a host it is the host's own connection and private socket. Notes and the verdict live in memory only: never in Notes, a checkpoint, a session, a baseline, the error log, or Copy Diagnostics (their text is among the log filter's sources), and never written to disk by the host or the command. Messages never name the file.

A note keeps the passage it was captured with, whatever the file does later.

## 23. Review hooks

An agent hook (`hooks.rs`) decides only what the person decided.

Claude Code's plan hook prints allow, with `updatedInput` exactly the `tool_input` it was given, only for the person's Approve in a review it started, and only when the reviewed file, read again after the verdict as safely as before, still holds exactly `plan` (otherwise nothing, with one fixed sentence on standard error); deny, with the review's text, only for Send back with notes; and nothing, with exit 0, for everything else: no verdict of any kind, an error, a timeout, input it does not read in full, another event or tool.

It never uses an exit code or `onFailure` that Claude Code reads as a decision (the events of invariant 24 are not the plan hook's, and exit 2 there only to deliver). Its review waits less than Claude Code waits for the hook.

A plan it writes out is private (0600 in a 0700 folder of its own in an owned, private cache folder), never a file the plan names, and removed when the review ends or the hook is stopped (SIGTERM, SIGINT, SIGHUP: the handler only unlinks, removes the folder, and `_exit`s with 128 plus the signal, on paths prepared before the copy is made, printing no decision); the hook holds an exclusive `flock` on its copy's folder (opened with `O_DIRECTORY|O_NOFOLLOW`) for as long as it lives, and a later run removes `plan-*` folders of this user's in the plans folder older than 25 hours that it can lock the same way, without following links, so a copy left by a hook killed outright does not stay and a hook still waiting (after the machine slept, say) keeps its copy.

Setup adds the hook only when the person asks for it by name, never with ordinary setup or Update (Update only re-points setup's own entry whose program is gone; an entry that runs this program, by any path (compared with links resolved on both sides), is on, whatever other keys the person set in it, and is never rewritten by Update or named by the footer, and Turn Off takes it out only when the splice is proven, otherwise saying it was changed by hand and naming the file; an entry for another existing copy of Sidelit is that copy's, shown with its path, never re-pointed by Update or mentioned by the footer, and taken over only by the person's Turn On or `setup --claude-hook` in this copy), and never in a `desktop-test` build.

It changes only its own entry, recognized by its command, keeps every other key and, where it can, every byte; leaves alone, and says so, a file that is not plain JSON, is a link or too large, or already has another `PermissionRequest` group that could match `ExitPlanMode` (any matcher but a plain list of names, letters, digits, `_`, and `-` split by `|` or `,` with spaces around them, none of them `ExitPlanMode` in any case and none empty; the reason says which, and for a list it cannot read, that Sidelit cannot tell what it matches), checking only `hooks.PermissionRequest` in that one file and saying in the docs that other hook events, permission rules, project, local, and managed settings, plugins, and `--settings` are not checked; reports, never rewrites, a `permissions.allow` rule of exactly `ExitPlanMode` in that file (`note`, in doctor and the dialog); ends the lines it adds as the file's own lines end; writes by temporary file and rename after checking the file did not change (the mode is kept; the owner becomes the person running setup, and extended attributes and ACLs are not carried over); and `--remove` takes out only its own entry, keeps every other key and value, and gives back the file's bytes when the file is as setup's add left it, except that an empty `hooks` or `PermissionRequest` that was there before (which reads the same once filled as one setup made) goes with the entry.

Pi's `sidelit_review` tool returns the verdict only from `sidelit review`'s exit 0 and its documented line, at most 256 KiB, whatever Pi's exec bounds; anything else tells Pi there was no verdict and that is not approval. It runs the app's `sidelit` or `~/.local/bin/sidelit` (always, whatever the project folder) before any on `PATH`, and never one found through `PATH` that is in the session's project folder or through a relative entry.

## 24. Claude Code requests

A request reaches a Claude Code session through its hooks (`claude_link.rs`, `claude.rs`) only as the person sent it, and nothing is typed.

Setup adds the entries only when the person asks for them by name (`setup --claude-requests`, Turn On in Set Up Agents), separately from the plan hook, never with ordinary setup, and never in a `desktop-test` build; Update only mends setup's own entries that run a program that is gone, or that all run this one with an event missing or doubled, and any of them running another copy of Sidelit that is there makes them that copy's, which only the person's Turn On here takes over; `--remove` and Turn Off take out only the entries that run this program (links resolved) and setup's own whose program is gone, and with only another existing copy's there change nothing and say they are that copy's, with its path (the plan hook's removal is by its command alone, as before); other hooks under the same five events are kept and are never a reason to refuse; the settings rules of invariant 23 hold (removal may leave an empty event list when the plan hook was added after, which Claude Code ignores), and plain `sidelit-host setup` adds nothing (on a machine with the host the entries are `sidelit-host setup --claude-requests`'s, and its hook is this same hook: see the end of this invariant).

### Waiter lifecycle and private files

The hook runs a waiter only on `SessionStart` and `Stop`; it exits 2 only to deliver one request, with only that request's prompt on standard error, and exits 0 with no output in every other case (retired by a newer waiter, its Claude Code gone, stopped by a signal, which only unlinks its socket, or any failure, a panic included: `main` sets a panic hook that prints nothing before the hook runs, in both crates).

Its folder is `sidelit-claude` in the person's own temporary folder on macOS (`confstr(_CS_DARWIN_USER_TEMP_DIR)`, never `TMPDIR`), `/tmp/sidelit-claude-UID` elsewhere, 0700 and owned, never a link, and when it is there but not that, or cannot be named (the system gives no private temporary folder, or a socket's path in it would be too long), doctor and Set Up Agents say so in a fixed sentence for each case, and the picker too, as a notice that is not connected (no destination, never hiding why Pi could not be asked), but only while this app's request entries are on (`integrations.rs`'s `requests_on`, asked once per listing and only then): someone who never turned requests on hears nothing of them in the picker, the composer, or the footer, whatever is in the temporary folder, except a running session of this feature that is listed; its files are the person's, 0600, opened without following links and written by temporary file and rename; its socket is 0600, the path within the socket-path limit, and it answers only a peer of the same user.

The entry holds only the format, the session id, the folder, Claude Code's and the waiter's process ids, the socket path, that it answers, and whether it takes a Notes batch; the turns file holds only request ids, intents, states, prompt ids, the waiter holding an answer, the count of its turn's `Stop`s, whether it is final, and times, at most 20 requests, pruned after 48 hours; neither ever holds a prompt's or an answer's text, and files of a Claude Code no longer running are removed by the next hook.

A newer waiter retires the older; a waiter whose Claude Code is gone ends. A waiter touches its own entry, turns file, lock, and socket, and the folder, about every 12 hours, without following a link, so a system that removes old temporary files leaves a waiting session's alone; nothing in them changes. A folder that is another user's is said as that, with its owner or an administrator as the way out (`FOLDER_OTHERS`, `claude_folder_others` from a host).

### Refusing a request

The hook does nothing at all for an event from inside a subagent (`agent_id`), or in a session no person is at (`CLAUDE_CODE_ENTRYPOINT` beginning `sdk`, or `CLAUDE_CODE_SESSION_ATTENDED` `0`, as `claude -p` sets), so such a session is never delayed and never listed; and nothing for a turns file or entry that is from a newer Sidelit or cannot be read safely, which no hook changes or removes.

No waiter is armed after `StopFailure`: after a turn that failed, the session takes a request at once only if a waiter from before is still waiting (as after a turn the person typed, which leaves the one the turn before armed), otherwise only after its next turn ends, and the picker says the last turn failed in that case only.

A waiter refuses, and nothing reaches Claude Code, while a turn is open (from `UserPromptSubmit` until its `Stop` or `StopFailure`; an interrupted turn, of which Claude Code tells hooks nothing, stays open until the next turn starts, and the window says it may be working, asking, or stopped), a request id it took before, and a prompt that is not the request's own with its id, is past 48 KiB (refused, never cut), or holds C0 (but line feed and tab), DEL, or C1, or Claude Code's own markers (`<system-reminder`, `</system-reminder`, `<task-notification`, `</task-notification`, in any case of ASCII letters, `_` for `-`, the full-width `＜` `＞` `／` for their ASCII forms, white space after `<` or `</`, and control characters left out), which the window, the app, and the waiter each refuse, never cut or rewrite; the window says the way out is another passage, leaving out unsaved changes (named when only they hold one), or Pi, never a Rex pane.

A message without a format, or with a newer one, is refused both ways.

### Session selection and delivery

The app lists only sessions on this Mac whose Claude Code runs and whose folder holds the open document (never for a document on another machine, whose host lists its own), names them by an id it made, and sends at most once by that id, re-reading the entry, the folder, and the turn just before; the window passes only that id and the request, and the prompt is checked against the request as for a pane. A request that may have been taken is never sent again.

### Turn status and answers

Say only what the hooks showed (the hook took it, Claude Code started a turn with it, that turn ended, which is not success), that a request taken into a turn already running has no answer of its own and settles when that turn ends, fails, or is stopped, and that one the hook took that no turn started with (another began or the session ended first, or a signal ended the hook before it handed the request over) had no turn started with it, never that it was not sent, followed as taken until it is final; a request the hook took is never said not to have reached the session.

A turn whose end another `Stop` hook blocked goes on under the same `prompt_id`: a prompt in it reopens it (a request there joins it), and its later `Stop` replaces the answer held with its last message, which a message with no words never erases; a `Stop` recorded after the next turn began still ends its own request with its answer.

So a settled request is final only once a later turn of the session has ended (a `Stop` or `StopFailure` with another `prompt_id`, recorded as `final` in the turns file with the count of its turn's `Stop`s) or the session has: until then `claude_status` says it is not final, with a revision that moves whenever its record does, the window keeps following it in the same 1.5-second loop (a local read, with no socket unless the revision moved), and when the revision moves it redraws the state, takes What changed again, and asks for the answer again, replacing the one shown; Rust does not treat an answer it took as the answer while the request is not final and its revision moved, and takes the latest before a send.

For Claude Code the window asks again only when the hook reports that same turn ended again, or on the person's action; an ask that comes while an answer is on its way is remembered and made once when that one returns, so the answer shown is never the older message; following stops at final.

The answer to an Explain or Review is the `last_assistant_message` of the turn it started, at most 64 KiB cut at a character and flagged, held only in the waiter's memory and then the app's, never in a file of the hook's (the app keeps what it took with the request in its history file, invariant 21): a waiter holds at most 4 answers and 256 KiB of their text, the oldest going first, a newer waiter of the same Claude Code takes them over from the older one's socket before retiring it (asked once more when the reply did not come whole; if that fails too they are not held, and the window says only that the hook no longer holds the answer and that it is in the terminal), and the app takes those it sent before sending the next request through that waiter; asked for by the request id only for an Explain or Review sent from here; a turn that ended with no words, on an error, or was stopped is said as such and never shown as an empty answer, and a Change has none.

Invariant 21's rules for drawing, keeping, and never logging an answer hold, with the words naming Claude Code.

### Notes batches

A Notes batch goes the same way, under every rule above, as one request (`intent` `batch`, `send_notes` in `claude.rs`, `claude_send_notes`): its prompt is exactly the one Pi receives (`promptFor`), which Rust rebuilds from the batch and compares (`panes::checked_batch`, `tests/prompt.test.ts`); it goes only to a session whose folder holds every note's document, resolved through the grants (a session holding only some is listed, says why, and takes nothing), never for a document on another machine, and only to a waiter whose entry says `batches` (an older one is refused before connecting, with nothing recorded as an attempt); a batch has no answer, and Rust never asks for one.

Notes saves the attempt, with its route, before sending and marks notes sent as for Pi (invariants 11 and 15); one that may have reached the hook is never sent again, not even by Retry, only checked or removed by the person.

Whether anything could have reached the session is a value Rust sends beside its sentence (`Refusal`, decided where the socket is written), never read from the sentence's words, and Rust, not the window, holds a batch to one send: `review.rs` tracks the one delivery record for Claude Code first saved since the app started (only when a read just showed the file held none), `claude_send_notes` must claim it before anything else, at most one send ever does, and a send that cannot claim it sends nothing and takes nothing back.

A saved record is taken back, its notes unsent again, only by Rust, only at the stage that proves it, and the refusal says nothing was sent only once the record is gone: never claimed (`claude_notes_unsent`: the save stopped half way, or a document changed before the send); refused by the send that claimed it, before the write or by a refusal this app knows (a reply it does not know, and `duplicate`, are no refusal); or, on Check receipt after that send is over, proven not taken (`took_nothing`: this app is done with the write, the waiter it wrote to still answers on the same socket, a waiter taking one connection at a time in order, and the turns file, within the hour and with fewer than its 20 records, has none of the batch, so none can have been let go).

In every other case, after a restart included (Rust keeps what it sent in memory only; Notes says Sidelit no longer has its record of sending it), the record stays, and Notes never says the batch did not reach the session. With requests off, Notes hears nothing of Claude Code, except a running session of this feature, which is listed as the composer lists it.

### Claude Code on another machine

On another machine (SID-107) the hook, its files, and every rule above are the same, run there by `sidelit-host hook claude-code`, and the host stands where the app stands on a Mac (`host/src/claude.rs` over `claude_sessions.rs`).

The entries there are added only by the person running `sidelit-host setup --claude-requests` on that machine, never by plain `sidelit-host setup`, the install script, or the app: no message of the protocol and no button changes Claude Code's settings on another machine, and the window only names the command, where it says nothing there can take a request, and only for a host that listed `claudeRequests` (Rust says so with the connected state; for one that did not, the words are the install line and then `sidelit-host stop`).

Behind the `claudeRequests` capability in its `hello`, and only about a Markdown document it serves, checked as a read is, the host lists sessions of its own user under the rules above and names each by an id it made, sends one request at most once by that id and once by its request id, re-reading the entry, the folder, and the turn just before, checks the prompt itself (the request's own with its id, the bound, the control characters, the markers: refused, never cut), answers in codes, never sentences, keeps what it sent and the answers it took in memory only (a hundred requests), and writes nothing of a prompt, an answer, or a document to disk or to standard error; with requests off there it lists nothing and says nothing but a running session of this feature.

The app (`remote/claude.rs`) takes from the window only a target id it listed for that document on that machine and the request, checks the prompt against the request as for a pane, says each code in fixed words of its own, takes a code it does not know, and a connection lost while it waited, as a request that may have been taken and is never sent again, bounds the status and the answer again, keeps all of it in memory only (the window's request history file, invariant 21, apart), and asks a host that has replaced the one it sent through nothing about that request.

### Following a remote request

Following is the window's own loop asking through the host, never a push from it: each tick until the turn ends, each fourth tick while a settled request is not final, stopping at final. A look is one message on the live link the request went through: Rust asks Rex whether it lists the machine only when no link is live (`reachable`, `remote/mod.rs`), never a subprocess per look.

While the machine cannot be asked nothing shown changes and it asks again; after `AWAY_TICKS` such looks in a row (about 20 seconds) the window asks each fourth tick and says in one fixed sentence that it cannot ask the machine now (`cannotAsk`), never that the request was not taken, until one look succeeds. A Notes batch never goes to Claude Code on another machine. A host from before this is asked nothing about Claude Code and lists nothing, and an app from before this passes over the capability.

## 25. Tailnet access

The host's tailnet listener (SID-35, `tailnet.rs`) is opt-in per machine and lets in only the person's own devices. Only `sidelit-host setup --tailnet`, run on that machine, turns it on (never plain setup, the install script, the app, or a protocol message), and `--remove` turns it off and forgets every device; Linux only until a Mac is built and tested.

It binds only addresses `tailscaled` lists for this machine that are inside 100.64.0.0/10 or fd7a:115c:a1e0::/48, never a wildcard, LAN, or public address, and when it cannot learn them the host serves as before without it and doctor says why; it is never started with `--stdio`.

Before reading or answering a connection, ask `tailscaled` for the peer identity. Close silently on failure, a tagged or shared peer, a connection from this machine, or an address outside the tailnet. Both `UserProfile.ID` and `Node.User` must identify this person. An untagged server uses its own `Self.UserID`. A tagged server requires an explicit numeric owner set locally with `--owner-id=NUMBER`. Never use the server tag’s ID as a person or allow the pin to override an untagged server's owner. Changing this pin requires removing access and forgetting devices. Recheck setup for every connection.

Pairing requires a one-time code held only in memory (10 characters, 10 minutes, one outstanding, invalid after five wrong tries, consumed on success). Accept only the original Tailscale node and the device credential for the chosen mode. Compare the SHA-256 digest to every stored digest in constant time. Keep device tokens off loopback and loopback tokens off the tailnet. Use disjoint inputs for full and inbox tokens so even older hosts cannot mistake one for the other.

Full `pair` and `hello` allow ordinary protocol access. The [device inbox](host-protocol.md#device-inbox) uses `inboxPair` and `inboxHello`. Never grant inbox credentials live opens, waiting-list access, paths, agent APIs, or another pairing’s deliveries. Limit both modes together to eight paired devices, eight simultaneous connections and a five-second greeting deadline. `unpair`, `--remove` and replacing a pairing end its connections. Check the state file every second even after another process takes over the private socket. Revocation must also invalidate pending copies. A replacement pairing never inherits them.

Only the same-user command may queue an explicit snapshot. Validate the canonical Markdown source under the held root and enforce Scorro's size bound. Keep private immutable bytes under a versioned, bounded index separate from shared waiting requests. Bind a receipt to the exact pairing, root, revision and payload. Acknowledge queuing after durable publication, transfer after client verification, offline availability after client storage and opening only on explicit app confirmation. Never infer human reading. Preserve pending copies on disconnect, refuse overflow and never fall back to desktop delivery.

[Host integration tests](../host/tests/host.rs) cover tagged owners and isolated tokens in `tagged_server_pins_its_owner_and_isolates_inbox_tokens`. The `inbox_` tests cover interrupted reads, duplicate retries, changed sources, revocation, capacity, corruption, newer data and legacy host refusal.

A debug build only takes the LocalAPI socket and a loopback bind address from `SIDELIT_TEST_TAILSCALED` and `SIDELIT_TEST_TAILNET_BIND` (the second only with the first), so a variable in a person's environment can never point a release build at another `tailscaled` or off the tailnet. Reading or asking `tailscaled` is the only connection the host makes, over its Unix socket; the host adds no HTTP client.

### iOS inbox copies

Treat an explicitly delivered snapshot as a private, read-only copy. Only a verified complete transfer earns a transferred receipt. Require protected local persistence before acknowledging offline and foreground reader readiness before acknowledging opened. Never equate opening with reading. Retain old notes with their own snapshot. Never use a source path, title or text match alone to reattach them. Verify this in [transport](../ios/Tests/TransportTests.swift), [storage](../ios/Tests/LibraryTests.swift), [window](../ios/Tests/WindowTests.swift) and [reader](../ios/Reader/test.mjs) tests. Allow the local page to exchange only reading commands and bounded reader events for the current revision. No document-controlled URL may load automatically. Keep pairing material in the device-only Keychain and out of WebKit, notifications and diagnostics.

Save a note and any explicitly confirmed replacement in one protected catalog write. A failed save must keep the draft and its passage available for retry. Prevent swipe dismissal of changed drafts and confirm before discarding. Check that the original saved entry still matches before editing or replacing it.

On each background wake, require access to protected data and load the catalog before counting new copies. A full library must still acknowledge earlier openings. If the host still lists a delivery, confirm its offline storage before sending its opening receipt. Record an opening once per destination when the page is ready, visible and active, in either event order.
