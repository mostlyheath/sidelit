Chromium 159.0.8154.6 · 350 ms pause before each set of ten turns.

Milliseconds to completed canvas and selectable text. Medians unless labeled otherwise. Max frame gap covers all measured actions.

| Series | Build | Run | PDF | Width | Workers | Turns | After pause | Immediate | Turn | Turn p95 | Worst turn | Jump | Zoom | Fit | Max gap |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| bitmap | before | 1 | atlas | 1280 | 2 | 100 | 11 | 67 | 65 | 93 | 106 | 67 | 80 | 13.5 | 103 |
| bitmap | current | 1 | atlas | 1280 | 2 | 100 | 17.5 | 71 | 70 | 110 | 143 | 64.5 | 66 | 14 | 63 |

Renderer memory in MiB. Peak is the process high-water mark through the reading session. Live and both post-close GC samples follow forced collection. Nodes Δ compares the second close after GC to startup.

| Series | Build | Run | PDF | Width | Workers | Turns | Start | Open | 10 turns | Every 100 turns | Peak | Live | Closed | Closed GC | Reclosed GC | Final JS heap | Nodes Δ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| bitmap | before | 1 | atlas | 1280 | 2 | 100 | 143 | 239 | 354 | 568 | 693 | 482 | 356 | 313 | 310 | 8 | -8 |
| bitmap | current | 1 | atlas | 1280 | 2 | 100 | 143 | 222 | 366 | 663 | 914 | 498 | 365 | 323 | 321 | 8 | -8 |
