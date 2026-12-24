# Reading remote documents in Scorro

Keep your conversation on one side and the report on the other. Start in the pane or thread connected to the machine that has the file. Ask the agent to **open reports/Review.pdf here in Scorro, beside this conversation**. For a report the agent is writing, ask it to **save the report as review.md and open it here in Scorro**.

## Where everything lives

```text
        Laptop running Tern or bb
   ┌────────────────┬───────────────┐
   │ Conversation   │ Scorro reader │
   │ “Open review”  │ Find • Pages  │
   └───────┬────────┴───────▲───────┘
           │ request        │ snapshot
           ▼                │
   ┌────────────────────────┴───────┐
   │ Selected machine               │
   │ Agent ──► saved review.pdf     │
   └────────────────────────────────┘
```

The original lives on the selected machine. A copy of the content travels to your laptop for display. There is no manual download or synchronized folder to manage. Treat the laptop and the host application as trusted with the document. The reader uses Sidelit’s Markdown and PDF views. It runs inside the host app, independently of the Sidelit desktop app and its native Mac reader.

## Tern walkthrough

1. On the laptop, connect to the remote machine in Tern. Start the agent in that pane. A separate SSH shell may have file access but lack the Tern connection needed to open a block.
2. Ask the agent to open the saved document. With the portable launcher installed, you can also run the command below in that pane.
3. A browser block opens beside the requesting pane. The launcher releases control once Scorro signals readiness. You can keep reading while the agent works.
4. Close the block when done. To see a revision, run the command again. Reloading the old address will fail by design.

```sh
scorro --host tern "reports/Review.pdf"
```

```text
Remote machine                 Laptop
──────────────                 ──────
Agent in pane ─── open ─────► Tern
     │                          │
     ▼                          ▼
Read one file              Browser block
     │                          │
     ▼                          │
Loopback only ◄── one GET ──────┘
     │
     ├── reader + snapshot ──► Scorro
     ▼
Listener closes
```

The launcher packages the reader and document in memory. A temporary listener on 127.0.0.1 serves a single compressed page at a random address. Tern forwards the request through its existing host connection. The address contains no filename. It grants access for one retrieval, so keep it private. There is no directory listing, permanent web service or exposed network port. The response asks the browser not to cache it. Scorro makes no guarantee about the host app’s own history, session storage or screenshots.

**Changing machines** means switching the active Tern pane. Run the same command on the second machine. If both have a reports/Review.pdf, each pane reads its own copy. To compare revisions, keep both blocks open.

## bb walkthrough

1. Open a thread on the machine and project containing the file. Ask the agent to open the whole file in the right split.
2. If the built-in viewer appears, choose **Open with → Scorro**. To make that automatic, choose Scorro for the desired extensions under **Settings → Files → File openers**.
3. To do it yourself from a terminal in that thread, run the following command. bb uses its own file opener preference.

```sh
bb thread open "reports/Review.pdf" --split right
```

```text
Thread ───► bb file opener
                 │
                 ▼
          Identify location
           ┌─────┴─────┐
           ▼           ▼
      Workspace    Host file or
                   thread storage
           └─────┬─────┘
                 ▼
          bb reads the file
          on the chosen host
                 │
                 ▼
        Isolated Scorro frame
```

bb resolves the document through its signed-in file API. The frame receives a filename and content. A line-specific request, conflicting host information, unsupported input or failed read can send you to bb’s original preview. If that happens, check that the thread has access and ask for the whole file. A successful command means bb received the open request. It cannot confirm which viewer you chose.

## What you can do

- **Markdown** supports Find, stepping through matches and reading settings. Use UTF-8 .md, .markdown, .mdown or .mkd files up to 4 MiB. External images and neighboring files are outside this snapshot.
- **PDF** supports navigating pages, zoom, selectable text and Find. Try a phrase you know is on a later page. Scans without a text layer need OCR before searching. Use an unlocked PDF up to 64 MiB. Host or connection limits may be lower.
- **Review** by going back to the conversation and asking for a change. Save and reopen to check the result. Scorro does not watch for changes, write to the original, send selections to the agent or record approval. Opening a second copy leaves the first snapshot as it was.
- **Large documents** travel in full before display. Transfer time depends on file size and connection speed. The file limits describe input size, not peak memory or a guarantee of latency.

## One-time setup

Build once from the repository root with pnpm, the bb CLI and its matching SDK. For build prerequisites and tests see the [adapter guide](../extensions/scorro/README.md).

```sh
pnpm install --frozen-lockfile
pnpm --dir extensions/bb-plugin-scorro install --ignore-workspace --ignore-scripts --frozen-lockfile
pnpm scorro:plugins
sh extensions/scorro/pack.sh
```

**Each Tern development machine** needs Python 3.10 or later, Tern’s CLI in the pane and the generated reader files. In a built checkout use `extensions/scorro/open.py` in place of `scorro`. For other projects, copy test-results/plugins/scorro-host.tar.gz to each host and run these first-install commands in the folder containing the archive.

```sh
base="$HOME/.local/share/scorro"
mkdir -p "$base" "$HOME/.local/bin" "$HOME/.agents/skills"
tar -xzf scorro-host.tar.gz -C "$base"
ln -s "$base/scorro/open.py" "$HOME/.local/bin/scorro"
ln -s "$base/scorro" "$HOME/.agents/skills/scorro"
```

Put ~/.local/bin on PATH. Restart the agent if it reads skills only at launch. To update, rebuild and extract the new trusted archive at the same location. The links stay in place.

**Laptop** needs Tern’s working remote browser blocks. If the connection fails, check **Settings → Hosts → Browser blocks → Remote panes reach localhost on → Remote host** and the host’s forwarding policy. No laptop plugin is required for the agent route. For a saved local file block, optionally run `tern plugin link ./extensions/tern-scorro` from a built checkout on the laptop and choose **Read in Scorro** in the palette.

**bb server** needs one installation from the built checkout. Run `bb plugin install ./extensions/bb-plugin-scorro` and verify with `bb plugin list`. The plugin includes its own agent skill. The remote machines need their existing bb connection. bb does not use Tern’s forwarding or require the portable archive.

## When something goes wrong

- **No block** — Check that the command ran in the intended application and the correct remote pane. For nested sessions use `--host tern` or `--host bb`. In Tern, use a direct regular file path without symlinks or parent traversal. Wait for a save to finish before opening.
- **Stale page** — Ask to open the file again. An existing snapshot stays unchanged, even if the source moves.
- **Unexpected file** — Check the active machine and full path. The reader never searches other machines for a matching filename.
- **Blank or failed PDF** — Check the size and whether the document requires a password. Test with a small known-good PDF on the same machine to distinguish a connection problem from a file problem.
