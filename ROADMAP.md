# Sidelit roadmap

## The road to 1.0

Status: 1.0.0 was released on 2026-12-14. This road was agreed on 2026-12-03 and amended on 2026-12-07, 2026-12-08, and 2026-12-10. Since 2026-12-08 a release has taken the next number, and the headings below name steps, not versions.

Under semantic versioning, 1.0 is a promise about what will not break. When this road was agreed, Sidelit already had most of the features a 1.0 needs. It lacked proof (a machine that opens the real app on every change), promises (interfaces that can change without breaking an older copy), and reach (one agent, on one machine).

### How 1.0 was reached

On 2026-12-12 the owner chose to release 1.0 on Monday 2026-12-14, without the seven-day release candidate (SID-56). They had used 0.12 daily for weeks. The last days added reading places and the Reading list (SID-112, SID-113), Show me (SID-114), System, Light, or Dark appearance (SID-121), Read Markdown from Clipboard (SID-124), quiet arrivals and approvals bound to what was handed over, clearer session names in the picker (the first part of SID-122), and a new icon. Before release:

- Every packaged smoke script passed on slarti (Apple M2 Pro, macOS 27.2.1) against the code released ([verification](VERIFICATION.md)). They cover opening, editing, saving, conflicts and recovery, requests, Notes, reviews, the Pi companion, Claude Code's plan and request hooks, remote reading with a stand-in Rex, request history across a restart, and the pages prepared for Export and Print. The updater's own smoke test last passed on 0.12.30.
- Packaged apps built from 0.9.1 and from 0.10.0 left notes, marks, and preferences that the current app read unchanged (SID-57).
- The benchmarks were recorded on the same Mac ([performance](docs/performance.md)). A key press and opening a 256 KiB document are within budget. The work after a pause in a large document is not (SID-86), and improving it is after 1.0 (SID-111).
- The owner confirmed the title bar is the toolbar's color in every theme (SID-63), and that Rex is found when Sidelit starts from Finder (SID-97). SID-11, the ghost scroll, stays open for a reproduction.

- The owner checked on their own Mac, with 0.12.32 and the nightly built from the same code: the arrival notification, Print to PDF, the native Export as HTML write, links from a document on another machine through a real Rex connection (each hidden or other-folder target asked in a native confirmation first), a request to Claude Code on another machine through its hook with the answer coming back, switching to Nightly and updating, and the Dock icon in light and dark ([verification](VERIFICATION.md)).

Not run on a Mac before 1.0: a Claude Code session on the Mac itself, SSH machines, and printing to paper.

Moved after 1.0 on the same day, from the steps below: saving, search, and Git on another machine (SID-32, SID-36), so a document there stays read only in 1.0; installing the host from the app (SID-34), since the one-line install works; Codex's own route with a receipt (SID-39), since Codex is reached in a Rex pane; pasting or dropping an image (SID-53); a second window (SID-55); and the Linux desktop package in CI (SID-38).

### Decided

