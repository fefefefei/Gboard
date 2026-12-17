#!/usr/bin/env python3
"""架构门禁检查器（Spec #88 阶段 1，Issue #90 AC2/AC3/AC4；阶段 3 扩展见 Issue #92）。

扫描 WebUI ES Modules 与 Swift 源码，拦截新增的架构违规：
- deps/js-layer-reverse       ES Module 导入边不得从低层指向高层（层映射见 JS_LAYER_RANK；
                              导入在剥离注释后的代码上识别）。
- motion/direct-spring-write  除 motion.js 外不得写入弹簧字段 .x/.v/.t，不得增删 engine.springs/frameHooks。
                              .x/.v/.t 按语法保守拦截（不限接收对象，几何等同名字段同样命中）；自测钉住该宽度。
- motion/engine-state-write   除 motion.js 外不得写 engine.reduceMotion/timeScale/paused/activeToken 等状态
                              （调试面板经 setDebugClock 公共接口控制）。
- motion/untokenized-spring   除 motion.js 外 mk/tune/acquire 不得使用数字字面量弹簧参数。
- motion/react-frame-state    WebUI/src（dev-preview 除外）不得在共享引擎帧回调（含 modules 的
                              rAF 封装回调）里更新 React state 或派发；帧回调必须内联或指向本文件
                              的无状态函数（无法解析即判违规，fail closed）；不得绕过引擎直接使用
                              requestAnimationFrame。
- deps/assembly-outside-root  组合根专属的装配入口（mountPerspectiveDock/mountFocusCard/
                              mountInitialViewLayer/connectEventEditor/connectAppSettings/
                              connectNativeState/connectInspector）只能在组合根 WebUI/modules/app.js
                              调用；可复用的组件级挂载（如 mountButton）不在管制内。
- workbench/display-copy      GLOSSARY 术语组件只能在规范路径 WebUI/src/components/<Term>.jsx 声明；
                              开发目录（src/dev-preview、dev）不得手搭生产 DOM 骨架（data-module 字面量）。
- workbench/term-mismatch     WebUI/src/dev-preview/registry.json 清单须与 GLOSSARY.md 词条的
                              英文/中文写法、所属 section 与出现顺序一致。
- deps/swift-framework-boundary  GboardCore 禁用 AppKit/WebKit/UIKit，GboardSystem 禁用 WebKit，
                              共享过渡/材质/帧动画文件不得引用 DesktopBoard。
- bridge/execute-bypass       client.execute 仅允许传输层模块与非数据命令（webReady/reportRuntimeError）。
- contracts/motion-contract-coverage  采用公共动效接口（acquire）的模块，共享动效契约测试套件必须存在。
                              采用方集合由源码推导（非 motion.js 内的 .acquire( 调用），覆盖集合由
                              Tests/WebUI/*.test.mjs 的导入推导；不手工维护组件平行清单。
- tokens/generated-drift      生成产物（tokens.generated.css / design-tokens.js / DesignTokens.generated.swift）
                              必须与 DesignTokens/tokens.json 重新渲染的产物逐字节一致；该规则不可进基线，
                              只能通过重新生成修复。

存量偏差记录在 scripts/architecture-baseline.json，键为 (rule, file, anchor)；
anchor 使用函数名/导入目标/调用参数等稳定标识，行号只出现在失败信息里。
当前违规 V 与基线 B 比较：V-B 报 new violation，B-V 报 stale baseline entry，两者都使检查失败。
本脚本没有写入或扩充基线的命令；基线只能在人工审阅的 PR 中修改。

用法：
  python3 scripts/verify-architecture.py                       # 扫描仓库并比对基线
  python3 scripts/verify-architecture.py --self-test           # 运行内置合法/违规样例自测
  python3 scripts/verify-architecture.py --root DIR --baseline FILE   # 针对夹具目录运行
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import design_tokens

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT = SCRIPT_DIR.parent

BASELINE_VERSION = 1

RULE_DESCRIPTIONS = {
    'deps/js-layer-reverse': 'JS 模块导入边从低层指向高层',
    'motion/direct-spring-write': '在 motion.js 之外写入弹簧字段或增删 engine.springs/frameHooks（.x/.v/.t 按语法保守拦截，不限接收对象）',
    'motion/engine-state-write': '在 motion.js 之外写 engine 运行状态',
    'motion/untokenized-spring': '在 motion.js 之外用数字字面量指定弹簧参数',
    'motion/react-frame-state': '在 WebUI/src（dev-preview 除外）的共享引擎帧回调（含 rAF 封装回调）里更新 React state 或派发，或绕过引擎直接使用 requestAnimationFrame',
    'deps/assembly-outside-root': '组合根专属的装配入口在 app.js 之外被调用（可复用的组件级挂载如 mountButton 不在管制内）',
    'workbench/display-copy': '术语组件在规范路径之外声明，或开发目录手搭生产 DOM 骨架（data-module 字面量）',
    'workbench/term-mismatch': 'registry.json 清单与 GLOSSARY.md 的术语写法、所属 section 或出现顺序不一致',
    'workbench/source-truth': 'registry.json 的 source 标注与模块承载身份不一致（React 组件/领域模块/原生宿主/工具）',
    'deps/swift-framework-boundary': 'Swift 模块导入了超出目录边界的框架或引用了越界符号',
    'bridge/execute-bypass': '业务模块绕过 nativeCommand 包装直接调用 client.execute',
    'contracts/motion-contract-coverage': '采用公共动效接口的模块缺少共享动效契约测试套件',
}

# 平铺目录无法从路径分辨层级，按 #112 定案逐文件登记层号：公共机制 1、基础组件 3、
# 领域组件 4、视角与组合根 5、开发工具 6；数据/传输层 0/2 沿用盘点文档 §3.1 的归属。
JS_LAYER_RANK = {
    'WebUI/modules/design-tokens.js': 0,
    'WebUI/modules/icons.js': 0,
    'WebUI/modules/event-note.js': 0,
    'WebUI/modules/record-id.js': 0,
    'WebUI/modules/motion.js': 1,
    'WebUI/modules/view-effects.js': 1,
    'WebUI/modules/glass-edge.js': 1,
    'WebUI/modules/state.js': 2,
    'WebUI/modules/focus-gate.js': 2,
    'WebUI/modules/environment.js': 2,
    'WebUI/modules/board-client.js': 2,
    'WebUI/modules/board-calendar.js': 2,
    'WebUI/modules/preview-board-adapter.js': 2,
    'WebUI/modules/preview-store.js': 2,
    'WebUI/modules/calendar.js': 2,
    'WebUI/modules/native-state.js': 2,
    'WebUI/modules/event-draft.js': 2,
    'WebUI/modules/editor-save.js': 2,
    'WebUI/modules/save-commit.js': 2,
    'WebUI/modules/tag-save.js': 2,
    'WebUI/modules/record-commits.js': 2,
    'WebUI/GboardBridge.js': 2,
    'WebUI/modules/segmented-control.js': 3,
    'WebUI/modules/number-dial.js': 3,
    'WebUI/modules/button.js': 3,
    'WebUI/modules/magical-reveal.js': 3,
    'WebUI/modules/tag.js': 4,
    'WebUI/modules/hold-confirm.js': 4,
    'WebUI/modules/record-components.js': 4,
    'WebUI/modules/focus-card.js': 4,
    'WebUI/modules/record-view.js': 4,
    'WebUI/modules/perspective-dock.js': 4,
    'WebUI/modules/tag-picker.js': 4,
    'WebUI/modules/alert-switch.js': 4,
    'WebUI/modules/analog-clock.js': 4,
    'WebUI/modules/bell-button.js': 4,
    'WebUI/modules/schedule-calendar.js': 4,
    'WebUI/modules/inspector.js': 4,
    'WebUI/modules/app.js': 5,
    'WebUI/modules/desktop-board.js': 5,
    'WebUI/modules/overview.js': 5,
    'WebUI/modules/plans.js': 5,
    'WebUI/modules/overdue-board.js': 5,
    'WebUI/modules/archive-box.js': 5,
    'WebUI/modules/event-editor.js': 5,
    'WebUI/modules/app-settings.js': 5,
    'WebUI/dev/preview-chrome.js': 5,
    'WebUI/dev/palette.js': 6,
    'WebUI/dev/palette-values.js': 6,
    'WebUI/src/components/checkIcon.jsx': 1,
    'WebUI/src/components/focusCardScene.js': 4,
    'WebUI/src/components/BaseButton.jsx': 3,
    'WebUI/src/components/BaseSelection.jsx': 3,
    'WebUI/src/components/NumberDial.jsx': 3,
    'WebUI/src/components/MagicalReveal.jsx': 3,
    'WebUI/src/components/Tag.jsx': 4,
    'WebUI/src/components/TagRail.jsx': 4,
    'WebUI/src/components/HoldConfirmation.jsx': 4,
    'WebUI/src/components/PerspectiveDock.jsx': 4,
    'WebUI/src/components/OverdueTrigger.jsx': 4,
    'WebUI/src/components/FocusCard.jsx': 4,
    'WebUI/src/components/AnalogClock.jsx': 4,
    'WebUI/src/components/AlertSwitch.jsx': 4,
    'WebUI/src/components/TagPicker.jsx': 4,
    'WebUI/src/components/AppSettings.jsx': 5,
    'WebUI/src/components/ArchiveBox.jsx': 5,
    'WebUI/src/components/Plans.jsx': 5,
    'WebUI/src/components/OverdueBoard.jsx': 5,
    'WebUI/src/components/Overview.jsx': 5,
    'WebUI/src/components/EventEditor.jsx': 5,
    'WebUI/src/components/DesktopBoard.jsx': 5,
    'WebUI/src/App.jsx': 5,
    'WebUI/src/components/recordCard.jsx': 4,
    'WebUI/src/dev-preview/preview-switch.js': 5,
    'WebUI/src/dev-preview/hostScenes.js': 5,
    'WebUI/src/dev-preview/sliceStages.jsx': 5,
    'WebUI/src/dev-preview/workbench.jsx': 5,
}


def layer_rank(rel: str):
    return JS_LAYER_RANK.get(rel)

MOTION_OWNER = 'WebUI/modules/motion.js'

EXECUTE_ALLOWED_FILES = {'WebUI/modules/native-state.js', 'WebUI/modules/environment.js', 'WebUI/modules/board-client.js'}
EXECUTE_ALLOWED_COMMANDS = {'webReady', 'reportRuntimeError'}


SWIFT_FORBIDDEN_IMPORTS = {
    'Sources/GboardCore': ('AppKit', 'WebKit', 'UIKit'),
    'Sources/GboardSystem': ('WebKit',),
}
SWIFT_MOTION_FILES = (
    'Sources/GboardSystem/BoardPresentationTransition.swift',
    'Sources/GboardSystem/BoardThemeTransition.swift',
    'Sources/GboardSystem/BoardGlassMaterial.swift',
    'Sources/GboardSystem/BoardFrameAnimating.swift',
)

SPRING_FIELD_WRITE = re.compile(
    r'([A-Za-z_$][\w$]*(?:\[[^\]\[\n]*\]|\.[A-Za-z_$][\w$]*)*)\.(x|v|t)(?![\w$])'
    r'\s*(?:\+=|-=|\*=|/=|=(?!=))')
ENGINE_STATE_PROPS = ('reduceMotion', 'timeScale', 'paused', 'activeToken', 'clock', 'lastNow')
ENGINE_STATE_WRITE = re.compile(
    r'\bengine\s*\.\s*(%s)\s*(?:\+=|-=|\*=|/=|=(?!=))' % '|'.join(ENGINE_STATE_PROPS))
ENGINE_SET_OP = re.compile(r'\bengine\s*\.\s*(springs|frameHooks)\s*\.\s*(add|delete)\b')
MK_CALL = re.compile(r'\bmk\s*\(')
TUNE_CALL = re.compile(r'\btune\s*\(')
ACQUIRE_CALL = re.compile(r'\.\s*acquire\s*\(')
RETARGET_CALL = re.compile(r'\.\s*retarget\s*\(')
CLIENT_EXECUTE = re.compile(r'\bclient\s*\.\s*execute\s*\(')
JS_IMPORT = re.compile(r'\bfrom\s*[\'"]([^\'"\n]+)[\'"]|\bimport\s*(?:\(\s*)?[\'"]([^\'"\n]+)[\'"]')
NUMBER_LITERAL = re.compile(r'^-?\d+(?:\.\d+)?$')

# 帧 回调里的 React state 更新按语法保守拦截：set[A-Z] 命中 useState 派生 setter，
# 排除同名形状的 DOM/引擎公共 API；帧泵（requestAnimationFrame）在 src 内一律由共享引擎独占。
FRAME_STATE_EXCLUDED = ('Attribute', 'Property', 'Timeout', 'Interval', 'Immediate', 'DebugClock')
REACT_STATE_WRITE_CALL = re.compile(
    r'\bset(?!' + '|'.join(f'{name}\\b' for name in FRAME_STATE_EXCLUDED) + r')[A-Z]\w*\s*\(')
DISPATCH_CALL = re.compile(r'\bdispatch\s*\(')
ON_FRAME_CALLBACK = re.compile(r'\bonFrame\s*\(')
REQUEST_ANIMATION_FRAME = re.compile(r'\brequestAnimationFrame\s*\(')
REACT_SRC_PREFIX = 'WebUI/src/'
DEV_PREVIEW_PREFIX = 'WebUI/src/dev-preview/'
# fail closed 的内联回调识别：箭头/async/function 开头，或单参数箭头 `x =>`。
INLINE_CALLBACK = re.compile(r'^(\(|async\s|function\s|[A-Za-z_$][\w$]*\s*=>)')
BARE_IDENTIFIER = re.compile(r'^[A-Za-z_$][\w$]*$')
IMPORT_BINDING = re.compile(r'\bimport\s*\{([^}]*)\}\s*from\s*[\'"]([^\'"\n]+)[\'"]')
EXPORT_LIST = re.compile(r'\bexport\s*\{([^}]*)\}')
EXPORT_FUNCTION = re.compile(r'\bexport\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)')
EXPORT_CONST = re.compile(r'\bexport\s+const\s+([A-Za-z_$][\w$]*)')

ASSEMBLY_ROOT = 'WebUI/modules/app.js'
# 根专属装配入口只允许在 app.js 调用；组件级挂载只允许在其所属 React 组件与声明模块中调用。
ASSEMBLY_CALL = re.compile(
    r'\b(mountFocusCard|mountInitialViewLayer|connectDesktopBoardShell|connectOverview|connectEventEditor|'
    r'connectAppSettings|connectNativeState|connectInspector|connectViewHost)\s*\(')
COMPONENT_MOUNT_OWNERS = {
    'mountPerspectiveDock': {'WebUI/modules/perspective-dock.js', 'WebUI/src/components/PerspectiveDock.jsx'},
    'mountTagPickerSection': {'WebUI/modules/tag-picker.js', 'WebUI/src/components/TagPicker.jsx'},
    'mountScheduleFields': {'WebUI/modules/alert-switch.js', 'WebUI/src/components/AlertSwitch.jsx'},
    'mountAnalogClock': {'WebUI/modules/analog-clock.js', 'WebUI/modules/alert-switch.js', 'WebUI/src/components/AnalogClock.jsx'},
    'mountButton': {'WebUI/modules/button.js', 'WebUI/src/components/BaseButton.jsx'},
    'mountHoldConfirm': {'WebUI/modules/hold-confirm.js', 'WebUI/src/components/HoldConfirmation.jsx'},
    'mountElasticSegmented': {'WebUI/modules/view-effects.js', 'WebUI/modules/segmented-control.js', 'WebUI/src/components/BaseSelection.jsx'},
    'createNumberDial': {'WebUI/modules/number-dial.js', 'WebUI/modules/alert-switch.js', 'WebUI/src/components/AnalogClock.jsx', 'WebUI/src/components/NumberDial.jsx'},
    'mountGenie': {'WebUI/modules/magical-reveal.js', 'WebUI/modules/alert-switch.js', 'WebUI/src/components/MagicalReveal.jsx'},
    'mountGooSplit': {'WebUI/modules/magical-reveal.js', 'WebUI/modules/alert-switch.js', 'WebUI/src/components/MagicalReveal.jsx'},
}
COMPONENT_MOUNT_CALL = re.compile(
    r'\b(' + '|'.join(sorted(COMPONENT_MOUNT_OWNERS)) + r')\s*\(')

DEV_DIRS = ('WebUI/src/dev-preview/', 'WebUI/dev/')
COMPONENTS_DIR = 'WebUI/src/components/'
GLOSSARY_FILE = 'GLOSSARY.md'
WORKBENCH_REGISTRY_FILE = 'WebUI/src/dev-preview/registry.json'
GLOSSARY_SECTION_LINE = re.compile(r'###\s+(.+?)\s*$')
GLOSSARY_TERM_LINE = re.compile(r'\*\*([A-Za-z][^*（）]*?)（([^）]+)）\*\*\s*:')
DATA_MODULE_ATTR = re.compile(r'\bdata-module\b')
MARKUP_WITH_DATA_MODULE = re.compile(r'<\s*/?\s*[A-Za-z][^<>]*\bdata-module\b')

HEAD_FUNC = re.compile(r'\bfunction\s+([A-Za-z_$][\w$]*)\s*\(')
HEAD_ARROW_MULTI = re.compile(r'([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?\((?:[^()]|\([^()]*\))*\)\s*=>\s*\{')
HEAD_ARROW_SINGLE = re.compile(r'([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?[A-Za-z_$][\w$]*\s*=>\s*\{')
HEAD_METHOD = re.compile(r'^[ \t]+([A-Za-z_$][\w$]*)\s*\((?:[^()]|\([^()]*\))*\)\s*\{[ \t]*$', re.MULTILINE)
NON_METHOD_NAMES = {'if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'else', 'do', 'try'}


@dataclass
class Violation:
    rule: str
    file: str
    anchor: str
    line: int
    message: str

    @property
    def key(self) -> tuple[str, str, str]:
        return (self.rule, self.file, self.anchor)


REGEX_PRECEDERS = set('([,:=!&|?{};')


def starts_regex_literal(src: str, pos: int) -> bool:
    """保守判定 pos 处的 `/` 是否为正则字面量起点（紧随注释/字符串之后的代码位）。

    依前置语法位判断：`( , = : [ ! & | ? { ;` 之后、`return` 之后或行首为正则；
    其余（标识符、数字、`)`、`]` 等）按除法处理。残余盲区：`)`/标识符之后也可合法出现
    正则（如 `if (x) /re/.test(s)`、跨行除法），此时正则体会被当作代码或除法扫描——
    引号可能再度开启字符串模式；规则样例与基线评审须留意该类写法。
    """
    j = pos - 1
    while j >= 0 and src[j] in ' \t':
        j -= 1
    if j < 0 or src[j] == '\n':
        return True
    if src[j] in REGEX_PRECEDERS:
        return True
    if src[j].isalpha() or src[j] in '_$':
        k = j
        while k >= 0 and (src[k].isalnum() or src[k] in '_$'):
            k -= 1
        if src[k + 1:j + 1] == 'return':
            return True
    return False


def strip_js_noise(src: str, keep_strings: bool = False) -> str:
    """把注释与字符串/模板/正则字面量内容替换为空格（保留换行与偏移），只留代码结构。

    模板字面量的 ${...} 插值属于代码：其表达式保留，插值语法字符 ${ 与 } 置空。
    正则字面量按 starts_regex_literal 的保守前置位启发式整体跳过（含转义与字符类），
    避免正则体内的引号把剥离器带进字符串模式而截断其后代码；残余盲区见该函数 docstring。
    keep_strings=True 时保留字符串/模板/正则字面量原文（仅剥离注释），供仍需匹配
    字面量内容的扫描使用——如导入目标本身是字符串，须保留才能识别依赖边。
    """
    out = list(src)
    n = len(src)
    stack = ['code']
    brace_depths: list[int] = []
    i = 0
    while i < n:
        mode = stack[-1]
        c = src[i]
        nxt = src[i + 1] if i + 1 < n else ''
        if mode in ('code', 'expr'):
            if c == '/' and nxt == '/':
                stack.append('line')
                i += 2
                continue
            if c == '/' and nxt == '*':
                stack.append('block')
                i += 2
                continue
            if c == '/' and nxt != '/' and nxt != '*' and starts_regex_literal(src, i):
                if not keep_strings:
                    out[i] = ' '
                stack.append('regex')
                i += 1
                continue
            if c in ('\'', '"', '`'):
                if not keep_strings:
                    out[i] = ' '
                stack.append({'\'': 'sq', '"': 'dq', '`': 'tpl'}[c])
                i += 1
                continue
            if mode == 'expr':
                if c == '{':
                    brace_depths[-1] += 1
                elif c == '}':
                    if brace_depths[-1] == 0:
                        stack.pop()
                        brace_depths.pop()
                        if not keep_strings:
                            out[i] = ' '
                    else:
                        brace_depths[-1] -= 1
            i += 1
            continue
        if mode == 'line':
            if c == '\n':
                stack.pop()
            else:
                out[i] = ' '
            i += 1
            continue
        if mode == 'block':
            if c == '*' and nxt == '/':
                out[i] = out[i + 1] = ' '
                stack.pop()
                i += 2
                continue
            if c != '\n':
                out[i] = ' '
            i += 1
            continue
        if mode in ('sq', 'dq'):
            if c == '\\' and i + 1 < n:
                if not keep_strings:
                    out[i] = out[i + 1] = ' '
                i += 2
                continue
            if not keep_strings:
                out[i] = ' '
            if (mode == 'sq' and c == '\'') or (mode == 'dq' and c == '"'):
                stack.pop()
            i += 1
            continue
        if mode in ('regex', 'regex-class'):
            if c == '\\' and i + 1 < n:
                if not keep_strings:
                    out[i] = out[i + 1] = ' '
                i += 2
                continue
            if c == '[' and mode == 'regex':
                if not keep_strings:
                    out[i] = ' '
                stack.append('regex-class')
                i += 1
                continue
            if c == ']' and mode == 'regex-class':
                if not keep_strings:
                    out[i] = ' '
                stack.pop()
                i += 1
                continue
            if c == '/' and mode == 'regex':
                stack.pop()
                i += 1
                continue
            if c != '\n' and not keep_strings:
                out[i] = ' '
            i += 1
            continue
        if mode == 'tpl':
            if c == '\\' and i + 1 < n:
                if not keep_strings:
                    out[i] = out[i + 1] = ' '
                i += 2
                continue
            if c == '`':
                if not keep_strings:
                    out[i] = ' '
                stack.pop()
                i += 1
                continue
            if c == '$' and nxt == '{':
                if not keep_strings:
                    out[i] = out[i + 1] = ' '
                stack.append('expr')
                brace_depths.append(0)
                i += 2
                continue
            if c != '\n' and not keep_strings:
                out[i] = ' '
            i += 1
            continue
    return ''.join(out)


def line_starts(text: str) -> list[int]:
    starts = [0]
    for pos, ch in enumerate(text):
        if ch == '\n':
            starts.append(pos + 1)
    return starts


def line_of(starts: list[int], pos: int) -> int:
    lo, hi = 0, len(starts) - 1
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if starts[mid] <= pos:
            lo = mid
        else:
            hi = mid - 1
    return lo + 1


def collect_function_frames(stripped: str) -> list[tuple[str, int, int]]:
    """按 (函数名, 起始行, 结束行) 收集具名函数体；匿名回调不建立帧。"""
    starts = line_starts(stripped)
    heads: dict[int, str] = {}
    for m in HEAD_FUNC.finditer(stripped):
        depth, j = 0, m.end() - 1
        while j < len(stripped):
            if stripped[j] == '(':
                depth += 1
            elif stripped[j] == ')':
                depth -= 1
                if depth == 0:
                    break
            j += 1
        k = j + 1
        while k < len(stripped) and stripped[k] in ' \t\n':
            k += 1
        if k < len(stripped) and stripped[k] == '{':
            heads.setdefault(k, m.group(1))
    for pattern in (HEAD_ARROW_MULTI, HEAD_ARROW_SINGLE):
        for m in pattern.finditer(stripped):
            heads.setdefault(m.end() - 1, m.group(1))
    for m in HEAD_METHOD.finditer(stripped):
        if m.group(1) not in NON_METHOD_NAMES:
            heads.setdefault(m.end() - 1, m.group(1))

    frames: list[tuple[str, int, int]] = []
    stack: list[tuple[str, int, int]] = []
    depth = 0
    for pos, ch in enumerate(stripped):
        if ch == '{':
            if pos in heads:
                stack.append((heads[pos], depth, line_of(starts, pos)))
            depth += 1
        elif ch == '}':
            depth -= 1
            if stack and stack[-1][1] == depth:
                name, _, start = stack.pop()
                frames.append((name, start, line_of(starts, pos)))
    return frames


def enclosing_function(frames: list[tuple[str, int, int]], line: int) -> str:
    """内层具名函数：取包含该行且起始最晚的帧；匿名回调落入最近的具名外层。"""
    best: tuple[str, int] | None = None
    for name, start, end in frames:
        if start <= line <= end and (best is None or start >= best[1]):
            best = (name, start)
    return best[0] if best else 'top-level'


def split_call_args(stripped: str, open_pos: int) -> list[str] | None:
    """按顶层逗号切分调用参数；[...] 与 {...} 内的逗号不切分。"""
    args: list[str] = []
    current: list[str] = []
    stack: list[str] = []
    for i in range(open_pos, len(stripped)):
        c = stripped[i]
        if c in '([{':
            stack.append(c)
            if len(stack) > 1:
                current.append(c)
        elif c in ')]}':
            if not stack:
                return None
            stack.pop()
            if not stack:
                if ''.join(current).strip():
                    args.append(''.join(current).strip())
                return args
            current.append(c)
        elif c == ',' and len(stack) == 1:
            args.append(''.join(current).strip())
            current = []
        else:
            current.append(c)
    return None


def normalize_params(text: str) -> str:
    return re.sub(r'\s+', '', text)


def balanced_range(text: str, open_pos: int) -> int | None:
    """返回 open_pos 处 '(' 对应的闭括号位置；不闭合返回 None。"""
    depth = 0
    for i in range(open_pos, len(text)):
        char = text[i]
        if char == '(':
            depth += 1
        elif char == ')':
            depth -= 1
            if depth == 0:
                return i
    return None


def term_identifier(en: str) -> str:
    return ''.join(part[:1].upper() + part[1:] for part in re.split(r'[\s-]+', en))


def state_writer_names(stripped: str, frames: list[tuple[str, int, int]]) -> set[str]:
    """本文件内函数体含 React state 写入或派发的函数名（含组件函数本身）。"""
    starts = line_starts(stripped)
    writers = set()
    for name, start, end in frames:
        finish = starts[end] if end < len(starts) else len(stripped)
        body = stripped[starts[start - 1]:finish]
        if REACT_STATE_WRITE_CALL.search(body) or DISPATCH_CALL.search(body):
            writers.add(name)
    return writers


def span_writes_react_state(span: str, writers: set[str]) -> str | None:
    """回调片段内的 React state 写入：直接 setter/派发，或对本文件 state 写入函数的调用。"""
    for pattern in (REACT_STATE_WRITE_CALL, DISPATCH_CALL):
        m = pattern.search(span)
        if m:
            return m.group(0).strip()
    for writer in sorted(writers):
        if re.search(r'\b' + re.escape(writer) + r'\s*\(', span):
            return writer
    return None


def exported_names(stripped: str) -> set[str]:
    names = set()
    for m in EXPORT_LIST.finditer(stripped):
        for part in m.group(1).split(','):
            part = part.strip()
            if not part:
                continue
            aliased = re.match(r'([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$', part)
            names.add(aliased.group(2) if aliased else part)
    for m in EXPORT_FUNCTION.finditer(stripped):
        names.add(m.group(1))
    for m in EXPORT_CONST.finditer(stripped):
        names.add(m.group(1))
    return names


def frame_wrapper_exports(root: Path) -> dict[str, set[str]]:
    """模块文件 → 导出函数名集合：函数体内直接使用 requestAnimationFrame 的导出（rAF 封装）。"""
    wrappers: dict[str, set[str]] = {}
    for path in sorted((root / 'WebUI').rglob('*.js')):
        if 'vendor' in path.relative_to(root).parts:
            continue
        rel = path.relative_to(root).as_posix()
        stripped = strip_js_noise(path.read_text())
        if REQUEST_ANIMATION_FRAME.search(stripped) is None:
            continue
        starts = line_starts(stripped)
        raf_lines = {line_of(starts, m.start()) for m in REQUEST_ANIMATION_FRAME.finditer(stripped)}
        owners = {name for name, start, end in collect_function_frames(stripped)
                  if any(start <= line <= end for line in raf_lines)}
        hits = owners & exported_names(stripped)
        if hits:
            wrappers[rel] = hits
    return wrappers


def scan_js_module(rel: str, source: str, frames: list[tuple[str, int, int]], starts: list[int],
                   violations: list[Violation], adopters: list[tuple[str, int]],
                   wrapper_map: dict[str, set[str]] | None = None) -> None:
    stripped = strip_js_noise(source)
    wrapper_map = wrapper_map or {}

    def fn(line: int) -> str:
        return enclosing_function(frames, line)

    if rel != MOTION_OWNER:
        for m in SPRING_FIELD_WRITE.finditer(stripped):
            line = line_of(starts, m.start())
            anchor = f'{fn(line)}:{normalize_params(m.group(1))}.{m.group(2)}'
            violations.append(Violation(
                'motion/direct-spring-write', rel, anchor, line,
                f'在 {fn(line)} 直接写入弹簧字段 {normalize_params(m.group(1))}.{m.group(2)}；'
                f'请改用公共动效接口（重定目标/初始化/落位），存量见 scripts/architecture-baseline.json'))
        for m in ENGINE_SET_OP.finditer(stripped):
            line = line_of(starts, m.start())
            anchor = f'{fn(line)}:engine.{m.group(1)}.{m.group(2)}'
            violations.append(Violation(
                'motion/direct-spring-write', rel, anchor, line,
                f'在 {fn(line)} 直接增删 engine.{m.group(1)}；运动状态应由公共动效机制独占'))
        for m in ENGINE_STATE_WRITE.finditer(stripped):
            line = line_of(starts, m.start())
            anchor = f'{fn(line)}:engine.{m.group(1)}'
            violations.append(Violation(
                'motion/engine-state-write', rel, anchor, line,
                f'在 {fn(line)} 直接写 engine.{m.group(1)}；请由公共动效机制提供注册/设置接口'))
        for pattern, label in ((MK_CALL, 'mk'), (TUNE_CALL, 'tune')):
            for m in pattern.finditer(stripped):
                args = split_call_args(stripped, m.end() - 1)
                if not args:
                    continue
                params = None
                if label == 'mk' and len(args) >= 2 and re.fullmatch(r'\[\s*-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?\s*\]', args[-1]):
                    params = normalize_params(args[-1])
                if label == 'tune' and len(args) >= 3 and NUMBER_LITERAL.match(args[1]) and NUMBER_LITERAL.match(args[2]):
                    params = f'({normalize_params(args[1])},{normalize_params(args[2])})'
                if not params:
                    continue
                line = line_of(starts, m.start())
                anchor = f'{fn(line)}:{params}'
                violations.append(Violation(
                    'motion/untokenized-spring', rel, anchor, line,
                    f'{label} 调用使用未令牌化弹簧参数 {params}；请在 WebUI/modules/motion.js TOKENS 定义语义令牌后引用'))
        for m in ACQUIRE_CALL.finditer(stripped):
            line = line_of(starts, m.start())
            adopters.append((rel, line))
            args = split_call_args(stripped, m.end() - 1)
            if not args:
                continue
            literal = re.search(r'params\s*:\s*\[\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\]', args[0])
            if not literal:
                continue
            params = f"({normalize_params(literal.group(1))},{normalize_params(literal.group(2))})"
            violations.append(Violation(
                'motion/untokenized-spring', rel, f'{fn(line)}:{params}', line,
                f'acquire 调用使用未令牌化弹簧参数 {params}；请在 WebUI/modules/motion.js TOKENS 定义语义令牌后引用'))
        for m in RETARGET_CALL.finditer(stripped):
            args = split_call_args(stripped, m.end() - 1)
            if not args:
                continue
            literal = re.search(r'params\s*:\s*\[\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\]', ','.join(args))
            if not literal:
                continue
            params = f"({normalize_params(literal.group(1))},{normalize_params(literal.group(2))})"
            line = line_of(starts, m.start())
            violations.append(Violation(
                'motion/untokenized-spring', rel, f'{fn(line)}:{params}', line,
                f'retarget 调用使用未令牌化弹簧参数 {params}；请在 WebUI/modules/motion.js TOKENS 定义语义令牌后引用'))

    # motion/react-frame-state：动效值经共享引擎句柄与节点引用直写，不逐帧落入 React state；
    # 帧泵由公共动效机制独占。dev-preview 调试层除外。回调必须内联或指向本文件的无状态函数，
    # 无法解析时 fail closed（确需放行在 scripts/architecture-baseline.json 登记并写明理由）。
    if rel.startswith(REACT_SRC_PREFIX) and not rel.startswith(DEV_PREVIEW_PREFIX):
        writers = state_writer_names(stripped, frames)
        local_functions = {name for name, _, _ in frames}
        for m in ON_FRAME_CALLBACK.finditer(stripped):
            open_pos = m.end() - 1
            end = balanced_range(stripped, open_pos)
            if end is None:
                continue
            span = stripped[m.end():end]
            for pattern, label in ((REACT_STATE_WRITE_CALL, 'state'), (DISPATCH_CALL, 'dispatch')):
                for sm in pattern.finditer(span):
                    line = line_of(starts, m.end() + sm.start())
                    violations.append(Violation(
                        'motion/react-frame-state', rel, f'{fn(line)}:{sm.group(0).strip()}', line,
                        f'在 {fn(line)} 的共享引擎帧回调里更新 React {label}（{sm.group(0).strip()}）；'
                        '动效值须经共享 engine 句柄获取并经节点引用直写，不逐帧进入 React 状态'))
            for writer in sorted(writers):
                wm = re.search(r'\b' + re.escape(writer) + r'\s*\(', span)
                if wm:
                    line = line_of(starts, m.end() + wm.start())
                    violations.append(Violation(
                        'motion/react-frame-state', rel, f'{fn(line)}:{writer}', line,
                        f'在 {fn(line)} 的共享引擎帧回调里调用含 React state 写入的函数 {writer}；'
                        '动效值须经共享 engine 句柄获取并经节点引用直写，不逐帧进入 React 状态'))
            callback = (split_call_args(stripped, open_pos) or [''])[0].strip()
            if callback and not INLINE_CALLBACK.match(callback):
                line = line_of(starts, m.start())
                if BARE_IDENTIFIER.match(callback) and callback in writers:
                    violations.append(Violation(
                        'motion/react-frame-state', rel, f'{fn(line)}:{callback}', line,
                        f'在 {fn(line)} 把含 React state 写入的函数 {callback} 传入共享引擎帧回调；'
                        '动效值须经共享 engine 句柄获取并经节点引用直写，不逐帧进入 React 状态'))
                elif not (BARE_IDENTIFIER.match(callback) and callback in local_functions):
                    violations.append(Violation(
                        'motion/react-frame-state', rel, f'{fn(line)}:{callback}', line,
                        f'在 {fn(line)} 的共享引擎帧回调 {callback} 在本文件内无法解析（fail closed）；'
                        '回调须内联或指向本文件的无状态函数，确需放行在 scripts/architecture-baseline.json 登记并写明理由'))
        imported_wrappers: dict[str, str] = {}
        for im in IMPORT_BINDING.finditer(strip_js_noise(source, keep_strings=True)):
            spec, target = im.group(1), im.group(2)
            if not target.startswith('.'):
                continue
            resolved = os.path.normpath(Path(rel).parent.joinpath(target).as_posix())
            for exported in sorted(wrapper_map.get(resolved, set())):
                for part in spec.split(','):
                    part = part.strip()
                    if not part:
                        continue
                    aliased = re.match(r'([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$', part)
                    source_name = aliased.group(1) if aliased else part
                    local = aliased.group(2) if aliased else part
                    if source_name == exported:
                        imported_wrappers[local] = exported
        for local, exported in sorted(imported_wrappers.items()):
            for cm in re.finditer(r'\b' + re.escape(local) + r'\s*\(', stripped):
                call_end = balanced_range(stripped, cm.end() - 1)
                if call_end is None:
                    continue
                hit = span_writes_react_state(stripped[cm.end():call_end], writers)
                if hit:
                    line = line_of(starts, cm.start())
                    violations.append(Violation(
                        'motion/react-frame-state', rel, f'{fn(line)}:{local}', line,
                        f'在 {fn(line)} 经 rAF 封装 {local}（{exported}）的回调里更新 React state（{hit}）；'
                        '动效值须经共享 engine 句柄获取并经节点引用直写，不逐帧进入 React 状态'))
        for m in REQUEST_ANIMATION_FRAME.finditer(stripped):
            line = line_of(starts, m.start())
            violations.append(Violation(
                'motion/react-frame-state', rel, f'{fn(line)}:requestAnimationFrame', line,
                f'在 {fn(line)} 直接使用 requestAnimationFrame；帧泵由公共动效机制独占，请经 engine.onFrame 订阅'))

    # deps/assembly-outside-root：装配入口只属于组合根 app.js；组件级挂载只允许在其所属组件与声明模块调用。
    if rel != ASSEMBLY_ROOT:
        for m in ASSEMBLY_CALL.finditer(stripped):
            if stripped[max(0, m.start() - 10):m.start()].rstrip().endswith('function'):
                continue
            line = line_of(starts, m.start())
            violations.append(Violation(
                'deps/assembly-outside-root', rel, f'{fn(line)}:{m.group(1)}', line,
                f'在 {fn(line)} 调用组合根专属装配入口 {m.group(1)}；装配只属于 WebUI/modules/app.js'))
    for m in COMPONENT_MOUNT_CALL.finditer(stripped):
        name = m.group(1)
        if stripped[max(0, m.start() - 10):m.start()].rstrip().endswith('function'):
            continue
        if rel in COMPONENT_MOUNT_OWNERS[name]:
            continue
        line = line_of(starts, m.start())
        violations.append(Violation(
            'deps/assembly-outside-root', rel, f'{fn(line)}:{name}', line,
            f'在 {fn(line)} 调用组件级挂载 {name}；该挂载只允许在其所属组件与声明模块内使用'))

    for m in CLIENT_EXECUTE.finditer(stripped):
        line = line_of(starts, m.start())
        raw_at = source[m.end():m.end() + 120]
        command = '(dynamic)'
        literal = re.match(r"\s*['\"]([A-Za-z][\w]*)['\"]", raw_at)
        if literal:
            command = literal.group(1)
        if rel in EXECUTE_ALLOWED_FILES:
            continue
        if command in EXECUTE_ALLOWED_COMMANDS:
            continue
        anchor = f'{fn(line)}:{command}'
        violations.append(Violation(
            'bridge/execute-bypass', rel, anchor, line,
            f"在 {fn(line)} 直接调用 client.execute('{command}')；请使用 native-state.js 的 nativeCommand 包装"))

    # 导入边在剥离注释后的代码上识别：注释里引用的 import 不构成层间依赖。
    # 字面量内容保留——导入目标本身是字符串。
    for m in JS_IMPORT.finditer(strip_js_noise(source, keep_strings=True)):
        target = m.group(1) or m.group(2)
        if not target.startswith('.'):
            continue
        resolved = os.path.normpath(Path(rel).parent.joinpath(target).as_posix())
        resolved_rank = layer_rank(resolved)
        if resolved_rank is None:
            continue
        current_rank = layer_rank(rel)
        if current_rank is not None and current_rank < resolved_rank:
            line = line_of(starts, m.start())
            violations.append(Violation(
                'deps/js-layer-reverse', rel, resolved, line,
                f'第 {current_rank} 层模块导入第 {resolved_rank} 层模块 {resolved}；'
                f'依赖必须自上而下，请注入数据或下沉该能力'))


def scan_swift_file(rel: str, source: str, violations: list[Violation]) -> None:
    for prefix, forbidden in SWIFT_FORBIDDEN_IMPORTS.items():
        if rel.startswith(prefix + '/'):
            for m in re.finditer(r'^import\s+(\w+)', source, re.MULTILINE):
                if m.group(1) in forbidden:
                    line = source[:m.start()].count('\n') + 1
                    violations.append(Violation(
                        'deps/swift-framework-boundary', rel, f'import {m.group(1)}', line,
                        f'{prefix} 不允许导入 {m.group(1)}；UI 框架依赖属于上层模块'))
    if rel in SWIFT_MOTION_FILES and re.search(r'\bDesktopBoard\b', source):
        for m in re.finditer(r'\bDesktopBoard\b', source):
            line = source[:m.start()].count('\n') + 1
            violations.append(Violation(
                'deps/swift-framework-boundary', rel, 'DesktopBoard reference', line,
                '共享过渡/材质/帧动画文件不得引用宿主视图 DesktopBoard；请保持面向协议的输入'))


def glossary_terms(root: Path) -> list[tuple[str, str, str]] | None:
    """按文档顺序解析 GLOSSARY.md 词条 (section, en, zh)；词表缺失时返回 None。"""
    path = root / GLOSSARY_FILE
    if not path.is_file():
        return None
    terms: list[tuple[str, str, str]] = []
    section = None
    for line in path.read_text().splitlines():
        heading = GLOSSARY_SECTION_LINE.match(line)
        if heading:
            section = heading.group(1)
            continue
        term = GLOSSARY_TERM_LINE.match(line)
        if term and section is not None:
            terms.append((section, term.group(1).strip(), term.group(2).strip()))
    return terms


def scan_workbench(root: Path, js_rels: list[str], violations: list[Violation]) -> None:
    terms = glossary_terms(root)
    registry_path = root / WORKBENCH_REGISTRY_FILE
    registry: list | None = None
    if registry_path.is_file():
        try:
            registry = json.loads(registry_path.read_text())
        except json.JSONDecodeError:
            violations.append(Violation(
                'workbench/term-mismatch', WORKBENCH_REGISTRY_FILE, 'json', 0,
                f'清单不是合法 JSON：{registry_path}'))
    if terms is not None and registry is not None:
        if len(registry) != len(terms):
            violations.append(Violation(
                'workbench/term-mismatch', WORKBENCH_REGISTRY_FILE, 'count', 0,
                f'清单 {len(registry)} 项与词表 {len(terms)} 条词条数量不一致；以 GLOSSARY.md 为准同步 registry.json'))
        else:
            for index, (entry, (section, en, zh)) in enumerate(zip(registry, terms)):
                expected = {'section': section, 'en': en, 'zh': zh}
                actual = {
                    'section': entry.get('section'),
                    'en': (entry.get('term') or {}).get('en'),
                    'zh': (entry.get('term') or {}).get('zh'),
                }
                mismatched = next((field for field, value in actual.items() if value != expected[field]), None)
                if mismatched:
                    violations.append(Violation(
                        'workbench/term-mismatch', WORKBENCH_REGISTRY_FILE,
                        f"{entry.get('id', index)}:{mismatched}", 0,
                        f'清单第 {index + 1} 项 {mismatched} 为 {actual[mismatched]!r}，与词表不一致（应为 {expected[mismatched]!r}）；'
                        '术语写法、所属 section 与出现顺序以 GLOSSARY.md 为准'))

    # workbench/source-truth：source 标注须与源码承载身份一致。
    if registry is not None:
        allowed_sources = {'react', 'module', 'host', 'tooling'}
        for index, entry in enumerate(registry):
            ident = entry.get('id', index)
            source = entry.get('source')
            modules = entry.get('modules') or []
            if source not in allowed_sources:
                violations.append(Violation(
                    'workbench/source-truth', WORKBENCH_REGISTRY_FILE, f'{ident}:source', 0,
                    f'清单词条 {ident} 的 source 为 {source!r}，不在 {sorted(allowed_sources)} 中'))
                continue
            jsx = [path for path in modules if str(path).endswith('.jsx')]
            swift = [path for path in modules if str(path).startswith('Sources/')]
            if source == 'react' and not jsx:
                violations.append(Violation(
                    'workbench/source-truth', WORKBENCH_REGISTRY_FILE, f'{ident}:source', 0,
                    f'React 词条 {ident} 未列出任何 .jsx 组件源码；领域模块/宿主承载不得标为 react'))
            elif source == 'module' and (jsx or swift):
                violations.append(Violation(
                    'workbench/source-truth', WORKBENCH_REGISTRY_FILE, f'{ident}:source', 0,
                    f'领域模块词条 {ident} 不应列出 React 组件或 Swift 宿主源码；请如实区分 source'))
            elif source == 'host' and not swift:
                violations.append(Violation(
                    'workbench/source-truth', WORKBENCH_REGISTRY_FILE, f'{ident}:source', 0,
                    f'宿主词条 {ident} 未列出任何 Sources/ Swift 宿主源码；请如实区分 source'))

    # workbench/display-copy：术语组件只在规范路径声明；开发目录不得手搭生产 DOM 骨架。
    if terms is None:
        return
    canonical = {term_identifier(en): f'{COMPONENTS_DIR}{term_identifier(en)}.jsx' for _, en, _ in terms}
    for rel in js_rels:
        source = (root / rel).read_text()
        stripped = strip_js_noise(source)
        if rel.startswith(REACT_SRC_PREFIX) or rel.startswith('WebUI/dev/'):
            for ident, path_canonical in canonical.items():
                if rel == path_canonical:
                    continue
                if re.search(r'\b(?:function|class)\s+' + ident + r'\b|\bconst\s+' + ident + r'\s*=', stripped):
                    violations.append(Violation(
                        'workbench/display-copy', rel, f'{ident} declaration', 0,
                        f'{rel} 声明词表组件 {ident}；展示副本会漂移，组件实现只属于 {path_canonical}，'
                        '工作台与切片一律导入生产源码'))
        if rel.startswith(DEV_DIRS):
            for m in DATA_MODULE_ATTR.finditer(stripped):
                violations.append(Violation(
                    'workbench/display-copy', rel, 'data-module literal', line_of(line_starts(stripped), m.start()),
                    f'{rel} 在代码位置写 data-module 字面量；宿主结构只能来自生产 index.html 与生产模块，不得手搭骨架冒充生产 DOM'))
            for m in MARKUP_WITH_DATA_MODULE.finditer(strip_js_noise(source, keep_strings=True)):
                violations.append(Violation(
                    'workbench/display-copy', rel, 'data-module markup', line_of(line_starts(stripped), m.start()),
                    f'{rel} 用 HTML 片段构造带 data-module 的 DOM；宿主结构只能来自生产 index.html 与生产模块，不得手搭骨架冒充生产 DOM'))


def scan_tree(root: Path) -> tuple[list[Violation], list[str]]:
    violations: list[Violation] = []
    errors: list[str] = []
    adopters: list[tuple[str, int]] = []
    webui_dir = root / 'WebUI'
    sources_dir = root / 'Sources'
    js_files = [p for p in sorted(webui_dir.rglob('*'))
                if p.suffix in {'.js', '.jsx'} and 'vendor' not in p.relative_to(webui_dir).parts]
    js_rels = [p.relative_to(root).as_posix() for p in js_files]
    for rel in js_rels:
        if layer_rank(rel) is None:
            errors.append(f'unclassified JS/JSX module (add it to JS_LAYER_RANK): {rel}')
    if errors:
        return violations, errors
    wrapper_map = frame_wrapper_exports(root)
    for path, rel in zip(js_files, js_rels):
        source = path.read_text()
        stripped = strip_js_noise(source)
        starts = line_starts(stripped)
        frames = collect_function_frames(stripped)
        scan_js_module(rel, source, frames, starts, violations, adopters, wrapper_map)
    scan_workbench(root, js_rels, violations)
    if sources_dir.is_dir():
        for path in sorted(sources_dir.rglob('*.swift')):
            rel = path.relative_to(root).as_posix()
            scan_swift_file(rel, path.read_text(), violations)
    covered = test_imported_modules(root)
    for rel, line in adopters:
        if MOTION_OWNER in covered:
            continue
        violations.append(Violation(
            'contracts/motion-contract-coverage', rel, 'shared-motion-contract-suite', line,
            f'{rel} 采用公共动效接口，但共享动效契约测试套件缺失：'
            'Tests/WebUI/*.test.mjs 需有测试导入 WebUI/modules/motion.js 并覆盖重定目标与生命周期契约'))
    return violations, errors


def test_imported_modules(root: Path) -> set[str]:
    """推导契约覆盖集合：Tests/WebUI/*.test.mjs 直接导入的 WebUI 模块。"""
    covered: set[str] = set()
    tests_dir = root / 'Tests' / 'WebUI'
    if not tests_dir.is_dir():
        return covered
    for path in sorted(tests_dir.glob('*.test.mjs')):
        source = path.read_text()
        for m in JS_IMPORT.finditer(strip_js_noise(source, keep_strings=True)):
            target = m.group(1) or m.group(2)
            if not target.startswith('.'):
                continue
            resolved = Path(os.path.normpath(path.parent.joinpath(target)))
            try:
                rel_resolved = resolved.relative_to(root).as_posix()
            except ValueError:
                continue
            if rel_resolved.startswith('WebUI/'):
                covered.add(rel_resolved)
    return covered


def load_baseline(path: Path) -> tuple[dict[tuple[str, str, str], dict], list[str]]:
    errors: list[str] = []
    entries: dict[tuple[str, str, str], dict] = {}
    try:
        data = json.loads(path.read_text())
    except FileNotFoundError:
        return {}, [f'baseline file missing: {path}']
    except json.JSONDecodeError as exc:
        return {}, [f'baseline file is not valid JSON: {path}: {exc}']
    if data.get('version') != BASELINE_VERSION:
        errors.append(f"baseline version must be {BASELINE_VERSION}: {path}")
    raw = data.get('entries')
    if not isinstance(raw, list):
        return entries, errors + [f"baseline must contain an 'entries' list: {path}"]
    for item in raw:
        try:
            key = (item['rule'], item['file'], item['anchor'])
        except (KeyError, TypeError):
            errors.append(f'baseline entry missing rule/file/anchor: {item}')
            continue
        if key in entries:
            errors.append(f'duplicate baseline entry: {key}')
        for field in ('rule', 'file', 'anchor', 'reason', 'issue'):
            value = item.get(field)
            if not isinstance(value, str) or not value.strip():
                errors.append(f'baseline entry {key} has empty or missing {field}')
        if item.get('rule') not in RULE_DESCRIPTIONS:
            errors.append(f"baseline entry {key} references unknown rule: {item.get('rule')}")
        entries[key] = item
    return entries, errors


def compare(violations: list[Violation], baseline: dict[tuple[str, str, str], dict]) -> list[str]:
    failures: list[str] = []
    current = {v.key: v for v in violations}
    for key in sorted(current.keys() - baseline.keys()):
        v = current[key]
        failures.append(
            f"new violation: [{v.rule}] {v.file}:{v.line} ({v.anchor}) — {v.message}")
    for key in sorted(baseline.keys() - current.keys()):
        failures.append(
            f'stale baseline entry: [{key[0]}] {key[1]} ({key[2]}) — 违规已不存在，请从基线删除该条目')
    return failures


def run_checks(root: Path, baseline_path: Path | None) -> list[str]:
    violations, errors = scan_tree(root)
    if baseline_path is None:
        baseline = {}
    else:
        baseline, baseline_errors = load_baseline(baseline_path)
        errors += baseline_errors
    failures = list(errors)
    failures += design_tokens.drift_failures(root)
    if not errors:
        failures += compare(violations, baseline)
    return failures


def self_test() -> bool:
    """内置合法/违规样例与基线夹具自测；在 static_checks 中随检查器一起运行。"""
    cases: list[tuple[str, bool, str]] = []

    def write_tree(root: Path, files: dict[str, str]) -> None:
        for rel, content in files.items():
            path = root / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(content)

    def expect(files: dict[str, str], baseline: dict | None,
               want_failures: list[str], label: str) -> None:
        with tempfile.TemporaryDirectory() as tmp_dir:
            root = Path(tmp_dir)
            write_tree(root, files)
            baseline_path = root / 'baseline.json'
            if baseline is not None:
                baseline_path.write_text(json.dumps(baseline, ensure_ascii=False))
            failures = run_checks(root, baseline_path if baseline is not None else None)
        if want_failures:
            ok = all(any(w in f for f in failures) for w in want_failures) and bool(failures)
        else:
            ok = not failures
        cases.append((label, ok, ' | '.join(failures) if failures else 'PASS'))

    # deps/js-layer-reverse：L1 公共机制导入数据层为违规；同层/向下导入合法。
    expect({
        'WebUI/modules/motion.js': 'export const engine = {};\n',
        'WebUI/modules/glass-edge.js': "import { client } from './environment.js';\nexport const x = client;\n",
        'WebUI/modules/environment.js': 'export const client = {};\n',
    }, None, ['new violation: [deps/js-layer-reverse] WebUI/modules/glass-edge.js'], 'layer-reverse invalid')
    expect({
        'WebUI/modules/motion.js': 'export const engine = {};\n',
        'WebUI/modules/glass-edge.js': "import { engine } from './motion.js';\nexport const x = engine;\n",
        'WebUI/modules/environment.js': "import { engine } from './motion.js';\nexport const client = engine;\n",
    }, None, [], 'layer-reverse valid')
    # 注释里的 import 不构成层间依赖边（导入扫描先剥离注释）。
    expect({
        'WebUI/modules/motion.js': 'export const engine = {};\n',
        'WebUI/modules/state.js': "import { TOKENS } from './motion.js';\n"
            "// import { focusDeck } from './focus-card.js';\nexport const x = TOKENS;\n",
        'WebUI/modules/focus-card.js': 'export const focusDeck = {};\n',
    }, None, [], 'commented-out import is not a layer edge')
    expect({
        'WebUI/modules/motion.js': 'export const engine = {};\n',
        'WebUI/modules/state.js': "import { TOKENS } from './motion.js';\n"
            "/* import { focusDeck } from './focus-card.js'; */\nexport const x = TOKENS;\n",
        'WebUI/modules/focus-card.js': 'export const focusDeck = {};\n',
    }, None, [], 'block-commented import is not a layer edge')
    # JSX 切片同样受层号约束：平铺目录逐文件登记后，基础组件导入组合根为反向依赖。
    expect({
        'WebUI/modules/motion.js': 'export const engine = {};\n',
        'WebUI/modules/app.js': 'export const app = {};\n',
        'WebUI/src/components/BaseButton.jsx': "import { app } from '../../modules/app.js';\nexport const a = app;\n",
    }, None, ['new violation: [deps/js-layer-reverse] WebUI/src/components/BaseButton.jsx'],
       'layer-reverse jsx invalid (component imports root)')
    expect({
        'WebUI/modules/motion.js': 'export const engine = {};\n',
        'WebUI/src/components/FocusCard.jsx': "import { engine } from '../../modules/motion.js';\nexport const a = engine;\n",
    }, None, [], 'layer-reverse jsx valid (component imports shared motion)')

    # motion/direct-spring-write：业务模块写弹簧字段/增删集合为违规；读字段合法。
    expect({
        'WebUI/modules/motion.js': 'export const engine = { springs: new Set() };\nexport const mk = x => x;\n',
        'WebUI/modules/overview.js': "import { engine, mk } from './motion.js';\nconst rail = mk(1);\nfunction press() { rail.t = 0.97; }\nfunction clean() { engine.springs.delete(rail); }\n",
    }, None, [
        'new violation: [motion/direct-spring-write] WebUI/modules/overview.js',
        '(press:rail.t)', '(clean:engine.springs.delete)',
    ], 'spring-write invalid')
    expect({
        'WebUI/modules/motion.js': 'export const engine = { springs: new Set() };\nexport const mk = x => x;\n',
        'WebUI/modules/overview.js': "import { mk } from './motion.js';\nconst rail = mk(1);\nfunction press() { return rail.t < 1; }\n",
    }, None, [], 'spring-write valid (read only)')
    # 规则按语法保守拦截：任何对象的 .x/.v/.t 写入都计为弹簧字段写入（比语义更宽），
    # 几何等非弹簧字段同样须改走公共接口或在评审中另行说明——钉住这一宽度防静默收紧。
    expect({
        'WebUI/modules/motion.js': 'export const engine = {};\n',
        'WebUI/modules/overview.js': "function place(point) { point.t = 3; }\n",
    }, None, ['new violation: [motion/direct-spring-write] WebUI/modules/overview.js',
              '(place:point.t)'], 'spring-write conservative width (non-spring .t flagged)')

    # 正则字面量不把剥离器带进字符串模式：含引号的正则之后的违规必须照常上报。
    expect({
        'WebUI/modules/motion.js': 'export const engine = {};\nexport const mk = x => x;\n',
        'WebUI/modules/overview.js': "import { mk } from './motion.js';\n"
            "const quoted = note.match(/\"[^\"]*\"/g);\n"
            "const rail = mk(1);\nfunction press() { rail.t = 0.97; }\n",
    }, None, ['new violation: [motion/direct-spring-write] WebUI/modules/overview.js',
              '(press:rail.t)'], 'violation after regex literal containing a quote reported')

    # motion/engine-state-write
    expect({
        'WebUI/modules/motion.js': 'export const engine = { reduceMotion: false };\n',
        'WebUI/modules/app-settings.js': "import { engine } from './motion.js';\nfunction setReducedMotion(on) { engine.reduceMotion = on; }\n",
    }, None, ['new violation: [motion/engine-state-write] WebUI/modules/app-settings.js',
              '(setReducedMotion:engine.reduceMotion)'], 'engine-state invalid')
    expect({
        'WebUI/modules/motion.js': 'export const engine = { reduceMotion: false };\n',
        'WebUI/modules/app-settings.js': "import { engine } from './motion.js';\nfunction setReducedMotion(on) { return engine.reduceMotion; }\n",
    }, None, [], 'engine-state valid (read only)')
    expect({
        'WebUI/modules/motion.js': 'export const engine = { setDebugClock: () => {} };\n',
        'WebUI/modules/app.js': "import { engine } from './motion.js';\nfunction togglePause() { engine.paused = true; }\n",
    }, None, ['new violation: [motion/engine-state-write] WebUI/modules/app.js',
              '(togglePause:engine.paused)'], 'engine paused write invalid')
    expect({
        'WebUI/modules/motion.js': 'export const engine = { setDebugClock: () => {} };\n',
        'WebUI/dev/preview-chrome.js': "import { engine } from './motion.js';\nfunction pauseDemo() { engine.setDebugClock({ paused: true }); }\n",
    }, None, [], 'engine paused via debug api valid')

    # motion/untokenized-spring：字面量参数违规，TOKENS 引用合法。
    expect({
        'WebUI/modules/motion.js': 'export const TOKENS = { cardPosition: [300, 30] };\nexport const mk = (x, params) => x;\nexport const tune = (s, k, c) => s;\n',
        'WebUI/modules/focus-card.js': "import { TOKENS, mk, tune } from './motion.js';\nconst a = mk(1, [260, 24]);\nconst b = tune(a, 600, 44);\n",
    }, None, ['new violation: [motion/untokenized-spring] WebUI/modules/focus-card.js',
              '[260,24]', '(600,44)'], 'untokenized invalid')
    expect({
        'WebUI/modules/motion.js': 'export const TOKENS = { cardPosition: [300, 30] };\nexport const mk = (x, params) => x;\nexport const tune = (s, k, c) => s;\n',
        'WebUI/modules/focus-card.js': "import { TOKENS, mk, tune } from './motion.js';\nconst a = mk(1, TOKENS.cardPosition);\nconst b = tune(a, ...TOKENS.cardPosition);\n",
    }, None, [], 'untokenized valid')
    expect({
        'WebUI/modules/motion.js': 'export const TOKENS = { soft: [260, 24] };\nexport const engine = { acquire: s => s };\n',
        'WebUI/modules/state.js': "import { TOKENS, engine } from './motion.js';\nconst rail = engine.acquire({ value: 1, params: [360, 24] });\n",
    }, None, ['new violation: [motion/untokenized-spring] WebUI/modules/state.js', '(360,24)'],
       'untokenized acquire invalid')
    expect({
        'WebUI/modules/motion.js': 'export const TOKENS = { soft: [260, 24] };\nexport const engine = { acquire: s => s };\n',
        'WebUI/modules/state.js': "import { TOKENS, engine } from './motion.js';\nconst rail = engine.acquire({ value: 1, params: TOKENS.soft });\n",
        'Tests/WebUI/motion-contract.test.mjs': "import { createMotionEngine } from '../../WebUI/modules/motion.js';\nconsole.log(createMotionEngine);\n",
    }, None, [], 'untokenized acquire valid (TOKENS)')
    expect({
        'WebUI/modules/motion.js': 'export const TOKENS = { soft: [260, 24] };\nexport const engine = { acquire: s => ({ retarget: (t, o) => {} }) };\n',
        'WebUI/modules/view-effects.js': "import { TOKENS, engine } from './motion.js';\nfunction sync() { const h = engine.acquire({ params: TOKENS.soft }); h.retarget(3, { params: [600, 44] }); }\n",
        'Tests/WebUI/motion-contract.test.mjs': "import { createMotionEngine } from '../../WebUI/modules/motion.js';\nconsole.log(createMotionEngine);\n",
    }, None, ['new violation: [motion/untokenized-spring] WebUI/modules/view-effects.js', '(600,44)'],
       'untokenized retarget invalid')
    expect({
        'WebUI/modules/motion.js': 'export const TOKENS = { soft: [260, 24], segAlign: [600, 44] };\nexport const engine = { acquire: s => ({ retarget: (t, o) => {} }) };\n',
        'WebUI/modules/view-effects.js': "import { TOKENS, engine } from './motion.js';\nfunction sync() { const h = engine.acquire({ params: TOKENS.soft }); h.retarget(3, { params: TOKENS.segAlign }); }\n",
        'Tests/WebUI/motion-contract.test.mjs': "import { createMotionEngine } from '../../WebUI/modules/motion.js';\nconsole.log(createMotionEngine);\n",
    }, None, [], 'untokenized retarget valid (TOKENS)')
    # JSX 切片同样受弹簧参数令牌化约束。
    expect({
        'WebUI/modules/motion.js': 'export const TOKENS = { cardScale: [300, 26] };\nexport const engine = { acquire: s => s };\n',
        'WebUI/src/components/FocusCard.jsx': "import { TOKENS, engine } from '../../modules/motion.js';\nconst row = engine.acquire({ value: 0, params: [300, 30] });\n",
        'Tests/WebUI/motion-contract.test.mjs': "import { createMotionEngine } from '../../WebUI/modules/motion.js';\nconsole.log(createMotionEngine);\n",
    }, None, ['new violation: [motion/untokenized-spring] WebUI/src/components/FocusCard.jsx', '(300,30)'],
       'untokenized jsx acquire invalid')
    expect({
        'WebUI/modules/motion.js': 'export const TOKENS = { cardScale: [300, 26] };\nexport const engine = { acquire: s => s };\n',
        'WebUI/src/components/FocusCard.jsx': "import { TOKENS, engine } from '../../modules/motion.js';\nconst row = engine.acquire({ value: 0, params: TOKENS.cardScale });\n",
        'Tests/WebUI/motion-contract.test.mjs': "import { createMotionEngine } from '../../WebUI/modules/motion.js';\nconsole.log(createMotionEngine);\n",
    }, None, [], 'untokenized jsx acquire valid (TOKENS)')

    # deps/swift-framework-boundary
    expect({
        'Sources/GboardCore/Engine.swift': 'import AppKit\nfinal class Engine {}\n',
    }, None, ['new violation: [deps/swift-framework-boundary] Sources/GboardCore/Engine.swift',
              '(import AppKit)'], 'swift core AppKit invalid')
    expect({
        'Sources/GboardSystem/BoardThemeTransition.swift': 'import Foundation\nimport CoreGraphics\nfinal class T {}\n',
    }, None, [], 'swift system valid')
    expect({
        'Sources/GboardSystem/BoardGlassMaterial.swift': 'import Foundation\nlet x = DesktopBoard.self\n',
    }, None, ['new violation: [deps/swift-framework-boundary] Sources/GboardSystem/BoardGlassMaterial.swift',
              '(DesktopBoard reference)'], 'swift motion file DesktopBoard invalid')

    # bridge/execute-bypass：非白名单命令违规；白名单命令与 native-state 包装合法。
    expect({
        'WebUI/modules/motion.js': 'export const engine = {};\n',
        'WebUI/modules/native-state.js': "export const nativeCommand = c => c;\nclient.execute('anything');\n",
        'WebUI/modules/tag-picker.js': "client.execute('beginTagGesture');\nclient.execute('endTagGesture');\n",
        'WebUI/modules/app.js': "client.execute('webReady', {});\nclient.execute('reportRuntimeError', {});\nclient.execute(someCommand);\n",
    }, None, ['new violation: [bridge/execute-bypass] WebUI/modules/tag-picker.js',
              'beginTagGesture', 'endTagGesture', '(dynamic)'],
       'bridge bypass invalid')
    expect({
        'WebUI/modules/motion.js': 'export const engine = {};\n',
        'WebUI/modules/native-state.js': "client.execute(command);\n",
        'WebUI/modules/app.js': "client.execute('webReady', {});\n",
    }, None, [], 'bridge valid')

    # contracts/motion-contract-coverage：采用公共动效接口的模块要求共享契约套件存在（由测试导入推导）。
    adopter_files = {
        'WebUI/modules/motion.js': 'export const TOKENS = { soft: [260, 24] };\nexport const engine = { acquire: s => s };\n',
        'WebUI/modules/state.js': "import { TOKENS, engine } from './motion.js';\nconst rail = engine.acquire({ value: 1, params: TOKENS.soft });\n",
    }
    expect(dict(adopter_files), None,
           ['new violation: [contracts/motion-contract-coverage] WebUI/modules/state.js',
            'shared-motion-contract-suite'], 'contract coverage invalid (no suite)')
    expect({**adopter_files,
            'Tests/WebUI/motion-contract.test.mjs': "import { createMotionEngine } from '../../WebUI/modules/motion.js';\nconsole.log(createMotionEngine);\n",
           }, None, [], 'contract coverage valid (suite imports motion)')
    expect({**adopter_files,
            'Tests/WebUI/motion-contract.test.mjs': "// import { createMotionEngine } from '../../WebUI/modules/motion.js';\n",
           }, None, ['new violation: [contracts/motion-contract-coverage] WebUI/modules/state.js',
                     'shared-motion-contract-suite'], 'commented test import is not contract coverage')

    # motion/react-frame-state：共享引擎帧回调里更新 React state 为违规；经节点引用直写样式合法。
    expect({
        'WebUI/modules/motion.js': 'export const engine = {};\n',
        'WebUI/src/components/BaseButton.jsx': "import { engine } from '../../modules/motion.js';\n"
            "export function BaseButton() { engine.onFrame(dt => { setScale(spring.value); }); }\n",
    }, None, ['new violation: [motion/react-frame-state] WebUI/src/components/BaseButton.jsx',
              'setScale('], 'frame state invalid (setState inside onFrame)')
    expect({
        'WebUI/modules/motion.js': 'export const engine = {};\n',
        'WebUI/src/components/FocusCard.jsx': "import { engine } from '../../modules/motion.js';\n"
            "export function FocusCard() { engine.onFrame(() => { row.style.transform = 'x'; }); }\n",
    }, None, [], 'frame state valid (node-ref writes in onFrame)')
    expect({
        'WebUI/modules/motion.js': 'export const engine = {};\n',
        'WebUI/src/components/FocusCard.jsx': "export function FocusCard() { requestAnimationFrame(tick); }\n",
    }, None, ['new violation: [motion/react-frame-state] WebUI/src/components/FocusCard.jsx',
              'requestAnimationFrame'], 'frame state invalid (direct requestAnimationFrame)')
    # 规则宽度：setAttribute/setDebugClock 与 useState setter 同形但属公共接口，帧回调里调用不属本规则。
    expect({
        'WebUI/modules/motion.js': 'export const engine = {};\n',
        'WebUI/src/components/FocusCard.jsx': "import { engine } from '../../modules/motion.js';\n"
            "export function FocusCard() { engine.onFrame(() => { el.setAttribute('data-x', '1'); engine.setDebugClock({}); }); }\n",
    }, None, [], 'frame state width (setAttribute/setDebugClock are not state writes)')
    # 引用形态：把含 state 写入的本文件函数传入 onFrame 为违规；无状态函数引用合法。
    expect({
        'WebUI/modules/motion.js': 'export const engine = {};\n',
        'WebUI/src/components/FocusCard.jsx': "import { engine } from '../../modules/motion.js';\n"
            "function update() { setScale(1); }\n"
            "export function FocusCard() { engine.onFrame(update); }\n",
    }, None, ['new violation: [motion/react-frame-state] WebUI/src/components/FocusCard.jsx',
              'update'], 'frame state invalid (state-writing reference passed to onFrame)')
    expect({
        'WebUI/modules/motion.js': 'export const engine = {};\n',
        'WebUI/src/components/FocusCard.jsx': "import { engine } from '../../modules/motion.js';\n"
            "function paint() { el.style.opacity = '1'; }\n"
            "export function FocusCard() { engine.onFrame(paint); }\n",
    }, None, [], 'frame state valid (stateless local reference passed to onFrame)')
    # 帧回调在本文件内无法解析时 fail closed；基线登记（写明理由）是唯一放行通道。
    fail_closed_files = {
        'WebUI/modules/motion.js': 'export const engine = {};\n',
        'WebUI/src/components/FocusCard.jsx': "import { engine } from '../../modules/motion.js';\n"
            "export function FocusCard() { engine.onFrame(mystery); }\n",
    }
    expect(dict(fail_closed_files), None,
           ['new violation: [motion/react-frame-state] WebUI/src/components/FocusCard.jsx',
            'fail closed'], 'frame state invalid (unresolvable callback fails closed)')
    expect(dict(fail_closed_files), {'version': 1, 'entries': [
        {'rule': 'motion/react-frame-state', 'file': 'WebUI/src/components/FocusCard.jsx',
         'anchor': 'FocusCard:mystery', 'reason': '演示放行清单的登记格式', 'issue': '#113'}]},
           [], 'frame state valid (baseline registers unresolvable callback)')
    # modules 的 rAF 封装：src 导入封装并在回调里更新 state 为违规；节点引用直写合法。
    expect({
        'WebUI/modules/motion.js': 'export const engine = {};\n',
        'WebUI/modules/view-effects.js': 'export function bindScrollEdgeFade(el, cb) { requestAnimationFrame(cb); }\n',
        'WebUI/src/components/FocusCard.jsx': "import { bindScrollEdgeFade } from '../../modules/view-effects.js';\n"
            "export function FocusCard() { bindScrollEdgeFade(el, () => setCount(1)); }\n",
    }, None, ['new violation: [motion/react-frame-state] WebUI/src/components/FocusCard.jsx',
              'bindScrollEdgeFade'], 'frame state invalid (state update via rAF wrapper)')
    expect({
        'WebUI/modules/motion.js': 'export const engine = {};\n',
        'WebUI/modules/view-effects.js': 'export function bindScrollEdgeFade(el, cb) { requestAnimationFrame(cb); }\n',
        'WebUI/src/components/FocusCard.jsx': "import { bindScrollEdgeFade } from '../../modules/view-effects.js';\n"
            "export function FocusCard() { bindScrollEdgeFade(el, () => { node.style.opacity = '1'; }); }\n",
    }, None, [], 'frame state valid (node-ref write via rAF wrapper)')

    # deps/assembly-outside-root：装配入口只能在组合根 app.js 调用；模块自身的 function 声明不算调用。
    expect({
        'WebUI/modules/motion.js': 'export const engine = {};\n',
        'WebUI/modules/focus-card.js': 'export function mountFocusCard(deps) { return deps; }\n',
        'WebUI/modules/app.js': "import { mountFocusCard } from './focus-card.js';\nmountFocusCard({});\n",
    }, None, [], 'assembly valid (root call plus declaration)')
    expect({
        'WebUI/modules/motion.js': 'export const engine = {};\n',
        'WebUI/modules/focus-card.js': 'export function mountFocusCard(deps) { return deps; }\n',
        'WebUI/modules/overview.js': "import { mountFocusCard } from './focus-card.js';\nmountFocusCard({});\n",
    }, None, ['new violation: [deps/assembly-outside-root] WebUI/modules/overview.js',
              'mountFocusCard'], 'assembly invalid (called in view module)')
    expect({
        'WebUI/modules/motion.js': 'export const engine = {};\n',
        'WebUI/modules/focus-card.js': 'export function mountFocusCard(deps) { return deps; }\n',
        'WebUI/src/dev-preview/hostScenes.js': "import { mountFocusCard } from '../../modules/focus-card.js';\nmountFocusCard({});\n",
    }, None, ['new violation: [deps/assembly-outside-root] WebUI/src/dev-preview/hostScenes.js',
              'mountFocusCard'], 'assembly invalid (workbench stage calls assembly)')
    expect({
        'WebUI/modules/motion.js': 'export const engine = {};\n',
        'WebUI/modules/desktop-board.js': 'export function mountInitialViewLayer() {}\n',
        'WebUI/modules/overview.js': "import { mountInitialViewLayer } from './desktop-board.js';\nmountInitialViewLayer();\n",
    }, None, ['new violation: [deps/assembly-outside-root] WebUI/modules/overview.js',
              'mountInitialViewLayer'], 'assembly invalid (initial view layer outside root)')
    # 组件级挂载只允许在所属 React 组件与声明模块内使用，不得在视图模块、工作台或无关组件调用。
    expect({
        'WebUI/modules/motion.js': 'export const engine = {};\n',
        'WebUI/modules/button.js': 'export function mountButton(el) { return el; }\n',
        'WebUI/src/components/BaseButton.jsx': "import { mountButton } from '../../modules/button.js';\nmountButton(el);\n",
    }, None, [], 'assembly valid (owning component calls mountButton)')
    expect({
        'WebUI/modules/motion.js': 'export const engine = {};\n',
        'WebUI/modules/perspective-dock.js': 'export function mountPerspectiveDock(deps) { return deps; }\n',
        'WebUI/src/components/PerspectiveDock.jsx': "import { mountPerspectiveDock } from '../../modules/perspective-dock.js';\nmountPerspectiveDock({});\n",
    }, None, [], 'assembly valid (owning component calls mountPerspectiveDock)')
    expect({
        'WebUI/modules/motion.js': 'export const engine = {};\n',
        'WebUI/modules/perspective-dock.js': 'export function mountPerspectiveDock(deps) { return deps; }\n',
        'WebUI/src/dev-preview/sliceStages.jsx': "import { mountPerspectiveDock } from '../../modules/perspective-dock.js';\nmountPerspectiveDock({});\n",
    }, None, ['new violation: [deps/assembly-outside-root] WebUI/src/dev-preview/sliceStages.jsx',
              'mountPerspectiveDock'], 'assembly invalid (workbench calls component mount)')
    expect({
        'WebUI/modules/motion.js': 'export const engine = {};\n',
        'WebUI/modules/button.js': 'export function mountButton(el) { return el; }\n',
        'WebUI/src/components/Overview.jsx': "import { mountButton } from '../../modules/button.js';\nmountButton(el);\n",
    }, None, ['new violation: [deps/assembly-outside-root] WebUI/src/components/Overview.jsx',
              'mountButton'], 'assembly invalid (unrelated component calls mountButton)')

    # workbench/display-copy：词表组件在规范路径之外声明、开发目录手搭生产 DOM 骨架为违规；
    # 规范路径声明与选择器字符串引用合法。
    glossary_fixture = ('### 统一交互组件\n\n**Base Button（基础按钮）**:\n基础交互。\n\n'
                        '**Focus Card（聚焦展开卡）**:\n专注交互。\n')
    expect({
        'GLOSSARY.md': glossary_fixture,
        'WebUI/src/dev-preview/workbench.jsx': 'function FocusCard() { return null; }\nexport { FocusCard };\n',
    }, None, ['new violation: [workbench/display-copy] WebUI/src/dev-preview/workbench.jsx',
              'FocusCard declaration'], 'display copy invalid (term declared outside canonical path)')
    expect({
        'GLOSSARY.md': glossary_fixture,
        'WebUI/src/components/BaseButton.jsx': 'function BaseButton() { return null; }\nexport { BaseButton };\n',
        'WebUI/src/dev-preview/sliceStages.jsx': "import { BaseButton } from '../components/BaseButton.jsx';\nconsole.log(BaseButton);\n",
    }, None, [], 'display copy valid (canonical declaration, stage imports it)')
    expect({
        'GLOSSARY.md': glossary_fixture,
        'WebUI/src/dev-preview/hostScenes.js': 'const detailHead = \'[data-module="overview"] [data-list="overview-detail"]\';\ndocument.querySelector(detailHead);\n',
    }, None, [], 'display copy valid (selector strings only)')
    expect({
        'GLOSSARY.md': glossary_fixture,
        'WebUI/src/dev-preview/workbench.jsx': 'stage.innerHTML = `<section data-module="event-editor"><div class="ex-card"></div></section>`;\n',
    }, None, ['new violation: [workbench/display-copy] WebUI/src/dev-preview/workbench.jsx',
              'data-module'], 'display copy invalid (hand-built skeleton markup)')
    expect({
        'GLOSSARY.md': glossary_fixture,
        'WebUI/src/dev-preview/sliceStages.jsx': 'export const stage = <section data-module="event-editor" />;\n',
    }, None, ['new violation: [workbench/display-copy] WebUI/src/dev-preview/sliceStages.jsx',
              'data-module'], 'display copy invalid (jsx skeleton attribute)')

    # workbench/term-mismatch：清单与词表的中文写法、section、出现顺序不一致为违规；一致则通过。
    registry_entry = lambda ident, section, en, zh, source='react', modules=None: (
        {'id': ident, 'section': section, 'term': {'en': en, 'zh': zh}, 'source': source,
         'modules': modules if modules is not None else ['WebUI/src/components/BaseButton.jsx']})
    expect({
        'GLOSSARY.md': glossary_fixture,
        'WebUI/src/dev-preview/registry.json': json.dumps([
            registry_entry('base-button', '统一交互组件', 'Base Button', '基础按钮'),
            registry_entry('focus-card', '统一交互组件', 'Focus Card', '聚焦展开卡')], ensure_ascii=False),
    }, None, [], 'term mismatch valid (registry matches glossary)')
    expect({
        'GLOSSARY.md': glossary_fixture,
        'WebUI/src/dev-preview/registry.json': json.dumps([
            registry_entry('base-button', '统一交互组件', 'Base Button', '基础按'),
            registry_entry('focus-card', '统一交互组件', 'Focus Card', '聚焦展开卡')], ensure_ascii=False),
    }, None, ['new violation: [workbench/term-mismatch] WebUI/src/dev-preview/registry.json',
              'zh'], 'term mismatch invalid (zh wording)')
    expect({
        'GLOSSARY.md': glossary_fixture,
        'WebUI/src/dev-preview/registry.json': json.dumps([
            registry_entry('base-button', '基础交互', 'Base Button', '基础按钮'),
            registry_entry('focus-card', '统一交互组件', 'Focus Card', '聚焦展开卡')], ensure_ascii=False),
    }, None, ['new violation: [workbench/term-mismatch] WebUI/src/dev-preview/registry.json',
              'section'], 'term mismatch invalid (section)')
    expect({
        'GLOSSARY.md': glossary_fixture,
        'WebUI/src/dev-preview/registry.json': json.dumps([
            registry_entry('focus-card', '统一交互组件', 'Focus Card', '聚焦展开卡'),
            registry_entry('base-button', '统一交互组件', 'Base Button', '基础按钮')], ensure_ascii=False),
    }, None, ['new violation: [workbench/term-mismatch] WebUI/src/dev-preview/registry.json',
              'en'], 'term mismatch invalid (order swap)')

    # workbench/source-truth：source 标注须与模块承载身份一致。
    expect({
        'GLOSSARY.md': glossary_fixture,
        'WebUI/src/dev-preview/registry.json': json.dumps([
            registry_entry('base-button', '统一交互组件', 'Base Button', '基础按钮', 'react', ['WebUI/modules/foo.js']),
            registry_entry('focus-card', '统一交互组件', 'Focus Card', '聚焦展开卡')], ensure_ascii=False),
    }, None, ['new violation: [workbench/source-truth] WebUI/src/dev-preview/registry.json',
              'base-button:source'], 'source truth invalid (react without jsx)')
    expect({
        'GLOSSARY.md': glossary_fixture,
        'WebUI/src/dev-preview/registry.json': json.dumps([
            registry_entry('base-button', '统一交互组件', 'Base Button', '基础按钮', 'module', ['WebUI/modules/foo.js']),
            registry_entry('focus-card', '统一交互组件', 'Focus Card', '聚焦展开卡', 'host', ['Sources/GboardSystem/BoardIdentity.swift'])], ensure_ascii=False),
    }, None, [], 'source truth valid (module and host)')
    expect({
        'GLOSSARY.md': glossary_fixture,
        'WebUI/src/dev-preview/registry.json': json.dumps([
            registry_entry('base-button', '统一交互组件', 'Base Button', '基础按钮', 'module', ['WebUI/src/components/BaseButton.jsx']),
            registry_entry('focus-card', '统一交互组件', 'Focus Card', '聚焦展开卡')], ensure_ascii=False),
    }, None, ['new violation: [workbench/source-truth] WebUI/src/dev-preview/registry.json',
              'base-button:source'], 'source truth invalid (module with jsx)')
    expect({
        'GLOSSARY.md': glossary_fixture,
        'WebUI/src/dev-preview/registry.json': json.dumps([
            registry_entry('base-button', '统一交互组件', 'Base Button', '基础按钮', 'host', ['WebUI/modules/foo.js']),
            registry_entry('focus-card', '统一交互组件', 'Focus Card', '聚焦展开卡')], ensure_ascii=False),
    }, None, ['new violation: [workbench/source-truth] WebUI/src/dev-preview/registry.json',
              'base-button:source'], 'source truth invalid (host without swift)')

    # tokens/generated-drift：生成产物与 DesignTokens/tokens.json 不一致必须失败；一致则通过。
    token_source = {
        'version': 1,
        'base': {'radius.28': {'value': 28, 'unit': 'px'}},
        'semantic': {
            'radius.board': {'base': 'radius.28', 'description': '看板外框圆角',
                             'outputs': {'css': '--r-board', 'swift': 'boardCornerRadius'}},
        },
    }

    def write_token_tree(root: Path, stale_css: bool) -> None:
        write_tree(root, {'WebUI/modules/motion.js': 'export const engine = {};\n'})
        source_dir = root / 'DesignTokens'
        source_dir.mkdir(parents=True, exist_ok=True)
        (source_dir / 'tokens.json').write_text(json.dumps(token_source, ensure_ascii=False))
        for rel, content in design_tokens.render_outputs(token_source).items():
            path = root / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            if stale_css and rel.endswith('.css'):
                content = content.replace('28px', '24px')
            path.write_text(content)

    with tempfile.TemporaryDirectory() as inner:
        root = Path(inner)
        write_token_tree(root, stale_css=False)
        failures = run_checks(root, None)
        cases.append(('token drift valid when outputs fresh', not failures, ' | '.join(failures)))
        write_token_tree(root, stale_css=True)
        failures = run_checks(root, None)
        cases.append(('token drift fails on stale output',
                      any('tokens/generated-drift' in f and 'tokens.generated.css' in f for f in failures),
                      ' | '.join(failures)))
    with tempfile.TemporaryDirectory() as inner:
        root = Path(inner)
        write_tree(root, {'WebUI/modules/motion.js': 'export const engine = {};\n'})
        failures = run_checks(root, None)
        cases.append(('token drift skipped without token surface', not failures, ' | '.join(failures)))
    # 平铺目录的组件切片与生成产物共存时，漂移仍被逐字节比对拦截。
    with tempfile.TemporaryDirectory() as inner:
        root = Path(inner)
        write_token_tree(root, stale_css=False)
        (root / 'WebUI/src/components').mkdir(parents=True, exist_ok=True)
        (root / 'WebUI/src/components/FocusCard.jsx').write_text(
            "import { engine } from '../../modules/motion.js';\nexport const x = engine;\n")
        failures = run_checks(root, None)
        cases.append(('token drift valid with flat jsx components', not failures, ' | '.join(failures)))
        stale_css = root / 'WebUI/styles/tokens.generated.css'
        stale_css.write_text(stale_css.read_text().replace('28px', '24px'))
        failures = run_checks(root, None)
        cases.append(('token drift fails with flat jsx components',
                      any('tokens/generated-drift' in f for f in failures), ' | '.join(failures)))

    # 基线元数据校验：空 reason/issue、未知规则、重复条目都必须失败。
    expect({
        'WebUI/modules/motion.js': 'export const engine = {};\n',
        'WebUI/modules/overview.js': "import { mk } from './motion.js';\nconst rail = mk(1);\nfunction press() { rail.t = 0.97; }\n",
    }, {'version': 1, 'entries': [
        {'rule': 'motion/direct-spring-write', 'file': 'WebUI/modules/overview.js', 'anchor': 'press:rail.t',
         'reason': '', 'issue': ''},
    ]}, ['baseline entry', 'reason', 'issue'], 'baseline metadata invalid')
    expect({
        'WebUI/modules/motion.js': 'export const engine = {};\n',
    }, {'version': 1, 'entries': [
        {'rule': 'no/such-rule', 'file': 'WebUI/modules/motion.js', 'anchor': 'x', 'reason': 'r', 'issue': '#1'},
    ]}, ['unknown rule'], 'baseline unknown rule invalid')

    # 一增一减等量变更：移除基线条目 A、新增违规 B，违规总数不变仍必须失败并定位 B。
    one_add_files = {
        'WebUI/modules/motion.js': 'export const engine = {};\n',
        'WebUI/modules/overview.js': "import { mk } from './motion.js';\nconst rail = mk(1);\nfunction press() { rail.t = 0.97; }\n",
    }
    baseline_a = {'version': 1, 'entries': [
        {'rule': 'motion/direct-spring-write', 'file': 'WebUI/modules/overview.js', 'anchor': 'press:rail.t',
         'reason': '存量：Tag Rail 按压直接写弹簧目标', 'issue': '#92'}]}
    with tempfile.TemporaryDirectory() as inner:
        root = Path(inner)
        write_tree(root, one_add_files)
        baseline_path = root / 'baseline.json'
        baseline_path.write_text(json.dumps(baseline_a, ensure_ascii=False))
        cases.append(('one-add-one-remove step0 baseline match', run_checks(root, baseline_path) == [], 'PASS'))
        # 等量变更：修复 A、新增 B，基线不动。
        write_tree(root, {
            'WebUI/modules/overview.js': "import { mk } from './motion.js';\nconst rail = mk(1);\nfunction moved() { rail.v = 0; }\n",
        })
        failures = run_checks(root, baseline_path)
        ok = any('stale baseline entry' in f and 'press:rail.t' in f for f in failures) and \
             any('new violation' in f and 'moved:rail.v' in f for f in failures)
        cases.append(('one-add-one-remove equal-count swap fails', ok, ' | '.join(failures)))
        # 同步删除过期基线条目后，新增违规 B 仍失败。
        baseline_path.write_text(json.dumps({'version': 1, 'entries': []}, ensure_ascii=False))
        failures = run_checks(root, baseline_path)
        ok = any('new violation' in f and 'moved:rail.v' in f for f in failures)
        cases.append(('one-add-one-remove stale removed, B still new', ok, ' | '.join(failures)))
        # 修复 B 后检查通过。
        write_tree(root, {
            'WebUI/modules/overview.js': "import { mk } from './motion.js';\nconst rail = mk(1);\nfunction moved() { return rail.v; }\n",
        })
        cases.append(('one-add-one-remove fixed passes', run_checks(root, baseline_path) == [], 'PASS'))

    ok_all = True
    for label, ok, detail in cases:
        status = 'ok' if ok else 'FAIL'
        print(f'self-test {status}: {label}' + ('' if ok else f' -> {detail}'))
        ok_all = ok_all and ok
    return ok_all


def main() -> int:
    parser = argparse.ArgumentParser(description='Gboard architecture gate (issue #90)')
    parser.add_argument('--self-test', action='store_true', help='run built-in valid/invalid fixture cases')
    parser.add_argument('--root', type=Path, default=ROOT, help='repository root (default: auto)')
    parser.add_argument('--baseline', type=Path, default=SCRIPT_DIR / 'architecture-baseline.json',
                        help='baseline JSON path')
    args = parser.parse_args()
    if args.self_test:
        return 0 if self_test() else 1
    failures = run_checks(args.root.resolve(), args.baseline)
    if failures:
        raise SystemExit('\n'.join(failures))
    baseline = load_baseline(args.baseline)[0]
    print(f'Architecture checks: PASS ({len(RULE_DESCRIPTIONS)} baseline rules + token drift check, '
          f'{len(baseline)} baseline entries)')
    return 0


if __name__ == '__main__':
    sys.exit(main())
