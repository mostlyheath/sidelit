Chromium 159.0.8154.6 · 350 ms pause before each set of ten turns.

Milliseconds to completed canvas and selectable text. Medians unless labeled otherwise. Max frame gap covers all measured actions.

| Series | Build | Run | PDF | Width | Workers | Turns | After pause | Immediate | Turn | Turn p95 | Worst turn | Jump | Zoom | Fit | Max gap |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pair | before | 1 | atlas | 1280 | 2 | 100 | 14 | 70 | 68.5 | 113 | 223 | 74 | 92 | 14 | 78 |
| pair | current | 1 | atlas | 1280 | 2 | 100 | 14.5 | 71.5 | 69 | 103 | 159 | 57 | 60 | 13 | 49 |

Renderer memory in MiB. Peak is the process high-water mark through the reading session. Live and both post-close GC samples follow forced collection. Nodes Δ compares the second close after GC to startup.

| Series | Build | Run | PDF | Width | Workers | Turns | Start | Open | 10 turns | Every 100 turns | Peak | Live | Closed | Closed GC | Reclosed GC | Final JS heap | Nodes Δ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pair | before | 1 | atlas | 1280 | 2 | 100 | 143 | 235 | 363 | 579 | 723 | 492 | 356 | 311 | 309 | 8 | -8 |
| pair | current | 1 | atlas | 1280 | 2 | 100 | 143 | 224 | 474 | 698 | 721 | 615 | 485 | 318 | 316 | 8 | -8 |
