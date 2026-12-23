"""Separate WKWebView diagnostics for paragraph wrapping. Uses only generated reports."""
import json
import os
from pathlib import Path
import runpy
from statistics import median
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[2]
trial = runpy.run_path(str(ROOT / 'bench/engines/mac-trial.py'))
driver = trial['driver']
CSS = {
    'base': '',
    'early': '',
    'wrap': '.scorro-page p{text-wrap:wrap!important}',
    'auto': '.scorro-page{font-kerning:auto!important}',
    'both': '.scorro-page{font-kerning:auto!important}.scorro-page p{text-wrap:wrap!important}',
    'balance': '.scorro-page :is(h1,h2,h3){text-wrap:wrap!important}',
    'normal': '.scorro-page p{overflow-wrap:normal!important}',
    'paragraph': '.scorro-page p{contain:layout!important}',
    'break': '.scorro-page p{overflow-wrap:break-word!important}',
    'nowrap': '.scorro-page p{text-wrap:nowrap!important}',
}
SETUP = """
    const style = document.createElement("style");
    style.textContent = STYLE;
    document.head.append(style);
"""
SAMPLE = """
    const article = reader.querySelector(".scorro-page");
    const probe = Array.from(article.querySelectorAll("p")).find(el => el.querySelector("strong"));
    const range = document.createRange();
    range.selectNodeContents(probe);
    const lines = Array.from(range.getClientRects(), x => [x.x, x.width, x.y - probe.getBoundingClientRect().top]);
    const stats = {lines, height:probe.getBoundingClientRect().height, weight:getComputedStyle(probe).fontWeight};
    style.remove();
"""
CHECK = """
    const article = reader.querySelector(".scorro-page");
    const groups = [...article.querySelectorAll(":scope > .sc-batch")];
    const pending = () => article.querySelectorAll(".sc-unread").length;
    const stats = {groups:groups.length, before:pending(), checked:0, wrong:0, misses:0, errors};
    if (!groups.length) throw Error("Missing groups");
    // Jump straight into an untouched group on every step. Check the first
    // animation callback, including any other groups in the viewport.
    for (const index of [0, 1].flatMap(parity => groups.map((g,i) => i).filter(i => i%2 === parity))) {
      const group = groups[index];
      group.scrollIntoView({block:"start"});
      await frame();
      const box = pane.getBoundingClientRect();
      const bounds = group.getBoundingClientRect();
      if (bounds.top >= box.bottom || bounds.bottom <= box.top) stats.misses++;
      for (const row of groups.slice(Math.max(0, index-2), index+3)) {
        const rect = row.getBoundingClientRect();
        if (rect.top >= box.bottom || rect.bottom <= box.top) continue;
        for (const p of row.querySelectorAll("p")) {
          stats.checked++;
          if (getComputedStyle(p).textWrapStyle !== "pretty") stats.wrong++;
        }
      }
    }
    await frame();
    stats.remaining = pending();
    // Hash fragment widths in source order. A different choice of line
    // breaks can preserve a paragraph's height.
    const range = document.createRange();
    const geometry = [];
    for (const p of article.querySelectorAll("p")) {
      range.selectNodeContents(p);
      geometry.push(Array.from(range.getClientRects(), rect => Math.round(rect.width * 64)));
    }
    stats.paragraphs = geometry.length;
    const bytes = new TextEncoder().encode(JSON.stringify(geometry));
    stats.widths = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
                              n => n.toString(16).padStart(2, "0")).join("");
    window.removeEventListener("error", recordError);
    stats.errors = errors;
"""


def probe(kind):
    source = trial['PROBE']
    if kind in CSS:
        setup = SETUP.replace('STYLE', json.dumps(CSS[kind]))
        details = SAMPLE
    else:
        setup = """let errors = 0;
          const recordError = () => { errors++; };
          window.addEventListener("error", recordError);
        """
        details = CHECK
    for marker, replacement in [
        ('const start = performance.now();', setup + 'let search; const start = performance.now();'),
        ('if (!window.find(query) ||', 'const found = window.find(query); search = performance.now() - findStart; if (!found ||'),
        ('return { firstProse,', details + 'return { search, stats, firstProse,'),
    ]:
        if source.count(marker) != 1:
            raise ValueError('Review diagnostic insertion points against mac.js')
        source = source.replace(marker, replacement)
    return source


