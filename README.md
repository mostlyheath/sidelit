# Sidelit

**A Mac reader for technical Markdown and PDFs.** Follow a footnote back to the exact sentence you left. Keep a question in the margin, then connect it to the paragraph that answers it. Come back tomorrow and pick up where you stopped.

[**Download for Mac**](https://github.com/mostlyheath/sidelit/releases/latest) · [**Try the reader in your browser**](https://scorro.mostlyheath.com/playground/) · [Getting started](docs/getting-started.md)

Sidelit runs on Apple Silicon Macs with macOS 15 or later. Open a file wherever you keep it, including in an Obsidian vault. You can read, annotate and edit offline without an account or an AI provider.

![Sidelit Reading View showing two waves that agree at every sample, with a private question beside the claim.](docs/images/reading-view.png)

*Sidelit’s desktop interface with the [two-wave sample](samples/Aliasing.md) and a simulated filesystem. The [browser playground](https://scorro.mostlyheath.com/playground/) opens the same example. Try expanding the plot, then follow the second ¹ and come back.*

## Read a paper

Open the signed, notarized DMG, drag Sidelit into Applications and choose **Open a document**.

- **Markdown** opens in Reading View with IBM Plex Serif, equations, tables, code and footnotes. Choose **Show figure** to load an image. Use **Aa** to adjust the type, line length, spacing and paper. **Focus mode** hides the controls.
- **PDFs** open as [original pages](docs/user-guide.md#read-an-original-pdf) with the figures and layout intact. Scroll continuously or turn one page at a time. Search selectable text with **⌘F**, jump through the outline or follow a reference and choose **Back to page**. PDFs can be up to 64 MiB. Scans need a text layer for search.
- **Library** switches between open documents. **×** closes the current tab. Close the last one to see your recent reading.

### Keep a question open

In the example above, two different waves give exactly the same readings. Select that claim, choose **Question** and ask when you could take another sample to tell them apart. Keep reading. Under *One more measurement*, select the passage that explains when to sample and choose **This answers…**. Now you can follow the connection in either direction.

On your Mac, Sidelit saves local highlights, notes and bookmarks separately from the original file. Revisit them in **Contents** for Markdown or **Highlights and notes** for PDFs. If a revised Markdown file leaves a passage ambiguous, you can [check the old quote and reattach it](docs/reading-trial.md). Marks on remote documents and clipboard text last until you close the tab. The browser playground keeps marks only for the current document session.

## Edit and review Markdown

Choose **… → Edit** to write on the page or **… → Source** to work with the exact Markdown. Sidelit checks for changes on disk before saving. If another program rewrites the file, your draft stays available for comparison. [Recovery](docs/safety.md) keeps private checkpoints of unsaved work by default.

In the workspace you can step through changed passages, revert individual edits and mark a revision reviewed. Follow links into read-only source files, preview HTML and MDX in an isolated sandbox, or export a static HTML page. To start in the classic workspace, turn off **Settings → General → Open Markdown in Reading View**.

## Read from another machine

A Sidelit client can connect to several hosts at once over plain SSH or [Rex](https://www.superlogical.com/rex). A report from your build server and a paper from your research machine can open in separate tabs on your Mac.

```mermaid
flowchart LR
    A[Build server] -->|report.md| C[Sidelit on your Mac]
    B[Research machine] -->|paper.pdf| C
```

Install the host on each Linux server or Apple Silicon Mac that holds documents.

```sh
curl -fsSL https://github.com/mostlyheath/sidelit/releases/latest/download/install-host.sh | sh
```

On your Mac, choose **File → Open on Another Machine…** and connect. Then run either command **on the host**.

```sh
sidelit -- report.md
sidelit -- paper.pdf
```

Each host sends the request to its most recently connected compatible client. If nobody is connected, the request waits. Remote files open read-only. For PDFs, [both the running host and the client need PDF support](docs/host-protocol.md#pdf-files).

[Host installation and troubleshooting](docs/install-and-how-it-works.md) · [Supported platforms and compatibility](COMPATIBILITY.md)

## Bring an agent to a passage

Choose **Sidelit → Install Command Line Tool…** for the local CLI. Any tool that can run a command can open a document and point out passages. Try this from the repository root.

```sh
sidelit --find 'Two cycles per second' --note 'How could both answers be right?' \
        --find 'Try halfway' --note 'Here is a way to test them.' \
        -- samples/Aliasing.md
```

Choose **Tools → Set Up Agents…** to install the [agent skill](skills/sidelit/SKILL.md) and configure requests. Select a passage to ask for an explanation, review or change. [Pi](extensions/pi-sidelit/README.md) and Claude Code hooks can return an answer beside the passage. You can also send requests to Claude Code or Codex in a Rex pane.

## Build with Scorro

[Scorro](https://scorro.mostlyheath.com/) is the open-source engine behind Sidelit’s Reading View. Embed the Markdown reader in your own app, render the beginning of a long report while the parser worker finishes, and map a selection back to its source. The experimental TypeScript API works independently of Sidelit and React. PDF support ships separately. Both packages are available as versioned downloads.

[Markdown package](packages/engine) · [PDF package](packages/pdf) · [Vanilla JS, React and server examples](examples/scorro) · [Reproduce the benchmarks](bench/competitive)

The [source build](site/scorro/docs/updates.md#build-from-source) adds incremental updates beyond the 0.1.0 downloads. Try [searching during opening](site/scorro/docs/navigation.md#search-during-opening) or [streaming Markdown](site/scorro/docs/updates.md#stream-markdown). The [engineering notes](docs/scorro-progress.md) track measurements, tradeoffs and next steps.

To run the browser playground from this checkout, use `pnpm install --frozen-lockfile` and `pnpm scorro`, then open [localhost:5192](http://127.0.0.1:5192/).

## Updates and development

For early builds, choose **Nightly** in **Settings → Updates**, then **Sidelit → Check for Updates…**. Switching back to Stable takes effect when a newer stable build is available.

- [User guide](docs/user-guide.md) · [Menus and shortcuts](docs/shortcuts.md) · [Installation](docs/install.md) · [Limits](docs/limits.md) · [Safety](docs/safety.md)
- [Product](PRODUCT.md) · [Design](DESIGN.md) · [Roadmap](ROADMAP.md) · [Document engine](docs/document-engine.md)
- [Development](docs/development.md) · [Verification](VERIFICATION.md) · [Releases](RELEASING.md) · [Nightly builds](https://github.com/mostlyheath/sidelit/releases/tag/nightly)

Sidelit uses Tauri, Rust, React and TypeScript. [MIT licensed](LICENSE).
