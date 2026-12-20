## PDF reader

Chromium 159.0.8154.6 · 48 fresh browser sessions

Reading pause before Next · 600 ms. Pause gap is the median largest frame interval during that time.

Medians in milliseconds per action. Open includes module and worker startup. Reopen pools two fresh documents per session.

| PDF | Width | Reader | Runs | Draw | Open | Reopen | Next | Immediate | Back | Return | Zoom | Fit | Jump |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| brief | 1280 | before | 3 | 266 | 266 | 184 | 17 | 57 | 12 | 17 | 65 | 12 | 45 |
| brief | 1280 | current | 3 | 321 | 321 | 188 | 18 | 54 | 10 | 14 | 94 | 17 | 46 |
| brief | 390 | before | 3 | 293 | 293 | 202.5 | 18 | 40 | 17 | 18 | 47 | 18 | 53 |
| brief | 390 | current | 3 | 258 | 258 | 215 | 13 | 23 | 19 | 16 | 50 | 17 | 40 |
| atlas | 1280 | before | 3 | 309 | 309 | 265.5 | 18 | 96 | 10 | 18 | 68 | 17 | 88 |
| atlas | 1280 | current | 3 | 295 | 295 | 239.5 | 24 | 69 | 8 | 18 | 79 | 17 | 72 |
| atlas | 390 | before | 3 | 388 | 388 | 304.5 | 20 | 86 | 10 | 17 | 66 | 21 | 100 |
| atlas | 390 | current | 3 | 340 | 340 | 288.5 | 13 | 40 | 15 | 13 | 48 | 18 | 85 |
| scans | 1280 | before | 3 | 386 | 386 | 294.5 | 15 | 124 | 9 | 15 | 39 | 12 | 136 |
| scans | 1280 | current | 3 | 422 | 422 | 281.5 | 14 | 106 | 8 | 14 | 48 | 15 | 133 |
| scans | 390 | before | 3 | 366 | 366 | 341.5 | 15 | 87 | 13 | 12 | 51 | 12 | 153 |
| scans | 390 | current | 3 | 335 | 335 | 313.5 | 14 | 92 | 16 | 9 | 46 | 11 | 143 |
| paper | 1280 | before | 3 | 444 | 444 | 453.5 | 22 | 128 | 15 | 15 | 123 | 22 | 98 |
| paper | 1280 | current | 3 | 469 | 469 | 416 | 23 | 53 | 15 | 17 | 105 | 19 | 84 |
| paper | 390 | before | 3 | 465 | 465 | 340 | 20 | 136 | 17 | 8 | 97 | 15 | 70 |
| paper | 390 | current | 3 | 527 | 527 | 289 | 23 | 55 | 20 | 19 | 63 | 18 | 51 |

Rapid turns in ms. Settle starts at the last click. Total starts at the first click.

| PDF | Width | Reader | Reverse settle | Reverse total | Forward settle | Forward total |
|---|---:|---|---:|---:|---:|---:|
| brief | 1280 | before | 55 | 111 | 61 | 73 |
| brief | 1280 | current | 18 | 84 | 39 | 45 |
| brief | 390 | before | 38 | 94 | 51 | 66 |
| brief | 390 | current | 16 | 72 | 54 | 71 |
| atlas | 1280 | before | 93 | 144 | 73 | 87 |
| atlas | 1280 | current | 18 | 70 | 96 | 103 |
| atlas | 390 | before | 137 | 199 | 130 | 142 |
| atlas | 390 | current | 19 | 83 | 104 | 118 |
| scans | 1280 | before | 60 | 158 | 194 | 201 |
| scans | 1280 | current | 17 | 88 | 174 | 187 |
| scans | 390 | before | 60 | 131 | 188 | 210 |
| scans | 390 | current | 40 | 96 | 235 | 248 |
| paper | 1280 | before | 143 | 206 | 210 | 221 |
| paper | 1280 | current | 59 | 152 | 202 | 214 |
| paper | 390 | before | 104 | 185 | 105 | 119 |
| paper | 390 | current | 21 | 81 | 158 | 161 |

Median of each session’s largest gaps and long tasks in ms, then median renderer memory in MiB. Worst gap is the maximum across runs.

| PDF | Width | Reader | Gap | Worst gap | Pause gap | Scroll gap | Long task | Start RSS | Peak | Peak − start | After GC − start |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| brief | 1280 | before | 37 | 39 | 22 | 18 | 0 | 143 | 283 | 141 | 47 |
| brief | 1280 | current | 45 | 58 | 21 | 25 | 0 | 143 | 305 | 163 | 49 |
| brief | 390 | before | 39 | 40 | 21 | 19 | 0 | 142 | 233 | 92 | 29 |
| brief | 390 | current | 38 | 53 | 25 | 17 | 0 | 142 | 231 | 89 | 28 |
| atlas | 1280 | before | 39 | 40 | 21 | 19 | 0 | 143 | 320 | 177 | 62 |
| atlas | 1280 | current | 36 | 50 | 18 | 19 | 0 | 143 | 318 | 175 | 61 |
| atlas | 390 | before | 52 | 52 | 28 | 22 | 0 | 141 | 269 | 127 | 43 |
| atlas | 390 | current | 41 | 59 | 23 | 23 | 0 | 141 | 267 | 126 | 42 |
| scans | 1280 | before | 44 | 56 | 26 | 20 | 0 | 144 | 407 | 264 | 31 |
| scans | 1280 | current | 47 | 56 | 27 | 24 | 0 | 142 | 405 | 262 | 32 |
| scans | 390 | before | 48 | 59 | 22 | 18 | 0 | 142 | 371 | 228 | 19 |
| scans | 390 | current | 48 | 64 | 21 | 19 | 0 | 141 | 361 | 219 | 19 |
| paper | 1280 | before | 57 | 80 | 59 | 25 | 0 | 142 | 345 | 202 | 69 |
| paper | 1280 | current | 65 | 67 | 33 | 23 | 0 | 143 | 346 | 204 | 66 |
| paper | 390 | before | 56 | 58 | 39 | 30 | 0 | 142 | 278 | 137 | 47 |
| paper | 390 | current | 64 | 93 | 29 | 22 | 0 | 141 | 279 | 138 | 46 |
