#!/usr/bin/env python3
"""Read release version metadata and render release notes."""

import argparse
import json
from pathlib import Path
import re
import sys

SEMVER_RE = re.compile(r'^\d+\.\d+\.\d+$')
BUILD_NUMBER_RE = re.compile(r'^\d+$')
MARKETING_VERSION_RE = re.compile(r'^\s*MARKETING_VERSION:\s*"?([^"#\n]+?)"?\s*(?:#.*)?$', re.MULTILINE)
CURRENT_PROJECT_VERSION_RE = re.compile(r'^\s*CURRENT_PROJECT_VERSION:\s*"?([^"#\n]+?)"?\s*(?:#.*)?$', re.MULTILINE)
PLACEHOLDER_RE = re.compile(r'\{\{[^{}]+\}\}')


def parse_version_info(
    project_yml_text: str,
    version_override: str = '',
    build_number_override: str = '',
    run_number: str = '',
) -> dict[str, str]:
    """Extract and validate MARKETING_VERSION and CURRENT_PROJECT_VERSION."""
    version_match = MARKETING_VERSION_RE.search(project_yml_text)
    if not version_match:
        raise ValueError('MARKETING_VERSION not found in project.yml')
    base_version = version_match.group(1).strip()
    if not SEMVER_RE.fullmatch(base_version):
        raise ValueError(f'Invalid MARKETING_VERSION: {base_version!r}')

    build_match = CURRENT_PROJECT_VERSION_RE.search(project_yml_text)
    if not build_match:
        raise ValueError('CURRENT_PROJECT_VERSION not found in project.yml')
    base_build = build_match.group(1).strip()
    if not BUILD_NUMBER_RE.fullmatch(base_build):
        raise ValueError(f'Invalid CURRENT_PROJECT_VERSION: {base_build!r}')

    clean_version = version_override.strip()
    if clean_version:
        if clean_version.startswith(('v', 'V')):
            clean_version = clean_version[1:]
        if not SEMVER_RE.fullmatch(clean_version):
            raise ValueError(f'Invalid version override: {version_override!r}')
        version = clean_version
    else:
        version = base_version

    clean_build = build_number_override.strip()
    clean_run_number = run_number.strip()
    if clean_build:
        if not BUILD_NUMBER_RE.fullmatch(clean_build):
            raise ValueError(f'Invalid build number override: {build_number_override!r}')
        build_number = clean_build
    elif version != base_version and clean_run_number:
        if not BUILD_NUMBER_RE.fullmatch(clean_run_number):
            raise ValueError(f'Invalid run number: {run_number!r}')
        build_number = str(int(base_build) + int(clean_run_number))
    else:
        build_number = base_build

    return {
        'version': version,
        'buildNumber': build_number,
        'tag': f'v{version}',
    }


def render_release_notes(
    template_text: str,
    version: str,
    generated_notes: str = '',
    summary: str = '',
) -> str:
    """Fill the release notes template and validate no placeholders remain."""
    if not SEMVER_RE.fullmatch(version):
        raise ValueError(f'Invalid version: {version!r}')

    clean_summary = summary.strip()
    clean_generated = generated_notes.strip()
    if clean_summary and clean_generated:
        body = f'{clean_summary}\n\n{clean_generated}'
    elif clean_generated:
        body = clean_generated
    elif clean_summary:
        body = clean_summary
    else:
        body = '包含最新主线变更。'

    rendered = template_text.replace('{{版本号}}', version).replace('{{本版更新摘要}}', body)
    remaining = PLACEHOLDER_RE.findall(rendered)
    if remaining:
        raise ValueError(f'Unreplaced placeholders remain: {remaining}')
    return rendered.rstrip() + '\n'


def cmd_read_version(args: argparse.Namespace) -> None:
    text = Path(args.project_yml).read_text(encoding='utf-8')
    info = parse_version_info(
        text,
        version_override=args.version,
        build_number_override=args.build_number,
        run_number=args.run_number,
    )
    print(json.dumps(info))


def cmd_render(args: argparse.Namespace) -> None:
    template_text = Path(args.template).read_text(encoding='utf-8')
    generated_text = ''
    if args.generated_notes:
        generated_path = Path(args.generated_notes)
        if generated_path.is_file():
            generated_text = generated_path.read_text(encoding='utf-8')
    rendered = render_release_notes(
        template_text=template_text,
        version=args.version,
        generated_notes=generated_text,
        summary=args.summary or '',
    )
    output_path = Path(args.output)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(rendered, encoding='utf-8')


