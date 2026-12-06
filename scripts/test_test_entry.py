import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]
# 有意与 test.sh 的名单分开抄录；读取对方的名单会让下面的断言恒真
PURE_LOGIC_TESTS = ['BoardEngineTests', 'BoardPlacementCalculatorTests', 'BoardIdentityTests',
                    'NativeNotificationSyncPlanTests', 'NativeNotificationActionRouteTests', 'GboardBridgeTests',
                    'BoardPresentationSpringTests']
WINDOW_TESTS = ['GboardWebKitTests', 'DesktopBoardLayoutTests', 'DesktopBoardResizeTests', 'GboardSystemServicesTests']
ENTRY = '''
source "$TEST_REPO/scripts/test.sh"
static_checks() { echo static >> "$TEST_CALLS"; }
web_tests() { echo "web $*" >> "$TEST_CALLS"; }
script_tests() { echo "scripts $*" >> "$TEST_CALLS"; }
build_tests() { echo "build $*" >> "$TEST_CALLS"; }
test_entry "$@"
'''
XCODEBUILD_STUB = '''
start=$(python3 -c 'import time; print(time.monotonic())')
printf "xcodebuild %s\\n" "$*" >> "$TEST_CALLS"
sleep "${XCODEBUILD_SECONDS:-0}"
printf "%s\\n" "${XCODEBUILD_OUTPUT-Executed 1 test, with 0 failures}"
end=$(python3 -c 'import time; print(time.monotonic())')
printf "window %s %s\\n" "$start" "$end" >> "$TEST_CALLS"
exit "${XCODEBUILD_STATUS:-0}"
'''

def write_executable(path, body):
    path.write_text(f'#!/bin/bash\n{body}\n')
    path.chmod(0o755)


class Sandbox(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix='gboard-test-entry-')
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.repo = self.root / 'repo'
        self.build = self.root / 'build'
        self.calls_file = self.root / 'calls'
        self.bin = self.root / 'bin'
        self.bin.mkdir()

    def touch(self, path, seconds, content):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)
        os.utime(path, (seconds, seconds))

    def install_repo(self, *scripts):
        # 被测脚本在沙箱仓库里运行，测试不会改动真实仓库的工程状态
        (self.repo / 'scripts').mkdir(parents=True)
        for name in scripts:
            shutil.copy(ROOT / 'scripts' / name, self.repo / 'scripts' / name)
        self.touch(self.repo / 'Sources/main.swift', 100, 'print(1)\n')
        self.touch(self.repo / 'project.yml', 100, 'name: Gboard\n')
        self.touch(self.repo / 'Gboard.xcodeproj/project.pbxproj', 200, '/* main.swift */\n')

    def environment(self):
        return {**os.environ, 'PATH': f'{self.bin}:{os.environ["PATH"]}', 'TEST_REPO': str(self.repo),
                'GBOARD_BUILD_DIR': str(self.build), 'TEST_CALLS': str(self.calls_file)}

    def recorded(self):
        return self.calls_file.read_text().splitlines() if self.calls_file.exists() else []


