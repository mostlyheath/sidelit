## PDF reader

Chromium 159.0.8154.6 · 16 fresh browser sessions

Desktop frontend with the mocked bridge. The driver waits 350 ms in the chooser. Open and reopen start at file selection.

| PDF | Width | Reader | Click to selection | Click to ready | Reopen click to ready |
|---|---:|---|---:|---:|---:|
| paper | 1280 | before | 406 | 661.5 | 626 |
| paper | 1280 | current | 402 | 658 | 671.5 |

Medians in milliseconds per action. Reopen pools two fresh documents per session.

| PDF | Width | Reader | Runs | Draw | Open | Reopen | Next | Immediate | Back | Return | Zoom | Fit | Jump |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| paper | 1280 | before | 8 | 258.5 | 258.5 | 241.5 | 47 | — | 13 | 12 | 98 | 18.5 | 70.5 |
| paper | 1280 | current | 8 | 269.5 | 269.5 | 280.5 | 52 | — | 8 | 9.5 | 129.5 | 14.5 | 74 |

Median of each session’s largest gaps and long tasks in ms, then median renderer memory in MiB. Worst gap is the maximum across runs.

| PDF | Width | Reader | Gap | Worst gap | Pause gap | Scroll gap | Long task | Start RSS | Peak | Peak − start | After GC − start |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| paper | 1280 | before | 45 | 106 | — | 19.5 | 0 | 143 | 337 | 194 | 70 |
| paper | 1280 | current | 47.5 | 85 | — | 25 | 0 | 142.5 | 351 | 209 | 71 |
