# Requests to Codex through hooks (SID-39)

**Stop at Step 1 for 1.0.** With `codex-cli 0.177.3` a request can reach an idle Codex without typing. A new request can also run **after the person quits the terminal UI**, even on a fresh connection that first asks whether the thread is loaded and idle. A hook cannot tell Sidelit that the person is still at that session. That rules out delivery under [invariant 24](safety-invariants.md#24-claude-code-requests). [Invariant 20](safety-invariants.md#20-rex-panes) confines typing to the existing Rex pane route.

## What ran

On Linux, 2026-12-12 UTC, with a private working folder, home and `CODEX_HOME` under `/tmp`. The CLI, terminal UI, hooks, queue and app server were real. A loopback Responses API stand-in returned fixed assistant messages so the test could see exactly what Codex sent to the model. It used no account or login. All prompts were test strings.

The terminal ran in a pseudoterminal, first with `--no-daemon`, then as a client of a separate `codex app-server` over an authenticated loopback WebSocket. The first prompt was a command argument. The tests used the hook, queue or server for delivery. The only draft typed in the input box stayed unsent. The Unix listener refused its socket directory in this sandbox. The Mac, its default daemon and a hosted model were not tested.

I checked `codex --help`, `codex queue --help`, `codex app-server --help`, `codex app-server proxy --help`, `codex features list` and the protocol this binary writes with `codex app-server generate-ts --experimental`. The observations below are for this version.

## 1. Can a background hook wake the terminal?

No. [Background hooks](https://developers.openai.com/codex/hooks/#how-background-hooks-run) can supply information when Codex next runs. While idle, Codex waits for the next user turn. A synchronous `SessionStart` can add developer context. Neither gives a hook a way to start a turn.

An asynchronous `Stop` waited a second, wrote a test prompt to standard error and exited 2. The terminal stayed idle. There was no new submission or model turn. Adding Claude Code's `asyncRewake: true` made no difference. The generated handler type has `async` and no wake option. A child could use the queue or app server independently, with the limits in section 4.

## 2. Can a synchronous Stop deliver the next request?

It can continue the **current** turn. The first `Stop` waited three seconds, then returned `{"decision":"block","reason":"SECOND-TASK"}` on standard output with exit 0. [Stop](https://developers.openai.com/codex/hooks/#stop) also accepts exit 2 with a reason on standard error.

During the wait the terminal showed the answer and “Working” with “Running hook” and Esc to interrupt. The input box took a draft and offered Tab to queue it. Then the terminal showed “Blocked by hook”, the reason, and another answer. The draft stayed in the box. The model got the reason inside `<hook_prompt …>…</hook_prompt>` in user input.

| Hook | Turn | What it reported |
| --- | --- | --- |
| `UserPromptSubmit` | A | `FIRST-TASK` |
| `Stop` | A | First answer, `stop_hook_active: false` |
| `Stop` | A | Next answer, `stop_hook_active: true` |

There was no second submission. This would keep a person's turn open waiting for Sidelit, give the request no turn of its own and leave no listener once Codex actually went idle. Another synchronous stop hook can also end processing with `continue: false`.

## 3. What can the hooks prove?

[UserPromptSubmit](https://developers.openai.com/codex/hooks/#userpromptsubmit) supplied `prompt`, `session_id`, `turn_id` and `cwd`. On an ordinary new turn the matching `Stop` supplied the same ids and `last_assistant_message` (nullable). A queue submission that ran had these events too. The queue id was separate. A submission shows the prompt reached that hook. Another hook can still block it. A stop can repeat, and neither event proves success.

The terminal and `codex exec --ephemeral` both gave `SessionStart` with `source: "startup"`. The event describes how the thread started. It carries no terminal id. Subagents have events of their own and can share the parent's session id. [SessionEnd](https://developers.openai.com/codex/hooks/#sessionend) can lag disconnection. Checking that the hook's parent server is running therefore says too little.

## 4. Can the queue or app server do it safely?

**Queue.** [codex queue](https://developers.openai.com/codex/cli/reference/#codex-queue) with `--thread` and the exact UUID reached an idle terminal, including one running with `--no-daemon`. The terminal showed the prompt and a new turn. There are two problems.

- `--message TEXT` exposes the prompt in process arguments. With text piped in and `--message -`, the submit hook received the literal `-`.
- The command returned success even after the standalone terminal exited and `SessionEnd` ran. A separate stdio app server reported `notLoaded` and listed the queued text. Its `thread/queue/add` accepted a second message over JSON-RPC. A fresh server listed both. On `codex resume` **both ran**, without another send. Neither enqueue used `--resume`. That flag asks for a resume as well and can still exit successfully if it fails.

**Direct input.** The [app-server protocol](https://developers.openai.com/codex/app-server/) can carry the prompt privately. A second client initialized, read the thread and sent `turn/start` with just text input and a client message id. Three cases matter.

| When sent | Observed |
| --- | --- |
| Terminal attached and idle | A new turn id, the prompt visible in the terminal, a matching submission and answer. |
| During the held `Stop` | The existing turn id. The model received the hook reason and the new prompt together. |
| Two seconds after a clean terminal exit | A client connecting for the first time still saw the thread loaded, `idle`, `canAcceptDirectInput: true`, `originator: "codex-tui"`, no parent thread. A new turn ran and both hooks fired. `SessionEnd` came later. |

In a separate run `codex queue --remote` also ran a prompt after the terminal exited. The server [keeps a thread loaded after the last subscriber leaves](https://developers.openai.com/codex/app-server/#unsubscribe-from-a-loaded-thread). The originator describes who created it. The generated `Thread` has no indication that a terminal is still attached, and `TurnStartParams` has no condition that the terminal must still be there or the thread still idle. The CLI's Unix socket and `app-server proxy` are transports for the same protocol. Opening a second session with `resume` would itself defeat the live-session check.

To repeat the decisive check in a scratch home with a local model stand-in, start a private app server and connect one `codex --remote` terminal. Let its first turn finish. Keep the `session_id` from `SessionStart`. Quit that terminal and wait for its process to exit. Only then connect a second client to the same server. Send `initialize` and `initialized`, check for the id in `thread/loaded/list`, then call `thread/read` with that `threadId` and no history. Without calling `thread/resume`, try `turn/start` with that id and a test string. Check the model input and the two turn hooks as well as the RPC reply.

## 5. How would setup work?

The [configuration reference](https://developers.openai.com/codex/config-reference/) and [hook guide](https://developers.openai.com/codex/hooks/#review-and-trust-hooks) describe `$CODEX_HOME/hooks.json` (normally `~/.codex/hooks.json`) or inline entries in `$CODEX_HOME/config.toml`. JSON has a top-level `hooks` object with an array of matcher groups per event, each with a `hooks` array of handlers. TOML uses e.g. `[[hooks.Stop]]` and `[[hooks.Stop.hooks]]`. A command handler has `type = "command"` and a `command`. The two sources combine and can run a hook twice. `features.hooks` was on here.

An untrusted run of `codex exec` skipped the test hooks. The terminal offered review. After trust in that temporary home, Codex stored a `trusted_hash` per handler under `hooks.state` in `config.toml`, keyed by source path, event and positions. Changing only the stop handler's timeout changed its `hooks/list` state from `trusted` to `modified`. The other four stayed trusted. Some isolated runs used the CLI's invocation-only hook trust bypass for these test commands. Setup would have to leave review to the person in `/hooks`, preserve other handlers' positions and never write trust or use the bypass.

## When to try again

Revisit when Codex can address a prompt privately to a live interactive session, refuse it if the session is busy or gone, and tie the submission to its own turn. Until then, a running server and an idle thread can both outlast the terminal the person chose.