class TestEntryTests(Sandbox):
    def setUp(self):
        super().setUp()
        self.install_repo('test.sh', 'build-core.sh')
        classes = PURE_LOGIC_TESTS + WINDOW_TESTS
        self.touch(self.repo / 'Tests/ExampleTests.swift', 100,
                   '\n'.join(f'final class {name}: XCTestCase {{}}' for name in classes))
        write_executable(self.bin / 'xcodebuild', XCODEBUILD_STUB)
        write_executable(self.bin / 'xcodegen', ':')

    def run_entry(self, args=(), **settings):
        return subprocess.run(['bash', '-c', ENTRY, 'test-entry-test', *args], env={**self.environment(), **settings},
                              capture_output=True, text=True)

    def start_entry(self, args=(), **settings):
        return subprocess.Popen(['bash', '-c', ENTRY, 'test-entry-test', *args], env={**self.environment(), **settings},
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)

    def xcodebuild_calls(self):
        return [line for line in self.recorded() if line.startswith('xcodebuild ')]

    def lock(self):
        return self.build / '.locks/test.lock'

    def test_default_tier_runs_only_static_checks(self):
        result = self.run_entry()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.recorded(), ['static'])
        self.assertFalse(self.lock().exists())

    def test_full_tier_in_actions_runs_all_existing_layers(self):
        result = self.run_entry(['full'], GITHUB_ACTIONS='true')
        self.assertEqual(result.returncode, 0, result.stderr)
        calls = self.recorded()
        self.assertEqual(calls[:3], ['static', 'web GboardBridge palette',
                                    'scripts test_verify_source test_run_dev test_test_entry'])
        self.assertEqual(len(self.xcodebuild_calls()), 1)
        self.assertNotIn('-only-testing', self.xcodebuild_calls()[0])
        self.assertEqual(calls[-1], 'build ')

    def test_full_tier_is_rejected_locally_before_running_anything(self):
        result = self.run_entry(['full'], GITHUB_ACTIONS='')
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.recorded(), [])
        self.assertIn('only in GitHub Actions', result.stderr)

    def test_static_tier_runs_checks_only_and_never_takes_the_test_lock(self):
        result = self.run_entry(['static'])
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.recorded(), ['static'])
        self.assertFalse(self.lock().exists())

    def test_unit_tier_runs_only_pure_logic_tests_in_the_test_workbench(self):
        result = self.run_entry(['unit'])
        self.assertEqual(result.returncode, 0, result.stderr)
        calls = self.recorded()
        self.assertEqual(calls[0], 'static')
        self.assertFalse(any(line.startswith('build ') for line in calls))
        command, = self.xcodebuild_calls()
        self.assertIn(f'-derivedDataPath {self.build}/test/DerivedData ', command)
        self.assertIn('GBOARD_IDENTITY_SUFFIX=.test', command)
        for name in PURE_LOGIC_TESTS:
            self.assertIn(f'-only-testing:GboardTests/{name}', command)
        for name in WINDOW_TESTS:
            self.assertNotIn(f'-only-testing:GboardTests/{name}', command)

    def test_unknown_tier_fails_before_running_anything(self):
        for args in [['fast'], ['static', 'extra'], ['web', 'missing'], ['scripts', '../missing'],
                     ['xctest'], ['build', 'one', 'two'], ['full', 'extra']]:
            with self.subTest(args=args):
                self.calls_file.unlink(missing_ok=True)
                result = self.run_entry(args)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(self.recorded(), [])
                self.assertIn('Usage: bash scripts/test.sh', result.stderr)

    def test_unit_can_select_one_logic_test_method(self):
        result = self.run_entry(['unit', 'BoardEngineTests/testExample'])
        self.assertEqual(result.returncode, 0, result.stderr)
        command, = self.xcodebuild_calls()
        self.assertIn('-only-testing:GboardTests/BoardEngineTests/testExample', command)
        self.assertNotIn('-only-testing:GboardTests/BoardIdentityTests', command)

    def test_unit_rejects_window_tests_and_xctest_rejects_unknown_classes(self):
        for args in [['unit', 'DesktopBoardLayoutTests'], ['xctest', 'MissingTests'],
                     ['xctest', '-skip-testing:GboardTests'], ['xctest', '../BoardEngineTests']]:
            with self.subTest(args=args):
                result = self.run_entry(args)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(self.recorded(), [])

    def test_xctest_selects_window_tests_without_the_fast_suites(self):
        result = self.run_entry(['xctest', 'DesktopBoardLayoutTests', 'GboardWebKitTests'])
        self.assertEqual(result.returncode, 0, result.stderr)
        command, = self.xcodebuild_calls()
        self.assertIn('-only-testing:GboardTests/DesktopBoardLayoutTests', command)
        self.assertIn('-only-testing:GboardTests/GboardWebKitTests', command)
        self.assertFalse(any(line.startswith(('web ', 'scripts ', 'build ')) for line in self.recorded()))

    def test_web_scripts_and_build_forward_only_the_selected_tests(self):
        for args, expected in [(['web', 'palette'], 'web palette'),
                               (['scripts', 'test_test_entry'], 'scripts test_test_entry'),
                               (['build', 'packaging'], 'build packaging')]:
            with self.subTest(args=args):
                self.calls_file.unlink(missing_ok=True)
                result = self.run_entry(args)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(self.recorded(), ['static', expected])

    def test_zero_executed_tests_fails_instead_of_reporting_success(self):
        result = self.run_entry(['xctest', 'BoardEngineTests/testMissing'],
                                XCODEBUILD_OUTPUT='Executed 0 tests, with 0 failures')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('No XCTest ran', result.stderr)
        self.assertFalse(self.lock().exists())

    def test_xcodebuild_failure_fails_the_tier_and_quotes_the_log(self):
        result = self.run_entry(['full'], GITHUB_ACTIONS='true', XCODEBUILD_STATUS='65', XCODEBUILD_OUTPUT='error: boom')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('error: boom', result.stderr)
        self.assertIn(str(self.build / 'test/logs/xctest.log'), result.stderr)
        self.assertFalse(any(line.startswith('build ') for line in self.recorded()))
        self.assertFalse(self.lock().exists())

    def test_failure_summary_quotes_assertions_without_system_noise(self):
        noise = '\n'.join(f'error: Error Domain=Noise connection {index} interrupted' for index in range(60))
        output = f'{noise}\n/Users/x/Tests/FooTests.swift:12: error: -[FooTests.testA] : XCTAssertTrue failed\n' \
                 "Test Case '-[GboardTests.FooTests testA]' failed (1.0 seconds)."
        result = self.run_entry(['full'], GITHUB_ACTIONS='true', XCODEBUILD_STATUS='65', XCODEBUILD_OUTPUT=output)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('FooTests.swift:12: error: -[FooTests.testA] : XCTAssertTrue failed', result.stderr)
        self.assertIn("Test Case '-[GboardTests.FooTests testA]' failed", result.stderr)
        self.assertNotIn('Error Domain=Noise', result.stderr)
        self.assertFalse(self.lock().exists())

    def test_concurrent_runs_wait_for_each_other(self):
        runs = [self.start_entry(['unit'], XCODEBUILD_SECONDS='1'), self.start_entry(['unit'])]
        results = [run.communicate() for run in runs]
        for run, (_, stderr) in zip(runs, results):
            self.assertEqual(run.returncode, 0, stderr)
        windows = sorted(tuple(map(float, line.split()[1:])) for line in self.recorded() if line.startswith('window '))
        self.assertEqual(len(windows), 2)
        self.assertGreaterEqual(windows[1][0], windows[0][1] - 0.05)
        self.assertTrue(any('Waiting for process' in stderr for _, stderr in results))

    def test_lock_left_by_a_dead_process_is_reclaimed(self):
        self.lock().parent.mkdir(parents=True)
        dead = subprocess.Popen(['sleep', '0'])
        dead.wait()
        self.lock().write_text(f'{dead.pid}\n')
        run = self.start_entry(['unit'])
        try:
            _, stderr = run.communicate(timeout=20)
        except subprocess.TimeoutExpired:
            run.kill()
            self.fail('the stale lock of a dead process was not reclaimed')
        self.assertEqual(run.returncode, 0, stderr)
        self.assertNotIn('Waiting for process', stderr)
        self.assertEqual(len(self.xcodebuild_calls()), 1)

    def test_lock_held_by_a_live_process_keeps_waiting(self):
        holder = subprocess.Popen(['/bin/sleep', '60'])
        try:
            self.lock().parent.mkdir(parents=True)
            self.lock().write_text(f'{holder.pid}\n')
            run = self.start_entry(['unit'])
            try:
                run.communicate(timeout=3)
            except subprocess.TimeoutExpired:
                run.kill()
                run.communicate()
            else:
                self.fail('the test run did not wait for the live lock holder')
            self.assertEqual(self.xcodebuild_calls(), [])
        finally:
            holder.kill()
            holder.wait()

    def test_lock_retries_when_the_previous_holder_just_released(self):
        attempts = self.root / 'link-attempts'
        write_executable(self.bin / 'ln', f'''
echo x >> "{attempts}"
if (( $(wc -l < "{attempts}") <= 2 )); then exit 1; fi
exec /bin/ln "$@"
''')
        result = self.run_entry(['unit'])
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn('Cannot take', result.stderr)
        self.assertEqual(len(self.xcodebuild_calls()), 1)
        self.assertFalse(self.lock().exists())

    def test_lock_that_cannot_be_created_fails_instead_of_looping(self):
        write_executable(self.bin / 'ln', 'exit 1')
        run = self.start_entry(['unit'])
        try:
            _, stderr = run.communicate(timeout=20)
        except subprocess.TimeoutExpired:
            run.kill()
            run.communicate()
            self.fail('the entry kept retrying a lock it cannot create')
        self.assertNotEqual(run.returncode, 0)
        self.assertIn('Cannot take the test lock', stderr)
        self.assertEqual(self.xcodebuild_calls(), [])


