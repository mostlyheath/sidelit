"""Phase-aligned WKWebView diagnostics. Run separately from the production benchmark."""
import ctypes
import hashlib
import importlib.util
import json
import os
from pathlib import Path
from statistics import median
import subprocess
import sys
import tempfile
import time

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('trial', HERE / 'mac-trial.py')
trial = importlib.util.module_from_spec(spec)
spec.loader.exec_module(trial)
driver = trial.driver

PREPARE = """
    profile = {trial: TRIAL};
    const checkpoint = async name => {
      window.checkpoint = name;
      while (window.checkpoint) await frame();
    };
    const page = reader.querySelector(".scorro-page");
    const quiet = /^(quiet|churn)/.test(profile.trial);
    const churn = profile.trial.startsWith("churn");
    const groups = page.querySelectorAll(":scope > .sc-batch");
    profile.groups = groups.length;
    if (!page.classList.contains("sc-long") || !groups.length) throw Error("Expected deferred layout");
    if (quiet) window.pages.push([new WeakRef(page), new WeakRef(groups[groups.length - 1])]);
    if (!churn) await checkpoint("before");
    const begin = performance.now();
    gap = 0;
    const kind = profile.trial.replace(/^(quiet|churn)/, "read");
    const fraction = kind === "deferred" ? 0 : kind === "partial" ? .85 :
      kind.startsWith("read") ? Number(kind.slice(4)) / 100 : 1;
    const count = Math.floor(groups.length * fraction);
    profile.count = count;
    for (let i = 0; i < count; i++) {
      const group = groups[i];
      if (kind === "geometry" || kind.startsWith("read")) {
        group.firstElementChild.getBoundingClientRect();
      } else {
        group.style.contentVisibility = "visible";
        if (kind !== "bare") group.style.contain = "content";
      }
      if (i % 8 === 7) await frame();
    }
    await frame();
    if (kind === "restore") {
      for (let i = 0; i < count; i++) {
        groups[i].style.removeProperty("content-visibility");
        groups[i].style.removeProperty("contain");
        if (i % 16 === 15) await frame();
      }
      await frame();
    }
    profile.prepared = performance.now() - begin;
    profile.gap = gap;
    if (!churn && kind.startsWith("read")) {
      while (performance.now() - begin < 1600) await frame();
    }
    if (!churn) await checkpoint("after");
    await checkpoint("reading");
    if (quiet) {
      if (!inPane(prose, pane) || pane.scrollTop) throw Error("Unexpected displacement");
      return {profile, firstProse, ready, openingGap};
    }
    gap = 0;
"""


def probe(kind):
    source = driver.PROBE
    marker = '    getSelection().removeAllRanges();\n    findStart'
    if not all(source.count(s) == 1 for s in [marker, 'return { firstProse,', '  const panels = {};']):
        raise ValueError('Check memory probe injection points against mac.js')
    # Keep native selection, centering, result validation and scrolling intact.
    return source.replace(marker, PREPARE.replace('TRIAL', json.dumps(kind)) + marker).replace(
        'return { firstProse,', 'return { profile, firstProse,').replace(
        '  const panels = {};', '  let profile;\n  const panels = {};')


COMPONENTS = ['sidelit', 'com.apple.WebKit.WebContent', 'com.apple.WebKit.GPU', 'com.apple.WebKit.Networking']
REACHABLE = '''return window.pages.map(([page, last]) =>
  [page.deref()?.childElementCount ?? null, !!last.deref()])'''


