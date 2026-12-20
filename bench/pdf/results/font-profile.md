## PDF reader

Chromium 159.0.8154.6 · 4 fresh browser sessions

Desktop frontend with the mocked bridge. The driver waits 350 ms in the chooser. Open and reopen start at file selection.

| PDF | Width | Reader | Click to selection | Click to ready | Reopen click to ready |
|---|---:|---|---:|---:|---:|
| brief | 1280 | current | 414.5 | 540.5 | 466 |
| paper | 1280 | current | 399.5 | 628 | 588.5 |

Medians in milliseconds per action. Reopen pools two fresh documents per session.

| PDF | Width | Reader | Runs | Draw | Open | Reopen | Next | Immediate | Back | Return | Zoom | Fit | Jump |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| brief | 1280 | current | 2 | 126.5 | 126.5 | 86 | 21 | — | 8.5 | 12.5 | 68 | 13.5 | 68.5 |
| paper | 1280 | current | 2 | 228.5 | 228.5 | 213 | 22 | — | 10 | 15 | 74.5 | 14 | 63.5 |

Negative times precede file selection. Renderer ready is the first ready signal, before document connection.

Startup phase medians from file selection in ms. Reopens pool two samples per session.

| PDF | Width | Reader | Attempt | Parser start | Parser ready | Read | Bytes ready | Renderer start | Renderer ready | First draw started |
|---|---:|---|---|---:|---:|---:|---:|---:|---:|---:|
| brief | 1280 | current | open | -413.5 | -192 | 4 | 17 | -288.5 | -232.5 | 40 |
| brief | 1280 | current | reopen | -377.5 | -271 | 3 | 4.5 | -368 | -328 | 20 |
| paper | 1280 | current | open | -399 | -229 | 3.5 | 21 | -319.5 | -274 | 53 |
| paper | 1280 | current | reopen | -367 | -283 | 2 | 13 | -359 | -333.5 | 38.5 |

Page 1 font messages before page 2 preparation. Times from selection in ms. Bytes include PDF.js metadata.

| PDF | Width | Reader | Fonts | Bytes | First font | Last font |
|---|---:|---|---:|---:|---:|---:|
| brief | 1280 | current | 1 | 537 | 46 | 46 |
| paper | 1280 | current | 13 | 162968 | 95 | 159.5 |

First page milestones from selection in ms. The last column is the first animation frame with the completed canvas.

| PDF | Width | Reader | Document | Page request | Drawing request | Text request | Graphics init | First operators sent | Frame returned | Attached |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| brief | 1280 | current | 24.5 | 24.5 | 32 | 32 | 40.5 | 90.5 | 112.5 | 126.5 |
| paper | 1280 | current | 40.5 | 41 | 48 | 48.5 | 53 | 177 | 215 | 228.5 |

Median of each session’s largest gaps and long tasks in ms, then median renderer memory in MiB. Worst gap is the maximum across runs.

| PDF | Width | Reader | Gap | Worst gap | Pause gap | Scroll gap | Long task | Start RSS | Peak | Peak − start | After GC − start |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| brief | 1280 | current | 48 | 58 | — | 19.5 | 0 | 143 | 302 | 159 | 50.5 |
| paper | 1280 | current | 47.5 | 52 | — | 17.5 | 0 | 142.5 | 332.5 | 190 | 70.5 |
