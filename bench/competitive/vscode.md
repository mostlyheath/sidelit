# VS Code Markdown Preview

We used the unmodified Microsoft Visual Studio Code 1.151.1 Linux x64 desktop build with its built-in Markdown Preview. The source file was already open in the editor. The clock starts on the V keydown in Ctrl+Shift+V and ends when an animation callback inside the new preview webview finds visible geometry for the opening prose. Complete DOM here means the final reference was present. The two checks can occur in the same callback. Attaching the observer to a new webview takes time, so both measurements are upper bounds on when these elements first became available. Neither measures physical paint or opening the source file.

Each size gets a fresh application process and disposable profile in each round. The driver toggles back to Source, resets to the start and opens Preview again in the same process for each repeat. Sizes rotate across rounds. The harness checks the number of section headings, catalogue links, exposure tables and typeset equations. The preview displayed the footnote marker literally.

At readiness, peak memory is the largest lifetime RSS high-water mark among current Chromium renderers. This can be the workbench or the preview. Closed renderers are excluded. A 1280 × 860 workbench contains a smaller webview whose size is recorded in each sample. The scroll test requests 48 steps of 180 CSS pixels and records animation callback timestamp gaps. Find uses the built-in Ctrl+F box. Timing starts at the input event and ends when the final reference paragraph enters the preview viewport. The built-in delay is included. The profile disables telemetry, AI features and updates. Key events go through Playwright in headless Ozone with GPU disabled. The native keyboard mapping module failed to load in a preliminary headless run. The preview and Find assertions check that each shortcut reached the expected interface.

### Pilot run

The initial run stopped after the three small previews when VS Code replaced a temporary webview during the first medium preview. The driver now follows the replacement frame while keeping the original start time. We restarted the series from the beginning. The pilot samples are excluded. The largest gaps during the scripted scroll can include layout and synchronization with the source editor immediately after opening. These are not steady-state scrolling measurements.

## Reproduction

Use the repository's pnpm dependencies, Node 24 or later, and a disposable Linux environment with the generated files only. The script recognizes the specific UI and DOM of the tested build. Extract the [Microsoft Linux x64 archive](https://vscode.download.prss.microsoft.com/dbazure/download/stable/5333c1dd678257d8b3d71cbd683e0923ad2d3d0d/code-stable-x64-1797643138.tar.gz) into an empty directory. The downloaded archive had SHA-256 `c1deb877948ed2fc6245ed022871e965c75111387ca7a379006008d5386e8255`.

```sh
pnpm exec node bench/competitive/fixtures.mjs /tmp/meridian-fixtures
pnpm exec node bench/competitive/vscode.mjs /path/to/VSCode-linux-x64/code /tmp/meridian-fixtures
```

The driver writes a JSON line per open. `VSCODE_ROUNDS` and `VSCODE_OPENS` default to three. On this host the outer sandbox could not launch a nested Chromium sandbox. Only inside an isolated disposable environment, `VSCODE_OUTER_SANDBOX=1` reproduces the measured configuration with the inner Chromium sandbox disabled. Keep this flag off on ordinary desktops.