def run(app, path, query, kind, visits):
    build = driver.identify(app)
    original = path.read_bytes()
    before = set(trial.processes(app))
    with driver.isolated_app(app) as identifier:
        guard = driver.FocusGuard(app)
        subprocess.run([app], capture_output=True, timeout=20, check=True)
        driver.wait(lambda: driver.request('/status')['ready'], 'WebDriver')
        time.sleep(.5)
        session = driver.request('/session', {'capabilities': {}})['sessionId']
        driver.request(f'/session/{session}/timeouts', {'script': 5000})

        def js(script, *args):
            return driver.request(f'/session/{session}/execute/sync', {'script': script, 'args': args})

        def home():
            driver.wait(lambda: js('return !!document.querySelector(".app:not([inert]) .home-bar")'), 'Home')

        home()
        driver.request(f'/session/{session}/timeouts', {'script': 30000})
        environment = js('return [innerWidth,innerHeight,devicePixelRatio]')
        start = time.monotonic()

        def snapshot():
            # Take sequential readings at rest, outside both preparation and Find.
            rows = []
            for _ in range(3):
                values = trial.sample(app, before)
                if not all(values.get(k) for k in COMPONENTS):
                    raise RuntimeError('Incomplete process attribution')
                rows.append([round(1000 * (time.monotonic() - start)), *(values[k] for k in COMPONENTS)])
            return rows

        samples = []
        initial = snapshot()
        reads = []
        if kind in IPC:
            # Open once via the real CLI, then exercise the selected command
            # on that same granted fixture. Never forward document text to Python.
            subprocess.run([app, path], check=True, capture_output=True, timeout=20)
            driver.wait(lambda: js('return !!document.querySelector(\'.scorro-reader[data-state="ready"]\')'), 'Ready')
            time.sleep(1)
            for n in range(0, 41, 4):
                if n:
                    js('''
                        window.checked = null;
                        (async (cmd, path, bytes) => {
                          const durations = [];
                          if ((cmd.startsWith("save_") || cmd.startsWith("status_")) && !window.testDisk)
                            window.testDisk = await window.__TAURI_INTERNALS__.invoke("read_document", {path});
                          for (let i = 0; i < 4; i++) {
                            if (cmd.startsWith("save_") || cmd.startsWith("status_")) {
                              const disk = window.testDisk;
                              const text = cmd === "save_reference" ? {from: "disk-v1"} : disk.text;
                              const data = {session: {
                                active: path, workspace: null, documents: [{path, text, disk, mode: "rendered"}]
                              }};
                              const start = performance.now();
                              await window.__TAURI_INTERNALS__.invoke(cmd.startsWith("status_") ? "recovery_status" : "save_session",
                                cmd === "status_raw" ? new TextEncoder().encode(JSON.stringify(data)) : data);
                              durations.push(performance.now() - start);
                              continue;
                            }
                            const start = performance.now();
                            const value = await window.__TAURI_INTERNALS__.invoke(cmd, {path});
                            durations.push(performance.now() - start);
                            const snapshot = cmd === 'read_document' ? value : value.snapshot;
                            if (new TextEncoder().encode(snapshot.text).length !== bytes) throw Error();
                          }
                          return durations;
                        })(...arguments).then(times => window.checked = times, () => window.checked = 'failed');
                        return true;
                    ''', kind, str(path), len(original))
                    times = driver.wait(lambda: js('return window.checked'), 'IPC batch')
                    if not isinstance(times, list) or len(times) != 4:
                        raise RuntimeError('IPC batch failed')
                reads.append(dict(count=n, memory=snapshot(), invokeMs=times if n else []))
            if kind.startswith('save_'):
                # Check the generated fixture's actual private checkpoint.
                # Keep this read outside the IPC measurements.
                checkpoint = Path.home() / 'Library/Application Support' / identifier / 'recovery/session.json'
                record = json.loads(checkpoint.read_bytes())
                stored = record['session']['documents']
                if (record['version'] != 1 or not record['enabled'] or len(stored) != 1 or
                        stored[0]['path'] != str(path) or stored[0]['text'].encode() != original or
                        stored[0]['disk']['text'].encode() != original or
                        stored[0]['disk']['hash'] != hashlib.sha256(original).hexdigest()):
                    raise RuntimeError('Recovery contents do not match the generated report')
                del record, stored
            js('document.querySelector(\'.sc-top [aria-label="Close document"]\').click(); return true')
            home()
            time.sleep(5)
            if path.read_bytes() != original:
                raise RuntimeError('Changed fixture')
            return dict(build=build, trial=kind, screen=environment, initial=initial, reads=reads,
                        closed=snapshot(), focus=guard.check(), samples=[])
        quiet = kind.startswith(('quiet', 'churn'))
        churn = kind.startswith('churn')
        if quiet:
            js('window.pages = []; return true')
        for _ in range(visits):
            phases = {}
            js(probe(kind) + '''
                window.sample = window.checkpoint = null;
                measureReader(arguments[0], "native").then(
                    value => window.sample = value, () => window.sample = {failed: true});
                return true;
            ''', query)
            subprocess.run([app, path], check=True, capture_output=True, timeout=20)
            checkpoints = [('reading', .1)] if churn else [('before', 1), ('after', .4), ('reading', 3)]
            for stage, pause in checkpoints:
                status = driver.wait(lambda: js('return window.checkpoint || (window.sample && "failed")'), stage)
                if status != stage:
                    raise RuntimeError(f'Expected {stage}, got {status}')
                time.sleep(pause)
                phases[stage] = snapshot()
                js('window.checkpoint = null; return true')
            result = driver.wait(lambda: js('return window.sample'), 'Find')
            if result.get('failed'):
                raise RuntimeError('Find or navigation failed')
            if not quiet:
                time.sleep(.35)
                phases['returned'] = snapshot()
            js('document.querySelector(\'.sc-top [aria-label="Close document"]\').click(); return true')
            home()
            time.sleep(.2 if churn else 1)
            phases['closed'] = snapshot()
            if quiet:
                result['reachableAfterClose'] = js(REACHABLE)
            if path.read_bytes() != original:
                raise RuntimeError('Fixture bytes changed')
            samples.append(dict(result, memory=phases))
        if quiet:
            time.sleep(9.8 if churn else 9)
            samples[-1]['memory']['closedLate'] = snapshot()
            samples[-1]['reachableLate'] = js(REACHABLE)
        focus = guard.check()
    return dict(build=build, trial=kind, screen=environment, focus=focus, initial=initial, samples=samples)


