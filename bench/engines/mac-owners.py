"""Weak references in disposable Mac profiles only. Never retain or return the document."""
import ctypes
import importlib.util
import json
import os
from pathlib import Path
from statistics import median
import sys
import tempfile
import time

spec = importlib.util.spec_from_file_location('life', Path(__file__).with_name('mac-lifetime.py'))
life = importlib.util.module_from_spec(spec)
spec.loader.exec_module(life)
trial, driver = life.trial, life.driver

COLUMNS = ['page', 'first', 'middle', 'last', 'reader', 'fiber', 'model', 'root',
           'earlyObject', 'earlyDiv', 'lateObject', 'lateDiv']

TRACK = '''
  const page = reader.querySelector(".scorro-page");
  if (!page.lastElementChild.classList.contains("sc-batch")) throw Error("Missing groups");
  // As in the editor smoke tests, inspect the existing React tree in WebDriver.
  // A changed hook layout must fail the experiment rather than count as release.
  let fiber = reader[Object.keys(reader).find(k => k.startsWith("__reactFiber$"))];
  let model;
  for (; fiber; fiber = fiber.return) {
    for (let hook = fiber.memoizedState; hook; hook = hook.next) {
      const state = hook.memoizedState;
      if (state?.stage === "ready" && state.doc?.root?.children) {
        model = state.doc;
        break;
      }
    }
    if (model) break;
  }
  if (!model) throw Error("Missing complete model");
  (window.closedPages ??= []).push([
    page, page.firstElementChild, page.children[Math.floor(page.childElementCount / 2)],
    page.lastElementChild, reader, fiber, model, model.root,
    earlyObject, earlyDiv, {}, document.createElement("div")
  ].map(value => new WeakRef(value)));
'''


DISPOSE = '''
  const strategy = STRATEGY;
  const last = page.lastElementChild;
  const timings = window.teardown ??= [];
  const observer = new MutationObserver(records => {
    observer.disconnect();
    const start = performance.now();
    const removed = records.flatMap(r => Array.from(r.removedNodes));
    if (!removed.includes(last) || removed.some(el => el.isConnected)) {
      timings.push(null);
      return;
    }
    for (const el of removed) {
      if (!el.classList?.contains("sc-batch")) continue;
      if (strategy === "paragraphs") {
        for (const block of el.children) if (block.tagName === "P") block.replaceChildren();
      }
      if (strategy !== "untouched") el.replaceChildren();
    }
    timings.push(performance.now() - start);
  });
  observer.observe(page, {childList: true});
'''


HOLD = '''
  // Memory comparison only. The result has already passed visibility checks.
  const deadline = ready + start + 400;
  if (performance.now() >= deadline) throw Error("Missed return deadline");
  while (performance.now() < deadline) await frame();
  const returnedAt = performance.now() - (ready + start);
'''


def probe(mode, strategy=None, matched=False):
    source = life.probe()
    # Hold the early controls across loading and drawing. The late pair may
    # still be young when a generational collector next runs.
    start = '  const wall = Date.now();'
    if source.count(start) != 1 or source.count('  return { wall,') != 1:
        raise ValueError('Check injection points')
    source = source.replace(start, '  const earlyObject = {}, earlyDiv = document.createElement("div");\n' + start)
    # Stop at the normal return check. Secondary keyboard timings are unrelated.
    source = source[:source.index('  if (mode === "indexed") {\n    // Leave')] + source[source.index('  const classes ='):]
    if mode == 'read':
        # Read without Find. Keep the same scroll test, with a short dwell
        # after readiness. No search times are recorded for this workload.
        source = (source[:source.index('  const panels =')] +
                  '  await new Promise(resolve => setTimeout(resolve, 220));\n' +
                  source[source.index('  gap = 0;\n  for (let i = 0; i < 30;'):])
        # The first inter-frame gap includes the dwell. Never report it as a
        # scroll measurement. Keep the same 30 frames and displacement checks.
        source = source[:source.index('  return { wall,')] + '  return { wall, firstProse, ready, openingGap, layout };\n}'
    elif mode not in ('indexed', 'native'):
        raise ValueError('Unknown workload')
    if matched:
        marker = '  const findGap = gap;'
        if source.count(marker) != 1:
            raise ValueError('Missing verified Find')
        source = source.replace(marker, marker + HOLD).replace('return { wall,', 'return { wall, returnedAt,')
    extra = ''
    if strategy:
        if strategy not in ('untouched', 'groups', 'paragraphs'):
            raise ValueError('Unknown teardown')
        extra = DISPOSE.replace('STRATEGY', json.dumps(strategy))
    return source.replace('  return { wall,', TRACK + extra + '  return { wall,')


class OwnerTrace(life.Trace):
    def finish(self, js):
        super().finish(js)
        self.teardown = js('return window.teardown ?? []')