- **The name is Sidelit.** The repository and the update feed are `mostlyheath/sidelit`. Installed copies still fetch updates from the old owner's address, which redirects.
- **Apple Silicon only.** The oldest supported macOS is the oldest one a CI runner offers: 15, on `macos-15`. Intel was built for every release up to 0.10.3 and run on none.
- **Plait stepped back; Rex and Sidelit are the focus** (2026-12-07). Opening a file in Sidelit from Plait and sending a request to a thread in Plait are after 1.0.
- **Send reaches Pi, Claude Code, and Codex.** An agent in a Rex pane is reached through Rex first. Each agent's own route (Codex's queue, a Claude Code channel) is second, for a session outside Rex or for a stronger receipt. Pi keeps its own bridge. Typing into a Rex pane happens only into a pane known to be idle, never into one waiting on a permission prompt, never over half-typed text, and is shown as typed, not confirmed. This replaces the rule that delivery never types into a terminal.
- **Files and agents on another machine are part of 1.0.** Agents often run on a remote host. Amended on 2026-12-10: 1.0 reads a document there and sends requests about it to the agents there; saving there is after 1.0.
- **Drafts survive a crash by default.** Recovery is on for new installations, said on the first-run page, and can be turned off in Settings. This changes invariant 12.
- **1.0 is a public release.** It was to follow a release candidate held for seven days of daily use; on 2026-12-12 the owner chose to release it on 2026-12-14 without one instead (see [How 1.0 was reached](#how-10-was-reached)).
- **Windows comes after 1.0.**
- **Sidelit is a host and a client** (2026-12-08). A host process runs on every machine that holds documents, headless ones included, and a client streams from it. The first host is the one on a remote machine, read only (SID-89). The Mac's own host stays inside the app until the protocol covers what the app does locally; when it is split out is not decided. The protocol is kept apart from how it is carried, a Rex forward today, so another kind of client can reach a host later. In these documents "host" is the Sidelit process and "machine" the computer, since Rex calls machines hosts.
- **An agent can wait for the person's verdict** (2026-12-09). `sidelit review` hands a Markdown file over and blocks until one verdict, which comes back as the command's output; no verdict is never approval. Part of "0.14: any agent"; steps 1 and 2 of SID-101 are built, and so are Claude Code's plan hook (opt-in) and Pi's `sidelit_review` tool, so a plan opens by itself.
- **Packaged smoke tests do not gate a release** (2026-12-08). The scripts stay in the repository as tools. Every pull request runs the browser suite and its view checks on Linux, and the release workflow checks that the signed, notarized build starts and stays running.

### What 1.0 promises

1. **Your files.** Sidelit never writes a file you did not save, never overwrites a version it has not shown you, and never drops a draft because of something that happened outside it.
2. **The command.** Every flag, exit code, and `--json` shape of `sidelit` keeps working through 1.x. New ones may be added.
3. **The agent link.** Any 1.x app works with any 1.x agent extension, or says plainly which one to update.
4. **Saved data.** Notes, review marks, recovery data, and preferences written by any 1.x are read by every later 1.x. Data from a newer version is left untouched and reported.
5. **The bridge script.** A copy of `sidelit.js` in a project keeps working through 1.x, or the app says it is out of date.
6. **Updates.** Every 1.x can reach the latest 1.x from inside the app.
7. **What it runs on.** The macOS versions and processors named are ones each release is tested on.

Decided (SID-59, 2026-12-11): the whole promise is the seven above; a few plain-text lines and words agents stand on (the request marker, a verdict's first line, the word `host` in `--version`, two endings and one start on standard error); limits that only go up; saved data carried across when a file moves; and the retirement rules, under which nothing without a version is retired before 2.0. The look, menus and keys, saved files' paths, other plain-text output, the wording sent to an agent, the window's words, and what Sidelit does not own may change in any 1.x. `COMPATIBILITY.md` has the list.

### Rules these steps change

Update the [safety invariants](docs/safety-invariants.md), their [summaries](AGENTS.md#safety-invariants) and their tests in the step that changes each rule.

- Invariant 6 named Pele and KaTeX as the only renderers of document content in the privileged webview. Drawing a safe part of raw HTML added a third; rewritten by SID-47.
- Invariant 12 said recovery is opt-in. Recovery on by default, with the unsent request in the checkpoint; rewritten by SID-30.
- "Sidelit never writes into an active terminal as a delivery mechanism" (user guide). Typing a request into Claude Code or Codex in a Rex pane, only while it is idle with nothing typed; rewritten by SID-41: "Sidelit types into a terminal only to send a request you chose to Claude Code or Codex in a Rex pane, and only while that agent is idle with nothing typed; it never types into Pi, and setup never types into a terminal."
- "Answers stay in Pi" (README, user guide, and the split with Plait). Showing an answer beside its passage must not become a conversation: one reply to one request, read-only, with no way to answer back from Sidelit. Rewritten by SID-46: Pi's answer to an Explain or Review shows under its request when Pi's turn ends, as plain text, in memory only, with no reply box, thread, or follow-up; a new question is a new request (invariant 21). Changes, Notes batches, and Rex panes keep their answers where they ran.

### 0.10.x: quieter, then seen

Goal: less on the screen, and what daily use shows is fixed.

- The subtraction pass agreed on 2026-12-03: steps 16 to 22 of the [design page](DESIGN.md#how-much-to-show). The toolbar goes from nine things to four, the footer is empty on a normal day, and a palette on ⌘K and a few named switches reach everything that left the surface. It comes first, because the steps below would otherwise inspect views that are about to change.

- Sidelit is brought into step with Stillwater for apps version 4: spacing, the focus ring and shapes, tabs, the welcome page, empty and waiting views, color roles, and the original Stillwater theme. It is tracked as SID-65 to SID-71 and SID-77, and comes before the Mac inspection.
- Go through every view in Stillwater Deep and Light, wide and at 720 by 480, by pointer and keyboard (step 15 of the [design rebuild](DESIGN.md#build-order)).
- Confirm or reopen the ghost scroll bug.
- Fix what 0.10.0 shipped knowing: the second bar row at 720 by 480, the composer over the selection in a narrow window, the toolbar Save with a panel open, Close Tab under an unsent request, and the MDX image beside text.

Done when: the design page's "Built today, to be replaced" table is empty, and `DESIGN.md` lists no difference from the shared page that is not a recorded decision.

### 0.11: checked

Goal: a machine opens the real app on every change.

- Done (SID-19): a browser-level test suite in the repository, `pnpm test:browser`: the real frontend with its real editors against a mocked backend in headless Chromium, clicking through open, read, request, review changes, save, and conflict. It runs on Linux in CI.
- Done (SID-20): an error screen that still lets each draft be saved, a bounded local log, and **Help → Copy Diagnostics** with no document text in it.
- Done (SID-21): a performance budget with recorded numbers in [docs/performance.md](docs/performance.md): benchmarks for a 256 KiB document and a 50,000-file folder, changes and the outline worked out once typing pauses, and a limit on diagrams checked before drawing.
- Developer ID signing and notarization are in the release workflow (pull requests 3 and 4). What remains is seeing the first notarized build open without a warning.
- Done (SID-74): the browser suite makes seven of the checks from "Checking a view" on 40 views in both Stillwater themes at 1280 and 720 wide, against a short list of known findings.
- Done (SID-72): theme values come from Stillwater's `palette.js`. A copy of its export is checked in, and a test holds the three Stillwater themes to it.
- Done (SID-23): Apple Silicon only builds, and the oldest macOS runner in CI. The release builds `aarch64-apple-darwin`, the minimum macOS is 15, and CI runs on `macos-15`. The release workflow has not run since.

Done when: the browser suite runs on every pull request, the first notarized build opens without a warning, and the benchmarks have recorded numbers.

### 0.12: promised

Goal: every interface has a version, so the formats can keep changing until 1.0 without stranding an older copy.

- A version in every message and saved file. Readers ignore fields they do not know. Sending checks the protocol, not only `doctor`. A saved mark from a newer version is kept and reported, not dropped.
- Done (SID-25): a job in CI, `compat`, runs `scripts/compat.py` on every pull request: this version against the previous release, both ways, for saved files, the Pi extension, the preview bridge, and the Sidelit host. The half that needs the previous release to carry the harness (its code writing and reading saved files) starts with the release after the first one that has it, and is said as skipped until then.
- `COMPATIBILITY.md`: the promises above, the JSON shapes, the exit codes, the file formats, and how something is retired.
- The update feed, the release workflow, and the documents name `mostlyheath/sidelit`, with one release that carries installed copies across.
- **Sidelit → Install Command Line Tool…**, **Tools → Set Up Agents…**, and a first-run page that offers both.
- Done (SID-29, 0.12.29): Settings, a dialog in the window on ⌘,: theme, fonts, text size, reading width, the Show switches, the arrival notice, and recovery, each the same preference as its menu item. Not a second native window, and no default agent: the picker remembers the session chosen for each project.
- Done (SID-30): recovery on by default, with the unsent request in the checkpoint.

Done when: the old-against-new test passes both ways, `COMPATIBILITY.md` matches it, and a 0.11 installation updates across the address change.

### 0.13: any machine

Goal: open a folder on another host and work in it as if it were local.

- A headless Sidelit host on the remote machine: the Rust core without the window. Built: reading and watching. After 1.0 (2026-12-10): writing, search, and Git. As first written: it reads, writes, watches, searches, and reads Git, under the same path grants and the same save rules as the local service.
- One protocol between app and host that does not depend on how the bytes travel.
- Rex first, where Rex on the Mac is connected to the machine: the app starts the host through Rex. A host started through Rex keeps running when the connection drops.
- SSH second, for a machine with no Rex. Built in 0.12.28 (SID-33): the person adds the machine by the name they give `ssh`; the app asks the machine for its host over that login, starts one in the background when none answers, and carries its connection on one `ssh -W` to the host's loopback port there, so the host is the same one the machine's `sidelit` command reaches and nothing new listens on either machine.
- A Tailscale listener, opt-in, for a client that can run neither Rex nor SSH, such as a phone. Decided on 2026-12-10 and built on the host in 0.12.26: only the person's own devices, each paired with a one-time code. No app uses it yet.
- After 1.0 (2026-12-10). Installing the host from the app over the same SSH connection: a signed Linux archive for each architecture, checked before it is unpacked, with no `sudo`. Plait's host installs this way.
- Every document and request records which machine it belongs to. Notes and marks on a remote document are after 1.0 (2026-12-10), with saving there.
- Agent discovery and delivery run in the host, so the next milestone's routes work on either side.
- Linux: the host is tested on a headless machine, in CI. After 1.0 (2026-12-10): the desktop package checked in CI under a virtual display, because no Linux machine with a screen is at hand.

Decided on 2026-12-03: Sidelit ships its own host. The host still needs neither Plait nor Rex on the machine to run, and the protocol does not depend on the transport. On 2026-12-07 the order changed: Rex is the first way to start and reach the host, and SSH is second. A Plait host can be added later as another way to start it. Not chosen: files over SFTP alone or a mounted folder (changes are found late and delivery cannot reach the agent), a port of Sidelit's own with a pairing code (except, since 2026-12-10, the opt-in tailnet listener above), a relay service, and the interface served to a browser.

Spike, 2026-12-08 (SID-89): the app reaches the host through a Rex port forward, a plain byte stream between machines, and calls Rex by running the `rex` command, as it already does for agents. Rex's own data connection is not documented, and reading a file through a terminal pane changes its bytes. Run on arthur against its own Rex: a forward carried newline-delimited JSON both ways, `forward open` found a pane's listening port, a killed forward stayed listed as `away`, and Rex's own download call read any file the user could read, with no path limit. The host is built first: `host/`, one static binary, `sidelit-host`, that serves Markdown read only under a root (`docs/host-protocol.md`) and, under the name `sidelit`, is the machine's command for agents. It is built and tested on Linux; its tests also run on macOS in CI. The window reads them, read only: File → Open on Another Machine connects to a machine Rex lists and browses the folder the host serves, an agent's request there opens a document with its walkthrough, a change there is marked, a drop keeps the page with Reconnect, and machines connected to are reconnected at start. Editing and saving there, folders as a workspace, search, Git, and requests are not built. Still needs the Mac: the name zaphod's Rex gives arthur, finding `rex` from an app started in Finder, forwards across a network drop or sleep, and whether a host pane outlives the Mac disconnecting.

Done (SID-92, 2026-12-08): a document handed over while no app is connected waits. The host keeps the request in a private, bounded list that outlives it (its first state; `docs/host-protocol.md`, "What a host keeps"), and the command says it was kept and exits 0. When the app connects, the status footer says how many documents are waiting, and Open on Another Machine lists them, to open with their walkthroughs or dismiss; nothing opens by itself. Not built: keeping a request when no host is running, and telling another host's clients that the shared list changed.

Done (SID-102, 2026-12-09): a machine switcher at the top of the sidebar, as Plait's. Once another machine is in use, the heading names the machine the sidebar shows, with its state and what waits there in words, and the sidebar follows the active document. Its menu lists This Mac and every machine with its counts, keeps a failure on its row with Retry, chooses one machine or all, and gives a machine a tint of its own. With one Mac nothing of it is drawn. Not built: Ctrl-1 to Ctrl-9 for machines (Ctrl-1 to Ctrl-3 are Read, Edit, and Source), a tint for This Mac, and a quiet link to a machine apart from its one connection.

Done (SID-100, 2026-12-10): a code or other text file opens from another machine, read only in Source, when an agent there hands it over or a report open from there links to it (`src/server.rs#L42`) from its own folder or below, or a folder the person allowed there. The rule is the app's, as for images; the host withholds the usual stores of keys as a second line, lists folders and Markdown only as before, and serves such files only to an app that lists `textFiles`, so an older app or host on either side behaves as it did (`docs/host-protocol.md`, "Code and text files").

Done when, as amended on 2026-12-10: a document on a remote machine opens, refreshes when an agent there edits it, and is still there, with any request about it, after the connection drops and returns. Saving there with the same conflict checks, and setting up a machine with no host from the app, are after 1.0.

### 0.14: any agent

Goal: the whole loop works with Pi, Claude Code, and Codex, on this machine or another.

- Send to Claude Code with a receipt (built, through its hooks) and to Codex (built in a Rex pane, which says only what Rex shows; Codex's own route with a receipt is after 1.0, 2026-12-10), the same marks, and the same list of what changed during the request. See [Send to any agent](#send-to-any-agent).
- Words that fit any agent: **Send**, one agent picker, and `doctor` and Set Up Agents for each.
- Request history that survives a restart, private and bounded as notes are. Built in 0.12.27 (SID-45): one private file on this Mac, the answers in it, until the person clears it.
- The agent's answer to an Explain or Review, shown beside its passage, within the limits under [Rules these steps change](#rules-these-steps-change).
- **A verdict back to any agent** (decided on 2026-12-09, steps 1 and 2 built, SID-101). The other direction: an agent hands a Markdown plan or report over with `sidelit review` and waits; the person writes notes on passages and gives one verdict, which returns as the command's output. Nothing is typed into a terminal and nothing is installed in the agent, so it works with any agent that runs commands, on this Mac or through the Sidelit host on another machine (the `reviews` capability, within host protocol 1). Built: the command on both, the private channel on the Mac, the host's messages, the bar, Note on a selection, and the notes in the panel slot, in memory only. Also built (SID-101, part 2): `sidelit hook claude-code`, Claude Code's `PermissionRequest` hook for `ExitPlanMode`, which setup adds only when asked (`sidelit setup --claude-hook`, Set Up Agents), and Pi's `sidelit_review` tool; only the person's Approve allows a plan, changes requested denies it with the review, and anything else leaves Claude Code's own question. Not built: Codex, whose hooks have no plan event (`PermissionRequest` there covers shell commands, patches, and MCP tools only; a `Stop` hook in plan mode would have to guess what a plan is), and further steps of SID-101. See [docs/reviewing.md](docs/reviewing.md#reviews-for-an-agent).

Done when: a request to each agent shows working, finished, and what changed; no route can answer a permission prompt or submit half-typed text.

### 0.15: the page

Goal: agent-written documents read as they will appear, and the editor forgives.

- Done (SID-47): the safe part of raw HTML drawn while reading: a short allow-list, sanitized, drawn over the text as math is, never entering the draft; `samples/Readme.md` draws without source showing.
- Done (SID-48): local SVG images in Markdown and drawn HTML, as inert image data: only an `<img>`'s source, under the same grants and size bound as other images.
- Done (SID-49): footnotes and GitHub alerts drawn; the source stays byte for byte.
- Done (SID-50, 0.12.30): Undo that survives a tab switch, in Edit and in Source, used only when the text is what that editor last showed and dropped when the tab closes.
- Not part of 1.0 (2026-12-11): a VoiceOver pass over open, read, select, request, review changes, and save. Fixed when people report problems (SID-51).
- A read-only view of any text file, so links from a plan open and "what changed" can list code.
- After 1.0 (2026-12-10). Paste or drop an image: saved beside the document, with a relative link.
- Print, PDF, and a standalone HTML copy of the rendered page.

Done when: a README-style sample added to `samples/` draws without source showing, and undo survives a tab switch.

### 0.16: more than one window

After 1.0 (2026-12-10).

Goal: a second window with its own folder.

- Tabs, menus, the single-instance handoff, close approvals, and recovery each learn that there can be two windows.

Done when: Quit, update, and recovery ask about and restore every window's drafts and requests.

### 1.0.0

Released on 2026-12-14 (see [How 1.0 was reached](#how-10-was-reached)).

- Updating from 0.9.1 and from 0.10.0 keeps notes, marks, and preferences: checked with packaged apps on a Mac.
- The README, the guide, and the release notes describe 1.0.
- The seven-day release candidate was not held, by the owner's choice.

### After 1.0

- Open in Sidelit from Plait.
- A request sent to a thread in Plait. Plait must first accept a message from another app, which changes its host contract.
- Windows. The Pi link uses Unix sockets and file permissions, and nothing has been built or tested there.
- Moved here on 2026-12-10: saving, search, Git, notes, and marks for a document on another machine; installing the host from the app; Codex's own route with a receipt; pasting or dropping an image; a second window; the Linux desktop package in CI.
- An iPhone and iPad app (SID-98). The host's opt-in tailnet listener, built in 0.12.26, is its first step.
- Requests about a code or text file on another machine, which is read only and takes no request today (invariant 7).
- The work after a pause in typing in a large document, within budget on a Mac (SID-111).
- New capabilities and broader changes go through Nightly first. Focused fixes for problems affecting Stable users can ship directly in a patch. See [What ships where](RELEASING.md#what-ships-where).

## Design rebuild

Status: decisions recorded on 2026-12-03. Steps 1 (tokens and themes), 2 (controls and tones), 3 (words), 4 (marks), 8 (empty requests), 9 (menus and keys), 10 (a column beside the document), 11 (reading width), 5 (the composer and selection actions), 6 (one bar above the document), 7 (messages), 12 (tabs), 13 (Notes), and 14 (copy and small things) shipped in 0.10.0 and have not been inspected on a Mac; step 15, the inspection, is next. Sidelit moves onto the design language it shares with Plait, and a review of the 0.9.1 interface becomes fifteen small steps: controls and text tones, words, marks, the composer, one bar above the document, messages, menus and keys, a column for the composer, reading width, tabs, notes, and copy. [DESIGN.md](DESIGN.md#build-order) has the decisions, what each step replaces, and when each is done.

## Batch review notes

Status: implemented in v0.4.0. One local list, 20 notes, and one immutable batch delivery record. Save as note is the explicit local-save action. No task history, automatic sending, or completion tracking.

While reading, collect several selected passages or elements with individual
Explain, Review, or Change instructions. Keep reading without sending each note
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

Status: Copy as prompt shipped in 0.9.0. The Rex pane route is built (SID-41), and so is Claude Code's own route through its hooks for a session in any terminal on this Mac (SID-40, opt-in with `sidelit setup --claude-requests`: a receipt, the answer to an Explain or Review, nothing typed; see [docs/requests.md](docs/requests.md#claude-code-in-any-terminal)). Not built: Codex's own route, and Claude Code's on another machine. It is the 0.14 milestone of [the road to 1.0](#the-road-to-10). Let them reach Claude Code,
Codex, and other agents in sessions that are already running.

Decided on 2026-12-07: an agent in a Rex pane is reached through Rex first. Each agent's own route is second, for a session outside Rex or for a stronger receipt. A thread in Plait is after 1.0.

Routes that type nothing, read from each agent's help text and documentation and not yet tried:

- **Codex:** `codex queue --thread <id> --message <text>` queues a message for an existing session (seen in codex-cli 0.171.0).
- **Claude Code:** built through its hooks (SID-40, 2026-12-09): a waiter under `SessionStart` and `Stop` that Claude Code runs in the background (`asyncRewake`) wakes the idle session with the request, and `UserPromptSubmit` and `Stop` give the receipt and the answer. A channel needs a start flag and is a research preview; the cross-session inbox socket's format is not documented and a plain line did nothing when tried.

The Rex pane route, from reading how [Orca](https://github.com/stablyai/orca) does it:

- Keep the Pi bridge, which has the strongest receipts.
- For agents in Rex panes, paste the request and press Enter with
  `com.superlogical.terminal.write`, then watch `com.superlogical.terminal.program_status`
  for a turn starting. No start flags or restart should be needed.
- For everything else, keep Copy as prompt.

After 1.0, and not yet agreed on Plait's side: send the request to a thread in [Plait](https://github.com/mostlyheath/plait), which already runs Claude Code and Codex with a queue and a record of what each turn changed. That would need no typing and would give a real receipt, but Plait has not agreed to take messages from another app.

Requirements for the Rex pane route:

- Never send to a pane that is waiting on permission, or whose process has changed.
  Enter could answer the dialog.
- Don't submit text the person has half typed. Orca doesn't appear to guard against this;
  reading the screen first needs a parser for each agent.
- Say what was actually confirmed. Sidelit can show "sent" and "a turn started" but can't
  tie a turn to a request, and an already busy agent gives no confirmation at all.
- Carry the no-edit instruction for Explain and Review through every route.
- Discovery only accepts a process named `pi`; Claude's process name is its version, so
  match on `argv0` or the status app.

Unverified before 2026-12-09: `write` hadn't been tried. `program_status` had only been seen on one Claude
Code pane; Orca's matrix lists Codex and Pi as reporting it too. Paste timing differs by
agent, so check Orca's `src/shared/agent-prompt-injection.ts` (MIT) first.

### What Rex really does (tried on 2026-12-09)

Tried on arthur (Linux, Rex 0.0.1795082071, API revision 19) in a scratch session of panes made for the purpose: a stand-in agent (a Python script that puts the terminal in raw mode, turns bracketed paste on or off, reports OSC 7501 statuses on demand, and logs every byte it reads), one real Claude Code 2.1.340 (`claude --model haiku`, two prompts) and one real Codex 0.171.0 (one prompt). Nothing was sent to any other pane. Not tried: `rex -S` to another machine, and anything on a Mac.

- **`rex api list`** lists the block methods. The terminal's are `write`, `program_status`, `process`, `modes`, `input_mode`, `format`, `blob_read`, `pwd`, `title`, and others. A block method is called as `rex api call -s SESSION METHOD '{"block_id":…,"args":{…}}'`. A block that is not in that session fails with exit 3 and `not_found`; nothing happens to it.
- **`process`** gives `foreground` (and `child`, `ancestors`) with `pid`, `name`, `argv0`, `path`, `cwd`, `user_id`. Claude Code's `name` is its version (`2.1.340`), its `argv0` is `claude`. Codex's `name` and `argv0` are both `codex`. Pi's `name` is `node` on Linux and its `argv0` is `pi`, so the old rule (a process named `pi`) never found Pi on Linux.
- **`program_status`** lists records. The root record (no `id`) is the program's own state; records with an `id` are tasks inside it (Claude Code keeps one per background task, some left `working` for a day). Each record has `state`, `app`, `kind`, `msg`, `updated_at`, and `owner` (the foreground process's `pid` and `name` when the report came). Seen: Claude Code reports `app=claude-code`, `idle` on its empty prompt, `working` within half a second of Enter, then `done` when the turn ends; its folder-trust question is `blocked` with `kind=permission` and `msg` "trust this folder", and Enter there would answer it (the default is "No, exit"). Codex reports `app=codex`: `idle`, `working`, `done`, the same way. Pi reports `app=pi`. A program that reports nothing has no records; when the reporting program exits, its records go. The sequence is `ESC ] 7501 ; state=…:app=…:kind=…:msg=BASE64 BEL`.
- **`modes`** lists each mode with `set`; `bracketed_paste` (2004) is on in Claude Code and Codex. `screen` is `alternate` for Codex and `primary` for Claude Code.
- **`input_mode`** gives `echo`, `canonical`, `signals`. All three are false for any full-screen agent, so it says nothing about the agent's own input box.
- **`rex capture`** prints the screen and all scrollback; `--format=vt` keeps styles. `format` is the same as a method, with `max_bytes`; the rest is read with `blob_read` from any `offset`, so the end of a long scrollback can be read without the whole of it. An empty Claude Code input reads `❯` and a hint in dim text between two rules of `─`; text typed there is not dim. Codex's reads `›` and a dim hint; typed text is not dim. This is the only way found to tell half-typed text, and it needs a reader for each agent.
- **`rex send`** and **`com.superlogical.terminal.write`** type bytes exactly as given: no bracketed paste, so a newline in the text is a newline as if typed, and `rex send` with no `-b` types into `REX_BLOCK`. Neither is safe for text from a document.
- **`block.event` with a `paste` event** (`rex api call block.event '{"session_id":…,"block_id":…,"event":{"type":"paste","payload":{"text":…}}}'`) pastes as the terminal would: with bracketed paste on, the text arrives inside `ESC [ 200 ~` … `ESC [ 201 ~`, a newline stays a newline, and Rex replaces ESC and DEL in the text with spaces, so a `ESC [ 201 ~` in the text arrived as ` [201~` and did not end the paste. Rex kept other control characters (`\r`, `\x01`) and C1 characters, so Sidelit removes them itself. With bracketed paste off, Rex turned each newline into `\r`, and the stand-in submitted every line: so a paste goes only to a pane with bracketed paste on. 30 KiB arrived whole in one paste.
- **Enter** is a separate `write` of `\r` after the paste, as Orca does (Orca waits 50 ms at least, 500 ms plus size to be safe). Claude Code showed a three-line paste as `[Pasted text #1 +3 lines]` and Enter sent it whole; Codex showed the lines and Enter sent them whole.
- **Focus:** pasting and writing did not change the session's focused pane or active window, and no client action is involved.

What Sidelit does with it (SID-41): see the rules under "The Rex pane route" in `docs/requests.md`.

## Ghost scroll bug

Status: two likely causes fixed, awaiting confirmation on macOS. After one Reveal selection, every remount of the rich editor or HTML preview (tab switch, Source to Rendered) replayed it and scrolled to the request's selection; reveals are now claimed once, like jumps. Images arrive over IPC with no size, so recreated image views (disk reloads after an agent edit) collapsed and re-expanded above the viewport, and WebKit has no scroll anchoring; their last known size is now reserved. If drift remains, check Mermaid and KaTeX drawing after the saved scroll position is restored.

## Sidebar icon clarity and tooltips

Status: done for 0.9.1. The folder "contains changed documents" Git mark was the same filled accent dot as a tab's unsaved-changes dot; it is now a ring. Both marks have tooltips, and Git marks say "Git:" so they are not read as review or save state.
