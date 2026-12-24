"""WebContent dirty regions, sampled only in disposable generated-file sessions."""
import ctypes
import json
import os
from pathlib import Path
import re
import runpy
import subprocess
import sys
import tempfile
import time

owners = runpy.run_path(str(Path(__file__).with_name('mac-owners.py')))
trial, driver = owners['trial'], owners['driver']


def observed():
    # Install outside the per-visit closure. Hold only the visit and column
    # numbers. Never dereference a target again until the two Home checks.
    setup = '''
window.released ??= [];
window.tracker ??= new FinalizationRegistry(pair => window.released.push([Date.now(), ...pair]));
'''
    register = '''
  const visit = window.closedPages.length;
  window.closedPages.at(-1).forEach((ref, i) => window.tracker.register(ref.deref(), [visit, i]));
'''
    source = owners['probe']('native')
    if source.count('  return { wall,') != 1:
        raise ValueError('Review registration point')
    return setup + source.replace('  return { wall,', register + '  return { wall,')


def regions(summary):
    # vmmap -summary reports virtual, resident and dirty in that order.
    # Keep only these two categories. The full output includes private paths.
    def mib(label, columns):
        size = r'(\d+(?:\.\d+)?)([KMGT])'
        match = re.search('^' + re.escape(label) + r'(?:[ \t]+[\d.]+[KMGT]){' +
                          str(columns) + r'}[ \t]+' + size + r'\b', summary, re.M)
        if not match:
            raise ValueError('Missing WebContent aggregate')
        return round(float(match[1]) * 1024 ** ('KMGT'.index(match[2]) - 1), 2)

    return dict(physical=mib('Physical footprint:', 0),
                highWater=mib('Physical footprint (peak):', 0),
                mallocDirty=mib('WebKit Malloc', 2),
                graphicsDirty=mib('owned unmapped (graphics)', 2))


class Regions(owners['life'].Trace):
    def sample(self, stage):
        if self.family != self.discover():
            raise RuntimeError('Process family changed')
        pid, = [k for k, v in self.family.items() if v == 'com.apple.WebKit.WebContent']
        start = time.monotonic()
        summary = subprocess.run(['/usr/bin/vmmap', '-summary', str(pid)], capture_output=True, text=True,
                                 check=True, timeout=10).stdout
        self.sizes.append(dict(stage=stage, visits=len(self.events), duration=round((time.monotonic()-start)*1000),
                               **regions(summary)))

    def start(self):
        self.sizes = []
        super().start()
        self.sample('start')

    def mark(self, event):
        super().mark(event)
        if event == 'close' and len(self.events) in (1, 10, 20):
            self.sample('beforeClose')

    def finish(self, js):
        super().finish(js)
        self.sample('tail')
        self.released = [[t - self.origin, visit, column] for t, visit, column in
                         js('return window.released')]
        if len(set((i, j) for _, i, j in self.released)) != len(self.released):
            raise ValueError('Duplicate finalizer')


def main():
    if sys.platform != 'darwin' or not __debug__ or 'SIDELIT_TEST_VISIBLE' in os.environ:
        raise SystemExit('Requires background Mac test bundles')
    trial.lib = ctypes.CDLL('/usr/lib/libSystem.B.dylib')
    trial.owner = trial.lib.responsibility_get_pid_responsible_for_pid
    fixture = driver.fixtures()
    fixture['reports'] = fixture['reports'][-1:] * 10
    driver.PROBE = observed()
    output = trial.ROOT / 'test-results/scorro-mac' / f'regions-{time.time_ns()}.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    runs = []
    for key in ('SIDELIT_BASE_BINARY', 'SIDELIT_TEST_BINARY'):
        app = Path(os.environ[key]).resolve()
        trace = Regions(app, True, tail=15, track_pages=True)
        try:
            with tempfile.TemporaryDirectory(prefix='scorro-regions-') as folder:
                run = driver.run(app, fixture, 'native', Path(folder).resolve(), trace=trace)
        finally:
            trace.close()
        run.update(regionsMiB=trace.sizes, released=trace.released, columns=owners['COLUMNS'])
        runs.append(trace.attach(run))
        output.write_text(json.dumps(runs, separators=(',', ':')) + '\n')
        print(output.name, run['bundle'], trace.sizes, flush=True)


def outstanding(run, name):
    """Visits whose finalizer has yet to report, at each Home and the tail."""
    column = run['columns'].index(name)
    ends = [s['events']['home'] for s in run['samples']]
    released = {i: t for t, i, j in run['released'] if j == column}
    if any(i < 1 or i > len(ends) for i in released):
        raise ValueError('Invalid visit number')
    return [sum(released.get(i, end + 1) > end for i in range(1, n + 1))
            for n, end in enumerate(ends, 1)] + [len(ends) - len(released)]


def summarize(runs):
    if [r['bundle'][-1] for r in runs] != ['b', 'a']:
        raise ValueError('Incomplete region comparison')
    for run in runs:
        owners['validate'](run)
        print(run['build'], 'WebContent MiB', run['regionsMiB'])
        for name in ('model', 'last', 'fiber', 'earlyObject', 'lateObject'):
            print(name, 'no callback by Home 1–20 and final check', outstanding(run, name))


if __name__ == '__main__':
    if len(sys.argv) == 3 and sys.argv[1] == '--summary':
        summarize(json.loads(Path(sys.argv[2]).read_text()))
    else:
        main()
