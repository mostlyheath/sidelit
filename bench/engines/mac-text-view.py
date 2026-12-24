"""Compare AppKit layout policies on generated Scorro reports. No Sidelit profile."""
import json
from pathlib import Path
import runpy
import shutil
from statistics import median
import subprocess
import sys
import tempfile
import time

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
variants = runpy.run_path(str(HERE / 'mac-core-text.py'))['variants']
ORDER = (('full', 20), ('lazy', 20), ('lazy', 20), ('full', 20), ('lazy', 100), ('lazy', 100))
MODERN = (('modern', 100), ('modern', 100))
POSITIONS = ('lazy', 'modern', 'modern', 'lazy')
CLOCKS = ('previewMs', 'parseMs', 'installMs', 'readyMs', 'lookupMs', 'searchMs', 'returnMs', 'scrollMs')


def decode(mode, data):
    lines = [json.loads(line) for line in data.splitlines()]
    if not lines or set(lines[-1]) != {'finalPeakBytes'}:
        raise ValueError('Incomplete process')
    return dict(mode=mode, samples=lines[:-1], **lines[-1])


def summarize(runs, order=ORDER):
    if tuple((r['mode'], len(r['samples'])) for r in runs) != order:
        raise ValueError('Wrong layout policy, process order or visit count')
    first = runs[0]['samples'][0]
    destinations = {}
    for run in runs:
        mode, samples = run['mode'], run['samples']
        previous = 0
        for index, row in enumerate(samples):
            if (row['visit'] != index or row['blocks'] < 1 or not 0 < row['selection'] < row['characters']
                    or any(row[k] != first[k] for k in ('opening', 'scrolled', 'blocks', 'characters', 'selection'))
                    or len({row[k] for k in ('opening', 'scrolled', 'destination')}) != 3
                    or destinations.setdefault(mode, row['destination']) != row['destination']):
                raise ValueError('Wrong visit, projection or viewport')
            if (not all(0 < row[k] < float('inf') for k in CLOCKS)
                    or row['previewMs'] + row['parseMs'] + row['installMs'] > row['readyMs']
                    or row['lookupMs'] > row['searchMs']
                    or not 0 < row['activeBytes'] <= row['peakBytes']
                    or not previous <= row['peakBytes'] <= run['finalPeakBytes']):
                raise ValueError('Inconsistent clock or process footprint')
            previous = row['peakBytes']
        print(mode, len(samples), 'peak MiB', round(run['finalPeakBytes'] / 2**20, 1),
              'last active MiB', round(samples[-1]['activeBytes'] / 2**20, 1),
              'median/worst ms', {k: (round(median(s[k] for s in samples), 2),
                                      round(max(s[k] for s in samples), 2)) for k in CLOCKS})


def build(folder):
    subprocess.run(['pnpm', 'exec', 'node', 'bench/engines/core-text-bundle.mjs', folder],
                   cwd=ROOT, check=True)
    variants(folder)
    # Swift's multi-file executable requires the top-level statements in main.swift.
    main = folder / 'main.swift'
    shutil.copyfile(HERE / 'core-text.swift', main)
    exe = folder / 'text-view'
    subprocess.run(['swiftc', '-O', '-D', 'SCORRO_TEXT_VIEW', main, HERE / 'text-view.swift', '-o', exe],
                   cwd=ROOT, check=True)
    return exe


def replacements(samples):
    if len(samples) != 50:
        raise ValueError('Expected 50 complete replacements')
    peak = 0
    for i, row in enumerate(samples):
        if (row['requests'] != 3 * (i + 1) or not 0 < row['readyMs'] < float('inf')
                or not 0 < row['middleMs'] < float('inf') or not 0 < row['peakBytes']
                or row['peakBytes'] < peak):
            raise ValueError('Invalid replacement or clock')
        peak = row['peakBytes']
    print('150 requests, 50 installed, peak MiB', round(peak / 2**20, 1),
          'median/worst ms', {k: (round(median(s[k] for s in samples), 2),
                                  round(max(s[k] for s in samples), 2)) for k in ('readyMs', 'middleMs')})


def positions(runs):
    if tuple(r['mode'] for r in runs) != POSITIONS:
        raise ValueError('Expected interleaved position tests')
    for run in runs:
        rows = run['samples']
        if len(rows) != 7:
            raise ValueError('Missing position')
        for row in rows:
            stages = [row[k] for k in ('lookup', 'glyphs', 'reveal', 'accessibility')]
            if not all(0 <= t < float('inf') for t in stages) or not 0 < row['total'] < float('inf') or (
                    abs(sum(stages) - row['total']) > 1e-4):
                raise ValueError('Inconsistent position clock')
        print(run['mode'], 'total ms', [round(s['total'], 2) for s in rows],
              'middle', {k: round(v, 2) for k, v in rows[3].items()})


def report(mode, rows):
    if mode == 'positions':
        positions(rows)
    elif mode in ('replace', 'replace-modern'):
        replacements(rows)
    else:
        summarize(rows, MODERN if mode == 'modern' else ORDER)


def run(folder, mode):
    exe = build(folder)
    if mode == 'demo':
        subprocess.run([exe, folder, mode], cwd=ROOT, check=True)
        return
    output = ROOT / 'test-results/scorro-mac' / f'text-view-{mode}-{time.time_ns()}.json'
    output.parent.mkdir(parents=True, exist_ok=True)

    def collect(*args):
        return subprocess.check_output([exe, folder, *args], cwd=ROOT, timeout=300)

    def samples(*args):
        return [json.loads(line) for line in collect(*args).splitlines()]

    if mode in ('replace', 'replace-modern'):
        runs = samples('replace', 'modern' if mode == 'replace-modern' else 'lazy')
    elif mode == 'positions':
        runs = [dict(mode=m, samples=samples('positions', m)) for m in POSITIONS]
    else:
        runs = []
        for policy, count in MODERN if mode == 'modern' else ORDER:
            runs.append(decode(policy, collect(policy, str(count))))
            print(output.name, policy, count, flush=True)
    output.write_text(json.dumps(runs, separators=(',', ':')) + '\n')
    print(output.name)
    report(mode, runs)


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('mode', choices=['switching', 'modern', 'positions', 'replace', 'replace-modern', 'demo'])
    parser.add_argument('--summary', type=Path)
    args = parser.parse_args()
    if args.summary and args.mode != 'demo':
        report(args.mode, json.loads(args.summary.read_text()))
    elif sys.platform == 'darwin' and not args.summary:
        with tempfile.TemporaryDirectory(prefix='scorro-text-') as tmp:
            run(Path(tmp), args.mode)
    else:
        parser.error('Run on a Mac with a 2x display or use --summary <results.json> for benchmark modes')
