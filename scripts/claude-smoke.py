#!/usr/bin/env python3
"""Play Claude Code to the packaged app's real request hooks, including a Notes batch."""
import hashlib
import json
import os
from pathlib import Path
import plistlib
import subprocess
import tempfile
import uuid

from desktop_app import isolated_app
from smoke_driver import BINARY, Window, hook, wait

# Release hooks always join the user's private registry. Refuse before even clearing the profile.
with (BINARY.parents[1] / 'Info.plist').open('rb') as info:
    if plistlib.load(info)['CFBundleIdentifier'] != 'app.sidelit.feature-check':
        raise SystemExit('Use the Sidelit Feature Check test bundle.')

registry = Path(subprocess.check_output(['getconf', 'DARWIN_USER_TEMP_DIR'], text=True).strip()) / 'sidelit-claude'
assert registry.is_absolute() and not registry.is_symlink()
if registry.exists():
    assert registry.stat().st_uid == os.getuid() and registry.stat().st_mode & 0o077 == 0
pid = os.getpid()
session = uuid.uuid4().hex
target = 'claude-' + hashlib.sha256(f'{pid}\n{session}'.encode()).hexdigest()[:24]
entry, turns, lock = (registry / f'{pid}.{suffix}' for suffix in ('json', 'turns.json', 'lock'))
waiters = set()
if any(os.path.lexists(path) for path in (entry, turns, lock)):
    raise SystemExit('This process id already has hook files.')


def event(name, **fields):
    return hook({'hook_event_name': name, 'session_id': session, 'cwd': str(folder), **fields},
                folder, CLAUDE_PID=str(pid), CLAUDE_PROJECT_DIR=str(folder),
                CLAUDE_CODE_ENTRYPOINT='cli', CLAUDE_CODE_SESSION_ATTENDED='1')


def quiet(name, **fields):
    with event(name, **fields) as child:
        assert child.communicate(timeout=5) == (b'', b'') and child.returncode == 0, name


def armed(child):
    waiters.add(child.pid)

    def ready():
        record = json.loads(entry.read_text())
        return (record['sessionId'] == session and record['waiter'] == child.pid
                and record['folder'] == str(folder) and record['answers'] and record['batches'])
    wait(ready, 'hook waiting for this project')


def send(child, panel, label, words, prompt_id):
    # Even if there are other sessions, choose only the hook started above.
    wait(lambda: app.js('''
        const panel=document.querySelector(arguments[0]);
        panel.querySelector(".feedback-session-line")?.click();
        const s=panel.querySelector("select"), option=s?.querySelector('option[value="'+arguments[1]+'"]');
        if(!option?.textContent.includes("Claude Code hook") || s.disabled)return false;
        s.value=arguments[1];s.dispatchEvent(new Event("change",{bubbles:true}));return true
    ''', panel, target), app.body)
    app.click(label, panel)
    out, err = child.communicate(timeout=10)
    assert (child.returncode, out) == (2, b''), (child.returncode, out, err)
    payload = app.js('return __sends.shift()')
    assert payload['targetId'] == target and words in payload['prompt']
    assert err == payload['prompt'].encode(), 'Only the request prompt belongs on stderr'
    prompt = '<system-reminder>\nStop hook blocking error from command "Stop": ' + err.decode() + '\n\n</system-reminder>'
    quiet('UserPromptSubmit', prompt_id=prompt_id, prompt=prompt)
    wait(lambda: app.js('return document.querySelector(arguments[0]).innerText.includes("Claude Code started a turn with it")', panel), app.body)


