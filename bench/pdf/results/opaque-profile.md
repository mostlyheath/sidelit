## PDF reader

Chromium 159.0.8154.6 · 12 fresh browser sessions

Desktop frontend with the mocked bridge. The driver waits 350 ms in the chooser. Open and reopen start at file selection.

| PDF | Width | Reader | Click to selection | Click to ready | Reopen click to ready |
|---|---:|---|---:|---:|---:|
| opaque | 1280 | before | 395.5 | 487.5 | 477 |
| opaque | 1280 | current | 391.5 | 486.5 | 447.5 |
| transparent | 1280 | before | 384.5 | 470 | 461.5 |
| transparent | 1280 | current | 386.5 | 491.5 | 447 |
| paper | 1280 | before | 381.5 | 629 | 566 |
| paper | 1280 | current | 386 | 651.5 | 598 |

Medians in milliseconds per action. Reopen pools two fresh documents per session.

| PDF | Width | Reader | Runs | Draw | Open | Reopen | Next | Immediate | Back | Return | Zoom | Fit | Jump |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| opaque | 1280 | before | 2 | 91.5 | 91.5 | 95 | 17.5 | — | 11 | 14 | 59 | 14 | 41.5 |
| opaque | 1280 | current | 2 | 94.5 | 94.5 | 68.5 | 11 | — | 10 | 13 | 51.5 | 10 | 39.5 |
| transparent | 1280 | before | 2 | 85.5 | 85.5 | 78 | 14 | — | 17 | 11 | 56 | 13.5 | 39.5 |
| transparent | 1280 | current | 2 | 105 | 105 | 68.5 | 17 | — | 3 | 12 | 60.5 | 13.5 | 33.5 |
| paper | 1280 | before | 2 | 248 | 248 | 192 | 41.5 | — | 9 | 11 | 110.5 | 15 | 78 |
| paper | 1280 | current | 2 | 265.5 | 265.5 | 215.5 | 59.5 | — | 8.5 | 13 | 92.5 | 17 | 82 |

Negative times precede file selection. Renderer ready is the first ready signal, before document connection.

Startup phase medians from file selection in ms. Reopens pool two samples per session.

| PDF | Width | Reader | Attempt | Parser start | Parser ready | Read | Bytes ready | Renderer start | Renderer ready | First draw started |
|---|---:|---|---|---:|---:|---:|---:|---:|---:|---:|
| opaque | 1280 | before | open | -395 | -180 | 4 | 11 | -311.5 | -220.5 | 34.5 |
| opaque | 1280 | before | reopen | -378 | -182 | 2 | 13 | -365.5 | -301.5 | 29.5 |
| opaque | 1280 | current | open | -390.5 | -184.5 | 3 | 8 | -308.5 | -221 | 37 |
| opaque | 1280 | current | reopen | -379.5 | -182.5 | 2 | 6.5 | -370 | -323.5 | 18.5 |
| transparent | 1280 | before | open | -384 | -171 | 2.5 | 5 | -295.5 | -216.5 | 32.5 |
| transparent | 1280 | before | reopen | -386 | -168.5 | 3 | 7.5 | -381.5 | -298 | 21.5 |
| transparent | 1280 | current | open | -385.5 | -171 | 3 | 21 | -297.5 | -207.5 | 50.5 |
| transparent | 1280 | current | reopen | -378.5 | -193.5 | 1.5 | 8.5 | -370 | -323 | 21.5 |
| paper | 1280 | before | open | -381 | -164.5 | 3.5 | 12.5 | -298 | -207.5 | 45 |
| paper | 1280 | before | reopen | -377 | -192.5 | 2 | 10.5 | -366 | -314 | 33 |
| paper | 1280 | current | open | -385.5 | -163 | 8 | 28.5 | -298.5 | -210.5 | 68.5 |
| paper | 1280 | current | reopen | -382 | -196 | 2 | 18 | -371.5 | -314 | 42 |

First-page images. Median sums of elapsed intervals per open in ms. Concurrent image work can overlap.

