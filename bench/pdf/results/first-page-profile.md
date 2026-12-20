## PDF reader

Chromium 159.0.8154.6 · 8 fresh browser sessions

Desktop frontend with the mocked bridge. The driver waits 350 ms in the chooser. Open and reopen start at file selection.

| PDF | Width | Reader | Click to selection | Click to ready | Reopen click to ready |
|---|---:|---|---:|---:|---:|
| brief | 1280 | before | 400.5 | 515 | 500.5 |
| brief | 1280 | current | 402.5 | 527 | 464 |
| paper | 1280 | before | 425.5 | 723.5 | 587 |
| paper | 1280 | current | 383 | 633 | 674 |

Medians in milliseconds per action. Reopen pools two fresh documents per session.

| PDF | Width | Reader | Runs | Draw | Open | Reopen | Next | Immediate | Back | Return | Zoom | Fit | Jump |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| brief | 1280 | before | 2 | 115 | 115 | 107 | 28.5 | — | 17 | 14.5 | 68 | 16 | 51 |
| brief | 1280 | current | 2 | 124.5 | 124.5 | 82 | 25 | — | 9.5 | 17 | 76 | 15 | 54.5 |
| paper | 1280 | before | 2 | 298.5 | 298.5 | 215.5 | 41.5 | — | 9 | 15 | 109.5 | 16.5 | 61.5 |
| paper | 1280 | current | 2 | 250 | 250 | 276.5 | 64.5 | — | 9 | 15 | 116.5 | 14.5 | 80.5 |

Negative times precede file selection. Renderer ready is the first ready signal, before document connection.

Startup phase medians from file selection in ms. Reopens pool two samples per session.

| PDF | Width | Reader | Attempt | Parser start | Parser ready | Read | Bytes ready | Renderer start | Renderer ready | First draw started |
|---|---:|---|---|---:|---:|---:|---:|---:|---:|---:|
| brief | 1280 | before | open | -399.5 | -229 | 2.5 | 4.5 | 14.5 | 70 | 42.5 |
| brief | 1280 | before | reopen | -392 | -283.5 | 1.5 | 7 | 8.5 | 53.5 | 26 |
| brief | 1280 | current | open | -402 | -223.5 | 7 | 20 | -308 | -262.5 | 37.5 |
| brief | 1280 | current | reopen | -381 | -266 | 2.5 | 5 | -368.5 | -328.5 | 19.5 |
| paper | 1280 | before | open | -425 | -251 | 5 | 30 | 31.5 | 86 | 80.5 |
| paper | 1280 | before | reopen | -371.5 | -270.5 | 2 | 10.5 | 11 | 52.5 | 47 |
| paper | 1280 | current | open | -383 | -220 | 3 | 19 | -306.5 | -265 | 69 |
| paper | 1280 | current | reopen | -397.5 | -283 | 2.5 | 16.5 | -390 | -335 | 47 |

First page milestones from selection in ms. The last column is the first animation frame with the completed canvas.

| PDF | Width | Reader | Document | Page request | Drawing request | Text request | Graphics init | First operators sent | Frame returned | Attached |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| brief | 1280 | before | 25.5 | 33.5 | 38 | 38.5 | 71 | 90 | 105.5 | 115 |
| brief | 1280 | current | 25.5 | 25.5 | 32.5 | 32.5 | 38 | 91.5 | 110 | 125 |
| paper | 1280 | before | 61 | 67 | 73 | 74 | 86.5 | 236.5 | 285 | 298.5 |
| paper | 1280 | current | 49 | 49.5 | 57 | 58 | 69.5 | 192 | 240.5 | 250 |

Median of each session’s largest gaps and long tasks in ms, then median renderer memory in MiB. Worst gap is the maximum across runs.

| PDF | Width | Reader | Gap | Worst gap | Pause gap | Scroll gap | Long task | Start RSS | Peak | Peak − start | After GC − start |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| brief | 1280 | before | 44.5 | 50 | — | 18 | 0 | 142.5 | 292 | 149.5 | 51 |
| brief | 1280 | current | 34 | 37 | — | 20.5 | 0 | 143.5 | 300.5 | 157 | 50 |
| paper | 1280 | before | 53 | 67 | — | 22 | 27 | 142 | 344.5 | 202.5 | 71.5 |
| paper | 1280 | current | 40 | 47 | — | 21 | 0 | 143.5 | 344 | 200.5 | 70 |
