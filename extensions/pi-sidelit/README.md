# Pi ↔ Sidelit

Tested with Pi 1.4.0's official extension API. No package install is needed here;
Pi supplies the extension runtime. The desktop app has no Node runtime/sidecar.

```sh
sidelit setup --pi --skill --dry-run --json
sidelit setup --pi --skill
```

Setup uses embedded resources and preserves custom installations. In Pi run
`/reload`, then `/sidelit-status`. Verify with `sidelit doctor --project . --json`.
Alternatively start `pi -e /absolute/path/to/sidelit/extensions/pi-sidelit/index.ts`.
Run Pi in the project directory; Rex's inherited session/block IDs are advertised
automatically. No Rex extension or terminal input API is used for delivery.

The extension also gives Pi a tool, `sidelit_review` (path, optional label), that
hands a Markdown plan or report to the person and waits for their one verdict. It
runs `sidelit review --from 'Pi' --json -- PATH` (`Pi: LABEL` with a label) through
`pi.exec` with the tool call's stop signal, finding `sidelit` in
`/Applications/Sidelit.app`, then in `~/Applications/Sidelit.app`, then at
`~/.local/bin/sidelit` (those three always, whatever the project folder), and only
then on `PATH`, skipping a relative `PATH` entry and any `sidelit` found there that
is in the session's project folder or leads into it, so a repository's own
`bin/sidelit` cannot stand in for Sidelit. It returns the review's
Markdown only for exit 0 with the documented line, at most 256 KiB of output;
anything else returns a sentence saying there was no verdict, that no verdict is not
approval, and to ask the person. A Pi without `registerTool` gets the link without the tool.

On a machine with the Sidelit host instead of the app, `sidelit-host setup` installs
this extension, and the host passes the app's requests about a document it serves to
a session here whose project holds it, over the same socket, with the document named
by its path on this machine and no project root or unsaved changes. Nothing changes
in this extension for that: the host is one more client on this machine, of the same
user.

The receiver uses `/tmp/sidelit-pi-<uid>/` with 0700 permissions, a 0600 Unix
socket, and an atomic 0600 registration file. The short path fits macOS socket
limits. Startup/reload registration and shutdown cleanup are awaited. Active
connections are closed on shutdown; stale registrations are ignored by Sidelit.

One bounded UTF-8 JSONL request per connection (32 KiB), three-second idle limit.
`{"op":"ping","id":"..."}` returns `status: ready`, `protocol` (the newest
protocol it speaks, 1) and `oldestProtocol` (1), PID and busy state without
recording a receipt or prompting Pi. The registration file names `protocol` and
`oldestProtocol` too; one without them is the 0.12 extension, protocol 1.

A request may carry `v`, the protocol it is written in. Sidelit sends it only to
an extension whose registration names a protocol. The receiver refuses a `v` it
does not speak, with an error that says which side to update, and records
nothing. `v` is not part of the request: a request resent with or without it is
the same request. A reply carries `v` only when the request did.
Messages include an ID, project, document, selection, and instruction. The bridge
validates context and project ancestry, persists a receipt with `appendEntry`,
and calls `sendUserMessage(prompt, { deliverAs: 'followUp' })`. Busy sessions use
Pi's follow-up queue. No public port, authentication service, or cloud dependency.

`{"op":"answer","id":"..."}` gives Pi's answer to an Explain or Review sent
through this socket: `status: answered` with `text` (the text parts, not thinking
or tool calls, of the last assistant message of the run the request started, up to
the next user message or `agent_settled`; at most 64 KiB of UTF-8, cut at a
character boundary, with `cut: true` when it was longer), `waiting` while that run
goes on, or `none` for a Change, a batch, or a run that ended with no words. The
text is that of the last assistant message that had any, so a last message that
is only a tool call does not erase it, and `stopped: true` says the run was
aborted or its last message failed, so the text may be part of an answer. A
later turn never replaces it: a message from another extension that arrives after
Pi finished speaking ends the run too. Requests Pi takes together (follow-up mode
`all`), with nothing said between them, get the one reply each; a request taken
together with the person's own message gets `none`. Answers are kept only in this extension's memory,
for the newest 200 requests, and are gone after `/reload`; the receipt entries it
appends to Pi's session hold no answer text. The registration says
`answers: true`, so an app asks only an extension that gives them. It is one
reply to one request; there is no operation that answers back.

Review batches use `{id, source: "sidelit", projectRoot?, notes: [...]}`. Each note has the existing message shape and keeps its own ID and intent. The receiver validates every note, distinct IDs, one exact project or live-page origin, and a 30 KiB aggregate limit before recording one receipt and calling Pi once. Limits are 1–20 notes; nested batches are rejected. Existing single messages keep the same wire format. Update the installed extension and run `/reload` before using batches; older receivers reject them without sending a prompt.

Acknowledgments:

- `received` + `submitted`/`queued`: the bridge recorded the message and invoked
  Pi's void send API. This is not proof of Pi acceptance.
- `accepted` + `consumed`: Pi emitted `message_start` for that user message.
- `settled`: an accepted message's agent turn ended (`agent_settled`). Pi finished
  its turn; this does not mean the request succeeded.
- `duplicate`: the same ID/content was previously consumed; it is not resent.
- `error`: malformed message, wrong project, reused ID with different content,
  missing receipt, or a session limit. Errors include the request ID when valid.

Sidelit polls `{ "op": "status", "id": "…" }` until the turn settles. Retries preserve
the original message ID and payload. Receipts survive reload through Pi session
entries, bounded to 2,000 per session. They are not an edit-success signal.
If Pi discards a follow-up, the receipt remains received; send a new deliberate
instruction instead of retrying the same ID. Ephemeral Pi sessions do not provide
crash-persistent receipts. OS user permissions are the trust boundary; this is
not isolation from other processes already running as the same user.

`pnpm test` exercises the socket with mocked Pi lifecycle hooks.
`scripts/companion-smoke.py` exercises an installed real Pi with a deterministic
offline provider and the real edit tool, alongside packaged WKWebView.
