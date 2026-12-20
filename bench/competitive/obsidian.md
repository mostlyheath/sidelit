# Obsidian Reading View

The trial uses the unmodified [Obsidian 1.15.1 Linux x86-64 archive](https://github.com/obsidianmd/obsidian-releases/releases/tag/v1.15.1) with a new disposable profile and vault on every launch. Three files are present before opening. Obsidian can index them in advance. The landing note and report open in Reading View. The benchmark requests a file through the app's workspace API and waits for a frame with the complete first prose paragraph in the visible pane. This includes the app's work to open an existing vault file. It excludes startup and initial vault setup.

The view virtualizes the report. Measuring the time to mount every paragraph would describe a different workload. Instead the script scrolls by 180 pixels on each of 48 frames, returns to the top, opens the built-in Find command and measures from the input event to a frame containing the final reference paragraph in the visible pane. Find includes any interface delay or animation. A null result means the paragraph was not observed in the viewport before the observation deadline. For the recorded trial, the first small and medium rounds used 15 seconds. We shortened the deadline to 3 seconds for all subsequent runs and recorded the Find counter on timeout. The driver reproduces the two deadlines by round and size. As a separate diagnostic, on the final turn a missed target is checked again after Enter and after scrolling to the end. The medium fixture also has three additional jumps to let the virtualized layout settle. These probes follow the timed interval and memory sample. The memory reading is the largest Chromium renderer's lifetime RSS high-water mark in MiB, including earlier opens in that session. Other application processes are excluded.

## Reproduce on Ubuntu

Use an empty scratch directory, an existing installation of Bubblewrap that permits isolation, and the generated reports only. The launcher uses a private Xvfb display and private network namespace. Ubuntu on this host disallows nested Electron sandboxes, so the entire test lives in Bubblewrap. The Xvfb display is 1280 × 860 with GPU acceleration disabled. The measured inner window was 1279 × 859. The script mounts the program and driver read-only. The disposable home is the only persistent writable path inside the test. No system packages are installed. Launches leave scratch files under the chosen temporary directory.

```bash
# Start from the repository root.
driver="$PWD/bench/competitive/obsidian.sh"
scratch=$(mktemp -d)
pnpm exec node bench/competitive/fixtures.mjs "$scratch/inputs"
cd "$scratch"
set -e
curl -fsSL https://github.com/obsidianmd/obsidian-releases/releases/download/v1.15.1/obsidian-1.15.1.tar.gz -o app.tar.gz
echo "09074f0635ecf366307d808d0fec06c01a87a0bcc66da6d34126ceece0eb8519  app.tar.gz" | sha256sum -c -
tar -xzf app.tar.gz
apt-get download xvfb x11-xkb-utils libxfont2 xserver-common libfontenc1 libxkbfile1 python3-websocket
for deb in *.deb; do dpkg-deb -x "$deb" x; done
names=(small medium large)
for round in 0 1 2; do
  for i in 0 1 2; do
    bash "$driver" "$scratch/inputs" "${names[(i+round)%3]}" "$round" >>obsidian.jsonl
  done
done
```

Round and turn start at zero. Turn zero opens a report for the first time in that process. Turns one and two reopen it after returning to the landing note. Each JSON line records one turn.
