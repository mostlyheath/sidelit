"""Large-first background WKWebView. Diagnostics only, separate from the paired benchmark."""
import ctypes
import importlib.util
import json
import os
from pathlib import Path
from statistics import median
import sys
import tempfile
import time

spec = importlib.util.spec_from_file_location('trial', Path(__file__).with_name('mac-trial.py'))
trial = importlib.util.module_from_spec(spec)
spec.loader.exec_module(trial)
driver = trial.driver

# Observe callback times, never store a callback argument, path or document.
OPENING = '''
  const times = {};
  const callbacks = window.__TAURI_INTERNALS__.callbacks;
  const get = callbacks.get;
  callbacks.get = function(id) {
    const callback = get.call(this, id);
    if (!callback) return;
    return function(value) {
      const elapsed = performance.now() - start;
      if (value?.event === "open-requests") times.handoff ??= elapsed;
      if (value?.snapshot?.hash || value instanceof ArrayBuffer) times.file ??= elapsed;
      return callback(value);
    };
  };
  const observer = new MutationObserver(() => {
    const elapsed = performance.now() - start;
    if (document.querySelector(".reading-document")) times.workspace ??= elapsed;
    if (document.querySelector(".scorro-reader")) times.reader ??= elapsed;
    if (document.querySelector(".scorro-page p")) {
      times.paragraph = elapsed;
      observer.disconnect();
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
'''
BRIDGE = '''
  const fetchFile = window.fetch;
  const openCommand = window.__TAURI_INTERNALS__.convertFileSrc("open_document", "ipc");
  window.fetch = function(url, options) {
    if (url !== openCommand) return fetchFile.call(this, url, options);
    window.fetch = fetchFile;
    times.request = performance.now() - start;
    return fetchFile.call(this, url, options).then(response => {
      times.headers = performance.now() - start;
      times.binary = response.headers.get("content-type")?.startsWith("application/octet-stream") ?? false;
      return response;
    });
  };
'''
SCROLL = '''
    for (let i = 0; i < 30; i++) {
      pane.scrollTop += 80;
      await frame();
    }
    if (pane.scrollTop < 2000) throw Error("Scroll stalled");
    pane.scrollTop = 0;
    await frame();
    await frame();
'''
WORKER = '''
  const post = Worker.prototype.postMessage;
  Worker.prototype.postMessage = function(...args) {
    if (args[0]?.proseVersion === 1 || args[0]?.proseVersion === 2) {
      Worker.prototype.postMessage = post;
      times.sent = performance.now() - start;
      this.addEventListener("message", function measure(event) {
        const elapsed = performance.now() - start;
        times.reply ??= elapsed;
        if (event.data?.type === "complete") {
          times.complete = elapsed;
          this.removeEventListener("message", measure);
        }
      });
    }
    return post.apply(this, args);
  };
'''
CSS = {
    'now': '',
    'indexed': '',
    'worker': '',
    'bridge': '',
    'home': '',
    'early': '',
    'middle': '',
    'scroll': '',
    'settled': '',
    'quarter': '.sc-long > .sc-batch:nth-child(4n) { content-visibility:visible!important;contain:content }',
    'half': '.sc-long > .sc-batch:nth-child(even) { content-visibility:visible!important;contain:content }',
    'simple': '.sc-unread :is(p,strong,a){font:inherit!important;letter-spacing:normal!important;text-decoration:none!important}',
    'inline': '.sc-unread :is(strong,a){display:contents!important}',
}
QUERIES = {'early': 'The observatory logged each exposure', 'middle': 'Exposure 640.3.'}

# Keep this read out of the standard two-frame benchmark. Asking for
# geometry on the first frame can itself cause synchronous layout.
INDEXED = '''
  const firstMark = CSS.highlights?.get("scorro-found");
  const firstTarget = firstMark ? [...firstMark][0] : reader.querySelector(".scorro-page .sc-found");
  const firstNode = firstTarget instanceof Range ? firstTarget.startContainer : firstTarget;
  const firstText = firstTarget instanceof Range ? firstTarget.toString() : firstTarget?.textContent;
  if (pane.contains(firstNode) && firstText === query && inPane(firstTarget, pane)) {
    search = performance.now() - findStart;
  } else search = null;
'''


