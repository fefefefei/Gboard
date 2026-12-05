import os
from pathlib import Path
import subprocess
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]
SCRIPT = '''
source "$TEST_REPO/scripts/run-dev.sh"
build_dev_app() { echo build >> "$TEST_CALLS"; return "${TEST_BUILD_STATUS:-0}"; }
refresh_dev_resources() { echo resources >> "$TEST_CALLS"; }
sign_dev_app() { echo sign >> "$TEST_CALLS"; return "${TEST_SIGN_STATUS:-0}"; }
quit_running_gboard() { echo quit >> "$TEST_CALLS"; }
run_dev "$@"
'''


class RunDevTests(unittest.TestCase):
    def run_script(self, args=(), binary=True, **settings):
        with tempfile.TemporaryDirectory(prefix='gboard-dev-test-') as directory:
            root = Path(directory)
            executable = root / 'DerivedData/Build/Products/Debug/Gboard.app/Contents/MacOS/Gboard'
            if binary:
                executable.parent.mkdir(parents=True)
                executable.write_text('#!/bin/bash\nprintf "run:%s\\n" "$GBOARD_DEV_RUN" >> "$TEST_CALLS"\n')
                executable.chmod(0o755)
            calls = root / 'calls'
            env = {**os.environ, 'TEST_REPO': str(ROOT), 'GBOARD_BUILD_DIR': directory,
                   'TEST_CALLS': str(calls), **settings}
            result = subprocess.run(['bash', '-c', SCRIPT, 'run-dev-test', *args],
                                    env=env, capture_output=True, text=True)
            return result, calls.read_text().splitlines() if calls.exists() else []

    def test_default_builds_then_runs_the_process_with_dev_environment(self):
        result, calls = self.run_script()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(calls, ['build', 'resources', 'sign', 'quit', 'run:1'])

    def test_webui_refresh_reuses_the_binary(self):
        result, calls = self.run_script(['--no-build'])
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(calls, ['resources', 'sign', 'quit', 'run:1'])

    def test_missing_binary_leaves_the_running_app_untouched(self):
        result, calls = self.run_script(['--no-build'], binary=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(calls, [])
        self.assertIn('Debug executable missing', result.stderr)

    def test_build_or_sign_failure_leaves_the_running_app_untouched(self):
        for settings, expected in [({'TEST_BUILD_STATUS': '7'}, ['build']),
                                   ({'TEST_SIGN_STATUS': '7'}, ['build', 'resources', 'sign'])]:
            with self.subTest(settings=settings):
                result, calls = self.run_script(**settings)
                self.assertEqual(result.returncode, 7)
                self.assertEqual(calls, expected)

    def test_invalid_arguments_do_not_start_a_build(self):
        for args in [['--unknown'], ['--no-build', 'extra'], ['', 'extra']]:
            with self.subTest(args=args):
                result, calls = self.run_script(args)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(calls, [])


if __name__ == '__main__':
    unittest.main()
