## PDF reader

Chromium 159.0.8154.6 · 12 fresh browser sessions

Medians in milliseconds per action. Open includes module and worker startup. Reopen pools two fresh documents per session.

| PDF | Width | Reader | Runs | Draw | Open | Reopen | Next | Immediate | Back | Return | Zoom | Fit | Jump |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| brief | 1280 | before | 2 | 233 | 233 | 228 | 51 | — | 17.5 | 14.5 | 44.5 | 22.5 | 54.5 |
| brief | 1280 | current | 2 | 247 | 247 | 204 | 27.5 | — | 6 | 17 | 69 | 16 | 53.5 |
| scans | 1280 | before | 2 | 383 | 383 | 263.5 | 114.5 | — | 5.5 | 11.5 | 49.5 | 14.5 | 136 |
| scans | 1280 | current | 2 | 457 | 457 | 290 | 76.5 | — | 7 | 16 | 46.5 | 15 | 123.5 |
| paper | 1280 | before | 2 | 372 | 372 | 341.5 | 97.5 | — | 7.5 | 18 | 111.5 | 23.5 | 73 |
| paper | 1280 | current | 2 | 406.5 | 406.5 | 350 | 25.5 | — | 9.5 | 13 | 86.5 | 17 | 62 |

Startup phase medians from file selection in ms. Reopens pool two samples per session.

| PDF | Width | Reader | Attempt | Parser start | Parser ready | Read | Bytes ready | Renderer start | Renderer ready | First draw started |
|---|---:|---|---|---:|---:|---:|---:|---:|---:|---:|
| brief | 1280 | before | open | 13.5 | 157 | 87 | 89.5 | 90.5 | 125 | 170 |
| brief | 1280 | before | reopen | 2.5 | 133.5 | 19 | 26 | 27 | 80.5 | 156 |
| brief | 1280 | current | open | 2.5 | 168 | 4.5 | 16.5 | 90.5 | 132.5 | 184.5 |
| brief | 1280 | current | reopen | 1 | 111.5 | 8.5 | 16.5 | 25.5 | 63.5 | 127 |
| scans | 1280 | before | open | 17.5 | 183 | 88 | 191.5 | — | — | 220 |
| scans | 1280 | before | reopen | 1.5 | 123 | 14 | 100 | — | — | 135.5 |
| scans | 1280 | current | open | 2.5 | 194.5 | 7.5 | 234.5 | — | — | 253.5 |
| scans | 1280 | current | reopen | 1 | 127 | 1 | 99 | — | — | 136.5 |
| paper | 1280 | before | open | 15 | 180.5 | 91 | 101 | 105 | 154 | 213.5 |
| paper | 1280 | before | reopen | 2.5 | 127.5 | 18.5 | 39.5 | 40 | 78 | 152 |
| paper | 1280 | current | open | 2 | 171.5 | 3 | 23.5 | 91 | 150 | 202 |
| paper | 1280 | current | reopen | 1.5 | 132 | 2.5 | 31 | 31 | 69 | 164.5 |

Median of each session’s largest gaps and long tasks in ms, then median renderer memory in MiB. Worst gap is the maximum across runs.

| PDF | Width | Reader | Gap | Worst gap | Pause gap | Scroll gap | Long task | Start RSS | Peak | Peak − start | After GC − start |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| brief | 1280 | before | 39 | 41 | — | 21.5 | 0 | 142.5 | 292 | 149.5 | 45.5 |
| brief | 1280 | current | 38 | 40 | — | 24.5 | 0 | 143.5 | 305.5 | 162 | 45.5 |
| scans | 1280 | before | 41 | 48 | — | 19 | 0 | 142.5 | 407.5 | 265 | 32 |
| scans | 1280 | current | 50 | 54 | — | 17 | 25.5 | 144 | 408 | 264 | 30 |
| paper | 1280 | before | 39.5 | 40 | — | 23.5 | 0 | 142.5 | 335.5 | 193 | 63 |
| paper | 1280 | current | 57 | 65 | — | 18 | 0 | 142 | 338 | 196 | 64 |
