"""Run with: python3 -m unittest discover -s scripts -p 'test_desktop_app.py'."""
from pathlib import Path
import plistlib
import signal
import tempfile
import unittest
from unittest.mock import patch

import focus_guard
from desktop_app import _pids, fresh_profile, isolated_app


class FocusGuardParsingTest(unittest.TestCase):
    def test_reads_the_lsappinfo_of_macos_27_and_the_older_form(self):
        found = 'ASN:0x0-0x17017-"Finder":\n'
        front = '[ NULL ]  ASN:0x0-0x2002: (in front) \n    bundleID="com.apple.loginwindow"\n    bundle path=[ NULL ] \n'
        self.assertEqual(focus_guard._asn(found), 'ASN:0x0-0x17017:')
        self.assertEqual(focus_guard._asn(front), 'ASN:0x0-0x2002:')
        self.assertEqual(focus_guard._bundle_id(front), 'com.apple.loginwindow')
        self.assertEqual(focus_guard._bundle_id('"bundleid"="app.example"\n'), 'app.example')
        self.assertEqual(focus_guard._pid('[ NULL ]  \n    bundleID=[ NULL ] \n    pid = 169 !cgsConnection\n'), 169)
        self.assertEqual(focus_guard._pid('"pid"=170\n'), 170)
        self.assertIsNone(focus_guard._pid('nothing'))
        self.assertEqual(focus_guard._bundle_id('bundleID=[ NULL ] '), '')


class DesktopAppTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.contents = Path(temp.name) / 'Test App.app/Contents'
        self.contents.mkdir(parents=True)
        self.binary = self.contents / 'MacOS/sidelit'
        self.bundle('app.sidelit.feature-check')
        # The real data folder is never touched by these tests.
        patcher = patch('desktop_app.fresh_profile')
        self.fresh = patcher.start()
        self.addCleanup(patcher.stop)

    def bundle(self, identifier):
        (self.contents / 'Info.plist').write_bytes(plistlib.dumps({'CFBundleIdentifier': identifier}))

    def test_fresh_profile_clears_only_recovery_and_history_of_a_test_bundle(self):
        home = Path(self.contents.parent.parent) / 'home'
        data = home / 'Library/Application Support/app.sidelit.feature-check'
        for name in ('recovery', 'history', 'review'):
            (data / name).mkdir(parents=True)
            (data / name / 'file.json').write_text('{}')
        fresh_profile('app.sidelit.feature-check', home)
        self.assertEqual(sorted(p.name for p in data.iterdir()), ['review'])
        with self.assertRaises(AssertionError):
            fresh_profile('app.sidelit.desktop', home)
        with self.assertRaises(AssertionError):
            fresh_profile('com.example.other', home)

    def test_entering_the_app_starts_from_a_fresh_profile(self):
        with patch('desktop_app._pids', return_value=[]), patch('desktop_app.socket.socket') as socket:
            socket.return_value.__enter__.return_value.connect_ex.return_value = 1
            with isolated_app(self.binary):
                pass
        self.fresh.assert_called_once_with('app.sidelit.feature-check')

    def test_upgrade_can_keep_the_previous_profile(self):
        with patch('desktop_app._pids', return_value=[]), patch('desktop_app.socket.socket') as socket:
            socket.return_value.__enter__.return_value.connect_ex.return_value = 1
            with isolated_app(self.binary, fresh=False):
                pass
        self.fresh.assert_not_called()

    def test_pid_match_is_exact_and_allows_spaces(self):
        rows = f'10 {self.binary}\n11 /Applications/Sidelit.app/Contents/MacOS/sidelit\n12 {self.binary}-other\n'
        with patch('desktop_app.subprocess.check_output', return_value=rows):
            self.assertEqual(_pids(self.binary), [10])

    def test_rejects_release_bundle(self):
        self.bundle('app.sidelit.desktop')
        with patch('desktop_app.os.kill') as kill:
            with self.assertRaisesRegex(AssertionError, 'isolated'):
                with isolated_app(self.binary):
                    self.fail('must not enter')
            kill.assert_not_called()

    def test_rejects_existing_app_without_stopping_it(self):
        with patch('desktop_app._pids', return_value=[10]), patch('desktop_app.os.kill') as kill:
            with self.assertRaisesRegex(AssertionError, 'already running'):
                with isolated_app(self.binary):
                    self.fail('must not enter')
            kill.assert_not_called()

    def test_rejects_occupied_webdriver_without_stopping_it(self):
        with patch('desktop_app._pids', return_value=[]), patch('desktop_app.socket.socket') as socket, patch('desktop_app.os.kill') as kill:
            socket.return_value.__enter__.return_value.connect_ex.return_value = 0
            with self.assertRaisesRegex(AssertionError, 'owns WebDriver'):
                with isolated_app(self.binary):
                    self.fail('must not enter')
            kill.assert_not_called()

    def test_cleanup_on_success_and_failure_including_restart(self):
        for fail in (False, True):
            with self.subTest(fail=fail), patch('desktop_app._pids', side_effect=[[], [20], []]), patch('desktop_app.socket.socket') as socket, patch('desktop_app.os.kill') as kill, patch('desktop_app.time.sleep'):
                socket.return_value.__enter__.return_value.connect_ex.return_value = 1
                try:
                    with isolated_app(self.binary) as identifier:
                        self.assertEqual(identifier, 'app.sidelit.feature-check')
                        if fail:
                            raise RuntimeError('smoke failed')
                except RuntimeError as error:
                    self.assertTrue(fail)
                    self.assertEqual(str(error), 'smoke failed')
                kill.assert_called_once_with(20, signal.SIGTERM)

    def test_kills_unresponsive_app(self):
        with patch('desktop_app._pids', side_effect=[[], [20], []]), patch('desktop_app.socket.socket') as socket, patch('desktop_app.os.kill') as kill, patch('desktop_app.time.sleep'), patch('desktop_app.time.monotonic', side_effect=[0, 6, 6, 6]):
            socket.return_value.__enter__.return_value.connect_ex.return_value = 1
            with isolated_app(self.binary):
                pass
            self.assertEqual([call.args for call in kill.call_args_list], [(20, signal.SIGTERM), (20, signal.SIGKILL)])

    def test_already_exited_app_needs_no_signal(self):
        with patch('desktop_app._pids', return_value=[]), patch('desktop_app.socket.socket') as socket, patch('desktop_app.os.kill') as kill:
            socket.return_value.__enter__.return_value.connect_ex.return_value = 1
            with isolated_app(self.binary):
                pass
            kill.assert_not_called()


if __name__ == '__main__':
    unittest.main()
