"""Validate the dedicated benchmark bundle checks without launching a desktop app."""
import json
from pathlib import Path
import plistlib
import runpy
import tempfile
import unittest
from unittest.mock import Mock, patch

driver = runpy.run_path(str(Path(__file__).with_name('scorro-mac.py')))
identify = driver['identify']


class BenchmarkBundleTest(unittest.TestCase):
    def test_navigation_can_drop_the_first_home_poll(self):
        check = Mock(side_effect=[TimeoutError(), True])
        self.assertTrue(driver['wait'](check, 'Home'))
        self.assertEqual(check.call_count, 2)

    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.contents = Path(directory.name) / 'App.app/Contents'
        self.contents.mkdir(parents=True)
        self.binary = self.contents / 'MacOS/sidelit'

    def bundle(self, identifier):
        (self.contents / 'Info.plist').write_bytes(plistlib.dumps({'CFBundleIdentifier': identifier}))

    @patch('subprocess.run')
    def test_never_starts_the_installed_app_or_an_unrelated_test_app(self, run):
        for identifier in ('app.sidelit.desktop', 'app.sidelit.feature-check', 'app.sidelit.scorro-a.extra'):
            self.bundle(identifier)
            with self.assertRaises(ValueError):
                identify(self.binary)
        run.assert_not_called()

    @patch('subprocess.run')
    def test_requires_the_test_feature_in_the_dedicated_bundle(self, run):
        self.bundle('app.sidelit.scorro-b')
        for value in [False, None, 'true']:
            run.return_value.stdout = json.dumps({'build': {'desktopTest': value}})
            with self.assertRaises(ValueError):
                identify(self.binary)
        run.return_value.stdout = json.dumps({'build': {'desktopTest': True, 'buildId': 'candidate'}})
        self.assertEqual(identify(self.binary), 'candidate')
