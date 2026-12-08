# Install, command line, and agent skill

[Guide](user-guide.md) · [Overview](../README.md)

The details of installing Sidelit, running it from a terminal, and adding the agent skill. For every piece in order, the other machine included, start with [Install Sidelit, and how it works](install-and-how-it-works.md).

## Download and install

[Download the latest macOS release](https://github.com/mostlyheath/sidelit/releases/latest)

1. Download the `.dmg` under Assets, not the source-code archive. Downloads are public; no GitHub account is needed.
2. Open the DMG and drag Sidelit into Applications.
3. Eject the disk image, then open Sidelit from Applications.

No Node, pnpm, Rust, or terminal command is needed. Sidelit is for Apple Silicon Macs only and requires macOS 15 or later. Intel Macs are not supported; the last release with an Intel binary was 0.10.3, which was built but never run on Intel hardware.

Releases after 0.10.1 are signed with a Developer ID and notarized by Apple, so they open without a warning. 0.10.1 and earlier are ad-hoc signed: if macOS blocks the first launch of one of those, use System Settings → Privacy & Security → Open Anyway for Sidelit, only if you trust this download. Do not disable Gatekeeper.

Upgrading from 0.1.0: install the new DMG once. Save your work and quit Sidelit before replacing it.

From 0.1.1, Sidelit checks for updates on startup and once a day while open. Use Install & Restart when an update is offered, or Sidelit → Check for Updates…. Installation uses the normal Save/Discard/Cancel prompts, checks live drafts, and flushes enabled recovery before it starts. If a draft, request, or note changes while the update downloads, Sidelit installs it but does not restart, and says so: the update applies the next time Sidelit opens. Failed updates keep drafts in memory. Nothing installs or restarts without your confirmation.

Update archives must have a valid signature from Sidelit's release key, bound to the advertised version. Checks and downloads use HTTPS. Only update requests contact GitHub; they do not send document text or paths. Offline editing still works, and failed background checks stay quiet. Your Markdown files remain separate from the app. Session & Recovery is on unless you turn it off, so tabs and drafts can come back after a crash.

For maintainers, [RELEASING.md](../RELEASING.md) explains the GitHub build and release workflow.


## Install the command on PATH

Copy `Sidelit.app` to `/Applications`, open it, and choose **Sidelit → Install Command Line Tool…**. It links `~/.local/bin/sidelit` to the app, never with sudo and never by changing your shell profile. It replaces only a link to another Sidelit app, after naming it, and keeps anything else there. If a new terminal cannot find `sidelit`, add the line the dialog shows, `export PATH="$HOME/.local/bin:$PATH"`, to your shell profile.

Or, from a terminal:

```sh
mkdir -p "$HOME/.local/bin"
ln -s /Applications/Sidelit.app/Contents/MacOS/sidelit "$HOME/.local/bin/sidelit"
export PATH="$HOME/.local/bin:$PATH"
```

Add the export to your shell profile. If a `sidelit` command already exists, inspect it before replacing it.

```sh
sidelit path/to/file.md
sidelit path/to/folder
sidelit --source 'notes/研究 notes.md'
sidelit --find 'some text' notes/plan.md
sidelit --find 'one passage' --note 'Why this matters' --find 'another' notes/plan.md
sidelit --then --find 'a third' --note 'And here' notes/other.md
sidelit --find 'fn main' -- src/main.rs
sidelit config.yaml
sidelit --help
sidelit --version
```

PATH is a Markdown, HTML, or MDX file, a folder, or any other UTF-8 text file, such as code or configuration, which opens read only in Source. Relative paths use the caller's working directory. Each call accepts one path. Use `--` before a name that starts with a dash. Invalid paths, and files that are not UTF-8 or are over 16 MiB, return a nonzero status and a useful error.

The Rust executable validates the request, launches a detached GUI process when needed, and waits for a handoff receipt (up to 15 seconds). It returns after the running instance has queued the request, not when that window closes. Repeated calls focus the existing tab. Launch Services file-open events also enter the same queue.

## Agent skill

[`skills/sidelit/SKILL.md`](../skills/sidelit/SKILL.md) is the repository-owned agent skill. It covers Markdown/HTML/MDX previews, safe external edits beside unsaved human drafts, development-server limitations, and connecting an existing Pi session. It uses the standard Agent Skills format and needs no extra runtime. The skill and the Pi receiver extension are separate: the skill guides the agent; the extension enables delivery.

From this checkout, install it in the shared skill directory:

```sh
mkdir -p "$HOME/.agents/skills"
ln -s "$PWD/skills/sidelit" "$HOME/.agents/skills/sidelit"
```

Do not replace an existing skill without checking it. Agents that use a separate skills directory can link the same folder there. Restart the agent or reload its skills; in Pi, use `/reload`, then `/skill:sidelit`.
