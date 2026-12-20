## PDF reader

Chromium 159.0.8154.6 · 6 fresh browser sessions

Desktop frontend with the mocked bridge. The driver waits 350 ms in the chooser. Open and reopen start at file selection.

| PDF | Width | Reader | Click to selection | Click to ready | Reopen click to ready |
|---|---:|---|---:|---:|---:|
| scans | 1280 | before | 384 | 668 | 658 |
| scans | 1280 | current | 391 | 623 | 620 |

Medians in milliseconds per action. Reopen pools two fresh documents per session.

| PDF | Width | Reader | Runs | Draw | Open | Reopen | Next | Immediate | Back | Return | Zoom | Fit | Jump |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| scans | 1280 | before | 3 | 284 | 284 | 259.5 | 92 | — | 3 | 11 | 57 | 12 | 132 |
| scans | 1280 | current | 3 | 231 | 231 | 219 | 55 | — | 8 | 14 | 50 | 14 | 104 |

Negative times precede file selection. Renderer ready is the first ready signal, before document connection.

Startup phase medians from file selection in ms. Reopens pool two samples per session.

| PDF | Width | Reader | Attempt | Parser start | Parser ready | Read | Bytes ready | Renderer start | Renderer ready | First draw started |
|---|---:|---|---|---:|---:|---:|---:|---:|---:|---:|
| scans | 1280 | before | open | -383 | -188 | 4 | 113 | -302 | -232 | 131 |
| scans | 1280 | before | reopen | -396 | -187 | 4 | 110 | -393.5 | -327.5 | 130.5 |
| scans | 1280 | current | open | -391 | -171 | 5 | 69 | -303 | -215 | 89 |
| scans | 1280 | current | reopen | -381.5 | -205.5 | 2.5 | 89.5 | -368 | -312.5 | 104 |

First-page images. Median sums of elapsed intervals per open in ms. Concurrent image work can overlap.

| PDF | Width | Reader | Images | Pixels | Image creation | Worker scaling | Main canvas drawImage |
|---|---:|---|---:|---:|---:|---:|---:|
| scans | 1280 | before | 1 | 6291456 | 88.8 | 0 | 12.3 |
| scans | 1280 | current | 1 | 6291456 | 66.5 | 0 | 12.5 |

Page 1 font messages before page 2 preparation. Times from selection in ms. Bytes include PDF.js metadata.

| PDF | Width | Reader | Fonts | Bytes | First font | Last font |
|---|---:|---|---:|---:|---:|---:|
| scans | 1280 | before | 1 | 537 | 141 | 141 |
| scans | 1280 | current | 1 | 537 | 103 | 103 |

First page milestones from selection in ms. The last column is the first animation frame with the completed canvas.

| PDF | Width | Reader | Document | Page request | Drawing request | Text request | Graphics init | First operators sent | Frame returned | Attached |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| scans | 1280 | before | 119 | 119 | 124 | 125 | — | — | — | 284 |
| scans | 1280 | current | 76 | 76 | 85 | 85 | — | — | — | 232 |

Median of each session’s largest gaps and long tasks in ms, then median renderer memory in MiB. Worst gap is the maximum across runs.

| PDF | Width | Reader | Gap | Worst gap | Pause gap | Scroll gap | Long task | Start RSS | Peak | Peak − start | After GC − start |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| scans | 1280 | before | 51 | 56 | — | 18 | 0 | 143 | 411 | 268 | 35 |
| scans | 1280 | current | 41 | 44 | — | 17 | 0 | 143 | 411 | 268 | 34 |
