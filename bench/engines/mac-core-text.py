"""Run the standalone Core Text renderer on a projection of the public report."""
import json
from pathlib import Path
from statistics import median
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[2]
ORDER = ('direct', 'window', 'stream', 'all', 'all', 'stream', 'window', 'direct')


def directory(fixture):
    """The same blocks, independently decodable from one resident buffer."""
    header = dict(fixture)
    blocks = header.pop('blocks')
    payload = bytearray()
    offsets = [0]
    for block in blocks:
        payload.extend(json.dumps(block, separators=(',', ':'), ensure_ascii=False).encode())
        offsets.append(len(payload))
    header['offsets'] = offsets
    return json.dumps(header, separators=(',', ':')).encode() + b'\n' + payload


def summarize(runs):
    if tuple(r['policy'] for r in runs) != ORDER or any(len(r['samples']) != 20 for r in runs):
        raise ValueError('Expected eight complete, counterbalanced runs')
    first = runs[0]['samples'][0]
    count = runs[2]['samples'][0]['measuredLines']
    if count < first['blocks'] or first['opening'] == first['destination'] or first['lines'] <= 2:
        raise ValueError('Missing layout or duplicate viewport')
    for run in runs:
        mode, samples = run['policy'], run['samples']
        for s in samples:
            if any(s[key] != first[key] for key in ('opening', 'destination', 'blocks', 'lines')):
                raise ValueError('Different pixels or projected input')
            if (s['measuredLines'] != (0 if mode in ('window', 'direct') else count)
                    or s['cachedLines'] != (count if mode == 'all' else 0)
                    or not 0 < s['activeBytes'] <= s['peakBytes']
                    or not 0 < s['decodeMs'] <= s['openingMs'] or s['destinationMs'] <= 0):
                raise ValueError('Inconsistent layout, clock or footprint')
        if any(a['peakBytes'] > b['peakBytes'] for a, b in zip(samples, samples[1:])):
            raise ValueError('Process peak fell')
    for run in runs:
        samples = run['samples']
        print(run['policy'], 'peak MiB', round(samples[-1]['peakBytes'] / 2**20, 1),
              'active MiB', round(median(s['activeBytes'] for s in samples) / 2**20, 1),
              'median/worst ms', {key: (round(median(s[key] for s in samples), 2),
                                       round(max(s[key] for s in samples), 2))
                                  for key in ('decodeMs', 'openingMs', 'prepareMs', 'destinationMs')})


def summarize_reader(runs, reference):
    if len(runs) != 2 or any(len(r) != 100 for r in runs):
        raise ValueError('Expected two processes with 100 visits each')
    for samples in runs:
        for s in samples:
            if (any(s[k] != reference[k] for k in ('opening', 'destination', 'lines', 'blocks'))
                    or not 0 <= s['target'] < s['blocks'] or s['target'] != runs[0][0]['target']
                    or not 0 < s['readMs'] <= s['previewMs'] <= s['completeMs'] or s['findMs'] <= 0
                    or not 0 < s['activeBytes'] <= s['peakBytes']):
                raise ValueError('Inconsistent output or clock in the live reader')
        print('peak MiB', round(max(s['peakBytes'] for s in samples) / 2**20, 1),
              'median/worst ms', {key: (round(median(s[key] for s in samples), 2),
                                       round(max(s[key] for s in samples), 2))
                                  for key in ('readMs', 'previewMs', 'completeMs', 'findMs')})


def reference(path):
    runs = json.loads(path.read_text())
    return runs[0]['samples'][0]


def variants(folder):
    base = (folder / 'report.md').read_bytes()
    # Same byte count and block positions. Only the middle differs so both
    # reference views can still be compared pixel for pixel.
    key = b'## Observation 640'
    if base.count(key) != 1:
        raise ValueError('Review generated heading')
    for index in range(50):
        tag = f'{index:02d}'
        source = base.replace(key, f'## Observation {tag}V'.encode())
        (folder / f'report{tag}.md').write_bytes(source)


def reader(expected, switching):
    if sys.platform != 'darwin':
        raise SystemExit('Needs a Mac with JavaScriptCore and Core Text')
    output = ROOT / 'test-results/scorro-mac' / f'{"switching" if switching else "live-reader"}-{time.time_ns()}.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='scorro-jsc-') as folder:
        exe = Path(folder) / 'renderer'
        subprocess.run(['pnpm', 'exec', 'node', 'bench/engines/core-text-bundle.mjs', folder],
                       cwd=ROOT, check=True)
        if switching:
            variants(Path(folder))
        subprocess.run(['swiftc', '-O', '-D', 'SCORRO_JSC', 'bench/engines/core-text.swift', '-o', exe],
                       cwd=ROOT, check=True)
        runs = []
        for _ in range(2):
            data = subprocess.check_output([exe, folder, "switching" if switching else "single"], cwd=ROOT, timeout=240)
            runs.append([json.loads(line) for line in data.splitlines()])
            output.write_text(json.dumps(runs, separators=(',', ':')) + '\n')
            print(output.name, flush=True)
        summarize_reader(runs, expected)


def main():
    if sys.platform != 'darwin':
        raise SystemExit('Needs a Mac with Swift and Core Text')
    output = ROOT / 'test-results/scorro-mac' / f'core-text-{time.time_ns()}.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(['pnpm', '--filter', '@sidelit/scorro', 'build'], cwd=ROOT, check=True)
    with tempfile.TemporaryDirectory(prefix='scorro-layout-') as folder:
        exe, fixture = Path(folder) / 'renderer', Path(folder) / 'layout.json'
        subprocess.run(['swiftc', '-O', 'bench/engines/core-text.swift', '-o', exe], cwd=ROOT, check=True)
        with fixture.open('wb') as stream:
            subprocess.run(['pnpm', 'exec', 'node', 'bench/engines/core-text-input.mjs'],
                           cwd=ROOT, stdout=stream, check=True)
        direct = Path(folder) / 'blocks.bin'
        direct.write_bytes(directory(json.loads(fixture.read_bytes())))
        runs = []
        for policy in ORDER:
            data = subprocess.check_output([exe, policy, direct if policy == 'direct' else fixture], cwd=ROOT, timeout=240)
            runs.append(dict(policy=policy, samples=[json.loads(line) for line in data.splitlines()]))
            output.write_text(json.dumps(runs, separators=(',', ':')) + '\n')
            print(output.name, policy, flush=True)
        summarize(runs)


if __name__ == '__main__':
    if len(sys.argv) == 3 and sys.argv[1] in ('--reader', '--switching'):
        reader(reference(Path(sys.argv[2])), sys.argv[1] == '--switching')
    elif len(sys.argv) == 4 and sys.argv[1] == '--summary-reader':
        summarize_reader(json.loads(Path(sys.argv[2]).read_text()), reference(Path(sys.argv[3])))
    elif len(sys.argv) == 3 and sys.argv[1] == '--summary':
        summarize(json.loads(Path(sys.argv[2]).read_text()))
    elif len(sys.argv) == 1:
        main()
    else:
        raise SystemExit('Use --reader or --switching with a Core Text comparison from this Mac')
