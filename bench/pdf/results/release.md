Chromium 159.0.8154.6 · 350 ms pause before each set of ten turns.

Milliseconds to completed canvas and selectable text. Medians unless labeled otherwise. Max frame gap covers all measured actions.

| Series | Build | Run | PDF | Width | Workers | Turns | After pause | Immediate | Turn | Turn p95 | Worst turn | Jump | Zoom | Fit | Max gap |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| release | before | 1 | atlas | 1280 | 2 | 100 | 12.5 | 69 | 66 | 103 | 117 | 69.5 | 85.5 | 16 | 86 |
| release | current | 1 | atlas | 1280 | 2 | 100 | 10 | 63 | 61 | 91 | 170 | 65 | 63.5 | 11 | 50 |

Renderer memory in MiB. Peak is the process high-water mark through the reading session. Live and both post-close GC samples follow forced collection. Nodes Δ compares the second close after GC to startup.

| Series | Build | Run | PDF | Width | Workers | Turns | Start | Open | 10 turns | Every 100 turns | Peak | Live | Closed | Closed GC | Reclosed GC | Final JS heap | Nodes Δ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| release | before | 1 | atlas | 1280 | 2 | 100 | 143 | 225 | 357 | 580 | 724 | 483 | 356 | 312 | 309 | 8 | -8 |
| release | current | 1 | atlas | 1280 | 2 | 100 | 143 | 230 | 397 | 674 | 781 | 497 | 368 | 327 | 324 | 8 | -8 |
