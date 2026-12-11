# 0.10.0 fixtures

Written on 2026-12-11 by Sidelit 0.10.0's own code (tag `v0.10.0`, commit `0cfa4ff`), run from a worktree
detached at that tag. Temporary tests there called the release's own writers; they were removed again and never
committed. The three Rust files are the same writers as 0.9.1's (only one error sentence differs), so their
bytes are identical apart from `savedAt`.

- `review/notes.json` — written by `save` in `src-tauri/src/review.rs`: version 1, two notes (one a quoted
  passage with its document context, one general), and a delivery attempt with its receipt.
- `review/baselines/c0ccf3c7247ffdca2afdd6e54f9c2b32c3eed72ae9a21d2fd000671e417289de.json` — written by `store`
  in `src-tauri/src/baselines.rs`: the mark for `/Users/sample/project/plan.md`. The file name is the SHA-256 of
  that path.
- `recovery/session.json` — written by `enable` and `checkpoint` in `src-tauri/src/recovery.rs`: recovery on,
  one draft, and the workspace. `savedAt` is the moment it was written.
- `local-storage.json` — written by hand. 0.10.0 kept the window's preferences in `localStorage` itself:
  `themePreference` (`src/App.tsx:789`), `fontSize` (`src/App.tsx:792`), `fullWidth` (`src/App.tsx:795`, the key
  named in `src/appearance.ts:28`), `interfaceFont` (`src/App.tsx:798`, one of `plex`, `system`), and the chosen
  Pi session under `sidelit.target:` + the project root (`src/agent-targets.ts:33`). No `storageFormat` key.