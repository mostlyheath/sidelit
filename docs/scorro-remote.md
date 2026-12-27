# Reading remote documents in Scorro

Keep your conversation on one side and the report on the other. Start in the pane or thread connected to the machine that has the file. Ask the agent to **open reports/Review.pdf here in Scorro, beside this conversation**. For a report the agent is writing, ask it to **save the report as review.md and open it here in Scorro**.

## Where everything lives

```mermaid
flowchart TD
    A["Conversation on your laptop"] -->|Open review.pdf| B["Agent on the selected host"]
    B -->|Read| C["Saved PDF on that host"]
    C -->|Snapshot| D["Scorro beside your conversation"]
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

```mermaid
sequenceDiagram
    participant H as Remote host
    participant T as Tern on laptop
    H->>H: Package one file and reader
    H->>T: Open a browser block
    T->>H: Request the one-use page
    alt Large PDF with little compression
        H-->>T: Reader, first 64 KiB and likely page metadata
        T->>H: Request chunks needed to display page one
        H-->>T: Return bytes from the frozen copy
        T->>T: Display page one
        T->>H: Continue background reads
        opt Jump to another page
            T->>H: Request missing data for that page
            H-->>T: Return the requested bytes
        end
        H-->>T: Complete the copy
    else Markdown or whole PDF
        H-->>T: Reader and full document
        T->>T: Display Scorro
    end
    H->>H: Close the listener
    T->>T: Keep page navigation and Find available
```

The launcher packages the reader and document in memory. A temporary listener on 127.0.0.1 serves a single compressed page at a random address. Tern forwards the request through its existing host connection. The address contains no filename. It grants access for one retrieval, so keep it private. There is no directory listing, permanent web service or exposed network port. The response asks the browser not to cache it. Scorro makes no guarantee about the host app’s own history, session storage or screenshots.

For PDFs, the default `--delivery auto` keeps files up to 8 MiB together. Above that size, the launcher compresses a sample from the beginning, middle and end. If gzip saves more than half, it sends the whole page. Otherwise the reader requests parts of the frozen PDF over the same forwarded connection. To reduce round trips, the launcher can bundle up to 1 MiB of likely page metadata with the first 64 KiB. Each part is available once. This works with direct reads and with `--via sidelit`.

**Reading** means the first page is on screen. **Ready** means the entire document has arrived. You can jump to another page while the rest arrives. A jump still needs the bytes for that page. It still transfers the whole file if you leave the pane open. Some PDFs require most of their bytes for the first page. If a transfer fails, reopen the file. For comparisons, use `--delivery snapshot` or `--delivery ranges`. A PDF that fits in the first 64 KiB always travels in the page.

**Changing machines** means switching the active Tern pane. Run the same command on the second machine. If both have a reports/Review.pdf, each pane reads its own copy. To compare revisions, keep both blocks open.

## bb walkthrough

1. Open a thread on the machine and project containing the file. Ask the agent to open the whole file in the right split.
2. If the built-in viewer appears, choose **Open with → Scorro**. To make that automatic, choose Scorro for the desired extensions under **Settings → Files → File openers**.
3. To do it yourself from a terminal in that thread, run the following command. bb uses its own file opener preference.

```sh
bb thread open "reports/Review.pdf" --split right
```

```mermaid
flowchart TD
    A["bb thread"] --> B["Scorro file opener"]
    B --> C{"File location"}
    C --> D["Workspace"]
    C --> E["Host or thread storage"]
    D --> F["bb reads from the selected host"]
    E --> F
    F --> G["Isolated Scorro frame"]
```

bb resolves the document through its signed-in file API. The frame receives a filename and content. A line-specific request, conflicting host information, unsupported input or failed read can send you to bb’s original preview. If that happens, check that the thread has access and ask for the whole file. A successful command means bb received the open request. It cannot confirm which viewer you chose.

## Choosing where a document opens

If you want the **desktop app**, ask the agent to list live clients on the document machine. Pick the ID for your connected reader and use it in the second command.

```sh
sidelit --clients
sidelit --to "$client_id" -- "reports/Review.pdf"
```

IDs change when the connection closes. The optional desktop launch variable `SIDELIT_CLIENT_LABEL` makes the list easier to read. Labels alone cannot prove a device’s identity. If the targeted app goes away, the host never hands your request to a different device. If a response times out, check the reader before sending another request.

For the **embedded reader**, the pane or thread already identifies where you want to read. With the matching host and launcher installed, add `--via sidelit` to have Sidelit Host read and validate the file.

```sh
scorro --host tern --via sidelit "reports/Review.pdf"
scorro --host bb --via sidelit "reports/Review.pdf"
```

```mermaid
flowchart TD
    A["Agent on document machine"] --> H["Sidelit Host"]
    H --> V["Verified snapshot"]
    V --> T["Tern forwarding"]
    V --> B["Private Linux memory file"]
    B --> F["bb file API"]
    T --> R["Reader in selected pane"]
    F --> S["Reader in selected thread"]
