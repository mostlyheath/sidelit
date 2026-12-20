Chromium 159.0.8154.6 · 350 ms pause before each set of ten turns.

Milliseconds to completed canvas and selectable text. Medians unless labeled otherwise. Max frame gap covers all measured actions.

| Series | Build | Run | PDF | Width | Workers | Turns | After pause | Immediate | Turn | Turn p95 | Worst turn | Jump | Zoom | Fit | Max gap |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pool | before | 1 | atlas | 1280 | 2 | 100 | 17.5 | 70 | 69.5 | 137 | 188 | 71 | 90 | 17 | 84 |
| pool | current | 1 | atlas | 1280 | 2 | 100 | 10 | 63.5 | 62 | 105 | 118 | 55.5 | 59 | 12 | 59 |

Renderer memory in MiB. Peak is the process high-water mark through the reading session. Live and both post-close GC samples follow forced collection. Nodes Δ compares the second close after GC to startup.

| Series | Build | Run | PDF | Width | Workers | Turns | Start | Open | 10 turns | Every 100 turns | Peak | Live | Closed | Closed GC | Reclosed GC | Final JS heap | Nodes Δ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pool | before | 1 | atlas | 1280 | 2 | 100 | 143 | 232 | 355 | 545 | 688 | 467 | 342 | 300 | 299 | 8 | -8 |
| pool | current | 1 | atlas | 1280 | 2 | 100 | 144 | 234 | 469 | 701 | 717 | 573 | 431 | 317 | 316 | 8 | -8 |
