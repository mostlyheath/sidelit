# Host protocol

[Overview](../README.md) · [Development](development.md) · [Roadmap](../ROADMAP.md)

Sidelit is a host and a client. The host is a headless process that serves the documents on its machine; the client is the app, which streams documents from a host. In this document "host" always means the Sidelit host process, and "machine" means the computer it runs on (Rex calls machines hosts).

The first host is the one on a remote machine, built from `host/`. It reads; it never writes a document. It can pass a request from the app to a Pi session of the same user on its machine, about a document it serves (see [Requests to Pi](#requests-to-pi)); Pi there may then change files, as it would for a request from the app on its own Mac. The one thing the host writes is its own state: the list of documents waiting and, only when the person turned on the tailnet listener, its switch, paired devices and explicitly sent [inbox copies](#device-inbox) (see [What a host keeps](#what-a-host-keeps)), and the one line of each request to the Pi session's socket. This is protocol version 1. The protocol does not depend on how its bytes are carried: today a Rex port forward, later standard input and output over SSH, or another kind of client.

## One binary, two names

The host is one static binary, `sidelit-host`. Started under the name `sidelit`, through a link to the same file, it is the machine's command for agents, with the app's own flags. There is one file to ship.

## Serving

```sh
sidelit-host serve [--root DIR] (--listen 127.0.0.1:0 | --stdio)
sidelit-host serve --detach [--root DIR] --listen 127.0.0.1:0
```

- `--root` is the one folder the host serves. It defaults to the home folder. Every path is resolved, links and `..` included, and must end up inside it. The host holds the root folder open from the start, and reads each document by opening one name at a time beneath it, refusing any link on the way, so a folder replaced by a link after a path was checked cannot lead outside. Paths that are not UTF-8 are not served, since the protocol names paths in JSON strings.
- `--listen` binds a loopback address only; any other address is refused. With port 0 the system picks one. The host then writes exactly one line to standard output, and nothing more there:

  ```json
  {"v":1,"port":40213,"token":"<64 hex characters>"}
  ```

  The token is 32 bytes from the operating system's random generator, made at start and never written anywhere else. The desktop client reaches that loopback port through a Rex forward or an approved SSH connection using `ssh -W`.
- `--stdio` speaks the protocol on standard input and output, for a connection the client opens itself, such as over SSH. It needs no token, since only the process that started the host can write to it. The host exits when its input ends.
- `--detach`, with `--listen` only, runs the host in the background. The command checks its options and root and opens the port; anything that fails there is said on standard error with exit 1 or 2, as for `serve`. It then starts the host in a child process, with hang-ups ignored until the child has left the terminal's session, and waits until the child has made a new session (`setsid`), opened the private socket, and put its standard input, output, and error on `/dev/null` (its one line goes there), its folder at `/`, and closed every other descriptor it inherited but its own sockets, its root folder, and its lock; then it exits 0, printing nothing, or 1 with one sentence if the child ended first. So no hang-up from a closed terminal or tab reaches the host, even one that comes the moment the command returns. Since both sockets are open before the command returns, `sidelit-host listening` run right after it waits for the host's answer. It first takes `host.lock` in the private socket folder (0600, never a link), waiting at most 2 seconds for another start in the background, and holds it for its life; a start that cannot take it exits 1, saying a host is already starting or running. While a host on the socket answers `listening` with a port and token, it starts nothing and exits 1: a host in the background that took the socket over would leave that one running where no one sees it. Anything else on the socket (a host on `--stdio`, or one that does not answer within 5 seconds) is taken over, as plain `serve` takes it, except a host started in the background: one that does not answer is never taken over, since it holds the lock and the start exits 1; `sidelit-host stop` ends it. It keeps running after every client has gone, as a host in a tab does, since it keeps documents handed over while no app is connected; `sidelit-host stop` stops it, and `sidelit-host doctor` gives its process id. This is how the app starts it (see the app's [connecting](development.md) notes); a host from before `--detach` exits 2 for the unknown flag, and the app then starts `serve` in a tab as before.

### Stopping the running host

```sh
sidelit-host stop
```

Stops the host that holds this machine's private socket, and nothing else. After the same folder and privacy checks as every command, it connects to the socket, sends nothing, and reads the listening process's id from the system's record of the peer (`SO_PEERCRED` on Linux, `LOCAL_PEERPID` on macOS), only when that process is this user's. It sends that one process SIGTERM, never a signal by name, and waits up to 10 seconds for that process to be gone (not for the socket to change hands, so a new host that starts at once is not taken for a failure, nor another holder for success). Exit 0 with one line naming the process; 1 with one line when no host runs, the folder is not private, the system refused the signal ("could not stop process N"), or it did not stop in time; 2 for an option. A host of any version can be stopped this way, since a host listens on its socket from its own process. A host started with `--detach` also writes its process id into `host.lock`, which it holds for its life: when the socket has no holder, or its holder is another process (a plain `serve` took the socket over), and the lock cannot be taken, `stop` opens the file as the lock is opened (never a link, a private regular file of this user's), reads the id, and, only when that process is this user's, ends it the same way, saying it was a host in the background the socket no longer reached; when the lock can be taken, no such host runs, and whatever the file says is ignored. The lock is read before the socket's host is stopped, so a host that starts in the background the moment it is gone is left alone. On SIGTERM a host ends at once: its list of documents waiting is as it was last written (every change is written whole to a temporary file and renamed, and a later host removes a temporary copy a killed one left), and the socket and `host.lock` it leaves behind are replaced or taken by the next host.

### Finding the running host

```sh
sidelit-host listening
```

Prints one line, the port and token of the host that holds this machine's socket (see [The command on the machine](#the-command-on-the-machine)), and exits 0:

```json
{"v":1,"port":40213,"token":"<64 hex characters>","version":"0.13.0"}
```

With no host listening, or only one on `--stdio`, it prints nothing to standard output and exits 1. It asks the running host over the private socket, with the op `listening`, which the host answers only with `--listen`. The socket's owner is the newest host, the one the machine's `sidelit` command reaches, so a client that connects to this port also receives the command's `openRequest`s.

The app runs `sidelit-host listening` to learn the token. Over SSH it reads the command’s output directly. Through Rex it runs the command in a new pane, reads that pane, which holds only this line and whatever the login shell printed, and closes it. It does not read the host's own pane, so nothing depends on that pane's scrollback, and a host started by hand or by another client is found the same way. Anyone who can reach the socket is this machine's user, who can already read the host's memory.

The host writes nothing about documents to standard error: no text, names, or paths. It keeps no log. The only path it ever names there is its own state file's, when that file cannot be read.

## Messages

Newline-delimited JSON, UTF-8, one message per line. Every message carries `"v":1`. Every request carries an `id`, a string or number, and its reply carries the same `id`. A message with an `op` is a request or an event; a message without one is a reply.

Readers ignore fields they do not know. A request line may be at most 256 KiB, room for a review's verdict escaped as JSON; a longer one is answered with `too_long` and the connection is closed, without reading the rest of it.

### hello

The first message on a connection. Until a good `hello`, nothing else is answered: any other first message, a blank line included, closes the connection without a reply (on the tailnet listener, `pair` may come first or a reader may use the separate `inboxPair` / `inboxHello` handshake. See [Devices on the tailnet](#devices-on-the-tailnet)).

```json
{"v":1,"id":1,"op":"hello","token":"…","client":"Sidelit 0.13.0"}
{"v":1,"id":1,"version":"0.13.0","protocols":[1],"root":"/home/me","machine":"arthur","maxBytes":16777216,"capabilities":["piRequests","piAnswers","reviews","textFiles","claudeRequests","pdfFiles"]}
```

`version` is the host's own version and `machine` the machine's name. `capabilities` lists what the host can do beyond reading Markdown; `piRequests` is [Requests to Pi](#requests-to-pi), and `piAnswers` is `piAnswer` there, Pi's answer to an Explain or Review, `reviews` is [Reviews](#reviews), `textFiles` is [Code and text files](#code-and-text-files), and `claudeRequests` is [Requests to Claude Code](#requests-to-claude-code). The app lists what it can take in its own `hello` the same way: `"capabilities":["reviews","textFiles"]`; an app that lists nothing is sent no review, and one that does not list `textFiles` is served, sent, and listed Markdown only, exactly as before. A host from before them (0.12.7 and earlier) sends no `capabilities`, and the app takes that as none; one from 0.12.8 to 0.12.11 lists only `piRequests`, one up to 0.12.20 does not list `textFiles`, and one up to 0.12.21 does not list `claudeRequests`. With `--listen`, a missing or wrong token is answered with `denied` and the connection is closed. Tokens are compared in constant time. A connection that has not completed `hello` 10 seconds after it opened is closed, however it sends its bytes. The host serves at most 8 connections at once, and, with the tailnet listener, at most 8 more from it.

### open

```json
{"v":1,"id":2,"op":"open","path":"/home/me/reports/today.md"}
{"v":1,"id":2,"path":"/home/me/reports/today.md","snapshot":{"text":"# Today\n","hash":"<sha-256 hex>"}}
```

`path` must be absolute. The reply's `path` is canonical: links resolved. Use it for every later message about the document. The snapshot is the app's own (`files.rs`): the bytes must be UTF-8, at most `maxBytes`, and `hash` is the SHA-256 of the bytes. `.md` and `.markdown` files are served as documents to every client; a code or other text file only to a client that listed `textFiles` (below); images go through `image`.

### Code and text files

A client that lists `textFiles` in its `hello` is served, by `open`, `read`, and `watch`, any file under the root that is not Markdown, HTML, or MDX, under the same rules as a document: the path resolved inside the root, the bytes UTF-8 (`not_text` otherwise) and at most `maxBytes` (`too_large`). The app shows such a file as plain text, read only. To every other client such a path is `not_supported`, as it always was, so an app from before this is answered exactly as before.

- **HTML and MDX are not served**, to any client, as text or otherwise: `.html`, `.htm`, and `.mdx` are `not_supported`. They are pages, which the app draws on its own Mac in a sandbox with the project's assets beside them; from another machine there is no such preview yet, and the same file opening as a page on the Mac and as source text from a machine would be two meanings for one name. They stay refused until a page can be served as one.
- **Known stores of keys and credentials are withheld**, with the code `withheld` (`paths.rs`, `secret`):
  - any path with a part named `.ssh`, `.gnupg`, `.aws`, `.azure`, `.kube`, or `.docker`, or with the two parts `.config/gh` or `.config/gcloud` in a row;
  - `auth.json` directly in a folder named `.codex`;
  - a file named `.netrc`, `.git-credentials`, `.envrc`, `.npmrc`, `.pypirc`, `.pgpass`, or `.credentials.json`;
  - `.env`, a name ending `.env`, and `.env` followed by `.`, `-`, `_`, or `~` and anything, except `.env.example`, `.env.sample`, and `.env.template`, which are served;
  - a name that begins with `.` and ends with `_history`;
  - `*.pem` and `*.key`, also when followed by `.bak`, `.old`, `.orig`, `.txt`, or `~`;
  - an SSH private key: a name starting `id_` with no extension, or starting `id_rsa`, `id_dsa`, `id_ecdsa`, or `id_ed25519`, unless it ends `.pub`.

  Names are compared without regard to the case of ASCII letters, on the canonical path. A hard link to one of these under another name is not known to it. This is a second line and not the boundary: it knows a secret only by these names, and a key saved as `notes.txt` is a text file to it. What may be asked for at all is the app's rule (below). Markdown is served as before wherever it lies.
- **`list` is unchanged**: folders and Markdown documents only. A code or text file is never listed, so nothing in a folder is offered for browsing but its Markdown.
- **`piSessions` and `piSend` are unchanged**: a request goes only about Markdown; for any other path they answer `not_supported`. `reviewRequest` is for Markdown only too.

The boundary is the app's, as it is for images. The host serves what is under its root to whoever holds the token, which is this user's own app. The app asks for a code or text file only when an agent on the machine handed it over (`openRequest`, or the person taking it from the list of documents waiting), or when a Markdown document it has open from this host links to it and the file is in that document's folder or below it, or in a folder the person allowed on that machine; it checks that before asking and again against the canonical path the host returns. When a part of that path below the folder that admits it begins with `.` (a hidden file, or one in a hidden folder), where the link points or where the host says it leads, the app asks the person in a native dialog naming the machine and the canonical path before it grants anything, and checks everything again after a yes; the parts of the document's own folder, or of a folder the person allowed, do not count. A folder the person allowed lets its Markdown be opened and listed, never a code file by itself, and the app's confirmation of a path the person typed or chose opens Markdown only. An app sends a host that does not list `textFiles` nothing about such a file, in `open`, `read`, or `watch`, also for one it opened from a newer host under the same label before, whose watch it does not arm again: it says the host is too old, and that the remedy is the install line and then `sidelit-host stop`, since a host that is running keeps its version. A client's capabilities are those of its first `hello`; a second `hello` is `bad_request` and changes nothing.

### PDF files

The host and client both advertise `pdfFiles` in protocol 1. Run `sidelit -- paper.pdf` on the server holding the file. The host checks the PDF header and size before sending an ordinary `openRequest` with a canonical path, no stops and both flags false. Each host independently selects the most recent eligible client. A text-only client cannot receive, list, take or dismiss a PDF. With no clients the request waits as usual. With only incompatible clients the command exits 1 and asks for an app update.

A queue acknowledgement covers the request. When its tab becomes active the client fetches the original PDF from that host. The host accepts `pdfChunk` only after the client advertises `pdfFiles`.

```json
{"v":1,"op":"pdfChunk","id":8,"path":"/home/me/paper.pdf","offset":0}
```

A success reply includes `v`, `id`, the exact `path` and byte `offset`, total byte `size`, a `revision` string and standard Base64 `data`. Read offset zero first to establish the revision. Subsequent offsets may arrive in any order and must be multiples of 1 MiB. Every chunk is exactly 1 MiB except a shorter final chunk. The file must be a regular PDF under the served root with a case-insensitive `.pdf` extension, at most 64 MiB, subject to the same credential exclusions as code. The text limit stays at 16 MiB.

The revision is an opaque 64-digit hex token derived from file identity, size and modification and change times. The host compares metadata before and after each read. The client pins one connection, checks the path, offset, size and revision throughout, verifies lengths and the PDF header, and discards incomplete or inconsistent results. Retry starts at zero. The host stores no open transfer or temporary file.

### read

```json
{"v":1,"id":3,"op":"read","path":"/home/me/reports/today.md","ifHash":"<sha-256 hex>"}
{"v":1,"id":3,"unchanged":true}
```

When the file's hash is not `ifHash`, or `ifHash` is absent, the reply is `{"snapshot":{…}}`. `path` must be the canonical path `open` returned. If it now resolves anywhere else, such as a file replaced by a link, the answer is `denied`, wherever the link points.

### image

```json
{"v":1,"id":11,"op":"image","path":"/home/me/reports/charts/run.png"}
{"v":1,"id":11,"path":"/home/me/reports/charts/run.png","type":"image/png","data":"iVBORw0KGgo…"}
```

An image a document names, for the app to draw. `path` must be absolute, and is resolved like `open`'s: inside the root after links, then read one name at a time beneath the held root without following a link. The reply's `path` is canonical. Only `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, and `.svg` files are served (any case), at most `maxBytes`; `type` is what the extension names. `data` is the file's bytes in standard base64 with padding, in the one answer line: at most about 22.4 MiB for 16 MiB of bytes, which the app's line bound allows. The host does not judge the bytes; the app reads their type from them, checks an SVG itself, and decides by its own grants whether to ask at all. Errors are those of `open`, except `not_text`. A host older than this message answers `unknown_op`; the app then shows the image's description.

### list

```json
{"v":1,"id":4,"op":"list","dir":"/home/me/reports"}
{"v":1,"id":4,"dir":"/home/me/reports","entries":[{"name":"old","kind":"folder"},{"name":"today.md","kind":"document"}],"truncated":false}
```

The folders and Markdown documents directly inside `dir`, names only, sorted, for every client. Left out: names starting with `.`, names that are not UTF-8, other kinds of file, and links that resolve outside the root. At most 1000 entries are returned, and at most 20,000 are looked at; when either bound cuts the listing short, `truncated` is `true` and the entries are an arbitrary subset.

### watch and unwatch

```json
{"v":1,"id":5,"op":"watch","path":"/home/me/reports/today.md","ifHash":"<hash from open>"}
{"v":1,"id":5,"watching":true}
{"v":1,"op":"changed","path":"/home/me/reports/today.md"}
{"v":1,"id":6,"op":"unwatch","path":"/home/me/reports/today.md"}
{"v":1,"id":6,"watching":false}
```

After a watched document is edited, replaced by a rename (how editors and atomic writers save), deleted, or created again, the host sends `changed` once its folder has been quiet for 350 ms. The client answers with `read`. The host watches the document's folder, never the file, and after each quiet period reads each watched document in that folder again: `changed` is sent only when the hash, or whether the file can be read at all, differs from the last one. Writing the same bytes again is not a change.

Give `ifHash`, the hash the client last read: if the document changed between that read and the watch, `changed` is sent at once instead of being lost. That notification can precede the watch reply. The client reserves the path before sending the request and delivers a pending change only after a successful reply. A document that does not exist yet can be watched, to see it arrive. A code or text file is watched the same way by a client that lists `textFiles`; one in a withheld store is `withheld`. Each connection may watch up to 256 documents; watches end with the connection. A watched folder that is itself renamed or replaced is not followed to its new place in this version.

### ping

```json
{"v":1,"id":7,"op":"ping"}
{"v":1,"id":7,"pong":true}
```

The client sends one every 15 seconds to notice a dead connection.

### openRequest

Sent by the host to the client when an agent on the machine runs `sidelit`:

```json
{"v":1,"id":"h12","op":"openRequest","path":"/home/me/reports/today.md","source":false,"stops":[{"find":"Results","note":"Check this"}],"append":false}
{"v":1,"id":"h12","queued":true}
```

`path` is canonical and inside the root. `stops`, `source`, and `append` mean what `--find`/`--note`, `--source`, and `--then` mean in the app's own command. The client answers `{"queued":true}` once it has queued the request; any other answer is a refusal. The host waits 3 seconds for the answer.

By default, the compatible client whose `hello` came last receives the request. The optional [targeted command](#choosing-a-live-client) selects one connection explicitly.

A request for a code or text file is sent only to a client that listed `textFiles`, the last of those to say `hello`. When clients are connected and none of them lists it, nothing is sent and nothing is kept: the command says the connected app is too old (below), since an app that cannot show the file would never list it either. An older client is therefore never sent a path it would refuse.

For an untargeted request with no client connected or none that answers within 3 seconds, the host keeps the request in its list of documents waiting (below) instead of dropping it. A client that refused it is not asked again and nothing is kept: it was there and decided. A client that answers `{"queued":true}` after the host stopped waiting has opened it after all, so the host takes the entry it kept off the list again.

### Documents waiting

Requests the host kept because no client took them. A client asks for the list after `hello`, and again after each `waitingChanged`. Nothing on the list is opened until the person chooses it.

```json
{"v":1,"id":8,"op":"waiting"}
{"v":1,"id":8,"entries":[{"id":"3f9a0c1d2b4e5f60","path":"/home/me/reports/today.md","at":1765190400,"source":false,"append":false,"stopCount":1}]}
```

Newest first, at most 200. `id` is the entry's, made by the host from the system's random generator: 16 hex characters now, at most 64 letters and digits in any version. `at` is when the host kept it, in seconds since 1970 on the machine's clock. `stopCount` is how many `--find` stops the request has; the stops themselves come with `take`. Only entries inside this host's root are listed, and an entry for a code or text file only to a client that listed `textFiles`: to any other client it is not on the list, is not counted, and `take` of it is `not_found`, so it stays for a client that can open it. When the list cannot be used (its file is from a newer host, or the state folder is not private), the answer is the code `unavailable`.

```json
{"v":1,"id":9,"op":"take","entry":"3f9a0c1d2b4e5f60"}
{"v":1,"id":9,"entry":{"id":"3f9a0c1d2b4e5f60","path":"/home/me/reports/today.md","at":1765190400,"source":false,"append":false,"stops":[{"find":"Results","note":"Check this"}]}}
{"v":1,"id":10,"op":"dismiss","entries":["3f9a0c1d2b4e5f60","77aa"]}
{"v":1,"id":10,"dismissed":1}
{"v":1,"op":"waitingChanged"}
```

`take` removes the entry for every client and returns it whole, for the client to open as it would an `openRequest`: the path is canonical and inside the root, and the fields mean what they mean there. A second `take` of the same entry, from any client, is `not_found`, so two clients never both open one. `dismiss` removes each entry named (1 to 200 ids) and says how many were still there. After any change to the list (a request kept, an entry taken or dismissed, or a late `queued`), the host sends `waitingChanged` to every client that said hello, the one that asked included; the client asks for the list again. A client that does not know these messages never asks and ignores the event. A host older than these messages answers `waiting` with `unknown_op`; a client takes that as no list.

Two hosts of the same user, such as an older one that kept its clients after a newer one took the socket, share the one file and never undo each other's changes, but each tells only its own clients that the list changed.

### Requests to Pi

Explain, Review, Change, and a general request about a document the app read from this host go to a Pi session on this machine, through the host. The host finds the sessions the Pi extension (`extensions/pi-sidelit/`) registered, under the same rules the app uses on its own Mac (`src-tauri/src/pi_link.rs`, compiled into both): each registration is a file in `/tmp/sidelit-pi-UID`, a real folder of this user's closed to everyone else, read without following a link, owned by this user and closed to others, at most 64 KiB, at most 64 of them from the first 1000 entries; its socket must be a socket of this user's directly in that folder, not a link, and its process must be running; and when the host connects, the process at the other end must be this user's. A session's `protocol` and `oldestProtocol` are checked as the app checks them. Sessions are listed and sent to only when their project (the folder Pi runs in, made canonical by the extension) holds the document.

```json
{"v":1,"id":20,"op":"piSessions","path":"/home/me/reports/today.md"}
{"v":1,"id":20,"sessions":[{"id":"3be0…","label":"Pi · reports · 0193f1aa","projectRoot":"/home/me/reports","busy":false,"protocolProblem":null,"answers":true}]}
```

`path` is the canonical path `open` returned, checked as `read` checks it: inside the root after links, a document this version serves, and the same path when resolved again. Since Pi opens it by name, it must also be the very file `read` opens beneath the root the host has held since it started, not one in a folder that has since taken the root's name; otherwise `denied`. `sessions` are sorted by label. `protocolProblem` is `older` or `newer` when the session's extension speaks no protocol this host can use; such a session is listed, so the app can say which side to update, and is never sent to. `answers` is true when the session's extension says it gives Pi's answer to an Explain or Review (`answers: true` in its registration).

```json
{"v":1,"id":21,"op":"piSend","session":"3be0…","message":{"id":"7c2e…","source":"sidelit","document":{"path":"/home/me/reports/today.md","format":"markdown","revision":4,"diskHash":"<sha-256 hex>","unsaved":false,"capturedAt":"2026-12-08T10:00:00.000Z"},"selection":{"type":"text","text":"Results"},"instruction":"Explain the selected material. Answer without editing files.","intent":"explain"}}
{"v":1,"id":21,"reply":{"v":1,"id":"7c2e…","status":"received","delivery":"submitted"}}
```

`message` is the request the app builds for a document on its own Mac, the Pi link's own message (`extensions/pi-sidelit/protocol.ts`), with the document named by its path on this machine. The host takes only one request about one Markdown document: no batch, no `projectRoot`, no `unsavedChanges` (a document read from a host has no draft), no web page, and no `op` or `v` of its own. Its path is checked as `piSessions`' is, and the session must be one `piSessions` would list for it. The host adds `v` for an extension that names a protocol, as the app does, writes the request as one line to the session's socket, and reads one answer line of at most 8 KiB, waiting at most 2 seconds each way. `reply` is that answer, passed on whole when it is a JSON object about the same request; the app reads it as it reads an answer from a session on its own Mac: received, accepted by Pi, or Pi's turn ended, which is not success.

```json
{"v":1,"id":22,"op":"piStatus","session":"3be0…","request":"7c2e…"}
{"v":1,"id":22,"reply":{"v":1,"id":"7c2e…","status":"accepted","delivery":"consumed"}}
```

The session's receipt for a request, as the Pi link's `status` gives it. It is asked only of a session whose project and the served folder overlap, one holding the other, since only such a session could have been sent a request through this host; any other is `no_session`, and nothing is sent. The app asks only about a request it sent to that session on that machine.

```json
{"v":1,"id":23,"op":"piAnswer","session":"3be0…","request":"7c2e…"}
{"v":1,"id":23,"reply":{"v":1,"id":"7c2e…","status":"answered","text":"The results section reports…","cut":false}}
```

Pi's answer to an Explain or Review, as the Pi link's `answer` gives it: `answered` with `text`, the text parts of Pi's last message in the run the request started, at most 64 KiB of UTF-8, `cut` when it was longer, and `stopped: true` when that run was aborted or its last message failed; `waiting` while that run goes on; or `none` when Pi kept no answer for it (a Change, a run that ended with no words, or a session reloaded since). It is asked only of a session `piStatus` would ask, and only of one whose registration says `answers: true`; any other is `answers_unsupported`, and nothing is sent. The host reads one answer line of at most 6 × 64 KiB + 4 KiB (the text escaped as JSON), waiting at most 2 seconds each way, and passes it on whole when it is a JSON object about the same request. It keeps nothing of it and writes nothing of it to standard error. The app asks only about an Explain or Review it sent to that session on that machine, once when Pi's turn ends and again only when the person asks. One reply to one request: there is no message that answers back.

Errors besides the table's: `no_session` when no running session with that id holds the document (nothing was sent); `answers_unsupported` when `piAnswer` names a session whose extension does not give answers (nothing was sent); `extension_older` or `extension_newer` when its extension speaks no protocol the host can use (nothing was sent); `pi_unreachable` when its socket could not be reached or is not a private one of this user's (nothing was sent); `pi_no_answer` when the request was written, or may have been, and no whole answer came back. Only `pi_no_answer`, and a connection that drops while the app waits, mean the request may have reached Pi. The app keeps every attempt's ID and payload for Retry, as it does for a session on its own Mac, and the extension knows a resent request by them.

The app holds one connection from its checks to its send: it checks that the document is open on it and sends the request, and later asks what changed, through that same connection, and asks a host that has taken the machine's label nothing about what was open on the one before.

The host keeps nothing about a request: no list, no copy, no log. It writes nothing about one, its selection, or its document to standard error. A host older than these messages answers them with `unknown_op` and does not list `piRequests` (or, for `piAnswer`, `piAnswers`); the app says the host is older than this needs before asking, and for an answer, that Pi's answer stays in Pi there.

### Requests to Claude Code

Explain, Review, and Change about a Markdown document the app read from this host can also go to a Claude Code session running on this machine, in any terminal, through Claude Code's own hooks. Nothing is typed. It is what the app does for a session on its own Mac ([Claude Code in any terminal](requests.md#claude-code-in-any-terminal)), done here by the host with the same code (`src-tauri/src/claude_sessions.rs` and `claude_link.rs`, compiled into both), because the hook's folder and socket are private to this machine's user and the app is on another machine.

The person turns it on, on this machine, with `sidelit-host setup --claude-requests`, which adds five entries to Claude Code's `settings.json` here that run `sidelit-host hook claude-code` (`--remove` takes them out; [COMPATIBILITY.md](../COMPATIBILITY.md#requests-to-claude-code) has the entries, the hook's files, and its socket's messages). Plain `sidelit-host setup` never adds them, the install script never does, and the app never changes Claude Code's settings on another machine and has no message that could. In a session started after that, the hook waits in `/tmp/sidelit-claude-UID` (on a Mac, `sidelit-claude` in the person's own temporary folder): a folder of this user's closed to everyone else, never a link, with an entry, a turns file, and a socket for each session, each 0600.

```json
{"v":1,"id":30,"op":"claudeSessions","path":"/home/me/reports/today.md"}
{"v":1,"id":30,"sessions":[{"id":"claude-6bc42abc1e9f7a0c2e57ef91","label":"Claude Code","projectRoot":"/home/me/reports","busy":false,"answers":true}]}
```

`path` is checked as `piSessions` checks it: the canonical path `open` returned, a Markdown document, and the very file `read` opens beneath the root. `sessions` are the Claude Code sessions of this user whose Claude Code is running, whose hook made an entry (so a person is at them: the hook does nothing in print mode, under an SDK, or inside a subagent), and whose folder (`CLAUDE_PROJECT_DIR`, else where it runs) holds the document, sorted by label. `id` is made by the host from the session's process and session ids, and is the only name the app has for it: no session id, process id, or socket path is sent. `label` is `Claude Code`, with the first characters of the session id when two share a folder. `why`, when present, is why nothing can be sent to it now, as a code: `claude_working` (a turn is open, and `busy` is true), `claude_not_waiting` (no hook is waiting; one waits again when a turn there ends), `claude_last_failed` (its last turn ended on an error, so none waits until its next turn ends), `claude_hook_older` or `claude_hook_newer` (its hook's files are in a format this host cannot use), or `claude_unsafe_files` (they are not private files of this user's that it can read). Such a session is listed, so the app can say why, and is sent nothing. `notice`, beside `sessions`, is `claude_folder` when the hook's folder is there and is not a private folder of this user's, `claude_folder_others` when it is another user's (off macOS it is `/tmp/sidelit-claude-UID`, a name anyone on the machine can take first; only its owner or an administrator can remove it), or `claude_no_folder` when it cannot be named; it is sent only when the request entries are on in Claude Code's settings on this machine. With them off, the host lists nothing and says nothing, except a session that is running with its hook.

```json
{"v":1,"id":31,"op":"claudeSend","session":"claude-6bc4…","path":"/home/me/reports/today.md","request":"7c2e…","intent":"explain","prompt":"Sidelit feedback [7c2e…]\nDocument: {\"path\":\"/home/me/reports/today.md\",…}\n…"}
{"v":1,"id":31,"reply":{"id":"7c2e…","status":"taken","delivery":"hook"}}
```

One request, to the session the person chose. `prompt` is what Claude Code is given: the prompt the app's Copy as prompt gives for the request, with the document named by its path on this machine, which the app checks against the request before sending, as it does for a session on its own Mac. `intent` is `explain`, `review`, or `edit`; a batch of Notes is not sent through a host (`bad_request`). The host checks `path` as `claudeSessions` does, lists again for it, and sends only to a session of that listing with that `id`, whose entry, folder, and turn it reads again just before: the same session in the same folder, not in a turn, with a hook waiting. The prompt must begin `Sidelit feedback [REQUEST]` and a line feed, hold no C0 control character but line feed and tab, no DEL, and no C1 (`claude_prompt`), be at most 48 KiB (`claude_too_long`), and hold none of Claude Code's own markers (`claude_markers`; [COMPATIBILITY.md](../COMPATIBILITY.md#requests-to-claude-code) says how they are read). One that is not is refused, never cut or cleaned, and the hook checks it again. The host then writes one line to the session's socket and reads one answer of at most 4 KiB, and the hook hands the prompt to Claude Code. `taken` means the hook took it; whether Claude Code started a turn with it comes from `claudeStatus`. A request id is sent at most once by a host for as long as the host remembers it: a second `claudeSend` with it, from any client, is `claude_already`, and writes nothing. That memory is the one described at the end of this section: its last hundred sends, gone when it stops. Past it the hook's own record still refuses an id it took before (`duplicate`, which the host also gives as `claude_already`), for the 20 requests and 48 hours its turns file holds. The app does not lean on either: it sends a request once and never replays one that may have been taken.

```json
{"v":1,"id":32,"op":"claudeStatus","session":"claude-6bc4…","request":"7c2e…"}
{"v":1,"id":32,"reply":{"id":"7c2e…","status":"settled","delivery":"hook","revision":"ended.1.48213","final":false}}
```

What the hooks have recorded of a request this host sent to that session, read from the session's turns file: `taken` (the hook took it), `started` (Claude Code started a turn with it, or took it into a turn already running), or `settled` (that turn ended, failed, or was stopped, which is not success). `revision` moves whenever the request's record does, and `final` is true once nothing more can change it: a later turn of the session ended, or the session did. Until then a turn whose end another `Stop` hook blocked can go on and end again with another last message. The host does not push any of this: the app asks, every 1.5 seconds while the request is `taken` or `started` and about every 6 seconds once it is `settled`, and stops at `final`. Asking is one short line each way and a read of one small file here; a host that pushed would have to keep a watch for every request and for every app, and re-arm it after a reconnect, to save that.

```json
{"v":1,"id":33,"op":"claudeAnswer","session":"claude-6bc4…","request":"7c2e…"}
{"v":1,"id":33,"reply":{"state":"answered","text":"The results section reports…","cut":true}}
```

Claude Code's answer to an Explain or Review this host sent to that session: `answered` with `text`, the last message of the turn the request started (the hook's `last_assistant_message`), at most 64 KiB of UTF-8, cut at a character, with `cut: true` when it was longer; `waiting` while that turn goes on; `joined` for a request taken into a turn already running, which has no answer of its own; `none` when the turn ended with no words; `failed` or `interrupted` when it ended on an error or was stopped; or `gone` when the hook no longer holds the answer. A Change has none (`claude_not_from_here`). The host asks the hook that holds the answer, and before it sends another request through that hook, which ends when it takes one, it takes the answers that hook holds, so they are not lost. The app bounds the text again, asks only about an Explain or Review it sent to that session on that machine, and asks again only when `revision` moved or the person asks.

Refusals are the [error](#errors) shape with these codes. The app says each in its own fixed words, and treats a code it does not know as one that may have reached the session.

| Code | From | Meaning |
| --- | --- | --- |
| `claude_not_listed`, `claude_changed`, `claude_not_held` | `claudeSend` | No session with that id holds the document now; it changed or ended since it was listed; its folder does not hold the document. Nothing was sent. |
| `claude_working`, `claude_not_waiting`, `claude_last_failed`, `claude_hook_older`, `claude_hook_newer`, `claude_unsafe_files` | `claudeSend` | As `why` above. Nothing was sent. |
| `claude_too_long`, `claude_markers`, `claude_prompt` | `claudeSend` | The prompt was refused as above, by the host or by the hook. Nothing was sent. |
| `claude_folder`, `claude_folder_others`, `claude_no_folder` | `claudeSend` | As `notice` above. Nothing was sent. |
| `claude_unsafe`, `claude_refused`, `claude_busy` | `claudeSend` | The session's socket is not a private one of this user's; the hook refused the request; another send to that session, or of that request, is under way. Nothing was sent. |
| `claude_already` | `claudeSend` | This host sent that request before, or the hook says it took it before. It is not sent again. |
| `claude_unsure` | `claudeSend` | The line was written, or partly, and no answer the host could read came back. The hook may have taken it. |
| `claude_not_from_here` | `claudeStatus`, `claudeAnswer` | This host has no record of sending that request to that session, or it was a Change and an answer was asked for. A host keeps its record only while it runs. |
| `claude_session_ended`, `claude_no_longer_kept`, `claude_cannot_read` | `claudeStatus`, `claudeAnswer` | The session ended before the request settled; the hook took the request and has let its record go (it keeps 20, for 48 hours); the session's files cannot be read now. The request can no longer be followed. |
| `claude_unstarted` | `claudeStatus`, `claudeAnswer` | The hook took the request, and no turn started with it. It is never said not to have been sent. |
| `claude_not_taken`, `claude_cannot_tell` | `claudeStatus` | Of a send that ended `claude_unsure`: proven not taken (the same hook still waits and its record has none of it), or not provable. |
| `claude_no_answer`, `claude_unknown` | `claudeAnswer` | The hook's answer could not be had or read; the request's record has a state this host does not know. |

Only `claude_already`, `claude_unsure`, a code the app does not know, and a connection that ends while the app waits mean the request may have reached the session; the app then never sends it again. Every other refusal of `claudeSend`, the document's own (`denied`, `not_found`, `not_supported`, `bad_request`) included, is made before anything is written to the session's socket, or is the hook's own refusal.

What the host keeps of all this is in its memory only, until it stops: for each of its last hundred requests, the ids of the session and the request, the intent, and which hook it wrote to, and for an Explain or Review the answer it took from a hook before sending the next request through it (at most 64 KiB each). Nothing of it is written to disk, and nothing about a request, a prompt, an answer, or a document goes to standard error. After a host is stopped or replaced, a request sent through it can no longer be followed from the app; Claude Code's terminal there has it. A host older than these messages answers them with `unknown_op` and does not list `claudeRequests`; the app asks such a host nothing about Claude Code and lists nothing.

### Reviews

`sidelit review` on this machine asks the person for one verdict on a Markdown document and waits for it (see [The command on the machine](#the-command-on-the-machine)). The host passes the request to the app and the verdict back, and keeps nothing: a review is never on the list of documents waiting, and none outlives the command's connection. A host may have more than one client connected, such as the Mac app and, later, an app on a phone, and nothing here assumes which or how it connected. Every client whose `hello` listed `reviews` is sent the review, and so is one that says such a `hello` while the review waits; a client that listed nothing is sent nothing. With no client connected, or none that takes reviews, the command is answered at once. Each client that answers `queued` holds the review. The first verdict from any holder is the one the command gets, and every other holder is then sent `reviewWithdrawn` with `why` `answered`, so its bar goes; a second verdict is `no_review`. A `reviewDone` ends the review for that client only: the command gets no verdict when no client holds it any more, by dismissing it or disconnecting, or on its timeout, as before.

host → app, a request the app answers like `openRequest`:

```json
{"v":1,"id":"h4","op":"reviewRequest","path":"/home/me/plans/plan.md","from":"Claude Code","timeout":3600}
```

`path` is canonical and inside the root, checked as `open` checks it; `from` is who waits, at most 40 characters with no control characters, or `null`; `timeout` is how long the command waits, 5 to 86400 seconds. Each client answers `{"v":1,"id":"h4","queued":true}`, or an error: `too_many` when 20 reviews already wait in its window, or any other code. The command is told `queued` when at least one client queued it within the `openRequest` wait. When none did, it is told `no_answer` if a client did not answer in time (that client is then sent `reviewWithdrawn` in case it queued it late), `too_many` if every client said so, and otherwise `refused`. A client slow to answer, while another holds the review, holds it too once it says `queued`.

app → host, the one verdict, at most 64 KiB of text whose first line is `# Review: approved` or `# Review: changes requested` to match `verdict` (`approved` or `changes`):

```json
{"v":1,"id":9,"op":"reviewVerdict","request":"h4","verdict":"changes","text":"# Review: changes requested\n\n…"}
```

The host answers `{"v":1,"id":9,"delivered":true}` once the command has written that it received it, within 5 seconds; `no_review` when that review is not waiting (withdrawn, ended, or already answered); `withdrawn` when the command went before it received it; or `bad_request` when the verdict and its first line do not match, or the text holds a control character other than line feed and tab (C0, DEL, or C1); the review then waits on for that client. The command checks the same again before it prints, and prints nothing when it fails. The text is passed on whole and never written to standard error.

app → host, no verdict from this client: `{"v":1,"id":10,"op":"reviewDone","request":"h4","why":"dismissed"}`, with `why` one of `dismissed`, `closed`, `quit`, or `replaced`, answered `{"v":1,"id":10,"done":true}` or `no_review`. When it was the last client holding the review, the command says why it got no verdict, in this client's words.

host → app, an event: `{"v":1,"op":"reviewWithdrawn","request":"h4","why":"withdrawn"}`, when the review is over for this client: `withdrawn` or `timeout` when the command stopped waiting (it timed out, was killed, or its connection closed), `answered` when another client gave the verdict. The app's bar says which, and a verdict sent after it is `no_review`. When a client's connection closes, it no longer holds its reviews; a review no client holds any more ends, and its command says the app quit or the connection was lost.

Each review waits at most its `timeout` and 5 seconds more on the host's side; the command gives up at its `timeout`, and its connection closing withdraws the review.

### Slow readers

Answers wait for the client to read them. Once 8 MiB of answers are waiting, the host reads no further request from that connection until the client catches up; one answer may pass that bound alone, such as a large snapshot or image. Events and `openRequest` never wait. With `--listen`, a client that reads nothing for 30 seconds while an answer is waiting is disconnected.

## Devices on the tailnet

A Linux host can listen on its own Tailscale addresses after explicit setup on that machine. A full client uses `hello` and has the same capabilities as on loopback. Sidelit on iOS uses [device inbox](#device-inbox) access, restricted to its own deliveries. On a Mac, `setup --tailnet` changes nothing.

```sh
sidelit-host setup --tailnet [--owner-id=NUMBER | --remove] [--dry-run] [--json]
sidelit-host pair
sidelit-host devices
sidelit-host unpair LABEL
```

- **The switch.** `setup --tailnet` turns it on and `--remove` turns it off and forgets every paired device. Plain `setup`, the install script, and the app never turn it on, and no protocol message does. The first time it is turned on it chooses a fixed port in 20000 to 31999 and keeps it; turning it on again changes nothing. A host that is running keeps what it started with: setup says to run `sidelit-host stop` and let Sidelit start the host again (or that the next host to start will listen). Turning it off, and `unpair`, act on the running host at once, and pairing a label again does too: the host ends the connections of every device that the file no longer lists exactly as it was (the same label and the same token), and answers no device again, though its listener stays bound until it restarts. A host does not depend on being told: it reads the file itself every second, so one that lost its private socket to a newer host still ends them. Turning it off also forgets the pairing code outstanding.
- **Tagged servers.** Use `sidelit-host setup --tailnet --owner-id=NUMBER` to pin your own positive numeric Tailscale user ID on a tagged server. Verify the ID on an untagged device you own with `tailscale status --json | jq '.Self.UserID'`. The tagged server’s own ID is refused. An untagged server allows only its own owner ID. The pin is stored as `ownerID` in `tailnet.json`. Changing it requires removing tailnet access, which clears the pin and pairings. Older hosts refuse to listen on tagged servers.
- **Where it listens.** `serve --listen` (also with `--detach`; never with `--stdio`), when the switch is on, also binds the fixed port on the machine's own Tailscale addresses and nowhere else, never `0.0.0.0`, `::`, a LAN address, or a public one. It learns them from the local `tailscaled`: `GET /localapi/v0/status?peers=false` over `/var/run/tailscale/tailscaled.sock` (plain HTTP/1.1 written by hand, 2-second waits, at most 256 KiB), reading `Self.TailscaleIPs`, and keeps only addresses inside 100.64.0.0/10 or fd7a:115c:a1e0::/48. If Tailscale is not running or signed in (`BackendState` is not `Running`), cannot be asked, lists no such address, names this machine as a tagged node with no valid owner pin, the port cannot be opened, or the state file is from a newer Sidelit, the host starts as before without the listener and `doctor` says why in fixed words; it also says so once on standard error. Starting the listener comes before the host's first line on standard output, so a command asked at once finds it. It binds every address Tailscale lists; the connection is checked by source address, so a machine whose firewall lets a packet in on another interface with a tailnet source address is outside what the host can see: Tailscale's own Linux firewall rules (its default `iptables` and `nftables` modes) drop those, and a person who turns them off or runs a custom setup must keep that guarantee. A token or a code is needed after it.
- **Who may connect.** For every connection, before one byte is read or answered, the host asks `tailscaled` who the peer is: `GET /localapi/v0/whois?addr=IP:PORT` for the connection's own address. It accepts only a peer that is a device of the same person as this machine: `UserProfile.ID` and `Node.User` both equal the pinned human owner on a tagged server or `Self.UserID` on an untagged one, no `Node.Tags`, no `Node.Sharer`, and not a node marked `ShareeNode` (a node shared in from another tailnet; Tailscale puts the mark in `Node.Hostinfo`, and it is read there and on the node). It also needs a name for the node, `Node.StableID`, or `Node.ID` without one. The peer's address must itself be a tailnet address and not one of this machine's own, so a process on this machine that dials its tailnet address is not taken for another device. Any other answer, a missing or malformed field, any failure to ask, or the switch having been turned off since, closes the connection with no reply. At most 8 connections from the tailnet are served at once; a ninth is closed with no reply. A connection that has not completed `hello` within 5 seconds (`pair` included) is closed, and the host keeps nothing of one that ended earlier.
- **Then a token.** For a full client, the first message must be a `hello` carrying a device token, or a `pair`. A missing, unknown, or loopback token is answered once with `denied` and the connection is closed; a device token is never accepted on loopback, and the loopback token never here. The token's SHA-256 is compared with every stored hash in constant time, and a device's token opens nothing from any node but the one Tailscale named when it was paired, so a token copied to another device of the same person is answered `denied` there. A device that reinstalls Tailscale and so becomes a new node pairs again.
- **Pairing.** `sidelit-host pair` asks the running host over its private socket for a one-time code and prints exactly three lines, `code: …` (10 characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, which has no 0, O, 1, or I; from the system's random generator; read without regard to case), `host: …` (the machine's tailnet name; its bound address with an explicit owner pin or when it has no name, or when the host could not bind one of the machine's tailnet addresses, in which case the address is one it did bind, so the code never goes to what else holds the port at the other) and `port: …`. The code is valid for 10 minutes and kept in the host's memory only; a new one voids the one outstanding, and five wrong codes void it too. A client that has passed the check above sends:

  ```json
  {"v":1,"id":1,"op":"pair","code":"ABCDEFGHJK","label":"Heath's iPhone"}
  {"v":1,"id":1,"token":"<64 hex characters>","label":"Heath's iPhone"}
  ```

  The label is 1 to 40 characters with no control character (leading and trailing white space is dropped). A right code is used up at once; the host makes a new 32-byte random token, stores its hash with the label and the date, and answers with the token, which it never shows again. The same connection may then send `hello` with no token. A wrong, expired, or used code is answered `bad_code` and the connection is closed; a label that cannot be used `bad_request`, with the code kept; a ninth device `too_many_devices`, with the code kept; a state file that cannot be written `unavailable`. A label paired before is replaced, so a lost token is made again. At most 8 devices are paired. `pair` is no message once the connection has said `hello`: it is `unknown_op` then.
- **Devices.** `sidelit-host devices` prints each device's label and the day it was paired in UTC, one per line, tab between; `unpair LABEL` removes the device (exit 1 when none has that label) and a running host ends its connections. Neither needs a host running.

### What the host keeps for it

One more file beside the list of documents waiting: `$XDG_STATE_HOME/sidelit/tailnet.json` (the same folder, 0700; the file 0600, written whole by temporary file and rename under `tailnet.lock`, never following a link, read only when it is a regular file of this user's that no one else can write, at most 16 KiB). `{"version":1,"on":true,"port":23456,"devices":[{"label":"…","at":1796860800,"sha256":"<64 hex characters>","node":"…"}]}`. It holds whether the switch is on, the fixed port, and for each device its label, when it was paired, the SHA-256 of its token, never the token, and the node's Tailscale name, and never a pairing code or an address. Readers ignore fields they do not know and keep them when they write; a device entry that cannot be read is left out, so it lets no one in. A file whose `version` is newer than the host's is left alone, nothing listens, and `setup --tailnet`, `unpair`, and `pair` say so; a file that cannot be read keeps the listener off, and setup says to remove it. `sidelit-host doctor` says whether the switch is on, the port, how many devices are paired, and whether the host now running is listening there, without a name or an address.

The running host's private socket answers three more ops for these commands, `{"v":1,"op":"pair"}` (`code`, `name`, `port`, or the code `not_listening` with a `reason`), `{"v":1,"op":"tailnetDrop","label":…}` (`dropped`), and a `tailnet` object in `status` (`tried`, `listening`, `reason`).

Standard error, as for the rest of the host, never holds a document's text, name, or path, and here never a token, a pairing code (after `pair` printed it), or a peer's address.

## Device inbox

```sh
sidelit send --to iphone -- report.md
sidelit send --to iphone --title "Findings" --find "Conclusion" --note "Start here" --key "run-42" --json -- report.md
sidelit send --status "$delivery" --json
```

Run one send on the machine that serves the document. A running host accepts `inboxSend` and `inboxStatus` only on its private same-user socket. The target is an exact local pairing label. The host accepts [Scorro’s limit](../packages/engine/src/document.ts) of 4,194,304 UTF-16 code units within the 16 MiB file cap, freezes UTF-8 Markdown bytes under the held root and checks the source hash again. It keeps the copy even if the source moves, changes or disappears. A new send from the same canonical path has the same opaque `document` ID. Its `revision` is the SHA-256 of those exact bytes. Scope both to the original machine and pairing. A different path is a different document. Titles default to the filename stem.

A `delivery` ID binds the root, pairing, document, revision, title, note, find text and optional agent key. An identical retry returns the existing receipt. Reusing a retained `--key` with any changed payload or target fails. Use a fresh unique key for an intentional update. Without a key a change creates a separate delivery. If the reply was lost, keep the original arguments and pairing for a retry. This command never invokes `open`, selects a live client or puts anything in the shared waiting list. A host without support fails closed. See [command compatibility](../COMPATIBILITY.md#sidelit-send-on-a-host).

The reader connects to the numeric tailnet address and port given by the server. If `sidelit-host pair` prints a hostname, obtain the numeric address with `tailscale ip -4` on that machine. Keep the one-time code private. A full client could also use an unused code for full access. Each request and reply is one JSON line with `v: 1` and a matching `id`.

| Request | Reply and constraints |
| --- | --- |
| `inboxPair` with `code`, `label` | `token`, `label` under the same code and node checks as `pair`. Marks the device `inboxOnly: true`. The SHA-256 input is the byte 0xff, ASCII `inbox`, then the UTF-8 token. Older hosts hash UTF-8 tokens directly, so cannot accept this credential. |
| `inboxHello` with `token` | `version`, `protocols: [1]`, `machine`, `capabilities: ["inbox"]`. The token may be omitted immediately after `inboxPair` on this connection. No regular `hello` or desktop operations are allowed. The connection never receives live opens, reviews, watches or waiting-list events. |
| `inbox` | `items`, oldest first, limited to pending entries for this pairing and served root. Each has `delivery`, `document`, `revision` (64 lowercase hex digits each), `title`, nullable `note` and `find`, `bytes` (up to 16 MiB), and `at` (Unix seconds). |
| `inboxRead` with `delivery` | `delivery`, `revision`, `data` (standard base64). Recheck size, SHA-256 and UTF-8 before accepting. A read alone leaves state unchanged. |
| `inboxAck` with `delivery`, `revision`, `state` | `delivery`, highest confirmed `state`. Out-of-order advances fail. Duplicates are safe. A revision mismatch returns `conflict`, an absent or inaccessible ID returns `not_found`. |

The agent sees **queued** after durable publication. The device confirms **transferred** when it has verified the entire copy, **offline** after durable local storage and **opened** after opening it. A disconnect before the offline acknowledgment leaves the same delivery retrievable. Status is historical evidence from the app. It cannot establish that a person read anything or that an offline copy still exists.

The [host store](../host/src/inbox.rs) uses `$XDG_STATE_HOME/sidelit/.sidelit-inbox` (fallback `~/.local/state/sidelit/.sidelit-inbox`, 0700, files 0600). An exclusive lock covers updates. Both the version 1 JSON index and individual UTF-8 bodies start with bytes `ff`, ASCII `SidelitInbox`, `01`, so a legacy text client cannot read them. The host syncs and renames each file, writing the body before publishing its index entry. It preserves unknown fields and refuses newer indexes. It removes stale staging files and unreferenced bodies on the next access.

At most 128 pending entries totaling 256 MiB can wait indefinitely. A full queue rejects new sends. Offline acknowledgment drops the body and cleartext metadata. Unpair, label replacement and disabling tailnet access revoke pending items, remove their bodies and record **revoked**. A new pairing never inherits the old queue. Already delivered bytes cannot be recalled. Up to 1,024 terminal receipts remain for status and deduplication. Beyond that window a retry can enqueue again.

## Errors

```json
{"v":1,"id":2,"error":{"code":"not_found"}}
```

| Code | Meaning |
| --- | --- |
| `denied` | The path is outside the root after links are resolved, passes through a link to somewhere missing, now resolves somewhere other than the path given, cannot be read, or the token is wrong. A missing path outside the root is `denied`, never `not_found`, so the answer says nothing about what exists there. |
| `not_found` | The path does not exist, nothing on the way to it is a link, and its nearest existing folder is inside the root. |
| `not_supported` | A folder where a document or image was asked for, a document where a folder was, a file type this version does not serve (HTML and MDX always; a code or text file for a client that did not list `textFiles`, and for `piSessions`, `piSend`, `claudeSessions`, `claudeSend`, and a review; for `image`, anything but the six image extensions), or a path that is not UTF-8. |
| `withheld` | A code or text file in a known store of keys or credentials (see [Code and text files](#code-and-text-files)). Only a client that listed `textFiles` can be answered this. |
| `not_text` | The file is not UTF-8. |
| `too_large` | The file is larger than `maxBytes`. |
| `too_many` | The connection already watches 256 documents. |
| `unwatchable` | The folder could not be watched, such as past the system's watch limit. Once making a watcher has failed on a connection, it is not tried again there. |
| `bad_request` | Not JSON, not an object, a missing `id` or field, a relative path, or a second `hello`. |
| `unknown_op` | An `op` this host does not know. |
| `unavailable` | The list of documents waiting cannot be used: its file is from a newer host, or the state folder is not a private folder of this user's. |
| `no_session` | No running Pi session with that id holds the document. Nothing was sent. |
| `extension_older`, `extension_newer` | The session's Pi extension speaks no protocol this host can use. Nothing was sent. |
| `pi_unreachable` | The session's socket could not be reached, or is not a private one of this user's. Nothing was sent. |
| `pi_no_answer` | The request was written, or may have been, and no whole answer came back. It may have reached Pi. |
| `answers_unsupported` | `piAnswer` named a session whose Pi extension does not give answers. Nothing was sent. |
| `claude_…` | A refusal about a Claude Code session; see [Requests to Claude Code](#requests-to-claude-code). |
| `bad_code` | `pair` with a wrong, expired, or used code, or none outstanding. Only on the tailnet; see [Devices on the tailnet](#devices-on-the-tailnet). |
| `too_many_devices` | `pair` with eight devices already paired and a new label. |
| `unsupported_version` | `v` is missing or not `1`. Before `hello` the connection is then closed; after it, the connection stays open. |
| `too_long` | The line passed 256 KiB. The connection is closed. |

## Versions

Each message's `v` is the protocol version. `hello` lists the versions the host speaks in `protocols` and its own version in `version`. A change that an older reader would misread gets a new `v`; new fields and new `op`s within a version are allowed, because readers ignore unknown fields and answer an unknown `op` with an error instead of failing. A client refuses a host that does not list a version it speaks, and says which command updates it.

## Choosing a live client

Run these commands on the host holding the document. The listing uses the same private same-user socket as the ordinary command. The example ID is illustrative.

```sh
sidelit --clients
sidelit --to 0123456789abcdef0123456789abcdef -- report.pdf
```

`clients` returns a v1 object with a `clients` array. Each item has a host-generated random 128-bit `id`, a display `label`, and booleans `textFiles` and `pdfFiles`. The optional `clientLabel` in an authenticated hello accepts 1–48 ASCII letters, digits, dots, dashes or underscores. Other values become `client`. The desktop sends `desktop` by default and accepts a custom label from `SIDELIT_CLIENT_LABEL` at launch. The host never routes by label. Names can repeat and do not authenticate devices. A client without an allocated ID remains eligible for ordinary opens.

`--to` must come first. It sends a distinct private operation `openTarget` with a `target` ID and the same fields as `open`. An older host rejects this operation. An older connected reader can still receive the usual `openRequest`. Only the chosen connection may acknowledge it. A stale ID, unsupported format, refusal or lost connection never falls back to a second client or the shared waiting list. IDs expire on disconnect and host restart. A timeout or disconnect after dispatch can leave delivery uncertain. Check the selected reader before retrying. Review delivery is unchanged.

## Embedded snapshot command

The embedded adapter runs `sidelit-host snapshot -- ABSOLUTE_PATH` with a pipe for stdout. This operation is available only through the private command socket. It neither receives network credentials nor registers an app. It cannot change handoff order, edit files or take pending requests.

The command sends `{"v":1,"op":"snapshot","path":"/reports/a.md"}`. The host validates a direct path beneath its held root and excludes credential locations. It returns the exact path, version and a hashed UTF-8 snapshot for Markdown up to 4 MiB, or a sequence of v1 PDF chunk replies up to 64 MiB total. The host bounds request receipt to five seconds and enforces a separate 20-second socket deadline for the snapshot, including time blocked sending data. A stalled socket also has a five-second I/O timeout. The shared Rust client verifies the complete response before writing original bytes to the pipe. A denied or incomplete transfer exits nonzero. No snapshot is put on the waiting list. Reopen explicitly to fetch a revision.

### Conditional embedded Markdown

`sidelit-host snapshot --session -- ABSOLUTE_PATH` accepts one private v1 JSON object on stdin and writes one JSON reply to a pipe. Start with `{"v":1}`. The reply contains v, instance, hash and text. For another read, supply v, the same absolute path in path, instance and hash. A matching revision returns unchanged set to true instead of text. Keep this state in the trusted adapter. With a prior hash, add `checkOnly: true` to get v, instance and a changed boolean without advancing the accepted hash. When switching documents, pass the original instance and the newly selected path without a hash. This fetches the full text even on a return visit.

The private socket op `refreshSnapshot` carries path and optionally instance, ifHash and checkOnly. The host rejects a different instance before opening a file. Each call checks direct canonical identity, the held root and the 4 MiB Markdown limit. The SDK checks the text hash. This operation uses the ordinary five-second command deadline. A missing or older host fails closed. No watch, network credential, or desktop client registration is involved.

### Private bb tickets

The local issuer runs `sidelit-host snapshot --issue -- ABSOLUTE_PATH` (private op `issueSnapshot`). It receives v1 JSON with a 48-character lowercase hexadecimal ticket. The bb host worker invokes only `sidelit-host snapshot --redeem` (op `redeemSnapshot`), supplying the ticket on stdin. A successful v1 response contains the next ticket and the verified text. The trusted bb plugin carries those fields over signed-in RPC. The rendering frame gets neither ticket nor filesystem access.

The running host holds at most 64 path grants. The first redemption must occur within 30 seconds and every subsequent redemption within ten minutes of original issue. Expired entries are unusable and pruned on insertion. Remove the old ticket before reading, recheck canonical Markdown access on every use, and never retry an ambiguous result. A host restart invalidates all grants. There is no network protocol addition.

## The command on the machine

```sh
sidelit [--source] [--find TEXT [--note TEXT]]... [--then] -- PATH
```

The same parser and limits as the app's command (`src-tauri/src/cli.rs`, shared, not copied). It checks the path, then hands the request to the running host over a private Unix socket: `$XDG_RUNTIME_DIR/sidelit/host.sock`, or `sidelit-<uid>/host.sock` in the temporary folder when `XDG_RUNTIME_DIR` is not set. The folder is mode 0700 and the socket 0600. Both sides check that the other end belongs to the same user, and both refuse a folder that is not a real folder owned by the user and closed to everyone else. The request is one line:

```json
{"v":1,"op":"open","path":"/home/me/reports/today.md","source":false,"stops":[],"append":false}
```

For `sidelit review [--from NAME] [--timeout SECONDS] [--json] -- PATH` the command sends `{"v":1,"op":"review","path":…,"from":…,"timeout":…}` and keeps the connection open. The host checks the path as for `open`, sends [`reviewRequest`](#reviews), and answers `{"v":1,"queued":true}`, or an error: `not_connected` (no app), `reviews_unsupported` (no app that lists `reviews`), `too_many`, `refused`, `no_answer`, or a code from the table above. A host from before reviews answers `bad_request`, which the command reports as a host too old for reviews. After `queued` the host sends one more line, the verdict `{"v":1,"verdict":…,"text":…}` or `{"v":1,"none":WHY}` (`dismissed`, `closed`, `quit`, `replaced`, `lost`, or `timeout`), and the command answers a verdict with `{"v":1,"received":true}` before it prints it. Exit 0 with the verdict on standard output; 1 with no verdict and one sentence on standard error that starts `sidelit: no verdict:`; 2 for an invalid request. Nothing is kept, and the 5-second bound applies only until `queued`.

The socket also answers `{"v":1,"op":"listening"}`, for `sidelit-host listening` above, with `{"v":1,"port":…,"token":…,"version":…}`, or with the code `not_listening` from a host on `--stdio`. It answers `{"v":1,"op":"status"}` with `{"v":1,"version":…,"apps":N,"pid":…,"detached":…}`, the host's version, how many apps are connected, its process id, and whether it was started with `--detach` (a host from before `--detach` sends neither of the last two). For `open`, the host checks the path against its root and the stops against the parser's limits again, reads a code or text file to see that it is UTF-8 and within `maxBytes`, then sends `openRequest`, and answers `{"v":1,"queued":true}`; `{"v":1,"kept":true,"because":"not_connected"}` or `"no_answer"` when it kept the request for the list; or `{"v":1,"error":{"code":…}}` with `not_connected` or `no_answer` (only when the list could not take it), `refused`, `app_too_old` (a code or text file, and apps are connected but none lists `textFiles`; nothing was sent or kept), or a code from the table above. The whole exchange ends within 5 seconds.

Exit codes are the app's: 0 when a client has queued the request or the host kept it (not when anyone has read it), 1 when nothing was opened, 2 for an invalid request. A queued request prints nothing. A kept one prints one line on standard error, like the command's other lines, and exits 0:

```text
sidelit: no Sidelit app is connected to arthur; kept for when one connects
sidelit: the Sidelit app did not answer in time; kept in case it was not opened
```

With no host running, or a list the host cannot use, nothing is kept:

```text
sidelit: no Sidelit app is connected to arthur; nothing was opened
```

A request the app refused is not kept (`the Sidelit app did not accept the request; nothing was opened`, exit 1). The command never waits more than 5 seconds, except `sidelit review` once its review is queued. A folder, an HTML or MDX file, and `setup`, `doctor`, and `sessions` are refused with exit 2.

A code or text file is handed over with the same flags and kept on the list the same way. With no app connected it is kept, and listed later only for an app that lists `textFiles`. The command's own lines for it:

```text
sidelit: the connected Sidelit app is too old to open code and text files from this machine; nothing was opened or kept
sidelit: HTML and MDX files do not open from this machine; Markdown, code, and text files do
sidelit: the Sidelit host does not serve keys, credentials, or .env files; nothing was opened
sidelit: the file is not UTF-8 text; nothing was opened
sidelit: the file is larger than 16 MiB; nothing was opened
```

The first is exit 1 (`app_too_old`); the others are exit 2, the command judging the name itself where it can and the host answering `withheld`, `not_text`, or `too_large` otherwise. A host from before this (0.12.20 and earlier) that is still running answers a code file with `not_supported`, which the command says as `the Sidelit host cannot open this file; nothing was opened`, exit 2. `sidelit --version` prints the version and the word `host`. Error messages never name the file, and an unknown option is not repeated, since it may be a file name that starts with a dash.

A host that starts while another holds the socket (with `--detach`, only one that does not answer `listening` and was not itself started in the background, which holds the start lock until `sidelit-host stop` ends it) takes it over once it is listening, so the command reaches the newest host; the older one keeps its clients but receives no more requests from the command. A host that cannot listen leaves the socket alone. A host removes its socket when it exits normally, if the socket is still its own.

## What a host keeps

The ordinary waiting list is separate from [tailnet state](#devices-on-the-tailnet) and [device inbox snapshots](#device-inbox). (What it sent to Claude Code sessions is in its memory only, and goes when it stops: see [Requests to Claude Code](#requests-to-claude-code).) (The private socket folder also holds the socket and `host.lock`, which a host started with `--detach` holds for its life so that two started at once cannot both take the socket, and into which it writes its process id, one line, once it holds it. Neither is state: the id is read only while the lock is held, so that `stop` and `doctor` can find that host after a plain `serve` took the socket from it, and is ignored whenever the lock can be taken.) The rule for it:

- **What.** For each request no client took: the canonical path, when it was kept, and the request's own fields, `source`, `stops` (each `--find` text and `--note`, as the agent wrote them), and `append`. Never the document's text. The same path kept again replaces its entry, as the newest, so a document handed over twice appears once.
- **Where.** One file, `$XDG_STATE_HOME/sidelit/waiting.json`, or `~/.local/state/sidelit/waiting.json` when `XDG_STATE_HOME` is not set. The folder is made 0700 when something is first kept, and closed to others if it was not; a folder that is a link or another user's is not used. The file is 0600, written whole to a temporary file in the same folder (a leftover one from a host killed mid-write is removed at the next write), synced, and renamed over the old one, under a lock (`waiting.lock`, beside it) that every change holds from its read to its write.
- **For how long.** Until a client takes or dismisses the entry. At most 200 entries and 8 MiB; past either, the oldest fall off. Nothing else expires.
- **Private to the user.** Only this user can read the folder. Clients see the list only after a good `hello`, and only the entries inside the host's root. Nothing about it reaches standard error but the state file's own path when it cannot be read.
- **Its shape.** `{"version":1,"entries":[{"id","path","at","source","stops","append"}]}`. Readers ignore fields they do not know, keep them (at the top and in each entry) when they write the list again unless that would pass the bound, never send them to a client, and leave out an entry they cannot read. A file whose `version` is newer than the host's is left untouched and reported once on standard error; that host keeps nothing more until a newer one runs. A file that is not this user's, or that others can write, is not believed: like a file that cannot be read at all, it is renamed `waiting.json.unreadable-<time>`, never deleted, reported, and a new list is started; the host starts either way.

`sidelit-host doctor` says how many documents are waiting, without naming them, reading the file without changing it.

## Deliberately absent

- Writing: no save, create, rename, or delete. A remote document is read only in the app. A request passed to Pi may lead Pi to change files, as on the Mac; the host itself writes none.
- Any listener other than loopback, and the one opt-in listener on the machine's own Tailscale addresses (see [Devices on the tailnet](#devices-on-the-tailnet)). No other network access: the host never makes a connection, and asks only the local `tailscaled`, over its Unix socket, when that listener is on.
- HTML and MDX, as pages or as text, and assets other than the images `image` serves. Listing code and text files, and a request, note, or review about one. Images are not watched: the app reads them again when it reads their document again or reconnects.
- Search and Git. Delivery to any agent but a Pi session of the same user on this machine, or a Claude Code session of theirs here through its hook; saved Notes sent as a batch; and any change to Claude Code's settings, which only `sidelit-host setup --claude-requests`, run by the person here, makes.
- Opening a kept request by itself. It waits on the list until the person chooses it.
- Keeping a request when no host is running: the command then has no one to give it to, and does not write the list itself.
- Logging document names, contents, paths, addresses, tokens or pairing codes.
- Keeping Pi's answers. `piAnswer` passes one on and forgets it. Claude Code's answer is held in memory only, and only when the hook that held it had to go.
- Encryption of its own: the loopback listener is loopback only, and the bytes between machines travel inside Rex's own connection, or SSH's, or, on the tailnet listener, inside Tailscale's.