class EnsureProjectTests(Sandbox):
    def setUp(self):
        super().setUp()
        self.install_repo('build-core.sh')
        write_executable(self.bin / 'xcodegen', 'echo generate >> "$TEST_CALLS"')

    def generate(self):
        self.calls_file.unlink(missing_ok=True)
        result = subprocess.run(['bash', '-c', 'set -Eeuo pipefail; source "$1/scripts/build-core.sh"; ensure_project',
                                 'ensure-project-test',
                                 str(self.repo)], env=self.environment(),
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        return self.recorded()

    def prime(self):
        self.generate()

    def test_project_of_unknown_origin_is_regenerated_once_then_left_alone(self):
        self.assertEqual(self.generate(), ['generate'])
        self.assertEqual(self.generate(), [])

    def test_up_to_date_project_is_not_regenerated(self):
        self.prime()
        self.assertEqual(self.generate(), [])

    def test_missing_source_directories_do_not_fail_in_strict_mode(self):
        shutil.rmtree(self.repo / 'Sources')
        self.assertEqual(self.generate(), ['generate'])

    def test_edited_project_spec_regenerates_the_project(self):
        self.prime()
        self.touch(self.repo / 'project.yml', 100, 'name: Gboard\noptions:\n  deploymentTarget:\n    macOS: "15.0"\n')
        self.assertEqual(self.generate(), ['generate'])

    def test_new_source_file_regenerates_the_project(self):
        self.prime()
        self.touch(self.repo / 'Sources/GboardSystem/BoardIdentity.swift', 300, 'enum BoardIdentity {}\n')
        self.assertEqual(self.generate(), ['generate'])

    def test_new_file_sharing_its_name_with_an_existing_file_regenerates_the_project(self):
        self.prime()
        self.touch(self.repo / 'Sources/GboardSystem/main.swift', 300, 'print(2)\n')
        self.assertEqual(self.generate(), ['generate'])

    def test_moved_source_file_regenerates_the_project(self):
        self.prime()
        (self.repo / 'Sources/GboardSystem').mkdir()
        os.rename(self.repo / 'Sources/main.swift', self.repo / 'Sources/GboardSystem/main.swift')
        self.assertEqual(self.generate(), ['generate'])

    def test_deleted_source_file_regenerates_the_project(self):
        self.prime()
        (self.repo / 'Sources/main.swift').unlink()
        self.assertEqual(self.generate(), ['generate'])

    def test_edited_source_file_already_in_the_project_does_not_regenerate(self):
        self.prime()
        self.touch(self.repo / 'Sources/main.swift', 300, 'print(2)\n')
        self.assertEqual(self.generate(), [])


class CISigningTests(Sandbox):
    def test_local_and_self_hosted_runners_are_rejected_before_creating_files(self):
        self.install_repo('ci-signing.sh')
        for actions, runner in [('', ''), ('true', 'self-hosted')]:
            with self.subTest(actions=actions, runner=runner):
                result = subprocess.run(['bash', str(self.repo / 'scripts/ci-signing.sh')],
                                        env={**self.environment(), 'GITHUB_ACTIONS': actions,
                                             'RUNNER_ENVIRONMENT': runner, 'RUNNER_TEMP': str(self.root / 'runner'),
                                             'GITHUB_ENV': str(self.root / 'env')}, capture_output=True, text=True)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('disposable GitHub Actions runner', result.stderr)
                self.assertFalse((self.root / 'runner').exists())
                self.assertFalse((self.root / 'env').exists())


class BuildFilterTests(Sandbox):
    def test_unmatched_filter_fails_instead_of_reporting_zero_passed_as_success(self):
        self.install_repo('test_build_scripts.sh', 'build-core.sh')
        result = subprocess.run(['bash', str(self.repo / 'scripts/test_build_scripts.sh'), '__missing_test__'],
                                env=self.environment(), capture_output=True, text=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('No build-script test matches', result.stderr)


class HookInstallationTests(Sandbox):
    def setUp(self):
        super().setUp()
        self.install_repo('setup-dev.sh')
        hooks = self.repo / '.githooks'
        hooks.mkdir()
        shutil.copy(ROOT / '.githooks/pre-commit', hooks / 'pre-commit')
        write_executable(self.repo / 'scripts/test.sh',
                         'printf "%s\\n" "$*" >> "$TEST_CALLS"; exit "${STATIC_STATUS:-0}"')
        subprocess.run(['git', 'init', '-q', str(self.repo)], env=self.environment(), check=True)

    def environment(self):
        return {**super().environment(), 'GIT_CONFIG_NOSYSTEM': '1', 'GIT_CONFIG_GLOBAL': '/dev/null'}

    def install_hooks(self):
        return subprocess.run(['bash', str(self.repo / 'scripts/setup-dev.sh')],
                              env=self.environment(), capture_output=True, text=True)

    def commit(self, **settings):
        subprocess.run(['git', '-C', str(self.repo), 'add', '.'], env=self.environment(), check=True)
        return subprocess.run(['git', '-C', str(self.repo), '-c', 'user.name=hook-test',
                               '-c', 'user.email=hook-test@localhost', '-c', 'commit.gpgsign=false',
                               'commit', '-qm', 'snapshot'], env={**self.environment(), **settings},
                              capture_output=True, text=True)

    def test_installed_hook_runs_only_static_on_commit(self):
        for _ in range(2):
            result = self.install_hooks()
            self.assertEqual(result.returncode, 0, result.stderr)
        result = self.commit()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.recorded(), ['static'])

    def test_failed_static_check_blocks_commit(self):
        self.assertEqual(self.install_hooks().returncode, 0)
        result = self.commit(STATIC_STATUS='1')
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.recorded(), ['static'])
        head = subprocess.run(['git', '-C', str(self.repo), 'rev-parse', '--verify', 'HEAD'],
                              env=self.environment(), capture_output=True)
        self.assertNotEqual(head.returncode, 0)

    def test_existing_hook_configuration_is_preserved(self):
        subprocess.run(['git', '-C', str(self.repo), 'config', 'core.hooksPath', 'existing-hooks'],
                       env=self.environment(), check=True)
        result = self.install_hooks()
        self.assertNotEqual(result.returncode, 0)
        configured = subprocess.run(['git', '-C', str(self.repo), 'config', '--get', 'core.hooksPath'],
                                    env=self.environment(), capture_output=True, text=True, check=True)
        self.assertEqual(configured.stdout.strip(), 'existing-hooks')


if __name__ == '__main__':
    unittest.main()