def layout_probe(prepare):
    # The same packaged build, handoff and document representation. Observe
    # both arms until drawing starts, then leave the rest of the visit alone.
    start = '''
  let observed = false;
  const watch = new MutationObserver(() => {
    const page = document.querySelector(".sc-partial-layout");
    if (!page) return;
    watch.disconnect();
    observed = true;
    if (!PREPARE) page.classList.remove("sc-partial-layout");
  });
  watch.observe(document.body, {subtree:true, attributes:true, attributeFilter:["class"]});
'''
    source = probe('native')
    return source.replace('  const wall =', start.replace('PREPARE', json.dumps(prepare)) + '  const wall =').replace(
        '  return { wall,', '  if (!observed) throw Error("No partial layout");\n  return { wall,')


def validate(run):
    visits = run['samples']
    focus = run['focus']
    if (not focus['focusSamples'] or focus['focusStolen'] or focus['visibleWindows'] or
            len(visits) != 20 or not run['recovery'] or run['columns'] != COLUMNS or
            len(run['reachable']) != 2):
        raise ValueError('Incomplete session or invalid attribution')
    for (t, checks), delay in zip(run['reachable'], (3000, 15000)):
        if (t - visits[-1]['events']['home'] < delay or len(checks) != len(visits) or
                any(len(check) != len(COLUMNS) or check[0] not in (None, 0) or
                    not all(isinstance(flag, bool) for flag in check[1:]) for check in checks)):
            raise ValueError('Invalid observation of a closed page')
    searching = run['mode'] in ('native', 'indexed')
    if (not searching and run['mode'] != 'read') or any(
            ('findThroughFrames' in visit) != searching for visit in visits):
        raise ValueError('Inconsistent search timings')
    if 'strategy' in run and (len(run['teardown']) != len(visits) or None in run['teardown']):
        raise ValueError('Incomplete teardown')


def summarize(run):
    validate(run)
    visits = run['samples']
    rows = run['memory']
    peaks = life.visit_peaks(rows, [s['events'] for s in visits])
    print(run['build'], run['mode'], 'visit peaks median/max MiB',
          round(median(sum(p[1:]) for p in peaks)/2**20, 1), round(max(sum(p[1:]) for p in peaks)/2**20, 1),
          'final total/web', round(sum(rows[-1][1:])/2**20, 1), round(rows[-1][2]/2**20, 1))
    for t, checks in run['reachable']:
        page, *others = zip(*checks)
        print(t - visits[-1]['events']['home'], sum(n is not None for n in page), *map(sum, others))
    late = [dict(zip(COLUMNS, check)) for check in run['reachable'][-1][1]]
    groups = [c for c in late if c['first'] and c['middle'] and c['last']]
    print('first, middle and last / with both early / with both late controls',
          len(groups), sum(c['earlyObject'] and c['earlyDiv'] for c in groups),
          sum(c['lateObject'] and c['lateDiv'] for c in groups))
    if 'strategy' in run:
        print(run['strategy'], 'teardown median/max ms', median(run['teardown']), max(run['teardown']))
    if 'returnedAt' in visits[0]:
        delays = [s['returnedAt'] for s in visits]
        print('return from ready min/max ms', min(delays), max(delays))


def main(modes):
    if sys.platform != 'darwin' or not __debug__ or 'SIDELIT_TEST_VISIBLE' in os.environ:
        raise SystemExit('Requires a macOS background desktop-test bundle')
    trial.lib = ctypes.CDLL('/usr/lib/libSystem.B.dylib')
    trial.owner = trial.lib.responsibility_get_pid_responsible_for_pid
    fixture = driver.fixtures()
    fixture['reports'] = [fixture['reports'][-1]] * 10
    app = Path(os.environ['SIDELIT_TEST_BINARY']).resolve()
    output = trial.ROOT / 'test-results/scorro-mac' / f'owners-{time.time_ns()}.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    runs = []
    if modes == ['teardown']:
        order = ['untouched', 'groups', 'paragraphs']
        modes = order + order[::-1]
    matched = modes == ['matched']
    if matched:
        modes = ['indexed', 'native', 'native', 'indexed']
    layout = modes == ['layout']
    if layout:
        modes = ['auto', 'partial', 'partial', 'auto']
    for kind in modes or ['native', 'read', 'indexed', 'indexed', 'read', 'native']:
        strategy = kind if kind in ('untouched', 'groups', 'paragraphs') else None
        mode = 'native' if strategy or layout else kind
        driver.PROBE = layout_probe(kind == 'partial') if layout else probe(mode, strategy, matched)
        trace = OwnerTrace(app, True, tail=15, track_pages=True)
        try:
            with tempfile.TemporaryDirectory(prefix='scorro-owners-') as folder:
                result = driver.run(app, fixture, mode, Path(folder).resolve(), trace=trace)
        finally:
            trace.close()
        result['columns'] = COLUMNS
        if layout:
            result['preparation'] = kind
        if strategy:
            result.update(strategy=strategy, teardown=trace.teardown)
        runs.append(trace.attach(result))
        summarize(result)
        output.write_text(json.dumps(runs, separators=(',', ':')) + '\n')
        print(output.name, flush=True)


if __name__ == '__main__':
    if len(sys.argv) > 2 and sys.argv[1] == '--summary':
        print('ms after Home', *COLUMNS)
        for name in sys.argv[2:]:
            for record in json.loads(Path(name).read_text()):
                summarize(record)
    else:
        main(sys.argv[1:])
