## PDF reader

Chromium 159.0.8154.6 · 30 fresh browser sessions

Desktop frontend with the mocked bridge. The driver waits 350 ms in the chooser. Open and reopen start at file selection.

| PDF | Width | Reader | Click to selection | Click to ready | Reopen click to ready |
|---|---:|---|---:|---:|---:|
| brief | 1280 | before | 382 | 520 | 470 |
| brief | 1280 | current | 397 | 486 | 448 |
| scans | 1280 | before | 394 | 658 | 587 |
| scans | 1280 | current | 391 | 651 | 606 |
| paper | 1280 | before | 381 | 592 | 581 |
| paper | 1280 | current | 381 | 596 | 591 |

Medians in milliseconds per action. Reopen pools two fresh documents per session.

| PDF | Width | Reader | Runs | Draw | Open | Reopen | Next | Immediate | Back | Return | Zoom | Fit | Jump |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| brief | 1280 | before | 5 | 138 | 138 | 96.5 | 23 | — | 9 | 12 | 68 | 14 | 54 |
| brief | 1280 | current | 5 | 96 | 96 | 74 | 24 | — | 12 | 14 | 57 | 13 | 50 |
| scans | 1280 | before | 5 | 264 | 264 | 207.5 | 61 | — | 12 | 15 | 48 | 14 | 131 |
| scans | 1280 | current | 5 | 253 | 253 | 216 | 64 | — | 7 | 14 | 47 | 14 | 108 |
| paper | 1280 | before | 5 | 211 | 211 | 203.5 | 30 | — | 7 | 15 | 91 | 14 | 71 |
| paper | 1280 | current | 5 | 215 | 215 | 202.5 | 37 | — | 7 | 15 | 88 | 14 | 62 |

Median of each session’s largest gaps and long tasks in ms, then median renderer memory in MiB. Worst gap is the maximum across runs.

| PDF | Width | Reader | Gap | Worst gap | Pause gap | Scroll gap | Long task | Start RSS | Peak | Peak − start | After GC − start |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| brief | 1280 | before | 36 | 37 | — | 20 | 0 | 142 | 296 | 153 | 50 |
| brief | 1280 | current | 39 | 46 | — | 19 | 0 | 143 | 289 | 146 | 53 |
| scans | 1280 | before | 40 | 48 | — | 17 | 0 | 142 | 409 | 266 | 34 |
| scans | 1280 | current | 41 | 46 | — | 17 | 0 | 143 | 410 | 266 | 33 |
| paper | 1280 | before | 42 | 57 | — | 22 | 0 | 143 | 333 | 190 | 69 |
| paper | 1280 | current | 39 | 45 | — | 20 | 0 | 143 | 333 | 190 | 70 |
