Chromium 159.0.8154.6 · 350 ms pause before each set of ten turns.

Milliseconds to completed canvas and selectable text. Medians unless labeled otherwise. Max frame gap covers all measured actions.

| Series | Build | Run | PDF | Width | Workers | Turns | After pause | Immediate | Turn | Turn p95 | Worst turn | Jump | Zoom | Fit | Max gap |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| weak | before | 1 | atlas | 1280 | 2 | 100 | 9.5 | 66 | 65 | 111 | 159 | 62.5 | 58 | 14 | 80 |
| weak | current | 1 | atlas | 1280 | 2 | 100 | 12 | 67 | 66.5 | 91 | 125 | 57 | 57 | 11 | 43 |

Renderer memory in MiB. Peak is the process high-water mark through the reading session. Live and both post-close GC samples follow forced collection. Nodes Δ compares the second close after GC to startup.

| Series | Build | Run | PDF | Width | Workers | Turns | Start | Open | 10 turns | Every 100 turns | Peak | Live | Closed | Closed GC | Reclosed GC | Final JS heap | Nodes Δ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| weak | before | 1 | atlas | 1280 | 2 | 100 | 143 | 233 | 471 | 750 | 767 | 645 | 494 | 324 | 321 | 8 | -8 |
| weak | current | 1 | atlas | 1280 | 2 | 100 | 142 | 220 | 465 | 667 | 714 | 481 | 354 | 312 | 309 | 8 | -8 |
