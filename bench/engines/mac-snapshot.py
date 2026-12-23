"""Check real disk -> IPC -> Scorro bytes in a disposable Mac test profile."""
import json
import os
from pathlib import Path
import runpy
import sys
import tempfile
import time

driver = runpy.run_path(str(Path(__file__).with_name('mac-trial.py')))['driver']

# Compare both the actual model input and disk revision against Python's
# digest of the generated file. No text or paths leave the test webview.
PROBE = '''
async function measureReader(fallback) {
  const fetchFile = window.fetch;
  const openCommand = window.__TAURI_INTERNALS__.convertFileSrc("open_document", "ipc");
  let transport = "postMessage";
  window.fetch = function(url, options) {
    if (url !== openCommand) return fetchFile.call(this, url, options);
    window.fetch = fetchFile;
    // Fail before sending anything. The Tauri fallback lasts for this process.
    if (fallback) return Promise.reject(Error("Simulated unavailable custom protocol"));
    return fetchFile.call(this, url, options).then(response => {
      transport = response.headers.get("content-type").split(";")[0];
      return response;
    });
  };
  let reader;
  const start = performance.now();
  do {
    await new Promise(resolve => requestAnimationFrame(resolve));
    reader = document.querySelector(".reading-document .scorro-reader");
    if (reader?.dataset.state === "failed" || performance.now() - start > 15000) throw Error("Open failed");
  } while (reader?.dataset.state !== "ready");
  window.fetch = fetchFile;
  let fiber = reader[Object.keys(reader).find(k => k.startsWith("__reactFiber$"))];
  for (; fiber; fiber = fiber.return) {
    for (let hook = fiber.memoizedState; hook; hook = hook.next) {
      const state = hook.memoizedState;
      if (state?.stage !== "ready" || !state.doc?.input) continue;
      const {text, revision} = state.doc.input;
      const bytes = new TextEncoder().encode(text);
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
        byte => byte.toString(16).padStart(2, "0")).join("");
      if (revision !== "disk:" + hash) throw Error("Revision mismatch");
      return {modelHash: hash, transport};
    }
  }
  throw Error("Missing complete model");
}
'''


def main():
    if sys.platform != 'darwin' or not __debug__ or 'SIDELIT_TEST_VISIBLE' in os.environ:
        raise SystemExit('Requires a background Mac test bundle')
    binary = Path(os.environ['SIDELIT_TEST_BINARY']).resolve()
    driver.PROBE = PROBE
    opening = '\ufeff\ufeff# Document\r\n\r\n'
    line = '文字 🙂 e\u0301 μs \0 "\\ \u2028\u2029\r\n\r\n'
    output = Path(__file__).resolve().parents[2] / 'test-results/scorro-mac' / f'snapshot-{time.time_ns()}.json'
    output.parent.mkdir(exist_ok=True, parents=True)
    runs = []
    for fallback in (False, True):
        fixture = dict(query=fallback, reports=[opening + line, opening + line * 5200])
        with tempfile.TemporaryDirectory(prefix='scorro-snapshot-') as folder:
            result = driver.run(binary, fixture, 'indexed', Path(folder).resolve())
        for sample in result['samples']:
            expected = 'application/octet-stream' if sample['bytes'] >= 128 * 1024 else 'application/json'
            if fallback:
                expected = 'postMessage'
            if sample['modelHash'] != sample['sha256'] or sample['transport'] != expected:
                raise RuntimeError('Unexpected transport or changed model bytes')
        runs.append(result)
    output.write_text(json.dumps(runs, separators=(',', ':')) + '\n')
    print(output.name)


if __name__ == '__main__':
    main()
