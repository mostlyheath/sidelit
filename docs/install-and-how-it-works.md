# Install Sidelit, and how it works

[Overview](../README.md) · [User guide](user-guide.md) · [Install details](install.md)

This page takes you from nothing to an agent on another machine handing you a report in Sidelit on your Mac. The first half is the steps. The second half says what each piece does, what it keeps, and what it never does.

Two words are used carefully here. A **machine** is a computer. The **host** is the program `sidelit-host`, which runs on a machine and serves its documents.

## The pieces

| Piece | Where it runs | What it is for |
| --- | --- | --- |
| **Sidelit**, the app | Your Mac | Reads and edits documents. Everything you look at is here. |
| `sidelit`, the command | Your Mac, and any machine with the host | How an agent, or you in a terminal, opens a document in the app. |
| The **agent skill** | Wherever an agent runs | Tells an agent how to use the command and how to edit a file you may have open. |
| The **Pi extension** | Your Mac, inside Pi | Lets the app send Explain, Review, and Change requests to a Pi session. |
| `sidelit-host`, the host | Another machine, such as a Linux server or a second Mac | Serves read-only documents, including Markdown and PDFs. It can pass requests about Markdown to your Pi session there. |
| **SSH or Rex** | Your Mac and the other machine | Connects the app to each host you choose. Rex can also discover machines and agent panes. |

You need only the app to read and edit documents on your Mac. Each other piece adds one thing, and you can stop after any step.

## Set it up

### 1. Install the app on your Mac

Sidelit runs on Apple Silicon Macs with macOS 15 or later.

