# Developing Sidelit

[Overview](../README.md) · [User guide](user-guide.md) · [Release process](../RELEASING.md)

Run the commands below from the repository root. These instructions are for building Sidelit, not for installing the released app.

## Develop on macOS

Build-tool requirements:

- An Apple Silicon Mac with macOS 15 or later. Sidelit has no Intel build.
- Xcode Command Line Tools: `xcode-select --install`. A current Xcode also works.
- Stable Rust from [rustup](https://rustup.rs/), with the host target installed.
- Node 22.12+ (or a newer supported release) and pnpm 10.33.2. Install pnpm with your preferred package manager.

```sh
pnpm install --frozen-lockfile
pnpm desktop
```

This starts Vite and Tauri. Keep the terminal running. A browser opened at the Vite URL is **not** the desktop app and cannot access the filesystem.

From another terminal, while development is running:

```sh
./scripts/sidelit-dev samples/Welcome.md
./scripts/sidelit-dev --source samples/Research.markdown
```

The development launcher needs the Vite server. It is not the packaged launcher. Quit the release app before development: both use the same application identifier.

## Build and launch without Node

```sh
pnpm tauri build
./scripts/sidelit samples/Welcome.md
```

The native Apple Silicon build is here:

```text
src-tauri/target/release/bundle/macos/Sidelit.app
src-tauri/target/release/bundle/dmg/
```

The DMG filename includes the app version and target architecture.

You can also open this app in Finder. The bundle contains all frontend assets and Monaco workers. It does not need Vite, Node, or a network connection.

For an explicit Apple Silicon target:

```sh
rustup target add aarch64-apple-darwin
pnpm tauri build --target aarch64-apple-darwin
```

That build goes under `src-tauri/target/aarch64-apple-darwin/release/bundle/`. Releases are built for Apple Silicon only. Local builds keep the default ad-hoc signature (`-`). Release builds are Developer ID signed and notarized on the release Mac; see [RELEASING.md](../RELEASING.md).

## Linux

The code uses portable Rust filesystem and notify APIs. Install Tauri's current [Linux prerequisites](https://v2.tauri.app/start/prerequisites/#linux), including WebKitGTK 4.1, GTK 3, a C toolchain, and librsvg. On Ubuntu or Debian:

```sh
sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev libsoup-3.0-dev \
  libayatana-appindicator3-dev librsvg2-dev libssl-dev libxdo-dev \
  build-essential curl wget file
```

Without them, `cargo check` and `cargo test` fail in `glib-sys` before any Sidelit code compiles. With them, Rust format, clippy, and tests pass on Ubuntu 26.04.

A headless host needs the same packages to compile, but cannot run the app. Run `pnpm check`, `pnpm test`, and the `cargo` commands there; `pnpm desktop`, `desktop-test` bundles, and `scripts/desktop-smoke.py` need a Mac.

The Sidelit host in `host/` needs none of these packages: it has no Tauri, GTK, or WebKit, and builds and tests on any Linux machine, or a Mac, with stable Rust alone. Its tests drive the real binary over real sockets in temporary folders. For a static binary:

```sh
rustup target add x86_64-unknown-linux-musl
cargo build --release --locked --manifest-path host/Cargo.toml --target x86_64-unknown-linux-musl
```

For arm64, `rustup target add aarch64-unknown-linux-musl`, then the same build with `--target aarch64-unknown-linux-musl` and `CARGO_TARGET_AARCH64_UNKNOWN_LINUX_MUSL_LINKER=rust-lld`, links on an x86_64 machine.

To try it by hand, run `host/target/debug/sidelit-host serve --root DIR --listen 127.0.0.1:0`; it prints its port and token, and speaks the protocol in [host-protocol.md](host-protocol.md) to anything that connects with that token. A link to the binary named `sidelit` is the command agents run.

`sidelit-host setup` installs the agent skill in `~/.agents/skills/sidelit` (Codex and Pi) and, when `~/.claude` exists, links the same package at `~/.claude/skills/sidelit` (Claude Code), with the app's own rules, and `sidelit-host doctor` reports what is in place; both work in any `HOME`, so try them with `HOME` set to an empty folder.

`scripts/install-host.sh` is the one-command install a release publishes ([user guide](user-guide.md#read-documents-on-another-machine)). It downloads from `https://github.com/mostlyheath/sidelit/releases`; set `SIDELIT_HOST_BASE_URL` to another address with the same layout (`latest/download/FILE` and `download/vVERSION/FILE`) for a mirror or a test. Its tests run it under dash and bash, and busybox sh where present, against stand-in releases served from a temporary folder, each in an empty home folder:

```sh
python3 scripts/test-install-host.py
python3 scripts/test-install-host.py --binary host/target/x86_64-unknown-linux-musl/release/sidelit-host
shellcheck --shell=sh scripts/install-host.sh
```

With `--binary`, one more case installs that real binary and checks that its setup installed the skill. CI runs all three on Linux x86_64, and the two tests on Linux arm64 and on an Apple Silicon Mac (`.github/workflows/host-build.yml`).

On a Linux desktop, run `pnpm desktop`, or package with `pnpm tauri build --bundles deb,appimage` instead of the macOS `app,dmg` targets. The Linux app itself and its desktop integration have **not** been verified.

## Architecture

- **Rust:** `updates.rs` checks signed releases and installs only the offered version after frontend close approval. `files.rs` handles bounded reads and atomic saves. `service.rs` owns grants, open-file watches, native dialogs, images, and the request queue. `search.rs` bounds workspace search; `recovery.rs` validates and stores private checkpoints. `cli.rs` parses requests. `main.rs` registers single-instance first and handles lifecycle/native events.
- **React:** `documents.ts` is the authoritative buffer state. It rejects stale reads and keeps save acknowledgments separate from current edits. `closing.ts` checks live revisions; `recovery.ts` coalesces checkpoint writes. `App.tsx` connects these to tabs, navigation, and conflict actions. Markdown safety parsing runs when entering Rendered, not on routine application renders or Source typing.
- **Editors:** `Rich.tsx` publishes synchronous document transactions. `Source.tsx` owns stable file-URI Monaco models and local worker setup. Models/listeners are released when tabs close. Both retain cursor/scroll state where practical.
- **Preview:** `formats.ts` classifies documents; `preview-html.ts` resolves assets and applies CSP, `mdx.ts` compiles without execution, and `preview-runtime.tsx` is built as an iframe-only bundle. `preview.rs` serves bounded in-memory publications. `Preview.tsx` owns viewport/trust/bridge lifecycle. `inspection.ts` bounds and validates context; `extensions/preview-bridge/` is shared with development pages.
- **Feedback:** `SelectionActions.tsx` offers Explain/Review/Change (the `edit` intent); `selection-dom.ts` reattaches verified selections. `App.tsx` retains a versioned draft snapshot; `FeedbackComposer.tsx` composes requests. `requests.ts` keeps bounded delivery attempts, polls receipts independently of the composer, and keeps the history across a restart through `history.rs` (`request-history.ts`); `RequestsPanel.tsx` shows the current document's history. `agents.rs` matches project-aware Rex/Pi targets and delivers JSONL over a user-only Unix socket. `extensions/pi-sidelit/` uses Pi's native `sendUserMessage` and follow-up delivery for busy sessions.
- **Sidelit host:** `host/` builds `sidelit-host`, the headless process that serves a machine's documents, which is also that machine's `sidelit` command when started under that name. It shares `files.rs` and `cli.rs` with the app through `#[path]`. `paths.rs` resolves every path inside the root and reads beneath the held root without following links; `protocol.rs` serves the newline-delimited JSON messages and hands requests from the command to the most recently connected app; `watch.rs` watches each document's folder and reports changes by hash; `local.rs` owns the private Unix socket the command uses. `setup.rs` is `sidelit-host setup` and `doctor`; its install rules are copied from `integrations.rs`, and a test holds them identical. See [host-protocol.md](host-protocol.md).
- **Remote documents:** `remote/` in the app reaches a Sidelit host on another machine through the `rex` command. See [Documents on another machine](#documents-on-another-machine).
- **Setup:** `integrations.rs` installs embedded, versioned Pi/skill resources without a checkout or package manager. Doctor uses a read-only socket ping and build registrations; it distinguishes installation from a loaded receiver.

### Documents on another machine

`src-tauri/src/remote/` reads documents through the Sidelit host on a machine Rex lists. These are the commands and events the window uses; **In the window**, below, says what it does with them.

**How a remote document is named.** `remote://MACHINE/ABSOLUTE/PATH`, such as `remote://arthur/home/me/notes.md`: the machine's Rex label, then the canonical path the host returned. The stores key documents by this string as they key local ones by path. No local absolute path can equal it, so every local filesystem command refuses it (`files::identity` takes only absolute paths), and every remote command refuses anything else. The parent of a remote identity, cut at the last `/`, is the identity of its folder. A path in one is UTF-8, absolute, at most 4096 bytes, with no empty, `.`, or `..` part; a label is 1 to 64 letters, digits, `-`, `_`, or `.`, starting with a letter or digit, or, for a machine added over SSH, that after an optional `USER@` (`machine_ok` in `remote/mod.rs`, `labelOk` in `src/remote-id.ts`). Labels Rex lists that are not the first are left out.

**What Rust lets the window read.** Every command but `remote_disconnect` reads `rex hosts --json` again and refuses a machine it does not list. A document may be opened when its host sent an `openRequest` for it, or when the person confirmed it in the native dialog `remote_choose` shows, which names the machine and the path the host resolved it to. That is Markdown; a code or other text file has a narrower rule of its own, under **Code and text files**. A folder confirmed there may be listed, and every document and folder in it opened. Grants last until the app quits and are checked twice: on the path asked for, and on the canonical path the host answers with, so a link inside a granted folder does not lead out of it. Opening a document does not grant its folder, unlike a local one. Grants belong to the host a label reached: when a reconnect finds a host with another machine name or root, the label's grants, open documents, and watches are dropped, and a confirmation asked of one host is not granted on another. Nothing is ever written to a document on another machine; the protocol has no message for it. The one thing sent there to act on is a request to Pi, below.

**Commands** (in `src/api.ts`):

| Command | Answer |
| --- | --- |
| `remote_machines()` | `{rex, machines: RemoteStatus[]}`; `rex` is false when the command was not found |
| `remote_status()` | `RemoteStatus[]` for each machine connected this run |
| `remote_connect(machine)` | `RemoteStatus`; starts connecting and returns at once |
| `remote_disconnect(machine)` | Stops the link and its forward |
| `remote_root(machine)` | The identity of the folder the host serves |
| `remote_choose(id, folder)` | The identity granted, or `null` when the person declined |
| `remote_open(id)` | `{path, parent, snapshot}`, as `open_document` |
| `remote_read(id, ifHash?)` | A snapshot, or `null` when the hash is still `ifHash` |
| `remote_image(document, reference)` | `{url, size}`, as `image_data`; see **Images** |
| `remote_linked(document, reference)` | The identity of the code or text file granted, for `remote_open`, or `null` when the person said no to a hidden one; see **Code and text files** |
| `remote_list(id)` | `{path, entries: [{path, name, directory}], truncated}` |
| `remote_watch(id, ifHash?)`, `remote_unwatch(id)`, `remote_close(id)` | Nothing |
| `remote_waiting()` | `[{machine, entries: WaitingEntry[]}]`: each connected machine's documents waiting, when it has any |
| `remote_take(machine, entry)` | The identity it opened; see **Documents waiting** |
| `remote_dismiss(machine, entries)` | How many of the entries named were still on the list |
| `remote_agent_targets(id)` | `AgentTarget[]` with `machine`: the Pi sessions there whose project holds an open document; see **Requests to Pi** |
| `remote_send(machine, session, message)` | A `DeliveryAck`, as `send_feedback` |
| `remote_feedback_status(machine, session, id)` | A `DeliveryAck`, as `feedback_status` |
| `remote_request_changes(id)`, `remote_request_baseline(id, path)` | As `request_changes` and `request_baseline`, for the documents open from that machine |

`RemoteStatus` is `{machine, state}` with `state` one of `connecting`, `connected` (with the host's `version`, and `claudeRequests`, whether it listed that capability in `hello`), `notConnected` (with a plain `reason`), `notInstalled`, `tooOld`, and `tooNew` (each with the host's `version` when known). No state, event, or error carries a path or document text.

**Events:** `remote-state` (a `RemoteStatus`), `remote-changed` (`{id}`, for a watched document; read it again), `remote-waiting` (`{machine, entries}`, a machine's list of documents waiting, empty when it emptied, the machine disconnected, or its host keeps none; `away: true` when it is empty because the machine disconnected; an ask for the list that fails or times out while the link is up sends nothing, and the list told last stands), and `open-requests`, as for the command line. A request from a host carries `machine`, and its `path` is a remote identity; the host is told it was queued only once it is in the same queue `ready` drains. At most 64 wait there.

**Documents waiting.** When an agent there runs `sidelit` and no app takes the request (none connected, or none answered in 3 seconds), the host keeps it in a list that outlives it ([What a host keeps](host-protocol.md#what-a-host-keeps)). A link asks the host for that list (`waiting`) after each `hello`, before it reports `connected`, and again after each `waitingChanged`, on a thread of its own and in order; it tells the window only while the connection it asked on is still the current one, and tells it the list is empty when the connection ends. A `WaitingEntry` is `{id, path, at, walk}`: the host's id for the entry, the document's remote identity, when the host kept it (seconds since 1970 on that machine's clock), and whether it has `--find` stops. It never carries text, stops, or notes. Listing grants nothing. `remote_take` asks the host to `take` the entry, which removes it for every client and returns it with its stops, then grants the document and queues the request exactly as for an `openRequest`, so the window opens it through `open-requests` like any other. A kept request opens as its own walkthrough: `append` is dropped, since the walkthrough `--then` meant to extend is gone. If the queue is full the entry is gone from the list and the error says so. An entry another client took first is refused with a sentence, not opened. A host without these messages answers `unknown_op`, which is no list, said nowhere. Errors name no document, so nothing about one reaches the error log or Copy Diagnostics.

**Images.** `remote_image` resolves a Markdown or HTML image reference against an open remote document as `local_asset` resolves one against a local document: as a `file:` URL, so a web address, `//machine/…`, or any other scheme is refused, and a query or fragment is dropped. The grant rule is an assumption the owner has not confirmed: the document must be open, and the image must be in the document's own folder or below it, or in a folder the person allowed in `remote_choose`. Anything that climbs out of both is refused, checked on the path asked for and again on the canonical path the host answers with, so a link there does not lead out. The host's `image` answer carries the bytes in base64; Rust bounds them at 16 MiB before and after decoding, and does not use the host's `type`: an SVG must pass `svg::check`, and any other image is typed by its first bytes (PNG, JPEG, GIF, WebP) or refused. Images are not watched. The window reads them again when it reads their document again (a change there, a reconnect, or Refresh), and keeps an image it drew when a later read fails. On any failure, a host too old to know `image` included, it shows the line `Image on MACHINE: description`.

**Code and text files.** A file there that is not Markdown, HTML, or MDX is granted only by itself, never by its folder (`Grants::readable`): by an `openRequest` or a `take` from a host that lists `textFiles` in its `hello` (`link.rs` keeps whether the connected host does, and lists the capability in the app's own `hello`; from any other host such a path is refused, as before), or by `remote_linked`. That command takes an open remote Markdown document and a link as written, resolves it as `remote_image` does, drops the fragment, and refuses anything but a code or text name ("Only a link to a code or text file opens this way."). The file must be in the document's folder or below it, or in a folder granted in `remote_choose`, before the host is asked ("That file is outside this document's folder and the folders Sidelit may read on that machine."); the host must list `textFiles` ("The Sidelit host on that machine is too old to open code and text files. Run the install line there again, then sidelit-host stop there; Sidelit starts the new host when it reconnects.", `TEXT_TOO_OLD`, and it is asked nothing; `open`, `read`, `watch`, and the watches `link.rs` arms again on a new connection say and do the same for a code or text file that is already granted or open, through `link::asked`); then the host's `open` answer is checked as any snapshot is (16 MiB, UTF-8 by construction, its hash), and the kind and the folder rule are checked again on the canonical path under the same hold of the grants that records it. `remote_choose` refuses a file that is not Markdown, `remote_list` shows what the host lists (folders and Markdown), and `remote_agent_targets`, `remote_send`, and a review refuse a path that is not Markdown ("Only Markdown on another machine can be sent to Pi there."). The window's copies of the two sentences it says as they are live in `remote-id.ts` (`tests/remote-text.test.ts` holds them to `mod.rs`); any other failure of a link is explained as failures are. A host's `withheld` reads "The Sidelit host on that machine does not serve keys, credentials, or .env files." When a part of the path below every folder that admits it (the document's, or a granted one) begins with `.`, where the link points or where the host says it leads (`hidden_below`), `remote_linked` asks the person in `remote_choose`'s dialog (`confirm`), naming the machine and the canonical path, with nothing held; Cancel returns `null`; after a yes the document, the folder rule, and the host are checked again before the grant. `remote_image` takes a Markdown document only. The window judges a name by ASCII letters alone (`asciiLower` in `formats.ts`), as `files::markdown` does. In the window, a code file whose read is answered with `TEXT_TOO_OLD` keeps its text and is marked in `Machines.older` (the footer says so, with Copy Install Line) until a read succeeds.

**Requests to Pi.** A host that lists `piRequests` in its `hello` passes a request to a Pi session on its machine ([Requests to Pi](host-protocol.md#requests-to-pi)); `link.rs` keeps whether the connected host does. `remote/pi.rs` answers the four commands. `remote_agent_targets` needs an open remote document and asks `piSessions` for its path there; each session comes back as an `AgentTarget` with `machine`, its project as a remote identity, and no Rex pane. `remote_send` takes a request the window built about an open remote document, with no `projectRoot`, no `unsavedChanges`, no URL, Markdown only, and refuses a machine that is not the document's; it captures the documents open from that machine (at most 32, read through the host in 3 seconds, text kept up to 2 MiB each and 32 MiB in all, for 8 requests, in memory only), puts the document's path there in place of its identity, checks it with `agents::validate_note`, and calls `piSend`. A host error code is said in words naming the machine: `extension_older` and `extension_newer` in the words the window knows as nothing sent; `pi_no_answer`, and a connection that ends or times out after the line was written, say the request may have reached Pi, and the window keeps it for Retry with the same ID and payload. A host without these messages (0.12.7 and earlier) is refused before anything is asked: "The Sidelit host on MACHINE is older than this needs. Run the install line there again." `agents::validate_note` refuses a request or note whose document or project is a remote identity, so `send_feedback`, `send_review`, and `store_review` never carry one to a session on this Mac.

**Connecting.** For a machine, the app checks that Rex lists it, and that `rex --server=MACHINE whoami` reaches a server other than this Mac's own. It finds its own session there, labeled exactly `sidelit-link` (`SESSION` in `rex.rs`), or makes one, and runs `sidelit-host listening` in a new pane labelled `sidelit-host-query`, reads that pane with `rex capture`, and closes it. Exit 127 means the host is not installed (it is looked for on the login PATH and in `~/.local/bin`); 2 means a host too old to have `listening`; 1 means none is running, and then the app runs, in a pane labelled `sidelit-host`, `sidelit-host serve --detach --listen 127.0.0.1:0`, and only when that exits 2 (a host from before `--detach`) `exec sidelit-host serve --listen 127.0.0.1:0` in the pane, as before; then it asks again. A host in the background leaves its pane at once (Rex removes a `rex run` pane whose program has ended), and once the host answers, the app closes that pane if it is still there and its program has ended; a pane a host still runs in is never closed, and the app never stops a host; `sidelit-host stop` on the machine stops the one host on its private socket, by the socket peer's process id, never by name. A session labeled `Sidelit`, which earlier versions made and which reads as a project's, is never used or changed, its panes and forwards included; a host still running in a tab there is found by `listening` like any other. Asking the socket owner, not reading a host's pane, means only one host serves each machine and the app always reaches the one the machine's `sidelit` command reaches. The app then runs `rex -v forward new -s SESSION -L 0:localhost:PORT`, learns the port on this Mac from its log line, or from `rex forward ls` if that line is missing, connects, says hello with the token, and refuses a host whose protocols or version do not suit it. Before making a forward it closes, in its own `sidelit-link` session only, the panes of those two labels whose program has ended and forwards Rex calls orphaned.

**Machines over SSH.** `remote_ssh_add(destination)` checks the destination (`ssh::destination_ok`), refuses one Rex lists, one already added, and a seventeenth, asks the person in a native dialog, and only then writes `integrations/ssh-machines`; `remote_ssh_forget(machine)` removes it and ends its link. `remote_machines` lists Rex's machines, then the added ones Rex does not list, with `ssh` (which of them go over SSH) and `shadowed` (added, but Rex lists them, so Rex wins). A link for a label in that file that Rex does not list runs `/usr/bin/ssh` (`ssh.rs`): `ssh -o BatchMode=yes -o ConnectTimeout=10 -o ServerAliveInterval=15 -o ServerAliveCountMax=3 -o ControlMaster=no -o ControlPath=none -o RemoteCommand=none -o ForkAfterAuthentication=no -o ClearAllForwardings=yes -T -- DEST COMMAND` asks (`sidelit-host listening`) and starts (`sidelit-host serve --detach --listen 127.0.0.1:0`), each as an `sh -c` command a login shell of any kind runs the same, and `ssh` with the same options, then `-o ClearAllForwardings=yes -W 127.0.0.1:PORT -- DEST` (`-W` implies it, but a `ClearAllForwardings no` in the person's file would undo that), is the connection: its standard input and output are one end of a `UnixStream::pair()`, the other end being what `link.rs` talks to (`Local::Pipe`, taken once; a reconnect runs the three steps again and makes a new one). `-W` implies `-N`, `-T`, a failure when it cannot forward, and no other forwarding, so the person's own `LocalForward`, `RemoteForward`, and `DynamicForward` for that machine are not used. Nothing is on disk, and when the app goes its end of the pair closes and `ssh` reads end of file. Exit 255 (or an end of file before `hello`, once the child has ended) is `ssh`'s own failure: its standard error, read to 8 KiB, only chooses a host-key sentence, a password-or-passphrase sentence, or a sentence that the server does not allow forwarding (`AllowTcpForwarding`) (all three stop the link until something changes), or a could-not-reach sentence (retried). A host reached another way counts as a new host: `link.rs`'s `host_identity` holds the route beside the machine's name and root, so grants made through Rex are void when the label goes over SSH. A host too old for `--detach` exits 2 and is said to be too old; there is no host in the foreground. A test build with the `desktop-test` feature neither reads nor writes the file. The commands, in a shell with no real `ssh` involved: `cargo test --manifest-path src-tauri/Cargo.toml remote::ssh` (the end-to-end test needs `python3`, for a relay from the stand-in's standard input and output to the host's port); `browser/remote-ssh.spec.ts` is the window.

**Failures.** Without `rex`, `remote_machines` says so and nothing else runs. A host not installed, too old, or too new, a machine Rex no longer lists, and a Rex that reaches this Mac instead stop the link with that state; `remote_connect` tries again. Anything else is `notConnected` with a reason, retried after 1, 2, 4, 8, 16, then every 30 seconds. A link pings every 15 seconds and reconnects when the connection drops or the forward's process ends, says hello again, and arms every watch again with the hash last read, so a change made while it was away is reported at once. Each forward runs under a small `sh` script that stops `rex forward new` with SIGTERM, which removes its forward, when the app closes the script's standard input: on disconnect, and also when the app quits or crashes, since the pipe closes with it. Quitting never waits on any of it.

**In the window.** `src/remote-id.ts` holds the pure parts: identities, the words for each state, links resolved against a remote document, and the remembered machines' key. `src/remote.ts` is the `Machines` store (each machine's state, the remembered labels, and documents whose host was replaced), `src/RemoteDialog.tsx` the dialog, and `RemoteFooter` in `StatusFooter.tsx` the footer line. A remote document is an ordinary entry in `Documents`, read through `remote_read` by the transport in `open-documents.ts`, with these refusals in the code path as well as in `availability.ts`:

- `api.ts` rejects a remote identity in every local command (`onThisMac`) before invoking it, so none reaches Rust, and a local path in `remoteImage`.
- `Documents.edit` ignores one, `save` and `restore` throw; `Rich` is never editable and `Source` is read only for one.
- `sessionSnapshot` in `recovery.ts` and `sync` in `baselines.ts` leave remote documents out; the review baseline lives in memory only.
- `App.tsx` does not open Compare or Check Links for one, and its `disk-changed` handler skips them. It opens the composer, selection actions, and Inspect only once `remote_agent_targets` lists a session for the document (asked when it or its connection changes, on focus, and every 20 seconds); until then `availability.ts` says why. The composer lists that machine's sessions only, offers no Save as note and no unsaved changes, and `Requests` sends through `remote_send` because the target has a `machine`. Save As goes through `save_copy` with no path, so only the native Save dialog chooses where the copy goes.

`remote-changed` and a `remote-state` change to `connected` read the document again with the last hash; a read that fails as not granted marks it unavailable. The labels connected to are kept in localStorage under `remoteMachines`, at most 8, and connected again after startup without waiting. `browser/remote.spec.ts` drives all of it on the mock in `browser/mock.ts`, and fails on any local command called with a remote identity; `browser/remote-pi.spec.ts` drives requests to Pi there (`remote.pi`, `remote.noPi`).

Documents waiting, in the window: `Machines` in `src/remote.ts` holds each machine's list and, in memory only, which entries the notice has already announced. The window asks `remote_waiting` when a machine turns connected and takes `remote-waiting` events. A list marked `away`, or any other state, moves that machine's list aside: the sidebar draws it greyed, not to be chosen, until the machine gives a list again, and the notice does not count it. The status footer's notice (`frame.ts` shows the footer for it, as for an update) counts entries on remembered machines and shows while any has not been seen; Dismiss, Show, and drawing the list in the dialog count as seeing them, so it returns only for new entries. `RemoteDialog.tsx` lists them above the folders, opens one with `remote_take` (the drain then opens it with its walkthrough; `remote_choose` is never asked), and dismisses with `remote_dismiss`, Dismiss All asking first through the app's prompt. While documents wait, the folder list waits for **List the Folders**, so Rust's folder question does not appear over them. `browser/waiting.spec.ts` drives it on the mock (`remote.waiting`, `remote.older`, `setWaiting`).

**Testing.** The tests build the host from `host/` and drive it for real, and drive the Rex side with a stand-in `rex` script handed to the code as the found program, and the SSH side with a stand-in `ssh` script handed to `Ssh::at` the same way (`remote/ssh/tests.rs`; never the real `ssh`). `real_rex_reaches_a_real_machine` is ignored by default; it runs the whole path through the real `rex` against a machine named in `SIDELIT_REMOTE_MACHINE`, and checks that the app removes its empty `sidelit-link` session (it refuses to run when the machine already has one). To test teardown with a private local Rex server and no remote host, run `cargo test --manifest-path src-tauri/Cargo.toml real_rex_only_removes -- --ignored` with `rex` on PATH.

### Requests typed into a Rex pane

`src-tauri/src/panes.rs` lists Claude Code and Codex panes and types requests into them; the rules are in [docs/requests.md](requests.md#the-rex-pane-route-claude-code-and-codex). Commands: `pane_targets(path, projectRoot)` lists the panes whose folder holds a document (a `remote://` path lists that machine's, through `rex --server`) and replaces Rust's last listing for that machine; `pane_send(targetId, message, prompt, again)` checks the message as `send_feedback` and `remote_send` do, checks the prompt against it, and types it into a pane of that listing; `pane_status(targetId, id)` reads the pane's program status for a request typed there; `pane_focus(targetId)` shows the pane in Rex. The Rex calls are `rex ls`, `rex block ls`, and `rex api call` with `com.superlogical.terminal.process`, `program_status`, `modes`, `format`, `blob_read`, and `write` (Enter only), and `block.event` for the paste. `src/requests.ts` routes a target with `route: "pane"` through them; `browser/pane.spec.ts` drives the window on the mock (`panes`, `remote.panes`).

**Testing.** `panes/tests.rs` drives the code through a stand-in `rex` script. `end_to_end_through_real_rex_into_a_stand_in` is ignored by default: it types into a real Rex pane running `scripts/pane-standin.py`, which reports itself as Claude Code, under the name `claude`, and titles its status `pane-standin`; the test types into nothing else. Make a session of your own for it:

```sh
mkdir -p /tmp/pane-e2e && echo '# e2e' > /tmp/pane-e2e/doc.md
rex session new pane-e2e --cwd /tmp/pane-e2e --json -- bash -c 'exec -a claude python3 "$0" "$1"' "$PWD/scripts/pane-standin.py" /tmp/pane-e2e/log
SIDELIT_PANE_E2E_DIR=/tmp/pane-e2e SIDELIT_PANE_E2E_BLOCK=block:… SIDELIT_PANE_E2E_LOG=/tmp/pane-e2e/log \
  cargo test --manifest-path src-tauri/Cargo.toml end_to_end -- --ignored
rex session kill SESSION
```

`end_to_end_through_real_rex_into_a_real_agent`, also ignored, types one request into a real Claude Code or Codex and follows its turn. It spends one small turn of that agent, and asks for the one word ok. Make the pane yourself, in a folder made for it, and wait for the agent's empty prompt:

```sh
mkdir -p /tmp/pane-real && echo '# e2e' > /tmp/pane-real/doc.md
rex session new pane-real --cwd /tmp/pane-real --json -- claude --model haiku
SIDELIT_PANE_REAL_DIR=/tmp/pane-real SIDELIT_PANE_REAL_BLOCK=block:… \
  cargo test --manifest-path src-tauri/Cargo.toml into_a_real_agent -- --ignored --nocapture
rex session kill SESSION
```

With `SIDELIT_PANE_REAL_EXPECT=refused` it types nothing and passes only if the send is refused: run it while the pane shows a question, such as Claude Code's folder-trust question or Codex's update notice, or with something typed in its input.

The first implementation used a packaged editor shell, then connected file navigation, saves, refresh/conflicts, CLI requests, and desktop checks. There were no stack substitutions. Crepe's optional block-image feature is disabled because it stores image size in Markdown alt text. A standard Milkdown image node with a scoped local-image view preserves alt text and titles instead. See the [architecture guide](architecture.md) for source locations, the [safety invariants](safety-invariants.md) for change rules and [VERIFICATION.md](../VERIFICATION.md) for results.

## Checks

```sh
pnpm check
pnpm test
pnpm test:browser
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml
cargo fmt --manifest-path host/Cargo.toml --check
cargo clippy --manifest-path host/Cargo.toml --all-targets --locked -- -D warnings
cargo test --manifest-path host/Cargo.toml --locked
python3 scripts/test-install-host.py
python3 scripts/compat.py
pnpm tauri build
```

### Compatibility with the previous release

`python3 scripts/compat.py [--prev TAG] [--prev-path DIR]` checks this version against the previous release, both ways: saved files, the Pi extension, the preview bridge, and the Sidelit host. It checks out the newest release tag (`vX.Y.Z`) reachable from HEAD (the one before it, when HEAD is that tag) into its own folder under `.compat`, builds it, and removes the checkout at the end. `--prev TAG` names another release. `--prev-path DIR` uses a checkout you made, such as a second worktree of your branch, and leaves it; it is named in the output by what it is (`git describe`), not as a release. That is how to debug the script. The builds go to `.compat/target`, which stays. The job `compat` in CI runs it on every pull request and lists in its summary each part that was skipped.

The saved files are written and read by `src-tauri/src/compat.rs` and `host/src/compat.rs`, which are tests that do nothing unless `SIDELIT_COMPAT_WRITE`, `SIDELIT_COMPAT_READ`, and `SIDELIT_COMPAT_REPORT` are set. A new saved format gets a writer, a reader, and an entry in the reader's list there. Run by hand: `SIDELIT_COMPAT_WRITE=DIR cargo test --manifest-path src-tauri/Cargo.toml compat::`, then the same with `SIDELIT_COMPAT_READ=DIR SIDELIT_COMPAT_REPORT=FILE`. For the host, `XDG_STATE_HOME` must be `DIR/state`.

### Browser suite

`browser/` drives the real frontend, served by Vite, in headless Chromium with Playwright. The Crepe and Monaco editors are real; the Tauri backend is a mock. It runs on Linux and macOS, and in CI on every pull request.

```sh
pnpm exec playwright install chromium   # once, or after a Playwright upgrade
pnpm test:browser                       # flows and views in Deep at 1280 and Light at 720
pnpm test:browser browser/save.spec.ts  # one spec
pnpm test:browser -g "Save Merged"      # tests whose names match
pnpm test:browser --headed              # watch it; needs a display
```

`--headed` and `--ui` need a display, so they do not work on a headless host. There, open the trace a failed test leaves instead: `pnpm exec playwright show-trace test-results/browser/<test>/trace.zip` on a machine with a screen. A failed test keeps its trace and a screenshot under `test-results/browser/`.

The config starts its own Vite server on `127.0.0.1:5187` and builds the preview runtime first. One spec covers each flow: open, read, request, changes, save, conflict.

`browser/mock.ts` is the backend. It installs `window.__TAURI_INTERNALS__` before the app loads, keeps a fake disk, records every command with its arguments and result, can hold a command's reply until the test releases it, and emits watcher events. Its save follows `files::save`: it refuses a stale baseline hash and skips the write when the text is unchanged. `browser/fixtures.ts` starts the app on it for each test and fails a test that threw in the page or invoked a command the mock does not handle. `browser/drift.spec.ts` scans TypeScript and TSX under `src/` for literal `invoke` commands. It fails when a command has neither a handler nor a reason in `NOT_MOCKED`, or when a mock entry goes stale.

Nothing in `src/` or `src-tauri/` knows about the suite. Select by role and accessible name, and by existing class names where there is none.

If another checkout is running the suite on the same host, the two would share one Vite server; give one of them its own port with `BROWSER_PORT=5291 pnpm test:browser`.

#### Checking a view, by machine

`browser/views.spec.ts` makes seven of the eleven checks in "Checking a view" ([Stillwater for apps](https://github.com/mostlyheath/stillwater/blob/main/APPS.md)) on every view in `browser/views/views.ts`, in Stillwater Deep and Stillwater Light, at 1280×800 and at the 720×480 minimum. The other four (blur it, follow the edges, take each effect away, find every color) need eyes; a person makes those on a Mac.

```sh
pnpm test:browser -g "Notes · Deep 1280"   # one view in one setting
pnpm test:views                             # views in Deep at 720 and Light at 1280
```

Every pull request runs each view in Deep at 1280 and Light at 720; `pnpm test:views`, a second CI job, runs the other two. The checks, in `browser/views/checks.ts`, measure what is drawn; `browser/views/probe.ts` is the part that runs in the page. Each returns findings that name the element, what was measured, and what was expected:

- **Text sizes.** Every text in the chrome is drawn at one of the `--text-*` sizes in `src/style.css`, or at `--document-font-size`.
- **Gaps.** Every computed padding, margin, and flex or grid gap in the chrome is on the scale in `tests/space.ts`, which `tests/spacing.test.ts` also uses.
- **Contrast.** Each text in the chrome passes its band from `tests/contrast.ts` (shared with `tests/palette.test.ts`) against the fill it is drawn on, with translucent fills laid over it.
- **Hover and keyboard.** What hovering shows, keyboard focus also shows, and Tab reaches every control.
- **Empty.** A view marked `empty` says one sentence and has at most one primary button.
- **Slow.** A view with `slow` is drawn with a backend answer held; when it arrives, nothing already drawn moves.
- **Left alone.** After ten seconds, only the running mark is animating. This one runs once per view, in Deep at 1280, on Playwright's clock.

"Chrome" is everything but the rendered page, the Source editor's content, and a preview's frame (`NOT_CHROME` in `tests/space.ts`).

To add a view, add an entry to `VIEWS`: a name, the mock config it starts from over `BASE`, and the steps that reach it. Give it `empty` if it is a view with no content, and `slow` if a backend answer fills it. A new backend command needs a handler in `browser/mock.ts`.

`browser/views/known.ts` lists the real violations the checks find today, each with the views it occurs in and why it is there. A finding not on the list fails the test, and so does an entry that no longer occurs in a view and setting it names, so the list cannot go stale: when a fix lands, its entry comes out in the same change. To see every finding without judging them, set `VIEW_CHECKS_RECORD=findings.jsonl`. Do not add an entry to quiet a check that measures the wrong thing; fix the check.

`browser/view-checks.spec.ts` shows each check failing when its rule is broken: it puts a fault into a view (a 13px label, a 7px gap, text too dim, a control shown only on hover, one Tab cannot reach, a second sentence, a late element, a spinning one) and asserts that the check names it.

### Desktop smoke tests

For packaged WKWebView automation, use an isolated test bundle. Run the smoke scripts one at a time; they share WebDriver port 4445. The desktop test deliberately kills and restarts its app to check recovery. Every script except the updater's rejects a running test app. Each stops its own app when it finishes. Stop an app left by an earlier run before trying again. A fresh profile (`fresh_profile` in `scripts/desktop_app.py`) clears only the test bundle's `recovery` and `history` folders so an old checkpoint cannot block the window with a restore prompt. Feedback, review, and updater turn recovery off for their restarts. Desktop checks recovery itself.

Check the test-app cleanup with `python3 -m unittest discover -s scripts -p 'test_desktop_app.py'`.

For [Scorro measurements in packaged WKWebView](../bench/engines/README.md#packaged-mac-comparison), use the dedicated comparison bundles and `pnpm bench:scorro:mac`. The manual Benchmarks workflow can run the same comparison against the source behind Nightly on a hosted Mac. Select `mac_switching` to include 40 large and 100 mixed visits per session with a memory and latency summary.

A `desktop-test` bundle runs in the background: it never activates, its window is transparent and clicks pass through it, it has no Dock icon, and AeroSpace does not tile it, so you can keep working during a run. `scripts/focus_guard.py` fails a run if the app was ever frontmost or left a visible window. Set `SIDELIT_TEST_VISIBLE=1` to watch a test in a normal window; that window does take focus, and the guard is off. Background runs force key-window status, so they do not exercise real activation, the Dock, the menu bar, or native dialogs.

```sh
pnpm tauri build --features desktop-test --config '{"identifier":"app.sidelit.feature-check","productName":"Sidelit Feature Check"}'
export SIDELIT_TEST_BINARY="$PWD/src-tauri/target/release/bundle/macos/Sidelit Feature Check.app/Contents/MacOS/sidelit"
python3 scripts/hook-smoke.py
python3 scripts/claude-smoke.py
cargo build --release --manifest-path host/Cargo.toml
python3 scripts/remote-smoke.py
python3 scripts/feedback-smoke.py
python3 scripts/desktop-smoke.py
python3 scripts/review-smoke.py
python3 scripts/companion-smoke.py
```

For the upgrade smoke test, run `pnpm install --frozen-lockfile` and `pnpm tauri build --features desktop-test --config '{"identifier":"app.sidelit.upgrade-check","productName":"Sidelit Upgrade Check"}'` here and in worktrees at `v0.9.1` and `v0.10.0`, changing only the old product names to `Sidelit Upgrade 0.9.1` and `Sidelit Upgrade 0.10.0`. From here run `SIDELIT_OLD_BINARY="/path/to/Sidelit Upgrade 0.9.1.app/Contents/MacOS/sidelit" SIDELIT_TEST_BINARY="$PWD/src-tauri/target/release/bundle/macos/Sidelit Upgrade Check.app/Contents/MacOS/sidelit" python3 scripts/upgrade-smoke.py`, then repeat with 0.10.0. Each run deletes the disposable identifier’s Application Support and WebKit folders once before the old app starts. The current app reads that same profile after the old app quits.

The scripts use the optional `tauri-plugin-wdio-webdriver`'s W3C endpoints directly. They need no browser or Node runtime. Captures and saved results go to ignored `test-results/`.

The hook smoke test runs the bundle's own `sidelit hook claude-code` with plan events. It checks Approve, Send back with notes, Dismiss, and a plan changed between the click and the hook's final read. The staged plan, review sockets and handoff receipts live in a private temporary folder.

The Claude smoke test supplies the session events itself. It checks an Explain, its answer, and a Notes batch. Use a test Mac. A release hook uses the Mac's own private `sidelit-claude` folder. The script requires `app.sidelit.feature-check`, checks the process id is unused there, and removes only its session's entry, turns file, lock and waiter sockets. Neither hook script requires Claude Code or runs setup.

The remote smoke test needs the macOS host built above. It gives the app a stand-in `rex` through `REX_BIN_DIR`. The host runs on loopback with its own temporary home, socket, and XDG folders. Open on Another Machine opens a document waiting there, then a second handoff arrives while connected. The test checks read-only mode, an image, refresh, and disconnect.

Feedback uses a fixture Pi and restarts with the actual history file. It checks the saved answer, the unfinished turn, and two polls with no follow-up calls. Desktop simulates New, Save As, restore approval, and Export as HTML at the frontend API. The script writes the generated page and opens it in a scriptless frame. Print checks the page at `api.printPage()`. Native dialogs, the native export write, and printing to paper or PDF remain manual checks.

The review smoke test uses a private test-only Unix-socket receiver, not a real agent. It checks multi-file notes, private storage, a dropped receipt, restart without automatic sending, identical retry, removal, minimum-window controls, and unchanged documents. It deletes only its isolated app's saved review notes.

The companion smoke test additionally requires an installed Pi. It starts an isolated Pi runtime with a deterministic offline model extension, invokes Pi's real edit tool against temporary files, and checks native delivery, acceptance, refresh, MDX, assets, and sandbox boundaries. It does not use your model accounts or change your Pi configuration. Run it from a separate Rex test pane to verify inherited Rex identifiers. Unit tests cover disconnected/busy sockets, duplicate delivery, malformed messages, project matching, and compilation errors.

`python3 scripts/updater-smoke.py` builds two isolated app versions with a disposable signing key and local feed. It checks corrupt archives, version substitution, cancelled/failed installs, real bundle replacement, and restart after the original CLI file was deleted. It does not touch your ordinary Sidelit bundle. Public update artifacts use a separate release key and HTTPS; see `RELEASING.md`.

**Never distribute a `desktop-test` build.** That feature exposes a local test server. Quit it, then run `pnpm tauri build` without the feature for an ordinary release.

### Looking at a view in WebKit on Linux

The browser suite runs in Chromium, and the app runs in WKWebView. They draw some things differently: a selection across several blocks is one (WebKit fills the gaps beside and between blocks out to the edges of the scrolling pane). `scripts/webkit-shot.py` draws the real frontend in WebKitGTK, the same engine built for Linux, on a machine with no screen, and saves a picture:

```sh
pnpm preview:bundle && pnpm exec vite --host 127.0.0.1 --port 5220 --strictPort &
node scripts/webkit-init.mjs /tmp/init.js report.md            # the specs' mocked backend, with report.md open
python3 scripts/webkit-shot.py http://127.0.0.1:5220/ out.png --init /tmp/init.js --after select.js
```

`--after` is a script run once the page has settled, to select text or open a panel before the picture is taken. It needs `python3-gi`, `gir1.2-webkit2-4.1`, and `broadwayd` (`libgtk-3-bin`), and no display server. It is for looking, not a test, and nothing runs it in CI. WebKitGTK is not WKWebView: fonts, form controls, the title bar, and anything native differ, so a Mac is still the check for a release.

### Benchmarks

[performance.md](performance.md) has the budgets and the numbers recorded so far. The following benchmarks run separately from `pnpm test` and `pnpm test:browser`. None fails on a small miss.

```sh
pnpm bench                  # change detection, the outline, stepping, the fidelity gate, Check Links
pnpm bench:browser          # opening and typing in a 256 KiB document, 1 and 8 MiB in Source, Read on request, and the largest diagrams, in Chromium
pnpm bench:pdf              # Linux Chromium, local PDFs, both widths, timings and memory
pnpm bench:pdf:compare      # also run the PDF.js single-page reference
# Isolate PDF reads, framing and decoding on loopback. No Rex, WAN, webview or drawing.
cargo test --locked --manifest-path src-tauri/Cargo.toml measure_pdf_transfer -- --ignored --nocapture
pnpm bench:scorro:reader    # build the optimized playground, open a report four times, Find its last reference and go Back
pnpm bench:scorro:parser    # Linux Chromium, isolated worker peak and time through the final batch
cargo run --release --locked --manifest-path src-tauri/Cargo.toml --example folder-bench -- src-tauri/target
```

The **Benchmarks** workflow (`.github/workflows/bench.yml`, triggered with `gh workflow run Benchmarks --ref main`) runs `pnpm bench`, `pnpm bench:browser` and the Rust folder benchmark on a hosted Apple Silicon runner and puts the tables in the run's summary. Run `pnpm bench:scorro:reader` locally to measure the optimized Scorro playground. The Linux job also checks the [PDF workloads](../bench/pdf/README.md) once and archives their measurements. Use Node 24+ for the Linux PDF benchmarks.

`pnpm bench` runs `bench/*.bench.ts` in Vitest on a 256 KiB Markdown document that `bench/document.ts` generates the same way each time. It prints the median and the fastest of several runs. `pnpm bench:browser` runs `browser/*.perf.ts` with `playwright.perf.config.ts`: one test at a time, tracing off (it snapshots the page on every action), against the same mocked backend. `folder-bench` makes 50,000 documents in nested folders under the folder it is given, times listing, file-name search, content search, and opening a 256 KiB file through the real `search.rs` and `files.rs`, and removes the folder. Give it a folder on disk: on Linux the default temporary folder is often in memory.

Timing on a shared machine is noisy. Check the load (`uptime`) and run again when it is high; record the median, the fastest run, and the load. `tests/performance.test.ts`, part of `pnpm test`, holds the budgets loosely: it fails when four times the input takes more than eight times as long, or on a miss of five times a budget that is met today.

### Manual smoke test

1. Copy `samples/` to a temporary folder. Run `sidelit <copy>/Welcome.md`. Check the local image, tasks, table, and code block.
2. Choose **Edit**, edit a paragraph, switch modes, and Save. Switch tabs and confirm an unsaved draft stays intact. Try selection, copy/paste, undo/redo, and Source find/replace. In reading mode, select a passage and choose Explain; hide/reopen the request, switch tabs, and confirm the instruction and original attachment survive.
3. Write to the file from a terminal while it is clean. Confirm refresh. Make an unsaved edit, then write externally again. Confirm the draft stays visible and Compare shows both versions.
4. Cancel Reload. Use Save Copy with a new name. Confirm the new tab has the draft and the original has current disk content. Repeat with an invalid save location; the draft must remain.
5. Open a folder with the native dialog. Open a file outside it; the sidebar root must stay unchanged. Close a dirty tab and try Cancel, Save, and Discard. Repeat with Quit.
6. Quit, then open a file with Finder's Open With. Run repeated CLI requests from another directory, including a path with spaces. There should still be one application instance and one tab per file.
7. Use New File and Save As. Cancel each dialog; try an existing name and an unwritable folder. No original or draft may be lost. Delete an original file and its parent directory, then recover its draft with Save Copy.
8. Use Quick Open with a nested path and the keyboard. Edit a conflict, take one disk change with its arrow, then change disk again before Save Merged. The new disk version must block that save.
9. In a new test profile, confirm recovery is on and the footer says so once. Make an unsaved edit and a half-written request, wait for a checkpoint, and force-quit the test app. Change its file externally. Relaunch, cancel native restore approval, then approve it. Confirm the draft survives beside the new disk conflict and the request is back in the composer, unsent. Turn recovery off and confirm the saved recovery file is removed and recovery is still off after a relaunch.

## Stillwater theme values

The Stillwater Deep, Stillwater, and Stillwater Light blocks in `src/style.css` hold the color roles that Stillwater's `palette.js` exports. `src/stillwater/` is a checked-in copy of that export, so nothing is fetched at build time. After a role changes in the Stillwater repository, run its exporter there, then here:

```sh
node scripts/stillwater-roles.ts ../stillwater
pnpm test
```

The script copies `themes/apps/*.css` into `src/stillwater/` and writes the values into the three blocks. It changes nothing else. The two values Sidelit keeps as its own are listed in the script with their reasons. A change to the frame color of Stillwater Deep also needs the first-launch color in `src-tauri/src/frame.rs`; `tests/frame-color.test.ts` says so. The Fold themes are edited by hand.

## References and license

Versions are locked in `pnpm-lock.yaml` and `src-tauri/Cargo.lock`: Tauri 2.12, Crepe/Milkdown 7.22, Monaco 0.57, Vite 8.3, and stable notify-debouncer-full 0.7 (not its release candidate).

Official references checked: [Tauri single instance](https://v2.tauri.app/plugin/single-instance/), [capabilities](https://v2.tauri.app/security/capabilities/), [desktop WebDriver testing](https://v2.tauri.app/develop/tests/webdriver/), [Crepe](https://milkdown.dev/docs/guide/using-crepe), [Monaco](https://github.com/microsoft/monaco-editor), [Rex Server API](https://www.superlogical.com/rex/docs/automate/server-api), [Rex CLI](https://www.superlogical.com/rex/docs/automate/cli), [Pi extensions](https://pi.dev/docs/extensions), and [notify-debouncer-full](https://docs.rs/notify-debouncer-full/0.7.0/notify_debouncer_full/).

New Sidelit code and sample assets are [MIT licensed](../LICENSE). Dependencies retain their own licenses. IBM Plex Sans and Inconsolata use the SIL Open Font License; their notices are in `public/licenses/` and are included in the packaged assets. Typora is UX inspiration; this is an original implementation.
