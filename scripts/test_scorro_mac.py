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


memory = runpy.run_path(str(Path(__file__).parents[1] / 'bench/engines/mac-footprint.py'))


class FootprintTest(unittest.TestCase):
    def test_preparation_runs_outside_the_native_find_clock(self):
        source = memory['probe']('read80')
        self.assertLess(source.index('await checkpoint("reading")'), source.index('findStart = performance.now()'))
        self.assertEqual(source.count('window.find(query)'), 1)
        self.assertTrue(source.endswith(driver['PROBE'].split('findStart = performance.now()', 1)[1]
                                       .replace('return { firstProse,', 'return { profile, firstProse,')))

    def test_median_of_sums_requires_all_three_complete_readings(self):
        rows = [[1, 2, 2, 1, 1], [2, 5, 1, 1, 1], [3, 1, 8, 1, 1]]
        self.assertEqual(memory['footprint'](rows) * 2**20, 8)
        self.assertEqual(memory['footprint'](rows, 2) * 2**20, 2)
        with self.assertRaises(ValueError):
            memory['footprint'](rows[:-1])
        rows[0][3] = 0
        with self.assertRaises(ValueError):
            memory['footprint'](rows)

    def test_summary_rejects_truncated_sessions(self):
        with self.assertRaises(ValueError):
            memory['summary'](dict(complete=False))
        with self.assertRaises(ValueError):
            memory['summary'](dict(complete=True, order=['churn0'], runs=[]))


lifetime = runpy.run_path(str(Path(__file__).parents[1] / 'bench/engines/mac-lifetime.py'))


class SwitchingReportTest(unittest.TestCase):
    @staticmethod
    def session(role, mixed):
        sizes = lifetime['mixed_reports']([1, 2, 3]) if mixed else [3] * 20
        samples = []
        rows = []
        for size in sizes:
            for visit in ('open', 'reopen'):
                t = len(samples) * 100
                events = dict(start=t, ready=t+25, find=t+25, visible=t+65, close=t+70, home=t+90)
                samples.append(dict(bytes=size, sha256=str(size), visit=visit, events=events,
                                    firstProse=23, findThroughFrames=40))
                rows.extend([[t+dt, 497 * 2**20, 2**20, 2**20, 2**20] for dt in (1, 76)])
        rows.append([t+15090, 597 * 2**20, 2**20, 2**20, 2**20])
        return dict(build=role, bundle='app.sidelit.scorro-' + role, mode='native', recovery=True,
                    environment=dict(scale=2), writes=[[1, 1]], samples=samples, memory=rows,
                    focus=dict(focusSamples=1, visibleWindows=0, focusStolen=False))

    def setUp(self):
        self.groups = [[self.session(role, i > 0) for role in roles]
                       for i, roles in enumerate(('baab', 'ab', 'ba'))]

    def test_candidate_can_be_b_and_the_tail_only_counts_towards_session_peak(self):
        self.groups[0][0]['samples'][3].update(firstProse=50, findThroughFrames=200)
        report = lifetime['budget_report'](*self.groups)
        self.assertIn('Candidate | 40 large | 500.0 | 500.0 | 600.0 | 39/39 | 40/40 | 39/40 · 50 | 39/40 · 200', report)
        self.assertEqual(report.count('Baseline | 100 mixed'), 2)

    def test_find_excludes_same_tick_and_never_borrows_previous_visit(self):
        run = dict(memory=[[1, 100, 0, 0, 0], [10, 600 * 2**20, 0, 0, 0]],
                   samples=[dict(events=dict(start=0, find=10))])
        self.assertEqual(lifetime['before_find'](run), (0, 1, 9))
        run['samples'].append(dict(events=dict(start=11, find=20)))
        self.assertEqual(lifetime['before_find'](run), (0, 1, 9))

    def test_reject_mismatched_or_incomplete_sessions(self):
        extended, mixed, reverse = self.groups
        for groups in [(extended[1:], mixed, reverse), (extended, mixed, mixed), (extended, reverse, mixed)]:
            with self.assertRaises(ValueError):
                lifetime['budget_report'](*groups)
        run = reverse[-1]
        for key, value in [('samples', run['samples'][:-1]), ('writes', []), ('environment', dict(scale=1)),
                           ('build', 'different'), ('focus', dict(run['focus'], focusStolen=True))]:
            with patch.dict(run, {key: value}), self.assertRaises(ValueError):
                lifetime['budget_report'](*self.groups)
        run['samples'][0]['sha256'] = 'different'
        with self.assertRaises(ValueError):
            lifetime['budget_report'](*self.groups)


