## PDF reader

Chromium 159.0.8154.6 · 96 fresh browser sessions

Medians in milliseconds per action. Open includes module and worker startup. Reopen pools two fresh documents per session.

| PDF | Width | Reader | Runs | Draw | Open | Reopen | Next | Back | Return | Zoom | Fit | Jump |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| brief | 1280 | before | 3 | 589 | 589 | 229.5 | 83 | 76 | 69 | 89 | 69 | 61 |
| brief | 1280 | reference | 3 | 374 | 401 | 183.5 | 9 | 14 | 10 | 55 | 45 | 47 |
| brief | 1280 | cached | 3 | 291 | 291 | 186.5 | 42 | 11 | 18 | 55 | 17 | 59 |
| brief | 1280 | current | 3 | 258 | 258 | 171.5 | 46 | 15 | 19 | 73 | 17 | 40 |
| brief | 390 | before | 3 | 599 | 616 | 215.5 | 57 | 51 | 48 | 55 | 49 | 64 |
| brief | 390 | reference | 3 | 330 | 346 | 161 | 16 | 10 | 15 | 51 | 40 | 34 |
| brief | 390 | cached | 3 | 261 | 261 | 184.5 | 47 | 25 | 15 | 52 | 18 | 44 |
| brief | 390 | current | 3 | 262 | 272 | 200 | 44 | 15 | 17 | 42 | 16 | 33 |
| atlas | 1280 | before | 3 | 617 | 642 | 258.5 | 94 | 88 | 100 | 109 | 64 | 84 |
| atlas | 1280 | reference | 3 | 397 | 438 | 251.5 | 16 | 14 | 13 | 67 | 56 | 75 |
| atlas | 1280 | cached | 3 | 300 | 300 | 228 | 83 | 7 | 18 | 101 | 17 | 69 |
| atlas | 1280 | current | 3 | 351 | 351 | 218 | 79 | 12 | 17 | 68 | 19 | 67 |
| atlas | 390 | before | 3 | 612 | 625 | 220 | 92 | 85 | 71 | 67 | 49 | 86 |
| atlas | 390 | reference | 3 | 401 | 452 | 268 | 9 | 11 | 10 | 45 | 53 | 112 |
| atlas | 390 | cached | 3 | 349 | 349 | 203.5 | 75 | 17 | 17 | 55 | 19 | 58 |
| atlas | 390 | current | 3 | 292 | 292 | 219.5 | 79 | 14 | 15 | 63 | 14 | 77 |
| scans | 1280 | before | 3 | 699 | 699 | 325.5 | 119 | 141 | 124 | 37 | 51 | 140 |
| scans | 1280 | reference | 3 | 481 | 481 | 321.5 | 89 | 6 | 15 | 62 | 62 | 122 |
| scans | 1280 | cached | 3 | 358 | 358 | 268.5 | 125 | 12 | 14 | 143 | 12 | 111 |
| scans | 1280 | current | 3 | 486 | 486 | 269 | 120 | 4 | 12 | 48 | 13 | 153 |
| scans | 390 | before | 3 | 781 | 781 | 316.5 | 126 | 143 | 115 | 45 | 43 | 141 |
| scans | 390 | reference | 3 | 546 | 546 | 362 | 109 | 6 | 15 | 41 | 40 | 120 |
| scans | 390 | cached | 3 | 355 | 355 | 298 | 117 | 13 | 11 | 119 | 15 | 144 |
| scans | 390 | current | 3 | 421 | 421 | 256 | 128 | 7 | 14 | 46 | 13 | 114 |
| paper | 1280 | before | 3 | 777 | 777 | 334 | 112 | 59 | 77 | 95 | 73 | 85 |
| paper | 1280 | reference | 3 | 488 | 544 | 358 | 33 | 9 | 16 | 94 | 71 | 144 |
| paper | 1280 | cached | 3 | 353 | 353 | 288.5 | 103 | 10 | 18 | 88 | 18 | 51 |
| paper | 1280 | current | 3 | 454 | 454 | 303.5 | 93 | 15 | 16 | 105 | 18 | 58 |
| paper | 390 | before | 3 | 705 | 705 | 381 | 106 | 51 | 74 | 89 | 59 | 66 |
| paper | 390 | reference | 3 | 527 | 556 | 327 | 13 | 10 | 14 | 56 | 40 | 88 |
| paper | 390 | cached | 3 | 441 | 441 | 334.5 | 123 | 15 | 18 | 61 | 18 | 65 |
| paper | 390 | current | 3 | 338 | 338 | 294.5 | 99 | 10 | 17 | 87 | 17 | 47 |

