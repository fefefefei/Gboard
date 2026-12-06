import os
from pathlib import Path
import plistlib
import subprocess
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]
DEVELOPMENT_IDENTITY = 'com.fefefefei.Gboard.dev'
RELEASE_IDENTITY = 'com.fefefefei.Gboard'
TEST_IDENTITY = 'com.fefefefei.Gboard.test'
LAUNCHER = '#!/bin/bash\nprintf "run\\n" >> "$TEST_CALLS"\n'
STUBBED_STEPS = '''
build_dev_app() { echo build >> "$TEST_CALLS"; return "${TEST_BUILD_STATUS:-0}"; }
refresh_dev_resources() { echo resources >> "$TEST_CALLS"; }
sign_dev_app() { echo sign >> "$TEST_CALLS"; return "${TEST_SIGN_STATUS:-0}"; }
quit_running_dev_app() { echo quit >> "$TEST_CALLS"; }
'''
QUITTING_STEPS = STUBBED_STEPS.replace('quit_running_dev_app() { echo quit >> "$TEST_CALLS"; }\n', '') + '''
quit_gboard_pids() {
    for pid in "$@"; do
        if ! /usr/bin/grep -Fxq "$pid" "$TEST_PIDS"; then
            printf 'Refusing unknown test PID %s\\n' "$pid" >&2
            return 1
        fi
    done
    printf "quit %s\\n" "$*" >> "$TEST_CALLS"
    for pid in "$@"; do kill "$pid" 2>/dev/null; done
}
'''


def make_app(app, identity):
    macos = app / 'Contents/MacOS'
    macos.mkdir(parents=True, exist_ok=True)
    with (app / 'Contents/Info.plist').open('wb') as stream:
        plistlib.dump({'CFBundleIdentifier': identity, 'CFBundleExecutable': 'Gboard'}, stream)
    return macos / 'Gboard'


class RunDevTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with tempfile.TemporaryDirectory(prefix='gboard-dev-test-fake-') as directory:
            binary = Path(directory) / 'Gboard'
            compiled = subprocess.run(['cc', '-o', str(binary), str(ROOT / 'scripts/fake_gboard.c')], text=True, capture_output=True)
            if compiled.returncode:
                raise RuntimeError(f'cannot compile the fake Gboard process: {compiled.stderr}')
            cls.fake_binary = binary.read_bytes()

    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix='gboard-dev-test-')
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.build = self.root / 'build'
        self.calls = self.root / 'calls'
        self.pids = self.root / 'pids'
        self.processes = []
        self.addCleanup(self.stop_processes)

    def dev_app(self):
        return self.build / 'dev/DerivedData/Build/Products/Debug/Gboard.app'

    def run_script(self, args=(), steps=STUBBED_STEPS, executable=True, identity=DEVELOPMENT_IDENTITY, **settings):
        if executable:
            launcher = make_app(self.dev_app(), identity)
            launcher.write_text(LAUNCHER)
            launcher.chmod(0o755)
        self.calls.unlink(missing_ok=True)
        self.pids.write_text(''.join(f'{process.pid}\n' for process in self.processes))
        env = {**os.environ, 'TEST_REPO': str(ROOT), 'GBOARD_BUILD_DIR': str(self.build),
               'TEST_CALLS': str(self.calls), 'TEST_PIDS': str(self.pids), **settings}
        isolate_candidates = 'gboard_pids() { cat "$TEST_PIDS"; }\n'
        result = subprocess.run(['bash', '-c', 'source "$TEST_REPO/scripts/run-dev.sh"\n' + isolate_candidates + steps + '\nrun_dev "$@"',
                                 'run-dev-test', *args], env=env, capture_output=True, text=True)
        return result, self.calls.read_text().splitlines() if self.calls.exists() else []

    def start_process(self, executable):
        executable.parent.mkdir(parents=True, exist_ok=True)
        executable.write_bytes(self.fake_binary)
        executable.chmod(0o755)
        process = subprocess.Popen([str(executable)])
        self.processes.append(process)
        return process

    def stop_processes(self):
        for process in self.processes:
            process.kill()
            process.wait()

    def test_default_builds_then_runs_the_development_app(self):
        result, calls = self.run_script()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(calls, ['build', 'resources', 'sign', 'quit', 'run'])

    def test_webui_refresh_reuses_the_binary(self):
        result, calls = self.run_script(['--no-build'])
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(calls, ['resources', 'sign', 'quit', 'run'])

    def test_missing_binary_leaves_the_running_app_untouched(self):
        result, calls = self.run_script(['--no-build'], executable=False)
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

    def test_app_without_the_development_identity_is_never_launched(self):
        result, calls = self.run_script(['--no-build'], identity=RELEASE_IDENTITY)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(calls, [])
        self.assertIn(RELEASE_IDENTITY, result.stderr)

    def test_release_and_test_host_processes_are_left_running(self):
        self.start_process(make_app(self.root / 'Applications/Gboard.app', RELEASE_IDENTITY))
        self.start_process(make_app(self.build / 'test/DerivedData/Build/Products/Debug/Gboard.app', TEST_IDENTITY))
        result, calls = self.run_script(steps=QUITTING_STEPS)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(calls, ['build', 'resources', 'sign', 'run'])
        self.assertTrue(all(process.poll() is None for process in self.processes))

    def test_development_identity_process_elsewhere_is_quit_by_its_identity(self):
        bundle = self.root / 'outer.app/Elsewhere/Gboard.app'
        make_app(bundle, DEVELOPMENT_IDENTITY)
        pid = self.start_process(bundle / 'Contents/Frameworks/Helper/Gboard').pid
        result, calls = self.run_script(steps=QUITTING_STEPS)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(calls, ['build', 'resources', 'sign', f'quit {pid}', 'run'])

    def test_external_development_process_is_not_a_candidate(self):
        candidate = self.root / 'owned/Gboard.app'
        other = self.root / 'external/Gboard.app'
        make_app(candidate, DEVELOPMENT_IDENTITY)
        make_app(other, DEVELOPMENT_IDENTITY)
        candidate_pid = self.start_process(candidate / 'Contents/MacOS/Gboard').pid
        external = self.start_process(other / 'Contents/MacOS/Gboard')
        self.processes.remove(external)
        self.addCleanup(lambda: (external.kill(), external.wait()))
        steps = STUBBED_STEPS.replace('quit_running_dev_app() { echo quit >> "$TEST_CALLS"; }\n', '') + """
quit_gboard_pids() { printf 'quit %s\n' "$*" >> "$TEST_CALLS"; }
wait_for_pids_to_exit() { :; }
"""
        result, calls = self.run_script(steps=steps)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(calls, ['build', 'resources', 'sign', f'quit {candidate_pid}', 'run'])
        self.assertIsNone(external.poll())

    def test_quit_rejects_unknown_pid_before_killing_any_process(self):
        candidate = self.root / 'owned/Gboard.app'
        other = self.root / 'external/Gboard.app'
        make_app(candidate, DEVELOPMENT_IDENTITY)
        make_app(other, DEVELOPMENT_IDENTITY)
        owned = self.start_process(candidate / 'Contents/MacOS/Gboard')
        external = self.start_process(other / 'Contents/MacOS/Gboard')
        self.processes.remove(external)
        self.addCleanup(lambda: (external.kill(), external.wait()))
        steps = QUITTING_STEPS + '\ngboard_pids() { cat "$TEST_PIDS"; echo "$TEST_EXTERNAL_PID"; }\n'
        result, calls = self.run_script(steps=steps, TEST_EXTERNAL_PID=str(external.pid))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Refusing unknown test PID', result.stderr)
        self.assertEqual(calls, ['build', 'resources', 'sign'])
        self.assertIsNone(owned.poll())
        self.assertIsNone(external.poll())

    def test_process_inside_the_dev_bundle_is_quit_even_without_a_readable_identity(self):
        pid = self.start_process(self.dev_app() / 'Contents/Helpers/Gboard').pid
        result, calls = self.run_script(steps=QUITTING_STEPS)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(calls, ['build', 'resources', 'sign', f'quit {pid}', 'run'])


if __name__ == '__main__':
    unittest.main()
