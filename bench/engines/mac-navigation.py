"""Isolate WebKit text search, WebContent peaks and repeated Find edits on generated reports."""
import ctypes
import importlib.util
import json
import os
from pathlib import Path
from statistics import mean, median
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('trial', ROOT / 'bench/engines/mac-trial.py')
trial = importlib.util.module_from_spec(spec)
spec.loader.exec_module(trial)
driver = trial.driver

# Diagnostic overrides only. Some deliberately change wrapping or fonts.
CSS = {
    'base': '',
    'early': '',
    'middle': '',
    'nowrap': '.sc-unread p{white-space:nowrap!important;overflow:clip!important}',
    'speed': '.sc-unread p{font-variant-ligatures:none!important;text-rendering:optimizeSpeed!important}',
    'normal': '.sc-unread p{overflow-wrap:normal!important}',
    'contain': '.sc-unread p{contain:layout style!important}',
    'serif': '.sc-unread p{font-family:serif!important}',
    'balance': '.sc-unread :is(h1,h2,h3){text-wrap:wrap!important}',
    'margin': '.sc-unread{overflow-clip-margin:0!important;overflow-anchor:none!important}',
    'stable': '.sc-unread p{text-wrap:stable!important}',
    'wrap': '.scorro-page p{text-wrap:wrap!important}',
    'pretty': '.scorro-page p{text-wrap:pretty!important}',
}
QUERIES = {'early': 'The observatory logged each exposure', 'middle': 'Exposure 640.3.'}

# Keep the toolbar, initial search, Back and scroll checks. Each subsequent
# query is unique in the document. Alternate edits in place with distant jumps.
EDITS = """
  const edits = [];
  const input = reader.querySelector(".sc-find input");
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  const middle = "Exposure 640.3.";
  for (let i = 0; i < 4; i++) {
    for (const value of [query.slice(0, -1), query, middle, middle.slice(0, -1), middle, query]) {
      const startEdit = performance.now();
      set.call(input, value);
      input.dispatchEvent(new Event("input", {bubbles: true}));
      const dispatch = performance.now() - startEdit;
      const first = await frame() - startEdit;
      await frame();
      const mark = CSS.highlights?.get("scorro-found");
      const range = mark && [...mark][0];
      if (!range || range.toString() !== value || !pane.contains(range.startContainer) || !inPane(range, pane) ||
          reader.querySelector('.sc-find [role="status"]')?.textContent !== "1 / 1") {
        throw Error("Missing or offscreen edited match");
      }
      edits.push({dispatch, first, verified: performance.now() - startEdit});
    }
  }
"""


def probe(kind, cadence=False):
    if kind == 'edits':
        replacements = [
            ('const findGap = gap;', 'const findGap = gap;' + EDITS),
            ('return { firstProse,', 'return { edits, firstProse,'),
        ]
    else:
        setup = """
    const sheet = document.createElement("style");
    sheet.textContent = STYLE;
    document.head.append(sheet);
    """
        replacements = [
            ('const start = performance.now();', setup.replace('STYLE', json.dumps(CSS[kind])) + 'let search; const start = performance.now();'),
            ('if (!window.find(query) ||', 'const found = window.find(query); search = performance.now() - findStart; if (!found ||'),
            ('return { firstProse,', 'sheet.remove(); return { search, firstProse,'),
        ]
    if cadence:
        # Hold the verified result until a common deadline so the faster
        # search cannot start the next visit earlier. No preparation.
        replacements.append(('const findGap = gap;', '''const findGap = gap;
  if (findThroughFrames >= 800) throw Error("Search exceeded hold interval");
  while (performance.now() - findStart < 800) await frame();'''))
    source = trial.PROBE
    for marker, replacement in replacements:
        if source.count(marker) != 1:
            raise ValueError('Review diagnostic insertion points against mac.js')
        source = source.replace(marker, replacement)
    return source


