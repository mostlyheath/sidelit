Chromium 159.0.8154.6 · 350 ms pause before each set of ten turns.

Milliseconds to completed canvas and selectable text. Medians unless labeled otherwise. Max frame gap covers all measured actions.

| Series | Build | Run | PDF | Width | Workers | Turns | After pause | Immediate | Turn | Turn p95 | Worst turn | Jump | Zoom | Fit | Max gap |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| reclaim | before | 1 | atlas | 1280 | 2 | 100 | 10 | 66.5 | 65 | 92 | 106 | 68 | 55 | 10.5 | 51 |
| reclaim | current | 1 | atlas | 1280 | 2 | 100 | 10.5 | 65 | 63 | 94 | 129 | 54.5 | 54.5 | 13 | 68 |
| reclaim | current | 2 | atlas | 1280 | 2 | 100 | 13.5 | 68.5 | 68 | 111 | 149 | 69 | 58.5 | 13.5 | 58 |
| reclaim | before | 2 | atlas | 1280 | 2 | 100 | 13.5 | 68 | 65 | 94 | 106 | 55.5 | 59 | 8 | 50 |

Renderer memory in MiB. Peak is the process high-water mark through the reading session. Live and both post-close GC samples follow forced collection. Nodes Δ compares the second close after GC to startup.

| Series | Build | Run | PDF | Width | Workers | Turns | Start | Open | 10 turns | Every 100 turns | Peak | Live | Closed | Closed GC | Reclosed GC | Final JS heap | Nodes Δ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| reclaim | before | 1 | atlas | 1280 | 2 | 100 | 144 | 223 | 464 | 770 | 785 | 648 | 501 | 330 | 328 | 8 | -8 |
| reclaim | current | 1 | atlas | 1280 | 2 | 100 | 142 | 221 | 464 | 680 | 724 | 485 | 357 | 314 | 310 | 8 | -8 |
| reclaim | current | 2 | atlas | 1280 | 2 | 100 | 142 | 220 | 472 | 620 | 711 | 504 | 359 | 316 | 313 | 8 | -8 |
| reclaim | before | 2 | atlas | 1280 | 2 | 100 | 144 | 227 | 467 | 746 | 761 | 629 | 497 | 328 | 326 | 8 | -8 |
