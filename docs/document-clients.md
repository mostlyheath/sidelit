# Sidelit document clients

[SID-155](https://linear.app/steppe-ai/issue/SID-155) tracks the architecture. This decision defines the boundaries for new work. The [host protocol](host-protocol.md) remains the wire contract. The [plugin walkthrough](scorro-remote.md) describes the routes available today.

## Decision

Any authorized client should be able to read from several hosts. Several clients should be able to use the same host without a Mac app coordinating them. Applications choose their presentation. A developer can embed Scorro with local data or build a host client that uses a different renderer.

The following diagram shows the target. Each client embeds its own adapter, library and optional renderer. The document protocol runs directly over each authorized connection. It requires no central service.

```mermaid
flowchart TD
    A["Host A"] --> M["Mac client"]
    B["Host B"] --> M
    A --> T["Tern client"]
    B --> T
    B --> P["Mobile client"]
```

```mermaid
flowchart TD
    H["Sidelit Host"] <--> A["Trusted connection adapter"]
    A <--> C["Sidelit client library"]
    C --> D["Verified snapshot"]
    D --> S["Scorro"]
    S --> U["Application UI"]
    U -->|Request| A
```

| Responsibility | Owner |
| --- | --- |
| File safety, canonical paths, root exclusions, revisions and pending requests | Host |
| Authentication, endpoint selection, platform permission prompts, connection lifetime and grant enforcement | Trusted adapter |
| Protocol validation, conditional reads, bounded transfers and watch and reconnect state | Client library |
| Parsing, search, passage anchors and rendering primitives | Scorro |
| Layout, navigation, lifecycle, accessibility and user decisions | Application |

The UI can ask for a document. The trusted adapter still checks every request. Credentials and unrestricted host APIs stay outside the rendering frame. There is no new listener, automatic pairing, persistent document cache or write path in this decision.

## Current routes

| Client | How content arrives today | Next proof |
| --- | --- | --- |
| Mac | Sidelit Host over an approved connection. The Rust client tracks the connection, watches and verified snapshots. | Verify packaged Mac behavior across a real network change. |
| Tern | One-use page, adaptive PDF ranges and optional sessions for up to 16 Markdown documents on one host. | Compare host watches against foreground change checks. |
| bb | bb file API pinned to the selected source with in-place Markdown refresh. Linux also supports a one-shot host snapshot or a ticket for manual Markdown refresh through the bb host worker. | Verify the compiled adapter on an enrolled machine with the installed desktop client. |
| Rex | Local terminal integration for Markdown. | Evaluate the same contract within the terminal's capabilities. |
| Swift | [Standalone Swift and Rust probe](../client/examples/swift/README.md) verified on Linux with two simultaneous clients and two hosts. Rust archives cross-compiled for Apple Silicon iOS devices and simulator. | Prove discovery and authorization on iPhone and iPad. |

Retain the existing plugin routes until the replacements pass the same reading and safety checks. A fallback that uses a different authority must be explicit. A denial from one host must never trigger a read through another route.

## Document identity and lifetime

1. Resolve the selected connection. A machine label is a routing hint. A host replacing another under the same label invalidates earlier grants. Never treat a label or a reading position as proof of access.
2. Interpret the v1 remote name as a machine label and an absolute Unix path. Preserve literal characters including percent signs. Reject ambiguous paths. The host resolves the canonical path and the adapter checks it against the grant. A path can name a different file after replacement. V1 provides no durable identity across renames or devices.
3. Treat a revision as scoped to its host and canonical path. Text uses the hash of the UTF-8 bytes. A PDF revision is an opaque transfer token. An open request carries a path, so the eventual read can see a newer version. A review that requires a specific version needs separate checks.
4. Keep one pinned connection throughout a PDF transfer. Verify each 1 MiB chunk, enforce the 64 MiB limit and discard partial bytes on failure. Check the exact PDF grant before each fetch and again before display. The desktop client uses SDK ranges to serve page requests in any order.
5. For text, check the 16 MiB protocol limit and the hash. Retain the current snapshot on a failed refresh and report the failure. Reuse it only for the matching conditional read. Independent plugin input limits still apply.
6. On disconnect or revocation, stop new reads and invalidate pending operations. Clients must reject late responses from a superseded connection or document. Already delivered content cannot be recalled. Treat the receiving device as trusted. Cross-device progress and offline document copies require separate choices.

## Compatibility and migration

Protocol v1 adds an optional clientLabel to hello and preserves per-connection capabilities, the queue and host selection. Unknown fields stay forward compatible. Reject incompatible versions and preserve existing stored formats. A new feature needs an explicit capability when an older peer might silently do the wrong thing.

The [live client selector](host-protocol.md#choosing-a-live-client) distinguishes a connection from a machine label. The last eligible connection wins an untargeted request. An explicit target expires on disconnect. A declined or unacknowledged targeted request stays out of the shared queue. The existing atomic take operation applies only to untargeted requests. Queue acknowledgement alone proves neither reading nor approval.

## Subscribing to saved changes

The [SDK session](../client/src/session.rs) handles one authenticated host binding. Each client serializes watch commands and closes per connection. Release the session lock during network calls so the receiver can process notifications.

```mermaid
sequenceDiagram
    participant A as Adapter
    participant S as SDK session
    participant H as Host
    A->>S: begin_watch on the pinned connection
    A->>H: watch with last accepted hash
    opt File changed since open
        H-->>A: changed
        A->>S: Remember one pending change
    end
    H-->>A: watch reply
    A->>S: finish_watch for this request
    alt Accepted with a pending change
        S-->>A: Notify once after unlocking
    else Refused or disconnected
        S-->>A: Discard pending change
    end
```

The session stores a path, revision and notification flag for the pending subscription. The reader owns the document bytes. An acknowledged watch can receive changes immediately. A newer verified read during subscription takes precedence over the original hash. Closing and reopening the same path invalidates the earlier request.

For retryable connection losses, the SDK schedules delays of 1, 2, 4, 8, 16 and then 30 seconds until a connection succeeds. Each adapter owns the interruptible wait, authentication and permanent refusal handling. On reconnect, take a list of paths with `rearm_paths` and call `begin_rearm` just before sending each request. A closed path drops out, and a later read supplies the current hash. Replacing the host clears subscriptions. The [lifecycle tests](../client/tests/lifecycle.rs) exercise delayed replies and per-host isolation.

## What has moved

The [Rust client](../client/src/lib.rs) parses remote names, validates text snapshots by taking ownership of their existing buffers and handles conditional reads. Its [PDF module](../client/src/pdf.rs) checks each chunk and pins the original revision for both whole reads and ranges. The [session](../client/src/session.rs) tracks connection identity, supervisor generations and bounded watches. It keeps hashes across a reconnect to the same host, discards watches on replacement and rejects acknowledgements from superseded connections. The [desktop adapter](../src-tauri/src/remote/mod.rs) owns sockets, grants, Tauri commands and user-facing errors. The [embedded command](../host/src/snapshot.rs) uses the [SDK refresh API](../client/src/embedded.rs) over a same-user socket. The SDK checks the original host instance and exact path before accepting a revision, keeps metadata checks separate from text reads and verifies the snapshot hash. The command owns file grants, transport deadlines and the smaller embedded reading limit. Tern and bb can reuse a Markdown reader for its original target. Neither registers for desktop handoffs. [Refresh behavior](scorro-remote.md#refresh-a-saved-report) differs by authority. No Swift or TypeScript bindings are required to run these checks.

```sh
cargo test --manifest-path client/Cargo.toml --locked
cargo test --manifest-path src-tauri/Cargo.toml --locked remote::
cargo test --manifest-path host/Cargo.toml --locked
```

## PDF range ownership

The adapter captures a single authorized connection and an exact path. It gives `pdf::Ranges::open` a fetch callback bound to that connection and a grant check. The SDK checks the header and first reply, returns the first block to the caller and retains the path, total length, revision and callbacks. It keeps no decoded cache. A client asking for bytes near the end can skip intervening chunks. Only the final chunk may be short.

`Ranges::read(start..end)` validates the half-open interval, rechecks access before each host call and again before returning the complete interval. A malformed reply, changed revision, lost connection or revoked grant invalidates the reader. The adapter must discard rendered content and pending work on failure. A fresh grant and connection require a fresh reader. Bytes already delivered cannot be recalled.

The desktop adapter starts a `Ranges` reader on activation. The first binary IPC response carries version 1, a four-byte little-endian total length, the 64 ASCII bytes of the opaque host revision and the first chunk. PDFs up to 1 MiB are complete at that point. For larger files the webview supplies PDF.js with an aligned 1 MiB source. It can request the page index at the end while the middle is still missing. PDF.js fills gaps in the background. Leaving a tab active eventually transfers the entire document.

Above 8 MiB the [desktop adapter](../src/remote-pdf.ts) gives the first page time to draw. For 120 ms after the first multi-block read completes, a single block filling the earliest gap can wait up to 32 ms. PDF.js does not identify speculative requests, so a page read matching that pattern can also wait. Jumps past the gap and larger requests bypass this delay. Continuous scrolling also waits up to 120 ms after paint to prepare neighboring pages when the current page covers the bottom of the viewport. Scrolling ends that wait immediately. See the [physical Mac trials](../bench/remote/README.md#desktop-scheduling-trials-on-the-same-mac).

`remote_pdf_chunk` accepts only the transfer number and offset. Rust serializes requests within each transfer, tracks delivered chunks in a 64-bit mask and retires the reader on completion, error or cancellation. It holds no decoded chunks between calls. The [desktop browser tests](../browser/scorro-pdf.spec.ts) block a middle chunk and check visible text, pixels, tab-only marks, replacement and close. The [Rust tests](../src-tauri/src/remote/tests.rs) request the tail first and exercise identical file replacement across real host connections.

Each active read owns an [SDK cancellation handle](../client/src/cancel.rs). The transport registers one wake function for the current chunk while waiting. Cancellation removes that request’s sender, wakes the blocked read and drops partial bytes. The host might finish an already transmitted request. Its late response is ignored. The connection stays usable for other documents, watches and reviews.

```mermaid
sequenceDiagram
    participant Tab as Reader tab
    participant App as Desktop adapter
    participant Link as Host connection
    Tab->>App: Reserve a transfer number
    Tab->>App: Read an approved PDF
    App->>Link: Request first chunk on pinned connection
    Link-->>App: Size, revision and first chunk
    App-->>Tab: Verified initial data
    Tab->>App: Request tail for page index
    App->>Link: Request final chunk
    Link-->>App: Same revision and exact offset
    App-->>Tab: Verified tail
    Tab->>Tab: Render page when dependencies arrive
    Tab->>App: Fill a missing range
    App->>Link: Request middle chunk
    Tab->>App: Switch away and cancel
    App->>Link: Retire this request ID
    Link-->>App: Wake pending read
    App->>App: Retire range reader
    Link->>Link: Ignore late reply
```

The [live benchmark](../bench/remote/README.md#live-sidelit-host-and-tern) exercises random access with a generated fixture. Its test process and browser scheduler are outside the SDK. The browser chooses when to request data and the host protocol remains v1.

## SDK language decision

Keep the production client in Rust. [Blood](https://github.com/anomalyco/blood) offers [native library targets](https://github.com/anomalyco/blood/blob/dev/docs/targets.md) that could serve Rust and Swift callers. Its early pre-alpha compatibility policy and [known ownership gaps](https://github.com/anomalyco/blood/blob/dev/.github/SECURITY.md) make a port premature for a library that handles untrusted bytes and access decisions. This assessment is based on upstream documentation. No compiler, binary size or performance comparison has been verified here.

The first useful experiment would use [Blood's verification library](https://github.com/anomalyco/blood/tree/dev/pkg/verify) to model two hosts, two connections and one watch. Pin the compiler, enumerate sequences through eight steps and replay them against the Rust session. Require the model to detect a deliberately accepted stale acknowledgment. Keep generated counterexamples as regression tests. Before evaluating a native binding, verify [trap handling](https://github.com/anomalyco/blood/blob/dev/docs/guide/ffi.md) so a zero return on failure can never confer access.

## Proof before rollout

- **SID-157 and SID-158** — Run two clients against two isolated hosts. Exercise identical filenames, concurrent takes, explicit targets, host replacement, revocation mid-read and reconnect with stale responses. Test old and new peers in both directions.
- **SID-159 and SID-160** — Compare the existing routes with shared access on the same generated reports. Record transferred bytes, request count, connection time, first readable paragraph or page, Find latency and peak memory through switching. Report cold and warm runs separately. Keep remote end-to-end latency separate from the local goals of a first paragraph under 50 ms, native Find under 200 ms and peak memory under 500 MiB.
- **SID-161** — Define opt-in reading continuity and test stale anchors, deletion and conflicts before syncing any reading state.
- **SID-162** — Keep Scorro in this repository until independent package consumers, benchmarks, licensing and release checks demonstrate that a split is useful. Keep renderer and host dependencies separate.
- **SID-163** — Validate a Swift consumer and shared fixtures before expanding the platform UI work.

### Adaptive delivery in embedded clients

Acquisition and presentation are separate. Tern first freezes the entire file on the document machine. With `--via sidelit`, the host command completes its existing SDK checks before serving any bytes to the browser. The [PDF client](../packages/pdf/README.md#range-input) can then prioritize page data over the forwarded connection. Its shared `adaptiveRanges` wrapper coalesces adjacent requests and consumes preloaded blocks once. Tern owns HTTP requests and revision checks. The [adaptive tests](../tests/pdf-adaptive.test.ts) exercise jumps past stalled work, bounded lookahead and aborts during grouped reads. Its 64 KiB units do not change the host protocol. bb still receives whole PDFs. See the [Tern sequence](scorro-remote.md#tern-walkthrough).
