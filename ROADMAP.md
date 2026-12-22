# Sidelit roadmap

**Scorro renderer-independent, Sidelit platform-aware, and performance continuously measurable.** Open a long report on macOS, Windows or Linux, follow a citation and return to the same passage. Keep that experience available to independent browser hosts and phone readers.

[Product](PRODUCT.md) · [Design](DESIGN.md) · [Scorro](docs/document-engine.md) · [Reading trial](docs/reading-trial.md) · [Linear project](https://linear.app/steppe-ai/project/sidelit-1x-01fd506cf871)

## Native desktop reading

[Linear milestone](https://linear.app/steppe-ai/project/sidelit-1x-01fd506cf871/overview#milestone-8fbd094a-fc40-4709-a60a-c34bda468430) · [Measurements](bench/engines/README.md)

The 1.1.0 tree has a shared Scorro reader and browser package. The shipped desktop target is Apple Silicon macOS. Linux has a headless host and Rust checks. Windows and Linux desktop support remain goals. The original 1.0.4 reading plan below records how the work started.

Run the performance lab and platform work together. Keep Rust, Tauri and the shared interface while the measurements guide the next decision.

| Track | First test | Evidence still needed |
| --- | --- | --- |
| [Browser lab](https://linear.app/steppe-ai/issue/SID-150) and [Mac baseline](https://linear.app/steppe-ai/issue/SID-153) | Reuse the reports and visible-result checks across Chromium, WebKit and Firefox | Packaged WKWebView on Apple Silicon, cold and warm starts, resource use, keyboard and VoiceOver |
| [Desktop conventions](https://linear.app/steppe-ai/issue/SID-151) | Use the target platform to label shared commands | Native menus, IME, fonts, clipboard, dialogs, appearance, window controls, file associations and updates |
| [Linux](https://linear.app/steppe-ai/issue/SID-38) and [Windows](https://linear.app/steppe-ai/issue/SID-60) | Exercise a packaged WebKitGTK reader in CI and bring up Windows compilation and WebView2 | Real GNOME and KDE sessions, Windows x64 and ARM64, assistive technology, scaling and equivalent file safety checks |
| [Independent model](https://linear.app/steppe-ai/issue/SID-152) | Locate search matches including table cells without a browser | Exercise other consumers with the same revision, anchors and destinations |
| [Latency and memory](https://linear.app/steppe-ai/issue/SID-154) | Track native and indexed Find separately through the visible result | First and repeat opens, early navigation, long frames and retained memory on each desktop |

Preserve semantic DOM, selection, accessibility, typography and the phone and low-memory paths. Consider a different renderer or a Rust or Wasm implementation when a measured limitation justifies a prototype. Compare the whole reading session, including data transfer and disposal, before adopting it. Keep editor typing pauses in [SID-111](https://linear.app/steppe-ai/issue/SID-111) and evaluate each platform release independently.

## Current trial

**Prioritize original PDFs alongside Markdown.** [SID-148](https://linear.app/steppe-ai/issue/SID-148/read-original-research-pdfs-locally-with-intact-figures-equations-and) starts with [Figure 1 on page 2](https://arxiv.org/pdf/2611.34147#page=2). Extracting its text loses the spatial relationship between two timelines. Open the original document locally, zoom and select the labels. Verify this on Mac and phone before expanding the trial to continuous scrolling, search and durable page anchors. Test a scan and a two-column paper before claiming general coverage.

**Maintain targeted PDF.js improvements upstream.** [SID-149](https://linear.app/steppe-ai/issue/SID-149/maintain-targeted-pdfjs-performance-improvements-upstream) tracks small, independently reproducible changes to Mozilla’s PDF.js. Follow [mozilla/pdf.js#22803](https://github.com/mozilla/pdf.js/issues/22803) for the [grayscale patch](bench/pdf/upstream/README.md). Recheck the masked RGB control and verify the full reader on unrelated papers before adoption. Track review and the first upstream release, then rerun the corpus on upgrade. Keep experimental workers out of distribution.

The [public playground](https://mostlyheath.github.io/sidelit/) and **View → Open Reading View** now use the same workspace package. Both can preview and then read the full reports. Both have a numbered Contents sidebar, saved reading preferences, highlights, thoughts and **Question → This answers…**. The desktop trial keeps annotations, bookmarks and unfinished writing on this Mac across restarts. Use **Resume** from Reading to reopen the last passage. A changed note or answer can be compared with the original and reattached explicitly. The playground keeps them for the current file and page. Try moving a marked passage, then removing it. The original quote should remain available in either case. These changes are in development. The next decision depends on reading full reports on a Mac and a phone, including selection, long pauses, reflow, memory and returning to a passage. Nightly uses Scorro for Markdown reading, including host handoffs and restored Read tabs. Keep the editor-first option in **Settings → General** and test both paths with real documents. Measure first text and full readiness separately.

Try [Two waves, one recording](samples/Aliasing.md) at laptop and phone widths. The desktop trial opens its local plot on demand. Both readers preview the phase calculation, expand the table and return to the exact footnote marker. Check whether you can follow the argument without rereading the source paragraph.

Keep three engine checks green as the interface changes. The [reading corpus](docs/scorro-corpus.md) covers responsiveness and source fidelity. [Passage testing](docs/scorro-anchors.md) verifies which selections survive an edit and which need review. The [standalone archive check](docs/scorro-distribution.md) exercises the reader outside Sidelit. Linux Chromium remains the historical reference. The three-engine browser lab complements it. Packaged desktop and physical phone trials remain open.

## 1. The page

| Linear | Build | First useful result |
| --- | --- | --- |
| [SID-130](https://linear.app/steppe-ai/issue/SID-130/measure-opening-a-full-report-and-add-a-reproducible-reading-fixture) | Measure the existing path and prepare a shareable fixture with known answers | Reproduce the size limit and distinguish parsing, drawing and interaction costs |
| [SID-131](https://linear.app/steppe-ai/issue/SID-131/build-scorros-revision-aware-document-core-and-standalone-playground) | Build the Scorro core and a minimal playground | Open the same text independently of the Mac, with headings and exact source positions |
| [SID-132](https://linear.app/steppe-ai/issue/SID-132/open-a-local-markdown-document-in-the-optional-sidelit-reader) | Offer an optional local Markdown reader in Sidelit | Read an ordinary file with the new typography. Switch back with the original buffer, position and editor state intact |
| [SID-133](https://linear.app/steppe-ai/issue/SID-133/read-reports-above-the-current-limit-with-responsive-navigation-and) | Handle long reports progressively | Reach the last reference, find text outside the visible section and stop a stale load safely |
| [SID-134](https://linear.app/steppe-ai/issue/SID-134/ship-the-plex-reading-defaults-and-live-personalization-in-both), [SID-135](https://linear.app/steppe-ai/issue/SID-135/make-equations-citations-figures-and-tables-readable-in-the-new), [SID-136](https://linear.app/steppe-ai/issue/SID-136/keep-the-same-passage-through-contents-search-reflow-and-return-trips) | Finish the reading surface | Read mathematics, diagrams, tables and citations, customize the page, navigate and resume on laptop and phone layouts |
| [SID-137](https://linear.app/steppe-ai/issue/SID-137/read-real-reports-on-laptop-and-phone-before-changing-the-default) | Use it for real work | Record what interrupts reading, improve the defaults, then decide whether it belongs in Nightly and later whether to make it the default |

Run the [reading trial](docs/reading-trial.md) on every candidate. The first milestone passes when a complete report is comfortable to read, navigation preserves context and the existing editing, review and safety checks still pass. An elegant excerpt alone cannot pass.

## 2. The margins

Follow [SID-138](https://linear.app/steppe-ai/issue/SID-138/locate-a-selected-passage-after-a-revision-and-report-uncertainty) for anchors, [SID-139](https://linear.app/steppe-ai/issue/SID-139/save-private-highlights-questions-and-thoughts-beside-real-passages) for private questions and [SID-140](https://linear.app/steppe-ai/issue/SID-140/connect-a-later-passage-with-this-answers-and-keep-reading) for **This answers…**. [SID-116](https://linear.app/steppe-ai/issue/SID-116/the-second-review-starts-with-my-objections) covers applying the same matching rules to a second review.

Capture exact selections and whole paragraphs. Prove identity across revisions before promising persistent data. Keep private highlights, thoughts and unanswered questions across restarts. Make **This answers…** work at the point where the reader finds evidence. Support the return trip, undo, reopening and explicit repair of a changed relationship.

The trial passes when a reader can come back a week later, explain which passage answered a question and see what a revision did to both passages. Test it without an agent. Use the results to choose whether to add contradictions, prerequisites and cross-document links. Reuse this work for second reviews without treating a resolved question as an approval.

## 3. The library

[SID-142](https://linear.app/steppe-ai/issue/SID-142/find-open-questions-across-local-files-and-carry-reading-data-with-you) covers discovery and portability. [SID-143](https://linear.app/steppe-ai/issue/SID-143/read-an-existing-obsidian-vault-without-rewriting-it) covers vault interoperability.

The desktop trial now groups unfinished reading, changed documents and private questions in Reading. Test answering a question from another local Markdown file, closing both tabs and returning to either end. Check failure and Undo before extending the library. Find an unfinished document or a question across local files. Add deliberate import and export of private marks with round-trip tests. Work with an ordinary folder or an existing Obsidian vault. Resolve references conservatively and let the person choose when to write a linked note.

The trial passes when someone can return to a question from a different document, move their material and recover its context without adopting a required storage service.

## 4. Optional agent conversations

Track the provider contract in [SID-144](https://linear.app/steppe-ai/issue/SID-144/define-provider-capabilities-for-a-passage-discussion-with-explicit) and the bb route in [SID-122](https://linear.app/steppe-ai/issue/SID-122/send-a-passage-to-the-agent-thread-you-are-in-bb-threads-and-name).

Track the installable [bb plugin (SID-146)](https://linear.app/steppe-ai/issue/SID-146/build-a-bb-plugin-for-sidelit) and [Tern plugin (SID-147)](https://linear.app/steppe-ai/issue/SID-147/build-a-tern-plugin-for-sidelit) separately. Start each with a user-chosen document, verify the handoff and keep both optional. Confirm Tern’s extension points before choosing its implementation.

Design the interface around capabilities and verified destinations. Try bb as one adapter alongside existing routes. Attach several pieces of evidence to a question, inspect the exact outgoing context and bring a bounded reply back to its original revision. Try deeper research while reading continues. Keep receipt, completion of a turn, an answer and a review verdict distinct.

The trial passes when a reader can choose the right destination, recognize a failed or uncertain delivery and continue reading with the provider disconnected. Preserve the existing Pi, Claude Code and Rex contracts.

## 5. Across devices

Each client can connect to several Sidelit hosts. Keep Rex a first-class optional integration. Test the same Markdown and PDF handoffs over SSH with Rex switched off. Keep Pi and Claude Code hooks usable independently of terminal panes.

Next, surface host capability mismatches with an explicit upgrade path. Complete the direct Tailscale client for devices without SSH. Add explicit client selection such as `sidelit --to zaphod paper.pdf` with no fallback to another client when the named one is unavailable. Preserve existing untargeted handoffs.

Track machine identity in [SID-36](https://linear.app/steppe-ai/issue/SID-36/every-document-note-mark-and-request-records-which-machine-it-belongs), native mobile in [SID-98](https://linear.app/steppe-ai/issue/SID-98/sidelit-for-iphone-and-ipad-read-a-report-where-you-are-and-be-told) and offline continuation in [SID-145](https://linear.app/steppe-ai/issue/SID-145/prove-offline-continuation-between-laptop-and-phone-without-widening).

Phone layouts and touch input start in step 1. Native mobile distribution comes later. Try local offline reading first. Then decide on document identity across machines, synchronization, conflict handling and private notifications. Keep remote files read-only under today's grants. Test tablet split view and travel without connectivity. No stylus should be required.

The trial passes when a person can put down a laptop, continue at the right passage on a phone and reconcile offline changes without losing a mark or broadening access.

## Scorro distribution

[SID-141](https://linear.app/steppe-ai/issue/SID-141/verify-a-standalone-scorro-package-before-offering-it-to-developers) tracks standalone distribution. [Scorro 0.1.0 and Scorro PDF 0.1.0](https://mostlyheath.github.io/sidelit/scorro/) have versioned archives, MIT licenses, [runnable examples](examples/scorro) and [isolated consumer checks](docs/scorro-distribution.md). Keep registry publication and package versioning separate from desktop releases.

## Tracking and releases

Linear tracks individual tasks, dependencies and evidence. This roadmap holds the sequence and the reasons. The owner promotes work from Backlog to Todo. Keep exploratory work off the release path until it is safe for Nightly. Use the [release guide](RELEASING.md#what-ships-where) for each release decision.

- **Stable patches** address problems affecting existing users. Keep the host review hash issue ([SID-125](https://linear.app/steppe-ai/issue/SID-125/host-review-send-the-handed-over-versions-hash-so-every-client)) and the Mac scroll reproduction ([SID-11](https://linear.app/steppe-ai/issue/SID-11/confirm-or-reopen-the-ghost-scroll-bug)) visible beside the reader work.
- **Nightly** follows main. Check the entire candidate diff. An optional experiment still has to preserve drafts, saved data and current workflows. Record what actual reading changed about the design before a Stable minor release.
- **Stable minors** can add compatible features incrementally. The scale of the redesign alone does not set the next major version. Breaking a 1.x promise requires a major release and a migration plan.

## What 1.0 promises

1. **Your files.** Sidelit never writes a file you did not save, never overwrites a version it has not shown you, and never drops a draft because of something that happened outside it.
2. **The command.** Every flag, exit code, and `--json` shape of `sidelit` keeps working through 1.x. New ones may be added.
3. **The agent link.** Any 1.x app works with any 1.x agent extension, or says plainly which one to update.
4. **Saved data.** Notes, review marks, recovery data, and preferences written by any 1.x are read by every later 1.x. Data from a newer version is left untouched and reported.
5. **The bridge script.** A copy of `sidelit.js` in a project keeps working through 1.x, or the app says it is out of date.
6. **Updates.** Every 1.x can reach the latest 1.x from inside the app.
7. **What it runs on.** The macOS versions and processors named are ones each release is tested on.

[Compatibility](COMPATIBILITY.md) is authoritative for the full list, including specific command output, limits, moved files, saved formats and retirement rules. [Safety invariants](docs/safety-invariants.md) govern existing and new paths.

## Earlier decisions

The [1.0.4 roadmap](https://github.com/mostlyheath/sidelit/blob/v1.0.4/ROADMAP.md) preserves the numbered steps to 1.0 and the original specifications cited by older issues. [Verification](VERIFICATION.md) records what was tested and on which machines.

### What Rex really does

The [Rex experiments](https://github.com/mostlyheath/sidelit/blob/v1.0.4/ROADMAP.md#what-rex-really-does-tried-on-2026-12-09) explain the pane detection and delivery checks. The [current request rules](docs/requests.md) take precedence.

### Ghost scroll bug

[SID-11](https://linear.app/steppe-ai/issue/SID-11/confirm-or-reopen-the-ghost-scroll-bug) still needs a Mac reproduction. Earlier fixes stopped replaying a reveal and reserved space for images. Check delayed math and diagrams during the reading trial. Record what moved and whether the reader had already scrolled.
