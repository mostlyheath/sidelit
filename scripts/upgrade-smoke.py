#!/usr/bin/env python3
"""Run one old packaged writer and today's reader against one disposable Mac profile."""
import hashlib
import json
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import tempfile
import time
import urllib.request

from desktop_app import _pids, isolated_app
from focus_guard import FocusGuard

IDENTIFIER = 'app.sidelit.upgrade-check'
LIBRARY = Path.home() / 'Library'
DATA = LIBRARY / 'Application Support' / IDENTIFIER
QUOTE = 'Keep this passage.'
NOTE = 'Explain why this passage matters.'
ORIGINAL = QUOTE + '\n\nOld line.\n'
CHANGED = QUOTE + '\n\nNew line.\n'


def bundle(variable):
    binary = Path(os.environ[variable]).resolve(strict=True)
    info = plistlib.loads((binary.parents[1] / 'Info.plist').read_bytes())
    return binary, info['CFBundleIdentifier'], info['CFBundleShortVersionString']


def request(path, body=None):
    req = urllib.request.Request('http://127.0.0.1:4445' + path,
                                 data=None if body is None else json.dumps(body).encode(),
                                 headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=15) as response:
        value = json.load(response)['value']
    if isinstance(value, dict) and value.get('error'):
        raise AssertionError(value)
    return value


def wait(check, expected):
    end = time.monotonic() + 20
    while time.monotonic() < end:
        try:
            if check():
                return
        except OSError:  # refused, reset, or a request that timed out while the page loads
            pass
        time.sleep(.1)
    raise AssertionError('Timed out waiting for ' + expected)


def run(binary, document, old_version, writing):
    guard = FocusGuard(binary)
    subprocess.run([binary, document], check=True, capture_output=True, timeout=20)
    wait(lambda: request('/status')['ready'], 'WebDriver on port 4445')
    session = request('/session', {'capabilities': {}})['sessionId']

    def js(script, *args):
        return request(f'/session/{session}/execute/sync', {'script': script, 'args': args})

    def click(scope, label):
        wait(lambda: js('''
            const button = [...document.querySelectorAll(arguments[0] + " button")]
                .find(b => b.textContent.trim() === arguments[1] && !b.disabled);
            if (!button) return false;
            button.click(); return true;
        ''', scope, label), f'enabled {label!r} in {scope}')

    def menu(action):
        js('void window.__TAURI_INTERNALS__.invoke("plugin:event|emit",{event:"menu-action",payload:arguments[0]})', action)

    wait(lambda: js('return document.querySelector(".ProseMirror p")?.textContent') == QUOTE,
         'the first paragraph in Read')
    legacy = old_version == '0.9.1'
    if writing and legacy:
        js('''
            const theme = document.querySelector("select[aria-label=Theme]");
            theme.value = "stillwater";
            theme.dispatchEvent(new Event("change", {bubbles:true}));
            document.querySelector('button[aria-label="Increase font size"]').click();
            document.querySelector(".app-menu summary").click();
        ''')
        click('.app-menu', 'Session & Recovery…')
    else:
        if writing:
            menu('theme-stillwater')
            menu('size-up')
            menu('full-width')
        menu('session')

    # Both old versions leave the recovery folder when turned off. Today's default
    # would be on if that choice were lost.
    if writing:
        click('.session-dialog', 'Turn on recovery')
        click('.session-dialog', 'Turn off and delete saved session')
    wait(lambda: js('return document.querySelector(".session-dialog")?.innerText.includes("Turn on recovery")'),
         'Session & Recovery to show recovery off')
    click('.session-dialog', 'Close')
    wait(lambda: js('return localStorage.themePreference==="stillwater" && document.documentElement.dataset.theme==="stillwater"'),
         'Stillwater in storage and on the page')
    wait(lambda: js('return localStorage.fontSize==="17" && getComputedStyle(document.querySelector(".ProseMirror p")).fontSize==="17px"'),
         '17px in storage and on the paragraph')
    if not legacy:
        wait(lambda: js('return localStorage.fullWidth==="true" && document.documentElement.dataset.readingWidth==="full"'),
             'Full Width in storage and on the page')

    if writing:
        js('''
            const p = document.querySelector(".ProseMirror p"), range = document.createRange();
            range.selectNodeContents(p);
            getSelection().removeAllRanges(); getSelection().addRange(range);
            p.dispatchEvent(new MouseEvent("mouseup", {bubbles:true}));
        ''')
        click('.selection-actions', 'Explain')
        wait(lambda: js('return !!document.querySelector(".feedback-panel textarea")'), 'Explain composer')
        js('''
            const input = document.querySelector(".feedback-panel textarea");
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(input, arguments[0]);
            input.dispatchEvent(new Event("input", {bubbles:true}));
        ''', NOTE)
        click('.feedback-panel', 'Add to review' if legacy else 'Save as note')
        wait(lambda: js('return !document.querySelector(".feedback-panel")'), 'composer to close after saving')
        document.write_text(CHANGED)

    wait(lambda: js('''
        const marks = document.querySelectorAll(".ProseMirror .sidelit-change");
        return marks.length === 1 && marks[0].textContent === "New line.";
    '''), 'one change mark on “New line.”')
    if not writing:
        wait(lambda: js('''return !!document.querySelector('button[aria-label="Notes (1)"]')'''), 'Notes (1)')
        js('''document.querySelector('button[aria-label="Notes (1)"]').click()''')
        wait(lambda: js('''
            const row = document.querySelector(".review-list li");
            return row?.innerText.includes(arguments[0]) && row.querySelector(".review-instruction")?.innerText === arguments[1];
        ''', QUOTE, NOTE), 'the saved quote and instruction in Notes')

    guard.check()
    assert _pids(binary), f'Expected running app before Quit: {binary}'
    # Let WebDriver return before the window handles Quit.
    js('setTimeout(() => window.__TAURI_INTERNALS__.invoke("plugin:event|emit",{event:"request-quit",payload:null}), 100)')
    wait(lambda: not _pids(binary), 'clean Quit before leaving the test guard')


