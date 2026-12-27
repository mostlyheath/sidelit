# Compatibility

What Sidelit keeps working from one version to the next, what it does when two versions meet, and what is not settled yet. This page promises nothing the [roadmap](ROADMAP.md#what-10-promises) does not. The promises hold from 1.0. Under each, “True now” says how it is kept and “Not yet” what it does not cover.

The command's `--json` shapes and exit codes below are held by tests: `integrations::tests::the_command_prints_and_returns_what_compatibility_md_says` and `tests::the_command_exits_with_the_codes_compatibility_md_lists` in `src-tauri`, and `the_commands_print_and_return_what_compatibility_md_says` in `host/tests/host.rs`. They run the real commands and fail when a field is added, removed, or changes kind, or when an exit code is added or goes away, until this page changes with it. Paths in the examples were replaced with readable ones; nothing else was.

## The seven promises

1. **Your files.** Sidelit never writes a file you did not save, never overwrites a version it has not shown you, and never drops a draft because of something that happened outside it.
   - True now: Save re-reads the file and compares the hash it last showed you, and refuses a conflict ([safety invariants](docs/safety-invariants.md#1-document-integrity) 1 to 5). A dirty draft survives every external change.
   - Not yet: nothing is known to be missing.
2. **The command.** Every flag, exit code, and `--json` shape of `sidelit` keeps working through 1.x. New ones may be added. *From 1.0.*
   - True now: every `--json` output carries `schemaVersion: 1`, and the shapes and codes in [The command](#the-command) are held by tests.
   - Not part of it: the plain-text output, except the few lines and words [Also promised](#also-promised) names (see [What 1.x does not promise](#what-1x-does-not-promise)).
3. **The agent link.** Any 1.x app works with any 1.x agent extension, or says plainly which one to update. *From 1.0.*
   - True now: the app and the Pi extension each name the protocols they speak. Before sending, the app checks the session's extension and, when it cannot use it, sends nothing and says which side to update ([The agent link](#the-agent-link)). This app and 0.12's extension work together both ways.
   - Not yet: only Pi has a direct link. Claude Code and Codex in a Rex pane are typed into through Rex, with no link and no protocol (see [The agent link](#the-agent-link)); others get a copied prompt.
4. **Saved data.** Notes, review marks, recovery data, and preferences written by any 1.x are read by every later 1.x. Data from a newer version is left untouched and reported. *From 1.0.*
   - True now: each saved format has a version ([Formats](#formats)). What 0.12 wrote is read. Notes, marks, recovery data, and the window's preferences from a newer version are not read, not rewritten, and not deleted; the window says so where the data would have shown, and Copy Diagnostics names what was left alone.
   - Not yet: a person can still delete newer recovery data with Session & Recovery's Delete or Turn off, which they choose.
5. **The bridge script.** A copy of `sidelit.js` in a project keeps working through 1.x, or the app says it is out of date. *From 1.0.*
   - True now: the bridge's messages carry their format, `v`, both ways. A copy with no `v` (0.12's) works. A copy in a format this app does not read is not used, and the preview says whether to update Sidelit or the copy.
6. **Updates.** Every 1.x can reach the latest 1.x from inside the app. *From 1.0.*
   - True now: Sidelit → Check for Updates… reads the signed feed of the chosen channel, kept by the app as the Update channel: Stable (the default) at `https://github.com/mostlyheath/sidelit/releases/latest/download/latest.json`, Nightly at `https://github.com/mostlyheath/sidelit/releases/download/nightly/latest.json`. A nightly is versioned like `1.0.1-nightly.20261212`, which sorts between 1.0.0 and 1.0.1, so updates never go backwards.
   - Not yet: copies installed before the feed moved to `mostlyheath/sidelit` need one release that carries them across (roadmap 0.12).
7. **What it runs on.** The macOS versions and processors named are ones each release is tested on.
   - True now: Apple silicon Macs, macOS 15 or later (`minimumSystemVersion` 15.0).
   - Not yet: no release is opened on a Mac before it ships, by decision; the release workflow checks that the signed build starts and stays running. The Sidelit host is built for Linux on x86_64 and arm64, and for Apple Silicon Macs with macOS 15 or later.

## The command

The command is the app's own `sidelit`, on a Mac, and the Sidelit host's `sidelit` and `sidelit-host`, on another machine. `--help` and `--version` exit 0 everywhere.

### `sidelit`

`sidelit [--source] [--then] [--find TEXT [--note TEXT]]... [PATH]`

| Flag | What it does |
| --- | --- |
| `PATH` | A Markdown, MDX, or HTML file, or a folder, relative to the current directory. Any other UTF-8 text file opens read only. |
| `--source` | Opens the file in Source instead of Read. |
| `--find TEXT` | A stop: the passage to show, 1 to 300 characters. Up to 20 per call. |
| `--note TEXT` | A note shown at the `--find` stop before it, 1 to 500 characters. |
| `--then` | Adds this file's stops to the walkthrough already showing, instead of starting a new one. Only with `--find`. |
| `--` | Ends the options, for a path that starts with a dash or is named `setup`, `doctor`, or `sessions`. |
| `--help`, `-h`, `--version` | Print help, or `Sidelit VERSION (BUILD)`. With the integration enabled in a Rex terminal, `--version` and a run that opens something also note where Rex keeps its `rex` command, for an app started from Finder. |

The command returns once the running app has taken the request, not after anyone reads it.

<!-- exit: sidelit -->
| Code | When |
| --- | --- |
| 0 | The app took the request. |
| 1 | The app could not be started, refused the request, or did not take it within 15 seconds. |
| 2 | An invalid request: an unknown option, a bad `--find` or `--note`, or a file that does not exist, is not UTF-8, or is too large. |

### `sidelit setup`

`sidelit setup [--pi] [--skill] [--agent-dir DIR] [--dry-run] [--json]`, `sidelit setup --claude-hook [--remove] [--dry-run] [--json]`, or `sidelit setup --claude-requests [--remove] [--dry-run] [--json]`

| Flag | What it does |
| --- | --- |
| `--claude-hook` | In `CLAUDE_CONFIG_DIR/settings.json` when the shell sets it, otherwise `~/.claude/settings.json`: the app's Set Up Agents, started from Finder, sees no shell's variable and always uses `~/.claude`, so a person who sets `CLAUDE_CONFIG_DIR` runs this command in that shell. Adds Claude Code's plan hook ([`sidelit hook claude-code`](#sidelit-hook-claude-code)) to Claude Code's `settings.json`, and changes nothing else. Only on its own: not with `--pi`, `--skill`, or `--agent-dir`. Setup without it never touches Claude Code's settings. |
| `--claude-requests` | In the same `settings.json` as `--claude-hook`: adds setup's entries for [requests to Claude Code](#requests-to-claude-code) under `SessionStart`, `Stop`, `UserPromptSubmit`, `StopFailure`, and `SessionEnd`, and changes nothing else. A choice of its own, separate from `--claude-hook`, and only on its own: not with `--claude-hook`, `--pi`, `--skill`, or `--agent-dir`. |
| `--remove` | With `--claude-hook` or `--claude-requests`, takes out setup's own entries for that choice. For `--claude-requests`, only those that run this program (by any path, links resolved) and those whose program is gone: entries that run another copy of Sidelit that is there are that copy's, and are left. |
| `--pi` | Installs only the Pi extension. With neither `--pi` nor `--skill`, both. |
| `--skill` | Installs only the agent skill, in `~/.agents/skills/sidelit` and, when `~/.claude` exists, `~/.claude/skills/sidelit`. |
| `--agent-dir DIR` | Pi's agent folder, when Pi does not use `~/.pi/agent`. Setup remembers it; `--agent-dir default` forgets it. `PI_CODING_AGENT_DIR` comes before a remembered folder. |
| `--dry-run` | Changes nothing and says each place's state. |
| `--json` | Prints the result as JSON. |

<!-- exit: sidelit setup -->
| Code | When |
| --- | --- |
| 0 | Everything asked for is installed or current. |
| 1 | A place held a custom or changed installation, which was kept; or, with `--claude-hook` or `--claude-requests`, Claude Code's settings were left alone. |
| 2 | An invalid request or an error; with `--json`, the [error shape](#errors). |

With `--claude-hook`, `results` holds one result, `claudeHook`, shown last below. Its `status` is `installed`, `updated` (setup's own entry, which ran a Sidelit that is gone or another copy of Sidelit, was pointed at this one), `current`, `planned` (dry run), `removed`, `absent` (nothing of setup's to remove), or `conflict` (for `--remove`, also an entry changed by hand in a way setup cannot prove it takes out alone: the error names the file, and nothing is changed), with an `error` saying why the file was left alone: it is not plain JSON (comments, a byte order mark, an empty file, a repeated key), is not UTF-8, does not hold a JSON object, is a link or not a regular file, is over 1 MiB or could not be read, holds `hooks` or `hooks.PermissionRequest` of another kind, or another `PermissionRequest` hook could answer `ExitPlanMode`: one whose matcher is missing, empty, or `*` (every tool); has any character but letters, digits, `_`, `-`, spaces, `,`, and `|` (which Claude Code reads as a regular expression, which may match it); or is a list of names split by `|` or `,` that names `ExitPlanMode`, or that Sidelit cannot tell the meaning of: a name in another case (such as `exitplanmode`), an empty name, or a name with a space inside. `command` is the command the entry runs. Setup checks only `hooks.PermissionRequest` in the one `settings.json` it changes. It does not look at `PreToolUse` or any other hook event, `permissions` rules, a project's `.claude/settings.json` or `.claude/settings.local.json`, managed settings, plugins, or settings given with `--settings`; any of them can answer for a plan before or instead of the hook, and setup neither refuses nor warns for them. When `permissions.allow` in that same file holds the rule `ExitPlanMode` exactly, Claude Code approves plans without asking and the hook never runs: doctor's `claudeHook` and Set Up Agents add a `note` saying so, and nothing is changed for it. Setup changes only the bytes of its own entry, with lines that end as the file's do, and writes a temporary file in the same folder that it renames over `settings.json` once it has checked the file did not change: the mode is kept, the owner becomes the person running setup, and extended attributes and ACLs are not carried over. `--remove` keeps every other key and value, and gives back the file byte for byte when the file is as setup's add left it, except that an empty `hooks` object or `PermissionRequest` list that was there before goes with the entry.

With `--claude-requests`, `results` holds one result, `claudeRequests`, with the same `status` words and the same rules for the file, its own entries, and their bytes, under five events instead of one. Other hooks under those events are kept and never make the result a conflict: Claude Code runs every hook of an event, so none can take the event from setup's. A conflict comes only from a file setup cannot read or change as above, from `hooks` or one of the five events being of another kind, or for `--remove` from one of setup's entries changed by hand, or from every entry there running another copy of Sidelit that is there (nothing is changed, and `reason` says they are that copy's, with its path; with some of each, this program's and the gone ones go and the result is `removed`). `--remove` gives back the file byte for byte when nothing was added after setup's entries; when the plan hook was added after requests, taking requests out can leave an empty list such as `"Stop": []`, which Claude Code ignores.

`status` is `planned` (dry run), `installed`, `current`, or `conflict`. `state`, in a dry run only, is `missing`, `current`, `older` (a package setup made that differs from this one), or `yours`. `from` is `given`, `environment`, `remembered`, or `default`. `rememberedMissing` is the remembered folder when it is gone, otherwise null. `remembered` and `forgotten` appear only when this run changed what setup remembers. `resource` is where the files are kept, when setup installed or plans to install them; `error` comes with a conflict.

<!-- json: sidelit setup -->
```json
{
  "agentDir": {
    "from": "default",
    "path": "/Users/you/.pi/agent",
    "rememberedMissing": null,
    "words": "the default"
  },
  "build": {
    "buildId": "a0f44aa-1796762235",
    "desktopTest": false,
    "executable": "/Applications/Sidelit.app/Contents/MacOS/sidelit",
    "version": "0.12.2"
  },
  "dryRun": true,
  "nextSteps": [
    "In the intended existing Pi session run /reload, then /sidelit-status. Setup never types into a terminal.",
    "Run sidelit doctor --project /absolute/project/path to verify a live bridge. No Rex plugin is required."
  ],
  "results": [
    {
      "component": "pi",
      "path": "/Users/you/.pi/agent/extensions/sidelit",
      "resource": "/Users/you/.local/share/sidelit/integrations/pi-5460aa7849d6c578",
      "state": "missing",
      "status": "planned"
    },
    {
      "component": "skill",
      "path": "/Users/you/.agents/skills/sidelit",
      "resource": "/Users/you/.local/share/sidelit/integrations/skill-567d59206ae1992d",
      "state": "missing",
      "status": "planned"
    }
  ],
  "schemaVersion": 1
}
```

With `--agent-dir work/pi-agent`, where the skill had been changed by hand:

```json
{
  "agentDir": {
    "from": "given",
    "path": "/Users/you/work/pi-agent",
    "remembered": true,
    "rememberedMissing": null,
    "words": "named for this run"
  },
  "build": {
    "buildId": "a0f44aa-1796762235",
    "desktopTest": false,
    "executable": "/Applications/Sidelit.app/Contents/MacOS/sidelit",
    "version": "0.12.2"
  },
  "dryRun": false,
  "nextSteps": [
    "In the intended existing Pi session run /reload, then /sidelit-status. Setup never types into a terminal.",
    "Run sidelit doctor --project /absolute/project/path to verify a live bridge. No Rex plugin is required."
  ],
  "results": [
    {
      "component": "pi",
      "path": "/Users/you/work/pi-agent/extensions/sidelit",
      "resource": "/Users/you/.local/share/sidelit/integrations/pi-5460aa7849d6c578",
      "status": "installed"
    },
    {
      "component": "skill",
      "error": "Existing custom or modified installation was preserved. Move it aside deliberately before installing.",
      "path": "/Users/you/.agents/skills/sidelit",
      "status": "conflict"
    }
  ],
  "schemaVersion": 1
}
```

With `--agent-dir default --pi`:

```json
{
  "agentDir": {
    "forgotten": true,
    "from": "default",
    "path": "/Users/you/.pi/agent",
    "rememberedMissing": null,
    "words": "the default"
  },
  "build": {
    "buildId": "a0f44aa-1796762235",
    "desktopTest": false,
    "executable": "/Applications/Sidelit.app/Contents/MacOS/sidelit",
    "version": "0.12.2"
  },
  "dryRun": false,
  "nextSteps": [
    "In the intended existing Pi session run /reload, then /sidelit-status. Setup never types into a terminal.",
    "Run sidelit doctor --project /absolute/project/path to verify a live bridge. No Rex plugin is required."
  ],
  "results": [
    {
      "component": "pi",
      "path": "/Users/you/.pi/agent/extensions/sidelit",
      "status": "current"
    }
  ],
  "schemaVersion": 1
}
```

With `--claude-hook`:

```json
{
  "build": {
    "buildId": "a0f44aa-1796762235",
    "desktopTest": false,
    "executable": "/Applications/Sidelit.app/Contents/MacOS/sidelit",
    "version": "0.12.2"
  },
  "dryRun": false,
  "nextSteps": [
    "Claude Code reads the change in sessions it starts from now on. Setup never types into a terminal."
  ],
  "results": [
    {
      "command": "'/Users/you/.local/bin/sidelit' hook claude-code",
      "component": "claudeHook",
      "path": "/Users/you/.claude/settings.json",
      "status": "installed"
    }
  ],
  "schemaVersion": 1
}
```

### `sidelit hook claude-code`

Run by Claude Code, not by a person: the `PermissionRequest` hook for `ExitPlanMode` that `setup --claude-hook` adds, on a Mac and, as `sidelit hook claude-code` or `sidelit-host hook claude-code`, on a machine with the Sidelit host. It reads one JSON object on standard input, at most 8 MiB, and relies only on these fields of [Claude Code's hook input](https://code.claude.com/docs/en/hooks): `hook_event_name` is `PermissionRequest`, `tool_name` is `ExitPlanMode`, and `tool_input` is an object whose `plan` is a string that is not empty or only white space, and whose `planFilePath`, if any, is a string. Without such a `plan` the hook reviews nothing and prints nothing, whatever `planFilePath` names. Anything else in the input is passed over.

The entry `setup --claude-hook` adds, under `hooks.PermissionRequest` in Claude Code's `settings.json` (in `CLAUDE_CONFIG_DIR`, or `~/.claude`), is below. The command names `~/.local/bin/sidelit` when that link leads to this app, otherwise the app's own `sidelit`, in single quotes. Setup knows its own entry by a command that is one quoted absolute path ending in `/sidelit` or `/sidelit-host`, then ` hook claude-code`; it never changes or removes another.

```json
{
  "matcher": "ExitPlanMode",
  "hooks": [
    {
      "type": "command",
      "command": "'/Users/you/.local/bin/sidelit' hook claude-code",
      "timeout": 86400
    }
  ]
}
```

It reviews `plan` as `sidelit review --from 'Claude Code' --timeout 86340` would: the file `planFilePath` names only when that is an absolute path to a Markdown file whose text is exactly `plan`, byte for byte; in every other case a private copy of `plan` in `~/Library/Caches/Sidelit/plans` (a Mac) or `$XDG_CACHE_HOME/sidelit/plans`, else `~/.cache/sidelit/plans`, removed when the review ends or the hook is stopped by SIGTERM, SIGINT, or SIGHUP (it then ends with 128 and the signal's number and prints nothing); a copy left by a hook killed outright (SIGKILL) is removed by a later run of the hook once it is more than 25 hours old and no process holds the `flock` each hook keeps on its own copy's folder while it runs, so a hook still waiting keeps its copy however long the machine slept. It exits 0 whenever it runs to the end, and prints at most one JSON line:

| The review ends with | Standard output |
| --- | --- |
| `approved` | `{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow","updatedInput":TOOL_INPUT}}}`, where `TOOL_INPUT` is the `tool_input` it was given, unchanged, but only when the file reviewed, read again after the verdict as it was read before (one name at a time, no link followed, a regular file, at most the size limit), still holds exactly `plan`. Otherwise nothing, and on standard error `sidelit: the plan changed while it was open in Sidelit, so it was not approved from Sidelit; answer Claude Code here`. |
| `changes` | `{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"deny","message":TEXT}}}`, where `TEXT` is the review's Markdown, as `sidelit review` prints it. |
| Anything else | Nothing. No verdict of any kind, an invalid request, input it does not read, another event or tool: Claude Code shows its own question. Standard error has `sidelit review`'s no-verdict sentence when a review ended with no verdict, the sentence above when the plan changed, and nothing in every other case. |

The only decision it makes for the person is the one they gave: allow comes only from their Approve. Notes written with Approve are not passed on, since Claude Code's allow carries no message.

For the plan hook it never exits 2, which blocks or denies in Claude Code's hooks, by either name. Given one of the five events [requests to Claude Code](#requests-to-claude-code) use, it exits 2 only to deliver a request: the app's `sidelit` on a Mac, and `sidelit-host hook claude-code` (and the host's `sidelit` link) on a machine with the Sidelit host, where it is the same hook and keeps the same files. A host from 0.12.21 or earlier did nothing for those events and exited 0.

<!-- exit: sidelit hook claude-code -->
| Code | When |
| --- | --- |
| 0 | It ran to the end, with a decision on standard output or nothing; and for the events of requests, every time it does not deliver one. |
| 2 | For the events of requests only: a waiter delivering the one request the person sent, which is on standard error and nothing else. |
| 1 | Words it does not take (anything after `hook` but the one word `claude-code`, including words that are not UTF-8), or a failure inside it; nothing on standard output, and on standard error only `sidelit: hook takes one word, claude-code, and is run by Claude Code; nothing was decided` for the words. |
| 128 plus the signal's number | Stopped by SIGTERM (143), SIGINT (130), or SIGHUP (129), after removing its copy of the plan; nothing on standard output. |

### Requests to Claude Code

`setup --claude-requests` (or Tools → Set Up Agents) adds these entries, each with the same command as the plan hook, under `hooks` in Claude Code's `settings.json`; Sidelit knows them by that command, under these events, with no `matcher`:

```json
{
  "SessionStart": [{"hooks": [{"type": "command", "command": "'/Users/you/.local/bin/sidelit' hook claude-code", "async": true, "asyncRewake": true, "timeout": 86400}]}],
  "Stop": [{"hooks": [{"type": "command", "command": "'/Users/you/.local/bin/sidelit' hook claude-code", "async": true, "asyncRewake": true, "timeout": 86400}]}],
  "UserPromptSubmit": [{"hooks": [{"type": "command", "command": "'/Users/you/.local/bin/sidelit' hook claude-code", "timeout": 10}]}],
  "StopFailure": [{"hooks": [{"type": "command", "command": "'/Users/you/.local/bin/sidelit' hook claude-code", "timeout": 10}]}],
  "SessionEnd": [{"hooks": [{"type": "command", "command": "'/Users/you/.local/bin/sidelit' hook claude-code", "timeout": 10}]}]
}
```

The hook relies only on these fields of Claude Code's hook input: `hook_event_name`, `session_id`, `source` (`SessionStart`), `prompt` and `prompt_id` (`UserPromptSubmit`), `prompt_id` and `last_assistant_message` (`Stop`), `prompt_id` (`StopFailure`), and `agent_id` (any event from inside a subagent, which it does nothing for); and on the environment's `CLAUDE_PID` and `CLAUDE_PROJECT_DIR` (else its parent process and working folder), and `CLAUDE_CODE_ENTRYPOINT` and `CLAUDE_CODE_SESSION_ATTENDED`: it does nothing at all when the first begins `sdk` (`claude -p` sets `sdk-cli`) or the second is `0`, so print mode and the SDKs are never delayed and never listed. A `Stop` whose `prompt_id` is that of a turn already recorded as ended is that turn going on after another `Stop` hook blocked its end, and a `UserPromptSubmit` with that `prompt_id` means it is running again. On `SessionStart` and `Stop` it runs in the background as a waiter, which Claude Code wakes the session with when it exits 2.

What it keeps, all in `sidelit-claude` in the person's own temporary folder on macOS (`getconf DARWIN_USER_TEMP_DIR`), `/tmp/sidelit-claude-UID` elsewhere (0700, owned by the person; never a link; when it is there but not that, nothing is kept or sent, and doctor's `claudeRequests` has a `note` saying so), named by Claude Code's process id, each 0600 and written by temporary file and rename:

| File | Holds | Version |
| --- | --- | --- |
| `PID.json` | The session's waiter: `v`, `oldest`, `sessionId`, `folder`, `pid`, `waiter`, `socketPath`, `answers`, and `batches: true` from a waiter that takes a Notes batch (left out otherwise; an older reader passes over it). | `v` 1 |
| `PID.turns.json` | Ids and states only: the turn running (`promptId`, `ended`, and `failed` when it ended on an error), and at most 20 requests (`id`, `intent`, `state`, `promptId`, `holder`, `at`, `stops`: how many `Stop`s its turn had, and `final`: a later turn or the session ended, so nothing more changes it; both left out when 0 or false, and an older reader passes over them), pruned after 48 hours. `state` is `taken`, `started`, `joined`, `ended`, `empty`, `failed`, `interrupted`, `unstarted` (handed over, but another turn began or the session ended before any started with it), `joinedEnded`, `joinedFailed`, or `joinedInterrupted`; a reader passes over one it does not know. Never a prompt's or an answer's text. | `v` 1 |
| `PID.lock` | Empty; a `flock` serializing the hooks of one session. | none |
| `PID-WAITER.sock` | The waiter's socket, 0600; one newline-ended JSON message in and one out, from a peer of the same user only. | `v` 1 |

A waiter touches its own entry, turns file, lock, and socket, and the folder, about every 12 hours while it waits (`utimensat` with `AT_SYMLINK_NOFOLLOW`, so a link put in a file's place is not followed), so that a system that removes old temporary files does not take them from a session that sits idle. Nothing in them changes.

A file from a newer Sidelit (`v` above 1) is not read, changed, or removed by this one, by the sweep, `SessionEnd`, or a waiter; the app says to update. A turns file or entry that cannot be read safely (a link, another's, open to others, or past 64 KiB) is left as it is and the hook does nothing with it. The files of a Claude Code that is no longer running are removed by the next hook to run, unless one of them is such a file.

Messages on the socket (each with `"v": 1`):

| Message | Reply |
| --- | --- |
| `{"op": "ping"}` | `{"v": 1, "status": "ready", "oldest": 1}` |
| `{"op": "send", "id", "intent", "prompt"}`, `intent` `explain`, `review`, `edit`, or `batch` (a Notes batch, whose prompt's second line begins `Review batch: `; any other intent with such a prompt, or `batch` without one, is `invalid`) | `status` `taken` (the waiter exits 2 with the prompt), `working` (a turn runs; nothing sent), `duplicate`, `invalid`, `tooLong` (more than 48 KiB, refused and not cut), or `markers` (it holds `<system-reminder`, `</system-reminder`, `<task-notification`, or `</task-notification` in any case of ASCII letters, with `_` for `-`, the full-width `＜` `＞` `／` for their ASCII forms, white space after `<` or `</`, and control characters left out, which Claude Code reads as its own; refused and never rewritten). |
| `{"op": "answer", "id"}` | `status` `answered` with `text` (at most 64 KiB, cut at a character, `cut` true when cut), or `notHeld`. |
| `{"op": "held"}` | `status` `held` with `answers`, each `{"id", "text", "cut"}`: every answer the waiter holds, for the newer waiter of the same Claude Code that takes them over. |

On a machine with the Sidelit host, `sidelit-host setup --claude-requests` adds the same five entries to Claude Code's settings there, with `sidelit-host` (or that machine's `sidelit` link) as the command, and the hook keeps the same files and answers the same messages. The app on the Mac never reads that folder or socket: it asks the host there, which does ([Requests to Claude Code](docs/host-protocol.md#requests-to-claude-code) in the host protocol). The app never changes Claude Code's settings on another machine.

A Notes batch is sent only to a waiter whose entry says `batches: true`. An entry without it is from a Sidelit before batches (0.12.19 and earlier): the app refuses before connecting, with a refusal whose `nothingSent` is true, and takes back the delivery record it saved for this send, so nothing is recorded as an attempt; such a waiter would also answer `invalid` to `intent` `batch`. A batch's request in the turns file has `intent` `batch` and no answer (`ended`, never held). Tested in `claude::tests`.

A waiter holds, in memory only, the answers of at most 4 requests and 256 KiB of their text in all, each at most 64 KiB; past that the oldest goes first. When a newer waiter of the same Claude Code is armed (a turn ends, or `/clear`), it asks the older one for every answer it holds over the older one's socket (`held`), before retiring it, so a turn the person types does not lose them; an answer is gone when the waiter holding it delivers the next request (the app takes it first), is stopped, or its Claude Code ends, and the app then says it is no longer held.

A message or reply without `v`, or with a newer one, is refused (`format`) and nothing is sent.

### `sidelit doctor` and `sidelit sessions`

`sidelit doctor [--project DIR] [--agent-dir DIR] [--json]` and `sidelit sessions [--project DIR] [--json]`. Both are read only and never send an agent an instruction; doctor pings each connected Pi session in the project.

| Flag | What it does |
| --- | --- |
| `--project DIR` | The project whose Pi sessions to list. The current directory if not given. |
| `--agent-dir DIR` | Doctor only: Pi's agent folder, as for setup, without remembering it. |
| `--json` | Prints the result as JSON. |

<!-- exit: sidelit doctor -->
| Code | When |
| --- | --- |
| 0 | A Pi session in the project answered and speaks a protocol this app can use. |
| 1 | No such session. |
| 2 | An invalid request or an error; with `--json`, the [error shape](#errors). |

<!-- exit: sidelit sessions -->
| Code | When |
| --- | --- |
| 0 | The list was made, even if it is empty. |
| 2 | An invalid request or an error; with `--json`, the [error shape](#errors). |

Both print the same shape. Each session is the app's view of one Pi session: `sessionId` and `blockId` are its Rex ids when it runs in Rex, otherwise null. `protocolProblem` is `older` or `newer` when its extension speaks no protocol this app can use, otherwise null. `answers` is true when its extension gives Pi's answer to an Explain or Review (extensions after 0.12.11), and left out otherwise. `health` is the extension's answer to a ping, as it gave it: the current extension answers as below, 0.12's without `v` and `oldestProtocol`; a session that cannot be reached has `{"status": "unavailable", "error": "…"}`, and one with no extension loaded `{"status": "extension_not_loaded"}`. `runningApps` lists the Sidelit apps running on this Mac, each as the app recorded itself when it started (0.12's records have no `v`), or with `"status": "unreported; quit and reopen to use this build"` when it did not. `integrations.claudeCode` is null when `~/.claude` does not exist. `integrations.claudeHook` is Claude Code's plan hook: `state` is `missing`, `current` (an entry of setup's that runs this program, by any path to it, the two compared with every link resolved, or as written when either cannot be resolved, and whatever other keys the person set in it, such as a changed `timeout`; setup never rewrites it), `broken` (setup's own entry runs a program that is no longer there, and nothing else; Set Up Agents' Install points it at this one), `another` (setup's own entry runs another copy of Sidelit that is there, whose path is the `reason`; only the person turning the hook on in this copy, or `setup --claude-hook`, points it here), `taken` (another hook would answer `ExitPlanMode`, as for setup), `unreadable` (with a `reason`), or `noClaude` (Claude Code's folder does not exist); `reason` is otherwise null; `note`, present only then, says that `permissions.allow` in the same file names `ExitPlanMode`, so Claude Code never asks and the hook never runs; `command` is what setup's entry would run. When the command cannot be named (no usable path to this app), `state` is null and `reason` says why, with no `path` or `command`. `integrations.claudeRequests` is [requests to Claude Code](#requests-to-claude-code), with the same keys and words, except that it is never `taken` and has no `note`: `current` when setup's entries are under all five events and run this program, `missing` when none is, `another` when any of them runs another copy of Sidelit that is there (alone, beside this one's, or with an event missing; Update leaves it, and only `--claude-requests` or Turn On in this copy takes it over), `broken` when one runs a program that is gone, or all run this one with an event missing or doubled (Update mends only these).

<!-- json: sidelit doctor -->
```json
{
  "agentDir": {
    "from": "default",
    "path": "/Users/you/.pi/agent",
    "rememberedMissing": "/Users/you/work/pi-agent",
    "words": "the default"
  },
  "build": {
    "buildId": "a0f44aa-1796762235",
    "desktopTest": false,
    "executable": "/Applications/Sidelit.app/Contents/MacOS/sidelit",
    "version": "0.12.2"
  },
  "integrations": {
    "claudeCode": {
      "current": true,
      "installed": true,
      "path": "/Users/you/.claude/skills/sidelit"
    },
    "claudeHook": {
      "command": "'/Users/you/.local/bin/sidelit' hook claude-code",
      "path": "/Users/you/.claude/settings.json",
      "reason": null,
      "state": "missing"
    },
    "claudeRequests": {
      "command": "'/Users/you/.local/bin/sidelit' hook claude-code",
      "path": "/Users/you/.claude/settings.json",
      "reason": null,
      "state": "missing"
    },
    "pi": {
      "current": true,
      "installed": true,
      "path": "/Users/you/.pi/agent/extensions/sidelit"
    },
    "skill": {
      "current": false,
      "installed": true,
      "path": "/Users/you/.agents/skills/sidelit"
    }
  },
  "nextSteps": [
    "Select the intended Pi session in Sidelit. The health check did not send an agent instruction."
  ],
  "projectRoot": "/Users/you/project",
  "rex": {
    "available": true,
    "pluginRequired": false
  },
  "runningApps": [
    {
      "buildId": "a0f44aa-1796762235",
      "desktopTest": false,
      "executable": "/Applications/Sidelit.app/Contents/MacOS/sidelit",
      "pid": 4242,
      "v": 1,
      "version": "0.12.2"
    }
  ],
  "schemaVersion": 1,
  "sessions": [
    {
      "answers": true,
      "blockId": null,
      "busy": false,
      "connected": true,
      "health": {
        "busy": false,
        "id": "sidelit-doctor",
        "oldestProtocol": 1,
        "pid": 4242,
        "protocol": 1,
        "status": "ready",
        "v": 1
      },
      "id": "5d1c0e9a2b7f4c3e8a6d1f0b9c2e4a7d",
      "label": "Pi · project",
      "process": "pi",
      "projectRoot": "/Users/you/project",
      "protocolProblem": null,
      "sessionId": null
    }
  ]
}
```

<!-- json: sidelit sessions -->
```json
{
  "agentDir": {
    "from": "default",
    "path": "/Users/you/.pi/agent",
    "rememberedMissing": "/Users/you/work/pi-agent",
    "words": "the default"
  },
  "build": {
    "buildId": "a0f44aa-1796762235",
    "desktopTest": false,
    "executable": "/Applications/Sidelit.app/Contents/MacOS/sidelit",
    "version": "0.12.2"
  },
  "integrations": {
    "claudeCode": {
      "current": true,
      "installed": true,
      "path": "/Users/you/.claude/skills/sidelit"
    },
    "claudeHook": {
      "command": "'/Users/you/.local/bin/sidelit' hook claude-code",
      "path": "/Users/you/.claude/settings.json",
      "reason": null,
      "state": "missing"
    },
    "claudeRequests": {
      "command": "'/Users/you/.local/bin/sidelit' hook claude-code",
      "path": "/Users/you/.claude/settings.json",
      "reason": null,
      "state": "missing"
    },
    "pi": {
      "current": true,
      "installed": true,
      "path": "/Users/you/.pi/agent/extensions/sidelit"
    },
    "skill": {
      "current": true,
      "installed": true,
      "path": "/Users/you/.agents/skills/sidelit"
    }
  },
  "nextSteps": [
    "The Pi extension is installed, but no healthy session matched this project. In the intended Pi session run /reload and /sidelit-status, then retry."
  ],
  "projectRoot": "/Users/you/project",
  "rex": {
    "available": true,
    "pluginRequired": false
  },
  "runningApps": [],
  "schemaVersion": 1,
  "sessions": [
    {
      "answers": true,
      "blockId": null,
      "busy": false,
      "connected": true,
      "health": {
        "busy": false,
        "id": "sidelit-doctor",
        "oldestProtocol": 1,
        "pid": 4242,
        "protocol": 1,
        "status": "ready",
        "v": 1
      },
      "id": "5d1c0e9a2b7f4c3e8a6d1f0b9c2e4a7d",
      "label": "Pi · project",
      "process": "pi",
      "projectRoot": "/Users/you/project",
      "protocolProblem": null,
      "sessionId": null
    }
  ]
}
```

### Errors

When setup, doctor, or sessions cannot run and `--json` was given, they print this and exit 2. An unknown option to `sidelit-host setup` or `doctor` is said on standard error only, also with exit 2.

<!-- json: sidelit error -->
```json
{
  "error": "Unknown setup option: --bogus. Use sidelit --help.",
  "schemaVersion": 1
}
```

<!-- json: sidelit-host error -->
```json
{
  "error": "HOME is not set",
  "schemaVersion": 1
}
```

### `sidelit` on another machine

On a machine with the Sidelit host, `sidelit` is a link to `sidelit-host` and opens a document in the connected app, read only: `sidelit [--source] [--then] [--find TEXT [--note TEXT]]... -- PATH`, with the same flags and limits as on the Mac. `PATH` is a `.md` or `.markdown` file inside the host's root, or a code or other text file there: any other UTF-8 file up to 16 MiB that is not HTML or MDX and not in a known store of keys or credentials ([Code and text files](docs/host-protocol.md#code-and-text-files) has the list). With no app connected, the host keeps the request in its list of documents waiting. `setup`, `doctor`, `sessions`, a folder, and an HTML or MDX file are refused.

For an original PDF use `sidelit -- paper.pdf` without text flags. The running host and desktop must both support [`pdfFiles`](docs/host-protocol.md#pdf-files) in protocol 1. A PDF up to 64 MiB opens read-only. Older running hosts can reject binary PDFs as invalid text. Updating the command alone leaves an already running host on its previous version.

The optional [live client selector](docs/host-protocol.md#choosing-a-live-client) uses `sidelit --clients` and `sidelit --to ID -- PATH` on a host machine. Targeting needs a supporting command and running host. Existing protocol 1 readers still understand the delivered request. Targeted requests are never kept. A timeout or disconnect may mean the reader received the request without acknowledging it. Do not retry automatically. The separate [snapshot command](docs/host-protocol.md#embedded-snapshot-command) for embedded readers also needs a supporting command and host. Older hosts reject both new operations.

<!-- exit: sidelit on another machine -->
| Code | When |
| --- | --- |
| 0 | The app queued the request, or the host kept it for when an app connects. |
| 1 | Not opened or kept: no Sidelit host running, the app refused it, no answer, or, for a PDF, code or text file, every connected app is too old to open one. |
| 2 | An invalid request: among them a folder, an HTML or MDX file, a file that does not exist or is outside the host's root, a key or credentials file, and a code or text file that is not UTF-8 or is larger than 16 MiB. |

The sentences for a code or text file, each after `sidelit: ` on standard error: the connected Sidelit app is too old to open code and text files from this machine; nothing was opened or kept (exit 1) · HTML and MDX files do not open from this machine; Markdown, code, and text files do · the Sidelit host does not serve keys, credentials, or .env files; nothing was opened · the file is not UTF-8 text; nothing was opened · the file is larger than 16 MiB; nothing was opened (each exit 2). In 0.12.20 and earlier every file but Markdown was refused with exit 2 and "only .md and .markdown files open from this machine for now"; that sentence is gone. These sentences may change; an agent relies on the exit code. Only the two endings of a kept request, `kept for when one connects` and `kept in case it was not opened`, are promised ([Also promised](#also-promised)).

### `sidelit review`

`sidelit review [--from NAME] [--timeout SECONDS] [--json] -- PATH`, the same on a Mac and on a machine with the Sidelit host. It hands one `.md` or `.markdown` file over, with the same path, size, and root rules as opening one, and waits for the person's one verdict. On a Mac it may start the app. A review is never kept for later: with no app connected it ends at once, and it is never on a host's list of documents waiting.

| Flag | What it does |
| --- | --- |
| `--from NAME` | Who waits, as the window names it: 1 to 40 characters, no control characters. Without it the window says "An agent". |
| `--timeout SECONDS` | How long to wait: 5 to 86400, 3600 by default, counted from the start, the wait for the app to take the review included; the command ends within a second or so of it. Past it the review is withdrawn. |
| `--json` | The verdict as one JSON line instead of Markdown. |
| `--` | Ends the options. `sidelit -- review` opens a file named `review`. |

With a verdict, standard output is Markdown whose first line is exactly `# Review: approved` or `# Review: changes requested`, then each note (its quoted passage as a block quote, at most 600 characters and cut with an ellipsis, and the person's words under it; or a note on the whole document), then a closing line saying the quotes are from the document handed over. The text is at most 64 KiB, at most 100 notes of at most 2,000 characters each; the window refuses to send more and says to shorten it, and nothing is cut but a quote. With `--json`:

<!-- json: sidelit review -->
```json
{
  "schemaVersion": 1,
  "text": "# Review: approved\n\nNo notes.\n\nEach quoted passage above is from the document you handed over for review; the words under it are the person's.\n",
  "verdict": "approved"
}
```

`verdict` is `approved` or `changes`.

<!-- exit: sidelit review -->
| Code | When |
| --- | --- |
| 0 | The person gave a verdict; it is on standard output. |
| 1 | No verdict: dismissed, the document closed, replaced by a newer review of it, timed out, the app quit or the connection was lost, no app connected, the app or the host too old for reviews, too many reviews waiting (20 in a window), or the app did not take it. Nothing on standard output, and one sentence on standard error that starts `sidelit: no verdict:` and never names the file. |
| 2 | An invalid request: an unknown option, a bad `--from` or `--timeout`, or a file that does not exist, is not Markdown, is not UTF-8, is too large, or is outside the host's root. |

The sentences, after `sidelit: no verdict: `: the person dismissed the review in Sidelit; ask them here instead · the document was closed in Sidelit before a verdict was given · a newer review of the same document took this one's place · the wait timed out, and the review was withdrawn · the Sidelit app quit or the connection to it was lost · no Sidelit app is connected; nothing was opened · the Sidelit app is too old for reviews; nothing was opened · the Sidelit host on this machine is too old for reviews; nothing was opened · too many reviews are waiting in Sidelit; nothing was opened · the Sidelit app did not take the review; nothing was opened · the Sidelit app did not answer in time; the review was withdrawn · the Sidelit host's socket folder is not private to you; nothing was opened. An agent may match the start, `sidelit: no verdict:`, which is promised ([Also promised](#also-promised)); the rest of each sentence may change.

### `sidelit send` on a host

```sh
sidelit send --to LABEL [--title TEXT] [--find TEXT] [--note TEXT] [--key KEY] [--json] -- PATH
sidelit send --status DELIVERY [--json]
```

One UTF-8 Markdown snapshot, up to 4,194,304 UTF-16 code units, goes to the exact inbox pairing on this machine. See the [device inbox protocol](docs/host-protocol.md#device-inbox) for deduplication, privacy, retention and acknowledgments. Each option appears at most once. The limits in UTF-8 bytes are 512 for title, 1,024 for find, 2,048 for note and 128 for key. The existing `sidelit --to ID` live handoff is unchanged. Use `sidelit -- send` to open a file named `send`.

Exit 0 prints the state and delivery ID, or one JSON line with `--json`. Its fields are `schemaVersion` (1), `delivery` and `revision` (64 lowercase hex digits each), and `state` (`queued`, `transferred`, `offline`, `opened` or `revoked`). Exit 2 indicates a command syntax or local path error. Exit 1 means the command could not obtain a valid receipt, including an unsupported running host, failed host validation or an unknown ID. Both leave standard output empty. A lost reply can follow a committed send.

### `sidelit-host`

| Command | What it does |
| --- | --- |
| `serve [--root DIR] (--listen 127.0.0.1:0 \| --stdio)` | Serves documents under `DIR` (`HOME` if not given). The app can start it through Rex or SSH. A host that starts while another runs takes over the command's socket. |
| `serve --detach [--root DIR] --listen 127.0.0.1:0` | The same, in the background: the command checks everything it can, opens both sockets, and exits 0, printing nothing, once the host has left the terminal: it goes on in a process that leads a session of its own, with no terminal, standard input, output, and error on `/dev/null`, and `/` as its folder. It keeps running after the app disconnects or quits, until it is stopped (`sidelit-host stop`). While a host on the socket answers `listening` with a port and token it starts nothing and exits 1; anything else there it takes over, as `serve` does, except a host started in the background: one that does not answer is never taken over, since it holds the start lock (exit 1); `sidelit-host stop` ends it. Not with `--stdio`. The app after 0.12.18 starts it this way, and falls back to `serve` in a tab for a host from before `--detach`. |
| `listening` | Prints the port and token of the host this machine's `sidelit` reaches. The app asks this when it connects. |
| `stop` | Stops that host: the one process listening on this machine's private socket, found from the socket's peer (`SO_PEERCRED` on Linux, `LOCAL_PEERPID` on macOS) after the same folder and privacy checks as every command, and only when it is this user's. It sends that process SIGTERM, never a signal by name, and waits up to 10 seconds for that process to be gone. A host started with `serve --detach` that the socket no longer reaches (a plain `serve` took the socket over) it finds by the process id written in its start lock, only while the lock is held and only when that process is this user's, and stops the same way. A plan hook, a host on another socket, or anything else named `sidelit-host` is left alone. Works on a host of any version. Under the name `sidelit`, `stop` is a file name. |
| `setup [--dry-run] [--json]` | Installs the agent skill for Codex and Pi, and for Claude Code when `~/.claude` exists, and the Pi extension in Pi's agent folder when there is one, keeping a custom one of either. Nothing else. |
| `setup --claude-hook [--remove] [--dry-run] [--json]` | Adds, or with `--remove` takes out, Claude Code's plan hook, as [`sidelit setup --claude-hook`](#sidelit-setup) does, running this `sidelit-host`. Nothing else. |
| `setup --claude-requests [--remove] [--dry-run] [--json]` | Adds, or with `--remove` takes out, the five entries for [requests to Claude Code](#requests-to-claude-code) on this machine, as [`sidelit setup --claude-requests`](#sidelit-setup) does, running this `sidelit-host`; `--remove` leaves the entries of another copy of Sidelit that is there (the app's, on a machine with both), by the same rule. A choice of its own: not with `--claude-hook`, never part of plain `setup`, never run by the install script, and never done by the app from the Mac. Nothing else. |
| `setup --tailnet [--owner-id=NUMBER \| --remove] [--dry-run] [--json]` | Turns on, or with `--remove` off, the opt-in listener on this machine's own Tailscale addresses ([Devices on the tailnet](docs/host-protocol.md#devices-on-the-tailnet)), and with `--remove` forgets every paired device. A choice of its own: not with `--claude-hook` or `--claude-requests`, never part of plain `setup`, never run by the install script or the app. Linux only for now: on a Mac it says so in one sentence, exits 1, and changes nothing. A host that is running keeps what it started with, except that turning it off, like `unpair`, ends every device's connections at once. A tagged server requires an explicit numeric human owner ID. An untagged server permits only its own ID. |
| `pair` | Asks the running host for a one-time pairing code, and prints three lines, `code: …`, `host: …` (the machine’s name or bound address on the tailnet), and `port: …`. Needs the switch on and a host listening on the tailnet; exit 1 otherwise. |
| `devices` | Prints each paired device, its label and the day it was paired in UTC, one a line, tab between, or `No devices are paired.` |
| `unpair LABEL` | Removes that device; a host that is running ends its connections. Exit 1 when no device has the label. |
| `hook claude-code` | [Claude Code's plan hook](#sidelit-hook-claude-code), and the hook for [requests to Claude Code](#requests-to-claude-code) on this machine. |
| `doctor [--json]` | Says whether a host runs, whether an app is connected, how many documents wait, where the links point, the skill's and the Pi extension's state, Claude Code's plan hook (`claudeHook`), whether requests to Claude Code are on (`claudeRequests`), and how many Pi sessions run here. Read only. |

<!-- exit: sidelit-host serve -->
| Code | When |
| --- | --- |
| 0 | Standard input ended (with `--stdio`); with `--detach`, the host started in the background. |
| 1 | It could not listen on the address, or the system's random generator is not available; with `--detach`, also another host in the background holds the start lock for 2 seconds, or a host on this machine's socket already answers `listening` (nothing was started), or the host could not start in the background or ended before it had opened the socket. |
| 2 | An invalid request: a bad option, an address that is not loopback, a root that cannot be used, or `--detach` with `--stdio`. A host from before `--detach` also exits 2 for it, which is how the app knows to start it in a tab as before. |

<!-- exit: sidelit-host stop -->
| Code | When |
| --- | --- |
| 0 | It stopped the host, and a host in the background the socket no longer reached when there was one; one line on standard output for each names its process id. |
| 1 | No host is running on this machine, its socket folder is not private, the system did not say which process it is or refused the signal (it could not stop process N), or the process was not gone within 10 seconds; one line on standard error. |
| 2 | An option was given; it takes none. |

<!-- exit: sidelit-host listening -->
| Code | When |
| --- | --- |
| 0 | A host is listening; its line was printed. |
| 1 | No host is listening on this machine, or its socket folder is not private. |

<!-- json: sidelit-host listening -->
```json
{
  "port": 41853,
  "token": "a29358599c40d770d264b979b7e0ce21cebf4419af76571cb931ca616d441a7c",
  "v": 1,
  "version": "0.12.2"
}
```

<!-- exit: sidelit-host setup -->
| Code | When |
| --- | --- |
| 0 | The skill, and the Pi extension where Pi is set up, are installed or current. |
| 1 | A custom skill or extension was kept; or, with `--claude-hook` or `--claude-requests`, Claude Code's settings were left alone; or, with `--tailnet`, the machine is a Mac or the tailnet file could not be used (from a newer Sidelit, unreadable, or not writable). |
| 2 | An invalid request or an error. |

<!-- json: sidelit-host setup -->
```json
{
  "dryRun": false,
  "notes": [
    "In each Pi session already running on this machine, run /reload so it loads the extension, then /sidelit-status. Setup never types into a terminal.",
    "Nothing else was changed. Agents find the skill the next time they load their skills."
  ],
  "results": [
    {
      "agents": "Codex and Pi",
      "component": "skill",
      "error": "Existing custom or modified installation was preserved. Move it aside deliberately before installing.",
      "path": "/home/you/.agents/skills/sidelit",
      "status": "conflict"
    },
    {
      "agents": "Claude Code",
      "component": "skill",
      "path": "/home/you/.claude/skills/sidelit",
      "resource": "/home/you/.local/share/sidelit/integrations/skill-567d59206ae1992d",
      "status": "installed"
    },
    {
      "agentDir": {
        "from": "the default",
        "path": "/home/you/.pi/agent"
      },
      "agents": "Pi",
      "component": "pi",
      "path": "/home/you/.pi/agent/extensions/sidelit",
      "resource": "/home/you/.local/share/sidelit/integrations/pi-0d6a3f6e2c1b9a47",
      "status": "installed"
    }
  ],
  "schemaVersion": 1,
  "version": "0.12.2"
}
```

The Pi extension is installed only where Pi's agent folder exists: `PI_CODING_AGENT_DIR`, the folder the app's setup remembers, or `~/.pi/agent`, decided as the app decides it. Without one, there is no `pi` result, and a note says where setup looked.

With `--claude-hook`, one `claudeHook` result, as for [`sidelit setup --claude-hook`](#sidelit-setup):

```json
{
  "dryRun": false,
  "notes": [
    "Claude Code reads the change in sessions it starts from now on. Nothing else was changed."
  ],
  "results": [
    {
      "command": "'/home/you/.local/bin/sidelit-host' hook claude-code",
      "component": "claudeHook",
      "path": "/home/you/.claude/settings.json",
      "status": "installed"
    }
  ],
  "schemaVersion": 1,
  "version": "0.12.2"
}
```

With `--claude-requests`, one `claudeRequests` result of the same shape, as for [`sidelit setup --claude-requests`](#sidelit-setup). When a host of another version is running on the machine, `notes` has a second sentence saying so and that `sidelit-host stop` stops it: a host that is running keeps its version, and only a host from this version on passes requests to Claude Code.

<!-- exit: sidelit-host doctor -->
| Code | When |
| --- | --- |
| 0 | A host is running and an app is connected to it. |
| 1 | Not: no host, no app, or the host could not be asked. |
| 2 | An error; with `--json`, the [error shape](#errors). |

`host` is `{"running": false}` with no host, and `{"running": null, "problem": "…"}` when it could not be asked. `unreached` is there only when a host started with `serve --detach` still runs and holds its start lock but the socket no longer reaches it (a plain `serve` took the socket over): its process id, which `sidelit-host stop` ends; the text says so. For a running host, `pid` is its process id and `detached` is true when it was started with `serve --detach` and runs in the background, false when it runs in the terminal or Rex tab that started it; both are null for a host from before `--detach` (0.12.18 and older), which does not say. Added without a new `schemaVersion`: an older reader passes over them. The text says the same, and that `sidelit-host stop` stops it. Each link's `status` is `missing`, `this`, `other`, `broken`, or `foreign`; `found` says what a foreign one is, and `target` and `version` where it is a link. `waiting.count` is null, with a `problem`, when the list cannot be read. `claudeHook` is Claude Code's plan hook, and `claudeRequests` requests to Claude Code on this machine, each as in [`sidelit doctor`](#sidelit-doctor-and-sidelit-sessions) (`claudeRequests` has a `note` only when the hook's folder cannot be used); doctor's code does not depend on either. The text says `Claude Code plan hook:` and `Claude Code requests:`, each `on` or `off`, or the app's words for the other states, except for `broken`: where the app's words say setup mends the entry, the text here names the command that does, `sidelit-host setup --claude-hook` or `sidelit-host setup --claude-requests`, since plain `sidelit-host setup` never touches Claude Code's settings. Added without a new `schemaVersion`: an older reader passes over it.

`tailnet` is the opt-in listener ([Devices on the tailnet](docs/host-protocol.md#devices-on-the-tailnet)): `state` is `off`, `on`, `newer` (its file is from a newer Sidelit, which is left alone and keeps the listener off), `unreadable`, or `unavailable`; for `off` and `on`, `devices` is how many are paired; for `on`, `port` is the fixed port and `host` is `listening`, `not_listening` (with a `reason` in fixed words), `started_before` (the host running now began before the switch was on), or `not_running`. It holds no name and no address. The text says `Tailnet listener:`. `setup --tailnet --json` prints `{"schemaVersion":1,"tailnet":{"on":true,"port","changed","devices","dryRun","hostRunning"}}`, and with `--remove` `{"on":false,"changed","devicesForgotten","dryRun"}`. Added without a new `schemaVersion`: an older reader passes over it.

<!-- json: sidelit-host doctor -->
```json
{
  "claudeHook": {
    "command": "'/home/you/.local/share/sidelit/host/0.12.2/sidelit-host' hook claude-code",
    "path": "/home/you/.claude/settings.json",
    "reason": null,
    "state": "current"
  },
  "claudeRequests": {
    "command": "'/home/you/.local/share/sidelit/host/0.12.2/sidelit-host' hook claude-code",
    "path": "/home/you/.claude/settings.json",
    "reason": null,
    "state": "missing"
  },
  "executable": "/home/you/.local/share/sidelit/host/0.12.2/sidelit-host",
  "host": {
    "apps": 1,
    "detached": true,
    "pid": 48213,
    "running": true,
    "version": "0.12.2"
  },
  "links": {
    "sidelit": {
      "path": "/home/you/.local/bin/sidelit",
      "status": "missing"
    },
    "sidelit-host": {
      "path": "/home/you/.local/bin/sidelit-host",
      "status": "this",
      "target": "/home/you/.local/share/sidelit/host/0.12.2/sidelit-host",
      "version": "0.12.2"
    }
  },
  "path": {
    "binOnPath": false,
    "isLink": false,
    "sidelit": null
  },
  "pi": {
    "agentDir": {
      "from": "the default",
      "path": "/home/you/.pi/agent",
      "rememberedMissing": null
    },
    "extension": {
      "path": "/home/you/.pi/agent/extensions/sidelit",
      "status": "current"
    },
    "sessions": 1
  },
  "schemaVersion": 1,
  "skill": [
    {
      "agents": "Codex and Pi",
      "path": "/home/you/.agents/skills/sidelit",
      "status": "current"
    }
  ],
  "tailnet": {
    "devices": 2,
    "host": "listening",
    "port": 23456,
    "reason": null,
    "state": "on"
  },
  "version": "0.12.2",
  "waiting": {
    "count": 1
  }
}
```

`pi.extension.status` is `current`, `missing`, `other_version`, `custom`, or `no_agent` (no agent folder there). `pi.sessions` is how many Pi sessions of this user are running on this machine with the extension loaded, whatever their project: a count, nothing about them.

When the host's socket folder is open to others, a link is someone else's, and the list cannot be read:

```json
{
  "executable": "/home/you/.local/share/sidelit/host/0.12.2/sidelit-host",
  "host": {
    "problem": "the host's socket folder is not private to you",
    "running": null
  },
  "links": {
    "sidelit": {
      "found": "a link to somewhere else",
      "path": "/home/you/.local/bin/sidelit",
      "status": "foreign",
      "target": "/bin/true"
    },
    "sidelit-host": {
      "path": "/home/you/.local/bin/sidelit-host",
      "status": "this",
      "target": "/home/you/.local/share/sidelit/host/0.12.2/sidelit-host",
      "version": "0.12.2"
    }
  },
  "path": {
    "binOnPath": false,
    "isLink": false,
    "sidelit": null
  },
  "pi": {
    "agentDir": {
      "from": "the default",
      "path": "/home/you/.pi/agent",
      "rememberedMissing": null
    },
    "extension": {
      "path": "/home/you/.pi/agent/extensions/sidelit",
      "status": "no_agent"
    },
    "sessions": 0
  },
  "schemaVersion": 1,
  "skill": [
    {
      "agents": "Claude Code",
      "path": "/home/you/.claude/skills/sidelit",
      "status": "custom"
    }
  ],
  "version": "0.12.2",
  "waiting": {
    "count": null,
    "problem": "the list cannot be read"
  }
}
```

## Formats

Each format Sidelit writes or exchanges has one small integer version. It changes only when an older reader could misread the data; a new field does not change it. A file or message with no version is read as what 0.12 wrote, version 1. Readers pass over fields they do not know. Copies of what 0.12 wrote and sent, made by 0.12's own code, are in `tests/fixtures/compat/0.12`, and tests read them with this version's readers. `tests/fixtures/compat/0.12.4` adds the recovery checkpoint 0.12.4 writes, which can hold an unsent request. `tests/fixtures/compat/0.9.1` and `tests/fixtures/compat/0.10.0` hold what those releases wrote with their own code: the notes, a mark, a recovery checkpoint, and the window's preferences (`local-storage.json`, written by hand, for neither release had a Rust writer for them).

| Format | Where | Version | Fields it does not know | From a newer version |
| --- | --- | --- | --- | --- |
| Review notes | `review/notes.json` in the app's data folder | `version`, 1; 2 when the delivery record is a batch to Claude Code (`attempt.route` `"claude"`, its `ack` `taken`, `started`, or `settled` with `delivery` `hook`; the receipt's `revision` and `final` are not saved) or a Pi batch whose turn ended (`ack.status` `settled`), which 0.12.19 and earlier would refuse to read; otherwise 1. So after Pi finishes a turn with a batch, a 0.12.19 the person went back to leaves Notes alone until that delivery record is removed in the newer app | Passed over in a note; kept, at the top and in the delivery record, when the file is written again | Not read, written, or deleted, Delete all included. The Notes panel says so; Copy Diagnostics names it. |
| Private Scorro annotations | `annotations/<document-id>.json` in local app data, 0600 in a 0700 directory. The ID is the SHA-256 digest of the canonical local path. Per document, up to 2 MiB and 512 items including the draft. `highlights` holds Scorro v1 anchors. Each item in `notes` has an ID, kind (`thought` or `question`), passage and text up to 2,048 UTF-16 units. A saved question may have a local `answer` or a `linkedAnswer` with a different document ID, never both. Adding the first cross-document answer upgrades the record to v2 so older apps preserve it and report a newer format. Undo retains v2. The optional `draft` holds one unfinished note. Optional `bookmarks` count toward the same limit. Each contains a `passage` anchor and integer `offset` from 0 to 1,000,000 in millionths of the block height. No age-based pruning. Clearing the last item deletes the file. | `version`, 1 or 2 on the file and 1 on each anchor | Preserve unknown fields on surviving records, including nested anchors. Invalid records stay untouched. | Newer files and anchors stay untouched, including on clear. Scorro reports this and leaves the document readable. |
| PDF marks | The private annotation record above also accepts PDF anchors. The revision is the SHA-256 digest of the original bytes. The block is a zero-based page. A `pdf-text` anchor stores page-local UTF-16 text offsets and exact evidence. A `pdf-page` bookmark uses the page label as evidence and zero offset. An unfinished note edit can include the original note ID in `editing`. Remote and pathless selections keep marks only until the tab closes. | Same versions as private annotations | Display marks from earlier versions separately and disable their jumps. | Same protections as private annotations. |
| Reading places | `reading/places.json` in the app's data folder, 0600 in a 0700 folder, written by temporary file and rename. `{"version":1,"entries":[…]}`, newest `updated` first, at most 500 documents and 5 MiB. Each entry has a canonical local `path` (up to 4096 UTF-8 bytes, no control characters), `updated`, optionally `seen` with `at` and `hash` (lowercase SHA-256 of the UTF-8 text), optionally `handed` for a handoff still unread, and optionally `read`, `edit`, and `source`, each with a `block` (zero-based Markdown block or Source line, or one-based body descendant in HTML and MDX up to 100000 with zero for the top) and `offset` in millionths of its height, 0 to 1000000 (in a preview the reference point is 64 pixels below the top). The optional `scorro` object has a zero-based block and offset in millionths, a disk or tab-specific draft revision of at most 128 ASCII bytes and optional `total` (number of blocks, greater than the saved block and at most 4,194,304), `end`, `character`, `fingerprint` (16 lowercase hex digits) and `unique` (requires fingerprint). Block and UTF-16 character indices are bounded by 4,194,304. For local PDFs, the optional `pdf` object stores a one-based `page` up to `total` pages and the zoom `level` from 0 to 8. Earlier readers may drop optional positions on write. Times are milliseconds since 1970. No document text or remote identities. | `version`, 1 (absent means 1). Tested against `tests/fixtures/compat/reading-1/places.json` | Passed over and dropped on write. An invalid entry is left out. | Never read, rewritten or deleted. The window says so once. |
| Request history | `history/requests.json` in the app's data folder, written by temporary file and rename: `{"version":1,"entries":[…]}`, newest first, at most 100 entries and 4 MiB; an entry is `id`, `intent` (`explain`, `review`, `edit`), `instruction`, `quote` (`type`, `text`, `prefix`, `suffix`), `document` (`path` or `url`, `format`, `unsaved`, `changes`), `target` (`label`, `route`, `agent`, `machine`), `sent` (milliseconds), `state` (`settled`, `waiting`, `failed`, `uncertain`), and for an Explain or Review `answer` (`state`, `text` at most 64 KiB, `cut`, `stopped`). A `path` may be a `remote://MACHINE/PATH` identity. Never the unsaved changes (only `changes`), a document capture, a verdict, or an unsent draft | `version`, 1 (absent is read as 1). Tested against `tests/fixtures/compat/history-1/requests.json` | Kept at the top and in each entry, when the file is written again; an entry with a value this version does not know (an intent, a state) is left out, and so is one that cannot be read | Not read, rewritten, or deleted, not even by Clear History; the window says so once, and Copy Diagnostics names its version. |
| Update channel | `updates/channel.json` in the app's data folder, one private file (0600 in a 0700 folder), written by temporary file and rename: `{"version":1,"channel":"stable"\|"nightly"}`; absent means Stable. The feed each channel checks is fixed in the app, never sent by the window | `version`, 1 (absent is read as 1) | Kept when the file is written again | Not read, rewritten, or deleted; Stable is checked until the person removes the file, and Settings says the choice was left alone. |
| Review marks (saved baselines) | `review/baselines/HASH.json` | `version`, 1 | Passed over; not kept when the entry is replaced | Not read, replaced, deleted, or pruned. The window says so once when the document opens; Copy Diagnostics counts them. |
| Recovery checkpoint | `recovery/session.json` | `version`, 1 | Kept at the top when the checkpoint is written again; passed over in a document, draft, or unsent request, which are rebuilt from the window | Not read or written; recovery stays off and cannot be turned on. It is not taken for a copy that never chose, so recovery is not on by default and the footer does not say it is. The window says so at start and in Session & Recovery. Delete and Turn off still remove it, because the person chooses them. |
| Error log | `logs/sidelit.log`, one JSON line each | `v` on each line, 1 | Passed over | The line is shown as "an entry from a newer Sidelit". The log is bounded and rotated as before. |
| Window preferences | The window's localStorage: appearance, text size, fonts (below), reading width, default PDF layout (`pdfContinuousScrolling` defaults to true), whether to notify when a document arrives, whether the text caret blinks, Show switches, the set-up notice, the notice that recovery is on, remembered machines, the session chosen for each project | `storageFormat`, 1, written with the first preference saved | A Show switch it does not know is kept | Not read or written; the window starts from its defaults. Copy Diagnostics names it. |
| Appearance | Window preference `appearance` holds `{"v":1,"mode":"system","light":"stillwater-light","dark":"stillwater-deep","legacy":"system"}`. The old key `themePreference` holds the same word as `legacy`. | `v`, 1 (absent means 1) | Other fields are passed over. Unknown theme ids stay in their slots until replaced. The rules below apply on downgrade. | Both keys are left alone. Settings and Copy Diagnostics say changes last until quit. |
| Scorro reading settings | The optional `openMarkdownInScorro` flag defaults to true. An explicit string `false` selects the classic workspace with its temporary reader preview. The default workspace keeps PDF page and zoom in memory for each open tab. No PDF data enters the recovery or reading records. Remote positions stay in memory. Remote and clipboard annotations expire when their tab closes. Window preference `scorroAppearance` holds the page theme, Plex typeface, size (`null` follows the available width), line and paragraph spacing, maximum width, weight, alignment, progress visibility, margin marks and automatic position recall. Saved only after a change, independently of editor preferences. | `v`, 1 (absent means 1) | Unknown fields are ignored and kept. Invalid values fall back to the corresponding reading default. | Left alone. Reading settings explains that changes last only for the current session. |
| Font choices | Window preferences `uiFont`, `readingFont`, and `codeFont` each hold `{"v":1,"choice":"sidelit"}`, with `"system"` or `{"family":NAME}` also accepted for `choice`. A name is at most 128 characters. A missing font stays saved. | `v`, 1 (absent means 1) | Passed over. Without `uiFont`, Sidelit reads the old `interfaceFont`. Choosing the bundled or system interface font still writes `plex` or `system` there. A named family leaves that key alone so older versions see their last supported choice and skip the new keys; `uiFont` then also holds `legacy`, the word that key held, and when an older version has since changed it, the old key's choice wins. For the two choices both know, the old key wins whenever it is there. | Left alone, including the old key for a newer `uiFont`. Settings explains that changes to that choice last only until quit. |
| Machine tints and what the sidebar shows | The window's localStorage, `remoteMachineLooks`, beside `remoteMachines` (the remembered labels, still a list of names an older Sidelit reads as before): `{"v":1,"tints":{LABEL:SWATCH},"shows":"this"|"all"}`, a tint only for a remembered machine, at most 8 | `v`, 1 (absent is read as 1) | A tint for a label that is not one, or a swatch this build does not know, is left out; other fields are not kept | Not read or written; the switcher uses no tint and shows one machine, a change lasts until Sidelit quits, and the menu says so. |
| Remembered frame color | `frame-color` | 1, by the file name | Not applicable: the whole file is one color | A later format would use another name. |
| Launch frame | `frame-appearance.json` in the app's data folder, a private cache (0600) of `{"version":1,"mode":"system","light":"#eaedf6","dark":"#11131b"}`. Each color is exactly `#rrggbb`. | `version`, 1 (absent means 1) | Passed over. macOS decides which color to use for System at launch. | Left alone. The window falls back to `frame-color`, then the first-launch color. |
| Pi agent folder | `integrations/pi-agent-folder` | 1, by the file name | Not applicable: one path | A later format would use another name. |
| Optional Rex integration | `integrations/rex.json`, 0600 in a private folder, up to 4 KiB. `enabled` is a boolean. A missing file permits discovery. | `version`, 1 | Preserve extra fields. | Leave the file untouched, skip Rex and report the problem in Settings. Older builds without the switch ignore this file. |
| Rex's folder | `integrations/rex-folder` | 1, by the file name | Not applicable: one path | A later format would use another name. |
| Machines added over SSH | `integrations/ssh-machines`, 0600 in a 0700 folder: `{"version":1,"machines":[DESTINATION,...]}`, at most 16, each `USER@NAME` or `NAME` of 1 to 64 ASCII letters, digits, `.`, `_`, `-` | `version`, 1 | A name that is not a destination is left out; other fields are not kept when the file is written again | Not read, written, or deleted; no machine is listed from it, and adding or forgetting one says a newer Sidelit saved them. A file that is not private, is a link, or is too large is not used either. |
| Installed package manifest | `.sidelit.json` in each installed package | `.format`, 1 (0.12's has none) | Other names that start with a dot are passed over | Setup and the app treat the package as the person's own and leave it alone. |
| App instance record | `instances/PID.json` | `v`, 1 | Passed through by `doctor` as it is | Passed through as it is. |
| Pi extension registration | `/tmp/sidelit-pi-UID/ID.sock.json` | `protocol` and `oldestProtocol`; none is 0.12's, protocol 1. `answers: true` when it gives Pi's answers | Passed over | See [The agent link](#the-agent-link). |
| Pi link messages | One JSON line each way on the registration's socket | `v`, see [The agent link](#the-agent-link) | Kept in a request; passed over in a reply | A request is refused before anything is sent or recorded. A receipt in a newer protocol is not used, and the request stays an attempt, since it may have reached Pi. |
| Preview bridge messages | `postMessage` between the window and `sidelit.js` | `v`, 1 | Passed over | Not acted on, either way: the window says to update Sidelit, and `sidelit.js` ignores a newer window's messages. |
| Host protocol | The Sidelit host's connection and socket | `v`, 1; see [docs/host-protocol.md](docs/host-protocol.md#versions) | Passed over | The app says the host is newer and to update Sidelit. |
| Host's documents waiting | `$XDG_STATE_HOME/sidelit/waiting.json` | `version`, 1. An entry for a code or text file has the same fields as one for Markdown and did not change the version: a 0.12.20 host reads it as an entry like any other, and the app it lists it to leaves out a path that is not Markdown | Kept, at the top and in each entry, within the same bound | Left untouched and reported on standard error; the host keeps nothing more. |
| Host's tailnet switch and paired devices | `$XDG_STATE_HOME/sidelit/tailnet.json`, only when the person turned the opt-in tailnet listener on: `{"version":1,"on","port","ownerID"?,"devices":[{"label","at","sha256","node","inboxOnly"?}]}`, each device’s token digest and never the token, and the node Tailscale named when it paired | `version`, 1 | Passed over, and kept when the file is written again unless that would pass its 16 KiB bound; a device entry that cannot be read is left out, so it lets no one in | Left as it is, never read, written, or deleted: the listener stays off, and `setup --tailnet`, `pair`, and `unpair` say the file is from a newer Sidelit. |
| Host device inbox | `$XDG_STATE_HOME/sidelit/.sidelit-inbox` holds a private index and frozen bodies. See [device inbox](docs/host-protocol.md#device-inbox). | Binary prefix v1, index `version` 1 | Unknown index and entry fields preserved | Unknown index version reported and left untouched. |
| Host protocol on the tailnet | A device uses `pair` before `hello` for full access, or `inboxPair` before `inboxHello` for its own inbox. Neither token works in the other mode. | `v`, 1, as the host protocol | Passed over | See [Devices on the tailnet](docs/host-protocol.md#devices-on-the-tailnet); a host from before it answers `pair` with the connection closed, since only a good `hello` is answered. |
| `--json` output | Standard output | `schemaVersion`, 1 | Not applicable | Not applicable. |
| Review channel on a Mac | A socket `review.sock` in a private folder `sidelit-review-*` the command makes in the temporary folder, one JSON line each way | `v`, 1 | Passed over | A verdict line of another version is not used, and the command says it got no verdict. |
| Handoff receipt | A temporary file between the command and the running app | None | Not applicable | **Left without a version.** The command waits for exactly `OK`; a version would break an older command handing over to a newer app. |

The unsent request in the recovery checkpoint (`session.unsent`, written by 0.12.4 only when there is one) did not change the version. 0.12.3 and earlier refuse a checkpoint with a field they do not know: they say the data cannot be read and offer to delete it, and write nothing over it, so they do not misread it. Version 2 would not have helped them, since they refuse that too, and 0.12.4 already writes `unsent` under version 1. From this version on, readers pass over fields they do not know, so this is the last field that locks out an earlier release once that release reads with this version's rules; 0.12.4 itself still refuses one.

Not versioned, and not listed: the calls between the window and the app's own Rust side (Export as HTML, Print, restarting after an update, and the rest), which ship together and are never mixed across versions; and a page written by File → Export as HTML… or a document Save writes, which belong to the person and are read by browsers and editors, not by Sidelit.

Where they are: the app's data folder is `~/Library/Application Support/app.sidelit.desktop` on a Mac. The bounds and privacy of each store are unchanged: see [docs/limits.md](docs/limits.md) and [docs/safety.md](docs/safety.md).

### Appearance preferences

`storageFormat` stays at 1. The three choices are independent. The mode is `system`, `light`, or `dark`. Light themes are `stillwater-light` and `light` (Fold Light). Dark themes are `stillwater-deep`, `stillwater`, and `dark` (Fold Dark). An unknown theme id uses the default for its slot while this version runs.

Without a usable appearance record, Sidelit reads `themePreference` in memory as follows.

| Old value | Mode | Light theme | Dark theme |
| --- | --- | --- | --- |
| Missing or invalid | `dark` | `stillwater-light` | `stillwater-deep` |
| `system` | `system` | `stillwater-light` | `stillwater-deep` |
| `stillwater-deep` | `dark` | `stillwater-light` | `stillwater-deep` |
| `stillwater` | `dark` | `stillwater-light` | `stillwater` |
| `stillwater-light` | `light` | `stillwater-light` | `stillwater-deep` |
| `dark` | `dark` | `light` | `dark` |
| `light` | `light` | `light` | `dark` |

Only a deliberate choice writes the two keys. `legacy` and `themePreference` are `system` or the pinned theme's id. An older app follows System with its own pair. If it changes the old key to a valid value different from `legacy`, that choice wins on return. A pinned theme sets the mode and just its own slot. System changes only the mode. A newer record version takes precedence over this rule and leaves both keys untouched.

## How the promises are checked

Two checks, both in CI on every pull request.

- **Frozen copies.** What 0.12 wrote and sent, made by 0.12's own code, is kept in `tests/fixtures/compat` (`0.12`, `0.12.4`, `history-1`, `reading-1`) and never changed. Tests read it with this version's readers. The window tests also read and reproduce the `appearance-1` fixture.
- **The previous release, both ways.** `scripts/compat.py` (the `compat` job) checks out the newest release tag before this version and runs the two against each other:
  - Saved files: each release's real writers write every saved format of the app and of the Sidelit host (notes, marks, the recovery checkpoint, the reading places, the request history, the update channel, the error log, the frame color and launch cache, the three files under `integrations`, the installed package's manifest, the host's list of documents waiting and its tailnet file) and the other release's real readers read them. This version must read every format the previous release wrote. The previous release must read every format this version writes, or leave it alone as a newer version's, and no read may change a file.
  - The appearance preference writer and reader against the other release's, through `themePreference` for releases before the two pickers.
  - The Pi extension and the messages the app sends it, and `sidelit.js` and the window's reader of it, each release's against the other's.
  - The Sidelit host: this version's tests of the real host, run against the previous release's host, and the previous release's against this host.

A release from before the check was added cannot write or read saved files and cannot have its tests run against another host. The script says so for each such part (`SKIPPED`, in the output and in the job's summary) and does not count it as a pass. The first release that has the check takes part in every part with no change. Until then: the previous release's Pi extension and bridge are checked against this version's messages, and this version's host against the previous release's host; not checked are this version's reading of the previous release's saved files, the previous release's reading of this version's, this extension against the previous app's messages, and the previous app against this version's host.

The host's own end-to-end tests (`host/tests/host.rs`) run only this version's host binary.

## The agent link

The Pi extension's registration names the newest protocol it speaks, `protocol`, and the oldest, `oldestProtocol`; so does its answer to a ping. This app speaks protocol 1 only. Before every send, and in `doctor`, the app compares: when the extension's newest protocol is older than any this app speaks, or its oldest is newer, the request is not sent, nothing is recorded as a delivery attempt, and the window says which side to update:

- Older: "The Pi extension in this session is older than this Sidelit can use, so nothing was sent. Update it with Tools → Set Up Agents… (or sidelit setup), then run /reload in Pi." The composer and Notes offer **Set Up Agents…**.
- Newer: "The Pi extension in this session is newer than this Sidelit can use, so nothing was sent. Update Sidelit with Sidelit → Check for Updates…." Setup is not offered, because it would put back an older extension.

A request carries `v` only to an extension that named a protocol: the 0.12 extension knows a resent request by its exact bytes, so a field added on a retry would make it refuse. The current extension takes `v` off before that check and answers with `v` only when the request had one. It refuses a `v` it does not speak, records nothing, and says which side to update. The app checks the session again when the person sends, against its registration at that moment: when the extension was replaced since the list was made, nothing is captured or sent, a request is not kept, and a Notes batch saved for this send is taken back, so its notes can be sent again. A batch saved by an earlier try stays an attempt, since that try may have reached Pi.

Which work together, tested in `tests/pi-bridge.test.ts` (0.12's extension is kept in `tests/fixtures/compat/0.12/pi-sidelit`) and in `agents::tests`:

| App | Extension | Works |
| --- | --- | --- |
| This version | This version | Yes, protocol 1, with `v`. |
| This version | 0.12 | Yes, protocol 1, without `v` in requests. |
| 0.12 | This version | Yes: 0.12 sends no `v` and reads the answers it always did. |
| 0.12 or this version | A later one that no longer speaks protocol 1 | This version says to update Sidelit; 0.12 says the bridge needs an update in `doctor` and is refused when it sends. |

The Sidelit host: the app connects to a host only if its `hello` lists protocol 1. When it does not, the app says "The Sidelit host on MACHINE is too old for this Sidelit" with the command to run there to update it, or "… is newer than this Sidelit" and to update Sidelit. The host protocol stays at 1 in this version.

Requests to Pi through the host are new messages within protocol 1 ([Requests to Pi](docs/host-protocol.md#requests-to-pi)), so no older reader could misread one: a host that can pass them lists `piRequests` in its `hello` under `capabilities`, and the app asks only such a host. Tested in `remote::pi::tests` against a stand-in for 0.12.6's host, and in the host's tests:

| App | Host | Works |
| --- | --- | --- |
| This version | This version | Reading, and requests to Pi there. |
| This version | 0.12.7 or earlier | Reading. Requests are off for its documents, with "The Sidelit host on MACHINE is older than this needs. Run the install line there again, then sidelit-host stop there; Sidelit starts the new host when it reconnects." and the install line in the footer; nothing is asked of the host. |
| 0.12.7 or earlier | This version | Reading. That app passes over `capabilities` and never asks; requests about its documents stay off as they were. |

Claude Code and Codex in a Rex pane (`src-tauri/src/panes.rs`) have no link and no protocol: the request is typed into the pane as the prompt **Copy as prompt** gives, whose wording is not promised beyond its first words, `Sidelit feedback [ID]` ([Also promised](#also-promised)). Nothing is saved or exchanged with a version, and nothing is installed in the agent. What Sidelit depends on, and what it does when that changes: Rex's `block.event` paste event, `com.superlogical.terminal.write`, `process`, `program_status` (OSC 7501 states `idle`, `working`, `done`, `blocked`, `error`), `modes`, and `format`/`blob_read`, through `rex api call` with `--autostart=false`; the app name each agent reports (`claude-code`, `codex`); and how each draws its input box. When any of these is missing or reads differently, Sidelit types nothing and says why. Tried on 2026-12-09 with Rex on arthur, Claude Code 2.1.340, and Codex (see `ROADMAP.md`, "What Rex really does"). A pane on another machine is reached through `rex --server MACHINE`, not the Sidelit host, so the host's version does not matter for it.

Pi's answer to an Explain or Review is a new message within protocol 1, so no older reader could misread it. The extension that gives answers says `answers: true` in its registration and answers `{"v":1,"op":"answer","id":ID}` with `{"v":1,"id":ID,"status":"answered","text":"…","cut":false}` (at most 64 KiB of UTF-8, cut at a character boundary, `cut` true when it was longer, and `"stopped":true` added when the run was aborted or its last message failed), `{"status":"waiting"}` while the request's run goes on, `{"status":"none"}` when it kept no answer (a Change, a batch, a run that ended with no words, or a reload since), or the same error as `status` for an ID it has no receipt for. The text is kept only in the extension's memory, never in Pi's session through the extension (it is already in Pi's own session file). The app asks only an extension whose registration says `answers: true`, only for an Explain or Review it sent to that session, once when the turn ends and again only on the person's word, and reads a reply line of at most 6 × 64 KiB + 4 KiB, cutting the text again past 64 KiB. Through a host, the message is `piAnswer`, and a host that can pass it on lists `piAnswers` in its `hello`. Tested in `tests/pi-bridge.test.ts`, `agents::tests`, `remote::pi::tests` (against a stand-in for 0.12.11's host), and the host's tests:

| App | Extension or host | What happens |
| --- | --- | --- |
| This version | This version's extension | The answer shows under the request when Pi's turn ends. |
| This version | An extension from 0.12.11 or earlier | It is never sent `answer`. The request says "Answers appear in Pi.", as before, with no error. |
| This version | A host from 0.12.8 to 0.12.11 | It is never sent `piAnswer`. The request says the host on that machine is older than this needs to bring Pi's answer here, and that answers appear in Pi there. |
| 0.12.11 or earlier | This version's extension or host | That app passes over `answers` and `piAnswers` and never asks; it says what it always said. |

Reviews (`sidelit review`) are new messages within protocol 1 ([Reviews](docs/host-protocol.md#reviews)), so no older reader could misread one. An app that takes reviews lists `reviews` under `capabilities` in its `hello`, and so does a host that can pass them; a host sends `reviewRequest` only to an app that listed it. Tested in the host's tests with a stand-in app of each kind and a stand-in for an older host:

| Command | Host | App | What happens |
| --- | --- | --- | --- |
| This version's host | This version | This version | The review shows in the window; the verdict returns as the command's output. |
| This version's host | This version | 0.12.12 or earlier | The host sends nothing; the command exits 1 at once, "the Sidelit app is too old for reviews". |
| This version's host | 0.12.12 or earlier | Any | That host refuses an op it does not know; the command exits 1 at once, "the Sidelit host on this machine is too old for reviews". |
| 0.12.12 or earlier | This version | This version | Has no `review`; `sidelit review` would open a file named `review` there. |
| This version's app, on a Mac | | 0.12.12 or earlier running | The older app refuses the review's flag as an unknown option in its receipt; the command exits 1 at once, "the Sidelit app is too old for reviews". The receipt's mapping is tested (`main.rs`); the older app itself needs a Mac. |

Pi's review tool, `sidelit_review`, is in the Pi extension from this version (after 0.12.13); an older extension has no such tool. It runs `sidelit review --from 'Pi: LABEL' --json -- PATH` through Pi, finding `sidelit` in `/Applications/Sidelit.app`, then `~/Applications/Sidelit.app`, then `~/.local/bin/sidelit` (these three always, even when the project folder is the home folder or `/`), then on `PATH`, never through a relative `PATH` entry or one that is in, or leads into, the session's project folder. It has no link or protocol of its own: the command's output and codes ([`sidelit review`](#sidelit-review)) are what it relies on. Its parameters are a JSON schema:

| Parameter | |
| --- | --- |
| `path` | Required. The Markdown file to review, relative to Pi's working folder or absolute; a leading `@` is dropped. |
| `label` | Optional. A few words shown after `Pi:` in the window, control and direction characters made spaces, the whole cut at 40 characters. |

Its result is `{"content": [{"type": "text", "text": TEXT}], "details": {"verdict": VERDICT}}`, with `"isError": true` added only when Sidelit could not take the review (no `path`, or the command exited with neither 0 nor 1). `VERDICT` is `approved` or `changes` only when the command exited 0 with its documented line, at most 256 KiB of output, and a text whose first line matches, and `TEXT` is then that text; in every other case `VERDICT` is null and `TEXT` says there was no verdict, that no verdict is not approval, and to ask the person.

Code and text files from another machine are served within protocol 1 by the messages that serve Markdown (`open`, `read`, `watch`, `openRequest`, the list of documents waiting), so nothing new can be misread; what is new is which paths they carry. A host that serves them lists `textFiles` under `capabilities` in its `hello`, and so does an app that shows them; a host serves, sends, and lists one only to an app that listed it, and an app asks only a host that did, also about a file it already has open ([Code and text files](docs/host-protocol.md#code-and-text-files)). A link from an open document to a hidden file, or into a hidden folder below the folder that admits it, is granted only after the person's yes in a native dialog. Tested in the host's tests with a client of each kind, and in `remote::tests` against this version's host and a stand-in for an older one:

| Command | Host | App | What happens |
| --- | --- | --- | --- |
| This version's host | This version | This version | A code or text file an agent hands over, or one a report there links to under the app's folder rule, opens in Source, read only. With no app connected it waits on the list. |
| This version's host | This version | 0.12.20 or earlier | Markdown exactly as before: that app is never sent a code file's `openRequest`, never sees one on the list of documents waiting (nor in its count), and is answered `not_supported` if it asks for one, as it always was. With only such apps connected, `sidelit -- main.rs` there exits 1 at once, "the connected Sidelit app is too old to open code and text files from this machine; nothing was opened or kept". With no app connected, the file is kept, and listed only for an app that can open it. |
| 0.12.20 or earlier | 0.12.20 or earlier | This version | Markdown as before. The older command refuses a code file itself (exit 2). The app asks that host for no code or text file and sends it no such path: a link to one says "The Sidelit host on that machine is too old to open code and text files. Run the install line there again, then sidelit-host stop there; Sidelit starts the new host when it reconnects.", and so does reading, opening, or watching one that was opened from a newer host under the same label before (the tab keeps its last text, and its watch is armed again only for a host that lists `textFiles`). A code file such a host named in an `openRequest` or on its list would be refused, not opened. The sentence names both steps because a host that is running keeps its version when the install line is run again. |
| This version's host | 0.12.20 or earlier, still running | Any | The command reaches the older host, which answers `not_supported`: "the Sidelit host cannot open this file; nothing was opened", exit 2. |

Requests to Claude Code through the host are new messages within protocol 1 ([Requests to Claude Code](docs/host-protocol.md#requests-to-claude-code)), so no older reader could misread one: a host that can pass them lists `claudeRequests` under `capabilities` in its `hello`, and the app sends `claudeSessions`, `claudeSend`, `claudeStatus`, or `claudeAnswer` only to a host that did. The host answers with codes, never sentences; the app says a code it knows in its own words, and treats one it does not know as it must: a reason a session cannot take a request is still a reason, and a refusal of a send it does not know may have reached the session, so that request is never sent again. The hook's files on that machine have their own format version ([Requests to Claude Code](#requests-to-claude-code)), which the host reads as the app reads them on a Mac.

| App | Host | What happens |
| --- | --- | --- |
| This version | This version, requests on there | For an open Markdown document there, the picker lists the Claude Code sessions on that machine whose folder holds it, beside Pi's there. One request goes through the host and that session's hook; its states and its answer come back the same way. |
| This version | This version, requests off there | Nothing is listed and nothing is said of Claude Code requests, except a session that is running with its hook (one started before the entries were removed). `sidelit-host setup --claude-requests`, run by the person on that machine, turns them on; the app never does. |
| This version | 0.12.21 or earlier | Nothing is listed, and that host is asked nothing about Claude Code. Its `sidelit-host` knows no `--claude-requests` (exit 2) and its hook does nothing for the five events. Run the install line there again, then `sidelit-host stop` there; Sidelit starts the new host when it reconnects. The composer's empty picker says that, in place of naming `setup --claude-requests`, because the app knows from `hello` that the host did not list `claudeRequests`. |
| 0.12.21 or earlier | This version | That app passes over `claudeRequests` and never asks; everything is as it was. A session there with the hook waits for a request no app sends. |
| This version's hook | A host older or newer than the hook's files | The host lists the session with `why` `claude_hook_older` or `claude_hook_newer`, sends it nothing, and never changes or removes its files; the app says which side to update. |

The host checks a session's extension as the app does, and refuses one it cannot use with `extension_older` or `extension_newer` before anything is written; the app then says which side to update: an older extension with `sidelit-host setup` on that machine, and for a newer one the host there, with the install line and then `sidelit-host stop`, since a running host keeps its version.

## Retiring something

Decided (SID-59, 2026-12-11).

- What the seven promises and [Also promised](#also-promised) hold stays through 1.x: every flag, exit code, and `--json` shape of the command, every saved format, and the lines, words, and limits that section names.
- Any other versioned field or protocol is retired only in a minor release, never a patch, and only after one minor release that still accepts it and says it is going, in the release notes and on this page.
- A protocol is dropped only when `oldestProtocol` has named the next one for at least one minor release, so a pair one release apart always works.
- Saved data is read by every later 1.x. A format that must change gets a new version that older readers leave alone, never a rewrite of the old one in place.
- Nothing without a version, the handoff receipt included, is retired before a major release (2.0).

## Also promised

Decided (SID-59, 2026-12-11). Agents and Sidelit's own tools stand on these, so they are promised through 1.x with the seven, and held by the same tests as the rest of this page:

- **Two endings and one start on standard error.** The host's `sidelit` ends its one line for a kept request with `kept for when one connects` or `kept in case it was not opened`, and `sidelit review` begins its line for no verdict with `sidelit: no verdict:`. The rest of those sentences may change.
- **The word `host`.** On a machine with only the Sidelit host, `sidelit --version` prints the word `host`.
- **A verdict's first line.** A verdict's Markdown begins with exactly `# Review: approved` or `# Review: changes requested`.
- **The request marker.** A request's prompt begins `Sidelit feedback [ID]`, and a Notes batch's prompt has the fixed lines `Review batch: N notes.` and, for each note, `Note N [ID] · intent`. The rest of the prompt may change.
- **Limits.** A limit documented with a flag or a format may go up in 1.x, never down.
- **Moved files.** When a saved file moves, the new version carries its data across.

## What 1.x does not promise

Decided (SID-59, 2026-12-11). The seven promises, [Also promised](#also-promised), and [Retiring something](#retiring-something) are the whole promise. Anything else may change in any 1.x release, a patch release included:

- **The look.** Colors, fonts, spacing, themes, and the appearance of a drawn page or diagram. No script reads the window.
- **The menu layout and the default keys.** Use the command, not the menus.
- **Plain-text output.** Help text, standard error, and `--version`'s line are for people, except the lines and words [Also promised](#also-promised) names. Rely on the exit codes and `--json` shapes.
- **The wording sent to an agent.** Beyond the marker and batch lines [Also promised](#also-promised) names, the prompt a request becomes is an instruction, not a format.
- **The words the window draws.** Buttons, state words, prompts, and notifications.
- **Saved files' paths.** The exact paths and folder names of saved files may change; the data moves with them.
- **What Sidelit does not own.** Rex's terminal API and Claude Code's hook input may change. When Rex reads differently, Sidelit types nothing and says why; when Claude Code's hook input does, the hook does nothing.

## Embedded Markdown handoff

The v1 reader accepts a single snapshot. The v2 reader supports refresh scoped to its original source through either a bb message port or a temporary Tern session. The optional bb session uses a private [v1 ticket exchange](docs/host-protocol.md#private-bb-tickets) outside the v2 reader. Tern v3 adds numbered filenames, index-based switching and metadata checks. Tern sessions require the matching [private command](docs/host-protocol.md#conditional-embedded-markdown) on the document machine. No network protocol change is required.

## Embedded PDF handoff

Build the Tern launcher and its reader assets together. Their private v1 page contains the whole PDF. The v2 page carries the first 64 KiB and adds a random resource key and revision to the title and byte size. The v3 page adds an ordered list of up to 16 aligned offsets and appends the corresponding blocks after the first 64 KiB. The last block can be short. Readers accept all three versions and reject unknown versions. Rebuild older assets before using adaptive delivery. The Sidelit Host wire protocol stays at v1.
