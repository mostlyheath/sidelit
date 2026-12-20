## PDF reader

Chromium 159.0.8154.6 · 16 fresh browser sessions

Desktop frontend with the mocked bridge. The driver waits 350 ms in the chooser. Open and reopen start at file selection.

| PDF | Width | Reader | Click to selection | Click to ready | Reopen click to ready |
|---|---:|---|---:|---:|---:|
| scans | 1280 | before | 400 | 693.5 | 620 |
| scans | 1280 | current | 393.5 | 616.5 | 637 |
| paper | 1280 | before | 398.5 | 621.5 | 596.5 |
| paper | 1280 | current | 380.5 | 632.5 | 611.5 |

Medians in milliseconds per action. Reopen pools two fresh documents per session.

| PDF | Width | Reader | Runs | Draw | Open | Reopen | Next | Immediate | Back | Return | Zoom | Fit | Jump |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| scans | 1280 | before | 4 | 261 | 261 | 230.5 | 67.5 | — | 14 | 14 | 51.5 | 10.5 | 130.5 |
| scans | 1280 | current | 4 | 226 | 226 | 236 | 63 | — | 9.5 | 9 | 48 | 12.5 | 115 |
| paper | 1280 | before | 4 | 227 | 227 | 205.5 | 37.5 | — | 8.5 | 14 | 85 | 13.5 | 60.5 |
| paper | 1280 | current | 4 | 238 | 238 | 231 | 42 | — | 10.5 | 8 | 84 | 15.5 | 75.5 |

Median of each session’s largest gaps and long tasks in ms, then median renderer memory in MiB. Worst gap is the maximum across runs.

| PDF | Width | Reader | Gap | Worst gap | Pause gap | Scroll gap | Long task | Start RSS | Peak | Peak − start | After GC − start |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| scans | 1280 | before | 45 | 48 | — | 20 | 0 | 142.5 | 410.5 | 269 | 34.5 |
| scans | 1280 | current | 44 | 72 | — | 19 | 0 | 143.5 | 411 | 267.5 | 35 |
| paper | 1280 | before | 39 | 41 | — | 25.5 | 0 | 143.5 | 333.5 | 190.5 | 69 |
| paper | 1280 | current | 44.5 | 61 | — | 19.5 | 0 | 143 | 344.5 | 201.5 | 71 |