def summarize(folder):
    def read(name, count):
        runs = json.loads((folder / (name + '.json')).read_text())
        if len(runs) != count or any(r['focus']['focusStolen'] or r['focus']['visibleWindows'] or
                                     not r['focus']['focusSamples'] for r in runs):
            raise ValueError(f'Incomplete or foreground run in {name}')
        return runs

    for run in read('floor', 12):
        print(run['variant'], [(s['search'], s['findThroughFrames']) for s in run['samples']])
    for name, count in [('allocation', 6), ('cadence', 6), ('rapid', 8)]:
        runs = read(name, count)
        key = 'build' if name == 'rapid' else 'variant'
        for role in sorted({r[key] for r in runs}):
            group = [r['visits'] for r in runs if r[key] == role]
            if any(len(visits) != 6 for visits in group):
                raise ValueError('Missing visits')
            print(name, role, 'large peak MiB',
                  [round(median(v[i]['peakBytes'] for v in group) / 2**20, 1) for i in (4, 5)])
    runs = read('edits', 4)
    for role in ('b', 'a'):
        samples = [s for r in runs if r['bundle'].endswith('-' + role) for s in r['samples']]
        if len(samples) != 4 or any(len(s['edits']) != 24 for s in samples):
            raise ValueError('Missing edits')
        for jump in (False, True):
            # In each group of three edits, only the last changes location.
            rows = [e for s in samples for i, e in enumerate(s['edits']) if (i % 3 == 2) == jump]
            print(role, 'jump' if jump else 'same', len(rows), 'mean dispatch', round(mean(e['dispatch'] for e in rows), 2),
                  'median dispatch, frame, verified', [median(e[k] for e in rows) for k in ('dispatch', 'first', 'verified')])


def main(mode):
    if sys.platform != 'darwin' or not __debug__ or 'SIDELIT_TEST_VISIBLE' in os.environ:
        raise SystemExit('Needs a background desktop-test bundle on macOS')
    fixture = driver.fixtures()
    base = Path(os.environ['SIDELIT_BASE_BINARY']).resolve()
    if mode == 'floor':
        sessions = [(base, k) for k in CSS if k not in ('wrap', 'pretty')] + [(base, 'base')]
    elif mode in ('allocation', 'cadence'):
        trial.lib = ctypes.CDLL('/usr/lib/libSystem.B.dylib')
        trial.owner = trial.lib.responsibility_get_pid_responsible_for_pid
        sessions = [(base, k) for k in ('base', 'pretty', 'wrap', 'wrap', 'pretty', 'base')]
    elif mode == 'edits':
        app = Path(os.environ['SIDELIT_TEST_BINARY']).resolve()
        if driver.identify(app) == driver.identify(base):
            raise ValueError('Choose two different builds')
        sessions = [(binary, 'edits') for binary in (base, app, app, base)]
    else:
        raise SystemExit('Choose floor, allocation, cadence or edits')
    out = ROOT / 'test-results/scorro-mac' / f'{mode}-{time.time_ns()}.json'
    out.parent.mkdir(parents=True, exist_ok=True)
    runs = []
    for app, kind in sessions:
        driver.PROBE = probe(kind, mode == 'cadence')
        if mode in ('allocation', 'cadence'):
            record = trial.measure(app, fixture, 'native', rapid=True)
            if mode == 'cadence':
                record['holdUntilMs'] = 800
        else:
            single = dict(fixture, reports=fixture['reports'][-1:], query=QUERIES.get(kind, fixture['query']))
            with tempfile.TemporaryDirectory(prefix='scorro-nav-') as folder:
                record = driver.run(app, single, 'indexed' if mode == 'edits' else 'native', Path(folder).resolve())
        record['variant'] = kind
        runs.append(record)
        out.write_text(json.dumps(runs, indent=2) + '\n')
        print(kind, record['build'], len(runs), '/', len(sessions), flush=True)
    print(out.name, flush=True)


if __name__ == '__main__':
    if len(sys.argv) == 3 and sys.argv[1] == '--summary':
        summarize(Path(sys.argv[2]))
    else:
        main(sys.argv[1] if len(sys.argv) == 2 else None)
