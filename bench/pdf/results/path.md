Chromium 159.0.8154.6 · 350 ms pause before each set of ten turns.

Milliseconds to completed canvas and selectable text. Medians unless labeled otherwise. Max frame gap covers all measured actions.

| Series | Build | Run | PDF | Width | Workers | Turns | After pause | Immediate | Turn | Turn p95 | Worst turn | Jump | Zoom | Fit | Max gap |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| path-stock | current | 1 | atlas | 1280 | 2 | 300 | 9.5 | 62 | 60.5 | 90 | 148 | 63.5 | 72.5 | 13 | 98 |
| path-batch | current | 1 | atlas | 1280 | 2 | 300 | 9 | 57 | 55 | 83 | 120 | 56.5 | 76 | 13 | 77 |
| path-repeat-stock | current | 1 | atlas | 1280 | 2 | 300 | 10.5 | 68 | 66 | 97 | 168 | 72.5 | 81.5 | 15.5 | 110 |
| path-repeat-batch | current | 1 | atlas | 1280 | 2 | 300 | 10.5 | 64 | 62 | 95 | 125 | 65 | 86.5 | 17 | 104 |
| path-reverse | before | 1 | atlas | 1280 | 2 | 300 | 12 | 71 | 69 | 102 | 136 | 69 | 81.5 | 14 | 130 |
| path-reverse | current | 1 | atlas | 1280 | 2 | 300 | 11 | 63 | 62 | 91 | 146 | 64 | 85 | 13.5 | 101 |
| path-narrow | before | 1 | atlas | 390 | 2 | 100 | 15.5 | 63 | 60.5 | 85 | 119 | 64.5 | 50 | 12 | 49 |
| path-narrow | current | 1 | atlas | 390 | 2 | 100 | 10.5 | 53 | 50 | 78 | 101 | 53.5 | 55 | 13.5 | 53 |

Renderer memory in MiB. Peak is the process high-water mark through the reading session. Live and both post-close GC samples follow forced collection. Nodes Δ compares the second close after GC to startup.

| Series | Build | Run | PDF | Width | Workers | Turns | Start | Open | 10 turns | Every 100 turns | Peak | Live | Closed | Closed GC | Reclosed GC | Final JS heap | Nodes Δ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| path-stock | current | 1 | atlas | 1280 | 2 | 300 | 142 | 224 | 356 | 593 / 621 / 641 | 785 | 518 | 369 | 324 | 322 | 8 | -8 |
| path-batch | current | 1 | atlas | 1280 | 2 | 300 | 144 | 229 | 323 | 472 / 552 / 590 | 710 | 485 | 333 | 296 | 293 | 8 | -8 |
| path-repeat-stock | current | 1 | atlas | 1280 | 2 | 300 | 143 | 223 | 370 | 587 / 635 / 646 | 778 | 527 | 379 | 334 | 332 | 8 | -8 |
| path-repeat-batch | current | 1 | atlas | 1280 | 2 | 300 | 143 | 233 | 323 | 449 / 559 / 587 | 726 | 480 | 334 | 296 | 295 | 8 | -8 |
| path-reverse | before | 1 | atlas | 1280 | 2 | 300 | 143 | 233 | 363 | 565 / 626 / 635 | 783 | 506 | 372 | 327 | 317 | 8 | -8 |
| path-reverse | current | 1 | atlas | 1280 | 2 | 300 | 143 | 227 | 324 | 453 / 554 / 605 | 724 | 494 | 334 | 296 | 292 | 8 | -8 |
| path-narrow | before | 1 | atlas | 390 | 2 | 100 | 137 | 208 | 321 | 540 | 585 | 426 | 332 | 288 | 284 | 8 | -8 |
| path-narrow | current | 1 | atlas | 390 | 2 | 100 | 137 | 204 | 283 | 409 | 457 | 355 | 267 | 230 | 229 | 8 | -8 |
