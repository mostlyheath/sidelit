# Sidelit roadmap

## The road to 1.0

Status: agreed on 2026-12-03, not started. 0.10.0 is in daily use on a Mac. Its packaged smoke tests have not been run.

Under semantic versioning, 1.0 is a promise about what will not break. Sidelit already has most of the features a 1.0 needs. It lacks proof (a machine that opens the real app on every change), promises (interfaces that can change without breaking an older copy), and reach (one agent, on one machine).

### Decided

- **The name is Sidelit.** The repository and the update feed are `mostlyheath/sidelit`. Installed copies still fetch updates from the old owner's address, which redirects.
- **Apple Silicon only.** The oldest supported macOS is the oldest one a CI runner offers. Intel has been built for every release and run on none.
- **Send reaches Pi, Claude Code, and Codex.** Each agent's own route comes first, then a thread in Plait. Typing into a terminal is the last resort: only into a pane known to be idle, and shown as typed, not confirmed. This replaces the rule that delivery never types into a terminal.
- **Files and agents on another machine are part of 1.0.** Agents often run on a remote host, and Sidelit opens only local files today.
- **Drafts survive a crash by default.** Recovery is on for new installations, said on the first-run page, and can be turned off in Settings. This changes invariant 12.
- **1.0 is a public release.** The release candidate holds for seven days of daily use with no lost work and no interface change.
- **Windows comes after 1.0.**

### What 1.0 promises

1. **Your files.** Sidelit never writes a file you did not save, never overwrites a version it has not shown you, and never drops a draft because of something that happened outside it.
2. **The command.** Every flag, exit code, and `--json` shape of `sidelit` keeps working through 1.x. New ones may be added.
3. **The agent link.** Any 1.x app works with any 1.x agent extension, or says plainly which one to update.
4. **Saved data.** Notes, review marks, recovery data, and preferences written by any 1.x are read by every later 1.x. Data from a newer version is left untouched and reported.
5. **The bridge script.** A copy of `sidelit.js` in a project keeps working through 1.x, or the app says it is out of date.
6. **Updates.** Every 1.x can reach the latest 1.x from inside the app.
7. **What it runs on.** The macOS versions and processors named are ones each release is tested on.

Not yet decided: the list of what 1.x does not promise (the look, menu layout, default keys, plain-text command output, the wording sent to an agent).

### Rules these steps change

Each is rewritten in `AGENTS.md` by the step that changes it, with tests, and not before.

- Invariant 6 names Pele and KaTeX as the only renderers of document content in the privileged webview. Drawing a safe part of raw HTML adds a third.
- Invariant 12 says recovery is opt-in.
- "Sidelit never writes into an active terminal as a delivery mechanism" (user guide).
- "Answers stay in Pi" (README, user guide, and the split with Plait). Showing an answer beside its passage must not become a conversation: one reply to one request, read-only, with no way to answer back from Sidelit.

### 0.10.x: quieter, then seen

Goal: less on the screen, and what daily use and the packaged tests show is fixed.

