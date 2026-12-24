"""Check the real opening checkpoint in an isolated Mac profile, before Close."""
import hashlib
import json
import os
from pathlib import Path
import runpy
import sys
import tempfile
import time

life = runpy.run_path(str(Path(__file__).with_name('mac-lifetime.py')))
driver = life['driver']

# Only return sizes and timings. Reading the full record happens outside
# the webview and after the measurement, before the next Home write.
WATCH = '''
  const send = window.fetch;
  const saves = ["save_session", "save_open_session"].map(cmd =>
    window.__TAURI_INTERNALS__.convertFileSrc(cmd, "ipc"));
  const writes = [];
  window.fetch = function(url, options) {
    const kind = saves.indexOf(url);
    if (kind < 0) return send.call(this, url, options);
    const start = performance.now();
    const units = options.body.length;
    return send.call(this, url, options).then(response => {
      writes.push({ compact: kind === 1, units, ms: performance.now() - start });
      return response;
    });
  };
'''


class Check:
    def __init__(self, folder, original):
        self.path = folder / 'report-0.md'
        self.original = original
        self.count = 0

    def profile(self, identifier):
        if identifier not in ('app.sidelit.scorro-a', 'app.sidelit.scorro-b'):
            raise RuntimeError('Expected a disposable benchmark profile')
        self.file = Path.home() / 'Library/Application Support' / identifier / 'recovery/session.json'
        if self.file.exists():
            raise RuntimeError('Expected a clean recovery profile')

    def start(self):
        pass

    def mark(self, event):
        if event != 'close':
            return
        record = json.loads(self.file.read_bytes())
        session = record['session']
        doc, = session['documents']
        if (record['version'] != 1 or not record['enabled'] or session['active'] != str(self.path)
                or doc['path'] != str(self.path) or doc['mode'] != 'rendered'
                or doc['text'].encode() != self.original or doc['disk']['text'].encode() != self.original
                or doc['disk']['hash'] != hashlib.sha256(self.original).hexdigest()):
            raise RuntimeError('Checkpoint did not preserve the generated opening')
        self.count += 1

    def finish(self, js):
        if self.count != 2:
            raise RuntimeError('Missing checkpoint')


def main():
    if sys.platform != 'darwin' or not __debug__ or 'SIDELIT_TEST_VISIBLE' in os.environ:
        raise SystemExit('Requires background Mac test bundles')
    source = driver.PROBE
    if source.count('  return { firstProse,') != 1:
        raise ValueError('Review mac.js injection point')
    driver.PROBE = WATCH + source.replace('  return { firstProse,',
                                         '  window.fetch = send; return { writes, firstProse,')
    base = Path(os.environ['SIDELIT_BASE_BINARY']).resolve()
    app = Path(os.environ['SIDELIT_TEST_BINARY']).resolve()
    if driver.identify(base) == driver.identify(app):
        raise ValueError('Choose different builds')
    fixture = driver.fixtures()
    fixture['reports'] = fixture['reports'][-1:]
    reports = []
    output = life['trial'].ROOT / 'test-results/scorro-mac' / f'checkpoint-{time.time_ns()}.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    for binary in (base, app, app, base):
        with tempfile.TemporaryDirectory(prefix='scorro-checkpoint-') as folder:
            path = Path(folder).resolve()
            trace = Check(path, fixture['reports'][0].encode())
            run = driver.run(binary, fixture, 'native', path, trace=trace)
        for sample in run['samples']:
            # The initial Home checkpoint may finish during the first open.
            saves = [w for w in sample['writes'] if w['compact'] or w['units'] > 100000]
            if len(saves) != 1 or saves[0]['compact'] != (binary == app):
                raise RuntimeError('Unexpected checkpoint transport')
        reports.append(run)
        output.write_text(json.dumps(reports, separators=(',', ':')) + '\n')
        print(output.name, run['bundle'], [s['writes'] for s in run['samples']], flush=True)


if __name__ == '__main__':
    main()
