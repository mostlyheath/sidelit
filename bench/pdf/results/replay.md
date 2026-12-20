Chromium 159.0.8154.6 · 350 ms pause before each set of ten turns.

Milliseconds to completed canvas and selectable text. Medians unless labeled otherwise. Max frame gap covers all measured actions.

| Series | Build | Run | PDF | Width | Workers | Turns | After pause | Immediate | Turn | Turn p95 | Worst turn | Jump | Zoom | Fit | Max gap |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| replay | before | 1 | atlas | 1280 | 2 | 100 | 11 | 61 | 60 | 78 | 92 | 59 | 78.5 | 14.5 | 81 |
| replay | current | 1 | atlas | 1280 | 2 | 100 | 15.5 | 68 | 66.5 | 97 | 141 | 86 | 92.5 | 25.5 | 85 |
| replay | current | 2 | atlas | 1280 | 2 | 100 | 14.5 | 65.5 | 63 | 94 | 118 | 69.5 | 84.5 | 20 | 100 |
| replay | before | 2 | atlas | 1280 | 2 | 100 | 13 | 61 | 60.5 | 84 | 102 | 58 | 86 | 15.5 | 77 |

Renderer memory in MiB. Peak is the process high-water mark through the reading session. Live and both post-close GC samples follow forced collection. Nodes Δ compares the second close after GC to startup.

| Series | Build | Run | PDF | Width | Workers | Turns | Start | Open | 10 turns | Every 100 turns | Peak | Live | Closed | Closed GC | Reclosed GC | Final JS heap | Nodes Δ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| replay | before | 1 | atlas | 1280 | 2 | 100 | 143 | 220 | 323 | 455 | 584 | 411 | 285 | 247 | 246 | 8 | -8 |
| replay | current | 1 | atlas | 1280 | 2 | 100 | 141 | 229 | 322 | 461 | 582 | 411 | 287 | 249 | 249 | 8 | -8 |
| replay | current | 2 | atlas | 1280 | 2 | 100 | 143 | 224 | 330 | 445 | 573 | 403 | 279 | 241 | 240 | 8 | -8 |
| replay | before | 2 | atlas | 1280 | 2 | 100 | 143 | 220 | 322 | 462 | 578 | 408 | 283 | 246 | 245 | 8 | -8 |
