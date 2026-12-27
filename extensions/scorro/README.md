# Scorro inside bb, Tern and Rex

Ask an agent to **open the report here in Scorro**. The agent requests a new reader beside its own conversation or terminal. All three support saved UTF-8 Markdown up to 4 MiB. Tern and bb also support PDFs up to 64 MiB. See the [remote walkthrough](../../docs/scorro-remote.md) for setup and diagrams. [Refresh Markdown](../../docs/scorro-remote.md#refresh-a-saved-report) where supported or reopen to see changes. Nothing sends a selection, changes a draft, writes back to the file or starts Sidelit.

## Build from the checkout

```sh
rustup target add wasm32-unknown-unknown
pnpm install --frozen-lockfile
pnpm --dir extensions/bb-plugin-scorro install --ignore-workspace --ignore-scripts --frozen-lockfile
pnpm scorro:plugins
```

The build uses Cargo, the bb CLI and its matching plugin SDK. For Tern or Rex alone, run `pnpm exec node extensions/scorro/build.mjs` after the root install. The generated assets stay beside each adapter and are ignored by Git. Rebuild them when switching checkouts or updating the reader. Use Python 3.10 or later for the launcher. No JavaScript server runs alongside the reader.

## Markdown parsing and refresh

bb keeps the document and random refresh key in a sandboxed snapshot. Each Markdown frame starts with the reader module and stylesheet. The parent caches the encoded assets and transfers a separate copy to each frame. Tern continues to receive a self-contained page.

The bb frame can request four fixed scripts through a separate message port. Each script is available once per frame, even across refreshes. The port has no file access. The frame's content security policy pins the bootstrap, reader and each script by hash.

- A document or edit that needs a worker requests its factory, including the bundled Wasm. Each parse still gets its own disposable worker.
- A worker input containing a dollar sign also requests KaTeX. The frame runs it and installs the math fonts only when rendering an equation.
- An eligible code fence near the viewport requests the syntax highlighter. A supported Mermaid block requests Pele.

All four scripts ship inside the offline plugin. The frame supplies no URLs or file paths to load them.

Both readers try Scorro’s bounded prose parser first. A complete run of independent paragraphs and headings can open without a worker. Unsupported syntax or a size limit sends the original snapshot to the worker, including any prose already checked.

The bb and Tern Markdown readers include [Scorro’s Rust parser](../../packages/engine/wasm/src/lib.rs) as WebAssembly inside their offline worker. Compact prose stays in JavaScript. The worker compiles its local bytes on demand for structured regions of 256 to 65,536 UTF-16 units. An eligible preview and the full parse share one Wasm instance. The full parse always checks the source again, since later definitions can change an opening link. Unsupported syntax, failed compilation or a trap falls back to the standard parser. Only the Markdown frame permits Wasm compilation. The frame keeps authored HTML inert.

Structured regions can use LF, CRLF or a mixture. The parser maps positions back to the original UTF-16 input, including both characters of each CRLF. A lone carriage return sends the region to JavaScript.

For documents of at least 32,768 UTF-16 units, the reader can receive large batches of nested blocks as a transferable array of node types, child counts and source positions alongside the decoded values. Small batches and unfamiliar node shapes use ordinary structured cloning. Both paths produce the same immutable document before indexing and navigation.

For a refresh of the same file, the reader compares complete snapshots and uses Scorro’s incremental edits and search index. An edit can replace a text leaf, a row or a bounded run of blocks. Uncertain boundaries, figures and global definitions can trigger a full parse. The query survives, and navigation targets from the previous revision are discarded. The separate Rust session index remains experimental.

## Connect a host

**bb** — Run `bb plugin install ./extensions/bb-plugin-scorro` on the bb server machine. Pick **Scorro** for Markdown and PDF in **Settings → Files → File openers** so agent requests use it. The plugin includes an agent skill. For a single file, choose **Open with → Scorro**. A targeted line request, missing host identity, unsupported content or read failure uses bb's own preview. The plugin reads through bb's signed-in file API. The embedded frame receives the filename and content. Refreshable Markdown also receives a one-document message port and a random request key.

**Tern** — Run the launcher in the connected pane on the machine holding the file. Tern forwards a one-use page and, for selected PDFs, requests for ranges from the same in-memory snapshot. By default the launcher exits after the complete copy arrives. For switching and update notices use `--host tern --via sidelit --session a.md b.md` (one to 16 files) and keep the foreground command running for up to ten minutes. See [adaptive delivery](../../docs/scorro-remote.md#tern-walkthrough) for the default policy and the `--delivery snapshot` and `--delivery ranges` overrides. Reopen the document to refresh it. For a saved local file block, optionally run `tern plugin link ./extensions/tern-scorro` on the laptop for **Read in Scorro** in the command palette. To bundle the runtime files after building, run `sh extensions/scorro/pack.sh`.

**Rex** — The launcher loads the [Lua action](../rex-scorro/open.lua) on demand. Leave init.lua unchanged. The terminal on the local Rex server needs Python with curses, JavaScriptCore (system framework on Mac, JavaScriptCoreGTK 4.1 or 6.0 on Linux) and access to the same checkout and file paths. The action targets the invoking session and block and preserves focus. Press **/** to find, **n** or **N** to step, **Space** or **b** to page, **g** or **G** to jump, and **q** to close. Find highlights the matching line. The text layout simplifies rich formatting, figures, equations and tables.

## Agent command

Run in the requesting host. Use the absolute path to this checkout's launcher when working in another project.

```sh
extensions/scorro/open.py "reports/Quarterly review.md"
```

In a nested session specify `--host bb`, `--host tern` or `--host rex`. The launcher requires the corresponding host context. Use a direct path without parent traversal. Tern and Rex reject symlinks. In bb, `bb thread open "reports/Quarterly review.md" --split right` works after selecting the opener. An accepted request does not imply the person read or approved anything.

## Host-backed reads

Use `--via sidelit` in a connected Tern pane or bb thread to request a verified snapshot from the running local host. Both host binaries must support `snapshot`. This option never falls back after denial. Tern sends the verified page directly from memory. The bb launcher needs Linux tmpfs at /dev/shm and temporarily stages a private file until a read or timeout. With Scorro already selected as the Markdown opener, use `--host bb --via sidelit --session report.md` for manual refresh through the matching bb host worker. Only a short-lived ticket is staged. See the [storage and targeting details](../../docs/scorro-remote.md#choosing-where-a-document-opens).

## Verify

```sh
bb plugin types --check extensions/bb-plugin-scorro
pnpm --dir extensions/bb-plugin-scorro exec tsc --noEmit
pnpm exec playwright install chromium webkit
pnpm scorro:plugins:test
tern plugin test extensions/tern-scorro
rex config check extensions/rex-scorro/open.lua
```

The browser check mounts the built bb plugin with a simulated file SDK and loads the Tern snapshot over loopback. It checks actual Rust parser use, fallback with WebAssembly unavailable, block reuse, Find across refresh, settings, raw HTML containment and offline operation in Chromium and WebKit. The Python suite starts a disposable Rex server on its own Unix socket and tests a real split. Tern's headless scenario exercises the palette guard. For an end-to-end check run the launcher in a Tern pane, check Find and confirm the reader remains usable after the launcher exits.