def probe(kind):
    setup = 'const sheet = document.createElement("style"); sheet.textContent = ' + json.dumps(CSS[kind]) + '; document.head.append(sheet);'
    before = SCROLL if kind == 'scroll' else 'await new Promise(r => setTimeout(r, 5000));' if kind == 'settled' else ''
    source = trial.PROBE
    for marker, change in [
        ('const start = performance.now();', setup + 'let search, firstFrame; const start = performance.now();'
         + OPENING + (WORKER if kind == 'worker' else BRIDGE if kind == 'bridge' else '')),
        ('const firstProse =', 'delete callbacks.get; observer.disconnect(); const firstProse ='),
        ('getSelection().removeAllRanges();\n    findStart', before + 'getSelection().removeAllRanges();\n    findStart'),
        ('if (!window.find(query) ||', 'const found = window.find(query); search = performance.now() - findStart; if (!found ||'),
        ('const dispatch = performance.now() - findStart;\n  await frame();',
         'const dispatch = performance.now() - findStart; firstFrame = await frame() - findStart;'
         + (INDEXED if kind == 'indexed' else '')),
        ('return { firstProse,', 'sheet.remove(); return { times, search, firstFrame, firstProse,'),
    ]:
        if source.count(marker) != 1:
            raise ValueError('Review injection points')
        source = source.replace(marker, change)
    return source


def main(mode):
    if sys.platform != 'darwin' or not __debug__ or 'SIDELIT_TEST_VISIBLE' in os.environ:
        raise SystemExit('Needs background macOS test bundles')
    base = Path(os.environ['SIDELIT_BASE_BINARY']).resolve()
    fixture = driver.fixtures()
    if mode == 'styles':
        order = ['now', 'quarter', 'half', 'simple', 'inline']
        sessions = [(base, k) for k in order + order[::-1]]
    elif mode in ('pair', 'indexed', 'worker', 'bridge', 'home'):
        app = Path(os.environ['SIDELIT_TEST_BINARY']).resolve()
        if driver.identify(base) == driver.identify(app):
            raise ValueError('Choose different builds')
        kinds = ['now', 'early', 'middle', 'scroll', 'settled'] if mode == 'pair' else [mode]
        sessions = [(binary, k) for k in kinds
                    for binary in (base, app, app, base)]
        if mode == 'home':
            sessions += [(binary, mode) for binary in (app, base, base, app)]
            trial.lib = ctypes.CDLL('/usr/lib/libSystem.B.dylib')
            trial.owner = trial.lib.responsibility_get_pid_responsible_for_pid
    else:
        raise ValueError('Choose styles, pair, worker, bridge, home or indexed')
    output = trial.ROOT / 'test-results/scorro-mac' / f'stages-{mode}-{time.time_ns()}.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    runs = []
    for binary, kind in sessions:
        driver.PROBE = probe(kind)
        single = dict(fixture, reports=fixture['reports'][-1:], query=QUERIES.get(kind, fixture['query']))
        if mode == 'home':
            before = set(trial.processes(binary))
            at_home = {}

            def measure():
                # Take a single reading before the first CLI invocation.
                at_home.update(trial.sample(binary, before))

        with tempfile.TemporaryDirectory(prefix='scorro-stages-') as folder:
            result = driver.run(binary, single, 'indexed' if kind == 'indexed' else 'native', Path(folder).resolve(),
                                home_ready=measure if mode == 'home' else None)
        if mode == 'home':
            result['homeBytes'] = at_home
            home_footprint(result)
        for sample in result['samples']:
            expected = {'handoff', 'file', 'workspace', 'reader', 'paragraph'}
            if mode == 'worker':
                expected.update(('sent', 'reply', 'complete'))
            if mode == 'bridge':
                expected.update(('request', 'headers', 'binary'))
            if set(sample['times']) != expected:
                raise ValueError('Missing opening stage')
        result['variant'] = kind
        runs.append(result)
        output.write_text(json.dumps(runs, separators=(',', ':')) + '\n')
        print(kind, result['bundle'], [(s['times'], s['firstProse'], s['ready'], s['search'],
                                        s['findThroughFrames']) for s in result['samples']], flush=True)


def footprint(run):
    # Nearest simultaneous reading per visit. Do not sum component maxima.
    rows = run['memory']
    events = [visit['events'] for visit in run['samples']]
    gaps = [b[0] - a[0] for a, b in zip(rows, rows[1:])]
    if (not events or not gaps or min(gaps) <= 0 or any(len(row) != 5 or min(row[1:]) <= 0 for row in rows)
            or rows[0][0] > events[0]['ready'] or rows[-1][0] < events[-1]['home'] + 14800):
        raise ValueError('Missing samples or incomplete tail')
    stages = ['ready', 'close', 'home']
    if run['mode'] != 'read':
        stages[1:1] = ['find', 'visible']
    clocks = {key: [event[key] for event in events] for key in stages}
    for delay in (3, 15):
        clocks[f'+{delay}s'] = [events[-1]['home'] + delay * 1000]
    pairs = {}
    for key, times in clocks.items():
        near = [min(rows, key=lambda row: abs(row[0] - t)) for t in times]
        pairs[key] = [round(median(row[i] for row in near) / 2**20, 1) for i in (1, 2)]
    return dict(peakMiB=round(max(sum(row[1:]) for row in rows) / 2**20, 1),
                medianGapMs=median(gaps), maxGapMs=max(gaps), appAndWebMiB=pairs)


