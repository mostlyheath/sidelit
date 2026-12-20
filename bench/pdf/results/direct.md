Chromium 159.0.8154.6 · 350 ms pause before each set of ten turns.

Milliseconds to completed canvas and selectable text. Medians unless labeled otherwise. Max frame gap covers all measured actions.

| Series | Build | Run | PDF | Width | Workers | Turns | After pause | Immediate | Turn | Turn p95 | Worst turn | Jump | Zoom | Fit | Max gap |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| path-stock | current | 1 | atlas | 1280 | 2 | 300 | 9.5 | 62 | 60.5 | 90 | 148 | 63.5 | 72.5 | 13 | 98 |
| path-batch | current | 1 | atlas | 1280 | 2 | 300 | 9 | 57 | 55 | 83 | 120 | 56.5 | 76 | 13 | 77 |
| path-direct | current | 1 | atlas | 1280 | 2 | 300 | 11.5 | 60 | 58 | 83 | 104 | 59 | 76 | 11.5 | 77 |
| direct-vs-batch | before | 1 | atlas | 1280 | 2 | 300 | 13.5 | 65 | 63 | 94 | 139 | 67.5 | 84.5 | 15.5 | 109 |
| direct-vs-batch | current | 1 | atlas | 1280 | 2 | 300 | 10.5 | 60 | 59 | 85 | 123 | 61.5 | 84.5 | 14.5 | 119 |

Renderer memory in MiB. Peak is the process high-water mark through the reading session. Live and both post-close GC samples follow forced collection. Nodes Δ compares the second close after GC to startup.

| Series | Build | Run | PDF | Width | Workers | Turns | Start | Open | 10 turns | Every 100 turns | Peak | Live | Closed | Closed GC | Reclosed GC | Final JS heap | Nodes Δ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| path-stock | current | 1 | atlas | 1280 | 2 | 300 | 142 | 224 | 356 | 593 / 621 / 641 | 785 | 518 | 369 | 324 | 322 | 8 | -8 |
| path-batch | current | 1 | atlas | 1280 | 2 | 300 | 144 | 229 | 323 | 472 / 552 / 590 | 710 | 485 | 333 | 296 | 293 | 8 | -8 |
| path-direct | current | 1 | atlas | 1280 | 2 | 300 | 144 | 230 | 331 | 452 / 518 / 576 | 701 | 471 | 321 | 282 | 281 | 8 | -8 |
| direct-vs-batch | before | 1 | atlas | 1280 | 2 | 300 | 143 | 228 | 323 | 441 / 558 / 593 | 727 | 477 | 332 | 294 | 292 | 8 | -8 |
| direct-vs-batch | current | 1 | atlas | 1280 | 2 | 300 | 143 | 228 | 322 | 458 / 552 / 591 | 716 | 489 | 322 | 284 | 280 | 8 | -8 |