def saved(document):
    review = DATA / 'review'
    name = hashlib.sha256(str(document).encode()).hexdigest() + '.json'
    baseline = json.loads((review / 'baselines' / name).read_bytes())
    assert baseline == dict(version=1, path=str(document), text=ORIGINAL), 'Expected original version 1 baseline'
    record = json.loads((review / 'notes.json').read_bytes())
    assert record['version'] == 1 and len(record['notes']) == 1, 'Expected one version 1 note'
    note = record['notes'][0]
    assert note['document']['path'] == str(document) and note['selection']['text'] == QUOTE and note['instruction'] == NOTE, 'Wrong saved note'
    recovery = DATA / 'recovery'
    assert recovery.is_dir() and not (recovery / 'session.json').exists(), 'Expected recovery off'
    assert document.read_text() == CHANGED, 'Expected the changed document on disk'
    return record, baseline


def main():
    if not __debug__:
        raise RuntimeError("Run without -O so the process guards and saved data checks are active.")
    old, old_id, version = bundle('SIDELIT_OLD_BINARY')
    new, new_id, current = bundle('SIDELIT_TEST_BINARY')
    if old_id != new_id or old_id != IDENTIFIER:
        raise ValueError(f'Both bundles must use {IDENTIFIER}, got {old_id} and {new_id}')
    tags = ('0.9.1', '0.10.0')
    if version not in tags or current in tags:
        raise ValueError(f'Expected 0.9.1 or 0.10.0 followed by current, got {version} → {current}')

    with tempfile.TemporaryDirectory(prefix='sidelit-upgrade-') as folder:
        document = Path(folder).resolve() / 'upgrade.md'
        document.write_text(ORIGINAL)
        # Check both processes before removing anything. Only the writer starts fresh.
        with isolated_app(new, fresh=False), isolated_app(old, fresh=False):
            for path in (DATA, LIBRARY / 'WebKit' / IDENTIFIER):
                if path.exists():
                    shutil.rmtree(path)
            for binary, release, writing in ((old, version, True), (new, current, False)):
                step = f'{release} ({"write" if writing else "read"} for {version} → {current})'
                print(step, flush=True)
                try:
                    run(binary, document, version, writing)
                    if writing:
                        before = saved(document)
                    else:
                        assert saved(document) == before, 'Saved note or baseline changed during upgrade'
                except Exception as error:
                    raise AssertionError(f'{step}: {error}') from error
    print(f'Passed {version} → {current}')


if __name__ == '__main__':
    main()
