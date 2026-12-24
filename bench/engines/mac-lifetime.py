"""Trace the disposable reader process family across native Find, Close and reopen."""
import ctypes
import importlib.util
import json
import os
import runpy
from pathlib import Path
from statistics import median
import sys
import tempfile
import threading
import time

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('trial', HERE / 'mac-trial.py')
trial = importlib.util.module_from_spec(spec)
spec.loader.exec_module(trial)
driver = trial.driver
COMPONENTS = ['sidelit', 'com.apple.WebKit.WebContent', 'com.apple.WebKit.GPU', 'com.apple.WebKit.Networking']


def milliseconds():
    return time.time_ns() // 1_000_000


def mixed_reports(reports):
    small, medium, large = reports
    # The driver visits every path twice. Keep the same 70/20/10 mix as
    # the Chromium lifetime run, with a different file for each pair.
    return [small, small, medium, small, small, small, small, medium, small, large] * 5


def probe(track_pages=False, controls=False):
    # Match the OS wall clock once. Keep all intervals on the webview clock.
    source = trial.PROBE
    for marker, replacement in [
        ('const start = performance.now();', 'const wall = Date.now(); const start = performance.now();'),
        ('return { firstProse,', 'return { wall, searchStart: findStart - start, firstProse,'),
    ]:
        if source.count(marker) != 1:
            raise ValueError('Review diagnostic insertion points against mac.js')
        source = source.replace(marker, replacement)
    if controls:
        # Leave the targets untouched throughout switching. Test an unrelated
        # object and detached DOM node from the same task as negative controls.
        source = source.replace('  return { wall,', '''  const page = reader.querySelector(".scorro-page");
  const last = page.lastElementChild;
  if (!last.classList.contains("sc-batch")) throw Error("Missing final group");
  (window.closedPages ??= []).push([
    new WeakRef(page), new WeakRef(last), new WeakRef({}), new WeakRef(document.createElement("div")),
    new WeakRef(page.firstElementChild), new WeakRef(page.children[Math.floor(page.childElementCount / 2)])
  ]);
  return { wall,''')
    elif track_pages:
        # Take weak references after all timings and the return check.
        source = source.replace('  return { wall,', '''  const page = reader.querySelector(".scorro-page");
  const last = page.lastElementChild;
  if (!last.classList.contains("sc-batch")) throw Error("Missing final group");
  const pages = window.closedPages ??= [];
  const previousWrappers = pages.filter(([el]) => el.deref()).length;
  const previousGroups = pages.filter(([, el]) => el.deref()).length;
  pages.push([new WeakRef(page), new WeakRef(last)]);
  return { previousWrappers, previousGroups, wall,''')
    return source


class MissingWebKit(RuntimeError):
    """Only expected role names leave the sampler, never PIDs or paths."""


