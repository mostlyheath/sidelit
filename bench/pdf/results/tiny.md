Chromium 159.0.8154.6 · 350 ms pause before each set of ten turns.

Milliseconds to completed canvas and selectable text. Medians unless labeled otherwise. Max frame gap covers all measured actions.

| Series | Build | Run | PDF | Width | Workers | Turns | After pause | Immediate | Turn | Turn p95 | Worst turn | Jump | Zoom | Fit | Max gap |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| tiny | before | 1 | atlas | 1280 | 2 | 100 | 13.5 | 75.5 | 74 | 117 | 180 | 89.5 | 94 | 20 | 90 |
| tiny | current | 1 | atlas | 1280 | 2 | 100 | 15.5 | 67 | 66 | 97 | 136 | 61.5 | 59 | 12.5 | 73 |

Renderer memory in MiB. Peak is the process high-water mark through the reading session. Live and both post-close GC samples follow forced collection. Nodes Δ compares the second close after GC to startup.

| Series | Build | Run | PDF | Width | Workers | Turns | Start | Open | 10 turns | Every 100 turns | Peak | Live | Closed | Closed GC | Reclosed GC | Final JS heap | Nodes Δ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| tiny | before | 1 | atlas | 1280 | 2 | 100 | 140 | 222 | 361 | 579 | 729 | 491 | 356 | 312 | 308 | 8 | -8 |
| tiny | current | 1 | atlas | 1280 | 2 | 100 | 143 | 220 | 417 | 664 | 833 | 513 | 364 | 319 | 315 | 8 | -8 |
