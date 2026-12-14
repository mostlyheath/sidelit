#!/usr/bin/env python3
"""Claude Code's plan hook, with a verdict from the packaged app."""
import json
import os
from pathlib import Path
import signal
import tempfile

from desktop_app import isolated_app
from smoke_driver import BINARY, Window, hook, wait

DISMISSED = 'sidelit: no verdict: the person dismissed the review in Sidelit; ask them here instead\n'
CHANGED = 'sidelit: the plan changed while it was open in Sidelit, so it was not approved from Sidelit; answer Claude Code here\n'
NOTE = 'Add a test for the first step.'
REVIEW = (f'# Review: changes requested\n\n## Note 1, on the whole document\n\n{NOTE}\n\n'
          "Each quoted passage above is from the document you handed over for review; the words under it are the person's.\n")


def check(child, decision=None, error=''):
    out, err = child.communicate(timeout=10)
    assert (child.returncode, err) == (0, error.encode()), (child.returncode, out, err)
    if decision:
        assert json.loads(out) == {'hookSpecificOutput': {'hookEventName': 'PermissionRequest',
                                                         'decision': decision}}, out
    else:
        assert out == b'', out


with isolated_app(BINARY), tempfile.TemporaryDirectory(dir='/tmp', prefix='sl-plan-') as tmp:
    folder = Path(tmp).resolve()
    plan = folder / 'steps.md'
    plan.write_text('# Steps\n\n1. Begin here.\n')
    plan.chmod(0o600)
    named = {'plan': plan.read_text(), 'planFilePath': str(plan)}
    app = Window()

    def review(tool_input):
        event = {'session_id': 'abc123', 'transcript_path': str(folder / 't.jsonl'), 'cwd': str(folder),
                 'permission_mode': 'plan', 'hook_event_name': 'PermissionRequest',
                 'tool_name': 'ExitPlanMode', 'tool_input': tool_input}
        return hook(event, folder, HOME=str(folder), TMPDIR=str(folder))

    def ready(title, tab):
        # A review arrives on its own tab, in the background while another is in front; visit it as a person would.
        wait(lambda: app.js('''
            const t=[...document.querySelectorAll(".tabs .tab:not(.active) > button:first-child")]
                .find(b=>b.querySelector("span")?.textContent===arguments[1]);
            if(t)t.click();
            return document.querySelector(".verdict-words")?.textContent==="Claude Code is waiting for your review."
                && document.querySelector(".ProseMirror h1")?.textContent===arguments[0]
        ''', title, tab), app.body)

    with review(named) as child:
        ready('Steps', 'steps.md')
        app.click('Approve', '.verdict-bar')
        check(child, {'behavior': 'allow', 'updatedInput': named})

    with review({'plan': '# Another plan\n'}) as child:
        ready('Another plan', 'plan.md')
        staged, = (folder / 'Library/Caches/Sidelit/plans').glob('plan-*/plan.md')
        assert staged.read_text() == '# Another plan\n' and staged.stat().st_mode & 0o077 == 0
        assert staged.parent.stat().st_mode & 0o077 == 0
        app.click('Notes', '.verdict-bar')
        app.click('Note on the whole document', '.verdict-notes')
        app.fill('.verdict-notes textarea', NOTE)
        app.click('Send back with notes', '.verdict-notes')
        check(child, {'behavior': 'deny', 'message': REVIEW})
        assert not staged.parent.exists()

    with review(named) as child:
        ready('Steps', 'steps.md')
        app.click('Dismiss', '.verdict-bar')
        check(child, error=DISMISSED)

    with review(named) as child:
        ready('Steps', 'steps.md')
        # Hold the reader through the click. The app stays at Sending until the hook acknowledges.
        child.send_signal(signal.SIGSTOP)
        assert os.WIFSTOPPED(os.waitpid(child.pid, os.WUNTRACED)[1])
        app.click('Approve', '.verdict-bar')
        wait(lambda: 'Sending your verdict to Claude Code' in app.body(), app.body)
        plan.write_text('# Different steps\n')
        child.send_signal(signal.SIGCONT)
        check(child, error=CHANGED)

    report = {'result': 'PASS', 'checks': ['allow', 'deny with note', 'staged copy removed',
                                          'dismiss', 'changed after approval'], **app.guard.check()}
print(json.dumps(report))
