## PDF reader

Chromium 159.0.8154.6 · 48 fresh browser sessions

Reading pause before Next · 600 ms. Pause gap is the median largest frame interval during that time.

Medians in milliseconds per action. Open includes module and worker startup. Reopen pools two fresh documents per session.

| PDF | Width | Reader | Runs | Draw | Open | Reopen | Next | Immediate | Back | Return | Zoom | Fit | Jump |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| brief | 1280 | before | 3 | 340 | 340 | 189 | 49 | 37 | 12 | 17 | 71 | 21 | 48 |
| brief | 1280 | current | 3 | 297 | 297 | 223.5 | 17 | 54 | 11 | 17 | 64 | 21 | 55 |
| brief | 390 | before | 3 | 243 | 243 | 154.5 | 57 | 47 | 16 | 19 | 40 | 19 | 40 |
| brief | 390 | current | 3 | 279 | 279 | 198.5 | 18 | 50 | 11 | 17 | 48 | 17 | 69 |
| atlas | 1280 | before | 3 | 366 | 366 | 274 | 92 | 81 | 16 | 20 | 65 | 17 | 79 |
| atlas | 1280 | current | 3 | 382 | 382 | 228.5 | 19 | 77 | 19 | 16 | 60 | 18 | 89 |
| atlas | 390 | before | 3 | 305 | 305 | 267 | 90 | 87 | 12 | 16 | 50 | 19 | 85 |
| atlas | 390 | current | 3 | 336 | 336 | 232 | 18 | 68 | 16 | 18 | 42 | 18 | 72 |
| scans | 1280 | before | 3 | 380 | 380 | 274 | 118 | 120 | 6 | 14 | 44 | 15 | 128 |
| scans | 1280 | current | 3 | 407 | 407 | 320 | 15 | 105 | 9 | 11 | 46 | 13 | 132 |
| scans | 390 | before | 3 | 362 | 362 | 315 | 98 | 95 | 13 | 15 | 55 | 13 | 128 |
| scans | 390 | current | 3 | 387 | 387 | 278 | 15 | 113 | 15 | 12 | 38 | 15 | 131 |
| paper | 1280 | before | 3 | 465 | 465 | 300.5 | 114 | 85 | 17 | 18 | 90 | 17 | 69 |
| paper | 1280 | current | 3 | 409 | 409 | 385.5 | 23 | 109 | 6 | 18 | 97 | 17 | 67 |
| paper | 390 | before | 3 | 406 | 406 | 280 | 104 | 76 | 14 | 18 | 61 | 18 | 50 |
| paper | 390 | current | 3 | 405 | 405 | 311 | 23 | 116 | 15 | 19 | 65 | 24 | 50 |

Median of each session’s largest gaps and long tasks in ms, then median renderer memory in MiB. Worst gap is the maximum across runs.

| PDF | Width | Reader | Gap | Worst gap | Pause gap | Scroll gap | Long task | Start RSS | Peak | Peak − start | After GC − start |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| brief | 1280 | before | 49 | 68 | 21 | 18 | 0 | 144 | 286 | 142 | 41 |
| brief | 1280 | current | 47 | 53 | 27 | 24 | 0 | 143 | 304 | 161 | 47 |
| brief | 390 | before | 44 | 44 | 23 | 18 | 0 | 141 | 229 | 88 | 26 |
| brief | 390 | current | 37 | 46 | 22 | 20 | 0 | 141 | 226 | 85 | 27 |
| atlas | 1280 | before | 51 | 58 | 21 | 19 | 0 | 143 | 316 | 173 | 48 |
| atlas | 1280 | current | 38 | 48 | 25 | 21 | 0 | 142 | 309 | 167 | 54 |
| atlas | 390 | before | 48 | 48 | 19 | 17 | 0 | 141 | 258 | 117 | 30 |
| atlas | 390 | current | 49 | 63 | 24 | 18 | 0 | 142 | 253 | 111 | 36 |
| scans | 1280 | before | 42 | 59 | 21 | 17 | 0 | 141 | 407 | 266 | 32 |
| scans | 1280 | current | 43 | 48 | 24 | 22 | 0 | 143 | 404 | 261 | 31 |
| scans | 390 | before | 40 | 53 | 22 | 26 | 0 | 141 | 357 | 216 | 19 |
| scans | 390 | current | 41 | 48 | 23 | 17 | 0 | 142 | 354 | 213 | 20 |
| paper | 1280 | before | 64 | 85 | 20 | 19 | 64 | 143 | 330 | 187 | 58 |
| paper | 1280 | current | 44 | 44 | 34 | 20 | 0 | 142 | 332 | 190 | 63 |
| paper | 390 | before | 67 | 81 | 21 | 20 | 0 | 142 | 272 | 130 | 37 |
| paper | 390 | current | 31 | 39 | 31 | 19 | 0 | 140 | 270 | 130 | 44 |
