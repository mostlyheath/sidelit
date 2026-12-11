# 0.9.1 fixtures

Written on 2026-12-11 by Sidelit 0.9.1's own code (tag `v0.9.1`, commit `09818c4`), run from a worktree detached
at that tag. Temporary tests there called the release's own writers; they were removed again and never committed.

- `review/notes.json` — written by `save` in `src-tauri/src/review.rs`: version 1, two notes (one a quoted
  passage with its document context, one general), and a delivery attempt with its receipt.
- `review/baselines/c0ccf3c7247ffdca2afdd6e54f9c2b32c3eed72ae9a21d2fd000671e417289de.json` — written by `store`
  in `src-tauri/src/baselines.rs`: the mark for `/Users/sample/project/plan.md`. The file name is the SHA-256 of
  that path.
- `recovery/session.json` — written by `enable` and `checkpoint` in `src-tauri/src/recovery.rs`: recovery on,
  one draft, and the workspace. `savedAt` is the moment it was written.
- `local-storage.json` — written by hand. 0.9.1 kept the window's preferences in `localStorage` itself:
  `themePreference` (`src/App.tsx:698`, one of `system`, `light`, `dark`, `stillwater`), `fontSize`
  (`src/App.tsx:701`, a number 12 to 28 as a string), and the chosen Pi session under
  `sidelit.target:` + the project root (`src/App.tsx:458` and `:1546`). No `storageFormat` key.