class Trace:
    def __init__(self, app, recovery, tail=3, track_pages=False):
        self.app = app
        self.recovery = recovery
        self.tail = tail
        self.track_pages = track_pages
        self.reachable = []
        self.before = set(trial.processes(app))
        self.rows = []
        self.events = []
        self.writes = []
        self.stop = threading.Event()
        self.thread = None

    def profile(self, identifier):
        if identifier not in ('app.sidelit.scorro-a', 'app.sidelit.scorro-b'):
            raise ValueError('Requires a disposable benchmark profile')
        directory = Path.home() / 'Library/Application Support' / identifier / 'recovery'
        if directory.exists() or directory.is_symlink():
            raise ValueError('Expected a fresh benchmark profile')
        # An empty recovery directory is the stored opt-out. Only create it
        # after the desktop-test check and isolated_app's fresh-profile setup.
        if not self.recovery:
            directory.mkdir(mode=0o700, parents=True)
        self.file = directory / 'session.json'

    def start(self):
        self.family = self.discover()
        self.origin = milliseconds()
        self.thread = threading.Thread(target=self.watch)
        self.thread.start()

    def discover(self):
        # Pin the app and its webview at Home. Repeated ownership lookups
        # can take longer than the memory spike. Reject any changed family.
        rows = trial.processes(self.app)
        ids = [pid for pid, name in rows.items() if pid not in self.before and name == 'sidelit']
        if len(ids) != 1 or (owner := trial.owner(ids[0])) <= 0:
            raise RuntimeError('Expected one test app')
        family = {pid: name for pid, name in rows.items() if pid not in self.before
                  and name in COMPONENTS and trial.owner(pid) == owner}
        missing = set(COMPONENTS) - set(family.values())
        if missing:
            observed = {name for pid, name in rows.items() if pid not in self.before}
            reasons = [name + (' (owner mismatch)' if name in observed else ' (not observed)')
                       for name in sorted(missing)]
            raise MissingWebKit('Incomplete WebKit process attribution: ' + ', '.join(reasons))
        return family

    def mark(self, event):
        if event == 'open':
            self.events.append({})
        self.events[-1][event] = milliseconds() - self.origin

    def watch(self):
        last = None
        while not self.stop.is_set():
            data = {}
            for pid, name in self.family.items():
                usage = (ctypes.c_uint64 * 12)()
                if trial.lib.proc_pid_rusage(pid, 0, ctypes.byref(usage)) != 0:
                    return
                data[name] = data.get(name, 0) + usage[9]
            t = milliseconds() - self.origin
            if all(data.get(k) for k in COMPONENTS):
                self.rows.append([t, *(data[k] for k in COMPONENTS)])
            try:
                stat = self.file.stat()
            except FileNotFoundError:
                pass
            else:
                if stat.st_mtime_ns != last:
                    self.writes.append([t, stat.st_size])
                    last = stat.st_mtime_ns
            self.stop.wait(.01)

    def close(self):
        self.stop.set()
        if self.thread:
            self.thread.join()

    def finish(self, js):
        if self.track_pages:
            start = time.monotonic()
            for delay in (3, self.tail):
                time.sleep(max(0, start + delay - time.monotonic()))
                counts = js('''return window.closedPages.map(([page, ...others]) =>
                  [page.deref()?.childElementCount ?? null, ...others.map(ref => !!ref.deref())])''')
                if len(counts) != len(self.events):
                    raise RuntimeError('Missing page references')
                self.reachable.append([milliseconds() - self.origin, counts])
        else:
            time.sleep(self.tail)
        self.close()
        if not self.rows or milliseconds() - self.origin - self.rows[-1][0] > 250 or self.discover() != self.family:
            raise RuntimeError('Incomplete trace or changed process family')
        if bool(self.writes) != self.recovery:
            raise RuntimeError('Recovery setting and observed writes disagree')

    def attach(self, record):
        assert len(record["samples"]) == len(self.events)
        for visit, event in zip(record["samples"], self.events):
            event['start'] = visit.pop('wall') - self.origin
            event['ready'] = event['start'] + visit['ready']
            if record.get('mode') == 'read':
                if not event['ready'] <= event['close'] <= event['home']:
                    raise ValueError('Unaligned clocks')
                visit['events'] = event
                continue
            event['find'] = event['start'] + visit['searchStart']
            event['dispatched'] = event['find'] + visit['dispatch']
            event['visible'] = event['find'] + visit['findThroughFrames']
            if not event['ready'] <= event['find'] <= event['dispatched'] <= event['visible'] <= event['close'] <= event['home']:
                raise ValueError('Unaligned clocks')
            visit['events'] = event
        record.update(recovery=self.recovery, memory=self.rows, writes=self.writes)
        if self.reachable:
            record['reachable'] = self.reachable
        return record


def visit_peaks(rows, events):
    """Keep close and Home in this visit, up to the next CLI handoff."""
    if len(rows) < 2 or any(len(row) != 5 or min(row[1:]) <= 0 for row in rows):
        raise ValueError('Incomplete footprint')
    if any(a[0] >= b[0] for a, b in zip(rows, rows[1:])):
        raise ValueError('Clock moved backwards')
    peaks = []
    for i, event in enumerate(events):
        end = events[i+1]['open'] if i+1 < len(events) else rows[-1][0] + 1
        samples = [row for row in rows if event['open'] <= row[0] < end]
        if len(samples) < 2 or samples[-1][0] < (event['visible'] if 'visible' in event else event['ready']):
            raise ValueError('Incomplete visit')
        peaks.append(max(samples, key=lambda row: sum(row[1:])))
    return peaks