def run_self_test() -> None:
    sample_yml = """
targets:
  Gboard:
    settings:
      base:
        MARKETING_VERSION: "0.4.1"
        CURRENT_PROJECT_VERSION: "8"
"""
    assert parse_version_info(sample_yml) == {
        'version': '0.4.1',
        'buildNumber': '8',
        'tag': 'v0.4.1',
    }
    assert parse_version_info(sample_yml, version_override='0.5.0', run_number='2') == {
        'version': '0.5.0',
        'buildNumber': '10',
        'tag': 'v0.5.0',
    }
    assert parse_version_info(sample_yml, version_override='v0.5.0', run_number='2') == {
        'version': '0.5.0',
        'buildNumber': '10',
        'tag': 'v0.5.0',
    }
    assert parse_version_info(
        sample_yml,
        version_override='0.5.0',
        build_number_override='12',
        run_number='2',
    ) == {
        'version': '0.5.0',
        'buildNumber': '12',
        'tag': 'v0.5.0',
    }

    for bad_yml in (
        'CURRENT_PROJECT_VERSION: "8"\n',
        'MARKETING_VERSION: "0.4"\nCURRENT_PROJECT_VERSION: "8"\n',
        'MARKETING_VERSION: "0.4.1"\n',
        'MARKETING_VERSION: "0.4.1"\nCURRENT_PROJECT_VERSION: "abc"\n',
    ):
        try:
            parse_version_info(bad_yml)
        except ValueError:
            pass
        else:
            raise AssertionError(f'Expected ValueError for {bad_yml!r}')

    for bad_version in ('0.5', 'vv0.5.0', 'abc'):
        try:
            parse_version_info(sample_yml, version_override=bad_version)
        except ValueError:
            pass
        else:
            raise AssertionError(f'Expected ValueError for version_override={bad_version!r}')

    try:
        parse_version_info(sample_yml, version_override='0.5.0', build_number_override='abc')
    except ValueError:
        pass
    else:
        raise AssertionError('Expected ValueError for invalid build_number_override')

    template = '# Gboard {{版本号}}\n\n{{本版更新摘要}}\n\nDownload `Gboard-v{{版本号}}-macos-arm64.zip`\n'
    only_generated = render_release_notes(template, '0.5.0', generated_notes='## What\'s Changed\n* Fix bug\n')
    assert '# Gboard 0.5.0' in only_generated
    assert 'Download `Gboard-v0.5.0-macos-arm64.zip`' in only_generated
    assert "* Fix bug" in only_generated

    both = render_release_notes(template, '0.5.0', generated_notes='* PR #90', summary='重点优化发布流程。')
    assert '重点优化发布流程。\n\n* PR #90' in both

    fallback = render_release_notes(template, '0.5.0', generated_notes='', summary='   ')
    assert '包含最新主线变更。' in fallback

    try:
        render_release_notes(template + '{{未知字段}}', '0.5.0', generated_notes='notes')
    except ValueError:
        pass
    else:
        raise AssertionError('Expected ValueError for leftover placeholder')


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description='Release version and notes helper.')
    parser.add_argument('--self-test', action='store_true', help='Run built-in unit checks.')
    sub = parser.add_subparsers(dest='command')

    read_ver = sub.add_parser('read-version')
    read_ver.add_argument('--project-yml', required=True)
    read_ver.add_argument('--version', default='')
    read_ver.add_argument('--build-number', default='')
    read_ver.add_argument('--run-number', default='')

    render = sub.add_parser('render')
    render.add_argument('--template', required=True)
    render.add_argument('--version', required=True)
    render.add_argument('--generated-notes', default='')
    render.add_argument('--summary', default='')
    render.add_argument('--output', required=True)
    return parser


def main() -> None:
    parser = build_parser()
    args = parser.parse_args()
    if args.self_test:
        run_self_test()
        return
    if args.command == 'read-version':
        cmd_read_version(args)
    elif args.command == 'render':
        cmd_render(args)
    else:
        parser.print_help(sys.stderr)
        sys.exit(1)


if __name__ == '__main__':
    main()