1. Download the `.dmg` from the [latest release](https://github.com/mostlyheath/sidelit/releases/latest).
2. Open it and drag Sidelit into Applications.
3. Open Sidelit.

The app is signed and notarized, so it opens without a warning. It checks for updates when it starts and once a day, and never installs one without asking.

**Check:** choose **File → Open…** and open any Markdown file.

### 2. Put the command on your PATH

Choose **Sidelit → Install Command Line Tool…**. The dialog says what is at `~/.local/bin/sidelit` now, then **Install** links it to the app's own command. It never uses sudo and never changes your shell profile. If a link to another Sidelit is there, such as a copy in Downloads, the dialog names it and offers **Replace**. Anything else there is kept: the dialog names it, and you move it aside yourself.

If a new terminal then says `sidelit: command not found`, add the line the dialog shows to your shell profile, with **Copy**:

```sh
export PATH="$HOME/.local/bin:$PATH"
```

Or, from a terminal:

```sh
mkdir -p "$HOME/.local/bin"
ln -s /Applications/Sidelit.app/Contents/MacOS/sidelit "$HOME/.local/bin/sidelit"
```

If a `sidelit` is already there, look at it before replacing it.

**Check:** `sidelit --version` prints the version, and `sidelit -- README.md` opens that file in the app.

### 3. Set up agents on your Mac

Choose **Tools → Set Up Agents…**. The dialog lists each place setup writes, with its state: not installed, current, from an older Sidelit (Install updates it), or yours (setup keeps it). One button installs or updates everything that is not current or yours, and each row then says what happened. It installs the Pi extension and the agent skill from the app itself, with no checkout: `~/.pi/agent/extensions/sidelit` for Pi, `~/.agents/skills/sidelit` for Codex and Pi, and, when `~/.claude` exists, `~/.claude/skills/sidelit` for Claude Code.

Then, in the Pi session you want to use, run `/reload` and `/sidelit-status`. Setup never types into a terminal.

Or, from a terminal, once step 2 is done:

```sh
sidelit setup --pi --skill
```

It does the same, and says what it kept. Add `--dry-run` to see what it would do.

**A Pi that keeps its files somewhere else.** Some tools start Pi with their own agent folder instead of `~/.pi/agent`. Pi loads extensions only from that folder. In **Set Up Agents**, choose **Choose Another Folder…** and pick that folder; in the folder dialog, press Command-Shift-Period to show hidden folders such as `.pi`. From a terminal, name it once:

```sh
sidelit setup --pi --skill --agent-dir "/path/to/that/.pi/agent"
```

Sidelit remembers the folder, in the dialog and on the command line alike, so later runs of setup and `sidelit doctor` use it without being told. **Use the Default** in the dialog, or `--agent-dir default`, forgets it. If the folder is gone, setup uses `~/.pi/agent` and says so. `PI_CODING_AGENT_DIR`, Pi's own setting, comes before a remembered folder, and `--agent-dir` comes before both for one run.

The extension then goes in that folder's `extensions/sidelit`. The skill still goes in `~/.agents/skills/sidelit`, which Pi reads whatever its agent folder is. Check with `/skill:sidelit` in that Pi. If it is not found there, link it into the agent folder's `skills`:

```sh
ln -s "$HOME/.agents/skills/sidelit" "/path/to/that/.pi/agent/skills/sidelit"
```

**Check:** `sidelit doctor --project .` in a project folder says what is installed, which Pi agent folder it used, and which Pi sessions it can reach.

### 4. Install the host on the other machine

Skip this step and the next if your documents are all on your Mac.

On the other machine, as your own user (Linux on x86_64 or arm64, or an Apple Silicon Mac with macOS 15 or later):

```sh
curl -fsSL https://github.com/mostlyheath/sidelit/releases/latest/download/install-host.sh | sh
```

The script prints each thing it does. It:

- installs the host in `~/.local/share/sidelit/host/VERSION`;
- links `~/.local/bin/sidelit-host` and `~/.local/bin/sidelit` to it;
- installs the agent skill for Codex and Pi (`~/.agents/skills/sidelit`) and, when `~/.claude` exists, for Claude Code (`~/.claude/skills/sidelit`).

It never uses sudo and never edits your shell profile. If a `sidelit` it did not install is already in `~/.local/bin`, it stops without changing anything. It checks the download against the release's `SHA256SUMS.txt`. The host is not signed yet, so that check catches a damaged download, not a changed release.

You do not start the host. The app starts it when it connects.

**Check:** `sidelit-host doctor` says where the links point and whether the skill is installed. Before the app has connected, it says the host is not running, which is expected.

### 5. Connect from your Mac

Choose a connection for each machine. For SSH, first check that `ssh myserver` works in Terminal without a prompt. For Rex, check that `rex hosts` lists the machine. To disable Rex discovery, turn off **Settings → General → Use Rex when available**, then quit and reopen Sidelit.

1. In Sidelit, choose **File → Open on Another Machine…** (also in the ⌘K palette).
2. Choose a listed machine or [add a machine over SSH](user-guide.md#add-a-machine-over-ssh). The first connection takes a few seconds while the host starts there.
3. Choose a folder or a document. The first time, macOS asks you to confirm the machine and the path. Your answer lasts until Sidelit quits.

If something is in the way, the dialog says what it is and what to do: Rex not found, the host not installed (it shows the install line with a Copy button), the host too old or too new, or not connected with the reason.

Sidelit remembers the machine and connects again each time it starts. **Forget**, beside the machine in the dialog, stops that.

**Check:** on the other machine, `sidelit-host doctor` now says the host is running and one Sidelit app is connected.

### 6. Have an agent hand you a document

On the other machine, an agent (or you) runs:

```sh
sidelit -- report.md
sidelit --find 'the number that matters' --note 'Check this against last week' -- report.md
```

The document opens in a tab on your Mac, marked **on** and the machine's name. With `--find`, it opens at that passage with the note beside it, and several `--find` stops make a walkthrough.

If your Mac is asleep or Sidelit is not connected, the host keeps the request and the command says so. When Sidelit next connects, the footer says how many documents are waiting, and **Show** lists them. Nothing opens by itself.

**Check:** run the first line with Sidelit open, then quit Sidelit, run it for another file, and open Sidelit again. The first opens at once. The second is listed as waiting.

## How it works

### A document on your Mac

The app's Rust side reads and writes files. The window never touches the disk itself, and it can only name a path you opened, an agent's command opened, or a link you confirmed.

- **Opening** takes a snapshot of the text and its SHA-256.
- **Reading** changes nothing. Alerts, footnotes, math, diagrams, and the allowed part of HTML are drawn over the text and never enter the document.
- **Editing** changes a draft in memory. Nothing is written until you save.
- **Saving** reads the file again first. If it changed since you opened it, Sidelit stops and shows you both versions instead of overwriting. Otherwise it writes a temporary file beside the original, syncs it, and replaces the original in one step.
- **A change on disk** to a file with no unsaved edits shows at once, with the changed passages marked until you choose **Mark reviewed**. A file you have unsaved edits in is never reloaded without your say.

### The command on your Mac

```mermaid
sequenceDiagram
    participant A as Agent or you
    participant C as sidelit command
    participant S as Sidelit app
    A->>C: sidelit --find 'text' -- plan.md
    C->>S: Hand over the request (starting the app if needed)
    S-->>C: Queued
    C-->>A: Exit 0
```

The command is the app's own program under another name. It checks the path and the options, starts the app if it is not running, and waits up to 15 seconds for the app to say the request is queued. The app then opens the tab at the passage. Exit 0 means queued. It does not mean anyone read the document.

### Requests to Pi

```mermaid
sequenceDiagram
    participant Y as You
    participant S as Sidelit app
    participant X as Pi extension
    participant P as Pi session
    Y->>S: Select a passage, choose Change, write an instruction
    S->>X: The request, over a private socket
    X->>P: A follow-up message, through Pi's own API
    P-->>S: Turn ended
    S->>Y: Which documents differ now
```

The extension runs inside your Pi session and listens on a socket only your user can reach (`/tmp/sidelit-pi-<uid>/`). Sidelit sends it the passage, the document, and your instruction, and the extension passes that to Pi as a message. Sidelit types into a terminal only to send a request you chose to Claude Code or Codex in a Rex pane, and only while that agent is idle with nothing typed; it never types into Pi, and setup never types into a terminal.

Pi finishing its turn is not success, and Sidelit says so wherever it shows it. Afterwards it lists the documents that differ from when you sent the request. They changed during the request, not necessarily because of it.

Rex is optional here. When Sidelit can find it, it uses Rex to see which Pi sessions belong to which project. It only reads.

### A document on another machine

```mermaid
flowchart LR
    subgraph mac[Your Mac]
        app[Sidelit app]
        rexm[Rex]
    end
    subgraph other[The other machine]
        rexo[Rex]
        host[sidelit-host]
        cmd[sidelit command]
        files[(Documents under one folder)]
    end
    app -- "SSH forwarding" --> host
    app -- "localhost port" --> rexm
    rexm -- "Rex connection" --> rexo
    rexo -- "localhost port" --> host
    host -- "reads only" --> files
    cmd -- "private socket" --> host
```

With SSH, the app uses the destination you approved. It checks for a running host and starts one if necessary, then uses SSH to forward the connection to the host’s local port. Sidelit never answers a password or host key prompt.

With Rex, the connection works as follows.

1. The app checks that Rex lists the machine.
2. Through Rex, it asks that machine `sidelit-host listening`: is a host running, and on which port? If none is, it starts one in a Rex session there named **Sidelit**, and asks again.
3. The host listens on localhost only, on a port the system picks, and makes a random token each time it starts. The answer carries the port and the token.
4. The app asks Rex for a port forward from your Mac to that port, then connects through it and presents the token.
5. The app and the host compare versions. Then the app asks for the list of documents waiting.

Over either connection, the app asks the host to list folders, read documents and watch open Markdown files. When a watched document changes, the host says so and the app reads it again, with the changes marked.

The host serves one folder, your home folder unless you start it with another. It serves [original PDFs](user-guide.md#send-an-original-pdf) up to 64 MiB, `.md` and `.markdown` documents, the PNG, JPEG, GIF, WebP, and SVG images they name, and code and other text files (not HTML or MDX, and not the usual stores of keys such as `.ssh` or `.env`), read only. The app asks for an image only when it is in the document's folder or below it, or in a folder you allowed, and checks the bytes itself; it asks for a code or text file only when an agent there handed it over, or a document you have open from there links to it under that same folder rule, and it asks you first when the link leads to a hidden file or into a hidden folder. It resolves every path, links included, and refuses anything that ends up outside its folder. It cannot write a document, and the protocol has no message that would ask it to.

It can pass a request on. When you choose Explain, Review, or Change on a document from that machine, the app asks the host which Pi sessions there have the document's folder in their project, and sends the request to the one you choose. The host finds sessions the way the app does on your Mac: only your own, registered by Sidelit's Pi extension in a private folder of yours, never through a link, and only one whose project holds a document it serves. It writes the request as one line to that session's socket, waits for Pi's receipt, and keeps nothing about it: no copy, no list, no log, and nothing on its standard error. The request names the document by its path on that machine and carries no unsaved changes, since you cannot edit it. Pi may then change files there, as it would for a request about a document on your Mac; the app lists the documents open from that machine that changed during the request, which may have changed for another reason. `sidelit-host setup` installs the Pi extension in Pi's agent folder there (`PI_CODING_AGENT_DIR`, or `~/.pi/agent`) when it exists, and keeps one you changed.

A document there has the name `remote://MACHINE/PATH`. The app refuses that name in every command that touches your Mac's disk, so a remote document cannot be saved, checkpointed, or given a saved baseline. You can read it, search it, copy from it, and use **Save As…** to keep a copy on your Mac.

If the connection drops, the page stays, the footer says Sidelit is showing what it last read, and the app keeps trying. When it reconnects, each open document catches up.

### An agent on the other machine hands over a document

With Sidelit connected:

```mermaid
sequenceDiagram
    participant A as Agent
    participant C as sidelit command
    participant H as sidelit-host
    participant S as Sidelit app on your Mac
    A->>C: sidelit -- report.md
    C->>H: Open this path (private socket)
    H->>S: openRequest
    S-->>H: Queued
    H-->>C: Queued
    C-->>A: Exit 0, no output
```

With no app connected, or none that answers within 3 seconds:

```mermaid
sequenceDiagram
    participant A as Agent
    participant C as sidelit command
    participant H as sidelit-host
    A->>C: sidelit -- report.md
    C->>H: Open this path (private socket)
    H-->>C: Kept in the list of documents waiting
    C-->>A: Exit 0, one line saying it was kept
```

On that machine `sidelit` is the host's own program under another name. It reaches the running host over a Unix socket only your user can open. A request from the host is also what lets the app read that one document without asking you first: the agent's machine vouched for the path, and you chose to connect to that machine.

The list of documents waiting is the one thing a host keeps. It holds the path, the time, and the walkthrough the agent gave, never the document's text. It keeps the 200 most recent, each file once. Opening or dismissing an entry removes it for every app that connects. With no host running at all, nothing is kept, and the command says so and exits 1.

The skill tells the agent what these answers mean. Queued or kept means the request was delivered or stored. Neither means you have seen the document.

### Where things are kept

On your Mac:

| What | Where |
| --- | --- |
| The app | `/Applications/Sidelit.app` |
| The command | A link to the app, `~/.local/bin/sidelit`, made by **Install Command Line Tool** or by you |
| The Pi extension and skill | `~/Library/Application Support/Sidelit/integrations`, linked from `~/.pi/agent/extensions/sidelit` (or the agent folder you chose), `~/.agents/skills/sidelit`, and `~/.claude/skills/sidelit` |
| The Pi agent folder you chose | `~/Library/Application Support/Sidelit/integrations/pi-agent-folder`, readable only by you, holding that one path |
| Where Rex keeps its `rex` command | `~/Library/Application Support/Sidelit/integrations/rex-folder`, readable only by you, holding that one path. Written when `sidelit` opens something or prints its version in a Rex terminal, never by `doctor` or a dry run, and only when Sidelit would not find that `rex` in the usual places |
| The machines you added over SSH | `~/Library/Application Support/Sidelit/integrations/ssh-machines`, readable only by you, holding at most 16 names as you typed them. Written only after you confirm one in Sidelit's own dialog; never by `doctor` or a dry run |
| Review notes and saved baselines | `~/Library/Application Support/app.sidelit.desktop/review/`, private |
| Recovery data, unless you turn it off | `~/Library/Application Support/app.sidelit.desktop/recovery/`, private, not encrypted |
| The error log | `~/Library/Application Support/app.sidelit.desktop/logs/sidelit.log`, errors only, never document text, names, or paths |

Your documents stay where they are. Sidelit keeps a copy of open documents and their drafts only while recovery is on, which it is unless you turn it off.

On the other machine:

| What | Where |
| --- | --- |
| The host | `~/.local/share/sidelit/host/VERSION/`, linked from `~/.local/bin/sidelit-host` and `~/.local/bin/sidelit` |
| The skill | `~/.local/share/sidelit/integrations` (on a Mac, `~/Library/Application Support/Sidelit/integrations`), linked from `~/.agents/skills/sidelit` and `~/.claude/skills/sidelit` |
| Documents waiting | `~/.local/state/sidelit/waiting.json`, readable only by you |
| The command's socket | `$XDG_RUNTIME_DIR/sidelit/host.sock` (on a Mac, `sidelit-UID/host.sock` in your temporary folder), readable only by you |

The host keeps no log and writes nothing about your documents to its output.

### What Sidelit does not do

- The desktop client opens connections to hosts. For SSH and Rex, each host listens on localhost. Direct tailnet access requires [separate setup](user-guide.md#over-tailscale-for-a-client-that-has-no-rex) on the host.
- It does not run a document's HTML or MDX in the app's own window. A preview runs in an isolated frame with no access to the app or its file commands, and its scripts stay off unless you trust that document.
- It sends document text to one place only: the agent session you chose, when you press Send. Update checks contact GitHub and carry no document text or paths.
- It does not overwrite a file that changed under you, and it does not reload over unsaved edits.
- The host does not write, move, or delete documents.

## Update and remove

**The app** updates itself when you agree: **Sidelit → Check for Updates…**. After an update, when the Pi extension or skill is from the older Sidelit, the footer says so, once for each version, with **Update…**, which opens **Set Up Agents**. Nothing is installed until you choose its button. Then run `/reload` in Pi, so the extension and skill match the app. From a terminal, `sidelit setup --pi --skill` does the same, in the Pi agent folder it remembers. The command line tool needs nothing after an update: it is a link to the app, which the update replaces in place.

**The host** updates when you run the install line again. The new version is installed beside the old one and the links switch to it. A host that is already running stays on the old version until it stops; end it with `sidelit-host stop`, and Sidelit starts the new one when it reconnects. Finish any pending reviews before stopping a host. For remote PDFs, upgrade both the app and the running host to 1.1.0 or later.

To remove the host and its skill from a machine:

```sh
rm -r ~/.local/share/sidelit/host
rm ~/.local/bin/sidelit-host ~/.local/bin/sidelit
rm ~/.agents/skills/sidelit ~/.claude/skills/sidelit
```

Remove the skill links only if `sidelit-host doctor` said `current` for them before you removed the host. Otherwise they are yours.

To remove the app, quit it and delete it from Applications, with the `~/.local/bin/sidelit` link and the two `Application Support` folders in the table above.

## When something is wrong

| What you see | What to do |
| --- | --- |
| `sidelit: command not found` on the Mac | Step 2. **Sidelit → Install Command Line Tool…** says whether the link is there; add the line it shows to your shell profile. |
| No Pi session appears in the request panel | Run `/reload` and `/sidelit-status` in Pi, then `sidelit doctor --project .` in the project folder. |
| The dialog says Rex was not found | Run `sidelit --version` in a Rex terminal, then **Try Again**. Rex puts its `rex` command on the PATH of the terminals it opens and nowhere else, so an app started from Finder cannot see it; `sidelit` in a Rex terminal remembers where it is whenever it opens something or prints its version. Sidelit also looks on PATH and in `/opt/homebrew/bin`, `/usr/local/bin`, and `~/.local/bin`. |
| The dialog lists no machines | Choose **Add a Machine over SSH…** or check that Rex is enabled and `rex hosts` lists the machine. |
| The host is not installed, or too old | Run the install line on that machine. If a host was already running there, end it with `sidelit-host stop`: it keeps its old version until then. Then **Try Again**. |
| The host is newer than this Sidelit | **Sidelit → Check for Updates…** |
| Not connected, with a reason | Sidelit retries on its own. `sidelit-host doctor` on that machine says whether a host is running. |
| On the other machine, `sidelit` runs something else | `sidelit-host doctor` names which `sidelit` is first on your PATH. |
| The agent says the document was kept | Sidelit was not connected. Open Sidelit; the footer lists what is waiting. |
| The agent says nothing was opened | No host is running there. It starts when Sidelit connects, so connect once from your Mac. |
| An image in a remote document shows a line of text | The image is outside the document's folder and every folder you allowed, missing, not a PNG, JPEG, GIF, WebP, or SVG image, over 16 MiB, or the host is from before it served images (0.12.1 and earlier). Update the host with the install line and then `sidelit-host stop` there, or move the image beside the document. |

For more: the [user guide](user-guide.md) has every feature, [Safety](safety.md) has the rules for your files, [Requests](requests.md) has Pi in detail, and [the host protocol](host-protocol.md) has every message between the app and the host.
