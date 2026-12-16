#!/usr/bin/env python3
"""跨端设计令牌生成器（Spec #88 阶段 2，Issue #91 AC1/AC2）。

DesignTokens/tokens.json 是跨端共享参数的唯一来源：base 层存原始值，
semantic 层按设计意图引用 base 并声明各端输出名。渲染产物：
- WebUI/styles/tokens.generated.css
- WebUI/modules/design-tokens.js
- Sources/GboardCore/DesignTokens.generated.swift

生成产物禁止手改；scripts/verify-architecture.py 以 tokens/generated-drift
规则重新渲染并逐字节比对，任何漂移都会失败。无新增运行时依赖。

用法：
  python3 scripts/design_tokens.py                 # 按来源重新生成产物
  python3 scripts/design_tokens.py --self-test     # 运行内置契约自测
  python3 scripts/design_tokens.py --root DIR      # 指定仓库根目录
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent

TOKEN_SOURCE = 'DesignTokens/tokens.json'
OUTPUTS = (
    'WebUI/styles/tokens.generated.css',
    'WebUI/modules/design-tokens.js',
    'Sources/GboardCore/DesignTokens.generated.swift',
)

GENERATED_BANNER = '由 scripts/design_tokens.py 从 DesignTokens/tokens.json 生成：跨端共享令牌唯一来源，禁止手改，漂移由 verify-architecture.py 逐字节比对拦截。'

UNIT_CSS = {'px': '{}px', 'ms': '{}ms'}
UNIT_SWIFT = {'px': ('CGFloat', '{}'), 'ms': ('TimeInterval', '{}')}
OUTPUT_KINDS = {'css', 'js', 'swift'}


def load_source(root: Path) -> dict:
    path = root / TOKEN_SOURCE
    try:
        source = path.read_text()
    except FileNotFoundError as exc:
        raise ValueError(f'token source missing: {path}') from exc
    try:
        tokens = json.loads(source)
    except json.JSONDecodeError as exc:
        raise ValueError(f'token source is not valid JSON: {path}: {exc}') from exc
    _validate(tokens)
    return tokens


def render_outputs(tokens: dict) -> dict[str, str]:
    base = tokens['base']
    semantic = tokens['semantic']
    css_lines = []
    js_lines = []
    swift_lines = []
    for name, token in semantic.items():
        raw = base[token['base']]
        for kind, output in token['outputs'].items():
            if kind == 'css':
                css_lines.append(f'  {output}: {css_value(raw)};')
            elif kind == 'js':
                js_lines.append(f'  {output}: {js_value(raw)}')
            elif kind == 'swift':
                swift_lines.append(swift_declaration(name, token, raw, output))
    header = {'css': '/* ' + GENERATED_BANNER + ' */', 'js': '/* ' + GENERATED_BANNER + ' */',
              'swift': '// ' + GENERATED_BANNER}
    return {
        'WebUI/styles/tokens.generated.css':
            header['css'] + '\n\n:root {\n' + '\n'.join(css_lines) + '\n}\n',
        'WebUI/modules/design-tokens.js':
            header['js'] + '\n\nconst DESIGN_TOKENS = {\n' + '\n'.join(js_lines) + '\n};\n\nexport { DESIGN_TOKENS };\n',
        'Sources/GboardCore/DesignTokens.generated.swift':
            header['swift'] + '\n\nimport CoreGraphics\nimport Foundation\n\npublic enum DesignTokens {\n'
            + '\n'.join(swift_lines) + '\n}\n',
    }


def drift_failures(root: Path) -> list[str]:
    source_path = root / TOKEN_SOURCE
    outputs_exist = any((root / rel).is_file() for rel in OUTPUTS)
    if not source_path.is_file():
        if outputs_exist:
            return [f'tokens/generated-drift: 存在生成产物但缺少 {TOKEN_SOURCE}；请恢复令牌唯一来源']
        return []
    try:
        tokens = load_source(root)
    except ValueError as exc:
        return [f'tokens/generated-drift: {exc}']
    expected = render_outputs(tokens)
    failures = []
    for rel, content in expected.items():
        path = root / rel
        if not path.is_file() or path.read_text() != content:
            failures.append(
                f'tokens/generated-drift: {rel} 与 {TOKEN_SOURCE} 重新生成的产物不一致；'
                '请运行 python3 scripts/design_tokens.py，禁止手改生成产物')
    return failures


def self_test() -> bool:
    """渲染契约、漂移判定与来源校验的合法/违规样例自测。"""
    cases: list[tuple[str, bool, str]] = []

    fixture_source = {
        'version': 1,
        'base': {
            'radius.28': {'value': 28, 'unit': 'px'},
            'duration.420': {'value': 420, 'unit': 'ms'},
            'color.gray-500': {'value': '#8E8E93'},
        },
        'semantic': {
            'radius.board': {
                'base': 'radius.28',
                'description': '看板外框圆角',
                'outputs': {'css': '--r-board', 'swift': 'boardCornerRadius'},
            },
            'duration.themeFade': {
                'base': 'duration.420',
                'description': '主题淡变时长',
                'outputs': {'css': '--theme-fade-duration', 'swift': 'themeFadeDuration'},
            },
            'color.tag.default': {
                'base': 'color.gray-500',
                'description': '默认 Tag 颜色',
                'outputs': {'js': 'tagColorDefault', 'swift': 'tagDefaultColor'},
            },
        },
    }

    # 渲染契约：已知字面量逐字节断言（期望值独立于实现）。
    rendered = render_outputs(fixture_source)
    cases.append(('render css exact', rendered.get('WebUI/styles/tokens.generated.css') == (
        '/* ' + GENERATED_BANNER + ' */\n\n'
        ':root {\n'
        '  --r-board: 28px;\n'
        '  --theme-fade-duration: 420ms;\n'
        '}\n'
    ), repr(rendered.get('WebUI/styles/tokens.generated.css'))[:200]))
    cases.append(('render js exact', rendered.get('WebUI/modules/design-tokens.js') == (
        '/* ' + GENERATED_BANNER + ' */\n\n'
        'const DESIGN_TOKENS = {\n'
        "  tagColorDefault: '#8E8E93'\n"
        '};\n\n'
        'export { DESIGN_TOKENS };\n'
    ), repr(rendered.get('WebUI/modules/design-tokens.js'))[:200]))
    cases.append(('render swift exact', rendered.get('Sources/GboardCore/DesignTokens.generated.swift') == (
        '// ' + GENERATED_BANNER + '\n\n'
        'import CoreGraphics\n'
        'import Foundation\n\n'
        'public enum DesignTokens {\n'
        '    /// radius.board：看板外框圆角\n'
        '    public static let boardCornerRadius: CGFloat = 28\n'
        '    /// duration.themeFade：主题淡变时长（秒）\n'
        '    public static let themeFadeDuration: TimeInterval = 0.42\n'
        '    /// color.tag.default：默认 Tag 颜色\n'
        '    public static let tagDefaultColor: String = "#8E8E93"\n'
        '}\n'
    ), repr(rendered.get('Sources/GboardCore/DesignTokens.generated.swift'))[:300]))

    # AC2 证明：改 base 原始值后，CSS 与 Swift 产物同步变化。
    changed = json.loads(json.dumps(fixture_source))
    changed['base']['radius.28']['value'] = 32
    changed_rendered = render_outputs(changed)
    css = changed_rendered.get('WebUI/styles/tokens.generated.css', '')
    swift = changed_rendered.get('Sources/GboardCore/DesignTokens.generated.swift', '')
    cases.append(('radius change reaches css and swift',
                  '--r-board: 32px' in css and 'boardCornerRadius: CGFloat = 32' in swift,
                  f'css={css!r} swift={swift!r}'))

    # 来源校验：semantic 引用不存在的 base 必须报错。
    broken = json.loads(json.dumps(fixture_source))
    del broken['base']['radius.28']
    load_error = ''
    try:
        load_source_bytes = json.dumps(broken)
        parsed = json.loads(load_source_bytes)
        _validate(parsed)
    except ValueError as exc:
        load_error = str(exc)
    cases.append(('semantic unknown base rejected', 'radius.28' in load_error, load_error))

    # 漂移判定：产物与渲染一致通过；改动一个字节、或产物缺失必须失败。
    import tempfile
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        source_path = root / TOKEN_SOURCE
        source_path.parent.mkdir(parents=True)
        source_path.write_text(json.dumps(fixture_source, ensure_ascii=False, indent=2) + '\n')
        for rel, content in render_outputs(json.loads(source_path.read_text())).items():
            path = root / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(content)
        cases.append(('drift pass when outputs match', drift_failures(root) == [],
                      ' | '.join(drift_failures(root))))
        css_path = root / 'WebUI/styles/tokens.generated.css'
        css_path.write_text(css_path.read_text().replace('28px', '24px'))
        failures = drift_failures(root)
        cases.append(('drift fails on stale output',
                      len(failures) == 1 and 'generated-drift' in failures[0]
                      and 'tokens.generated.css' in failures[0]
                      and 'design_tokens.py' in failures[0],
                      ' | '.join(failures)))
        js_path = root / 'WebUI/modules/design-tokens.js'
        js_path.unlink()
        failures = drift_failures(root)
        cases.append(('drift fails on missing output',
                      any('design-tokens.js' in f for f in failures), ' | '.join(failures)))

    ok_all = True
    for label, ok, detail in cases:
        status = 'ok' if ok else 'FAIL'
        print(f'self-test {status}: {label}' + ('' if ok else f' -> {detail}'))
        ok_all = ok_all and ok
    return ok_all


def _validate(tokens: dict) -> None:
    if tokens.get('version') != 1:
        raise ValueError(f'token source version must be 1, got: {tokens.get("version")!r}')
    base = tokens.get('base')
    semantic = tokens.get('semantic')
    if not isinstance(base, dict) or not base:
        raise ValueError("token source must contain a non-empty 'base' object")
    if not isinstance(semantic, dict) or not semantic:
        raise ValueError("token source must contain a non-empty 'semantic' object")
    for name, raw in base.items():
        value = raw.get('value')
        unit = raw.get('unit')
        if unit is not None and unit not in UNIT_CSS:
            raise ValueError(f'base token {name} has unsupported unit: {unit!r}')
        if unit is None and not isinstance(value, str):
            raise ValueError(f'unit-less base token {name} must hold a string value (color/text)')
        if unit is not None and isinstance(value, (int, float)) and not isinstance(value, bool):
            continue
        if unit is not None:
            raise ValueError(f'base token {name} must hold a numeric value for unit {unit!r}')
    for name, token in semantic.items():
        if not isinstance(token.get('description'), str) or not token['description'].strip():
            raise ValueError(f'semantic token {name} must document its design intent in description')
        if token.get('base') not in base:
            raise ValueError(f'semantic token {name} references unknown base token: {token.get("base")!r}')
        outputs = token.get('outputs')
        if not isinstance(outputs, dict) or not outputs:
            raise ValueError(f'semantic token {name} must declare at least one output')
        for kind, output in outputs.items():
            if kind not in OUTPUT_KINDS:
                raise ValueError(f'semantic token {name} declares unknown output kind: {kind!r}')
            if not isinstance(output, str) or not output.strip():
                raise ValueError(f'semantic token {name} has empty output name for {kind}')


def css_value(raw: dict) -> str:
    unit = raw.get('unit')
    if unit is None:
        return str(raw['value'])
    return UNIT_CSS[unit].format(format_number(raw['value']))


def js_value(raw: dict) -> str:
    if raw.get('unit') is None:
        return "'" + raw['value'].replace('\\', '\\\\').replace("'", "\\'") + "'"
    return format_number(raw['value'])


def swift_declaration(name: str, token: dict, raw: dict, output: str) -> str:
    unit = raw.get('unit')
    if unit is None:
        return f'    /// {name}：{token["description"]}\n' \
               f'    public static let {output}: String = "{raw["value"]}"'
    swift_type, pattern = UNIT_SWIFT[unit]
    rendered = format_number(raw['value'] / 1000) if unit == 'ms' else format_number(raw['value'])
    suffix = '（秒）' if unit == 'ms' else ''
    return f'    /// {name}：{token["description"]}{suffix}\n' \
           f'    public static let {output}: {swift_type} = {pattern.format(rendered)}'


def format_number(value) -> str:
    if isinstance(value, int):
        return str(value)
    text = f'{value:.6f}'.rstrip('0').rstrip('.')
    return text if text else '0'


def main() -> int:
    parser = argparse.ArgumentParser(description='Gboard cross-platform design token generator (issue #91)')
    parser.add_argument('--self-test', action='store_true', help='run built-in contract fixtures')
    parser.add_argument('--root', type=Path, default=SCRIPT_DIR.parent, help='repository root (default: auto)')
    args = parser.parse_args()
    if args.self_test:
        return 0 if self_test() else 1
    root = args.root.resolve()
    tokens = load_source(root)
    for rel, content in render_outputs(tokens).items():
        path = root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)
        print(f'generated {rel}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
