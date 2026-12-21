# Sidelit

**A quiet place to read technical Markdown and PDFs.**

Open a paper, plan or report on your Mac. Read equations and diagrams in place, follow evidence, edit the original Markdown and see what changed when a new version arrives. Your files stay where you keep them. Reading works offline with no agent configured. If you work with an agent, it can bring you to a passage and receive your reply.

![A report from an agent on another machine, open in Sidelit at the first of four stops the agent chose, with its note in a bar below the page.](docs/images/walkthrough.png)

[**Download Sidelit for macOS**](https://github.com/mostlyheath/sidelit/releases/latest) · Apple Silicon, macOS 15 or later · signed and notarized · [Getting started](docs/getting-started.md)

The pictures on this page are Sidelit's real interface drawn over a sample report, not a recording of an agent.

## Reading in Sidelit

Markdown opens in Reading View. Choose **Aa** for type, spacing and paper, **Contents** for sections and marks, and **…** for Edit and Source. To keep the classic workspace, turn off **Settings → General → Open Markdown in Reading View**.

Open an [original PDF](docs/user-guide.md#read-an-original-pdf) up to 64 MiB. Scroll through the pages, search selectable text and follow a reference, then choose **Back to page**. Sidelit keeps local highlights, notes and bookmarks on this Mac, separate from the document.

Use **Library** to switch between documents. **×** closes the current tab. Closing the last tab takes you Home to your recent reading.

Connect to several Sidelit hosts over Rex or SSH. To send a PDF, run `sidelit -- paper.pdf` on the machine holding the paper. Both the client and the running host need [PDF support](docs/host-protocol.md#pdf-files). Remote documents stay read-only and their marks last until the tab closes.

To try changes before the next stable release, choose **Nightly** in **Settings → Updates**, then **Sidelit → Check for Updates…**. [Nightly](https://github.com/mostlyheath/sidelit/releases/tag/nightly) is a prerelease channel. Switching back to Stable takes effect when a newer stable version is available.

[Scorro](https://mostlyheath.github.io/sidelit/scorro/) is the MIT-licensed Markdown engine behind Reading View. It can show the opening paragraphs while it parses the rest of a long report in a worker. The [reading trial](docs/reading-trial.md) describes the limits and what to try.

[Embed Scorro](packages/engine) · [Scorro PDF](packages/pdf) · [Standalone examples](examples/scorro) · [Reproduce the benchmarks](bench/competitive)

### Try the browser playground

[**Open Scorro in your browser**](https://mostlyheath.github.io/sidelit/). Start with the two waves, expand the plot and follow the second footnote back to its exact citation. Drop a local Markdown file or PDF anywhere on the page. File contents stay on your device. The PDF trial shows the original pages with zoom and text selection. Private marks are currently available for Markdown.

Run `pnpm install --frozen-lockfile` and `pnpm scorro`, then open [the local playground](http://127.0.0.1:5192/). Choose a UTF-8 Markdown file or try **Why tokens travel** under the Scorro symbol. Select a sentence, leave a **Question**, then select a later passage and choose **This answers…**. The playground keeps questions only until you change files or close the page.

## What it does

### The agent takes you to the passage

An agent opens its own document for you, at the passage it wants you to read, with a note on why. It can set up to twenty stops, and you step through them.

```sh
sidelit --find 'Nothing failed, so no alert fired' --note 'Start here. Nobody was told.' \
        --find 'a query for each row' --note 'This is the cause.' \
        -- report.md
```

Sidelit does not take over your screen. If you are working in another app, the document opens in a tab and a notification says it is ready.

### You answer on the page

Select a passage and choose **Explain**, **Review**, or **Change**. The request goes to your agent with the passage attached. The answer from Pi or Claude Code comes back beside the passage it is about.

![A sentence selected in a report, and Pi's answer to an Explain request in a column beside it.](docs/images/answer.png)

An answer is one reply to one request. Sidelit is a reader, not a chat: the conversation stays in your terminal.

**Show me** puts a claim next to its evidence. Select a sentence in a report, then the lines it rests on in another open file, and Sidelit draws those lines under the sentence. If the lines move or change while both are open, it says so.

### You see what changed

When an agent rewrites a document you have open, the changed passages are marked and stay marked until you say you have seen them. Sidelit compares what a passage means, so reflowed lines and rewritten syntax are not marked. You can step through the changes, and revert one without touching the others.

![A report after an agent revised it: two changed paragraphs marked in the margin, and a bar that counts them.](docs/images/changes.png)

Sidelit remembers where you were in each document and opens it there again. The **Reading** list in the sidebar shows what agents handed you that you have not read yet, and which documents changed since you last read them.

### It reads from any machine

Your agents may run on a server while you read on your Mac. Install the Sidelit host there with one line, and a report an agent hands over opens on your Mac, read only. If your Mac is not connected, the report waits in a list until it is.

```sh
curl -fsSL https://github.com/mostlyheath/sidelit/releases/latest/download/install-host.sh | sh
```

The connection runs through [Rex](https://www.superlogical.com/rex), or over plain SSH to a machine you add. Sidelit opens no network port of its own.

### The page is drawn properly

- **Markdown as a page:** tables, task lists, footnotes, GitHub alerts, Mermaid diagrams, math, highlighted code, images, and SVG.
- **Read Markdown from Clipboard** opens copied text in a temporary, read-only tab.
- **HTML and MDX as themselves,** in a sandbox with no network and no access to the app.
- **Code and text files,** read only and highlighted, so a report can link to `src/server.rs#L42`.
- **Export as HTML** and **Print**, for a page that runs nothing and loads nothing.
- System, Light, or Dark, with a light theme and a dark theme you choose, and a reading width that holds on a wide display.

### Your edits stay yours

Sidelit edits as well as reads: **Read**, **Edit** on the drawn page, or **Source** for the exact text.

- Nothing is written until you press Save.
- Every save reads the file again first, and stops if it changed.
- A draft survives anything an agent does to the file. You compare and merge when you choose.
- Unsaved work comes back after a crash.

## Works with

| Agent | Opens documents for you | Takes your requests |
| --- | --- | --- |
| [Pi](https://pi.dev) | Yes | Yes, with receipts, and its answer shown beside the passage |
| Claude Code | Yes | Yes, through its hooks, with its answer shown beside the passage, on your Mac or another machine; or in a [Rex](https://www.superlogical.com/rex) pane. Its plans can wait for your verdict |
| Codex | Yes | Yes, in a Rex pane |
| Anything that can run a command | Yes | Not yet |

Sidelit works without any of them. It opens and edits documents by itself, and previews work offline.

## Install

1. [Download the DMG](https://github.com/mostlyheath/sidelit/releases/latest), open it, and drag Sidelit into Applications.
2. Open a Markdown file.

That is enough to read and edit. Each further step is optional, and is done from inside the app:

| To | Do this |
| --- | --- |
| Open documents from a terminal | **Sidelit → Install Command Line Tool…** |
| Teach your agents the command, and send requests to Pi or Claude Code | **Tools → Set Up Agents…** |
| Read documents on another machine | Run the host install line there, then **File → Open on Another Machine…** |

[Getting started](docs/getting-started.md) takes you from the download to an agent handing you a report, in four short parts. [Install, and how it works](docs/install-and-how-it-works.md) has every step with a way to check it, what each piece keeps, and what it never does.

## What it will not do

- **It needs no account and uses no cloud service.** Requests reach an agent over private sockets on your own machines.
- **It does not run what a document contains.** Raw HTML in Markdown stays text, apart from a short list of safe tags. HTML and MDX previews run only in the sandbox.
- **It does not overwrite a file it has not shown you.**
- **It does not install or restart without asking.** Updates are signed, and you choose when.

[Safety](docs/safety.md) and [Limits](docs/limits.md) have the detail.

## Status

Sidelit is at 1.0. It runs on Apple Silicon Macs; the host for other machines runs on Linux and on Apple Silicon Macs. [Compatibility](COMPATIBILITY.md) says what every 1.x release keeps working, and the [roadmap](ROADMAP.md) says what comes after 1.0. It is a native Tauri app written in Rust, with no Electron and no Node runtime.

## Read more

- [Getting started](docs/getting-started.md)
- [Install, and how it works](docs/install-and-how-it-works.md)
- [User guide](docs/user-guide.md) · [Install details](docs/install.md)
- [Menus and keys](docs/shortcuts.md) · [Limits](docs/limits.md) · [Safety](docs/safety.md)
- [Compatibility](COMPATIBILITY.md): what keeps working across versions
- [Development](docs/development.md) · [Verification](VERIFICATION.md) · [Release process](RELEASING.md) · [Roadmap](ROADMAP.md)
- [Product direction](PRODUCT.md) · [Design studies](DESIGN.md) · [Scorro document engine](docs/document-engine.md)
- [Agent skill](skills/sidelit/SKILL.md) · [Pi extension](extensions/pi-sidelit/README.md)

[MIT licensed](LICENSE).