def target(values, limit):
    return dict(n=len(values), median=median(values), worst=max(values),
                misses=[i for i, value in enumerate(values, 1) if value >= limit])


def switching(run):
    """Compare the last reading before each new request with its active peak."""
    rows = run['memory']
    visits = [s['events'] for s in run['samples']]
    before, ages, peaks, after = [], [], [], 0
    for i, event in enumerate(visits):
        if i:
            prior = next(row for row in reversed(rows) if row[0] < event['start'])
            before.append(sum(prior[1:]) / 2**20)
            ages.append(event['start'] - prior[0])
        peak = max((row for row in rows if event['start'] <= row[0] <= event['home']),
                   key=lambda row: sum(row[1:]))
        peaks.append(sum(peak[1:]) / 2**20)
        after += peak[0] >= event['visible']
    return dict(switches=len(before), alreadyAtBudget=sum(m >= 500 for m in before),
                maxAgeMs=max(ages), maxBeforeMiB=round(max(before), 1), peaksFromVisible=after,
                firstPeakMiB=round(peaks[0], 1), medianPeakMiB=round(median(peaks), 1),
                activePeakMiB=round(max(peaks), 1), peakVisit=1 + peaks.index(max(peaks)),
                visitsAtBudget=sum(m >= 500 for m in peaks))


def home_footprint(run):
    samples = run['homeBytes']
    expected = {'sidelit', 'com.apple.WebKit.WebContent', 'com.apple.WebKit.Networking', 'com.apple.WebKit.GPU'}
    if set(samples) != expected or min(samples.values()) <= 0:
        raise ValueError('Incomplete Home footprint')
    return round(sum(samples.values()) / 2**20, 1)


def summarize(records):
    if not records:
        raise ValueError('No sessions')
    if 'memory' not in records[0]:
        first = records[0]['variant']
        if first == 'home':
            order = [('home', arm) for arm in 'baababba']
        elif first in ('worker', 'indexed', 'bridge') or any(r['bundle'].endswith('-a') for r in records):
            kinds = [first] if first in ('worker', 'indexed', 'bridge') else ['now', 'early', 'middle', 'scroll', 'settled']
            order = [(kind, arm) for kind in kinds for arm in 'baab']
        else:
            styles = ['now', 'quarter', 'half', 'simple', 'inline']
            order = [(kind, 'b') for kind in styles + styles[::-1]]
        if [(r['variant'], r['bundle'][-1]) for r in records] != order:
            raise ValueError('Incomplete stage comparison or incorrect bundle order')
    for run in records:
        guard = run['focus']
        if guard['focusStolen'] or guard['visibleWindows'] or not guard['focusSamples']:
            raise ValueError('Invalid window state')
        if 'memory' in run:
            print(run['build'], run['mode'], run.get('preparation', ''), len(run['samples']), footprint(run))
            if run['mode'] == 'native' and len(run['samples']) > 1:
                print('before next request and through Home', switching(run))
            for size in sorted({s['bytes'] for s in run['samples']}):
                visits = [s for s in run['samples'] if s['bytes'] == size]
                print(size, 'firstProse', target([s['firstProse'] for s in visits], 50))
                if run['mode'] == 'native':
                    print(size, 'findThroughFrames', target([s['findThroughFrames'] for s in visits], 200))
        else:
            visits = run['samples']
            if [s['visit'] for s in visits] != ['open', 'reopen']:
                raise ValueError('Missing visit')
            keys = ['handoff', 'file', 'workspace', 'reader', 'paragraph']
            if run['variant'] == 'worker':
                keys += ['sent', 'reply', 'complete']
            if run['variant'] == 'bridge':
                keys += ['request', 'headers', 'binary']
            if run['variant'] == 'home':
                print(run['build'], 'Home MiB', home_footprint(run), 'launch ms', run['launchToDriverHome'])
            print(run['build'], run['variant'], [[s['times'][key] for key in keys] + [s['firstProse'],
                s['ready'], s['findPanel'], s['dispatch'], s['firstFrame'], s['search'], s['findThroughFrames']]
                for s in visits])


if __name__ == '__main__':
    if len(sys.argv) > 2 and sys.argv[1] == '--summary':
        for path in sys.argv[2:]:
            summarize(json.loads(Path(path).read_text()))
    else:
        main(sys.argv[1])
