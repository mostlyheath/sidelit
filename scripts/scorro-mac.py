"""Measure public report opens through the disposable WKWebView bundle."""
import hashlib
import json
import os
from pathlib import Path
import platform
import plistlib
import subprocess
import tempfile
import time
import urllib.request

from desktop_app import isolated_app
from focus_guard import FocusGuard

ROOT = Path(__file__).resolve().parents[1]
PROBE = (ROOT / 'bench/engines/mac.js').read_text()


def request(path, body=None):
    req = urllib.request.Request('http://127.0.0.1:4445' + path,
                                 data=None if body is None else json.dumps(body).encode(),
                                 headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=15) as response:
        value = json.load(response)['value']
    if isinstance(value, dict) and value.get('error') in ('script timeout', 'timeout'):
        raise TimeoutError('WebDriver timed out')
    if isinstance(value, dict) and value.get('error'):
        raise RuntimeError('WebDriver operation failed')
    return value


def wait(check, description, timeout=20):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            value = check()
            if value:
                return value
        except (ConnectionError, TimeoutError, urllib.error.URLError):
            pass
        time.sleep(.1)
    raise TimeoutError(description)


def identify(binary):
    # Check before isolated_app can clear anything in Application Support.
    with (binary.parents[1] / 'Info.plist').open('rb') as info:
        if plistlib.load(info)['CFBundleIdentifier'] not in ('app.sidelit.scorro-a', 'app.sidelit.scorro-b'):
            raise ValueError('Use a dedicated Scorro benchmark bundle')
    result = subprocess.run([binary, 'sessions', '--json'], capture_output=True, timeout=15, check=True)
    build = json.loads(result.stdout)['build']
    if build.get('desktopTest') is not True:
        raise ValueError('Missing desktop-test feature')
    return build['buildId']


def fixtures():
    return json.loads(subprocess.check_output(['pnpm', 'exec', 'node', '--input-type=module', '-e', '''
        import { LAST_REFERENCE, scorroReport } from "./bench/scorro-report.ts";
        console.log(JSON.stringify({query: LAST_REFERENCE,
          reports: [80,420,1280].map(size => scorroReport(size))}));
    '''], cwd=ROOT))


def run(binary, fixture, mode, folder, visit_started=None, trace=None, home_ready=None):
    build = identify(binary)
    samples = []
    with isolated_app(binary) as identifier:
        if trace:
            trace.profile(identifier)
        guard = FocusGuard(binary)
        start = time.monotonic()
        subprocess.run([binary], check=True, capture_output=True, timeout=20)
        wait(lambda: request('/status')['ready'], 'WebDriver')
        # As in desktop-smoke, navigation can discard a script even when the driver is up.
        # Only retry the read-only Home poll. No document has been requested yet.
        time.sleep(.5)
        session = request('/session', {'capabilities': {}})['sessionId']
        request(f'/session/{session}/timeouts', {'script': 5000})

        def js(script, *args):
            return request(f'/session/{session}/execute/sync', {'script': script, 'args': args})

        def home():
            wait(lambda: js('return !!document.querySelector(".app:not([inert]) .home-bar")'), 'Home')

        home()
        startup = (time.monotonic() - start) * 1000
        request(f'/session/{session}/timeouts', {'script': 30000})
        environment = js('''return {width:innerWidth, height:innerHeight, scale:devicePixelRatio,
            webkit:navigator.userAgent, idle:typeof requestIdleCallback==="function",
            overflowAnchor:CSS.supports("overflow-anchor","auto"),
            contentVisibility:CSS.supports("content-visibility","auto"),
            intrinsicSize:CSS.supports("contain-intrinsic-block-size","auto 1lh"),
            nativeFind:typeof window.find==="function"}''')
        if mode == 'native' and not environment['nativeFind']:
            raise RuntimeError('No window.find in this WKWebView')
        if trace:
            trace.start()
        if home_ready:
            home_ready()
        for i, text in enumerate(fixture['reports']):
            path = folder / f'report-{i}.md'
            original = text.encode()
            path.write_bytes(original)
            for visit in ('open', 'reopen'):
                js(PROBE + '''
                    window.sample = null;
                    measureReader(arguments[0], arguments[1]).then(
                        value => window.sample = value,
                        reason => window.sample = {failed: reason.name});
                    return true;
                ''', fixture['query'], mode)
                if visit_started:
                    visit_started()
                if trace:
                    trace.mark('open')
                subprocess.run([binary, path], check=True, capture_output=True, timeout=20)
                sample = wait(lambda: js('return window.sample'), 'Reader measurement', 50)
                if 'failed' in sample:
                    raise RuntimeError(f'{mode} probe failed on report {i} during {visit}')
                samples.append(dict(sample, bytes=len(original), sha256=hashlib.sha256(original).hexdigest(),
                                    visit=visit))
                if trace:
                    trace.mark('close')
                js("""document.querySelector('.sc-top [aria-label="Close document"]').click(); return true""")
                home()
                if trace:
                    trace.mark('home')
                if path.read_bytes() != original:
                    raise RuntimeError('Fixture bytes changed')
        if trace:
            trace.finish(js)
        focus = guard.check()
    return dict(build=build, bundle=identifier, mode=mode, launchToDriverHome=startup,
                environment=environment, focus=focus, samples=samples)


def main():
    if platform.system() != 'Darwin' or not __debug__ or 'SIDELIT_TEST_VISIBLE' in os.environ:
        raise SystemExit('Requires macOS with assertions and the background test window')
    binary = Path(os.environ['SIDELIT_TEST_BINARY']).resolve()
    baseline = os.getenv('SIDELIT_BASE_BINARY')
    builds = [binary]
    if baseline:
        other = Path(baseline).resolve()
        if other == binary or identify(other) == identify(binary):
            raise ValueError('Choose two different builds')
        builds = [other, binary, binary, other]
    fixture = fixtures()
    out = ROOT / 'test-results/scorro-mac'
    out.mkdir(parents=True, exist_ok=True)
    output = out / f'{time.time_ns()}.json'
    report = dict(complete=False, os=platform.mac_ver()[0], arch=platform.machine(),
                  cpu=subprocess.check_output(['sysctl', '-n', 'machdep.cpu.brand_string'], text=True).strip(),
                  ram=int(subprocess.check_output(['sysctl', '-n', 'hw.memsize'])), runs=[])
    for mode in ('indexed', 'native'):
        for app in builds:
            with tempfile.TemporaryDirectory(prefix='scorro-') as tmp:
                result = run(app, fixture, mode, Path(tmp).resolve())
                report['runs'].append(result)
                output.write_text(json.dumps(report, indent=2) + '\n')
                print(mode, result['build'], 'Find through two frames (ms)',
                      [round(s['findThroughFrames']) for s in result['samples']], flush=True)
    report['complete'] = True
    output.write_text(json.dumps(report, indent=2) + '\n')


if __name__ == '__main__':
    main()
