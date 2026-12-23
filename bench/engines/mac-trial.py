"""One-off experiments for the macOS 27 reader. Keep separate from the paired production timings."""
import ctypes
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
spec = importlib.util.spec_from_file_location('driver', ROOT / 'scripts/scorro-mac.py')
driver = importlib.util.module_from_spec(spec)
spec.loader.exec_module(driver)
PROBE = driver.PROBE


def processes(app):
    records = {}
    for line in subprocess.check_output(['ps', '-axo', 'pid=,comm='], text=True).splitlines():
        pair = line.split(None, 1)
        if len(pair) == 2 and ('/com.apple.WebKit.' in pair[1] or pair[1] == str(app)):
            records[int(pair[0])] = pair[1].rsplit('/', 1)[-1]
    return records


def sample(app, before):
    rows = processes(app)
    ids = {pid for pid, name in rows.items() if name == 'sidelit'}
    if not ids:
        return {}
    owners = {owner(pid) for pid in ids} - {0, -1}
    totals = {}
    for pid, name in rows.items():
        if pid in before or (pid not in ids and owner(pid) not in owners):
            continue
        # macOS sys/resource.h, rusage_info_v0. ri_phys_footprint follows
        # the 16-byte UUID and seven 64-bit counters.
        usage = (ctypes.c_uint64 * 12)()
        if lib.proc_pid_rusage(pid, 0, ctypes.byref(usage)) == 0:
            totals[name] = totals.get(name, 0) + usage[9]
    return totals


def measure(app, fixture, mode, trial=None):
    before = set(processes(app))
    samples = []
    done = threading.Event()
    start = time.monotonic()

    def watch():
        while not done.is_set():
            data = sample(app, before)
            if data:
                samples.append((round(1000 * (time.monotonic() - start)), data))
            done.wait(.08)

    thread = threading.Thread(target=watch)
    thread.start()
    try:
        with tempfile.TemporaryDirectory(prefix='scorro-memory-') as temp:
            record = driver.run(app, fixture, mode, Path(temp).resolve())
    finally:
        done.set()
        thread.join()
    required = {'sidelit', 'com.apple.WebKit.WebContent', 'com.apple.WebKit.GPU', 'com.apple.WebKit.Networking'}
    assert len(samples) >= 2, 'No usable app footprint samples'
    peak = max(samples, key=lambda row: sum(row[1].values()))
    assert required.issubset(peak[1]), 'Incomplete WebKit process attribution'
    result = dict(mode=mode, build=record['build'], focus=record['focus'], sampleCount=len(samples),
                  maxGapMs=max(b[0]-a[0] for a, b in zip(samples, samples[1:])),
                  timeMs=peak[0], componentsBytes=peak[1], peakBytes=sum(peak[1].values()))
    if trial:
        # At this offset from launching the process the first report must
        # be ready and inside the fixed five-second reading interval.
        assert record['samples'][0]['profile']['delay'] >= 5000
        assert record['launchToDriverHome'] + record['samples'][0]['ready'] < 3500
        idle = [sum(values.values()) for t, values in samples if 3500 <= t <= 4700 and required.issubset(values)]
        assert len(idle) >= 4
        result.update(trial=trial, beforeSearchBytes=idle)
    return result


def layout_probe(trial):
    probe = PROBE
    setup = """
    const profile = {trial: TRIAL};
    if (profile.trial === "visible") {
      const css = document.createElement("style");
      css.textContent = ".scorro-page.sc-long > * {content-visibility:visible!important;contain:content}";
      document.head.append(css);
      profile.css = css;
    }
    """.replace('TRIAL', json.dumps(trial))
    prep = """
    const prepStart = performance.now();
    const article = reader.querySelector(".scorro-page");
    const groups = article.querySelectorAll(":scope > .sc-batch");
    profile.groups = groups.length;
    if (profile.trial === "incremental") {
      for (let i = 0; i < groups.length; i++) {
        groups[i].style.contentVisibility = "visible";
        groups[i].style.contain = "content";
        if (i % 8 === 7) await frame();
      }
      await frame();
      profile.prepared = performance.now() - prepStart;
    }
    if (profile.trial === "incremental" || profile.trial === "settled") {
      while (performance.now() - prepStart < 5000) await frame();
    }
    profile.delay = performance.now() - prepStart;
    profile.preparationGap = gap;
    gap = 0;
    """
    assert probe.count('getSelection().removeAllRanges();') == 2
    custom = probe.replace('const start = performance.now();', setup + 'const start = performance.now();')
    custom = custom.replace('getSelection().removeAllRanges();', prep + 'getSelection().removeAllRanges();', 1)
    custom = custom.replace('if (!window.find(query) ||', 'const found = window.find(query); profile.search = performance.now() - findStart; if (!found ||')
    custom = custom.replace('return { firstProse,', 'profile.css?.remove(); delete profile.css; return { profile, firstProse,')
    if not all(part in custom for part in [setup, prep, 'profile.search =', 'delete profile.css;']):
        raise ValueError('Check diagnostic injection points against mac.js')
    return custom


def main(experiment):
    if sys.platform != 'darwin' or not __debug__ or 'SIDELIT_TEST_VISIBLE' in os.environ:
        raise SystemExit('Requires macOS with assertions and background desktop-test bundles')
    if experiment not in ('layout', 'memory', 'preparation'):
        raise SystemExit('Choose layout, memory or preparation')
    if experiment != 'layout':
        # Available on the measured OS. Fail if attribution is unavailable.
        global lib, owner
        lib = ctypes.CDLL('/usr/lib/libSystem.B.dylib')
        owner = lib.responsibility_get_pid_responsible_for_pid
    b = Path(os.environ['SIDELIT_TEST_BINARY']).resolve()
    fixture = driver.fixtures()
    output = ROOT / 'test-results/scorro-mac' / f'{experiment}-{time.time_ns()}.json'
    output.parent.mkdir(exist_ok=True, parents=True)
    if experiment == 'memory':
        a = Path(os.environ['SIDELIT_BASE_BINARY']).resolve()
        if driver.identify(a) == driver.identify(b):
            raise ValueError('Choose two different builds')
        sessions = [(a, 'indexed', None), (b, 'indexed', None), (b, 'native', None), (a, 'native', None)]
    else:
        fixture['reports'] = fixture['reports'][-1:]
        order = ['settled', 'incremental']
        if experiment == 'layout':
            order = ['immediate', *order, 'visible']
        sessions = [(b, 'native', trial) for trial in order + order[::-1]]

    results = []
    for app, mode, trial in sessions:
        if trial:
            driver.PROBE = layout_probe(trial)
        if experiment == 'layout':
            with tempfile.TemporaryDirectory(prefix='scorro-layout-') as temp:
                record = driver.run(app, fixture, mode, Path(temp).resolve())
        else:
            record = measure(app, fixture, mode, trial)
        results.append(record)
        output.write_text(json.dumps(results, indent=2) + '\n')
        print(record['build'], mode, trial, len(results), '/', len(sessions), flush=True)
    print(output)


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) == 2 else None)
