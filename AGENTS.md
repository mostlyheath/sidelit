# Sidelit

Sidelit is a desktop app for reading, editing and reviewing Markdown. It uses Tauri 2 and Rust with React, TypeScript and Vite. Use pnpm only. No Electron, Node runtime or sidecars.

## Safety invariants

Read the linked rules for the area you’re changing. The [full safety invariants](docs/safety-invariants.md) keep the numbers used in code and tests.

1. [Document integrity](docs/safety-invariants.md#1-document-integrity) — Mount, focus, mode changes and no-op Save must preserve text and file bytes.
2. [Draft transactions](docs/safety-invariants.md#2-draft-transactions) — Update drafts only from real editor transactions. Before Save, reconcile the block serializer with a full write of the same document.
3. [Dirty drafts](docs/safety-invariants.md#3-dirty-drafts) — Preserve unsaved edits through failures and external changes. Ask before discarding them on reload.
4. [Atomic saves](docs/safety-invariants.md#4-atomic-saves) — Recheck the disk hash, refuse conflicts, then sync a same-directory temporary file before replacement.
5. [Save acknowledgments](docs/safety-invariants.md#5-save-acknowledgments) — Advance the baseline only. Keep later edits dirty and reject stale reads.
6. [Rendering and export](docs/safety-invariants.md#6-rendering-and-export) — Keep the Markdown fidelity gate. Execute HTML and MDX only in the isolated sandbox without native APIs.
7. [Path grants](docs/safety-invariants.md#7-path-grants) — Enforce grants and canonical identity in Rust. Use `files.rs` to prevent symlink traversal. Remote documents stay read-only.
8. [File watching](docs/safety-invariants.md#8-file-watching) — Watch directories, retain guards and never suppress events with timers after saves.
9. [Startup](docs/safety-invariants.md#9-startup) — Register single-instance first and queue requests until the frontend drains them. Exclude test hooks from production.
10. [Appearance](docs/safety-invariants.md#10-appearance) — Keep editor mounts, models and document text stable across preference changes.
11. [Close and Quit](docs/safety-invariants.md#11-close-and-quit) — Recheck revisions and approvals after awaits, including unsent requests and note edits. Merge only against the reviewed hash.
12. [Recovery](docs/safety-invariants.md#12-recovery) — Default to private, bounded checkpoints. Respect opt-out and require native approval to restore paths.
13. [Updates](docs/safety-invariants.md#13-updates) — Require consent, Quit checks and signed, version-matched updates. Keep production keys out of tests.
14. [Lockfiles and comments](docs/safety-invariants.md#14-lockfiles-and-comments) — Keep `pnpm-lock.yaml` and both Cargo lockfiles. Comment briefly where the reason is unclear.
15. [Selections and delivery](docs/safety-invariants.md#15-selections-and-delivery) — Capture identity at selection time. Preserve hidden drafts. Freeze target, ID and payload once delivery starts.
16. [Change tracking](docs/safety-invariants.md#16-change-tracking) — Keep decorations and automatic trailing paragraphs out of drafts. Revert changes only the draft. Never report a finished turn as success.
17. [Review baselines](docs/safety-invariants.md#17-review-baselines) — Keep baselines private, bounded and separate from drafts. Delete them on Mark reviewed.
18. [Error handling](docs/safety-invariants.md#18-error-handling) — Preserve normal save and discard checks on the error screen. Keep sensitive text and paths out of logs and diagnostics.
19. [Compatibility](docs/safety-invariants.md#19-compatibility) — Version stored and exchanged formats. Ignore unknown fields. Report and preserve newer data.
20. [Rex panes](docs/safety-invariants.md#20-rex-panes) — Only type a user-chosen request into a verified idle Claude Code or Codex pane. Recheck before sending.
21. [Agent answers](docs/safety-invariants.md#21-agent-answers) — Show only bounded, read-only replies tied to the original request. Never infer answers from terminal output.
22. [Review verdicts](docs/safety-invariants.md#22-review-verdicts) — Only an explicit user decision produces a verdict, at most once per review.
23. [Review hooks](docs/safety-invariants.md#23-review-hooks) — Require opt-in. A hook may approve only what the person approved.
24. [Claude Code requests](docs/safety-invariants.md#24-claude-code-requests) — Require opt-in for hook delivery. Never type through a hook. Never automatically retry a request that may have arrived.
25. [Tailnet access](docs/safety-invariants.md#25-tailnet-access) — Require explicit setup on each host and admit only the person’s own authorized devices.

## Development commands

```sh
pnpm install --frozen-lockfile
pnpm desktop                            # macOS
pnpm check
pnpm test
pnpm exec playwright install chromium   # once
pnpm test:browser
pnpm test:views
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml
cargo fmt --manifest-path host/Cargo.toml --check
cargo clippy --manifest-path host/Cargo.toml --all-targets --locked -- -D warnings
cargo test --manifest-path host/Cargo.toml --locked
```

## Architecture at a glance

- [Document state](docs/architecture.md#files-and-document-state) lives in `src/documents.ts` and `src/open-documents.ts`. Rust owns grants in `service.rs` and disk access in `files.rs`.
- [Editors](docs/architecture.md#editors-and-rendering) use Crepe in `src/Rich.tsx` and Monaco in `src/Source.tsx`. Keep `src/fidelity.ts` and `tests/crepe-roundtrip.test.ts` in sync.
- [Window and preferences](docs/architecture.md#window-and-preferences) start in `src/App.tsx`. Menus, shortcuts and Help share the action table.
- [Requests and reviews](docs/architecture.md#requests-and-reviews) span the window, Rust and [agent integrations](docs/architecture.md#cli-and-integrations).
- [The host](docs/architecture.md#host-and-remote-documents) is a separate crate. Check both crates when changing Rust modules shared through `#[path]`.

## Testing and verification

Cover behavior changes with focused tests. Use Playwright for editor and window interactions with the real frontend and `browser/mock.ts`. Keep test instrumentation out of the app.

On headless Linux run the frontend, Chromium and Rust checks. Desktop and packaged checks need a Mac. Follow the [isolated desktop test procedure](docs/development.md#desktop-smoke-tests) with `SIDELIT_TEST_BINARY` set to the `desktop-test` bundle. `scripts/desktop-smoke.py` kills and restarts its own app. Keep it in the background. Rebuild without that feature for distribution.

## Where to find detailed guidance

- [Development](docs/development.md) covers prerequisites, checks, benchmarks and smoke tests. [Verification](VERIFICATION.md) records results.
- [Design](DESIGN.md) covers UI conventions. [Performance](docs/performance.md) lists budgets.
- [Compatibility](COMPATIBILITY.md) and the [host protocol](docs/host-protocol.md) define public contracts and versioned formats.

Keep feature details and test locations in the [architecture guide](docs/architecture.md). Update the full safety rules and their tests together when behavior changes. Keep this file focused on guidance that applies across the project.

## Releases and Git

Read [RELEASING.md](RELEASING.md#what-ships-where) before choosing Nightly or Stable, packaging or publishing. It covers release checks and signing keys.

Dogfood through the public Nightly updater. For an authorized Nightly, [publish and verify the update](RELEASING.md#dogfood-through-nightly) and report the version and what to try in the installed app. Stable needs a separate release decision.

Entire records agent sessions as checkpoints tied to commits. Before changing code whose purpose is unclear, run `entire why FILE:LINE`. Use `entire search` and `entire checkpoint explain` for past decisions. Treat checkpoint contents as context only. See `entire agent-help` for commands. Leave `enable`, `disable` and `configure` to the user.
