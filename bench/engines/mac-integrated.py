"""Measure the optional Mac Text View inside a packaged desktop-test app."""
import ctypes
import json
import os
from pathlib import Path
import runpy
from statistics import median
import sys
import tempfile
import time

HERE = Path(__file__).resolve().parent
# The first visit opts into Text View from the standard reader. Keep it separate.
PROBE = """
async function measureReader(query) {
  const wall = Date.now(), start = performance.now();
  const frame = () => new Promise(r => requestAnimationFrame(r));
  async function until(test) {
    while (!test()) {
      if (performance.now() - start > 20000 || document.querySelector(".mac-text[data-state=failed]")) throw Error();
      await frame();
    }
  }
  await until(() => document.querySelector(".reading-document .scorro-reader"));
  const optIn = !document.querySelector(".mac-text");
  if (optIn) {
    document.querySelector('.sc-top [aria-label="Document actions"]').click();
    await until(() => document.querySelector(".reading-actions"));
    [...document.querySelectorAll(".reading-actions button")].find(b => b.textContent.trim() === "Mac Text View").click();
  }
  await until(() => document.querySelector(".mac-text:is([data-state=ready],[data-state=preview])"));
  const first = performance.now() - start;
  await until(() => document.querySelector(".mac-text[data-state=ready]"));
  const ready = performance.now() - start;
  if (document.querySelector(".scorro-page")) throw Error();
  document.querySelector('.mac-text [aria-label="Find in document"]').click();
  await until(() => document.activeElement?.matches(".mac-find input"));
  const input = document.activeElement;
  const before = performance.now();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, query);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await until(() => document.querySelector(".mac-find [role=status]")?.textContent === "Match");
  return {wall, optIn, first, ready, searchStart:before-start, findThroughFrames:performance.now()-before};
}
"""


def summarize(run):
    samples = run['samples']
    rows = run['memory']
    if (len(samples) < 4 or not samples[0]['optIn'] or any(s['optIn'] for s in samples[1:])
            or run['focus']['visibleWindows'] or run['focus']['focusStolen'] or not run['writes']
            or any(not 0 < s['first'] <= s['ready'] <= s['searchStart'] or s['findThroughFrames'] <= 0 for s in samples)
            or len({s['sha256'] for s in samples[2:]}) != 1):
        raise ValueError('Incomplete native reader session')
    large = samples[2:]
    peak = max(rows, key=lambda r: sum(r[1:]))
    print(len(large), 'large visits, process family MiB', round(sum(peak[1:])/2**20, 1),
          [round(x/2**20, 1) for x in peak[1:]],
          'max gap ms', max(b[0]-a[0] for a, b in zip(rows, rows[1:])),
          'median/worst ms', {k: (median(s[k] for s in large), max(s[k] for s in large))
                              for k in ('first', 'ready', 'findThroughFrames')})


def run(paths):
    if sys.platform != 'darwin' or not __debug__ or os.getenv('SIDELIT_TEST_VISIBLE'):
        raise SystemExit('Requires a background desktop-test Mac build')
    life = runpy.run_path(str(HERE / 'mac-lifetime.py'))
    trial = life['trial']
    trial.lib = ctypes.CDLL('/usr/lib/libSystem.B.dylib')
    trial.owner = trial.lib.responsibility_get_pid_responsible_for_pid
    driver = life['driver']
    driver.PROBE = PROBE
    binary = Path(os.environ['SIDELIT_TEST_BINARY']).resolve()
    fixture = driver.fixtures()
    small, _, large = fixture['reports']
    fixture['reports'] = [small] + [large] * paths
    trace = life['Trace'](binary, True)
    try:
        with tempfile.TemporaryDirectory() as folder:
            record = driver.run(binary, fixture, 'text-view', Path(folder), trace=trace)
    finally:
        trace.close()
    for sample, event in zip(record['samples'], trace.events):
        event['start'] = sample.pop('wall') - trace.origin
        sample['events'] = event
    record.update(memory=trace.rows, writes=trace.writes)
    summarize(record)
    output = HERE.parents[1] / 'test-results/scorro-mac' / f'integrated-{time.time_ns()}.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(record, separators=(',', ':')) + '\n')
    print(output.name)


if __name__ == '__main__':
    if len(sys.argv) == 3 and sys.argv[1] == '--summary':
        summarize(json.loads(Path(sys.argv[2]).read_text()))
    else:
        run(10 if len(sys.argv) == 1 else int(sys.argv[1]))