with tempfile.TemporaryDirectory(prefix='sidelit-claude-') as tmp, isolated_app(BINARY):
    folder = Path(tmp).resolve()
    document = folder / 'steps.md'
    original = '# Steps\n\nStart at the beginning.\n'
    document.write_text(original)
    # The picker need not look for terminal panes in the test Mac's Rex.
    rex = folder / 'rex'
    rex.write_text('#!/bin/sh\nexit 1\n')
    rex.chmod(0o700)
    answer = 'It gives the reader a starting point.'
    question = 'Why start here?'
    note = 'Check this opening. ' + session
    try:
        with event('SessionStart', source='startup') as first:
            armed(first)
            app = Window(document, env={**os.environ, 'REX_BIN_DIR': str(folder)})
            wait(lambda: app.js('return !!document.querySelector(".ProseMirror p")'), app.body)
            # Observe the prompt on the way to Rust, forwarding both calls unchanged.
            app.js(r'''
                window.__sends=[];
                const fetch=window.fetch;
                window.fetch=(url,options)=>{
                    if(/\/(claude_send|claude_send_notes)$/.test(url))__sends.push(JSON.parse(options.body));
                    return fetch(url,options)
                };
                document.querySelector(".feedback-button").click()
            ''')
            app.click('Explain', '.feedback-heading')
            app.fill('.feedback-panel textarea', question)
            send(first, '.feedback-panel', 'Send to Claude Code', question, 'p1')

        with event('Stop', prompt_id='p1', last_assistant_message=answer) as second:
            armed(second)
            wait(lambda: app.js('''
                return document.querySelector(".feedback-panel")?.innerText.includes("Turn ended, not checked")
                    && document.querySelector(".feedback-panel .request-answer")?.innerText.includes(arguments[0])
            ''', answer), app.body)
            app.click('New request', '.feedback-panel')
            app.js('''
                const p=document.querySelector(".ProseMirror p"),r=document.createRange();
                r.selectNodeContents(p);getSelection().removeAllRanges();getSelection().addRange(r);
                p.dispatchEvent(new MouseEvent("mouseup",{bubbles:true}))
            ''')
            app.click('Review', '.selection-actions')
            app.fill('.feedback-panel textarea', note)
            app.click('More', '.feedback-panel')
            app.click('Save as note', '.feedback-panel')
            wait(lambda: app.js('return !document.querySelector(".feedback-panel")'), app.body)
            app.js('void window.__TAURI_INTERNALS__.invoke("plugin:event|emit",{event:"menu-action",payload:"notes"})')
            wait(lambda: app.js('''
                const item=[...document.querySelectorAll(".review-list li")].find(el=>el.textContent.includes(arguments[0]));
                if(!item)return false;
                item.querySelector("input").click();return true
            ''', note), app.body)
            wait(lambda: app.js('return document.querySelector(".review-payload pre")?.textContent.includes(arguments[0])', note), app.body)
            send(second, '.review-panel', 'Send 1 to Claude Code', note, 'p2')

        with event('Stop', prompt_id='p2', last_assistant_message='Checked the opening.') as last:
            armed(last)
            wait(lambda: app.js('return document.querySelector(".review-panel [role=status]")?.innerText.includes("Turn ended, not checked")'), app.body)
            assert app.js('return __sends.length') == 0
            app.click('Remove attempted notes', '.review-panel')
            app.click('Remove', 'dialog[open]')
            wait(lambda: note not in app.body(), app.body)
            quiet('SessionEnd', reason='prompt_input_exit')
            assert last.communicate(timeout=5) == (b'', b'') and last.returncode == 0
        assert not entry.exists() and document.read_text() == original
        report = {'result': 'PASS', 'checks': ['session listed', 'Explain', 'exact prompts', 'turn ended',
                                              'answer', 'Notes batch', 'session ended'], **app.guard.check()}
    finally:
        # A forced stop can leave a socket. Only our waiters' exact names are ours.
        for waiter in waiters:
            path = registry / f'{pid}-{waiter}.sock'
            if not path.is_symlink() and path.is_socket():
                path.unlink(missing_ok=True)
        if not lock.is_symlink() and lock.is_file():
            lock.unlink(missing_ok=True)
        for path in (entry, turns):
            if not path.is_symlink() and path.is_file() and json.loads(path.read_text()).get('sessionId') == session:
                path.unlink(missing_ok=True)
print(json.dumps(report))