def summary(paths):
    """Compare complete B/A/A/B trials without needing the test machine."""
    by_role = {'b': [], 'a': []}
    reference = None
    for path in paths:
        data = json.loads(Path(path).read_text())
        runs = data['runs']
        if not data['complete'] or len(runs) != 8:
            raise ValueError('Incomplete paired comparison')
        for i, (run, role) in enumerate(zip(runs, 'baabbaab')):
            focus = run['focus']
            if (run['bundle'] != 'app.sidelit.scorro-' + role or
                    run['mode'] != ('indexed' if i < 4 else 'native') or
                    not focus['focusSamples'] or focus['focusStolen'] or focus['visibleWindows']):
                raise ValueError('Unexpected run order or window state')
            identity = (data['os'], data['cpu'], data['ram'], run['environment'],
                        [(v['bytes'], v['visit'], v['sha256']) for v in run['samples']])
            if reference is None:
                reference = identity
            if reference != identity or len(run['samples']) != 6:
                raise ValueError('Mismatched environment or reports')
            by_role[role].append(run)
    print('bytes visit bundle firstProse ready indexed native maxOpeningGap maxScrollGap')
    for i, (size, visit, _) in enumerate(reference[-1]):
        for role, runs in by_role.items():
            samples = [r['samples'][i] for r in runs]
            indexed = [v['findPanel'] + v['findThroughFrames'] for v in samples if v['findPanel'] is not None]
            native = [v['findThroughFrames'] for v in samples if v['findPanel'] is None]
            if len(indexed) != len(native):
                raise ValueError('Missing Find measurements')
            print(size, visit, role, median(v['firstProse'] for v in samples), median(v['ready'] for v in samples),
                  median(indexed), median(native), max(v['openingGap'] for v in samples),
                  max(v['scrollGap'] for v in samples))


def main(mode):
    if sys.platform != 'darwin' or not __debug__ or 'SIDELIT_TEST_VISIBLE' in os.environ:
        raise SystemExit('Requires a background macOS desktop-test build with assertions enabled')
    base = Path(os.environ['SIDELIT_BASE_BINARY']).resolve()
    fixture = driver.fixtures()
    fixture['reports'] = fixture['reports'][-1:]
    if mode == 'css':
        sessions = [(base, kind) for kind in [*CSS, 'base']]
    elif mode == 'geometry':
        app = Path(os.environ['SIDELIT_TEST_BINARY']).resolve()
        if driver.identify(app) == driver.identify(base):
            raise ValueError('Choose two different builds')
        sessions = [(base, mode), (app, mode)]
    else:
        raise SystemExit('Choose css or geometry')
    out = ROOT / 'test-results/scorro-mac' / f'{mode}-{time.time_ns()}.json'
    out.parent.mkdir(exist_ok=True, parents=True)
    runs = []
    for app, kind in sessions:
        driver.PROBE = probe(kind)
        with tempfile.TemporaryDirectory(prefix='scorro-layout-') as folder:
            query = {'early':'The observatory logged each exposure', 'geometry':'Exposure 705.4.'}.get(kind, fixture['query'])
            record = driver.run(app, dict(fixture, query=query), 'native', Path(folder).resolve())
        record['variant'] = kind
        runs.append(record)
        out.write_text(json.dumps(runs, indent=2) + '\n')
        for visit in record['samples']:
            print(kind, record['build'], visit['findThroughFrames'], visit['stats'] if mode == 'geometry' else '', flush=True)
    print(out.name, flush=True)
    if mode == 'geometry':
        samples = [s['stats'] for r in runs for s in r['samples']]
        assert all(s['checked'] and not (s['remaining'] or s['errors'] or s['wrong'] or s['misses']) for s in samples)
        assert len({s['widths'] for s in samples}) == 1


if __name__ == '__main__':
    if len(sys.argv) > 2 and sys.argv[1] == '--summary':
        summary(sys.argv[2:])
    else:
        main(sys.argv[1] if len(sys.argv) == 2 else None)
