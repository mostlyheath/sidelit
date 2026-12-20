# MarkText on headless Linux

On 19 December 2026 (US Central), the [official MarkText 0.24.0 release](https://github.com/marktext/marktext/releases/tag/v0.24.0) opened all three Meridian fixtures in its default editing view. These results include the work of an editor. They cannot establish a library or native Mac speed ratio.

| Report | First open (ms) | Two reopens (ms) | Renderer peak after each open (MiB) | Largest scroll frame gap per open (ms) |
| --- | ---: | ---: | ---: | ---: |
| Small | 1,955 | 1,435 / 1,151 | 320 / 387 / 415 | 20 / 30 / 29 |
| Medium | 8,769 | 7,718 / 6,498 | 677 / 1,141 / 1,245 | 108 / 64 / 66 |
| Large | 27,352 | 23,912 / 23,791 | 1,570 / 2,530 / 2,898 | 192 / 301 / 244 |

One fresh process and disposable profile per size. The app had already loaded the folder and fonts before the first open. The browser viewport was 1280 × 860 with a 1052 × 828 editor. Each reopen followed a switch to a tiny unrelated Markdown file. The clock ran from a programmatic click on the file tree entry to the first animation callback observing the opening prose with visible geometry. The final reference was present in that same callback in all nine cases. This measures DOM readiness and includes file handling and layout. It excludes application launch and does not prove when pixels reached a screen.

After the timed portion we verified counts of section headings, paragraphs, tables and typeset equations. This checks coverage but cannot prove full Markdown fidelity. We then requested 24 scroll steps of 240 pixels, one per animation frame, and verified the scroll position advanced. RSS is the largest single renderer's Linux lifetime high-water mark sampled before scrolling. The initial values were 175 / 173 / 174 MiB respectively. Find was unmeasured because the headless keyboard shortcut did not open the native search control. MarkText also logged a native keymap loading warning in a preliminary check.

## Reproduction

Use Node 24 or newer with the repository's pnpm dependencies. Extract the official Linux x64 Debian archive in a disposable test environment. The SHA-256 of `marktext-linux-0.24.0.deb` was `3c668b582bc5f18686bf9b47879f3b3e93a41c5e154fb35e00ac85c4c68137ed`. The script expects a free loopback port 19579 and generated fixtures only.

```sh
pnpm exec node bench/competitive/fixtures.mjs /tmp/meridian-fixtures
pnpm exec node bench/competitive/marktext.mjs /path/to/opt/MarkText/marktext /tmp/meridian-fixtures
```

The run used headless Ozone with GPU disabled. The host's outer sandbox prohibited nested user namespaces. Only in an already isolated disposable environment, `MARKTEXT_DISPOSABLE=1` selects the measured configuration with the inner Chromium sandbox disabled. Keep this off for ordinary desktops. `MARKTEXT_ROUNDS` defaults to one and accepts a larger count to repeat with rotated sizes. The harness prints one JSON object per open.

## Typora

No Typora binary was installed on this host. We did not initiate a trial or accept license terms. Typora has no result in this comparison.
