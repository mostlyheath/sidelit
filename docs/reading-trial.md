# Reading trial

Use this trial from the first working page in both Sidelit and the [Scorro](document-engine.md) playground. Repeat it when the renderer, layout or passage matching changes. The question to answer is simple. **Would you keep reading the rest of this report here?** Write down the first moment you wanted to leave and why.

## Read in the installed Mac app

Choose **Nightly** in **Settings → Updates** once. Use **Sidelit → Check for Updates…** to install the latest [Nightly](https://github.com/mostlyheath/sidelit/releases/tag/nightly). Returning to Stable through the updater requires a newer stable version.

Open a local Markdown report you were going to read anyway. Local and remote Markdown open in Reading View by default. Leave the defaults in place until you want to change something. Escape dismisses controls or leaves focus mode. Choose **… → Edit** or **… → Source** to change modes. When you stop, note the version, the first thing that got in your way and whether you finished the report here.

## Try it from source

With the [development prerequisites](development.md) installed, run `pnpm install --frozen-lockfile` once. No account, provider or service is needed for reading.

- **Browser.** Run `pnpm scorro` and visit [the playground](http://127.0.0.1:5192/). The [public playground](https://scorro.mostlyheath.com/playground/) opens the same two-wave example. Drop one local Markdown file or PDF, or use the folder button. `pnpm scorro:build` creates a static site in `dist-playground/` for serving over HTTP. All dependencies are local.
- **Mac.** Run `pnpm desktop`. Open a local Markdown file. Edit a sentence, choose **Read**, then close with **×**. Cancel the save prompt, go back to Edit and check Undo. If the buffer changes externally, choose when to load the update.
- **Direct opening.** With just one document the tab strip stays hidden. Use Library to open another, switch tabs, then close both. Verify that Home lists recent local documents and reopening respects native approval. Try a PDF alongside Markdown and check the page and zoom on return.
- **Remote handoff.** From a connected host with this checkout, send `sidelit -- samples/Aliasing.md`. Select the tab if another document is in front. Check the machine name, choose **Show figure**, and look for typeset inline math below the first equation and in the footnote. Bookmark a passage, choose **Source**, then choose **Read**. The bookmark should still be there until you close the tab.
- **Original PDFs.** Save [the research paper](https://arxiv.org/pdf/2611.34147) locally. Choose **File → Open…** in Sidelit or **Open With → Sidelit** in Finder. Also try **Read PDF…** from the Reading sidebar, or drop the PDF on the playground. On page 2, check both timelines in Figure 1. Zoom in, select labels and return to fit width. Switch to a Markdown tab and check its marks. Return to the PDF and verify the page and zoom. Close the PDF with ×. In the desktop reader, scroll through the paper, follow a citation and return. Choose **Single page** in the **…** menu, then choose **Continuous scrolling** and scroll past the page edge. Choose **Continuous scrolling** again and check that scrolling still works. Try a highlight and a bookmark. The reader accepts up to 64 MiB. Passwords, forms, external links and attachments are unsupported. Images over 24 megapixels and documents requiring additional font or decoding resources may render incompletely.
- **Reading library on desktop.** Keep a question in a local Markdown document, spend at least two seconds reading it, then close it. In another document select the answer and choose **This answers…**. Pick the first document’s question, try Undo, then link again. Reopen the original question and choose **Go to linked answer**. Check **Back to question**. If a file has changed, verify the location before relying on the passage.
- **In both.** Open Contents, jump to a section, use ⌘F or Ctrl+F, and follow a footnote. Try changing the measure in **Aa** and returning with Back. Focus hides the controls. Tap the page or press Escape to bring them back.
- **Follow the evidence.** Open [Two waves, one recording](../samples/Aliasing.md) with its [plot](../samples/assets/aliasing.svg) in the adjacent `assets` folder. In the desktop trial, choose **Show figure**, expand the plot and zoom in. Press Escape once. Narrow the pane until **Expand table** appears. Compare the two phase columns. Follow the second footnote marker with **Go to passage**. Change the measure, then choose **Back to citation** and check that you land on the second marker. Preview the phase calculation near the end of the report and dismiss it without moving.
- **Highlights in both readers.** Select a phrase or part of an equation. Choose **Highlight**. In Contents, jump back to the highlight. Check that a tall equation has one even background and appears typeset in the sidebar. Try removing the highlight and choosing **Undo**.
- **A whole paragraph.** Hover over a paragraph and click the plus in its margin, tap beside the paragraph on a phone or press Shift+F10 in the reading pane. Use Tab and Enter to choose **Thought**. Write something you want to remember, then choose **Keep thought**. A thought never asks for an answer.
- **Questions in both readers.** In the [Why tokens travel sample](https://scorro.mostlyheath.com/playground/?sample=experts), select text in the first paragraph, choose **Question** and write “Why does dispatch need eight copies?” Choose **Keep question**. Read down to *What crosses the wire?*, select the explanation and choose **This answers…**. Pick your question. Try Undo or open **Questions** and visit either end. On a phone, check that you can choose an answer with one thumb.
- **In the margin.** Open a mark beside an answered question, then follow its answer. Check the mark beside the answer too. Attach a thought on the same line. Open the grouped mark. Hide marks in **Aa** and check that notes are still available from Contents.
- **Resume a long read.** On desktop, bookmark a paragraph. Continue to a different section, quit and reopen with a narrower window. In **Reading**, choose **Resume**. The last passage should be in view, with no artificial Back entry. Jump to the earlier bookmark from Contents, then use Back. Turn off **Aa → Remember reading position** to start at the top. Forget the document in Reading and verify that the bookmark survives.
- **Check a changed passage.** Edit a marked sentence externally. Choose **Read updated version**, then **Reattach…** in the notes sheet or Contents. Compare the passages. Cancel once, choose a replacement manually, confirm, then undo. A changed answer should leave the original question intact.
- **Return after a restart.** In the desktop build, leave a question half-written and quit. Reopen the same document and enter Scorro. Resume the draft and check both ends of an answered question. Try moving a highlighted paragraph and then deleting it. The original quote should remain available. A missing answer should say **Needs review**.
- **Delete a private record.** Use **Contents → Clear annotations…** on a test document. Cancel first, then confirm. Reopen the document and check that its annotations are gone, the Markdown is unchanged and other documents still have their marks.

### Boundaries of this trial

Scorro accepts up to 4,194,304 UTF-16 code units. Indexing and drawing can take several seconds. Preview text is provisional. Search, links to passages and annotation depend on the full parse. A visible preview selection can survive replacement if both endpoints and the quote still match. The engine uses one block per anchor and refuses unsupported selections. Find accepts up to 4,096 UTF-16 code units and displays up to 1,000 hits.

Aa settings persist locally after you change them. For local Markdown on the desktop, bookmarks, highlights, questions, thoughts, answers and nonblank drafts save automatically on this Mac under the original document’s canonical path. They stay until you remove them. Moving or renaming a file leaves its saved record at the old identity. Reopen the original path to access it. Automatic positions share the Reading list’s limit of 500 local documents. A changed report can resume at a uniquely matching block. An ambiguous or missing place opens at the beginning. Remote and clipboard marks stay in memory until the tab closes. Remote reading positions last for the app session. The playground asks before switching files with annotations and forgets them when the page closes.

Desktop records use owner-only file permissions. They are ordinary JSON without separate encryption. A file can hold up to 2 MiB and 512 bookmarks, highlights, notes and drafts combined. **Clear annotations** keeps bookmarks. Remove them individually in Contents. When a save fails, keep the tab open and use **Retry**. **Discard changes…** reloads the last saved copy after confirmation. Scorro does not write the Markdown, send marks to providers or include them in recovery checkpoints.

The desktop reader still uses the host's link approvals. Authored HTML stays literal. The desktop trial can display up to four figures at once, fetched from the same machine as the document. Use relative PNG, JPEG, GIF, WebP or SVG images directly in top-level paragraphs. Local Markdown in the playground displays image alternatives. Only the bundled waves example comes with its own plot. The ordinary Read editor underneath has its own image loading behavior. Scorro recognizes numeric expressions such as `$2x$` and `$10^{6}$` while treating a bare dollar amount as text. The classic editor limits, isolated previews and export path are unchanged.

The [performance record](performance.md#scorro-reading-trial) distinguishes measurements from outstanding device tests. The [verification log](../VERIFICATION.md) covers existing builds.

## Choose the material

Use a short ordinary Markdown file, a report that exceeds the current Read limit, and a long document the reader actually needs to understand. Include a document without any marks. Use a public or synthetic sample in the playground and CI. Keep private reports local and out of commits, screenshots, logs and issue attachments.

The public [report generator](../bench/scorro-report.ts) includes repeated headings, a false heading inside a fence, an equation with limits, tables, a late link definition and a footnote. Revision two moves the shutter sentence, duplicates the glass sentence, changes 73 to 37 and removes the west pier instruction. The [anchor tests](../tests/scorro-core-anchors.test.ts) expect moved, ambiguous, modified and missing respectively. Use a separate delayed-image case once image loading is available.

### Local baseline from 19 December 2026

These figures describe one local run of the existing remark/GFM parser with the original inputs. They are useful for choosing material. They are neither webview timings nor published performance claims. The current Read gate compares against 524,288 UTF-16 code units.

| Local sample | UTF-16 code units | Relative to current Read limit |
| --- | ---: | ---: |
| Short sample | 34,600 | 0.07× |
| Report A | 779,318 | 1.49× |
| Report B | 1,594,815 | 3.04× |
| Report C | 2,011,903 | 3.84× |
| Report D | 2,722,362 | 5.19× |

Report C yielded 7,047 top-level blocks in about 2.14 seconds in a single local parse. Use it to test reading, search and restoration near the end, including the references. Do not treat the shorter adapted text from the visual study as a substitute.

## Run a session

1. **Read cold.** Open the full file offline with no provider configured. Read without changing the defaults first. Record the first adjustment you want. Confirm the end of the report is available and the reader never presents a partial result as complete.
2. **Take a detour.** Jump from the outline to a later section, open a citation, follow a reference and return twice. Find a rare phrase near the end. Try selecting across a section boundary and copying a formula. Check a screen reader's heading order.
3. **Disturb the layout.** Toggle Contents, change font size and theme, resize, zoom a figure and let a delayed image arrive. Check the original sentence, the user's most recent scroll and any unfinished input. Switch tabs and reopen the document with normal path approval.
4. **Use the margins when available.** Leave a question, keep reading and choose **This answers…** at the evidence. Check both directions, reopen the question, restart and revisit it. Repeat using a thumb, then a keyboard. Try the smallest screen with the software keyboard visible.
5. **Receive a revision.** Use the second fixture. Check both ends of every relationship against the expected result. Inspect changed, ambiguous and missing quotes. Verify a draft survives the incoming version, and that reading, marking and a no-op save leave the original bytes alone.

## Decide whether to keep the change

- Test laptop windows at 720×480 and 1280×800, phone widths at 320 and 390px, and a tablet in portrait and split view. Include light and dark themes, default and enlarged text, keyboard-only use and reduced motion.
- Use Chromium for repeatable interactions and WebKit for layout checks. Identify the actual Mac webview and physical phones separately. A desktop viewport cannot validate native selection handles, VoiceOver, memory pressure or the software keyboard.
- Use the [existing budgets](performance.md#budgets) for comparable operations. For the new large-file path, aim for a readable, selectable first screen in about a second on the reference Mac. Record the slowest stall, full index time, find latency, peak memory and time to resume at a late passage separately. Measure cold and warm runs on the same machine and report the median and range. Record the commit, build, input size and number of runs.
- A wrong attachment, silent truncation, changed source bytes, lost draft, unapproved read or disclosure blocks rollout. Check fallback to the normal reader and Source. Compare editor, review, export and recovery behavior with the existing release.
- Keep a short log per build. Link a recurring problem to its Linear issue. Include the change tried, the measured outcome and the next decision. Preserve failures as well as successes.

| Build and device | Material and task | First interruption | Measurements | Decision or issue |
| --- | --- | --- | --- | --- |
| 1.0.5-nightly.20261221.2 · macOS | Try scrolling through a paper | The reader could continue past page boundaries. The next concern was whether a connection required Rex. | [PDF scrolling](../browser/scorro-pdf.spec.ts) and [SSH with Rex off](../browser/remote-ssh.spec.ts) | Keep continuous scrolling as the default. Make Rex discovery a separate setting and document SSH setup. |
| macOS · host 1.0.5-nightly.20261221.1 | Read a remote paper beside Markdown | First page felt slow and the default layout interrupted scrolling at page boundaries. | [Opening times](performance.md#opening-a-pdf-from-another-machine) and [PDF tests](../browser/scorro-pdf.spec.ts) | Start in continuous mode, warm the viewer on arrival and measure first paint separately from transfer. |
| 1.0.5-nightly.20261220.4 · macOS | Send an original research PDF from another machine | The paper never appeared in Sidelit. The host only supported text handoffs. | [Two-host checks](../src-tauri/src/remote/tests.rs) and [PDF tabs](../browser/scorro-pdf.spec.ts) | Negotiate PDF support, then retest on the Mac with updated hosts. |
| 1.0.5-nightly.20261220.3 · macOS | Close the remote sample after reading | Closing the preview exposed another rendering of the same page. | [Window checks](../browser/scorro-direct.spec.ts) | Put the reader in the tab. Close the document through normal draft checks. |
| 1.0.5-nightly.20261220.2 · macOS | Open [Aliasing.md](../samples/Aliasing.md) from a remote host | The workspace opened instead of Scorro. Two inline formulas showed raw Markdown. | [Remote handoff tests](../browser/scorro-direct.spec.ts) | Use Scorro for ordinary Markdown handoffs. Check the inline phase and footnote fraction again on Mac. |
| 1.0.4 working tree · Linux Chromium | Search the full synthetic report and return | Preview replacement cleared selections. Window resizing lost the passage. | [Benchmarks](performance.md#scorro-reading-trial) | Preserve verified endpoints and reflow relative to a block. Retest on Mac and phone. |
| 1.0.4 working tree · 390 and 1280 px Chromium | Ask, dismiss, resume, answer and revisit | Returning to the start of a very long paragraph could hide the quote. | [Playwright checks](../browser/scorro-questions.spec.ts) | Use the selected range while its revision remains mounted. Test native handles and software keyboard next. |
| 1.0.4 working tree · 390 and 1280 px Chromium | Jump deep into a long report, Find and go Back | Deferring offscreen layout shifted a phone search result by 60 px. | [Jump and selection checks](../browser/scorro-reader.spec.ts) and `pnpm bench:scorro:reader` | Measure the neighborhood before jumping. Check scrolling and memory pressure on physical devices. |
