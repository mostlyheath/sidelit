# Getting started with Sidelit

[Overview](../README.md) · [Install, and how it works](install-and-how-it-works.md) · [User guide](user-guide.md)

Read a paper in its original PDF layout or open a Markdown report with equations, diagrams and code. You can read offline, leave private notes and edit Markdown. If you work with an agent, it can bring you to a passage and receive your reply.

This guide has four parts. Each one works without the next, so stop wherever you have what you need.

| Part | You get | Time | You need |
| --- | --- | --- | --- |
| [1. Read a document](#1-read-a-document) | The app, reading and editing files on your Mac | 2 minutes | An Apple Silicon Mac with macOS 15 or later |
| [2. Have an agent show you something](#2-have-an-agent-show-you-something) | Agents open documents for you, at a passage, with notes | 5 minutes | Pi, Claude Code, or Codex on your Mac |
| [3. Answer back](#3-answer-back) | Select a passage and send Explain, Review, or Change to your agent | 5 minutes | Pi |
| [4. Read documents on another machine](#4-read-documents-on-another-machine) | Markdown and PDFs from a Linux server or another Apple Silicon Mac | 10 minutes | SSH or Rex |

## 1. Read a document

1. Download the `.dmg` from the [latest release](https://github.com/mostlyheath/sidelit/releases/latest).
2. Open it and drag **Sidelit** into **Applications**.
3. Open Sidelit and choose **Open a document**. Pick a Markdown file or a PDF up to 64 MiB.

For Markdown, open **Aa** to try a different typeface or line length. Use **… → Edit** to edit the page or **… → Source** to work with the Markdown text. Choose **… → Read** to return.

For a PDF, scroll to turn pages. After following an internal link, choose **Back to page** to return to your place. See [Reading a PDF](user-guide.md#read-an-original-pdf) for search, zoom and single-page mode.

Select text to leave a highlight or a private note. These stay on your Mac, separate from the file. Use **Library** to switch documents. Closing the last tab brings you Home.

Three keys are worth knowing now:

| Key | Does |
| --- | --- |
| ⌘K | Opens the palette: every action in the menus, by name. An action that does not apply says why. |
| ⌘P | Opens a document in the open folder by its file name. |
| ⌘F | Finds text in the page. |

Nothing is written to your file until you press **Save**. Before every save, Sidelit reads the file again and stops if it changed, so it never overwrites something it has not shown you.

Two more things to know:

- **Unsaved work comes back.** If Sidelit or your Mac stops unexpectedly, the next launch offers your tabs and drafts again. This is on from the start; **File → Session & Recovery…** turns it off.
- **A page can leave Sidelit.** **File → Export as HTML…** saves the page as you see it in one file that opens in any browser, with its diagrams, math, and pictures inside. **File → Print…** prints it, or saves a PDF from the print dialog.

**You are done with this part when** a Markdown file of yours shows as a page.

## 2. Have an agent show you something

Two things make this work: the `sidelit` command, which opens a document in the app, and the agent skill, which teaches an agent to use it.

1. Choose **Sidelit → Install Command Line Tool…**, then **Install**. This links `sidelit` into `~/.local/bin`. It never uses sudo and never edits your shell profile.
2. Open a new terminal and run `sidelit --version`. If the shell says `command not found`, go back to the dialog, copy the one line it shows, and add it to your shell profile.
3. Choose **Tools → Set Up Agents…**, then **Install**. This installs the skill for Codex and Pi, the skill for Claude Code if you use it, and the Pi extension that part 3 needs. Anything of your own in those places is kept.
4. Start a new session in your agent, so that it loads the skill. In Pi, `/reload` does the same.

Now ask your agent for something to read. For example:

> Write a one-page plan for adding rate limiting to this service, in `plan.md`. Then open it in Sidelit and walk me through the three decisions I need to make.

The agent writes the file and runs something like this:

```sh
sidelit --find 'Token bucket or sliding window' --note 'Decision 1: this sets the burst behavior' \
        --find 'Where the counters live' --note 'Decision 2: Redis adds a dependency' \
        -- plan.md
```

Sidelit opens `plan.md` at the first passage, with the note beside it and a bar to step through the rest. You can run the same command yourself. If Sidelit is already open and you are working in another app, Sidelit stays where it is: the document opens in a tab and macOS shows a notification that it is ready. The first time, macOS asks whether Sidelit may send them; if you say no, Sidelit comes forward instead.

Leave the document open and ask the agent to revise it. When the file changes on disk, the page updates and the changed passages are marked. A bar at the bottom counts them and steps through them. **Mark reviewed** clears the marks; it does not change the file.

A few things an agent can open for you:

| The agent runs | You see |
| --- | --- |
| `sidelit -- report.md` | The report as a page |
| `sidelit --find 'text' --note 'why' -- report.md` | The report, at that passage, with the note |
| `sidelit --find 'fn main' -- src/main.rs` | A code file, read only, at that line |
| `sidelit -- docs/` | The folder, in the sidebar |

**You are done with this part when** your agent opens a document it wrote, at a passage it chose.

### Approve plans in Sidelit

An agent can also wait for your verdict on what it wrote. Two agents do it by themselves, on one Mac, in any terminal:

- **Claude Code.** In **Tools → Set Up Agents…**, under **Claude Code plans**, choose **Turn On**. It stays off until you do. Start a new Claude Code session, put it in plan mode (Shift+Tab), and ask for a plan. When Claude Code asks you to approve it, the plan opens in Sidelit with a bar: **Approve** lets Claude Code go ahead, **Send back with notes** sends your notes on passages so it revises the plan, and **Dismiss** leaves the question to Claude Code's own prompt in the terminal.
- **Pi.** The extension that step 3 installed gives Pi a `sidelit_review` tool. Ask Pi: "write the plan to plan.md and get my verdict in Sidelit".

Any other agent can run `sidelit review -- plan.md`, which the skill teaches.

## 3. Answer back

This part needs [Pi](https://pi.dev), or Claude Code with requests turned on. Sidelit sends requests to a Pi session that is already running. For Claude Code in any terminal on your Mac, choose **Tools → Set Up Agents…** and, under **Claude Code requests**, **Turn On**, then start a new Claude Code session in the folder that holds your document; it appears in the picker as **Claude Code · Claude Code hook**, and nothing is typed into its terminal. Saved notes can go to it the same way, as one batch from **Notes**. Sidelit types into a terminal only to send a request you chose to Claude Code or Codex in a Rex pane, and only while that agent is idle with nothing typed; it never types into Pi, and setup never types into a terminal. (See [The Rex pane route](requests.md#the-rex-pane-route-claude-code-and-codex).)

1. In the Pi session for your project, run `/reload`, then `/sidelit-status`. The second one says whether the extension from step 3 above is loaded.
2. In Sidelit, select a passage in a document from that project.
3. Choose one of the three requests that appear:

| Request | Asks the agent to |
| --- | --- |
| **Explain** | Answer a question about the passage |
| **Review** | Report problems and suggestions |
| **Change** | Edit the file, following your instruction |

4. Choose where the request goes (one session that can take it is already chosen), write your instruction, and press **Send to Pi** (⌘Return). The button names what you chose.

For Explain and Review, Pi's answer shows under the request in Sidelit when its turn ends, and in Pi as always. For Change, Pi edits the file, and Sidelit marks what changed, as in part 2. The request shows where it stands: queued, received, Pi is working on it, and then **Turn ended, not checked**. Sidelit tells you that Pi finished. It does not judge whether Pi did what you asked; you do, by reading the marked changes.

If no session appears in the list, run `sidelit doctor --project .` in the project folder. It says what is installed and which sessions Sidelit can reach.

**If your Pi keeps its files somewhere other than `~/.pi/agent`**, which some tools that wrap Pi do: in **Set Up Agents**, choose **Choose Another Folder…** and pick that agent folder before you install. Sidelit remembers it.

**You are done with this part when** a Change request you sent from Sidelit comes back as marked changes in the page.

## 4. Read documents on another machine

Install a Sidelit host on each Linux server or Apple Silicon Mac that holds your documents. One app can connect to several hosts. For SSH, check that `ssh myserver` works in Terminal without prompting. If you use [Rex](https://www.superlogical.com/rex), choose a machine it already lists.

1. **On the server**, as your own user, run:

   ```sh
   curl -fsSL https://github.com/mostlyheath/sidelit/releases/latest/download/install-host.sh | sh
   ```

   It installs the host and a `sidelit` command in `~/.local/bin`, and the agent skill for the agents it finds there. It never uses sudo. You do not start the host; the app does, in the background, so no tab for it appears in Rex. It keeps running after you disconnect, so it can keep documents an agent hands over while your Mac is away.

2. **On your Mac**, choose **File → Open on Another Machine…**, then **Add a Machine over SSH…**, and type the name you give `ssh`, such as `me@myserver`. Sidelit asks once, naming it and what it will run (`ssh me@myserver`, to start and reach the Sidelit host there). A port, a key file, or a jump host belongs in your `~/.ssh/config`, under a name of your own. Sidelit never types a password or a passphrase and never answers ssh's question about a host key, so ssh must work in a terminal without being asked: load your key into the ssh agent (`ssh-add`), or run `ssh myserver` once in a terminal and answer it, then try again. Your `~/.ssh/config` applies (aliases, keys, jump hosts), and the server must allow TCP forwarding, which it does unless its owner turned it off.
3. Choose a folder or a document. The first connection takes a few seconds. macOS asks you to confirm the machine and the path the first time.

The document opens in a tab that says **on** and the server's name. It is read only. It updates when the file changes there, with the changes marked.

Now an agent on the server can hand you a document the same way as in part 2:

```sh
sidelit --find 'the number that matters' --note 'Compare with last week' -- report.md
```

It opens on your Mac. If your Mac is asleep or Sidelit is closed, the server keeps the request, and the next time Sidelit connects, the footer says how many documents are waiting. Nothing opens by itself.

To send an original PDF, run `sidelit -- paper.pdf` on that machine. If another document is open, select the new tab. The [app and running host](user-guide.md#send-an-original-pdf) both need PDF support. Highlights, bookmarks and private notes on remote documents last until you close the tab.

The host also serves images named in Markdown, and code and text files handed over or linked from the report’s folder or below it. Sidelit reads these files without writing to them.

Explain, Review, and Change go to a Pi session of yours on that machine whose project holds the document, through the host, once Pi there has Sidelit's extension (`sidelit-host setup` installs it; then run `/reload` in Pi). Pi may then change files there, as it would for a request about a document on your Mac. They can go to Claude Code there too, in any terminal, once you run `sidelit-host setup --claude-requests` on that machine yourself (it is off until you do, and Sidelit on your Mac never turns it on there) and start a new Claude Code session there in the folder that holds the document; it appears in the picker as **Claude Code on MACHINE · Claude Code hook**. Editing and Notes are for documents on your Mac, and requests go only about Markdown.

**You are done with this part when** an agent on the server runs `sidelit -- report.md` and the report opens on your Mac.

## Keeping it current

- **The app** checks for updates when it starts and once a day, and asks before it installs one.
- **The skill and the Pi extension** come from the app. After an update, if they are from the older version, the footer says so with **Update…**. Choose it, then run `/reload` in Pi. If you turned on Claude Code's plan hook and Sidelit has moved since, the footer says so too, and **Update** points the hook at this copy.
- **The host** on a server updates when you run its install line again. Then end the running one with `sidelit-host stop` (or close its `sidelit-host` tab, if an older Sidelit started it in one); the app starts the new one in the background when it reconnects.

## When something does not work

| You see | Do this |
| --- | --- |
| `sidelit: command not found` | **Sidelit → Install Command Line Tool…** says whether the link is there, and shows the line to add to your shell profile. |
| The agent does not know about Sidelit | Start a new agent session after **Set Up Agents**. In Pi, `/skill:sidelit` shows whether the skill loaded. |
| No Pi session to send to | `/reload` and `/sidelit-status` in Pi, then `sidelit doctor --project .` |
| The other machine is not in the list | Choose **Add a Machine over SSH…** in the dialog. If you use Rex, `rex hosts` must show the machine; if the dialog says it could not find Rex, run `sidelit --version` in a Rex terminal, then **Try Again**. |
| It says Sidelit never types a password or passphrase, or never answers SSH's question about a host key | Run `ssh myserver` in a terminal once and answer what it asks, or load your key into the ssh agent with `ssh-add`. Then **Try Again**. |
| It says the SSH server does not allow forwarding | That is the server's setting (`AllowTcpForwarding`), which is on by default; its owner has to allow it. |
| It says it could not reach the machine over SSH | Check that `ssh myserver` works in a terminal. Sidelit uses your own `~/.ssh/config`, so a name that works there works here. |
| The dialog says the host is missing or too old | Run the install line on that machine. If a host was already running there, end it with `sidelit-host stop`: it keeps its old version until then. Then **Try Again**. |
| The agent on the server says the document was kept | Sidelit was not connected. Open Sidelit; the footer lists what is waiting. |

## Where to go next

- [Install, and how it works](install-and-how-it-works.md): every step with a way to check it, what each piece does, where it keeps things, and what it never does.
- [User guide](user-guide.md): every feature.
- [Menus and keys](shortcuts.md).
- [Safety](safety.md): the rules Sidelit follows with your files.