class LifetimeTest(unittest.TestCase):
    def test_mixed_paths_include_all_sizes_in_each_cycle(self):
        paths = lifetime['mixed_reports'](['s', 'm', 'l'])
        self.assertEqual(len(paths), 50)
        for i in range(0, len(paths), 10):
            self.assertEqual(sorted(paths[i:i+10]), list('lmmsssssss'))

    def setUp(self):
        with patch.object(lifetime['trial'], 'processes', return_value={}):
            self.trace = lifetime['Trace'](Path('test'), False)

    def test_diagnostic_only_adds_timestamps_to_the_reader_probe(self):
        probe = lifetime['probe']()
        self.assertEqual(probe.count('window.find(query)'), 1)
        original = probe.replace('const wall = Date.now(); ', '').replace('wall, searchStart: findStart - start, ', '')
        self.assertEqual(original, driver['PROBE'])
        pages = lifetime['probe'](track_pages=True)
        self.assertLess(pages.index('Return failed'), pages.index('new WeakRef(page)'))
        self.assertEqual(pages.count('window.find(query)'), 1)
        controls = lifetime['probe'](track_pages=True, controls=True)
        self.assertNotIn('.deref()', controls)
        self.assertEqual(controls.count('new WeakRef('), 6)
        self.assertEqual(controls.split('  const page = reader')[0], pages.split('  const page = reader')[0])

    def test_peak_uses_one_complete_reading_per_visit_and_includes_close(self):
        events = [dict(open=10, visible=18), dict(open=30, visible=40)]
        rows = [[0, 99, 1, 1, 1], [10, 8, 1, 1, 1], [25, 2, 9, 1, 1],
                [30, 1, 9, 3, 1], [45, 1, 2, 3, 1]]
        peaks = lifetime['visit_peaks']
        self.assertEqual(peaks(rows, events), [rows[2], rows[3]])
        for bad in [rows[:-1], rows[::-1], rows + [[60, 10, 0, 1, 1]]]:
            with self.assertRaises(ValueError):
                peaks(bad, events)

    def test_opt_out_requires_a_fresh_disposable_profile(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(Path, 'home', return_value=Path(tmp)):
            with self.assertRaises(ValueError):
                self.trace.profile('app.sidelit.desktop')
            app = 'app.sidelit.scorro-b'
            directory = Path(tmp) / 'Library/Application Support' / app / 'recovery'
            directory.parent.mkdir(parents=True)
            directory.symlink_to(Path(tmp) / 'missing')
            with self.assertRaises(ValueError):
                self.trace.profile(app)
            directory.unlink()
            self.trace.profile(app)
            self.assertEqual(self.trace.file, directory / 'session.json')
            self.assertTrue(directory.is_dir())
            with self.assertRaises(ValueError):
                self.trace.profile(app)

    def test_visibility_must_precede_close_and_wall_clock_is_removed(self):
        self.trace.origin = 10000
        self.trace.events = [dict(open=10, close=90, home=120)]
        visit = dict(wall=10005, ready=30, searchStart=35, dispatch=15, findThroughFrames=28)
        result = self.trace.attach(dict(samples=[visit.copy()]))['samples'][0]
        self.assertNotIn('wall', result)
        self.assertEqual(result['events']['visible'], 68)
        with self.assertRaises(ValueError):
            self.trace.attach(dict(samples=[dict(visit, findThroughFrames=55)]))


owners = runpy.run_path(str(Path(__file__).parents[1] / 'bench/engines/mac-owners.py'))


class OwnersTest(unittest.TestCase):
    def test_layout_arms_change_only_promotion_during_drawing(self):
        auto = owners['layout_probe'](False)
        self.assertEqual(auto.replace('if (!false)', 'if (!true)'), owners['layout_probe'](True))
        self.assertIn('No partial layout', auto)
        start = '  const wall ='
        end = '  return { wall,'
        original = owners['probe']('native')
        self.assertIn(original[original.index(start):original.index(end)], auto)

    def test_summary_rejects_missing_teardown_and_nonempty_closed_wrapper(self):
        row = [0] + [False] * (len(owners['COLUMNS']) - 1)
        observations = [(t, [row] * 20) for t in (3200, 15200)]
        record = dict(samples=[dict(events={'home': 100}, findThroughFrames=25)] * 20,
                      focus=dict(focusSamples=14, focusStolen=0, visibleWindows=0),
                      reachable=observations, recovery=True, mode='native', columns=owners['COLUMNS'],
                      strategy='untouched', teardown=[0] * 20)
        owners['validate'](record)
        for changes in (dict(teardown=[]), dict(teardown=[None] * 20), dict(mode='read')):
            with self.assertRaises(ValueError):
                owners['validate']({**record, **changes})
        row[0] = 1
        with self.assertRaises(ValueError):
            owners['validate'](record)

    def test_matching_the_return_deadline_leaves_search_and_readiness_untouched(self):
        for mode in ('native', 'indexed'):
            source = owners['probe'](mode, matched=True)
            self.assertLess(source.index('Wrong or offscreen result'), source.index('Missed return deadline'))
            self.assertLess(source.index('const returnedAt'), source.index('Close search'))
            self.assertEqual(source.replace(owners['HOLD'], '').replace('wall, returnedAt,', 'wall,'),
                             owners['probe'](mode))

    def test_both_search_paths_verify_the_result_before_tracking(self):
        for mode in ('indexed', 'native'):
            source = owners['probe'](mode)
            begin = '  const firstProse ='
            end = '  if (mode === "indexed") {\n    // Leave'
            original = driver['PROBE']
            self.assertIn(original[original.index(begin):original.index(end)], source)
            self.assertEqual(source.count('window.find(query)'), 1)
            self.assertLess(source.index('const earlyObject'), source.index('const wall'))
            self.assertLess(source.index('Return failed'), source.index('new WeakRef'))
            self.assertNotIn('.deref()', source)

    def test_reading_includes_scroll_and_return_without_search_times(self):
        source = owners['probe']('read')
        for token in ('window.find(', 'findStart', 'findThroughFrames', 'findPanel'):
            self.assertNotIn(token, source)
        self.assertLess(source.index('const ready'), source.index('setTimeout'))
        self.assertLess(source.index('Scroll stalled'), source.index('Return failed'))
        with patch.object(lifetime['trial'], 'processes', return_value={}):
            trace = lifetime['Trace'](Path('test'), True)
        trace.origin = 1000
        trace.events = [dict(open=10, close=100, home=120)]
        sample = trace.attach(dict(mode='read', samples=[dict(wall=1005, ready=40)]))['samples'][0]
        self.assertEqual(sample['events'], dict(open=10, start=5, ready=45, close=100, home=120))
        self.assertNotIn('wall', sample)

    def test_disposal_diagnostic_operates_only_on_removed_groups_after_return(self):
        original = owners['probe']('native')
        self.assertNotIn('new MutationObserver', original)
        for strategy in ('untouched', 'groups', 'paragraphs'):
            source = owners['probe']('native', strategy)
            self.assertLess(source.index('Return failed'), source.index('new MutationObserver'))
            self.assertLess(source.index('removed.some(el => el.isConnected)'), source.index('replaceChildren()'))
            self.assertEqual(source.replace(owners['DISPOSE'].replace('STRATEGY', json.dumps(strategy)), ''), original)
        with self.assertRaises(ValueError):
            owners['probe']('native', 'unknown')


class WrappingTest(unittest.TestCase):
    def test_geometry_checks_follow_native_result_verification(self):
        wrapping = runpy.run_path(str(Path(__file__).parents[1] / 'bench/engines/mac-wrapping.py'))
        for kind in ['geometry', *wrapping['CSS']]:
            probe = wrapping['probe'](kind)
            self.assertEqual(probe.count('window.find(query)'), 1)
            self.assertLess(probe.index('window.find(query)'), probe.index('Wrong or offscreen result'))
            self.assertLess(probe.index('Wrong or offscreen result'), probe.index('const stats ='))

    def test_peaks_exclude_incomplete_samples_and_separate_reopens(self):
        peaks = memory['trial'].visit_peaks
        visits = [dict(bytes=1, visit=v, ready=2, findThroughFrames=3) for v in ['open', 'reopen']]
        samples = [(0, dict(app=99, web=1)), (10, dict(app=1, web=5)), (15, dict(web=90)),
                   (20, dict(app=3, web=2)), (30, dict(app=4, web=4)), (35, dict(app=1, web=2))]
        rows = peaks([10, 30], visits, samples, {'app', 'web'})
        self.assertEqual([(r['peakBytes'], r['maxGapMs']) for r in rows], [(6, 10), (8, 5)])
        with self.assertRaises(ValueError):
            peaks([10, 30], visits, samples[:-1], {'app', 'web'})


navigation = runpy.run_path(str(Path(__file__).parents[1] / 'bench/engines/mac-navigation.py'))


class NavigationTest(unittest.TestCase):
    def test_cadence_changes_only_the_wait_after_visible_result(self):
        for kind in ('base', 'wrap', 'pretty'):
            source = navigation['probe'](kind)
            paced = navigation['probe'](kind, cadence=True)
            self.assertNotIn('hold interval', source)
            self.assertEqual(paced.count('window.find(query)'), 1)
            anchor = source.index('const findGap = gap;') + len('const findGap = gap;')
            self.assertEqual(paced[:anchor], source[:anchor])
            self.assertIn('Wrong or offscreen result', source[:anchor])
            self.assertIn('hold interval', paced[anchor:])
            self.assertTrue(paced.endswith(source[anchor:]))

    def test_edits_follow_initial_verification_and_keep_back_and_scroll(self):
        source = navigation['probe']('edits')
        edits = navigation['EDITS']
        self.assertEqual(source.replace(edits, '').replace('return { edits, firstProse,', 'return { firstProse,'),
                         driver['PROBE'])
        self.assertLess(source.index('Wrong or offscreen result'), source.index(edits))
        self.assertLess(source.index(edits), source.index('Close search'))


stages = runpy.run_path(str(Path(__file__).parents[1] / 'bench/engines/mac-stages.py'))
pressure = runpy.run_path(str(Path(__file__).parents[1] / 'bench/engines/mac-pressure.py'))


class StagesTest(unittest.TestCase):
    def test_home_requires_a_complete_process_family_and_both_orders(self):
        data = {key: 2**20 for key in lifetime['COMPONENTS']}
        self.assertEqual(stages['home_footprint'](dict(homeBytes=data)), 4)
        data.pop('com.apple.WebKit.GPU')
        with self.assertRaises(ValueError):
            stages['home_footprint'](dict(homeBytes=data))
        with self.assertRaises(ValueError):
            stages['summarize']([dict(variant='home', bundle='app.sidelit.scorro-' + arm) for arm in 'baab'])

    def test_pool_only_changes_lifetime_of_completed_workers(self):
        for pool in (True, False):
            source = pressure['probe'](pool)
            self.assertIn('if (' + json.dumps(pool) + ' && complete && !spare)', source)
            self.assertIn('spare.key === String(args[0])', source)
            self.assertIn('parser: {...window.parserCounts}', source)
            self.assertEqual(source.count('window.find(query)'), 1)
            self.assertIn('Wrong or offscreen result', source)

    def test_bridge_stops_observing_fetch_at_the_open_command(self):
        source = stages['probe']('bridge')
        self.assertIn('convertFileSrc("open_document", "ipc")', source)
        self.assertLess(source.index('url !== openCommand'), source.index('window.fetch = fetchFile'))
        self.assertLess(source.index('window.fetch = fetchFile'), source.index('times.request'))
        self.assertLess(source.index('times.request'), source.index('times.headers'))
        self.assertIn('value instanceof ArrayBuffer', source)

    def test_truncated_or_reversed_pairs_are_not_complete(self):
        for order in ['b', 'baa', 'abba']:
            with self.assertRaises(ValueError):
                stages['summarize']([dict(variant='indexed', bundle='app.sidelit.scorro-' + arm) for arm in order])

    def test_budget_is_strict_and_misses_count_from_one(self):
        self.assertEqual(stages['target']([210, 170, 200, 199], 200),
                         dict(n=4, median=199.5, worst=210, misses=[1, 3]))

    def test_switching_uses_a_strictly_prior_sample_and_stops_at_home(self):
        run = dict(samples=[dict(events=dict(start=0, visible=7, home=10)),
                            dict(events=dict(start=20, visible=25, home=35))],
                   memory=[[t, 2**20 * mib, 0, 0, 0] for t, mib in
                           [(1, 450), (7, 460), (19, 500), (20, 620), (30, 600), (40, 650)]])
        self.assertEqual(stages['switching'](run), dict(switches=1, alreadyAtBudget=1,
                         maxAgeMs=1, maxBeforeMiB=500, peaksFromVisible=1,
                         firstPeakMiB=460, medianPeakMiB=540, activePeakMiB=620, peakVisit=2, visitsAtBudget=1))

    def test_measure_the_original_find_and_check_exact_visible_text(self):
        for kind in stages['CSS']:
            probe = stages['probe'](kind)
            self.assertEqual(probe.count('window.find(query)'), 1)
            self.assertLess(probe.index('findStart = performance.now()'), probe.index('window.find(query)'))
            self.assertLess(probe.index('window.find(query)'), probe.index('scrollIntoView'))
            self.assertLess(probe.index('Wrong or offscreen result'), probe.index('const findThroughFrames'))
            self.assertNotIn('window.find =', probe)
            self.assertEqual('Worker.prototype.postMessage = post' in probe, kind == 'worker')
            if kind == 'indexed':
                self.assertLess(probe.index('firstFrame = await frame()'), probe.index('inPane(firstTarget'))
                self.assertLess(probe.index('inPane(firstTarget'), probe.index('Wrong or offscreen result'))
            else:
                self.assertNotIn('firstTarget', probe)
            if kind == 'settled':
                self.assertLess(probe.index('setTimeout(r, 5000)'), probe.index('findStart = performance.now()'))

    def test_report_simultaneous_peak_and_keep_reading_separate(self):
        run = dict(mode='read', samples=[dict(events=dict(ready=100, close=200, home=300))],
                   memory=[[t, 2**20 * app, 2**20 * web, 2**20, 2**20] for t, app, web in
                           [(90, 10, 3), (210, 3, 11), (295, 1, 2), (3301, 3, 4), (15300, 1, 1)]])
        summary = stages['footprint'](run)
        self.assertEqual(summary['peakMiB'], 16)
        self.assertEqual(summary['maxGapMs'], 11999)
        self.assertEqual(summary['appAndWebMiB'], {'ready': [10, 3], 'close': [3, 11], 'home': [1, 2],
                                                  '+3s': [3, 4], '+15s': [1, 1]})
        run['memory'].pop()
        with self.assertRaises(ValueError):
            stages['footprint'](run)


class RegionTest(unittest.TestCase):
    def test_late_finalizers_are_counted_only_on_delivery(self):
        outstanding = runpy.run_path(str(Path(__file__).parents[1] / 'bench/engines/mac-regions.py'))['outstanding']
        run = dict(columns=['model', 'control'], samples=[dict(events=dict(home=t)) for t in (10, 20, 30)],
                   released=[[20, 1, 0], [31, 3, 0], [9, 1, 1]])
        self.assertEqual(outstanding(run, 'model'), [1, 1, 2, 1])
        self.assertEqual(outstanding(run, 'control'), [0, 1, 2, 2])


    def test_only_named_webcontent_dirty_columns_survive(self):
        parse = runpy.run_path(str(Path(__file__).parents[1] / 'bench/engines/mac-regions.py'))['regions']
        summary = """Path: /private/example
Physical footprint:        591.7M
Physical footprint (peak): 1.1G
WebKit Malloc metadata      256.1M   752K   720K   0K
WebKit Malloc               451.3M   328.0M 222.1M 0K
owned unmapped (graphics)   297.6M   297.6M 8192K  0K
"""
        self.assertEqual(parse(summary), dict(physical=591.7, highWater=1126.4,
                                               mallocDirty=222.1, graphicsDirty=8))
        with self.assertRaises(ValueError):
            parse(summary.replace('WebKit Malloc ', 'Unused '))


class OpeningCheckpointTest(unittest.TestCase):
    def test_check_both_text_copies_and_their_original_hash_before_close(self):
        import hashlib
        check = runpy.run_path(str(Path(__file__).parents[1] / 'bench/engines/mac-checkpoint.py'))['Check']
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            text = '\ufeffLine\r\n🙂\x00'
            trace = check(folder, text.encode())
            trace.file = folder / 'session.json'
            stored = dict(path=str(trace.path), mode='rendered', text=text,
                          disk=dict(text=text, hash=hashlib.sha256(text.encode()).hexdigest()))
            session = dict(active=str(trace.path), documents=[stored])
            record = dict(version=1, enabled=True, session=session)
            trace.file.write_text(json.dumps(record))
            trace.mark('close')
            for obj, key in [(stored, 'text'), (stored['disk'], 'text'), (stored['disk'], 'hash'),
                             (stored, 'path'), (session, 'active'), (record, 'version')]:
                old, obj[key] = obj[key], 'different'
                trace.file.write_text(json.dumps(record))
                with self.assertRaises(RuntimeError):
                    trace.mark('close')
                obj[key] = old
            self.assertEqual(trace.count, 1)


class SurfaceComparisonTest(unittest.TestCase):
    surface = runpy.run_path(str(Path(__file__).parents[1] / 'bench/engines/mac-surface.py'))

    def test_unmounted_text_cannot_count_as_native_search_or_full_readiness(self):
        probe = self.surface['probe']
        with self.assertRaises(ValueError):
            probe('slots', 'native')
        with self.assertRaises(ValueError):
            probe('full', 'indexed', True)
        indexed = probe('slots', 'indexed')
        self.assertIn('reader.dataset.state !== "drawing" || !reader.querySelector("[data-pending]")', indexed)
        self.assertNotIn('if (window.find(query))', indexed)
        self.assertIn('if (window.find(query))', probe('slots', 'indexed', True))
        self.assertNotIn('window.find', probe('slots', 'read'))
        self.assertIn('Wrong or offscreen result', indexed)
        self.assertIn('Return failed', indexed)

    def test_opt_out_is_a_separate_workload_with_verified_writes(self):
        runs = []
        for enabled in (True, False, False, True):
            run = SwitchingReportTest.session('a', False)
            run.update(negative=False, mode='indexed', variant='slots', recovery=enabled)
            if not enabled:
                run['writes'] = []
            for s in run['samples']:
                s.update(ready=25, pending=500, mounted=126)
            runs.append(run)
        summarize = self.surface['summarize']
        self.assertEqual([r['recovery'] for r in summarize(runs)], [True, False, False, True])
        with patch.dict(runs[1], writes=[[1, 1]]), self.assertRaises(ValueError):
            summarize(runs)
        with self.assertRaises(ValueError):
            summarize(runs[1:] + runs[:1])

    def test_snapshot_comparison_requires_recovery_and_correct_profiles(self):
        runs = []
        for role in 'abba':
            run = SwitchingReportTest.session(role, False)
            run.update(negative=False, mode='indexed', variant='slots', snapshot=role == 'b')
            for sample in run['samples']:
                sample.update(ready=25, pending=500, mounted=126)
            runs.append(run)
        summarize = self.surface['summarize']
        self.assertEqual([r['snapshot'] for r in summarize(runs)], [False, True, True, False])
        for changes in [dict(writes=[]), dict(build='a'), dict(snapshot=False)]:
            with patch.dict(runs[1], changes), self.assertRaises(ValueError):
                summarize(runs)

    def test_verify_four_sessions_and_separate_navigation_and_readiness(self):
        runs = []
        for role in 'baab':
            run = SwitchingReportTest.session(role, False)
            run.update(negative=False, mode='indexed', variant='full' if role == 'b' else 'slots')
            run['samples'] = run['samples'][:20]
            run['memory'] = run['memory'][:40] + [run['memory'][-1]]
            run['memory'][-1][0] = run['samples'][-1]['events']['home'] + 15000
            for s in run['samples']:
                s.update(ready=25, pending=int(role == 'a'), mounted=1000 if role == 'b' else 100)
            runs.append(run)
        summarize = self.surface['summarize']
        result = summarize(runs)
        self.assertEqual(result[0]['ready'], [25, 25])
        self.assertEqual(result[1]['navigable'], [25, 25])
        self.assertNotIn('ready', result[1])
        self.assertEqual(result[1]['over'], 20)
        for bad in [runs[:-1], [runs[0], runs[3], runs[2], runs[1]]]:
            with self.assertRaises(ValueError):
                summarize(bad)
        for changes in [dict(negative=True), dict(mode='native'), dict(recovery=False)]:
            with patch.dict(runs[1], changes), self.assertRaises(ValueError):
                summarize(runs)
        for changes in [dict(pending=0), dict(mounted=1000), dict(sha256='other')]:
            with patch.dict(runs[1]['samples'][0], changes), self.assertRaises(ValueError):
                summarize(runs)


class CoreTextComparisonTest(unittest.TestCase):
    renderer = runpy.run_path(str(Path(__file__).parents[1] / 'bench/engines/mac-core-text.py'))

    @patch('builtins.print')
    def test_real_reader_must_match_reference_pixels(self, output):
        reference = dict(opening='first', destination='last', lines=20, blocks=10000)
        runs = [[dict(reference, readMs=1, previewMs=3, completeMs=100, findMs=2, target=9998,
                      activeBytes=100, peakBytes=150) for _ in range(100)] for _ in range(2)]
        summarize = self.renderer['summarize_reader']
        summarize(runs, reference)
        self.assertEqual(output.call_count, 2)
        for changes in [dict(opening='other'), dict(destination='other'), dict(readMs=5), dict(target=10000)]:
            with patch.dict(runs[0][5], changes), self.assertRaises(ValueError):
                summarize(runs, reference)

    def test_switching_files_have_distinct_headings_at_constant_size(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            report = root / 'report.md'
            report.write_bytes(b'## Observation 640\nMiddle\n')
            self.renderer['variants'](root)
            data = {p.read_bytes() for p in root.glob('report??.md')}
            self.assertEqual(len(data), 50)
            self.assertTrue(all(len(item) == report.stat().st_size for item in data))
            report.write_bytes(b'No matching heading')
            with self.assertRaises(ValueError):
                self.renderer['variants'](root)

    def test_projected_blocks_are_addressed_in_bytes(self):
        blocks = [dict(text='a🙂中'), dict(text='e\u0301\nline'), dict(text='')]
        target = dict(block=0, start=1, end=3)
        data = self.renderer['directory'](dict(blocks=blocks, version=1, target=target))
        header, payload = data.split(b'\n', 1)
        offsets = json.loads(header)['offsets']
        self.assertEqual(json.loads(header)['target'], target)
        self.assertEqual(offsets[-1], len(payload))
        self.assertEqual([json.loads(payload[a:b]) for a, b in zip(offsets, offsets[1:])], blocks)

    @patch('builtins.print')
    def test_equal_drawings_and_distinct_layout_ownership(self, output):
        def sample(policy):
            return dict(blocks=100, lines=14, measuredLines=0 if policy in ('direct', 'window') else 500,
                        cachedLines=500 if policy == 'all' else 0, opening='abc', destination='def',
                        peakBytes=20, activeBytes=15, decodeMs=1, openingMs=2, destinationMs=1, prepareMs=4)

        runs = [dict(policy=policy, samples=[sample(policy) for _ in range(20)])
                for policy in self.renderer['ORDER']]
        summarize = self.renderer['summarize']
        summarize(runs)
        self.assertEqual(output.call_count, 8)
        for changes in [dict(opening='different'), dict(destination='other'), dict(cachedLines=500),
                        dict(measuredLines=0), dict(peakBytes=19), dict(decodeMs=3)]:
            with patch.dict(runs[2]['samples'][5], changes), self.assertRaises(ValueError):
                summarize(runs)
        with self.assertRaises(ValueError):
            summarize(runs[:-1])


class TextViewComparisonTest(unittest.TestCase):
    driver = runpy.run_path(str(Path(__file__).parents[1] / 'bench/engines/mac-text-view.py'))

    @patch('builtins.print')
    def test_viewport_hashes_selection_and_lifetime_peak(self, output):
        run = self.driver
        with self.assertRaises(ValueError):
            run['decode']('lazy', b'{"visit":0}\n')
        runs = []
        for mode, count in run['ORDER']:
            rows = [dict(visit=i, blocks=10, characters=30, selection=28, activeBytes=4,
                         peakBytes=5, previewMs=1, parseMs=2, installMs=1, readyMs=5,
                         lookupMs=4, searchMs=6, returnMs=2, scrollMs=1, opening='start',
                         destination=mode, scrolled='lower') for i in range(count)]
            data = '\n'.join(map(json.dumps, rows + [dict(finalPeakBytes=7)]))
            runs.append(run['decode'](mode, data))
        summarize = run['summarize']
        summarize(runs)
        self.assertEqual(output.call_count, 6)
        with self.assertRaises(ValueError):
            summarize(runs[:-1])
        for changes in [dict(visit=5), dict(activeBytes=6), dict(peakBytes=6), dict(lookupMs=7),
                        dict(selection=27), dict(readyMs=3), dict(opening='stale'),
                        dict(scrolled='start'), dict(destination='full')]:
            with patch.dict(runs[-1]['samples'][4], changes), self.assertRaises(ValueError):
                summarize(runs)
        with patch.dict(runs[0], finalPeakBytes=4), self.assertRaises(ValueError):
            summarize(runs)

    @patch('builtins.print')
    def test_stale_or_missing_replacements_fail(self, output):
        check = self.driver['replacements']
        samples = [dict(requests=i * 3, readyMs=400, middleMs=12, peakBytes=50) for i in range(1, 51)]
        check(samples)
        output.assert_called_once()
        with self.assertRaises(ValueError):
            check(samples[1:])
        for changes in [dict(requests=4), dict(peakBytes=41), dict(middleMs=0)]:
            with patch.dict(samples[1], changes), self.assertRaises(ValueError):
                check(samples)

    @patch('builtins.print')
    def test_position_clocks_include_verification_and_both_layouts(self, output):
        check = self.driver['positions']
        runs = [dict(mode=m, samples=[dict(lookup=2, glyphs=3, reveal=4, accessibility=1, total=10)
                                      for _ in range(7)]) for m in self.driver['POSITIONS']]
        check(runs)
        self.assertEqual(output.call_count, 4)
        with patch.dict(runs[1]['samples'][3], total=9), self.assertRaises(ValueError):
            check(runs)
        with patch.dict(runs[2], mode='lazy'), self.assertRaises(ValueError):
            check(runs)