- The subtraction pass agreed on 2026-12-03: steps 16 to 22 of the [design page](DESIGN.md#how-much-to-show). The toolbar goes from nine things to four, the footer is empty on a normal day, and a palette on ⌘K and a few named switches reach everything that left the surface. It comes first, because the steps below would otherwise inspect views that are about to change.

- Go through every view in Stillwater Deep and Light, wide and at 720 by 480, by pointer and keyboard (step 15 of the [design rebuild](DESIGN.md#build-order)).
- Run and repair the five smoke scripts, which were rewritten for the new labels without being run.
- Confirm or reopen the ghost scroll bug.
- Fix what 0.10.0 shipped knowing: the second bar row at 720 by 480, the composer over the selection in a narrow window, the toolbar Save with a panel open, Close Tab under an unsent request, and the MDX image beside text.

Done when: every smoke script passes on the packaged app, and the design page's "Built today, to be replaced" table is empty.

### 0.11: checked

Goal: a machine opens the real app on every change.

- Packaged smoke tests on a macOS runner, on pull requests and before a release can publish.
- A browser-level test suite in the repository: the real frontend against a mocked backend in headless Chromium, clicking through the main flows. It runs on Linux and is the first test of `App.tsx`.
- An error screen that still lets each draft be saved, a bounded local log, and **Help → Copy Diagnostics** with no document text in it.
- A performance budget: benchmarks for opening, typing, and stepping changes in a 256 KiB document and a 50,000-file folder; the per-keystroke work delayed; a time limit on drawing a diagram.
- Developer ID signing and notarization in the release workflow.
- Apple Silicon only builds, and the oldest macOS runner in CI.

Done when: a release cannot publish unless the packaged smoke tests pass, the first notarized build opens without a warning, and the benchmarks have recorded numbers.

### 0.12: promised

Goal: every interface has a version, so the formats can keep changing until 1.0 without stranding an older copy.

- A version in every message and saved file. Readers ignore fields they do not know. Sending checks the protocol, not only `doctor`. A saved mark from a newer version is kept and reported, not dropped.
- A test in CI that runs the previous release's extension, bridge script, and saved files against the new app, and the reverse.
- `COMPATIBILITY.md`: the promises above, the JSON shapes, the exit codes, the file formats, and how something is retired.
- The update feed, the release workflow, and the documents name `mostlyheath/sidelit`, with one release that carries installed copies across.
- **Sidelit → Install Command Line Tool…**, **Tools → Set Up Agents…**, and a first-run page that offers both.
- A Settings window: theme, fonts, text size, reading width, recovery, the default agent.
- Recovery on by default, with the unsent request in the checkpoint.

Done when: the old-against-new test passes both ways, `COMPATIBILITY.md` matches it, and a 0.11 installation updates across the address change.

### 0.13: any machine

Goal: open a folder on another host and work in it as if it were local.

- A headless Sidelit helper on the remote host: the Rust core without the window. It reads, writes, watches, searches, and reads Git, under the same path grants and the same save rules as the local service.
- One protocol between app and helper that does not depend on how the bytes travel.
- SSH first: the app starts the helper over an SSH login the person already has and talks to it on standard input and output, so nothing listens on the remote host.
- A Tailscale listener second, opt-in, so the helper keeps running when the connection drops.
- Installing the helper from the app over the same SSH connection: a signed Linux archive for each architecture, checked before it is unpacked, with no `sudo`. Plait's host installs this way.
- Every document, note, mark, and request records which machine it belongs to.
- Agent discovery and delivery run in the helper, so the next milestone's routes work on either side.
- Linux: the helper is tested on a headless host. The desktop package is checked in CI under a virtual display, because no Linux machine with a screen is at hand.

Decided on 2026-12-03: Sidelit ships its own helper and needs neither Plait nor Rex on the remote host. Because the protocol is separate from the transport, Rex or a Plait host can be added later as another way to start the helper. Not chosen: files over SFTP alone or a mounted folder (changes are found late and delivery cannot reach the agent), a port of Sidelit's own with a pairing code, a relay service, and the interface served to a browser.

Done when: a document on a remote host opens, saves with the same conflict checks, refreshes when an agent there edits it, and survives the connection dropping with its draft intact; and a host with no helper can be set up from the app.

### 0.14: any agent

Goal: the whole loop works with Pi, Claude Code, and Codex, on this machine or another.

- Send to Claude Code and Codex with a receipt, the same marks, and the same list of what changed during the request. See [Send to any agent](#send-to-any-agent).
- Words that fit any agent: **Send**, one agent picker, and `doctor` and Set Up Agents for each.
- **Open in Sidelit** from Plait.
- A request sent to a thread in Plait. Plait must first accept a message from another app, which changes its host contract.
- Request history that survives a restart, private and bounded as notes are.
- The agent's answer to an Explain or Review, shown beside its passage, within the limits under [Rules these steps change](#rules-these-steps-change).

Done when: a request to each agent shows working, finished, and what changed; no route can answer a permission prompt or submit half-typed text; and Plait can hand a file to Sidelit.

### 0.15: the page

Goal: agent-written documents read as they will appear, and the editor forgives.

- The safe part of raw HTML drawn while reading: a short allow-list, sanitized, drawn over the text as math is, never entering the draft.
- Local SVG images in Markdown, as inert image data.
- Footnotes and GitHub alerts drawn; the source stays byte for byte.
- Undo that survives a tab switch.
- A VoiceOver pass over open, read, select, request, review changes, and save.
- A read-only view of any text file, so links from a plan open and "what changed" can list code.
- Paste or drop an image: saved beside the document, with a relative link.
- Print, PDF, and a standalone HTML copy of the rendered page.

Done when: a README-style sample added to `samples/` draws without source showing, VoiceOver can complete the core loop, and undo survives a tab switch.

### 0.16: more than one window

Goal: a second window with its own folder.

- Tabs, menus, the single-instance handoff, close approvals, and recovery each learn that there can be two windows.

Done when: Quit, update, and recovery ask about and restore every window's drafts and requests.

### 1.0.0

- A release candidate with no new features, in daily use for seven days with no lost work and no interface change.
- Updating from 0.9.1 and from 0.10.0 keeps notes, marks, and preferences.
- The README picture, the guide, and the release notes describe 1.0.

### After 1.0

- Windows. The Pi link uses Unix sockets and file permissions, and nothing has been built or tested there.

## Design rebuild

Status: decisions recorded on 2026-12-03. Steps 1 (tokens and themes), 2 (controls and tones), 3 (words), 4 (marks), 8 (empty requests), 9 (menus and keys), 10 (a column beside the document), 11 (reading width), 5 (the composer and selection actions), 6 (one bar above the document), 7 (messages), 12 (tabs), 13 (Notes), and 14 (copy and small things) shipped in 0.10.0 and have not been inspected on a Mac; step 15, the inspection, is next. Sidelit moves onto the design language it shares with Plait, and a review of the 0.9.1 interface becomes fifteen small steps: controls and text tones, words, marks, the composer, one bar above the document, messages, menus and keys, a column for the composer, reading width, tabs, notes, and copy. [DESIGN.md](DESIGN.md#build-order) has the decisions, what each step replaces, and when each is done.

## Batch review notes

Status: implemented in v0.4.0. One local list, 20 notes, and one immutable batch delivery record. Save as note is the explicit local-save action. No task history, automatic sending, or completion tracking.

While reading, collect several selected passages or elements with individual
Explain, Review, or Edit instructions. Keep reading without sending each note
immediately, then review the collection and send it deliberately to an existing
Pi session. Keep the interface compact; this is a review list, not agent chat.

Acceptance criteria:

- Add a note from text selection, element inspection, or the current document.
  Each note retains its instruction, intent, document identity and capture version.
- Keep saved notes when hiding the composer, changing tabs, refreshing, or exiting.
  Composer edits require Save as note, Save note, or Save to Notes on exit before
  they are stored. Quit, window close, and update/restart offer Save to Notes /
  Discard / Cancel for unsent requests and unsaved note edits; failed saves stop exit.
- Show a concise list with edit, remove and Reveal selection actions. Reattachment
  must fail closed, and stale or unsaved context must remain visible.
- Let the user choose which notes to send, inspect the final payload and explicitly
  select the target. Never silently combine different projects or change intent.
- Bound both individual notes and the aggregate message. Freeze sent IDs, payloads
  and destination; safely retry uncertain delivery without duplicating accepted notes.
- Distinguish unsent, received and accepted notes. Busy or disconnected Pi sessions
  must not lose notes or misrepresent delivery as completed work. Answers stay in Pi.
- Test multiple documents, stale captures, partial failures, retries, keyboard use,
  and the minimum window size. Preserve the single-request path and editor safety.

Current behavior and delivery semantics are documented in [README.md](README.md).

## Send to any agent

Status: Copy as prompt shipped in 0.9.0; direct delivery not started. It is the 0.14 milestone of [the road to 1.0](#the-road-to-10). Today requests only reach Pi directly. Let them reach Claude Code,
Codex, and other agents in sessions that are already running.

Decided on 2026-12-03: an agent's own route first, then a thread in Plait, and typing into a terminal only as a last resort, into a pane known to be idle, shown as typed, not confirmed.

Routes that type nothing, read from each agent's help text and documentation and not yet tried:

- **Codex:** `codex queue --thread <id> --message <text>` queues a message for an existing session (seen in codex-cli 0.171.0).
- **Claude Code:** a channel, which lets a local MCP server push a message into a session and receive a reply. It is a research preview, and the session must be started with a flag. Its hooks report when a turn starts and ends, with the session and its folder. Nothing documented reaches a session that was started without that setup.

The last resort, from reading how [Orca](https://github.com/stablyai/orca) does it:

- Keep the Pi bridge, which has the strongest receipts.
- For agents in Rex panes, paste the request and press Enter with
  `com.superlogical.terminal.write`, then watch `com.superlogical.terminal.program_status`
  for a turn starting. No start flags or restart should be needed.
- For everything else, keep Copy as prompt.

Also planned for 0.14, and not yet agreed on Plait's side: send the request to a thread in [Plait](https://github.com/mostlyheath/plait), which already runs Claude Code and Codex with a queue and a record of what each turn changed. That would need no typing and would give a real receipt, but Plait has not agreed to take messages from another app.

Requirements for the typing route:

- Never send to a pane that is waiting on permission, or whose process has changed.
  Enter could answer the dialog.
- Don't submit text the person has half typed. Orca doesn't appear to guard against this;
  reading the screen first needs a parser for each agent.
- Say what was actually confirmed. Sidelit can show "sent" and "a turn started" but can't
  tie a turn to a request, and an already busy agent gives no confirmation at all.
- Carry the no-edit instruction for Explain and Review through every route.
- Discovery only accepts a process named `pi`; Claude's process name is its version, so
  match on `argv0` or the status app.

Unverified: `write` hasn't been tried. `program_status` has only been seen on one Claude
Code pane; Orca's matrix lists Codex and Pi as reporting it too. Paste timing differs by
agent, so check Orca's `src/shared/agent-prompt-injection.ts` (MIT) first.

## Ghost scroll bug

Status: two likely causes fixed, awaiting confirmation on macOS. After one Reveal selection, every remount of the rich editor or HTML preview (tab switch, Source to Rendered) replayed it and scrolled to the request's selection; reveals are now claimed once, like jumps. Images arrive over IPC with no size, so recreated image views (disk reloads after an agent edit) collapsed and re-expanded above the viewport, and WebKit has no scroll anchoring; their last known size is now reserved. If drift remains, check Mermaid and KaTeX drawing after the saved scroll position is restored.

## Sidebar icon clarity and tooltips

Status: done for 0.9.1. The folder "contains changed documents" Git mark was the same filled accent dot as a tab's unsaved-changes dot; it is now a ring. Both marks have tooltips, and Git marks say "Git:" so they are not read as review or save state.
