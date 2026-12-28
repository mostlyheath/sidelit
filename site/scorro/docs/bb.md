Open a saved Markdown report or PDF beside your conversation in bb. Scorro is a read-only viewer. You can refresh Markdown without leaving the reader or losing your search.

## Open a report

Choose **Open with → Scorro** on a file. To use Scorro for agent requests too, select it for Markdown and PDF under **Settings → Files → File openers**. Then ask the agent to open the report beside the conversation, or run this in the project’s bb terminal.

```sh
bb thread open "reports/Quarterly review.md" --split right
```

The plugin accepts saved UTF-8 Markdown up to 4 MiB and PDFs up to 64 MiB. Requests for a specific line use bb’s own preview. If Scorro is missing from the menu, [install the plugin](#install-the-plugin).

## Follow a change

On a long report, open **Find in document** as soon as the button becomes available. Enter a phrase near the end. Scorro waits for the full search model and can jump to the match while other sections are still drawing. Browser Find can only search text already on the page.

Open Find and search for a phrase that appears twice. Edit one occurrence in your editor, save the file and choose **Refresh document** in Scorro. The query stays open and the count drops to one.

The plugin checks the original host, root and path before and after reading the saved file. The sandbox can only request another copy of that file. Scorro [updates changed blocks](/updates/) where possible and reparses the document when a change could affect distant text. Reopen PDFs and [one-time handoffs](https://github.com/mostlyheath/sidelit/blob/main/docs/scorro-remote.md#refresh-a-saved-report) to see changes.

Ordinary bb opens work without Sidelit. For an explicit Sidelit Host read on Linux, select Scorro as the Markdown opener first. With the [launcher and matching host worker](https://github.com/mostlyheath/sidelit/blob/main/docs/scorro-remote.md#refresh-a-saved-report) installed, this command enables manual refresh for one file for up to ten minutes.

```sh
scorro --host bb --via sidelit --session "reports/Quarterly review.md"
```

Keep the temporary ticket private. If access expires or the host restarts, reopen the report.

## How the reader opens Markdown

Short [prose documents](/render/#open-short-prose) can open directly. For other documents a worker can use the bundled Rust parser through WebAssembly for supported sections. The standard parser handles unsupported syntax and takes over if WebAssembly is unavailable. Authored HTML stays inert.

The bb and Tern readers accept LF, Windows CRLF and mixed line endings without converting your file. The worker maps positions back to the original text, counting both characters in CRLF. A lone carriage return sends that section to the standard parser. [See opening and Find measurements](/benchmarks/#windows-line-endings-in-bb).

Label fenced code blocks with a language such as `ts`, `rust` or `python`. In supported browsers, Scorro highlights code near the viewport using bundled grammars. Unknown languages and blocks over 32,768 UTF-16 units stay plain. You can still select and search the original text.

[See the opening and refresh measurements](/benchmarks/#opening-reports-in-bb).

## Install the plugin

The plugin builds from [Sidelit on GitHub](https://github.com/mostlyheath/sidelit) and ships separately from the [0.1.0 packages](/downloads/). On the bb server machine, start in the repository root with Rust, Node 24 or later, pnpm 10 and the bb CLI installed.

```sh
rustup target add wasm32-unknown-unknown
pnpm install --frozen-lockfile
pnpm --dir extensions/bb-plugin-scorro install --ignore-workspace --ignore-scripts --frozen-lockfile
pnpm scorro:plugins
bb plugin install ./extensions/bb-plugin-scorro
```

After rebuilding an installed plugin, run `bb plugin reload scorro` and reopen the file. See the [host setup guide](https://github.com/mostlyheath/sidelit/blob/main/extensions/scorro/README.md) for Tern and Rex.
