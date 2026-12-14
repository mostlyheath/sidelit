#!/usr/bin/env python3
"""The packaged app through a local stand-in for Rex to a real, private macOS host."""
from contextlib import suppress
import base64
import json
import os
from pathlib import Path
import subprocess
import tempfile

from desktop_app import isolated_app
from smoke_driver import BINARY, Window, wait

HOST = Path(__file__).resolve().parents[1] / 'host/target/release/sidelit-host'
if not HOST.is_file():
    raise SystemExit('First run cargo build --release --manifest-path host/Cargo.toml')

# As in remote/support.rs, the forward reports the host's own port. Run the two pane
# commands locally with only this test's host on PATH. Queue the first file before
# the app connects, so the window can grant it without a native file confirmation.
REX = r'''#!/bin/sh
dir=$(dirname "$0")
export PATH="$dir:/usr/bin:/bin" HOME="$dir/home"
cd "$HOME" || exit 9
while :; do
  case "$1" in
    --server=smoke-mac) server=there; shift ;;
    --autostart=*|--color=*|--timeout=*|-v) shift ;;
    *) break ;;
  esac
done
case "$1 $2" in
  "hosts --json") echo '{"hosts":[{"label":"smoke-mac"}]}' ;;
  "whoami --json") echo "{\"instance_id\":\"${server:-here}\"}" ;;
  "ls --json") echo '{"sessions":[]}' ;;
  "new sidelit-link") echo '{"session_id":"session:made-1","initial_windows":[]}' ;;
  "block ls") echo '{"blocks":[]}' ;;
  "block call") echo '{"child":null}' ;;
  "block close"|"forward close") ;;
  "forward ls") echo '{"forwards":[]}' ;;
  "run -s")
    label=$5
    while [ "$#" -gt 0 ] && [ "$1" != -- ]; do shift; done
    shift
    case "$label" in
      sidelit-host-query)
        echo '{"block_ids":["block:query-1"]}'
        "$@" > "$dir/capture" ;;
      sidelit-host)
        "$@" > "$dir/start" || exit 9
        sidelit -- report.md || exit 9
        echo '{"block_ids":["block:host-1"]}' ;;
      *) exit 9 ;;
    esac ;;
  "capture -s") cat "$dir/capture" ;;
  "forward new")
    trap 'touch "$dir/stopped"; exit 0' TERM
    echo "forwarding listen=127.0.0.1:${6##*:} to=localhost:${6##*:}" >&2
    while :; do sleep 0.1; done ;;
  *) exit 9 ;;
esac
'''


with tempfile.TemporaryDirectory(dir='/tmp', prefix='sl-host-') as tmp:
    folder = Path(tmp).resolve()
    home = folder / 'home'
    home.mkdir(mode=0o700)
    env = {**os.environ, 'REX_BIN_DIR': str(folder)}
    for key in ('XDG_RUNTIME_DIR', 'XDG_STATE_HOME', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_DATA_HOME'):
        (folder / key).mkdir(mode=0o700)
        env[key] = str(folder / key)
    host_env = {**env, 'HOME': str(home)}
    rex = folder / 'rex'
    rex.write_text(REX)
    rex.chmod(0o700)
    (folder / 'sidelit-host').symlink_to(HOST)
    opener = folder / 'sidelit'
    opener.symlink_to(HOST)
    report = home / 'report.md'
    report.write_text('# First report\n\n![Chart](chart.png)\n')
    (home / 'chart.png').write_bytes(base64.b64decode(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII='))
    (home / 'doc.md').write_text('# Live handoff\n')

    stopped = None
    try:
        with isolated_app(BINARY):
            app = Window(env=env)

            def machines():
                app.js('void window.__TAURI_INTERNALS__.invoke("plugin:event|emit",{event:"menu-action",payload:"remote"})')
                wait(lambda: app.js('return [...document.querySelectorAll(".remote-row:not(:disabled) strong")].some(b=>b.textContent==="smoke-mac")'), app.body)

            def reading(title):
                wait(lambda: app.js('return document.querySelector(".ProseMirror h1")?.textContent===arguments[0]', title), app.body)
                assert app.js('''
                    const edit=[...document.querySelectorAll(".mode-switch button")].find(b=>b.textContent==="Edit");
                    return edit?.getAttribute("aria-disabled")==="true" && !document.querySelector(".ProseMirror").isContentEditable
                        && document.body.innerText.includes("On smoke-mac · read only")
                '''), app.body()

            try:
                machines()
                app.js('[...document.querySelectorAll(".remote-row strong")].find(b=>b.textContent==="smoke-mac").click()')
                wait(lambda: app.js('return !!document.querySelector(\'.remote-waiting [aria-label="Open report.md"]\')'), app.body)
                app.click('Open', '.remote-waiting')
                reading('First report')
                wait(lambda: app.js('''
                    const img=document.querySelector(".ProseMirror img[alt=Chart]");
                    return img?.complete && img.naturalWidth===1 && img.src.startsWith("data:image/png;")
                '''), lambda: app.js('return document.querySelector(".ProseMirror").innerHTML.slice(0,1000)'))
                report.write_text(report.read_text().replace('First report', 'Updated report'))
                reading('Updated report')
                sent = subprocess.run([opener, '--', 'doc.md'], cwd=home, env=host_env, capture_output=True, timeout=20)
                assert sent.returncode == 0 and not sent.stderr, sent.stderr
                # A handoff waits in a background tab while another document is in front; visit it.
                wait(lambda: app.js('''
                    const t=[...document.querySelectorAll(".tabs .tab > button:first-child")]
                        .find(b=>b.querySelector("span")?.textContent==="doc.md");
                    if(t)t.click();return !!t
                '''), app.body)
                reading('Live handoff')
                machines()
                app.js('document.querySelector(\'[aria-label="Forget smoke-mac"]\').click()')
                wait(lambda: (folder / 'stopped').exists(), 'forward stopped on disconnect')
            finally:
                # A failure may leave the machine dialog open on any screen. Keep the
                # next app from asking the real Rex about the stand-in at startup.
                with suppress(OSError, AssertionError):  # WebDriver may already be gone.
                    app.js('''
                        const key="remoteMachines", labels=JSON.parse(localStorage.getItem(key) || "[]");
                        if(Array.isArray(labels) && labels.includes("smoke-mac"))
                            localStorage.setItem(key, JSON.stringify(labels.filter(label=>label!=="smoke-mac")))
                    ''')
            result = {'result': 'PASS', 'checks': ['machine listed', 'host started', 'waiting document',
                                                  'read only', 'image', 'refresh', 'live handoff', 'disconnect'],
                      **app.guard.check()}
    finally:
        if (folder / 'start').exists():
            # Report a failed stop only when the window checks themselves passed.
            with suppress(OSError, subprocess.TimeoutExpired):
                stopped = subprocess.run([HOST, 'stop'], env=host_env, capture_output=True, timeout=25)
    assert stopped and stopped.returncode == 0, stopped
print(json.dumps(result))
