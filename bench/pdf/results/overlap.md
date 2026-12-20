Chromium 159.0.8154.6 · 350 ms pause before each set of ten turns.

Milliseconds to completed canvas and selectable text. Medians unless labeled otherwise. Max frame gap covers all measured actions.

| Series | Build | Run | PDF | Width | Workers | Turns | After pause | Immediate | Turn | Turn p95 | Worst turn | Jump | Zoom | Fit | Max gap |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| overlap | before | 1 | atlas | 1280 | 2 | 100 | 11.5 | 64 | 63 | 95 | 140 | 63 | 56 | 8.5 | 53 |
| overlap | current | 1 | atlas | 1280 | 2 | 100 | 9.5 | 46 | 44.5 | 77 | 105 | 47.5 | 61 | 11.5 | 46 |
| overlap | current | 2 | atlas | 1280 | 2 | 100 | 22 | 68 | 65.5 | 126 | 164 | 78 | 87 | 20 | 85 |
| overlap | before | 2 | atlas | 1280 | 2 | 100 | 17 | 81 | 78 | 126 | 195 | 62.5 | 67 | 10 | 77 |

Renderer memory in MiB. Peak is the process high-water mark through the reading session. Live and both post-close GC samples follow forced collection. Nodes Δ compares the second close after GC to startup.

| Series | Build | Run | PDF | Width | Workers | Turns | Start | Open | 10 turns | Every 100 turns | Peak | Live | Closed | Closed GC | Reclosed GC | Final JS heap | Nodes Δ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| overlap | before | 1 | atlas | 1280 | 2 | 100 | 142 | 220 | 475 | 669 | 701 | 491 | 358 | 317 | 314 | 8 | -8 |
| overlap | current | 1 | atlas | 1280 | 2 | 100 | 143 | 221 | 471 | 699 | 740 | 504 | 362 | 317 | 316 | 8 | -8 |
| overlap | current | 2 | atlas | 1280 | 2 | 100 | 144 | 221 | 467 | 698 | 750 | 515 | 374 | 330 | 214 | 8 | -8 |
| overlap | before | 2 | atlas | 1280 | 2 | 100 | 144 | 235 | 471 | 698 | 718 | 498 | 365 | 324 | 320 | 8 | -8 |
