"""Controlled lifetime trials on generated files in disposable test profiles."""
import ctypes
import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
import time

spec = importlib.util.spec_from_file_location('owners', Path(__file__).with_name('mac-owners.py'))
owners = importlib.util.module_from_spec(spec)
spec.loader.exec_module(owners)
driver, trial = owners.driver, owners.trial

# This only runs in the serial diagnostic. Keep requests and the real
# parser intact. Never pool interrupted or failed workers.
WORKERS = '''
  if (!window.parserCounts) {
    const counts = window.parserCounts = {created:0, reused:0, finished:0};
    const create = Worker;
    let spare;
    window.Worker = new Proxy(create, { construct(target, args) {
      if (POOL && spare && spare.key === String(args[0])) {
        const worker = spare.worker;
        spare = undefined;
        counts.reused++;
        return worker;
      }
      const worker = new target(...args);
      const key = String(args[0]);
      const release = worker.terminate.bind(worker);
      let complete = false;
      worker.addEventListener("message", e => {
        if (e.data?.type === "complete") {
          counts.finished++;
          complete = true;
        }
      });
      worker.terminate = () => {
        if (POOL && complete && !spare) {
          complete = false;
          spare = {key, worker};
        } else release();
      };
      counts.created++;
      return worker;
    }});
  }
'''


def probe(pool):
    source = owners.probe('native')
    if source.count('  return { wall,') != 1:
        raise ValueError('Review parser instrumentation')
    return WORKERS.replace('POOL', json.dumps(pool)) + source.replace(
        '  return { wall,', '  return { parser: {...window.parserCounts}, wall,')


def main():
    if sys.platform != 'darwin' or not __debug__ or 'SIDELIT_TEST_VISIBLE' in os.environ:
        raise SystemExit('Requires macOS and background desktop-test bundles')
    trial.lib = ctypes.CDLL('/usr/lib/libSystem.B.dylib')
    trial.owner = trial.lib.responsibility_get_pid_responsible_for_pid
    fixture = driver.fixtures()
    fixture['reports'] = [fixture['reports'][-1]] * 10
    app = Path(os.environ['SIDELIT_TEST_BINARY']).resolve()
    output = trial.ROOT / 'test-results/scorro-mac' / f'pressure-{time.time_ns()}.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    runs = []
    for pool in (False, True, True, False):
        driver.PROBE = probe(pool)
        trace = owners.OwnerTrace(app, True, tail=15, track_pages=True)
        try:
            with tempfile.TemporaryDirectory(prefix='scorro-pressure-') as folder:
                result = driver.run(app, fixture, 'native', Path(folder).resolve(), trace=trace)
        finally:
            trace.close()
        result.update(columns=owners.COLUMNS, pool=pool)
        for i, sample in enumerate(result['samples'], 1):
            counts = sample['parser']
            if counts != dict(created=1 if pool else i, reused=i-1 if pool else 0, finished=i):
                raise RuntimeError('Unexpected parser activity')
        runs.append(trace.attach(result))
        owners.summarize(result)
        output.write_text(json.dumps(runs, separators=(',', ':')) + '\n')
        print(output.name, pool, counts, flush=True)


if __name__ == '__main__':
    main()
