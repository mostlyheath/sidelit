"""Check the Mac benchmark accounting independently of WKWebView."""
import json
import os
from pathlib import Path
import runpy
import subprocess
import tempfile
import unittest
from unittest.mock import Mock, patch

from mac_pdf import BLOCK, ROOT, generate, memory, server, start_trace, summary, visit


class BenchmarkTest(unittest.TestCase):
    @patch('mac_pdf.time.sleep')
    def test_webkit_delayed_or_wrong_owner(self, sleep):
        lifetime = runpy.run_path(str(ROOT / 'bench/engines/mac-lifetime.py'))
        trial = lifetime['trial']
        missing = lifetime['MissingWebKit']
        trace = Mock()
        trace.start.side_effect = [missing('late'), None]
        self.assertIsNone(start_trace(trace, missing))
        sleep.assert_called_once_with(.2)
        trace.start.side_effect = missing('unavailable')
        self.assertEqual(start_trace(trace, missing), 'unavailable')
        trace.start.side_effect = RuntimeError('Ambiguous app identity')
        with self.assertRaises(RuntimeError):
            start_trace(trace, missing)
        ps = """1 /test/sidelit
2 com.apple.WebKit.GPU
3 /XPC/com.apple.WebKit.WebContent
4 /XPC/com.apple.WebKit.Networking
5 /other/sidelit"""
        with patch.object(subprocess, 'check_output', return_value=ps), \
                patch.object(trial, 'owner', create=True, return_value=1) as owner:
            trace = lifetime['Trace'](Path('/test/sidelit'), False)
            trace.before = set()
            self.assertEqual(set(trace.discover()), {1, 2, 3, 4})
            owner.side_effect = lambda pid: 99 if pid == 2 else 1
            with self.assertRaisesRegex(missing, 'GPU .*owner mismatch'):
                trace.discover()
            trace.before = {2}
            with self.assertRaisesRegex(missing, 'GPU .*not observed'):
                trace.discover()

    def test_out_of_order_tail_and_late_reply(self):
        size = 2 * BLOCK + 17
        rows = [[10, 0, size], [11, 2 * BLOCK, size], [16, BLOCK, size]]
        sample = visit('scan', size, 9, 14, 17, rows)
        self.assertEqual(sample['firstPageMs'], 5)
        self.assertEqual(sample['bytesAtPage'], BLOCK + 17)
        self.assertEqual(sample['bytesAtClose'], size)
        self.assertEqual(visit('scan', size, 9, 14, 17, rows[:2])['bytesAtClose'], BLOCK + 17)

    def test_refuses_stale_partial_duplicate_and_unaligned_measurements(self):
        first = [2, 0, BLOCK + 1]
        for rows in ([], [first, first], [[1, 0, BLOCK + 1]], [[4, 0, BLOCK + 1]],
                     [first, [4, 1, BLOCK + 1]], [first, [4, BLOCK, BLOCK + 2]]):
            with self.assertRaises(ValueError):
                visit('scan', BLOCK + 1, 2, 3, 4, rows)

    def test_peak_is_the_simultaneous_sum(self):
        rows = [[0, BLOCK, BLOCK * 4, BLOCK, BLOCK], [10, BLOCK * 3, BLOCK, BLOCK, BLOCK]]
        self.assertEqual(memory(rows)['peakMiB'], 7)
        with self.assertRaises(ValueError):
            memory(rows + [[300, 1, 1, 1, 1]])

    def test_cold_samples_are_separate_and_baseline_must_have_all_bytes(self):
        def sample(name, cold):
            return dict(fixture=name, firstPageMs=999 if cold else 10, bytes=BLOCK, bytesAtPage=BLOCK)

        runs = []
        for index, bundle in enumerate('abba'):
            names = ['atlas', 'scans'] if index < 2 else ['scans', 'atlas']
            runs.append(dict(bundle='app.sidelit.scorro-' + bundle, memory=dict(peakMiB=100 + index),
                             visits=[sample(name, i == 0) for i, name in enumerate(names * 10)]))
        self.assertIn('| Whole | atlas | 999 | 10 | 1.00 | 103 |', summary(runs))
        runs[0]['memory']['peakMiB'] = None
        self.assertIn('| Whole | atlas | 999 | 10 | 1.00 | unavailable |', summary(runs))
        runs[0]['visits'][0]['bytesAtPage'] = 0
        with self.assertRaises(ValueError):
            summary(runs)

    @unittest.skipUnless(os.environ.get('SIDELIT_PDF_TEST_EXE'), 'Needs instrumented Rust test binary')
    def test_real_handoff(self):
        with tempfile.TemporaryDirectory(dir='/tmp') as tmp:
            folder = Path(tmp).resolve()
            root = folder / 'reports'
            root.mkdir()
            generate(root)
            with server(folder, root) as (endpoint, handoff):
                with subprocess.Popen([os.environ['SIDELIT_PDF_TEST_EXE'], 'measure_fixture_link',
                                       '--ignored', '--nocapture', '--test-threads=1'],
                                      env={**os.environ, 'SIDELIT_PDF_BENCH': json.dumps(endpoint)},
                                      text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE) as client:
                    try:
                        for line in client.stdout:
                            if 'fixture-ready' in line:
                                handoff('scans')
                                break
                        output, _ = client.communicate(timeout=20)
                        self.assertEqual(client.returncode, 0)
                    finally:
                        client.kill()
                rows = json.loads(output.split('fixture-replies ')[1].splitlines()[0])
                size = (root / 'scans.pdf').stat().st_size
                stats = visit('scans', size, rows[0][0], rows[-1][0], rows[-1][0], rows)
                self.assertEqual(stats['bytesAtPage'], size)