IPC = {'read_document', 'open_document', 'save_session', 'save_reference', 'status_payload', 'status_raw'}
LAYOUT = ['deferred', 'visible', 'bare', 'geometry', 'restore', 'partial']
BUDGETS = {'read0', 'read20', 'read30', 'read50', 'read75', 'read80', 'read85', 'read100',
           'quiet0', 'quiet80', 'quiet100', 'churn0', 'churn80'}


def footprint(rows, column=None):
    if len(rows) != 3 or any(len(row) != 5 or min(row[1:]) <= 0 for row in rows):
        raise ValueError('Missing process measurements')
    return median(row[column] if column else sum(row[1:]) for row in rows) / 2**20


def summary(report):
    """Preserve visit order and separate the native process from the sum."""
    if not report['complete'] or report['order'] != [r['trial'] for r in report['runs']] or not report['runs']:
        raise ValueError('Incomplete footprint report')
    if report['columns'] != ['elapsedMs', *COMPONENTS]:
        raise ValueError('Unknown process columns')
    for run in report['runs']:
        focus = run['focus']
        if not focus['focusSamples'] or focus['focusStolen'] or focus['visibleWindows']:
            raise ValueError('Invalid background session')
        footprint(run['initial'])
        key = run['build'], run['trial']
        if 'reads' in run:
            if report['visits'] != 1 or [r['count'] for r in run['reads']] != list(range(0, 41, 4)):
                raise ValueError('Missing IPC batches')
            rows = [r['memory'] for r in run['reads']]
            if 'invokeMs' in run['reads'][0]:
                times = [ms for r in run['reads'] for ms in r['invokeMs']]
                if len(times) != 40 or min(times) < 0:
                    raise ValueError('Missing command durations')
                print(*key, 'invoke median / max ms', median(times), max(times))
            print(*key, 'app MiB every 4 calls', [round(footprint(v, 1), 1) for v in rows],
                  'elapsed ms including sampling', rows[-1][0][0] - rows[0][0][0],
                  'closed MiB', round(footprint(run['closed']), 1))
            continue
        samples = run['samples']
        if not samples or len(samples) != report['visits']:
            raise ValueError('Missing visits')
        quiet = run['trial'].startswith(('quiet', 'churn'))
        for visit in samples:
            required = {'reading', 'closed'}
            if not run['trial'].startswith('churn'):
                required.update(('before', 'after'))
            if not quiet:
                required.add('returned')
            if visit['profile']['trial'] != run['trial'] or not required <= visit['memory'].keys():
                raise ValueError('Missing phase or mismatched experiment')
            for readings in visit['memory'].values():
                footprint(readings)
        if quiet:
            closed = [s['memory']['closed'] for s in samples]
            late = samples[-1]['memory']['closedLate']
            print(*key, 'max reading MiB', round(max(footprint(s['memory']['reading']) for s in samples), 1),
                  'max opening gap ms', max(s['openingGap'] for s in samples))
            if len(samples) > 1:
                print(*key, 'reopen prose / ready ms',
                      median(s['firstProse'] for s in samples[1:]), median(s['ready'] for s in samples[1:]))
            for column, label in [(None, 'total'), (1, 'app'), (2, 'WebContent')]:
                print(*key, label, 'MiB max after close / final +10s',
                      round(max(footprint(v, column) for v in closed), 1), round(footprint(late, column), 1))
        else:
            for visit in samples:
                rows = visit['memory']['reading']
                print(*key, 'MiB total, app, WebContent, GPU, network',
                      [round(footprint(rows, k), 1) for k in range(5)],
                      'prepare / Find ms', visit['profile']['prepared'], visit['findThroughFrames'])


