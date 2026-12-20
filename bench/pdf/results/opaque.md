## PDF reader

Chromium 159.0.8154.6 · 24 fresh browser sessions

Desktop frontend with the mocked bridge. The driver waits 350 ms in the chooser. Open and reopen start at file selection.

| PDF | Width | Reader | Click to selection | Click to ready | Reopen click to ready |
|---|---:|---|---:|---:|---:|
| opaque | 1280 | before | 386.5 | 476.5 | 469.5 |
| opaque | 1280 | current | 414 | 521 | 468 |
| transparent | 1280 | before | 394.5 | 498 | 495.5 |
| transparent | 1280 | current | 401.5 | 500.5 | 485.5 |
| paper | 1280 | before | 387 | 609.5 | 636 |
| paper | 1280 | current | 427 | 697 | 594 |

Medians in milliseconds per action. Reopen pools two fresh documents per session.

| PDF | Width | Reader | Runs | Draw | Open | Reopen | Next | Immediate | Back | Return | Zoom | Fit | Jump |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| opaque | 1280 | before | 4 | 91.5 | 91.5 | 83.5 | 22 | — | 7.5 | 13.5 | 47 | 12 | 31.5 |
| opaque | 1280 | current | 4 | 93 | 93 | 77 | 18.5 | — | 6 | 15.5 | 48.5 | 14 | 46.5 |
| transparent | 1280 | before | 4 | 108.5 | 108.5 | 88.5 | 19.5 | — | 8 | 14 | 51.5 | 13 | 46 |
| transparent | 1280 | current | 4 | 98.5 | 107 | 95.5 | 18.5 | — | 10 | 15 | 54 | 13 | 45.5 |
| paper | 1280 | before | 4 | 225 | 225 | 252.5 | 52 | — | 10 | 12 | 89 | 21.5 | 73.5 |
| paper | 1280 | current | 4 | 261 | 261 | 221.5 | 71.5 | — | 9.5 | 14 | 114.5 | 23 | 77 |

Median of each session’s largest gaps and long tasks in ms, then median renderer memory in MiB. Worst gap is the maximum across runs.

| PDF | Width | Reader | Gap | Worst gap | Pause gap | Scroll gap | Long task | Start RSS | Peak | Peak − start | After GC − start |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| opaque | 1280 | before | 42 | 47 | — | 20.5 | 0 | 142.5 | 281 | 138.5 | 35 |
| opaque | 1280 | current | 29 | 33 | — | 18.5 | 0 | 142 | 275 | 132.5 | 36 |
| transparent | 1280 | before | 31.5 | 36 | — | 18 | 0 | 143 | 279 | 135.5 | 36 |
| transparent | 1280 | current | 35.5 | 53 | — | 30 | 0 | 143 | 288 | 144.5 | 37.5 |
| paper | 1280 | before | 46 | 51 | — | 22 | 0 | 142 | 344.5 | 202.5 | 71 |
| paper | 1280 | current | 53.5 | 64 | — | 32 | 0 | 142.5 | 350 | 207 | 70 |