def summarize(record):
    rows = record['memory']
    events = [s['events'] for s in record['samples']]
    focus = record['focus']
    if (not focus['focusSamples'] or focus['visibleWindows'] or focus['focusStolen'] or
            len(events) not in (6, 20, 40, 100) or record['mode'] != 'native' or
            bool(record['writes']) != record['recovery']):
        raise ValueError('Incomplete session or invalid window state')
    maxima = visit_peaks(rows, events)
    gaps = [b[0] - a[0] for a, b in zip(rows, rows[1:])]
    print(record['build'], 'on' if record['recovery'] else 'off', 'gap median/max', median(gaps), max(gaps))
    peaks = [sum(row[1:]) / 2**20 for row in maxima]
    for i, (event, peak) in enumerate(zip(events, maxima)):
        end = events[i+1]['open'] if i+1 < len(events) else rows[-1][0] + 1
        stages = ('open', 'ready', 'dispatched', 'visible', 'close', 'home')
        near = [min(rows, key=lambda row: abs(row[0] - event[key])) for key in stages]
        print(i+1, 'web MiB', [round(row[2]/2**20) for row in near],
              'peak total', round(peaks[i], 1), 'ms from Find', peak[0] - event['find'],
              'writes from Find', [t - event['find'] for t, size in record['writes']
                                   if event['open'] <= t < end and size > 100000])
    if len(events) >= 20:
        times = [s['findThroughFrames'] for s in record['samples']]
        print('visit peaks median/max MiB', round(median(peaks), 1), round(max(peaks), 1),
              'Find median/max ms', median(times), max(times))
        for delay in (3000, 15000):
            target = events[-1]['home'] + delay
            near = min(rows, key=lambda row: abs(row[0] - target))
            if abs(near[0] - target) <= 150:
                print('after Home ms', delay, 'total MiB', round(sum(near[1:]) / 2**20, 1),
                      'web MiB', round(near[2] / 2**20, 1))
    print('final MiB', round(sum(rows[-1][1:])/2**20, 1))
    if 'previousWrappers' in record['samples'][0]:
        print('max prior wrappers/groups', max(s['previousWrappers'] for s in record['samples']),
              max(s['previousGroups'] for s in record['samples']))
    for t, checks in record.get('reachable', []):
        columns = list(zip(*checks))
        print('ms after Home', t - events[-1]['home'], 'reachable',
              sum(page is not None for page in columns[0]), *map(sum, columns[1:]))


def before_find(run):
    # A nearest sample can include the layout caused by this search.
    readings = []
    rows = iter(run['memory'])
    row = next(rows, None)
    for sample in run['samples']:
        event = sample['events']
        prior = None
        while row and row[0] < event['find']:
            prior, row = row, next(rows, None)
        # A small report may be ready within one sampling interval.
        if prior and prior[0] >= event['start']:
            readings.append((event['find'] - prior[0], sum(prior[1:])))
    return (sum(size >= 500 * 2**20 for _, size in readings), len(readings),
            max((age for age, _ in readings), default='—'))


def budget_report(extended, mixed, reverse):
    """Compare complete sessions. Local and hosted runs use opposite bundle letters."""
    if [len(group) for group in (extended, mixed, reverse)] != [4, 2, 2]:
        raise ValueError('Expected extended, mixed and mixed-reverse results')
    stats = runpy.run_path(str(HERE / 'mac-stages.py'))
    candidate, baseline = extended[:2]
    if ({candidate['bundle'], baseline['bundle']} != {'app.sidelit.scorro-a', 'app.sidelit.scorro-b'}
            or candidate['build'] == baseline['build']):
        raise ValueError('Expected two distinct test builds and profiles')
    sizes = sorted({(s['bytes'], s['sha256']) for s in mixed[0]['samples']})
    if len({size for size, _ in sizes}) != 3 or len(sizes) != 3:
        raise ValueError('Expected three reports')
    lines = [
        '## Scorro switching in background WKWebView',
        'Memory in MiB includes the app, WebContent, GPU and Networking. Session peaks include 15 s after Close.',
        'Starts and pre-Find count readings ≥500 MiB just before a switch or search. Pre-Find includes only visits sampled before search.',
        'Latency cells give passes / visits and worst ms. Gaps and pre-Find sample ages are maxima in ms.',
        '',
        '| Build | Visits | First peak | Median visit peak | Session peak | Starts | Pre-Find | Prose <50 ms | Native Find <200 ms | Gap / age |',
        '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|',
    ]
    for group, order in [(extended, 'cbbc'), (mixed, 'bc'), (reverse, 'cb')]:
        reports = [sizes[-1]] * 20 if group is extended else mixed_reports(sizes)
        visits = [(*report, visit) for report in reports for visit in ('open', 'reopen')]
        for run, role in zip(group, order):
            expected = candidate if role == 'c' else baseline
            focus = run['focus']
            if (run['bundle'] != expected['bundle'] or run['build'] != expected['build']
                    or run['environment'] != candidate['environment'] or run['mode'] != 'native'
                    or not run['recovery'] or not run['writes'] or not focus['focusSamples']
                    or focus['visibleWindows'] or focus['focusStolen']):
                raise ValueError('Inconsistent builds, order or test conditions')
            samples = run['samples']
            if [(s['bytes'], s['sha256'], s['visit']) for s in samples] != visits:
                raise ValueError('Incomplete visits or changed fixtures')
            memory = stats['footprint'](run)
            switches = stats['switching'](run)
            count, sampled, age = before_find(run)
            cells = ['Candidate' if role == 'c' else 'Baseline', '40 large' if group is extended else '100 mixed',
                     switches['firstPeakMiB'], switches['medianPeakMiB'], memory['peakMiB'],
                     f"{switches['alreadyAtBudget']}/{switches['switches']}", f'{count}/{sampled}']
            for key, limit in [('firstProse', 50), ('findThroughFrames', 200)]:
                values = [s[key] for s in samples]
                if not all(isinstance(v, (int, float)) and 0 < v < float('inf') for v in values):
                    raise ValueError('Invalid timing')
                cells.append(f"{sum(v < limit for v in values)}/{len(values)} · {max(values)}")
            lines.append('| ' + ' | '.join(map(str, [*cells, f"{memory['maxGapMs']} / {age}"])) + ' |')
    return '\n'.join(lines)


