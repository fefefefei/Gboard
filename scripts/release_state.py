#!/usr/bin/env python3
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path


def now_utc() -> str:
    return datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def load_state(path: Path) -> dict:
    if not path.is_file():
        return {}
    return json.loads(path.read_text())


def save_state(path: Path, state: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(state, indent=2) + '\n')


def cmd_record_package(args) -> None:
    state_file = Path(args.output_dir) / 'release-state.json'
    existing = load_state(state_file)
    same_commit = existing.get('commit') == args.commit
    state = {
        'commit': args.commit,
        'version': args.version,
        'buildNumber': args.build_number,
        'archive': args.archive,
        'sha256': args.sha256,
        'packagedAt': now_utc(),
        'ciUrl': existing.get('ciUrl') if same_commit else None,
        'releaseUrl': existing.get('releaseUrl') if same_commit else None,
        'updatedAt': now_utc(),
    }
    save_state(state_file, state)
    print(f'Release state: {state_file}')


def cmd_update(args) -> None:
    state_file = Path(args.state_file)
    state = load_state(state_file)
    if args.ci_url is not None:
        state['ciUrl'] = args.ci_url
    if args.release_url is not None:
        state['releaseUrl'] = args.release_url
    state['updatedAt'] = now_utc()
    save_state(state_file, state)
    print(json.dumps(state, indent=2))


def cmd_show(args) -> None:
    state_file = Path(args.state_file)
    print(json.dumps(load_state(state_file), indent=2))


def main() -> None:
    parser = argparse.ArgumentParser(description='Manage resumable release state.')
    sub = parser.add_subparsers(dest='command', required=True)

    rec = sub.add_parser('record-package')
    rec.add_argument('--output-dir', required=True)
    rec.add_argument('--commit', required=True)
    rec.add_argument('--version', required=True)
    rec.add_argument('--build-number', required=True)
    rec.add_argument('--archive', required=True)
    rec.add_argument('--sha256', required=True)

    upd = sub.add_parser('update')
    upd.add_argument('--state-file', required=True)
    upd.add_argument('--ci-url')
    upd.add_argument('--release-url')

    shw = sub.add_parser('show')
    shw.add_argument('--state-file', required=True)

    args = parser.parse_args()
    if args.command == 'record-package':
        cmd_record_package(args)
    elif args.command == 'update':
        cmd_update(args)
    else:
        cmd_show(args)


if __name__ == '__main__':
    main()
