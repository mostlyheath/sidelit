"""Small WebDriver helpers for the packaged app's hook and host checks."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import signal
import subprocess
import time
import urllib.request

from focus_guard import FocusGuard

BINARY = Path(os.environ['SIDELIT_TEST_BINARY']).resolve()


def request(path, body=None):
    req = urllib.request.Request('http://127.0.0.1:4445' + path,
                                 data=None if body is None else json.dumps(body).encode(),
                                 headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=20) as response:
        value = json.load(response)['value']
    assert not isinstance(value, dict) or 'error' not in value, value
    return value


def wait(check, label):
    for _ in range(150):
        try:
            value = check()
            if value:
                return value
        except (OSError, AssertionError):
            pass
        time.sleep(.1)
    raise AssertionError('Timed out: ' + (label() if callable(label) else label))


class Window:
    def __init__(self, *paths, env=None):
        self.guard = FocusGuard(BINARY)
        subprocess.run([BINARY, *paths], env=env, check=True, capture_output=True, timeout=20)
        wait(lambda: request('/status')['ready'], 'WebDriver')
        self.session = request('/session', {'capabilities': {}})['sessionId']
        request(f'/session/{self.session}/timeouts', {'script': 5000})
        wait(lambda: self.js('return !!document.querySelector(".app:not([inert])")'), 'app ready')

    def js(self, script, *args):
        return request(f'/session/{self.session}/execute/sync', {'script': script, 'args': list(args)})

    def body(self):
        return self.js('return document.body.innerText')

    def click(self, text, scope='body'):
        wait(lambda: self.js('''
            const b=[...document.querySelectorAll(arguments[1]+" button")]
                .find(b=>b.textContent.trim()===arguments[0] && !b.disabled && b.getClientRects().length);
            if(!b)return false;
            b.click();return true
        ''', text, scope), lambda: text + ' in ' + scope + ': ' + self.body())

    def fill(self, selector, value):
        wait(lambda: self.js('return !!document.querySelector(arguments[0])', selector), selector)
        self.js('''
            const input=document.querySelector(arguments[0]);
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(input,arguments[1]);
            input.dispatchEvent(new Event("input",{bubbles:true}))
        ''', selector, value)


@contextmanager
def hook(event, folder, **env):
    """Leave the hook waiting while the window acts, and reap it even on a failed check."""
    child = subprocess.Popen([BINARY, 'hook', 'claude-code'], cwd=folder, env={**os.environ, **env},
                             stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        child.stdin.write(json.dumps(event).encode())
        child.stdin.close()
        child.stdin = None
        yield child
    finally:
        if child.poll() is None:
            # The plan check can leave the reader stopped. Let the hook unlink its socket.
            child.send_signal(signal.SIGCONT)
            child.terminate()
            try:
                child.wait(timeout=2)
            except subprocess.TimeoutExpired:
                child.kill()
        child.communicate(timeout=5)
