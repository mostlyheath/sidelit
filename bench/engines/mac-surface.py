"""Disposable surface experiments. The slots variant cannot support full native Find."""
import ctypes
import json
import os
from pathlib import Path
import runpy
from statistics import median
import sys
import tempfile
import time

life = runpy.run_path(str(Path(__file__).with_name('mac-lifetime.py')))
trial, driver = life['trial'], life['driver']

# Stop before the optional warm-panel checks. Keep the same highlight, return,
# scroll and second return checks. Never use a timer as a readiness signal.
CHECK = '''
  const page = reader.querySelector(".scorro-page");
  const pending = page.querySelectorAll("[data-pending]").length;
  const mounted = page.querySelectorAll("[data-block]").length;
  const links = page.querySelectorAll("a").length;
  if (variant === "slots") {
    if (!pending || mounted >= 512 || reader.dataset.state !== "drawing") throw Error("Missing slots");
  } else if (pending || mounted < 512 || (variant === "text") !== (links < 100)) {
    throw Error("Unexpected full surface");
  }
'''


def probe(variant, mode, negative=False):
    if variant not in ('full', 'slots', 'text') or mode not in ('indexed', 'native', 'read'):
        raise ValueError('Unknown surface or mode')
    if (variant == 'slots' and mode == 'native') or (negative and (variant, mode) != ('slots', 'indexed')):
        raise ValueError('Native search requires the full document')
    source = life['probe']()
    source = source[:source.index('  if (mode === "indexed") {\n    // Leave')] + source[source.index('  const classes ='):]
    source = source.replace('  const wall =', '  const variant = ' + json.dumps(variant) +
                            '; document.documentElement.dataset.surface = variant;\n  const wall =')
    if variant == 'slots':
        source = source.replace('while (reader.dataset.state !== "ready")',
                                'while (reader.dataset.state !== "drawing" || !reader.querySelector("[data-pending]"))')
    if negative:
        # Separate functional check, never included in the timing comparison.
        source = source.replace('  const panels =', '''
  getSelection().removeAllRanges();
  if (window.find(query)) throw Error("Expected absent offscreen text");
  const panels =''')
    if mode == 'read':
        source = (source[:source.index('  const panels =')] +
                  source[source.index('  gap = 0;\n  for (let i = 0; i < 30;'):])
        source = source[:source.index('  return { wall,')] + '  return { wall, firstProse, ready, openingGap, scrollGap, layout };\n}'
    return source.replace('  return { wall,', CHECK + '  return { pending, mounted, links, wall,')


def summarize(runs):
    """Report one process at a time. Partial surfaces never report full readiness."""
    if len(runs) != 4:
        raise ValueError('Expected four sessions')
    mode = runs[0]['mode']
    if mode not in ('read', 'native', 'indexed'):
        raise ValueError('Unknown workload')
    slots = all(r['variant'] == 'slots' for r in runs)
    paired = slots and any(r.get('snapshot') for r in runs)
    isolate = slots and not paired
    experiment = 'text' if mode == 'native' else 'slots'
    stages = runpy.run_path(str(Path(__file__).with_name('mac-stages.py')))
    first = runs[0]['samples'][0]
    if paired:
        if (mode != 'indexed' or runs[0]['build'] == runs[1]['build'] or
                runs[0]['bundle'] != 'app.sidelit.scorro-a' or runs[1]['bundle'] != 'app.sidelit.scorro-b'):
            raise ValueError('Expected the two slot builds')
    elif isolate:
        if mode != 'indexed' or runs[0]['bundle'] != 'app.sidelit.scorro-a':
            raise ValueError('Expected the isolated slot experiment')
    elif (runs[0]['build'] == runs[1]['build'] or runs[0]['bundle'] != 'app.sidelit.scorro-b'
            or runs[1]['bundle'] != 'app.sidelit.scorro-a'):
        raise ValueError('Expected distinct builds')
    report = []
    for run, arm in zip(runs, (0, 1, 1, 0)):
        variant = experiment if arm or slots else 'full'
        recovery = not (isolate and arm)
        profile = runs[0] if isolate else runs[arm]
        focus = run['focus']
        visits = run['samples']
        if (run['variant'] != variant or run['build'] != profile['build']
                or run['bundle'] != profile['bundle'] or run['negative']
                or run.get('snapshot', False) != bool(paired and arm)
                or run['environment'] != runs[0]['environment'] or run['mode'] != mode
                or run['recovery'] != recovery or bool(run['writes']) != recovery or not focus['focusSamples']
                or focus['visibleWindows'] or focus['focusStolen'] or len(visits) != (40 if slots else 20)):
            raise ValueError('Mismatched conditions, incomplete session or functional check')
        for i, visit in enumerate(visits):
            if (visit['visit'] != ('reopen' if i % 2 else 'open') or visit['bytes'] != first['bytes']
                    or visit['sha256'] != first['sha256'] or (visit['pending'] > 0) != (variant == 'slots')
                    or visit['mounted'] <= 0
                    or (visit['mounted'] < 512) != (variant == 'slots')
                    or (variant != 'slots' and visit['mounted'] != first['mounted'])
                    or (mode != 'read') != ('findThroughFrames' in visit)):
                raise ValueError('Wrong fixture, surface or workload')
        summary = stages['footprint'](run)
        if variant == 'slots':
            pairs = summary['appAndWebMiB']
            pairs['navigable'] = pairs.pop('ready')
        # Include only request through Home in per-visit maxima, also for read-only sessions.
        rows = run['memory']
        peaks = [max(sum(row[1:]) for row in rows if s['events']['start'] <= row[0] <= s['events']['home'])
                 for s in visits]
        summary.update(variant=variant, mode=mode, recovery=recovery, snapshot=bool(paired and arm),
                       firstPeakMiB=round(peaks[0]/2**20, 1),
                       medianPeakMiB=round(median(peaks)/2**20, 1), over=sum(x >= 500 * 2**20 for x in peaks),
                       firstProse=stages['target']([s['firstProse'] for s in visits], 50))
        for key in ('ready', 'scrollGap', 'openingGap', 'findPanel', 'dispatch', 'findThroughFrames'):
            if visits[0].get(key) is not None:
                values = [s[key] for s in visits]
                label = 'navigable' if key == 'ready' and variant == 'slots' else key
                summary[label] = [median(values), max(values)]
        if mode == 'native':
            summary['native'] = stages['target']([s['findThroughFrames'] for s in visits], 200)
        if mode != 'read':
            hits, sampled, age = life['before_find'](run)
            summary.update(beforeFind=[hits, sampled, age])
        report.append(summary)
    return report


