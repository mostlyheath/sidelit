Chromium 159.0.8154.6 · 350 ms pause before each set of ten turns.

Milliseconds to completed canvas and selectable text. Medians unless labeled otherwise. Max frame gap covers all measured actions.

| Series | Build | Run | PDF | Width | Workers | Turns | After pause | Immediate | Turn | Turn p95 | Worst turn | Jump | Zoom | Fit | Max gap |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| empty | before | 1 | atlas | 1280 | 2 | 100 | 15.5 | 70 | 69 | 102 | 265 | 72.5 | 91.5 | 15.5 | 79 |
| empty | current | 1 | atlas | 1280 | 2 | 100 | 12 | 69.5 | 68.5 | 98 | 130 | 70.5 | 60.5 | 17 | 57 |

Renderer memory in MiB. Peak is the process high-water mark through the reading session. Live and both post-close GC samples follow forced collection. Nodes Δ compares the second close after GC to startup.

| Series | Build | Run | PDF | Width | Workers | Turns | Start | Open | 10 turns | Every 100 turns | Peak | Live | Closed | Closed GC | Reclosed GC | Final JS heap | Nodes Δ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| empty | before | 1 | atlas | 1280 | 2 | 100 | 143 | 233 | 354 | 576 | 729 | 479 | 353 | 309 | 306 | 8 | -8 |
| empty | current | 1 | atlas | 1280 | 2 | 100 | 143 | 224 | 422 | 673 | 717 | 580 | 440 | 318 | 315 | 8 | -8 |
