Chromium 159.0.8154.6 · 350 ms pause before each set of ten turns.

Milliseconds to completed canvas and selectable text. Medians unless labeled otherwise. Max frame gap covers all measured actions.

| Series | Build | Run | PDF | Width | Workers | Turns | After pause | Immediate | Turn | Turn p95 | Worst turn | Jump | Zoom | Fit | Max gap |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| sustained | current | 1 | atlas | 1280 | 2 | 100 | 8.5 | 62 | 61 | 84 | 101 | 57.5 | 73.5 | 11 | 64 |
| sustained | current | 1 | atlas | 390 | 2 | 100 | 7.5 | 51 | 51 | 71 | 99 | 53 | 46 | 43 | 39 |
| sustained | current | 1 | scans | 1280 | 1 | 100 | 6.5 | 113.5 | 109 | 150 | 194 | 109 | 58.5 | 11 | 71 |
| sustained | current | 1 | scans | 390 | 1 | 100 | 3.5 | 102.5 | 99 | 131 | 156 | 112.5 | 40.5 | 40.5 | 63 |
| sustained-fit | current | 1 | atlas | 1280 | 2 | 100 | 9 | 60 | 59 | 78 | 106 | 63 | 70.5 | 14 | 75 |
| sustained-fit | current | 1 | atlas | 390 | 2 | 100 | 9 | 60.5 | 59 | 82 | 153 | 61.5 | 51.5 | 12 | 53 |
| sustained-fit | current | 1 | scans | 1280 | 1 | 100 | 5 | 111 | 109.5 | 152 | 182 | 113 | 52 | 15 | 88 |
| sustained-fit | current | 1 | scans | 390 | 1 | 100 | 4.5 | 115 | 113.5 | 138 | 169 | 130 | 41 | 7.5 | 48 |
| sustained-repeat | current | 1 | atlas | 1280 | 2 | 300 | 11 | 63 | 62 | 99 | 163 | 64 | 78 | 14.5 | 123 |
| sustained-pressure | before | 1 | atlas | 1280 | 2 | 100 | 10 | 62 | 60 | 94 | 132 | 59.5 | 81.5 | 11.5 | 87 |
| sustained-pressure | current | 1 | atlas | 1280 | 1 | 100 | 10.5 | 56 | 55 | 85 | 129 | 53.5 | 76.5 | 12 | 86 |

Renderer memory in MiB. Peak is the process high-water mark through the reading session. Live and both post-close GC samples follow forced collection. Nodes Δ compares the second close after GC to startup.

| Series | Build | Run | PDF | Width | Workers | Turns | Start | Open | 10 turns | Every 100 turns | Peak | Live | Closed | Closed GC | Reclosed GC | Final JS heap | Nodes Δ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| sustained | current | 1 | atlas | 1280 | 2 | 100 | 142 | 233 | 353 | 588 | 709 | 481 | 352 | 307 | 303 | 8 | -8 |
| sustained | current | 1 | atlas | 390 | 2 | 100 | 137 | 206 | 315 | 539 | 595 | 428 | 334 | 289 | 285 | 8 | -8 |
| sustained | current | 1 | scans | 1280 | 1 | 100 | 143 | 313 | 316 | 327 | 474 | 378 | 181 | 179 | 182 | 8 | -8 |
| sustained | current | 1 | scans | 390 | 1 | 100 | 137 | 274 | 275 | 330 | 443 | 277 | 169 | 167 | 169 | 8 | -8 |
| sustained-fit | current | 1 | atlas | 1280 | 2 | 100 | 143 | 235 | 355 | 623 | 755 | 524 | 373 | 327 | 325 | 8 | -8 |
| sustained-fit | current | 1 | atlas | 390 | 2 | 100 | 137 | 205 | 314 | 546 | 587 | 431 | 343 | 297 | 293 | 8 | -8 |
| sustained-fit | current | 1 | scans | 1280 | 1 | 100 | 143 | 311 | 342 | 331 | 491 | 379 | 182 | 180 | 182 | 8 | -8 |
| sustained-fit | current | 1 | scans | 390 | 1 | 100 | 136 | 272 | 274 | 266 | 415 | 319 | 168 | 166 | 168 | 8 | -8 |
| sustained-repeat | current | 1 | atlas | 1280 | 2 | 300 | 143 | 235 | 365 | 591 / 615 / 628 | 757 | 521 | 377 | 335 | 331 | 8 | -8 |
| sustained-pressure | before | 1 | atlas | 1280 | 2 | 100 | 142 | 222 | 364 | 590 | 712 | 493 | 358 | 314 | 312 | 8 | -8 |
| sustained-pressure | current | 1 | atlas | 1280 | 1 | 100 | 143 | 239 | 324 | 519 | 614 | 415 | 316 | 269 | 259 | 8 | -8 |
