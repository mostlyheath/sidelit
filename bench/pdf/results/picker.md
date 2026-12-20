## PDF reader

Chromium 159.0.8154.6 · 18 fresh browser sessions

Desktop frontend with the mocked bridge. The driver waits 350 ms in the chooser. Open and reopen start at file selection.

| PDF | Width | Reader | Click to selection | Click to ready | Reopen click to ready |
|---|---:|---|---:|---:|---:|
| brief | 1280 | before | 373 | 622 | 566.5 |
| brief | 1280 | current | 418 | 561 | 530.5 |
| scans | 1280 | before | 387 | 808 | 642.5 |
| scans | 1280 | current | 398 | 645 | 640.5 |
| paper | 1280 | before | 374 | 775 | 734.5 |
| paper | 1280 | current | 393 | 676 | 609.5 |

Medians in milliseconds per action. Reopen pools two fresh documents per session.

| PDF | Width | Reader | Runs | Draw | Open | Reopen | Next | Immediate | Back | Return | Zoom | Fit | Jump |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| brief | 1280 | before | 3 | 249 | 249 | 189 | 35 | — | 11 | 14 | 76 | 12 | 51 |
| brief | 1280 | current | 3 | 143 | 143 | 139.5 | 24 | — | 7 | 16 | 60 | 14 | 48 |
| scans | 1280 | before | 3 | 408 | 408 | 262.5 | 72 | — | 8 | 14 | 49 | 14 | 125 |
| scans | 1280 | current | 3 | 244 | 244 | 258 | 70 | — | 5 | 13 | 53 | 13 | 123 |
| paper | 1280 | before | 3 | 405 | 405 | 346.5 | 53 | — | 7 | 14 | 94 | 26 | 71 |
| paper | 1280 | current | 3 | 284 | 284 | 219.5 | 25 | — | 7 | 14 | 70 | 13 | 65 |

Rapid turns in ms. Settle starts at the last click. Total starts at the first click.

| PDF | Width | Reader | Reverse settle | Reverse total | Forward settle | Forward total |
|---|---:|---|---:|---:|---:|---:|
| brief | 1280 | before | 24 | 77 | 57 | 65 |
| brief | 1280 | current | 20 | 79 | 45 | 55 |
| scans | 1280 | before | 12 | 77 | 202 | 210 |
| scans | 1280 | current | 13 | 75 | 155 | 172 |
| paper | 1280 | before | 42 | 107 | 156 | 161 |
| paper | 1280 | current | 21 | 79 | 156 | 174 |

Median of each session’s largest gaps and long tasks in ms, then median renderer memory in MiB. Worst gap is the maximum across runs.

| PDF | Width | Reader | Gap | Worst gap | Pause gap | Scroll gap | Long task | Start RSS | Peak | Peak − start | After GC − start |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| brief | 1280 | before | 41 | 57 | — | 28 | 0 | 143 | 296 | 155 | 53 |
| brief | 1280 | current | 51 | 55 | — | 19 | 0 | 142 | 301 | 158 | 51 |
| scans | 1280 | before | 48 | 49 | — | 18 | 0 | 142 | 410 | 268 | 33 |
| scans | 1280 | current | 44 | 59 | — | 20 | 0 | 143 | 409 | 266 | 34 |
| paper | 1280 | before | 44 | 50 | — | 28 | 0 | 144 | 344 | 200 | 74 |
| paper | 1280 | current | 42 | 50 | — | 18 | 0 | 142 | 331 | 191 | 71 |
