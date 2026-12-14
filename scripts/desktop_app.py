"""Keep smoke tests from reusing or leaving a running test app."""
from contextlib import contextmanager
import os
from pathlib import Path
import plistlib
import shutil
import signal
import socket
import subprocess
import time


def choose_theme(js, theme):
    """Exercise the View menu actions for a pinned theme or the saved System pair."""
    def menu(action):
        js('void window.__TAURI_INTERNALS__.invoke("plugin:event|emit",{event:"menu-action",payload:arguments[0]})', action)

    if theme == 'system':
        menu('appearance-system')
    else:
        menu('theme-' + theme)
        menu('appearance-light' if theme in ('light', 'stillwater-light') else 'appearance-dark')


def _pids(binary):
    output = subprocess.check_output(['ps', '-axo', 'pid=,comm='], text=True)
    return [int(parts[0]) for line in output.splitlines()
            if len(parts := line.strip().split(None, 1)) == 2 and parts[1] == str(binary)]


def _signal(pids, sig):
    for pid in pids:
        try:
            os.kill(pid, sig)
        except ProcessLookupError:
            pass


def fresh_profile(identifier, home=None):
    """Forget what an earlier or failed run left in the test app's own data folder.

    A run that stops half way leaves a recovery checkpoint (the next start offers to restore it, which holds every
    action back behind a dialog) and a request history. Only a test bundle's folder is ever touched.
    """
    assert identifier.startswith('app.sidelit.') and identifier != 'app.sidelit.desktop', identifier
    data = Path(home or Path.home()) / 'Library/Application Support' / identifier
    for name in ('recovery', 'history'):
        shutil.rmtree(data / name, ignore_errors=True)


@contextmanager
def isolated_app(binary, *, fresh=True):
    binary = Path(binary).resolve()
    with (binary.parents[1] / 'Info.plist').open('rb') as info:
        identifier = plistlib.load(info)['CFBundleIdentifier']
    assert identifier != 'app.sidelit.desktop', 'Use an isolated desktop-test bundle.'
    assert not _pids(binary), f'Test app is already running: {binary}. Stop it before this run.'
    with socket.socket() as probe:
        assert probe.connect_ex(('127.0.0.1', 4445)) != 0, 'Another test app owns WebDriver. Stop it before this run.'
    if fresh:
        fresh_profile(identifier)
    try:
        yield identifier
    finally:
        # CLI launches detach, and the recovery test replaces the original process.
        pids = _pids(binary)
        for sig in (signal.SIGTERM, signal.SIGKILL):
            if not pids:
                break
            _signal(pids, sig)
            deadline = time.monotonic() + 5
            while pids and time.monotonic() < deadline:
                time.sleep(.1)
                pids = list(set(pids).intersection(_pids(binary)))
        assert not pids, f'Test app did not stop: {pids}'


# The window's script runner, once a script has a WebDriver session. A document an agent hands over waits in a
# background tab while another is in front, so after a handoff the scripts visit its tab, as a person would.
WINDOW = []


def visit(args, cwd='.'):
    # --then adds a stop to the walkthrough under way and leaves the person where they are.
    if not WINDOW or '--then' in map(str, args):
        return
    paths = [str(a) for a in args if not str(a).startswith('--')]
    if not paths:
        return
    path = (Path(cwd) / paths[-1]).resolve()
    if not path.is_file():
        return
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        try:
            # A tab carries the name the disk keeps, which on a Mac may differ in case from the one written.
            titles = WINDOW[0]('return [...document.querySelectorAll(".tabs .tab > button:first-child")].map(b=>b.title)')
            title = next((t for t in titles if os.path.exists(t) and os.path.samefile(t, path)), None)
            if title is not None:
                WINDOW[0]('''
                    const b=[...document.querySelectorAll(".tabs .tab > button:first-child")].find(b=>b.title===arguments[0]);
                    if(b&&!b.closest(".tab").classList.contains("active"))b.click()
                ''', title)
                return
        except Exception:  # The window may be restarting; the script's own checks say what went wrong.
            return
        time.sleep(.1)