Median of each session’s largest gaps and long tasks in ms, then median renderer memory in MiB. Worst gap is the maximum across runs.

| PDF | Width | Reader | Gap | Worst gap | Scroll gap | Long task | Start RSS | Peak | Peak − start | After GC − start |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| brief | 1280 | before | 53 | 80 | 26 | 0 | 143 | 260 | 117 | 39 |
| brief | 1280 | reference | 51 | 57 | 18 | 0 | 102 | 343 | 241 | 56 |
| brief | 1280 | cached | 49 | 58 | 17 | 0 | 143 | 278 | 135 | 40 |
| brief | 1280 | current | 49 | 49 | 20 | 0 | 143 | 279 | 136 | 42 |
| brief | 390 | before | 50 | 51 | 19 | 0 | 141 | 217 | 76 | 26 |
| brief | 390 | reference | 48 | 49 | 25 | 0 | 101 | 252 | 151 | 44 |
| brief | 390 | cached | 48 | 54 | 17 | 0 | 141 | 216 | 76 | 24 |
| brief | 390 | current | 50 | 54 | 18 | 0 | 141 | 217 | 75 | 25 |
| atlas | 1280 | before | 56 | 62 | 22 | 0 | 143 | 287 | 145 | 49 |
| atlas | 1280 | reference | 55 | 65 | 19 | 0 | 101 | 443 | 342 | 65 |
| atlas | 1280 | cached | 52 | 58 | 18 | 0 | 143 | 299 | 156 | 50 |
| atlas | 1280 | current | 48 | 54 | 30 | 0 | 144 | 294 | 150 | 45 |
| atlas | 390 | before | 46 | 53 | 20 | 0 | 142 | 250 | 108 | 33 |
| atlas | 390 | reference | 57 | 60 | 19 | 0 | 101 | 282 | 181 | 56 |
| atlas | 390 | cached | 30 | 47 | 17 | 0 | 140 | 242 | 101 | 31 |
| atlas | 390 | current | 38 | 38 | 19 | 0 | 141 | 239 | 98 | 30 |
| scans | 1280 | before | 39 | 42 | 18 | 0 | 143 | 392 | 249 | 31 |
| scans | 1280 | reference | 50 | 57 | 19 | 0 | 101 | 549 | 448 | 50 |
| scans | 1280 | cached | 38 | 40 | 18 | 0 | 140 | 395 | 255 | 35 |
| scans | 1280 | current | 42 | 45 | 31 | 0 | 143 | 407 | 265 | 31 |
| scans | 390 | before | 40 | 41 | 17 | 0 | 141 | 347 | 206 | 20 |
| scans | 390 | reference | 56 | 62 | 19 | 0 | 101 | 454 | 353 | 42 |
| scans | 390 | cached | 41 | 50 | 18 | 0 | 141 | 358 | 217 | 21 |
| scans | 390 | current | 37 | 56 | 17 | 0 | 142 | 357 | 215 | 20 |
| paper | 1280 | before | 75 | 79 | 21 | 55 | 143 | 299 | 156 | 54 |
| paper | 1280 | reference | 77 | 152 | 19 | 73 | 101 | 452 | 351 | 75 |
| paper | 1280 | cached | 64 | 77 | 17 | 57 | 142 | 317 | 175 | 57 |
| paper | 1280 | current | 73 | 101 | 17 | 58 | 143 | 317 | 175 | 55 |
| paper | 390 | before | 68 | 82 | 22 | 50 | 141 | 263 | 121 | 41 |
| paper | 390 | reference | 55 | 56 | 18 | 0 | 101 | 279 | 178 | 61 |
| paper | 390 | cached | 54 | 58 | 18 | 51 | 141 | 258 | 117 | 40 |
| paper | 390 | current | 60 | 63 | 18 | 50 | 141 | 254 | 113 | 39 |
