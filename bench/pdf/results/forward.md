Chromium 159.0.8154.6 · 350 ms pause before each set of ten turns.

Milliseconds to completed canvas and selectable text. Medians unless labeled otherwise. Max frame gap covers all measured actions.

| Series | Build | Run | PDF | Width | Workers | Turns | After pause | Immediate | Turn | Turn p95 | Worst turn | Jump | Zoom | Fit | Max gap |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| forward | before | 1 | atlas | 1280 | 2 | 100 | 10.5 | 69 | 67 | 105 | 146 | 65 | 64.5 | 12 | 90 |
| forward | current | 1 | atlas | 1280 | 2 | 100 | 11 | 48 | 41 | 79 | 130 | 65 | 65 | 8.5 | 76 |
| forward | current | 2 | atlas | 1280 | 2 | 100 | 15.5 | 61 | 57 | 96 | 150 | 88 | 75.5 | 8 | 91 |
| forward | before | 2 | atlas | 1280 | 2 | 100 | 10 | 73 | 70.5 | 114 | 163 | 77 | 65 | 12 | 67 |

Renderer memory in MiB. Peak is the process high-water mark through the reading session. Live and both post-close GC samples follow forced collection. Nodes Δ compares the second close after GC to startup.

| Series | Build | Run | PDF | Width | Workers | Turns | Start | Open | 10 turns | Every 100 turns | Peak | Live | Closed | Closed GC | Reclosed GC | Final JS heap | Nodes Δ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| forward | before | 1 | atlas | 1280 | 2 | 100 | 144 | 223 | 466 | 687 | 702 | 498 | 368 | 327 | 325 | 8 | -8 |
| forward | current | 1 | atlas | 1280 | 2 | 100 | 138 | 220 | 458 | 715 | 718 | 508 | 363 | 319 | 312 | 8 | -8 |
| forward | current | 2 | atlas | 1280 | 2 | 100 | 144 | 231 | 464 | 642 | 723 | 502 | 366 | 322 | 315 | 8 | -8 |
| forward | before | 2 | atlas | 1280 | 2 | 100 | 142 | 219 | 464 | 665 | 704 | 500 | 354 | 312 | 309 | 8 | -8 |