| PDF | Width | Reader | Images | Pixels | Image creation | Worker scaling | Main canvas drawImage |
|---|---:|---|---:|---:|---:|---:|---:|
| opaque | 1280 | before | 1 | 227255 | 14.8 | 0.1 | 5.2 |
| opaque | 1280 | current | 1 | 227255 | 11.8 | 0.1 | 5.4 |
| transparent | 1280 | before | 1 | 227255 | 10.1 | 0.1 | 5.6 |
| transparent | 1280 | current | 1 | 227255 | 19.7 | 0.1 | 5.3 |
| paper | 1280 | before | 1 | 227040 | 40.7 | 9.3 | 7.4 |
| paper | 1280 | current | 1 | 227040 | 40.3 | 3.4 | 6.9 |

Page 1 soft masks across opens and reopens. Mask time is included in image creation. Packed counts the opaque shortcut.

| PDF | Width | Reader | Masks | Packed | Median mask ms | Median image ms |
|---|---:|---|---:|---:|---:|---:|
| opaque | 1280 | before | 6 | 0 | 3.9 | 15.4 |
| opaque | 1280 | current | 6 | 6 | 2.2 | 12.4 |
| transparent | 1280 | before | 6 | 0 | 4.3 | 14.7 |
| transparent | 1280 | current | 6 | 0 | 3.9 | 15.5 |
| paper | 1280 | before | 6 | 0 | 15 | 35.8 |
| paper | 1280 | current | 6 | 6 | 15.7 | 39.3 |

Page 1 font messages before page 2 preparation. Times from selection in ms. Bytes include PDF.js metadata.

| PDF | Width | Reader | Fonts | Bytes | First font | Last font |
|---|---:|---|---:|---:|---:|---:|
| opaque | 1280 | before | 1 | 537 | 52.5 | 52.5 |
| opaque | 1280 | current | 1 | 537 | 48 | 48 |
| transparent | 1280 | before | 1 | 537 | 51 | 51 |
| transparent | 1280 | current | 1 | 537 | 61 | 61 |
| paper | 1280 | before | 13 | 162968 | 82 | 159.5 |
| paper | 1280 | current | 13 | 162968 | 104 | 199.5 |

First page milestones from selection in ms. The last column is the first animation frame with the completed canvas.

| PDF | Width | Reader | Document | Page request | Drawing request | Text request | Graphics init | First operators sent | Frame returned | Attached |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| opaque | 1280 | before | 25 | 25 | 30.5 | 31.5 | 34.5 | 68 | 81 | 92 |
| opaque | 1280 | current | 22.5 | 23 | 32.5 | 33 | 37.5 | 77 | 83 | 94.5 |
| transparent | 1280 | before | 18.5 | 18.5 | 26.5 | 27 | 33.5 | 67 | 77 | 85.5 |
| transparent | 1280 | current | 35 | 35.5 | 46.5 | 48 | 50.5 | 80.5 | 94.5 | 105 |
| paper | 1280 | before | 31.5 | 32 | 38 | 38 | 46 | 174 | 235.5 | 248 |
| paper | 1280 | current | 54.5 | 54.5 | 62 | 62 | 68.5 | 213.5 | 254.5 | 265.5 |

Median of each session’s largest gaps and long tasks in ms, then median renderer memory in MiB. Worst gap is the maximum across runs.

| PDF | Width | Reader | Gap | Worst gap | Pause gap | Scroll gap | Long task | Start RSS | Peak | Peak − start | After GC − start |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| opaque | 1280 | before | 30 | 33 | — | 19 | 0 | 143.5 | 285 | 141.5 | 34.5 |
| opaque | 1280 | current | 25.5 | 28 | — | 17.5 | 0 | 143 | 276 | 133 | 37.5 |
| transparent | 1280 | before | 30 | 37 | — | 23.5 | 0 | 143 | 284.5 | 141.5 | 35 |
| transparent | 1280 | current | 33 | 35 | — | 20.5 | 0 | 142.5 | 286.5 | 144 | 37.5 |
| paper | 1280 | before | 51 | 67 | — | 25.5 | 0 | 142 | 335.5 | 193.5 | 71 |
| paper | 1280 | current | 45.5 | 51 | — | 19 | 0 | 141 | 345 | 204 | 72.5 |