```

This mode requires the updated `sidelit-host` on PATH and a running host serving the file. Use direct .md, .markdown or .pdf paths. If access fails, the launcher stops. The ordinary commands without `--via sidelit` keep their original access routes.

**Where the bytes go** — Both modes transfer a full snapshot to the receiving device. Tern sends the page from memory. The optional bb route requires a Linux document machine with writable tmpfs at /dev/shm. The launcher uses a private directory and a temporary file readable only by its owner. It removes the name on a read event or cleanup after a timeout or error. Forced termination can leave a file behind until removal or reboot. The OS can swap memory to disk. Reopen from the original path for a fresh copy. Select Scorro as the bb opener before using this mode.

## Refresh a saved report

In bb, open an ordinary saved Markdown file with Scorro and choose **Refresh document**. The signed-in plugin checks the original host ID, root and path before and after its read. The sandbox can request another copy of that document only. Without `--session`, bb handoffs through `--via sidelit` stay one-shot.

A refresh still reads the complete saved file. For a small, independent change, Scorro updates the affected blocks in place and keeps the rest of the page mounted. A change that could affect distant blocks, such as a link definition, can trigger a full redraw. Find keeps its query for the same file and updates the match count. Switching documents starts a new search session.

For one host-approved Markdown file, set Scorro as the Markdown opener in bb first. Use the matching plugin with its host entry, a running Sidelit Host and the matching `sidelit-host` on the bb daemon’s PATH on the Linux document machine.

```sh
scorro --host bb --via sidelit --session "reports/Review.md"
```

The private temporary file now contains a single-use ticket. The name still includes the document basename. If another preview shows the ticket, keep it private and reopen with Scorro. The first ticket expires in 30 seconds. The launcher exits after the descriptor is read. The app can then refresh for up to ten minutes from issue. Every refresh transfers the full verified Markdown again. Host restart, denial or a lost reply requires reopening.

```mermaid
sequenceDiagram
    participant L as Launcher on document machine
    participant H as Sidelit Host
    participant B as Trusted bb plugin
    participant R as Scorro frame
    L->>H: Request read access to selected path
    H-->>L: Single-use ticket
    L->>B: Private temporary descriptor via bb
    loop Open or manual refresh
        B->>H: Redeem ticket through selected bb host worker
        H-->>B: Verified text and next ticket
        B-->>R: Read-only text
    end
```

In a connected Tern pane with the matching host and launcher, choose one to 16 distinct .md or .markdown files from that machine.

```sh
scorro --host tern --via sidelit --session "reports/Review.md" "reports/Appendix.md"
```

The foreground launcher releases browser control once the page is ready and keeps refresh available for up to ten minutes. Keep that command alive. Closing the page requests early shutdown. Stopping the launcher ends access. You can keep reading the last copy. Use the document picker to switch. The launcher shares numbered filenames and reads each selection from the same host, including on a return visit. While the page is visible, the host reads and hashes the active file every five seconds. Only a change flag crosses the connection during these checks. **Update available** leaves your paragraph in place until you choose **Refresh document**. A switch fetches the selected text again. A denied selection or lost host ends the session and leaves the last accepted document visible.

```mermaid
sequenceDiagram
    participant R as Reader
    participant A as Trusted adapter
    participant H as Original file authority
    R->>A: Refresh this document
    A->>H: Read pinned target
    alt Same revision
        H-->>A: Unchanged or same content
        A-->>R: Keep current position
    else Changed
        H-->>A: New snapshot
        A-->>R: Replace text in this reader
    else Denied or replaced
        A-->>R: Keep previous copy and end refresh
    end
```

The original path may name a new file after a save. A full redraw starts at the top unless Find reveals a match. Unchanged content keeps the reading view. A failed refresh never switches to another machine or access route. Reopen explicitly to reconnect.

## What you can do

- **Markdown** supports Find, stepping through matches and reading settings. Use UTF-8 .md, .markdown, .mdown or .mkd files up to 4 MiB. External images and neighboring files are outside this snapshot.
- **PDF** supports navigating pages, zoom, selectable text and Find. Try a phrase you know is on a later page. Scans without a text layer need OCR before searching. Use an unlocked PDF up to 64 MiB. Host or connection limits may be lower.
- **Review** by going back to the conversation and asking for a change. Save and refresh Markdown where available, or reopen the file. Scorro does not watch for changes, write to the original, send selections to the agent or record approval. Opening a second copy leaves the first snapshot as it was.
- **Large documents** travel in full before display. Transfer time depends on file size and connection speed. The file limits describe input size, not peak memory or a guarantee of latency.

## One-time setup

Build once from the repository root with Rust, pnpm, the bb CLI and its matching SDK. For build prerequisites and tests see the [adapter guide](../extensions/scorro/README.md).

```sh
pnpm install --frozen-lockfile
rustup target add wasm32-unknown-unknown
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