def main():
    if sys.argv[1:2] == ['--summary']:
        for filename in sys.argv[2:]:
            summary(json.loads(Path(filename).read_text()))
        return
    if sys.platform != 'darwin' or not __debug__ or 'SIDELIT_TEST_VISIBLE' in os.environ:
        raise SystemExit('Requires a background macOS desktop-test build with assertions enabled')
    trial.lib = ctypes.CDLL('/usr/lib/libSystem.B.dylib')
    trial.owner = trial.lib.responsibility_get_pid_responsible_for_pid
    app = Path(os.environ['SIDELIT_TEST_BINARY']).resolve()
    fixture = driver.fixtures()
    order = sys.argv[1:] or LAYOUT
    visits = int(os.environ.get('SCORRO_VISITS', 1))
    if not 1 <= visits <= 100 or set(order) - set(LAYOUT) - BUDGETS - IPC:
        raise SystemExit('Unknown experiment or invalid visit count')
    if visits != 1 and IPC.intersection(order):
        raise SystemExit('IPC runs always use a single visit')
    output = trial.ROOT / 'test-results/scorro-mac' / f'footprint-{time.time_ns()}.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='scorro-') as folder:
        path = Path(folder).resolve() / 'report.md'
        path.write_text(fixture['reports'][-1])
        report = dict(complete=False, columns=['elapsedMs', *COMPONENTS], order=order, visits=visits,
                      sha256=hashlib.sha256(path.read_bytes()).hexdigest(), runs=[])
        for kind in order:
            record = run(app, path, fixture['query'], kind, visits)
            report['runs'].append(record)
            output.write_text(json.dumps(report, indent=2) + '\n')
            print(kind, record['build'], flush=True)
        report['complete'] = True
        summary(report)
        output.write_text(json.dumps(report, indent=2) + '\n')
        print(output.name)


if __name__ == '__main__':
    main()