def verify_snapshot(base, app, fixture):
    # Keep the fetch observer and byte-for-byte verification out of timed sessions.
    checkpoint = runpy.run_path(str(Path(__file__).with_name('mac-checkpoint.py')))
    source = probe('slots', 'indexed')
    marker = '  return { pending,'
    if source.count(marker) != 1:
        raise ValueError('Review checkpoint probe')
    driver.PROBE = checkpoint['WATCH'] + source.replace(marker, '  window.fetch = send; return { writes, pending,')
    one = dict(fixture, reports=fixture['reports'][-1:])
    results = []
    for binary in (base, app):
        with tempfile.TemporaryDirectory(prefix='scorro-check-') as folder:
            path = Path(folder).resolve()
            trace = checkpoint['Check'](path, one['reports'][0].encode())
            run = driver.run(binary, one, 'indexed', path, trace=trace)
        for sample in run['samples']:
            saves = [w for w in sample['writes'] if w['compact'] or w['units'] > 100000]
            if len(saves) != 1 or saves[0]['compact'] != (binary == app):
                raise RuntimeError('Unexpected opening transport')
        results.append(run)
    return results


def main(workload):
    if sys.platform != 'darwin' or not __debug__ or 'SIDELIT_TEST_VISIBLE' in os.environ:
        raise SystemExit('Needs isolated background desktop-test bundles on Mac')
    trial.lib = ctypes.CDLL('/usr/lib/libSystem.B.dylib')
    trial.owner = trial.lib.responsibility_get_pid_responsible_for_pid
    base = Path(os.environ['SIDELIT_BASE_BINARY']).resolve()
    app = Path(os.environ['SIDELIT_TEST_BINARY']).resolve()
    if driver.identify(base) == driver.identify(app):
        raise ValueError('Choose different builds')
    fixture = driver.fixtures()
    if workload == 'check':
        sessions = [('slots', 'indexed'), ('text', 'native'), ('full', 'indexed')]
    elif workload in ('recovery', 'snapshot'):
        sessions = [('slots', 'indexed')] * 4
    elif workload in ('read', 'indexed', 'native'):
        experiment = 'text' if workload == 'native' else 'slots'
        sessions = [(variant, workload) for variant in ('full', experiment, experiment, 'full')]
    else:
        raise ValueError('Choose check, read, indexed, native, recovery or snapshot')
    fixture['reports'] = fixture['reports'][-1:] * {'check': 1, 'recovery': 20, 'snapshot': 20}.get(workload, 10)
    output = trial.ROOT / 'test-results/scorro-mac' / f'surface-{workload}-{time.time_ns()}.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    if workload == 'snapshot':
        checks = verify_snapshot(base, app, fixture)
        check = output.with_name(output.name.replace('snapshot-', 'verified-'))
        check.write_text(json.dumps(checks, separators=(',', ':')) + '\n')
        print(check.name, 'checkpoints verified', flush=True)
    runs = []
    for index, (variant, mode) in enumerate(sessions):
        binary = base if variant == 'full' else app
        if workload == 'snapshot':
            binary = base if index in (0, 3) else app
        negative = workload == 'check' and variant == 'slots'
        driver.PROBE = probe(variant, mode, negative)
        enabled = workload != 'recovery' or index in (0, 3)
        trace = life['Trace'](binary, enabled, tail=3 if workload == 'check' else 15)
        try:
            with tempfile.TemporaryDirectory(prefix='scorro-surface-') as folder:
                run = driver.run(binary, fixture, mode, Path(folder).resolve(), trace=trace)
        finally:
            trace.close()
        run.update(variant=variant, negative=negative)
        if workload == 'snapshot':
            run['snapshot'] = binary == app
        runs.append(trace.attach(run))
        output.write_text(json.dumps(runs, separators=(',', ':')) + '\n')
        print(output.name, variant, mode, 'blocks', run['samples'][0]['mounted'],
              'peak', round(max(sum(row[1:]) for row in run['memory']) / 2**20, 1), flush=True)


if __name__ == '__main__':
    if len(sys.argv) == 3 and sys.argv[1] == '--summary':
        for result in summarize(json.loads(Path(sys.argv[2]).read_text())):
            print(json.dumps(result))
    else:
        main(sys.argv[1])
