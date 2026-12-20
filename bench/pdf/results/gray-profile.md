## PDF reader

Chromium 159.0.8154.6 · 8 fresh browser sessions

Desktop frontend with the mocked bridge. The driver waits 350 ms in the chooser. Open and reopen start at file selection.

| PDF | Width | Reader | Click to selection | Click to ready | Reopen click to ready |
|---|---:|---|---:|---:|---:|
| scans | 1280 | before | 396 | 671 | 616.5 |
| scans | 1280 | current | 399 | 660 | 606 |
| paper | 1280 | before | 392.5 | 612 | 592.5 |
| paper | 1280 | current | 395.5 | 657.5 | 598 |

Medians in milliseconds per action. Reopen pools two fresh documents per session.

| PDF | Width | Reader | Runs | Draw | Open | Reopen | Next | Immediate | Back | Return | Zoom | Fit | Jump |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| scans | 1280 | before | 2 | 275 | 275 | 241.5 | 77.5 | — | 9.5 | 12 | 46 | 14 | 146 |
| scans | 1280 | current | 2 | 261 | 261 | 222 | 60.5 | — | 11 | 14 | 44 | 15 | 123 |
| paper | 1280 | before | 2 | 219.5 | 219.5 | 197.5 | 42 | — | 12.5 | 15.5 | 138.5 | 11.5 | 63.5 |
| paper | 1280 | current | 2 | 262 | 262 | 189.5 | 44 | — | 13.5 | 13.5 | 83.5 | 13.5 | 63 |

Negative times precede file selection. Renderer ready is the first ready signal, before document connection.

Startup phase medians from file selection in ms. Reopens pool two samples per session.

| PDF | Width | Reader | Attempt | Parser start | Parser ready | Read | Bytes ready | Renderer start | Renderer ready | First draw started |
|---|---:|---|---|---:|---:|---:|---:|---:|---:|---:|
| scans | 1280 | before | open | -396 | -175 | 3.5 | 107 | -310 | -219.5 | 126 |
| scans | 1280 | before | reopen | -379.5 | -159 | 2.5 | 83.5 | -367.5 | -305 | 99 |
| scans | 1280 | current | open | -398.5 | -143.5 | 5.5 | 99.5 | -306.5 | -210 | 116 |
| scans | 1280 | current | reopen | -376.5 | -198 | 2.5 | 78.5 | -368.5 | -313 | 97 |
| paper | 1280 | before | open | -392 | -143.5 | 4 | 19.5 | -296.5 | -188.5 | 53 |
| paper | 1280 | before | reopen | -383 | -186 | 5 | 20.5 | -366 | -316 | 51 |
| paper | 1280 | current | open | -392.5 | -200.5 | 5 | 20.5 | -319 | -246.5 | 51.5 |
| paper | 1280 | current | reopen | -399 | -221.5 | 4 | 20 | -389 | -329.5 | 44.5 |

First-page images. Median sums of elapsed intervals per open in ms. Concurrent image work can overlap.

| PDF | Width | Reader | Images | Pixels | Image creation | Worker scaling | Main canvas drawImage |
|---|---:|---|---:|---:|---:|---:|---:|
| scans | 1280 | before | 1 | 6291456 | 76.9 | 0 | 11.5 |
| scans | 1280 | current | 1 | 6291456 | 73.2 | 0 | 10.1 |
| paper | 1280 | before | 1 | 227040 | 33.9 | 4.8 | 6.4 |
| paper | 1280 | current | 1 | 227040 | 38.9 | 9.6 | 6.7 |

Page 1 font messages before page 2 preparation. Times from selection in ms. Bytes include PDF.js metadata.

| PDF | Width | Reader | Fonts | Bytes | First font | Last font |
|---|---:|---|---:|---:|---:|---:|
| scans | 1280 | before | 1 | 537 | 138 | 138 |
| scans | 1280 | current | 1 | 537 | 129.5 | 129.5 |
| paper | 1280 | before | 13 | 162968 | 84.5 | 149 |
| paper | 1280 | current | 13 | 162968 | 86 | 180.5 |

First page milestones from selection in ms. The last column is the first animation frame with the completed canvas.

| PDF | Width | Reader | Document | Page request | Drawing request | Text request | Graphics init | First operators sent | Frame returned | Attached |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| scans | 1280 | before | 114 | 114 | 119.5 | 120 | — | — | — | 275 |
| scans | 1280 | current | 106 | 106 | 112 | 112.5 | — | — | — | 261 |
| paper | 1280 | before | 43 | 43.5 | 49.5 | 49.5 | 53 | 168 | 204 | 220 |
| paper | 1280 | current | 40 | 41 | 46.5 | 47 | 51.5 | 195 | 249.5 | 262 |

Median of each session’s largest gaps and long tasks in ms, then median renderer memory in MiB. Worst gap is the maximum across runs.

| PDF | Width | Reader | Gap | Worst gap | Pause gap | Scroll gap | Long task | Start RSS | Peak | Peak − start | After GC − start |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| scans | 1280 | before | 44.5 | 47 | — | 17.5 | 0 | 143 | 411 | 268 | 32.5 |
| scans | 1280 | current | 39 | 42 | — | 23 | 0 | 143.5 | 411.5 | 268 | 35.5 |
| paper | 1280 | before | 57.5 | 77 | — | 24.5 | 28 | 143.5 | 345.5 | 202 | 70 |
| paper | 1280 | current | 39 | 42 | — | 18 | 0 | 142.5 | 335.5 | 193 | 71 |
