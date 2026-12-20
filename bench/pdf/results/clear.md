Chromium 159.0.8154.6 · 350 ms pause before each set of ten turns.

Milliseconds to completed canvas and selectable text. Medians unless labeled otherwise. Max frame gap covers all measured actions.

| Series | Build | Run | PDF | Width | Workers | Turns | After pause | Immediate | Turn | Turn p95 | Worst turn | Jump | Zoom | Fit | Max gap |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| clear | before | 1 | atlas | 1280 | 2 | 100 | 12.5 | 72 | 70.5 | 100 | 148 | 72 | 82.5 | 11 | 92 |
| clear | current | 1 | atlas | 1280 | 2 | 100 | 15 | 67 | 64 | 104 | 118 | 52 | 52.5 | 14.5 | 45 |

Renderer memory in MiB. Peak is the process high-water mark through the reading session. Live and both post-close GC samples follow forced collection. Nodes Δ compares the second close after GC to startup.

| Series | Build | Run | PDF | Width | Workers | Turns | Start | Open | 10 turns | Every 100 turns | Peak | Live | Closed | Closed GC | Reclosed GC | Final JS heap | Nodes Δ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| clear | before | 1 | atlas | 1280 | 2 | 100 | 143 | 221 | 358 | 558 | 703 | 481 | 354 | 312 | 307 | 8 | -8 |
| clear | current | 1 | atlas | 1280 | 2 | 100 | 144 | 222 | 429 | 693 | 741 | 608 | 457 | 335 | 333 | 8 | -8 |
