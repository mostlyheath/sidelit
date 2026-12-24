"""Compare isolated macOS builds with generated handoffs from a private host."""
from contextlib import contextmanager
import ctypes
import hashlib
import json
import os
from pathlib import Path
import runpy
import selectors
from statistics import median
import subprocess
import sys
import tempfile
import time

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PAGE = (HERE / 'mac_page.js').read_text()
BLOCK = 1024 * 1024


def generate(root):
    subprocess.run(['/bin/sh', '-c', 'pnpm exec node "$@"', 'fixture', '--input-type=module', '-e', '''
        import { fixtures, report } from "./bench/pdf/fixtures.mjs";
        import { writeFileSync } from "node:fs";
        for (const name of ["atlas", "scans"])
          writeFileSync(process.argv[1] + "/" + name + ".pdf", report(fixtures[name]), {flag:"wx"});
    ''', str(root)], cwd=ROOT, check=True)


@contextmanager
def server(folder, root):
    binary = ROOT / 'host/target/release/sidelit-host'
    opener = folder / 'sidelit'
    opener.symlink_to(binary)
    runtime = folder / 'run'
    runtime.mkdir(mode=0o700)
    env = dict(HOME=str(folder), XDG_RUNTIME_DIR=str(runtime),
               XDG_STATE_HOME=str(folder / 'state'), PATH='/usr/bin:/bin')
    with subprocess.Popen([binary, 'serve', '--root', root, '--listen', '127.0.0.1:0'],
                          env=env, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as child:
        try:
            with selectors.DefaultSelector() as ready:
                ready.register(child.stdout, selectors.EVENT_READ)
                if not ready.select(10):
                    raise TimeoutError('Host startup')
            endpoint = json.loads(child.stdout.readline(4096))
            if endpoint['v'] != 1 or not 0 < endpoint['port'] <= 65535 or len(endpoint['token']) != 64:
                raise RuntimeError('Invalid benchmark host')

            def handoff(name):
                subprocess.run([opener, '--', name + '.pdf'], env=env, cwd=root,
                               check=True, timeout=10, capture_output=True)
            yield endpoint, handoff
        finally:
            child.kill()


def visit(name, size, start, visible, closed, replies):
    if not start <= visible <= closed or not replies:
        raise ValueError('Unaligned clocks or missing replies')
    seen = set()
    received = total = 0
    for at, offset, length in replies:
        if (length != size or not start <= at <= closed or offset in seen or
                not 0 <= offset < size or offset % BLOCK or (not seen and offset != 0)):
            raise ValueError('Unexpected chunk identity or timing')
        seen.add(offset)
        count = min(BLOCK, size - offset)
        total += count
        if at <= visible:
            received += count
    if not received:
        raise ValueError('No initial reply before paint')
    return dict(fixture=name, bytes=size, firstPageMs=visible - start,
                firstReplyMs=replies[0][0] - start, bytesAtPage=received,
                bytesAtClose=total, replies=len(seen))


def memory(rows):
    if len(rows) < 2 or any(len(row) != 5 or min(row[1:]) <= 0 for row in rows):
        raise ValueError('Incomplete process family')
    gaps = [b[0] - a[0] for a, b in zip(rows, rows[1:])]
    if min(gaps) < 0 or max(gaps) > 250:
        raise ValueError('Unreliable memory sampling')
    return dict(peakMiB=round(max(sum(row[1:]) for row in rows) / BLOCK, 2),
                maxGapMs=max(gaps), samples=len(rows))


def start_trace(trace, missing):
    # XPC services can appear after Home. Never pin a partial set of PIDs.
    for attempt in range(11):
        try:
            trace.start()
            return None
        except missing as error:
            if attempt == 10:
                return str(error)
            time.sleep(.2)


def run(lifetime, binary, endpoint, handoff, root, order):
    driver = lifetime['driver']
    now = lifetime['milliseconds']
    build = driver.identify(binary)
    trace = lifetime['Trace'](binary, recovery=False)
    samples = []
    with driver.isolated_app(binary) as identifier:
        trace.profile(identifier)
        guard = driver.FocusGuard(binary)
        subprocess.run([binary], env={**os.environ, 'SIDELIT_PDF_BENCH': json.dumps(endpoint)},
                       timeout=20, check=True, capture_output=True)
        driver.wait(lambda: driver.request('/status')['ready'], 'WebDriver')
        time.sleep(.5)
        session = driver.request('/session', {'capabilities': {}})['sessionId']

        def js(script):
            return driver.request(f'/session/{session}/execute/sync', {'script': script, 'args': []})

        def home():
            driver.wait(lambda: js('return !!document.querySelector(".home-bar") && !document.querySelector(".pdf-reader")'), 'Home')

        def invoke(cmd, args=None):
            js(f'''window.result = null;
                window.__TAURI_INTERNALS__.invoke({json.dumps(cmd)}, {json.dumps(args or {})})
                  .then(value => window.result = {{value}}, () => window.result = {{failed:true}});
                return true;''')
            result = driver.wait(lambda: js('return window.result'), 'Native command')
            if 'failed' in result:
                raise RuntimeError('Native benchmark command failed')
            return result['value']

        home()
        invoke('remote_connect', {'machine': 'fixture'})
        driver.wait(lambda: any(row['machine'] == 'fixture' and row['state'] == 'connected'
                                for row in invoke('remote_status')), 'Host link')
        try:
            unavailable = start_trace(trace, lifetime['MissingWebKit'])
            if unavailable:
                print(unavailable, flush=True)
            for name in order:
                js(PAGE + '''
                  window.pdfFirstPage = null;
                  measureRemotePage().then(at => window.pdfFirstPage = at, () => window.pdfFirstPage = -1);
                  return true;''')
                start = now()
                handoff(name)
                visible = driver.wait(lambda: js('return window.pdfFirstPage'), 'First PDF page', 40)
                if visible < 0:
                    raise RuntimeError('Failed PDF text or chart check')
                home()
                replies = invoke('benchmark_replies')
                samples.append(visit(name, (root / (name + '.pdf')).stat().st_size,
                                     start, visible, now(), replies))
            if unavailable:
                if trace.file.exists():
                    raise RuntimeError('Unexpected recovery write')
                footprint = dict(peakMiB=None, unavailable=unavailable)
            else:
                trace.finish(js)
                footprint = memory(trace.rows)
        finally:
            trace.close()
        focus = guard.check()
    return dict(build=build, bundle=identifier, visits=samples, memory=footprint, focus=focus)


def summary(runs):
    if [r['bundle'] for r in runs] != ['app.sidelit.scorro-' + c for c in 'abba']:
        raise ValueError('Unexpected bundle order')
    lines = ['## PDF handoffs over loopback', '',
             '| Desktop | Fixture | Cold ms | Warm median ms | Warm median MiB at page | Session peak MiB |',
             '| --- | --- | ---: | ---: | ---: | ---: |']
    for label, pair in [('Whole', [runs[0], runs[3]]), ('Progressive', runs[1:3])]:
        peaks = [run['memory']['peakMiB'] for run in pair]
        peak = max(peaks) if None not in peaks else 'unavailable'
        for name in ('atlas', 'scans'):
            cold = [r['visits'][0] for r in pair if r['visits'][0]['fixture'] == name]
            warm = [v for r in pair for v in r['visits'][1:] if v['fixture'] == name]
            if len(cold) != 1 or len(warm) != 19:
                raise ValueError('Incomplete comparison')
            if label == 'Whole' and any(v['bytesAtPage'] != v['bytes'] for v in cold + warm):
                raise ValueError('Unexpected baseline delivery')
            ms = median(v['firstPageMs'] for v in warm)
            mib = median(v['bytesAtPage'] for v in warm) / BLOCK
            lines.append(f"| {label} | {name} | {cold[0]['firstPageMs']} | {ms} | {mib:.2f} | {peak} |")
    lines += ['', 'Each warm median covers 19 visits. Cold means the first PDF after Home and host connection.',
              'Peak is the higher of two process-family peaks across both fixtures.']
    return '\n'.join(lines)


def main():
    if sys.platform != 'darwin' or not __debug__ or 'SIDELIT_TEST_VISIBLE' in os.environ:
        raise SystemExit('Requires background desktop-test bundles on macOS')
    lifetime = runpy.run_path(str(ROOT / 'bench/engines/mac-lifetime.py'))
    trial = lifetime['trial']
    trial.lib = ctypes.CDLL('/usr/lib/libSystem.B.dylib')
    trial.owner = trial.lib.responsibility_get_pid_responsible_for_pid
    base, candidate = [Path(os.environ[key]).resolve() for key in ('SIDELIT_BASE_BINARY', 'SIDELIT_TEST_BINARY')]
    if lifetime['driver'].identify(base) == lifetime['driver'].identify(candidate):
        raise ValueError('Expected two different builds')
    out = ROOT / 'test-results/scorro-mac'
    out.mkdir(parents=True, exist_ok=True)
    runs = []
    with tempfile.TemporaryDirectory(dir='/tmp', prefix='slpdf-') as tmp:
        root = Path(tmp).resolve() / 'reports'
        root.mkdir()
        generate(root)

        def hashes():
            return {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in root.iterdir()}

        original = hashes()
        for index, binary in enumerate((base, candidate, candidate, base)):
            folder = root.parent / str(index)
            folder.mkdir(mode=0o700)
            pair = ['scans', 'atlas'] if index < 2 else ['atlas', 'scans']
            with server(folder, root) as (endpoint, handoff):
                result = run(lifetime, binary, endpoint, handoff, root, pair * 10)
            if hashes() != original:
                raise RuntimeError('Fixture changed')
            runs.append(result)
            print(result['bundle'], result['memory'], flush=True)
    report = summary(runs)
    print(report)
    if 'GITHUB_STEP_SUMMARY' in os.environ:
        with open(os.environ['GITHUB_STEP_SUMMARY'], 'a') as file:
            print(report, file=file)
    (out / 'remote-pdf.json').write_text(json.dumps(dict(fixtures=original, runs=runs), indent=2))


if __name__ == '__main__':
    main()