def main(mode):
    if sys.platform != 'darwin' or not __debug__ or 'SIDELIT_TEST_VISIBLE' in os.environ:
        raise SystemExit('Requires macOS and background desktop-test bundles')
    trial.lib = ctypes.CDLL('/usr/lib/libSystem.B.dylib')
    trial.owner = trial.lib.responsibility_get_pid_responsible_for_pid
    fixture = driver.fixtures()
    app = Path(os.environ['SIDELIT_TEST_BINARY']).resolve()
    if mode in ('recovery', 'recovery-rapid'):
        if mode == 'recovery-rapid':
            fixture['reports'] = [fixture['reports'][-1]] * 10
        sessions = [(app, enabled) for enabled in (True, False, False, True)]
    elif mode in ('pair', 'repeat', 'extended', 'pages', 'controls', 'mixed', 'mixed-reverse'):
        base = Path(os.environ['SIDELIT_BASE_BINARY']).resolve()
        if driver.identify(base) == driver.identify(app):
            raise ValueError('Choose different builds')
        if mode in ('mixed', 'mixed-reverse'):
            fixture['reports'] = mixed_reports(fixture['reports'])
        elif mode != 'pair':
            # Distinct paths. Each gets a first visit and a reopen.
            fixture['reports'] = [fixture['reports'][-1]] * (20 if mode == 'extended' else 10)
        order = (app, base, base, app) if mode in ('extended', 'pages') else (base, app, app, base)
        if mode in ('mixed', 'mixed-reverse'):
            order = (base, app) if mode == 'mixed' else (app, base)
        sessions = [(binary, True) for binary in order]
    else:
        raise SystemExit('Choose recovery, recovery-rapid, pair, repeat, extended, mixed, mixed-reverse, pages or controls')
    tracking = mode in ('pages', 'controls')
    driver.PROBE = probe(track_pages=tracking, controls=mode == 'controls')
    output = trial.ROOT / 'test-results/scorro-mac' / f'lifetime-{time.time_ns()}.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    runs = []
    for binary, recovery in sessions:
        trace = Trace(binary, recovery, tail=15 if mode in ('extended', 'mixed', 'mixed-reverse') or tracking else 3,
                      track_pages=tracking)
        try:
            with tempfile.TemporaryDirectory(prefix='scorro-life-') as folder:
                result = driver.run(binary, fixture, 'native', Path(folder).resolve(), trace=trace)
        finally:
            trace.close()
        runs.append(trace.attach(result))
        output.write_text(json.dumps(runs) + '\n')
        summarize(result)
        print(output.name, flush=True)


if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1] == '--budget':
        if len(sys.argv) != 5:
            raise SystemExit('Pass extended, mixed and mixed-reverse JSON files in order')
        print(budget_report(*(json.loads(Path(path).read_text()) for path in sys.argv[2:])))
    elif len(sys.argv) == 3 and sys.argv[1] == '--summary':
        runs = json.loads(Path(sys.argv[2]).read_text())
        if runs and len(runs[0]['samples']) == 100:
            if sorted(r['bundle'] for r in runs) != ['app.sidelit.scorro-a', 'app.sidelit.scorro-b'] or any(
                    len(r['samples']) != 100 for r in runs):
                raise ValueError('Incomplete mixed comparison')
        elif len(runs) != 4:
            raise ValueError('Incomplete four-session comparison')
        for record in runs:
            summarize(record)
    else:
        main(sys.argv[1] if len(sys.argv) == 2 else None)
