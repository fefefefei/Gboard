# 设计系统盘点与架构门禁调研（Issue #90）

> **资料状态**：2026-12-15 针对 [Issue #90](https://github.com/fefefefei/Gboard/issues/90) 与父票 [#88](https://github.com/fefefefei/Gboard/issues/88) 的一手源码盘点，核查基线为 `main` 提交 `d13f0d4`。2026-12-16 随 #90 作为版本化研究文档入库：同日在 `d13f0d4` 工作树上抽样复核了文中 30 余处 file:line 引用（未发现偏差；文中 `scripts/test.sh` 行号以 d13f0d4 为准，#90 在 `static_checks` 起始处新增两行检查器调用，其后行号整体 +2），并按 §7 落地了检查器与基线。本文记录已证实的源码事实、待实机复现的风险与候选方案；本文不是设计令牌真源，也不替代验收或评审。

## 结论摘要

1. **运行时分工明确**：产品视图层全部由 WebUI 承载；AppKit 负责 `NSPanel` 窗口外壳、玻璃与背景材质、缩放命中、光标锁定、窗口呼出/退回、主题过渡、帧动画与系统服务。两端通过 `GboardBridge` 交换命令与事件（见 §1.1）。
2. **视觉参数有多个真源，跨端共享参数尚未统一**：颜色/圆角/字体/尺寸在 `WebUI/styles/tokens.css`，弹簧与部分时长在 `WebUI/modules/motion.js`，大量局部常量与 CSS `transition` 字面量散落在组件模块和样式文件，AppKit 又在 `BoardGlassMaterial.swift`、`DesktopBoard.swift`、三个过渡/动画文件中各有一组参数。没有生成式跨端令牌来源或产物一致性检查。
3. **公共动效机制没有独占运动状态**：`motion.js` 暴露可变弹簧对象（`x`/`v`/`t`）与全局 `engine` 集合，业务视角、领域组件与基础组件都直接改写它们，并直接增删 `engine.springs` / `engine.frameHooks`。同时存在自建 `requestAnimationFrame` 物理循环、WAAPI 动画、CSS 过渡与 `setTimeout` 延迟完成，缺少 ADR-0005 要求的公共重定目标、初始化、立即落位和释放接口，也没有 `completed`/`superseded`/`cancelled`/`disposed` 结果契约。
4. **静态依赖目前无环，但概念分层存在反向依赖与绕行**：`verify-source.py` 已检查 WebUI ES Module 的循环依赖、缺失导出、离线资源和 JS 语法；但共享样式/动效机制 `glass-edge.js` 依赖数据/传输层 `environment.js`，传输适配层 `native-state.js` 依赖 `view-effects.js`，多个业务视图直接写共享弹簧或 `engine` 状态。Swift 全仓在单一 `Gboard` target 内编译，没有模块级依赖边界。
5. **现有 CI 不能拦截新增架构违规**：`static_checks` 只有源码/资源/样式/语法自查与 `biome`、`swiftlint` 通用 lint；没有层级方向、运动状态写入、重复实现入口、令牌生成或契约覆盖检查。XCTest 在改动面不含 Swift/构建文件时被跳过，因此架构门禁应进入始终执行的 `scripts/test.sh static`。
6. **适合本仓的门禁机制是 Python 静态检查器 + 规则化基线**：在 `scripts/test.sh static_checks` 中调用新脚本或扩展现有 `verify-source.py`，以 `(rule, file, stable anchor)` 识别存量偏差，新增违规报错、已消失条目报错要求删除，并用合法/违规样例证明“一增一减等量变更仍失败”。不要手工维护第二份组件清单；从术语表、现有 `data-module` 元数据、模块导入/导出与源码结构推导。
7. **已存在的调试调色盘资源处理需要单独关注**：`BoardPaletteController` 只在 `#if DEBUG` 编译，但 `palette.html`、`palette.js`、`palette-values.js`、`palette.css` 在 `scripts/webui-resources.txt` 中，会被 `webui_resources.py` 复制到所有构建（含 Release）的 WebUI 资源目录。该项属于后续 #96/#107 的打包要求，但会影响设计系统盘点的“开发专用入口”结论。

## 已证实与待复现边界

**已证实的源码事实**（本次通过直接阅读源码、静态导入图与 `grep` 核对）：

- 文件路径、行号、导入关系、字符串与数值字面量、函数调用与参数传递、打包清单内容均可在文中引用的位置复核。
- WebUI 当前导入图无环：`scripts/verify-source.py:94-106` 的算法可遍历 `WebUI/modules` 的静态 `import`，本次实测没有循环；但函数调用、全局订阅、共享可变对象形成的概念耦合不在该检查内。
- `motion.js` 的弹簧对象字段可被任意导入方改写；各组件确有直接写入。基线可由现有代码直接列出。

**待实机复现或需要维护者决策的风险**：

- “速度是否连续”等运行手感只能由代码数学或可控时间测试间接判断；本次未启动原生应用做 `verify-gboard` 实跑。`BoardPresentationTransition` 的反向在源码上保持位置值但会翻转速度方向（§2.2、§3.2），需按 #93 复现与验收。
- 减弱动态效果下各组件实际表现（例如 Tag Picker 仍执行空间运动、Perspective Dock 的展开/收起、原生主题过渡）需在真实窗口下复现后再定是否记为违规。
- `hold-confirm.js` 延迟调用 `onConfirm` 与 `pendingConfirmations` 阻塞其他操作是源码已证实的行为；其对真实用户路径的影响按 #99 验证。
- 正式发布包中调试资源是否确实存在，需对 `package-release.sh` 产物或 Release 构建的 `.app/Contents/Resources/WebUI` 做一次实测核对；源码打包链已显示包含路径。
- `docs/research/native-window-test-assertions.md:5-15`（本机文件，被 `.gitignore` 排除、不入库）已记录 `shell.displayLink`、`NSViewAnimation`、WKWebView 焦点/动画在测试环境下难以观测的约束；后续动效契约测试必须使用可控时间或独立时钟，不能仅靠轮询窗口或 layer。

## 一手来源与核查范围

| 来源 | 核查内容 |
| --- | --- |
| `GLOSSARY.md` | 术语表全部视角与统一交互组件词条，行 31-105 |
| `CODING_STANDARDS.md` | 第 1、3、6、7、8 节，尤其验证责任表行 62-72 |
| `docs/adr/0003`、`0004`、`0005`、`0006` | 宿主/视图分工、玻璃外壳、连续交互依赖方向、确认与提交契约 |
| `docs/development.md` | 本地 pre-commit、PR 与 `Full CI` 规则、人工合并与保护规则 |
| `project.yml`、`.github/workflows/ci.yml`、`.githooks/pre-commit` | 构建、测试 target、CI 触发与执行步骤 |
| `scripts/test.sh`、`scripts/verify-source.py`、`scripts/webui_resources.py`、`scripts/webui-resources.txt`、`scripts/build-core.sh` | 现有静态门禁、资源清单、打包与发布校验 |
| `Sources/**/*.swift` | AppKit 宿主、玻璃、过渡、缩放、光标、系统服务、调试调色盘 |
| `WebUI/**`（不含 `vendor/`） | 入口 HTML、全部 ES Modules、全部 CSS、离线资源清单 |
| `Tests/**` | 全部 XCTest、WebUI node tests 与测试覆盖边界 |
| GitHub | #88 正文与 Testing Decisions 表；#90 正文；#91、#96、#107 正文；PR #89 变更清单；当前开放 issue 列表（77-107） |

---

## 1. 现有架构与术语表映射

### 1.1 宿主与真实入口

应用入口为 `Sources/GboardApp/main.swift:13-16` 创建 `DesktopBoard`，`main.swift:85` 调用 `board.load()`；`DesktopBoard.swift:369-371` 用 `gboard://app/index.html` 加载 WebUI。`DesktopBoard` 是 `NSPanel` 子类，内嵌 `WKWebView`（`DesktopBoard.swift:4-32, 66-104`），macOS 26+ 使用 `NSGlassEffectView`，低版本退回 `NSVisualEffectView`（`DesktopBoard.swift:78-103, 177-187`）。WebUI 通过 `GboardBridge` 的 `WKScriptMessageHandler` 与原生双向通信（`WebUI/GboardBridge.js:1-37`、`Sources/GboardApp/GboardBridge.swift:18-47`），`main.swift:49-54` 将 WebUI 命令转给 `BoardCoordinator`。

| 宿主/能力 | 真实入口 | 实现与关键参数 | 现有测试与缺口 |
| --- | --- | --- | --- |
| **Desktop Board（桌面看板）** 原生外壳 | `main.swift:13-16,85` → `DesktopBoard.swift:369-371` → `WebUI/index.html:32-62` | `DesktopBoard.swift:4-32,46-132,540-661,679-705`；窗口层级 `desktopIcon + 3`（`DesktopBoard.swift:391`）；圆角 28（`DesktopBoard.swift:5`）；玻璃参数 `BoardGlassMaterial.swift:50-76`；呼出/退回缩放 `BoardPresentationTransition.swift:4-37`；主题过渡 `BoardThemeTransition.swift:4-67`；窗口复位帧动画 `BoardFrameAnimating.swift:10-45`；缩放命中 `BoardResizeDrag.swift:41-62`；Mission Control 淡入淡出 `DesktopBoard.swift:169-175` | `BoardPresentationTransitionTests.swift:4-69`、`BoardThemeTransitionTests.swift:4-44`、`BoardResizeTests.swift:5-53`、`BoardPlacementCalculatorTests.swift:4-102`、`GboardSystemServicesTests.swift:45-68`；缺口：没有真实 `DesktopBoard` + `WKWebView` 集成测试，没有速度连续/时长约束断言 |
| **Tag Picker（图标标签器）** 的原生光标锁定 | WebUI 调 `beginTagGesture` / `endTagGesture`（`tag-picker.js:260,266`） | `GboardSystemServices.swift:133-240` 激活面板、锁鼠标与本地事件监视；`TagPickerCursor.swift:26-42` 调 `CGAssociateMouseAndMouseCursorPosition(0)` 与隐藏光标；Swift 转发 `tagGestureInput` / `tagGestureDidBegin` / `tagGestureDidCancel` | `GboardBridgeTests.swift:24-41` 仅测桥接消息形状；无原生光标锁定集成测试 |
| 开发调色盘（非术语表组件） | `#if DEBUG` 下 `⌥⌘P`（`main.swift:86-94`）→ `BoardPaletteController.swift:16-34` → `palette.html:1-24` | 通过 `board.webView.callAsyncJavaScript` 读取/写入根样式变量（`BoardPaletteController.swift:92-94,131-133`），直接修改 `board.darkGlass/lightGlass`（`BoardPaletteController.swift:180-191`）；调色盘值目录 `WebUI/modules/palette-values.js:2-15` | 无测试；`palette.html`、`modules/palette.js`、`modules/palette-values.js`、`styles/palette.css` 列在 `scripts/webui-resources.txt:27-28,42,50`，`webui_resources.py:10-32` 会全部复制；`BoardPaletteController` 本体仅 Debug 编译。是否算发行包泄漏需按 #96/#107 实测确认 |
| 原生系统服务与窗口输入 | `GboardSystemServices.swift`、`DesktopBoard.swift`、`BoardHotkeyController.swift`、`NativeNotificationClient.swift` | 全局快捷键、通知、显示器定位、窗口 frame 记忆与复位动画（`GboardSystemServices.swift:295-340`）；标签选择器光标锁定；触觉反馈默认 `NSHapticFeedbackManager`（`DesktopBoard.swift:46`） | `GboardSystemServicesTests.swift`、`BoardCoordinatorTests.swift`、`BoardEngineTests.swift`、`BoardIdentityTests.swift`；运动相关仅以 `BoardFrameAnimatorDouble` 测取消与迟到完成，未覆盖真实 `NativeBoardFrameAnimating` |

### 1.2 WebUI 视角与统一交互组件

WebUI 入口 `WebUI/index.html:32-62` 只定义 Desktop Board 壳与顶栏按钮；`app.js:17-26` 连接各模块，`app.js:239-243` 完成主题/减弱动态效果/默认视角渲染。视角切换由 `switchWindowView`（`desktop-board.js:52-84`）驱动，各视角由 `viewRenderers` 表分发（`desktop-board.js:35-50`）。

| 术语（`GLOSSARY.md`） | 候选层级 | 真实入口 | 实现、参数与运动写入点 | 现有测试与缺口 |
| --- | --- | --- | --- | --- |
| **Overview（总览视角 / 今日）** | 业务视角 | 默认渲染 `app.js:242` → `desktop-board.js:37-50` → `overview.js:19-80`；Perspective Dock 的 `overview` | `overview.js:19-80`；渲染 `record-components.js`；Tag Rail 按压直接写 `railPress.t`（`overview.js:63-64`），`railPress` 定义于 `state.js:14` | 无 UI 测试；`Tests/WebUI/board-client.test.mjs` 仅覆盖数据桶/排序，不覆盖渲染与交互 |
| **Plans（计划视角）** | 业务视角 | Perspective Dock `plans`（`perspective-dock.js:8-12,97-108`）→ `desktop-board.js:52-84` → `plans.js:5-16` | `plans.js:5-16` 组合 `record-components.js`；无自有运动状态 | 无 UI 测试；`BoardEngineTests.swift:6-24`、`board-client.test.mjs:175-188` 只覆盖 Rule/未来事项数据 |
| **Overdue Board（逾期视角）** | 业务视角 | 顶栏 `#btnOverdueToggle`（`index.html:46-48`，`app.js:110-114`）→ `desktop-board.js:35` → `overdue-board.js:4-15` | `overdue-board.js:4-15`；显示条件/角标由 `desktop-board.js:17-31` 更新；无自有运动 | 无 UI 测试 |
| **Archive Box（归档箱）** | 业务视角 | Perspective Dock `archive` → `archive-box.js:7-26` | `archive-box.js:7-26`；直接绑定 `bindHoldConfirmBtn`（`archive-box.js:18-24`）并调用 `focusDeck.exitCards`；视觉参数在 `record-views.css:240-245` | 无 UI 测试；`BoardEngineTests.swift:107-161`、`board-client.test.mjs:208-253` 覆盖清理业务语义 |
| **Event Editor（统一事件编辑器）** | 业务视角 | 顶栏 `#btnToolNew`（`index.html:52`，`app.js:116-124`）→ `openUnifiedEditor`（`event-editor.js:19-26`）→ `renderEditorView`（`event-editor.js:41-137`） | `event-editor.js:41-137` 组合 `segmented-control.js`、`alert-switch.js`、`tag-picker.js`；字段/备注动画主要由 CSS 过渡实现（`event-editor.css:76-180`） | `event-draft.test.mjs:1-80` 覆盖草稿与保存载荷；无 DOM/编辑交互测试 |
| **App Settings（应用设置）** | 业务视角 | 顶栏 `#btnToolSettings`（`index.html:53`，`app.js:126-135`）→ `app-settings.js:59-149` | `app-settings.js:22-28` 直接写 `engine.reduceMotion`；`app-settings.js:103-104` 直接挂载 `mountElasticSegmented` / `bindScrollEdgeFade`；主题淡变计时器 `app-settings.js:30-45` | 无 UI 测试 |
| **Tag Rail（标签轨）** | 领域交互组件（位于 Overview） | `overview.js:35-41` 的 `.col-pane.compressed`；点击/键盘 `overview.js:65-78` | 共享弹簧 `state.js:14`，直接改写于 `overview.js:63-64`、`app.js:167`、`desktop-board.js:53`、`focus-card.js:519`；样式 `record-views.css:50-74` | 无 UI/动效测试；无 `data-module` 标记，靠 `.col-pane.compressed` 选择器识别 |
| **Perspective Dock（视角切换坞）** | 领域交互组件 | `index.html:36-45` `#viewDock`；`perspective-dock.js:7-191` | 弹簧 `perspective-dock.js:40-44`，`tune` 与 `.t` 写入 `perspective-dock.js:64-70,80-92,107`；CSS 过渡 `perspective-dock.css:21-24,98-149`；空闲收起计时 `perspective-dock.js:53-59` | 无 UI/动效测试；`data-module="perspective-dock"`（`index.html:36`） |
| **Overdue Trigger（逾期入口）** | 领域交互组件 | `index.html:46-48` `#btnOverdueToggle`；显隐与角标 `desktop-board.js:17-31`；点击 `app.js:110-114` | 样式 `perspective-dock.css:98-175` 自行实现圆形按钮填充/缩放过渡；无 JS 弹簧 | 无 UI 测试；`data-module="overdue-trigger"`（`index.html:46`） |
| **Focus Card（聚焦展开卡）** | 领域交互组件 | `record-components.js:51-72` 生成 `.ex-card`；`focus-card.js:20-513` 挂载网格、聚焦与展开动作；点击标题 `focus-card.js:129-134` | 弹簧/内联参数 `focus-card.js:76,99-108`；大量直接写入 `focus-card.js:110-112,125,143,158-164,178-221,240-252,432-441,483-484`；直接管理 `engine.springs`（`focus-card.js:297-305,341,357-358,426-427`）；网格常量 `focus-card.js:10-13` | 无 UI/动效测试；`data-module="focus-card"` 在卡片元素（`record-components.js:61`） |
| **Hold Confirmation（长按确认）** | 基础交互组件（当前实现混合领域用法） | `hold-confirm.js:45-129`；被 `record-components.js:9-22`、`archive-box.js:10,18-24`、`focus-card.js:277-290` 使用 | `HOLD_MS = 800`（`hold-confirm.js:74`）；用 `requestAnimationFrame` + `engine.clock` 驱动进度（`hold-confirm.js:84-103`）；达阈值后 `setTimeout` 延迟提交（`hold-confirm.js:95-100`）；`viewState.pendingConfirmations`（`state.js:19`）被多个模块读取阻塞 | 无测试；另一套长按删除逻辑在 `tag-picker.js:499-562`（`ARM_MS = 450`） |
| **Hold-to-Complete（长按打卡按钮）** | 领域组件（Hold Confirmation 的 `complete` 变体） | `record-components.js:17-18` 生成 `data-hold-complete`；`focus-card.js:277-281` 绑定 | 标记 `data-module="hold-to-complete"`（`hold-confirm.js:51`）；样式 `hold-confirm.css:1-92`；确认后礼花 `hold-confirm.js:6-43` | 无测试 |
| **Hold-to-Archive（长按归档按钮）** | 领域组件（Hold Confirmation 的 `archive` 变体） | `record-components.js:19` 生成 `data-hold-archive`；`focus-card.js:282-283` 绑定 | 标记 `data-module="hold-to-archive"`（`hold-confirm.js:51`）；`bindHoldToArchiveBtn`（`hold-confirm.js:131-137`） | 无测试 |
| **Tag Picker（图标标签器）** | 领域交互组件 | `event-editor.js:65,136` 挂载 `#tagPickerRoot`；`tag-picker.js:29-618` | 常量对象 `TAG_PICKER`（`tag-picker.js:11-17`）；弹簧 `tag-picker.js:106-112,236-241`、写入 `273-280,308-309,318-320,404-405,432-433,467-468`；自建 RAF 拖拽删除 `499-562`；直接 `client.execute`（`260,266`）；无 `engine.reduceMotion` 直接判断 | 无 UI/动效/手势测试；`GboardBridgeTests.swift:24-41` 只覆盖桥接消息；`data-module="tag-picker"`（`event-editor.js:65`） |
| **Alert Switch（底栏排期与提醒控制）** | 领域交互组件 | `event-editor.js:68,78-84` 渲染/挂载 `.editor-foot[data-module="alert-switch"]` | `alert-switch.js:13-62,346-724`；弹簧 `alert-switch.js:133,276,389-390`，直接写入 `247-261,301,320-321,472-473,487,510,513,530-531,712`；自建日历框架插值 `72-99`；组合 `schedule-calendar.js`、`schedule-genie.js`、`analog-clock.js`、`number-dial.js`、`bell-button.js`、`segmented-control.js` | 无 UI/动效测试；`data-module="alert-switch"`（`alert-switch.js:20`） |
| **Number Dial（数字拨盘）** | 基础交互组件 | `alert-switch.js:431` 创建；在 `analog-clock.js:269-275` 绑定；`number-dial.js:8-165` | 弹簧 `number-dial.js:23-24`；直接写入 `70-72,82,100-101`；尺寸常量 `4-6`；滚轮阈值 `141-144` | 无 UI 测试；`analog-clock.test.mjs:54-65` 只测 `valueAt` 纯模型；无 `data-module` |
| **Analog Clock（模拟钟表）** | 领域交互组件（Alert Switch 子控件） | `alert-switch.js:385,430,458-460` 创建/渲染/挂载；`analog-clock.js:4-34,38-52,54-286` | 弹簧 `analog-clock.js:61`；直接写入 `71-75,105-106`；WAAPI 数字滑动 `135-190`；CSS `alert-switch.css:236-255` | `analog-clock.test.mjs:6-52` 覆盖时间模型与回绕，不覆盖 DOM/WAAPI/弹簧；无 `data-module` |
| **Tag（标签）** 视觉标识 | 领域视觉元素 | `tag.js:43-50` 渲染；`tag-picker.js`、`record-components.js` 使用 | 颜色渐变生成 `tag.js:6-41`；默认色 `#8E8E93`（`tag.js:7`、`preview-store.js:9`、`environment.js:6`、`BoardEngine.swift:98`）；尺寸 `tokens.css:42-43`；样式 `tag.css:1-50` | 无视觉/配色单元测试；`BoardEngineTests.swift:70-79,175-207` 只测默认 Tag 数据迁移 |

### 1.3 术语表与 `data-module` 覆盖缺口

`data-module` 已存在于 Desktop Board、Perspective Dock、Overdue Trigger、Overview、Plans、Overdue Board、Archive Box、Event Editor、App Settings、Focus Card、Hold-to-Complete、Hold-to-Archive、Tag Picker、Alert Switch（`WebUI/index.html:33,36,46`、`overview.js:34`、`plans.js:9`、`overdue-board.js:7`、`archive-box.js:12`、`event-editor.js:48,65`、`app-settings.js:65`、`record-components.js:61`、`hold-confirm.js:51`、`alert-switch.js:20`）。缺失的术语组件为 **Tag Rail**、**Hold Confirmation**（容器本身）、**Number Dial**、**Analog Clock**；这些只能靠 CSS 类名或 JS 导出识别（`overview.js:35`、`hold-confirm.js:45-61`、`number-dial.js:9-15`、`analog-clock.js:41-52`）。这说明“避免手工维护第二份组件清单”的可行路径是从 `GLOSSARY.md` 词条、`data-module`、模块导出与导入关系推导清单，同时把缺失标记补齐归入 #96 的组件展示环境任务，而不是另建一份手写组件表。

## 2. 视觉与动效参数、重复实现、测试与 CI

### 2.1 视觉与动效参数来源

| 参数类别 | 位置 | 内容与事实 | 缺口/风险 |
| --- | --- | --- | --- |
| WebUI 颜色/圆角/字体/尺寸令牌 | `WebUI/styles/tokens.css:1-56`（深色根），`58-84`（浅色覆盖） | 颜色（如 `--board`、`--text`、`--overdue`、`--green`、`--fill-1`）、圆角（`--r-board: 28px`、`--r-vessel: 20px`、`--r-card: 16px`、`--r-tile: 13px`，行 50-53）、尺寸（`--perspective-size`、`--tag-size`、`--card-inset`、`--symbol-medium` 等，行 41-47）、字体（行 54-55）；玻璃边缘变量行 7-12 | 无 CSS 动效令牌；`--fade` 由 `motion.js:46-49` 设置但全仓没有任何 `var(--fade)` 消费（`grep -- --fade WebUI` 仅命中 `motion.js:47` 的设置和 `--fade-top/bottom` 无关变量）；`--btn-solid`、`--popover`、`--r-tile` 等定义当前未见消费（`grep var(...)` 未命中，需后续令牌审计） |
| 公共玻璃高光选择器 | `WebUI/styles/tokens.css:118-123` | 用 `:is(.ex-card..., .sym-btn..., .seg-pills, .setting-kv > .seg-pill, .weekday-pill, .editor-title-glass, .editor-note, .schedule-card)::before` 维护“拥有玻璃边缘”的组件清单；`glass-edge.js:4-6` 反向扫描样式表找到含 `--glass-edge: 1` 的规则并取 `selectorText` | 该列表是手工组件清单；新增组件必须改 `tokens.css` 才能获得玻璃边缘。`glass-edge.js` 的扫描方式在运行时读取 CSSOM，存在规则合并/顺序变化导致识别变化的风险（待复现） |
| WebUI 弹簧/时长令牌 | `WebUI/modules/motion.js:6-25` | `TOKENS` 含 15 组弹簧 `[k, c]` 与 `genieDuration: 0.42`；`S(x, k=400, c=30)` 默认参数（行 4）；积分器 `stepSpring` 使用半隐式欧拉、4 次子步（行 51-56, 71-73）；减弱动效在 `stepSpring` 中把阻尼改为临界阻尼（行 52） | `TOKENS` 混合弹簧元组与普通时长（`genieDuration`），含义不统一；`engine` 暴露可变 `springs`、`timers`、`frameHooks`、`reduceMotion`、`timeScale`（行 27-36）；`after` 定时器没有取消接口（行 40-44, 64-70），页面模块销毁时无法按作用域清理 |
| WebUI 组件内联参数 | `WebUI/modules/focus-card.js:10-13,99-108`；`view-effects.js:4,25,105-106`；`perspective-dock.js:13,58,64`；`bell-button.js:4-9,54`；`hold-confirm.js:74,97-100`；`tag-picker.js:11-17,499`；`alert-switch.js:73,600`；`analog-clock.js:135,178,201-204`；`number-dial.js:4-6,141-144`；`schedule-calendar.js:7` | 例：`focus-card.js:99-100` 用 `[260,24]`、`[260,28]`，`108` 用 `[300,26]`，均未进入 `TOKENS`；`bell-button.js:5-9` 定义独立弹簧物理量；`hold-confirm.js:74` 800ms 与 `tag-picker.js:499` 450ms 两套长按时长；`perspective-dock.js:64` 与 `view-effects.js:105-106` 重复 `tune(...,600,44)` | 同一类动效存在多个来源，无法通过改一个令牌统一调整；部分参数属于平台专属/定制绘制，需按 GLOSSARY/ADR 决定是否进令牌 |
| WebUI CSS 过渡/关键帧 | `WebUI/styles/*.css` | 过渡与动画全部直接写时长和缓动。同一曲线统计：`cubic-bezier(0.34, 1.56, 0.64, 1)` 出现 11 次（`buttons.css:29,55`、`perspective-dock.css:23,134,145`、`app-settings.css:59`、`event-editor.css:176`、`hold-confirm.css:60`、`alert-switch.css:167`、`tag-picker.css:77`）；`cubic-bezier(0.22, 1, 0.36, 1)` 出现 9 次（`tag.css:28`、`event-editor.css:142`、`alert-switch.css:64`、`tag-picker.css:113`、`perspective-dock.css:104,106,107`、`record-views.css:40`、`view-effects.js:25`）；主题曲线 `cubic-bezier(0.42, 0, 0.58, 1)` 在 `tokens.css:102,108` 内重复 8 次；时长 `0.16s` 11 次、`0.22s` 10 次、`0.42s` 8 次 | 与 `motion.js` 的弹簧/时长分离；减弱动效只覆盖少数规则（`tokens.css:143`、`alert-switch.css:281`），其他 CSS 过渡不受 `body.reduce-motion` 控制 |
| AppKit 颜色/材质令牌 | `Sources/GboardSystem/BoardGlassMaterial.swift:50-76` | 深色/浅色材质：blur、saturation、brightness、contrast、style、tint RGB/opacity、scrim、tintOpacityReduced | 仅原生端消费，未与 WebUI CSS 令牌建立共享来源；调色盘可直接修改并写回 `darkGlass/lightGlass`（调试态） |
| AppKit 几何/动效参数 | `DesktopBoard.swift:5,169-175,391`；`BoardPresentationTransition.swift:5-6,15-18,27-37`；`BoardThemeTransition.swift:5,20-22,29-49`；`BoardFrameAnimating.swift:18-23`；`BoardResizeDrag.swift:45-47` | 圆角 28；Mission Control 0.18s 淡变；窗口呼出 0.12s、缩放增量 0.02、smoothstep；主题 0.42s、三次缓动、step 夹到 `1/15`；复位帧动画 0.3s、120fps、`.easeInOut`；缩放命中 slop 24/16/12 | 原生端各动画机制互相独立，参数无统一来源；`BoardResizeDrag` 的 24/16/12 是命中几何而非运动参数，不应误并入动效令牌 |
| 跨端重复参数 | `DesktopBoard.swift:5` 与 `tokens.css:50`；`BoardThemeTransition.swift:5` 与 `tokens.css:102,108`；`DesktopBoard.swift:268` 与 `app-settings.js:41`；`BoardEngine.swift:98` 与 `preview-store.js:9`、`environment.js:6`、`tag.js:7`；`preview-store.js:10-12` 与 `tokens.css:33,39,40` | 圆角 28px；主题 0.42s；主题淡变清理计时 0.67s（`0.42+0.25`）与 WebUI 480ms；默认 Tag `#8E8E93` 四处；seed Tag 颜色 `#34C759`、`#3898FF`、`#E5A910` 与令牌值相同 | 属 #91 的跨端令牌来源/迁移范围；本次可作为静态可检测的重复字面量入口，但需区分“同值不同意图”，不能仅按数值相等合并（ADR-0005:19） |

### 2.2 重复实现、绕行与运动状态写入点（已证实）

| 类别 | 证据（路径与行号） | 能否可靠自动识别 | 备注 |
| --- | --- | --- | --- |
| 直接改写弹簧对象字段（`x`/`v`/`t`） | `focus-card.js:99-108,110-112,125,143,158-164,178-221,240-252,432-441,483-484`；`perspective-dock.js:40-44,64-70,80-92,107`；`tag-picker.js:106-112,236-241,273-280,308-309,318-320,404-405,432-433,467-468`；`alert-switch.js:133,247-261,276,301,320-321,389-390,472-473,487,510,513,530-531,712`；`analog-clock.js:61,71-75,105-106`；`number-dial.js:23-24,70-72,82,100-101`；`schedule-calendar.js:51,90-92,121-122,154`；`desktop-board.js:53,64,76,79,95`；`overview.js:63-64`；`app.js:167,243`；`app-settings.js:23` | 语法规则可识别：`*.js` 中 `.x =`、`.v =`、`.t =` 写入与 `engine.springs/frameHooks` 增删，允许文件仅 `motion.js` 及明确的机制实现；需处理变量名与 `Object.assign` 变体 | 当前最直接的“公共动效机制未独占运动状态”证据；量大，基线需按文件/函数锚点聚合而非每个赋值一行 |
| 业务/领域模块直接管理全局运动机制 | `overview.js:63-64`（读 `state.js:14` 的 `railPress`）；`app.js:59-79,167,243`（全局 `frameHooks`、`viewLayers` 弹簧）；`desktop-board.js:52-98`（创建/销毁视图弹簧）；`app-settings.js:22-24`（写 `engine.reduceMotion`）；`native-state.js:67` | 可检查 `engine` 属性写入、`engine.springs`/`frameHooks` 操作是否位于允许模块；跨模块共享弹簧 `state.js:14` 需按导出注入/调用关系判断 | `app.js:68-77,188` 与 `desktop-board.js:54` 用 `pendingConfirmations`/`hasPendingExits`/`nativeMutationCount` 延迟视角与列切换，也是确认-提交时序耦合点（见下） |
| 自定义 rAF / 物理循环 | `bell-button.js:58-117`（自建积分器、`requestAnimationFrame`、`performance.now`）；`hold-confirm.js:84-104`（自建 `holdLoop`、`setTimeout`）；`tag-picker.js:499-562`（`ARM_MS`、`performance.now`、自建 RAF）；`alert-switch.js:72-100`（框架 `dt/(8/30)` 插值） | 可检查 `requestAnimationFrame`、`performance.now`、`setTimeout` 出现位置；允许白名单（公共机制/必要的外部边界），但“定制绘制共存”需按 ADR-0005:21 逐案评审 | 这些实现同时绕开 `engine.timeScale`、暂停/慢放、统一释放与结果回调；例如 `tag-picker.js:510` 使用 `performance.now() * engine.timeScale` 而不使用 `engine.clock`，生命周期与慢放语义不一致 |
| 组件自己定义视觉/运动参数 | 见 §2.1“组件内联参数”行 | 可检查 `mk(x, [数字, 数字])`、`tune(..., 数字, 数字)` 与常见时长字面量；完整语义合并不可自动判定 | 例如 `focus-card.js:99,100,108` 的 `[260,24]`、`[260,28]`、`[300,26]`；`perspective-dock.js:64` 与 `view-effects.js:105-106` 的 `600,44` |
| 两套长按确认实现 | `hold-confirm.js:74`（`HOLD_MS = 800`）与 `tag-picker.js:499`（`ARM_MS = 450`）；两者都用环形进度并在达到阈值后执行删除/确认（`hold-confirm.js:84-104`、`tag-picker.js:499-562`） | 可检查“除公共 Hold Confirmation 外不得出现长按阈值计时器/环形进度实现”的显式规则；语义相似性由评审判断 | GLOSSARY:81-82 定义 Hold Confirmation 为打卡、归档、停用与永久清理共用的确认手势；Tag Picker 的拖拽删除是否属于同一语义需维护者判断（列为待决问题） |
| 圆形图标按钮视觉重复 | `buttons.css:1-61`（`.sym-btn`）；`perspective-dock.css:121-150`（`.overdue-trigger-btn`）；`hold-confirm.css:1-92`（`.hold-done-btn`）；`tag-picker.css:62-96`（`.tag-icon-pill`）；`event-editor.css:160-180`（`.weekday-pill`）；`alert-switch.css:151-190`（`.cal-day`） | 只能可靠识别重复的缓动/时长字面量与类名选择器；视觉是否同义由评审判断 | 都存在圆形尺寸、hover/active 缩放与过渡定义；`buttons.css:29,55`、`perspective-dock.css:23,134,145` 等重复同一曲线 |
| 主题过渡双份实现 | 原生 `BoardThemeTransition.swift:5,20-22,42-49` + `DesktopBoard.swift:240-303`；WebUI `tokens.css:102-108` + `app-settings.js:30-45` + `motion.js:46-49`（`--fade` 设置） | 可检查字面量 0.42s / 0.67s / 480ms 与 `theme-fade` 规则；两端的实现是否符合同一契约需按 #91 决定 | 同一主题淡变意图在两端分别定义时长与缓动；WebUI 额外有 `theme-fade` 类及 480ms 清理定时器 |
| 默认 Tag 颜色重复字面量 | `BoardEngine.swift:98`、`preview-store.js:9`、`environment.js:6`、`tag.js:7` 均为 `#8E8E93`；`preview-store.js:10-12` 的三种颜色与 `tokens.css:33,39,40` 相同 | 可跨文件精确匹配字面量并报位置；是否应统一为令牌需按 #91 的“相同设计意图”判断 | 默认 Tag 是持久化常量，颜色属于视觉设计意图，属于候选跨端令牌项 |
| 绕过原生命令包装 | `tag-picker.js:260,266` 直接 `client.execute('endTagGesture'/'beginTagGesture')`，绕过 `native-state.js:74-87` 的 `nativeCommand`（增减 `nativeMutationCount`）；`app.js:229,254` 直接调 `client.execute('reportRuntimeError'/'webReady')` | 可检查除 `environment.js`/`board-client.js`/`native-state.js` 外的 `client.execute` 调用；需允许非数据类命令（`webReady`、`reportRuntimeError`）白名单 | 手势命令本身不是数据写入，但绕过了统一的桥接入口与 mutation 计数，后续契约检查需明确允许集合 |
| 确认后延迟提交并阻塞无关操作 | `hold-confirm.js:95-100`：达到阈值先 `pendingConfirmations += 1`，再 `setTimeout(..., withConfetti ? 540 : 120)` 才调用 `onConfirm`；`app.js:63-77,188`、`desktop-board.js:54`、`native-state.js:45`、`focus-card.js:516` 用 `pendingConfirmations` 延迟状态同步/视角/列切换 | 语法上可识别 `setTimeout` 延迟 `onConfirm` 与 `pendingConfirmations` 的使用点；行为契约需测试/实跑 | 与 ADR-0006:7“用户确认后立即发起提交”、ADR-0006:13“只限制真实冲突操作，允许无关对象和视角继续响应”及 CODING_STANDARDS §3 直接冲突；是 #99 的处理范围，#90 需决定是否纳入基线 |
| 模块级副作用与释放缺口 | `motion.js:40-44,64-70`（`timers` 无取消/作用域）；`glass-edge.js:4-6,43-57`（导入时读 CSSOM、挂全局订阅/MutationObserver/监听器，无 dispose）；`bell-button.js:103-117`（自建 RAF 循环不检查 `btnEl.isConnected`，返回值只有 `setSubscribed`）；`hold-confirm.js:97-100`（`setTimeout` 未在组件销毁时清理） | 可检查模块顶层的 `addEventListener`/`MutationObserver`/`requestAnimationFrame` 与缺少对应清理；行为需实跑验证 | 属于公共机制与基础组件的生命周期缺口，与 ADR-0005:21“释放接口”和 CODING_STANDARDS §3“释放资源”相关；需区分真实用户可见缺陷与静态风险 |

### 2.3 现有测试与覆盖缺口

测试执行入口：`scripts/test.sh:86-89` 用 `node --test Tests/WebUI/*.test.mjs`；`project.yml:61-72` 将整个 `Tests` 目录加入 `GboardTests` target；`scripts/test.sh:59-84` 用 `xcodebuild` 运行 XCTest。`scripts/test.sh:146-158` 在 `unit`/`ci` 中运行 WebUI 测试，XCTest 在 `ci` 中按改动面决定是否运行（`102-118`）。

| 测试文件 | 已覆盖 | 未覆盖/缺口 |
| --- | --- | --- |
| `Tests/GboardSystemTests/BoardPresentationTransitionTests.swift:4-69` | 缩放从 1 到 1.02、往返单调、双向反向保持缩放值、减弱动效立即到达 | 只断言 `scale`，未断言速度连续（反向时仅比较 `scale` 值，行 37-38、46-48）；未断言 120ms 内单调约束（`ADR-0005:25`）；未驱动真实 `displayLink` |
| `Tests/GboardSystemTests/BoardThemeTransitionTests.swift:4-44` | 反向保持 `fraction`、主题插值、`reset` 取消 | 未覆盖减弱动效、`DesktopBoard` 的 `outgoingGlassView` 重排与 fallback 定时器、实际帧时序 |
| `Tests/GboardSystemTests/BoardResizeTests.swift:5-53` | 玻璃可见边界命中的 8 方向、拖拽保持对角、吸附计数 | 不涉及运动；命中常量 24/16/12 的变更由测试间接约束 |
| `Tests/GboardSystemTests/BoardPlacementCalculatorTests.swift:4-102` | 尺寸档位、位置、吸附、屏幕重连/主屏切换、鼠标锚点 | 不覆盖 UI 渲染与窗口呼出动画 |
| `Tests/GboardSystemTests/BoardCoordinatorTests.swift:6-63`、`GboardSystemServicesTests.swift:7-313`、`Tests/GboardBridgeTests.swift:4-51` | 领域/系统服务/桥接协议、帧动画取消与迟到完成（用 `BoardFrameAnimatorDouble`）、热键、通知、Tag 手势消息形状 | 用双替身代替真实动画器；未验证真实 `NSViewAnimation`/`displayLink`/`NSAnimationContext` 的速度与完成时序；未覆盖 `DesktopBoard` 与 WebUI 的集成 |
| `Tests/GboardCoreTests/BoardEngineTests.swift` | Rule/Event/Tag 持久化、归档、清理、通知队列 | 领域数据测试，不覆盖设计系统视觉/交互组件 |
| `Tests/WebUI/analog-clock.test.mjs:6-65` | `createAnalogClock` 时间模型、回绕、分钟/小时步进、`valueAt` | 不覆盖 `mountAnalogClock` 的 DOM、WAAPI、弹簧、减弱动效与释放 |
| `Tests/WebUI/event-draft.test.mjs:6-80` | 草稿字段、保存命令、校验、类型/星期保留 | 不覆盖 Event Editor DOM、焦点、Tag Picker、Alert Switch 交互 |
| `Tests/WebUI/board-client.test.mjs:7-280` | 预览/原生状态同步、dedupe、排序、未来提醒刷新 | 不覆盖 UI 渲染、事件处理、动效状态 |
| 无对应测试的模块 | — | `motion.js` 契约、`view-effects.js`、`glass-edge.js`、`focus-card.js`、`perspective-dock.js`、`hold-confirm.js`、`alert-switch.js`、`tag-picker.js`、`segmented-control.js`、`number-dial.js` DOM 行为、`desktop-board.js` 视图切换、`app-settings.js` 设置交互、全部组件视觉样式与响应式布局 |

测试质量标准（`CODING_STANDARDS.md` §7，行 48-61）禁止像素级脆测、模式/毫秒阈值断言与私有实现断言；因此后续“运动契约测试”应通过可控时间源和公共接口验证值与速度、合法范围、结果状态、释放，而不是依赖真实帧率或截图。现有 `docs/research/native-window-test-assertions.md:5-15`（本机文件，被 `.gitignore` 排除、不入库）也说明当前 `displayLink`/`NSAnimationContext` 测试采样的平台限制。

### 2.4 当前 CI 能可靠识别什么

- **触发与范围**：`.github/workflows/ci.yml:3-8` 只在 `pull_request` 指向 `main`/`codex/**` 或 `workflow_dispatch` 时运行；job 名 `Full CI`（`ci.yml:14-16`），运行 `bash scripts/test.sh ci "origin/${{ github.base_ref }}"` 或 `unit`（`ci.yml:39-46`）。
- **始终执行的静态检查**：`scripts/test.sh:14-57` 依次运行：
  - `scripts/verify-source.py`（`test.sh:15`）：资源清单一致性/存在性（`webui_resources.py:10-22`）、HTML/JS/CSS 本地引用与越界（`verify-source.py:15-31,34-55`）、内联 `<style>`/`<script>`（`70-71`）、CSS 花括号平衡（`72-75`）、JS 语法 `node --check`（`77-79`）、ES module 循环依赖（`94-106`）、命名导入是否存在导出（`108-112`）、打包资源一致性（`114-122`）、Swift 中本地化 Dock owner 名匹配的反例（`124-130`）。输出为 `WebUI/modules/...: error` 或资源名，无修复目标/规则分类。
  - `biome lint WebUI`（`test.sh:18`）：`biome.json:4-8` 仅包含 `WebUI/GboardBridge.js`、`WebUI/modules/**`、`WebUI/styles/**`，排除 vendor；`formatter.enabled=false`（`biome.json:9-12`），规则是推荐集合并关闭少量规则（`biome.json:13-31`），不含架构规则。
  - `swiftlint lint --strict --quiet`（`test.sh:19`）：`.swiftlint.yml:1-39` 的 `only_rules` 全是通用风格/正确性规则（如 `force_cast`、`force_try`、`empty_count`），不含依赖或自定义架构规则。
  - Python 脚本语法 `ast.parse`（`test.sh:20-26`）；测试目录卫生扫描（禁止测试 `import WebKit`、禁用 `XCUIApplication/XCUIElement`，禁止 `WebUI/**/*.test.*` 和 `scripts/test_*.py|sh` 成为 CI 外孤儿，`test.sh:27-52`）；所有 shell 脚本 `bash -n` 与 `.githooks/pre-commit`（`test.sh:53-54`）；`git diff --check` 工作区与暂存区（`test.sh:55-56`）。
- **本地 `pre-commit`**：`.githooks/pre-commit:4-5` 执行 `bash scripts/test.sh static`；`docs/development.md:15` 说明本地 pre-commit 执行相同命令。因此凡加入 `static_checks` 的架构检查会自动进入本地提交与 CI 的必跑路径。
- **CI 在什么情况下不跑 XCTest**：`scripts/test.sh:102-118` 仅在改动文件匹配 `Sources/*`、`Tests/*`、`Resources/*`、`project.yml`、`.swiftlint.yml`、`scripts/test.sh`、`scripts/build-core.sh`、`.github/workflows/ci.yml` 时运行 XCTest；WebUI 改动只会触发 `static_checks` 与 `webui_tests`（`test.sh:151-158`）。因此若把架构检查放进 XCTest，它会在此类改动上被跳过；**结论：架构门禁必须放在 `static_checks`（或独立但由 `static_checks` 调用的脚本）**。
- **现有 CI 不能可靠识别**：跨模块概念分层/反向依赖（无非 UI 模块的层映射；`verify-source.py` 只查环，不查方向）；Swift 文件间类型依赖（单 `Gboard` target，`project.yml:22-30` 将整个 `Sources` 编入一个 target，编译器不阻止跨目录引用；当前只靠导入框架而非模块边界）；运动状态直接写入与 `engine` 生命周期；重复实现入口（如两套长按、重复按钮样式、重复曲线/字面量）；生成令牌偏离来源（尚无生成源）；公共组件缺失契约覆盖（尚无组件/能力元数据）；运动速度连续与释放行为（需要可控时间测试 + 实机）。
- **现有检查中可复用的可靠事实**：`webui-resources.py:18-21` 要求清单与 `WebUI` 中所有 `.html/.js/.css`（及 `-LICENSE`）完全一致；`verify-source.py:114-122` 校验打包目录文件与源码逐字节一致并拒绝清单外文件。这两项可直接扩展为后续“开发资源不进入发行包”的检查（#96/#107），但需先决定清单区分生产/开发资源。

## 3. 依赖方向模型与现状偏差

### 3.1 候选分层映射

按 ADR-0005:17 与 `CODING_STANDARDS.md` §8 的层级名称，对齐本仓现有文件（这是候选分层，需要维护者确认后写入规则目录）：

| 层级 | 候选归属 | 说明 |
| --- | --- | --- |
| L4 业务视角与功能模块 | `WebUI/modules/app.js`（composition root）、`desktop-board.js`（视角路由/渲染调度）、`overview.js`、`plans.js`、`overdue-board.js`、`archive-box.js`、`event-editor.js`、`app-settings.js` | 负责页面/视角、入口事件、组装组件与数据动作；只应向下调用 |
| L3 领域组件 | `record-components.js`（记录列表/卡片布局）、`focus-card.js`（Focus Card）、`perspective-dock.js`（Perspective Dock）、`tag-picker.js`（Tag Picker）、`alert-switch.js`（Alert Switch 组合 `schedule-calendar.js`、`schedule-genie.js`、`bell-button.js` 与 `analog-clock.js`/`number-dial.js`）、`tag.js`（Tag 视觉）、`hold-confirm.js`（Hold Confirmation 可归 L2 基础或 L3 语义，见开放问题） | 可依赖基础组件、公共样式/动效机制、令牌；不应直接依赖业务视图 |
| L2 基础组件 | `segmented-control.js`（切换/分段基础封装）、`number-dial.js`、`analog-clock.js` 的基础时间模型（`analog-clock.js:4-34`）、`hold-confirm.js`（若作为通用长按交互原语）、AppKit 侧 `BoardResizeView`/`BoardWebView` 等宿主输入原语（`DesktopBoard.swift:540-661`） | 提供默认外观、输入、无障碍、取消与释放；不感知具体业务对象 |
| L1 公共样式与动效机制 | `WebUI/modules/motion.js`（弹簧/帧循环/令牌）、`view-effects.js`（翻转、弹性分段、滚动渐隐、transient 栈）、`glass-edge.js`（玻璃高光指针）；`WebUI/styles/` 中的共享样式部分（当前 `buttons.css`、`record-views.css`、`hold-confirm.css` 等混合了公共与组件专用选择器）；AppKit `BoardPresentationTransition.swift`、`BoardThemeTransition.swift`、`BoardFrameAnimating.swift` | 独占运动状态、提供公开接口与释放；不依赖业务或数据模块 |
| L0 设计令牌 | `WebUI/styles/tokens.css`、`WebUI/modules/motion.js:6-25` 的 `TOKENS`、AppKit `BoardGlassMaterial.swift:50-76` 与几何/时长常量、`DesktopBoard.swift` 等处的布局常量 | 原始值与语义令牌；跨端共享参数未来由独立来源生成（#91），平台专属值留在本端 |
| 数据/传输适配（横切关注点，需明确独立层） | `board-client.js`、`board-calendar.js`、`preview-board-adapter.js`、`preview-store.js`、`environment.js`、`native-state.js`、`GboardBridge.js`；Swift `GboardBridge.swift`、`BoardCoordinator.swift` 等 | ADR-0005:11 只定义了 UI 依赖链，没有命名数据/桥接层。当前 `native-state.js` 同时承担传输适配与视图同步，需拆分或明确其依赖方向 |

### 3.2 已观察到的反向依赖、循环风险与运动状态写入点

当前静态导入图无环（见 §2.4），但以下边或写点与候选分层不一致。表中“确定程度”区分源码可证实与需评审：

| 位置 | 现状与证据 | 与目标层的冲突 | 确定程度/建议 |
| --- | --- | --- | --- |
| `WebUI/modules/glass-edge.js:1-2,44-50` | 公共样式机制导入 `environment.js` 并订阅 `client` 的原生/预览能力，以决定玻璃指针来源；模块顶层还读取 `document.styleSheets`（行 4-6）并注册全局 `MutationObserver`/监听器（行 53-57） | L1 公共机制依赖数据/传输层，形成 L1 → 数据层反向依赖；模块级生命周期无释放 | **已证实**；建议将指针输入改为由 composition root 注入/事件总线，或把 `glass-edge` 归为宿主适配并明确允许例外；规则可扫描导入边 |
| `WebUI/modules/native-state.js:1,60-71` | 传输适配模块导入 `view-effects.js` 并在 `syncNativeSettings` 中直接查询 DOM、调用 `syncElastic` 同步分段控件；同时 `applyNativeState` 调用 `renderCurrentView`/`switchWindowView` | 数据/桥接层依赖视图机制和视图渲染；职责混合 | **已证实**；候选方案是拆分 transport/state sync 与 UI bridge，或在图层规则中把 `native-state` 归为业务边界并禁止其他模块反向依赖 |
| `WebUI/modules/state.js:1,14,17-19` 与 `overview.js:63-64`、`app.js:167`、`desktop-board.js:53`、`focus-card.js:519` | `state.js` 在数据状态模块中创建共享弹簧 `railPress`（`mk`），多个视图/组件直接写 `railPress.t`/`.v`/`.x` | 运动状态不是由公共机制独占；共享可变对象跨越数据/视图层 | **已证实**；候选动作是移入 Tag Rail 组件或提供公共 `press` 接口；规则检查 `.x/.v/.t` 写入位置 |
| `WebUI/modules/desktop-board.js:52-98` | 业务视角路由直接创建 `mk(0, TOKENS.fade)`、写 `outgoing.spring.t`/`incoming.spring.t`、手动判定 settled 并删除 `engine.springs` | L4 业务模块管理 L1 运动状态与生命周期 | **已证实**；应在公共动效机制暴露视图层过渡的创建/重定目标/销毁接口，或把视图过渡下沉为公共组件 |
| `WebUI/modules/app.js:59-79,167,243` | composition root 添加全局 `engine.frameHooks`、重置 `railPress`、创建 `viewLayers` 弹簧、直接写 `engine.timeScale` | composition root 直接操纵公共机制内部状态 | **已证实**；部分可视为应用组装职责，需在规则中明确允许的 composition 例外范围 |
| `WebUI/modules/app-settings.js:22-28` | 业务视角写 `engine.reduceMotion` 并直接调用 `resetGlassMotion` | 无障碍偏好的真源与写入应收口于公共机制/应用设置服务；业务视图直接改写 `engine` | **已证实**；候选规则禁止在 `motion.js` 之外写 `engine.reduceMotion`/`timeScale`，由公共 API 接收变更 |
| `WebUI/modules/archive-box.js:18-24` | 业务视角直接绑定 `bindHoldConfirmBtn` 并调用 `focusDeck.exitCards`、`container.querySelectorAll('.ex-card')` | 允许业务使用下层组件，但跨过组件边界直接依赖 Focus Card 内部 DOM/方法 | **已证实事实**；是否算违规需维护者判断；建议由 Focus Card/记录列表组件提供统一的批量退场确认入口 |
| `WebUI/modules/focus-card.js:3-7`、`overview.js:5-6`、`record-components.js:6` | 领域组件依赖兄弟领域组件：Focus Card 导入 Perspective Dock（`perspective-dock.js`）以关闭 Dock；Overview 导入 Focus Card/Perspective Dock；`record-components.js` 导入 Focus Card | 兄弟领域组件耦合可能形成隐式循环或使公共组合逻辑难以复用；静态导入目前无环 | **已证实导入边**；建议通过事件/回调或上层 composition 解耦，至少加入层级规则检查 |
| `WebUI/modules/event-editor.js:10,136` 与 `app-settings.js:103-104` | 业务视角直接调用 `renderTagPickerSection`/`mountScheduleFields`/`mountElasticSegmented` 并操作 DOM | 业务→领域/基础是允许方向；但绕过封装、直接散落组件挂载逻辑，会在组件新增时形成多个入口 | **已证实**；规则不必禁止向下调用，应通过契约覆盖检查确保组件入口唯一 |
| `WebUI/modules/tag-picker.js:260,266` | 直接 `client.execute('beginTagGesture'/'endTagGesture')`；`native-state.js:74-87` 才有 `nativeCommand` 计数 | 绕过统一原生命令入口；`nativeMutationCount` 不感知手势 | **已证实**；候选规则限制 `client.execute` 调用面，或提供专用能力接口 |
| `WebUI/modules/alert-switch.js:72-100,247-261,530-531`；`analog-clock.js:71-75,135-190`；`bell-button.js:58-117`；`schedule-calendar.js:89-155` | 领域/基础组件直接操作自身弹簧、自建 RAF/WAAPI 循环并自定义完成判定 | 违反“公共动效机制独占运动状态；业务模块声明目标与动效语义”（ADR-0005:21）；同时定制绘制/WAAPI 是 ADR 允许的共存技术，需区分“技术共存”与“状态写入绕过” | **已证实代码事实**；建议规则先限制直接写 `.x/.v/.t` 与自建 `requestAnimationFrame` 的入口，再在 #92/#94/#95/#99 等迁移中逐项删除基线 |
| `WebUI/modules/hold-confirm.js:95-100` 与 `state.js:19` 的阻塞链 | 达到阈值后延迟 120/540ms 调 `onConfirm`；同时 `pendingConfirmations` 延迟 `applyNativeState`（`native-state.js:45`）、视角切换（`desktop-board.js:54`）、列切换（`focus-card.js:516`） | 不符合 ADR-0006:7,13 的确认即提交与无关操作不阻塞规则 | **已证实源码行为，运行影响待复现**；属于 #99 迁移范围，需在 #90 基线中处理或明确不纳入首轮规则 |
| `WebUI/modules/glass-edge.js:43-57`、`motion.js:40-44,64-70`、`bell-button.js:103-117`、`hold-confirm.js:97-100` | 全局机制缺释放接口；定时器/RAF 未必随组件销毁取消 | 与 CODING_STANDARDS §3“释放资源”和 ADR-0005:21 的释放接口不符 | **源码事实明确；用户可见影响待复现**；后续公共机制契约测试 #92 可覆盖，架构检查可检测已知绕过模式 |

### 3.3 Swift 侧依赖与单 target 限制

- Swift 源按目录分为 `Sources/GboardApp`、`Sources/GboardSystem`、`Sources/GboardCore`（`project.yml:22-30` 的 `sources: - path: Sources`），但全部编译进同一个 `Gboard` application target；`GboardCore` 只导入 `Foundation`/`GRDB`（`BoardEngine.swift:1-2`），`GboardSystem` 使用 `Foundation`/`CoreGraphics`/`AppKit`/`Carbon`/`ServiceManagement`/`UserNotifications`，`GboardApp` 使用 `AppKit`/`WebKit`/`Foundation`（各文件导入行见 `Sources/**`）。
- 因为单 target，Swift 编译器不会阻止 `GboardCore` 引用 `AppKit` 类型或 `GboardSystem` 引用 `GboardApp` 视图；要落实“业务视角 → 领域组件 → 基础组件 → 公共样式与动效 → 令牌”的单向依赖，只能靠源码路径/导入/符号级规则或拆 target。当前 `GboardSystem` 中的 `BoardPresentationTransition`、`BoardThemeTransition`、`BoardGlassMaterial`、`BoardFrameAnimating`、`BoardResizeDrag` 是原生侧公共动效/参数机制，`DesktopBoard.swift` 是宿主视图，AppKit 窗口生命周期与服务由 `GboardSystemServices.swift` 协调；这套分工本身清晰，但缺少机器可读声明。
- 可可靠检查的候选 Swift 规则（需维护者确认）：`Sources/GboardCore/**` 不得导入或引用 `AppKit`/`WebKit`（当前符合）；`Sources/GboardSystem/**` 不得导入 `WebKit`（当前符合，`BoardPaletteController` 在 `GboardApp`）；共享过渡文件（`BoardPresentationTransition.swift`、`BoardThemeTransition.swift`、`BoardGlassMaterial.swift`、`BoardFrameAnimating.swift`）不得引用 `DesktopBoard`（当前符合）；`DesktopBoard` 等视图文件不得手写与 `BoardPresentationTransition`/`BoardThemeTransition` 重复的 magic duration（当前存在 `DesktopBoard.swift:171` 0.18 与 `DesktopBoard.swift:268` +0.25 等，需要按规则定义判断是否纳入）。这些规则只能覆盖可证实的导入/符号模式，不能证明所有 Swift 依赖方向。

## 4. 基线、例外与检查机制设计选项

### 4.1 检查机制选型

| 选项 | 能力与约束 | 适配判断 |
| --- | --- | --- |
| **扩展/新增 Python 静态检查器，由 `scripts/test.sh static_checks` 调用** | Python 3 已是 CI/本地工具（`.github/workflows/ci.yml:28-31`、`test.sh:15,20-26`）；可复用 `webui_resources.py` 的资源枚举、`verify-source.py:39-55` 的 `HTMLParser`、`verify-source.py:57-112` 的 JS 导入/导出解析模式，以及正则/简单语法扫描 Swift/CSS。在 `pre-commit`（`.githooks/pre-commit:5`）和每次 `Full CI` 的 `static` 阶段始终运行，不被 `ci_needs_unit_tests` 的改动面判断跳过。 | **推荐作为主门禁**；可独立成 `scripts/verify-architecture.py` 并保持 `verify-source.py` 的资源/语法职责，或把层规则并入 `verify-source.py`。不引入新运行时依赖（Node 只用于现有语法检查）。 |
| Swift XCTest（`Tests/GboardSystemTests` 等） | 能直接调用 Swift API，但需要 Xcode/macOS；`scripts/test.sh:102-118` 只在 Swift/构建文件变化时运行 XCTest；`pre-commit` 只跑 `static`（`.githooks/pre-commit:5`），不跑 XCTest。 | **不适合作为“新增违规必失败”的唯一门禁**；适合后续动效契约/组件行为测试（#92/#94 等），或作为检查器的回归测试之一但不能替代始终执行的静态步骤。 |
| SwiftLint 自定义规则 | 现有 `.swiftlint.yml:1-39` 只列通用规则，能支持自定义正则规则；只在 Swift 代码上运行，且由 `test.sh:19` 强制执行。 | 可补充少量 Swift 路径/导入规则，但无法覆盖 WebUI/CSS/HTML，也无法统一输出跨端违规与基线；不建议作为主机制。 |
| Biome 自定义规则/插件 | 现有 `biome.json:13-31` 只启用推荐 lint；覆盖 JS/CSS，但无 HTML 与 Swift，规则表达和跨文件位置/基线输出能力有限。 | 可继续承担格式/通用 lint；不建议把架构规则拆进 Biome，以免与 Python 检查重复和输出分裂。 |
| Node `node --test` | 仅运行 `Tests/WebUI/*.test.mjs`（`test.sh:86-89`），在 `unit`/`ci` 中执行，不在 `static`/`pre-commit`；无跨语言文件扫描。 | 用于现有纯模型行为测试；新增架构样例自测应随静态检查运行，避免被 `ci` 的改动面条件跳过。 |

**约束提醒**：现有静态检查明确拒绝 `scripts/test_*.py|sh`（`scripts/test.sh:46-48`）和 `WebUI/**/*.test.*`（`test.sh:43-44`）。因此架构检查器的样例/自测不能命名为 `scripts/test_*.py` 或放在 `WebUI` 下；可放在 `Tests/Architecture/fixtures/`（由检查器扫描）或采用 `scripts/verify-architecture.py --self-test` 并在 `static_checks` 中调用，必要时更新该卫生检查的注释/白名单，但不要绕过其“孤儿测试”保护目的。

### 4.2 规则与违规位置模型

建议规则目录按可验证机制分组，每条规则固定输出 `ruleId`、`file`、`stable anchor`、`reason`、建议修复目标（公共组件/机制/令牌路径）。候选规则及可靠性：

| 规则 ID（候选） | 可检查内容 | 可靠性/边界 |
| --- | --- | --- |
| `deps/js-import-cycle` | 复用现有导入图环检测（已在 `verify-source.py:94-106`） | 对 ES static import 可靠；动态 `import()`/订阅式耦合不在此列，继续由既有机检查覆盖语法/导出 |
| `deps/js-layer-reverse` | 给每个 `WebUI/modules/*.js` 配置候选层映射（L0-L4/数据层），检查 `import` 边是否只向下或同允许方向；例如 `glass-edge.js -> environment.js`、`native-state.js -> view-effects.js` | 对静态导入边可靠；重导出/动态 import 需扩展；层映射需维护者确认，映射本身不是“组件清单” |
| `deps/swift-framework-boundary` | `Sources/GboardCore/**` 不允许 `import AppKit`/`WebKit`；`Sources/GboardSystem/**` 不允许 `import WebKit`；共享动画文件不引用 `DesktopBoard` | 导入/Swift 文件引用模式可扫描；单 target 无法保证全部符号依赖，规则应明确覆盖范围 |
| `motion/direct-spring-write` | 除 `motion.js` 外，禁止写入弹簧对象 `.x`/`.v`/`.t` 或增删 `engine.springs`/`engine.frameHooks`；按文件/函数/选择器聚合存量 | 语法模式可靠（变量名需结合 `mk` 返回值识别）；当前违例量大，基线应聚合到稳定锚点；先禁止新增写入，再随迁移消除 |
| `motion/engine-state-write` | 除 `motion.js` 外，禁止直接写 `engine.reduceMotion`/`engine.timeScale`/`engine.activeToken` 等；允许明确的 composition root 或注册 API | 属性写入模式可靠；需决定 `app.js` 的 composition 例外；当前 `app-settings.js:23`、`app.js:138` 等可定位 |
| `motion/untokenized-spring` | 检查 `mk(..., [数字, 数字])`、`tune(..., 数字, 数字)` 等弹簧参数不在 `motion.js:6-25` 的行为；基线按调用位置记录 | 对数组/数值字面量模式可靠；不判断“语义是否应合并”，后者留给评审；`focus-card.js:99,100,108` 是直接样例 |
| `motion/custom-raf-or-delay` | 禁止业务/领域模块自建 `requestAnimationFrame`/`performance.now`/`setTimeout` 作为运动或完成计时；允许公共机制或显式白名单的定制绘制 | 语法可识别，但 `hold-confirm`、`bell-button`、`tag-picker` 等现有实现需全部基线化并决定迁出顺序；不能把所有 CSS 过渡一刀切禁止（ADR-0005:21 允许共存） |
| `dup/literal-token-candidate` | 精确检查跨文件重复字面量/缓动曲线/时长（如 `#8E8E93`、`0.42s`、重复 `cubic-bezier(...)`、内联时长常量），输出所有出现位置 | 对字面量精确匹配可靠；是否应统一按 #91 评审；不作为视觉相似性判断 |
| `dup/entry-point` | 明确禁止的重复入口，例如除 `hold-confirm.js` 外不得出现长按阈值计时器/环形进度实现；除公共按钮样式外不得新建 `.sym-btn` 同类圆形按钮规则 | 需要逐条定义模式与白名单，初期尽量窄；语义相似性由评审；`tag-picker.js:499-562` 与 `hold-confirm.js:74` 为候选存量 |
| `bridge/execute-bypass` | 限制 WebUI 业务模块直接调用 `client.execute`，白名单非数据命令与入口模块 | 简单调用模式可检查；允许清单需确认（`tag-picker.js:260,266` 当前绕过 `nativeCommand`） |
| `tokens/generated-drift`（后续 #91） | 暂无可检查对象；#91 建立独立来源与生成产物后，`verify-source.py` 现有打包一致性检查可扩展；禁止手改生成物 | **待 #91 定义来源格式与生成器后实现** |
| `contracts/component-coverage`（后续 #96/#107） | 从组件定义、导入/导出、能力声明推导适用契约测试覆盖；不从手工清单读取 | **待公共动效接口与组件能力元数据建立后实现** |
| `dev/bundle-assets`（后续 #96/#107） | 校验正式发行包不含调试入口/展示资源；可复用 `verify-source.py:114-122` 与 `webui_resources.py:10-22` 的清单比对 | 现状已显示 `palette.*` 在清单中；规则需先区分生产/开发清单，避免把当前打包链误判为合规 |

**位置锚点选择**：基线键建议为 `(ruleId, relativePath, anchor)`，其中 `anchor` 取函数名/类名/导出名/选择器/数据模块名或稳定的代码片段标识，而不是纯行号。行号作为失败信息的一部分输出，用于定位；若把行号写进基线键，任何上方插入行都会造成条目失配。对无法提取语义锚点的位置，使用归一化源码片段哈希作为后备并记录在条目中。对同一文件同一规则的大量重复（如直接写 `focus-card.js` 多处），需要确定聚合粒度（每函数、每对象或每赋值）——这是基线规模与可维护性的关键决策。

### 4.3 基线、批准与移除流程

ADR-0005:37 与 `CODING_STANDARDS.md` §8 已规定基线原则，落地建议：

1. **基线文件**：在仓库内保存单一、可审查的基线文件（候选位置 `scripts/architecture-baseline.json` 或根目录 `architecture-baseline.json`，需维护者定）；每条记录包含 `rule`、`file`、`anchor`、可选 `reason`、`issue`（追踪票号）与 `approvedBy`/批准说明字段（审批证据仍以 GitHub 审阅为准，不以文件字段代替人工批准）。
2. **检查算法**：扫描现代码得到当前违规集合 `V`；读取基线集合 `B`；`V - B` 必须为空，否则报告新增违规（即使同时修复了旧违规、总数不变也失败）；`B - V` 必须为空，否则报告“基线中有已消失的违规，请删除对应记录后再提交”，避免过期条目成为未来违规的避风港。因此“移除旧偏差后同步删除对应记录”由检查器强制而非靠口头约定。
3. **基线不自动扩充**：检查器不提供或被 CI 禁用的 `--update-baseline`/自动写入路径；CI 仅验证。基线新增只在维护者审阅并合并的 PR 中发生；可选的 `.github/CODEOWNERS` 对基线文件要求特定审阅者，以仓库现有的“维护者人工审阅并手动合并”（`docs/development.md:33-35`）作为批准机制。检查器还应验证每条基线记录有非空 `reason` 与有效 `issue`，阻止无说明的批量加入。
4. **输出格式**：每条失败信息必须同时给出规则、位置、原因与应在哪一层修复。例如：
   `[motion/untokenized-spring] WebUI/modules/focus-card.js:99 (focus-card.registerContainer) — 弹簧参数 [260,24] 未在 WebUI/modules/motion.js:6-25 定义；请在公共动效令牌中定义语义令牌后由组件引用。`
   新增违规输出固定为 `new violation`；过期基线输出固定为 `stale baseline entry`；便于评审者一次看出“存量偏差、本次新增、修复位置”。
5. **规则与基线的分阶段上线**：先上线少量可靠规则（导入层级、直接弹簧写入、未令牌化弹簧、重复字面量），对当前存量生成基线并人工审阅；随后随 #91/#92/#94/#96/#99/#107 迁移逐项清理，删除对应基线条目。不要在第一版同时启用所有语义模糊规则，避免大量误报导致基线失控。

### 4.4 合法/违规样例与“一增一减”验证

- **样例验证**：为每条规则准备至少一对合法/违规样例（放在 `Tests/Architecture/fixtures/` 或由 `--self-test` 生成的临时目录），运行检查器断言：
  - 合法样例：退出码 0、无违规输出；
  - 违规样例：退出码非 0，输出包含预期 `ruleId`、文件、锚点/行号和建议修复位置，且不产生其他噪声规则。
  样例覆盖至少：WebUI 层反向导入、JS 循环导入、Swift 禁止框架导入、直接写 `.x/.v/.t`、未令牌化 `mk` 参数、重复字面量、基线新增、基线过期。检查器自测应在 `static_checks` 内自动运行，确保规则本身不会退化。
- **一增一减等量变更证明**：准备一个测试夹具，其基线为 `{A}`；把夹具改为“移除 A、新增 B”后，违规数量仍为 1，但检查器必须因 `B` 不在基线而失败，并报告 `B` 的位置；同时不应因 `A` 消失而报 stale（或若设计为同时报 stale，也可作为配套提示——需在规则说明中明确）。这直接验证基线是按 `(rule, location)` 而非数量比较。再验证“删除 A 且同步删除基线 A”后检查通过，证明清理流程闭环。
- **以一条真实违规路径验证完整流程**：候选路径：
  1. **推荐首条**：`WebUI/modules/focus-card.js:99,100,108` 使用内联弹簧参数 `[260,24]`、`[260,28]`、`[300,26]`，不在 `motion.js:6-25` 的 `TOKENS`。规则 `motion/untokenized-spring` 可定位到具体调用位置；修复目标是 `WebUI/modules/motion.js` 公共令牌（先由维护者确认语义名称，再替换三处调用）；修复后从基线删除对应记录。改动小、无需改行为、可同时用合法/违规样例覆盖。
  2. **依赖规则的真实路径**：`WebUI/modules/glass-edge.js:2` 导入 `environment.js`，规则 `deps/js-layer-reverse` 可将其定位为 L1 → 数据/传输层的反向依赖；修复目标是把指针来源改为由 `app.js` 注入或事件总线分发，或明确将其归入允许的宿主适配层。适合验证“跨层反向依赖”而不是仅参数规则，但改动涉及运行时行为，需要实机验证与评审。
  3. 其他候选：`overview.js:63-64` 直接写共享 `railPress.t`（运动状态归属）；`tag-picker.js:260,266` 绕过 `nativeCommand`。维护者需选定一条作为 #90 验收路径，建议优先 1，再以 2 作为依赖规则演示。

### 4.5 与后续验收项对应，避免第二份组件清单

| 待新增检查/契约 | 对应后续验收项 | 当前依赖 | 接入方式 |
| --- | --- | --- | --- |
| 跨端令牌单一来源生成与产物漂移检查 | #91 AC2“构建从一个独立来源生成共享定义…CI 能拦截生成产物偏离来源” | 尚无生成源/产物；`tokens.css` 与 `motion.js`、Swift 参数仍分离 | 由 #91 定义源文件与生成器后，扩展 `verify-source.py`/新检查器校验生成产物逐字节或语义等价；禁止手改产物 |
| 生成令牌/公共表面迁移与基线删除 | #91 AC3“按盘点结果迁移共用表面、玻璃高光、文字、间距和深浅色主题，移除被替代的定义与基线项” | 当前 §2.1 列出多处跨端重复字面量 | 本文件的规则目录提供 `dup/literal-token-candidate` 位置；迁移后删除对应基线项 |
| 公共动效契约测试（C0/C1、重定目标、结果状态、释放、减弱动效） | #88 阶段 3；#92、#93、#101-#106 等具体交互票 | 当前 `motion.js` 无公共 retarget/dispose/result API；测试只有少数纯模型 | 先通过 #90 基线锁定直接写入，再由公共机制与契约测试迁移；检查器只做结构/状态写入规则，速度/手感留给测试与人工 |
| 基础组件共享行为测试与适用能力推导 | #88 Testing Decisions“按组件定义与依赖推导适用能力…避免手工维护另一份组件清单”；#94、#95、#99、#100 等 | 尚无组件能力声明；`data-module` 覆盖不完整（§1.3） | 从 `GLOSSARY.md` + 现有 `data-module` + 模块导入/导出/能力声明推导；缺失标记在 #96 补齐，不新建手写组件表 |
| 组件展示环境与生产资源隔离 | #96（名称/变体/连续交互/资源不进入发行包）、#107 AC2 | 现有 `palette.*` 已进入 `webui-resources.txt`；无常驻展示环境 | 复用 `webui_resources.py` 清单与 `verify-source.py:114-122` 做发行包断言；#96 负责展示入口与术语映射 |
| 移除旧机制、重复实现与长期例外 | #107 AC1/AC3 | 依赖 #90 基线 + 各迁移票 | 检查器 stale 规则强制删除基线；#107 汇总证据并核销例外 |

## 5. 验收标准映射与后续工作拆分

### 5.1 Issue #90 四条验收标准现状

| 验收标准 | 当前状态 | 证据/说明 |
| --- | --- | --- |
| 1. 覆盖 AppKit 与 WebUI，按术语表关联组件、真实入口、视觉与动效参数来源、重复实现、运动状态写入点、现有测试和缺口；区分已证实行为与待复现风险 | **本文件已按 d13f0d4 完成源码盘点并入库；尚待维护者确认与运行复现** | §1 给出术语表到入口/源码/测试映射；§2 列出参数来源、重复入口、运动写入、测试与 CI；§0/“已证实与待复现边界”区分证据等级。缺口：运行行为未实机验证；`data-module` 有 4 类术语缺失；`palette` 发布包内容待产物核对 |
| 2. 明确单向依赖；允许跨层向下；CI 检查循环、反向依赖、可可靠识别的绕行和重复实现入口 | **已实现首版（见 §7）** | `verify-source.py:94-106` 继续查 JS 环；新增 `scripts/verify-architecture.py` 六条可靠规则接入 `static_checks`；`glass-edge -> environment` 反向边与全部直接写入点已由检查器拦截并进入基线。语义模糊的重复实现入口（视觉相似、同值不同意）按计划留给评审 |
| 3. 基线按规则和违规位置识别存量；一增一减等量变更仍失败；移除旧偏差同步删除记录；未经批准不得自动扩充例外 | **已实现首版（见 §7）** | `scripts/architecture-baseline.json` 以 `(rule, file, anchor)` 记录存量；检查器对 V−B 报 new violation、B−V 报 stale baseline entry，两者皆失败；内嵌自测与手工夹具均验证了等量变更仍失败；无自动扩充基线的命令 |
| 4. 用合法/违规样例验证检查，输出可定位失败原因；语义相似性和视觉品质交评审；将待新增令牌和契约检查对应后续验收项，避免手工维护第二份组件清单 | **已实现首版（见 §7）** | 六条规则的内嵌合法/违规样例随 `--self-test` 在 `static_checks` 运行；失败信息含规则、文件、行号、锚点与修复方向；§4.5 的映射表保持为后续票（#91/#92/#96/#107）的接入路径，未新建第二份组件清单 |

### 5.2 后续工作拆分（避免重复已存在的 #91-#107）

仓库已存在按阶段拆分的子票：#91（跨端令牌与公共表面）、#92-#106（连续交互、组件、提交/迁移各路径）、#107（收尾验收）。#90 只需补充“盘点与 Checker/基线基础设施”的窄票，不重复这些功能迁移票：

| 候选票据 | 内容/交付 | 依赖/说明 |
| --- | --- | --- |
| #90-A 规则目录与架构检查器骨架 | 定义规则 ID/可靠性边界与层映射；实现 Python 检查器（读取 `webui_resources.py`/复用 `verify-source.py` 解析方式）；准备 `Tests/Architecture/fixtures` 合法/违规样例；输出规则+位置+修复目标；接入 `scripts/test.sh static_checks`（因此进入 pre-commit 与 Full CI）；不启用自动改基线 | 对应 AC2/AC4；不依赖 #91/#96，可先覆盖 WebUI JS/CSS 字面量、运动写入、导入层级与 Swift 基础导入规则 |
| #90-B 存量基线与验证流程 | 生成并人工审阅首版基线（按规则+文件+稳定锚点）；实现新增/过期条目检查、元数据校验、CI 禁写；加入“一增一减等量变更”夹具与真实违规路径（建议 `focus-card.js` 内联弹簧参数）端到端验证 | 对应 AC3/AC4；需 #90-A；需维护者决定基线文件位置、审批机制与首条真实路径 |
| #90-C 依赖层映射与反向依赖规则落地 | 在 #90-A 之上确认数据/传输层归属与 composition root 例外；对 `glass-edge -> environment`、`native-state -> view-effects` 等给出基线或解耦方案；Swift 侧按目录定义可证实的导入规则 | 对应 AC2；层映射需维护者确认；解耦本身可并入 #107 清理或单独修复票，避免在 #90 中做大规模重构 |
| 令牌生成漂移检查（并入 #91） | 在 #91 建立跨端来源/生成器后，新增 `tokens/generated-drift` 规则与产物一致性检查 | 不新建此票，挂入 #91 AC2 |
| 组件能力/契约覆盖检查（并入 #96/#107） | 基于 `GLOSSARY.md`、`data-module` 补齐与模块依赖推导适用能力，禁止手工第二份组件清单；补 `contracts/component-coverage` | 挂入 #96/#107，与 #88 Testing Decisions 一致 |
| 发行包开发资源隔离检查（并入 #96/#107） | 扩展 `webui-resources.py`/`verify-source.py` 的打包断言，区分生产/开发资源（当前 `palette.*` 在清单中） | 挂入 #96 AC4 与 #107 AC2 |

## 6. 待决问题

1. **层映射与职责归属**：数据/传输层（`board-client.js`、`environment.js`、`native-state.js`、`state.js`）在单向依赖模型中放在哪个层？是否禁止其导入任何 UI/视图模块？`native-state.js` 是否拆分为 transport 与 view-sync？`glass-edge.js` 的 `client` 订阅是否改为由 composition root 注入？这些决定直接影响 `deps/js-layer-reverse` 的规则定义与基线。
2. **Swift 规则范围**：单 target 下接受源码路径/导入/符号正则规则，还是拆分 Swift targets？`GboardSystem` 的 AppKit 使用是平台合理依赖，哪些文件算“公共动效机制/令牌”并禁止反向引用 `DesktopBoard`？`BoardPresentationTransition` 的速度连续性缺口按 #93 修复，还是在 #90 仅记录基线？
3. **检查器与基线位置**：采用独立 `scripts/verify-architecture.py` 还是扩展 `scripts/verify-source.py`？基线文件路径、JSON/CSS/TSV 格式、规则 ID 命名与是否使用 CODEOWNERS 保护基线文件需维护者决定。
4. **位置锚点与聚合粒度**：同一文件大量直接写入时，基线按函数/对象/选择器还是每个赋值一行？锚点无法稳定提取时是否允许文件+归一化片段哈希？是否需要把行号仅作为报告信息而不作为身份？
5. **“可可靠识别”的重复实现边界**：直接弹簧写入、内联 `mk(x,[k,c])`、`engine.*` 写入、重复字面量、重复缓动曲线、绕过 `client.execute`、自建 `requestAnimationFrame` 可由静态模式识别；视觉相似性（按钮、表面、布局）与“同值不同意图”应由评审判断。请确认首版规则集合与阈值，避免误报。
6. **现有确认/提交偏差如何处理**：`hold-confirm.js:95-100` 延迟提交与 `pendingConfirmations` 阻塞链已与 ADR-0006 冲突，是进入 #90 首版基线并随 #99 清除，还是由 #99 直接在实现前修好后不纳入 #90 基线？Tag Picker 的 450ms 拖拽删除手势是否属于 Hold Confirmation 的重复实现也需语义确认。
7. **首条真实违规路径**：选 `focus-card.js` 内联弹簧参数（改动小、容易验证令牌修复），还是 `glass-edge -> environment` 反向依赖（验证依赖规则更直接），或其他路径？请维护者指定并确认对应修复目标（公共令牌/公共动效接口/组件边界）。
8. **开发资源与发行包**：`palette.*` 资源进入所有构建（§1.1）是否作为 #90 的 `dev/bundle-assets` 基线，还是按 #96 AC4/#107 AC2 在展示环境建设中处理？NATIVE 下隐藏的 `proto-bar`/`state-inspector`（`index.html:64-88`、`native.css:4-8`）是否同样纳入发行包检查？
9. **减弱动效与平台差异的判定**：Tag Picker、Perspective Dock 等未直接检查 `engine.reduceMotion` 的组件，是否在 #90 先记为基线等待 #92-#106 迁移，还是立即作为缺失契约测试项？原生 `BoardThemeTransition` 不接收 `reduceMotion` 参数，是否属于可接受的颜色淡变还是需要整改？
10. **审批机制与基线扩充**：仓库当前规定维护者人工审阅并手动合并（`docs/development.md:33-35`），但如何让 CI 区分“获准新增例外”和“普通新增违规”仍需具体机制（例如基线文件 CODEOWNERS / 专用标签 / PR 审阅记录）。在机制确定前，检查器应默认任何基线新增都不自动通过，并拒绝自动更新命令。

## 7. 落地状态（2026-12-16，随 #90 交付）

本节记录 #90 首版交付物的实际落点，替代 §4 中尚属候选的表述；§4 其余内容保留为选型依据。

- **检查器**：`scripts/verify-architecture.py`（Python 3 标准库，无新增运行时依赖）。`scripts/test.sh static_checks` 依次调用 `--self-test` 与仓库扫描，因此进入 pre-commit 与 Full CI 的 static 阶段并始终执行，不受 `ci_needs_unit_tests` 的 XCTest 改动面跳过影响。
- **首版规则**（§4.2 中“语法可识别”的子集）：`deps/js-layer-reverse`、`motion/direct-spring-write`、`motion/engine-state-write`、`motion/untokenized-spring`、`deps/swift-framework-boundary`、`bridge/execute-bypass`。循环依赖仍由 `verify-source.py` 覆盖，未重复实现；`motion/custom-raf-or-delay`、`dup/*` 等语义模糊或需逐案评审的规则首版未启用。
- **层映射**：`JS_LAYER_RANK` 采用 §3.1 候选归属（共享工具 < 公共机制 < 数据/传输 < 基础组件 < 领域组件 < 业务视角 < 开发调试），映射待维护者确认（§6 问题 1）。当前唯一反向边为 `glass-edge.js → environment.js`；`native-state.js → view-effects.js` 在该排序下属向下依赖，是否需要“数据层不得导入 UI 机制”的补充规则待确认。新模块未登记映射会直接报错，避免静默跳过。
- **基线**：`scripts/architecture-baseline.json`，键为 `(rule, file, anchor)`；anchor 用“函数名/导入目标/调用参数”等稳定标识，行号只出现在失败信息。首版 144 条（direct-spring-write 131、engine-state-write 5、untokenized-spring 2、execute-bypass 2、js-layer-reverse 1、swift 0），逐条带非空 `reason` 与 `issue`（指向对应迁移票 #92/#95/#101/#102/#104/#105/#106/#107）。`V−B` 报 `new violation`，`B−V` 报 `stale baseline entry`，两者皆使检查失败；检查器不提供写入或扩充基线的命令，基线新增只能经人工审阅的 PR。
- **锚点粒度**：direct-spring-write 按“函数 + 目标表达式”聚合。同一函数对同一目标的重复写入共享一条基线；新目标写入仍会被拦截（自测覆盖该边界）。行号漂移不影响条目，重命名局部变量会使相关条目过期并在评审中同步更新——这是选择该粒度已知的维护成本。
- **合法/违规样例**：内嵌于检查器 `--self-test`，覆盖全部六条规则的正反样例、基线元数据校验（空 reason/issue、未知规则）与“一增一减等量变更”夹具，随 `static_checks` 每次提交运行。样例未落盘为独立目录，因此无需调整 test.sh 的孤儿测试卫生检查（`scripts/test_*.py`、`WebUI/**/*.test.*` 规则原样保留）。
- **端到端验证路径**（§4.4 推荐候选 1）：`motion.js` TOKENS 新增语义令牌 `cardHeight: [260, 24]`、`cardActions: [260, 28]`、`cardScale: [300, 26]`（与 `soft`/`cardFade` 数值相同但意图不同，按 ADR-0005 不合并），`focus-card.js:99,100,108` 三处内联参数改为引用令牌（行为等效），随后删除对应 3 条基线条目，检查由 stale 报错回到 PASS，全流程闭环。
- **已知缺口**：`bell-button.js` 自建 rAF 物理循环、组件内 WAAPI/CSS 过渡、重复字面量与重复入口（§2.1/§2.2）不在首版规则内，对应 §4.2 候选规则 `motion/custom-raf-or-delay`、`dup/*` 与 #91/#92 的后续实现；`palette.*` 发行包问题按 §6 问题 8 留给 #96/#107。

---

## 8. 落地核销记录（2026-12-16，#107 收尾）

本节对照 §2.1/§2.2/§3.2 的首轮盘点逐项核销：已迁移项确认无残留、已删除项给出证据位置、无法安全删除或属行为变更的项登记为显式例外（理由 + 范围）。核销完成时 `verify-architecture.py` 存量基线清零（144 → 0，全程无自动扩充）。

### 8.1 运动状态与旧机制（§2.2「直接改写弹簧」行及全部迁移票移交项）

| 原偏差（首轮盘点位置） | 处置方式 | 证据位置 |
| --- | --- | --- |
| 131 处直接弹簧写入（focus-card/perspective-dock/tag-picker/alert-switch/analog-clock/number-dial/schedule-calendar/desktop-board/overview/app/view-effects） | #92/#95/#101/#102/#104/#105/#106 逐文件迁移到 `engine.acquire` 句柄 + `retarget/settle/cancel/release`；#107 grep 复核 `WebUI/modules/*.js` 无 motion.js 之外的 `.x/.v/.t` 写入与 `engine.springs/frameHooks` 增删 | 检查器 0 基线 PASS；`Tests/WebUI/motion-contract.test.mjs` 30 条契约 |
| `app.js` 顶层 `engine.frameHooks.add`（#92 基线遗留） | 改 `engine.onFrame`（公共订阅接口，app 生命周期不退订） | `WebUI/modules/app.js`（装配根帧钩子段）；基线条目已删 |
| `motion.js` 旧公开机制 `mk/tune/after`（盘点 §2.2「engine 暴露可变集合」行） | 删除（grep 确认零生产消费方；alert-switch 残留的 `mk` 导入与 mountAnalogClock 旧注入对象一并收口） | `WebUI/modules/motion.js` 导出面仅剩 `clamp/f2/TOKENS/engine/createMotionEngine`；verify-source 导出一致性 PASS |
| `TOKENS.genieDuration`（#91 记录同值不同意图不合并；#104 删除余弦机制后零消费） | 删除令牌（确认无调用方） | `WebUI/modules/motion.js` TOKENS 块；grep 无引用 |
| `syncFadeVar` 与 `--fade` 变量（§2.1「无 CSS 消费」行，#91 移交令牌审计） | 删除变量与函数（生产零消费）；dev 侧 showcase/preview-chrome 调用点同步移除 | motion.js 无 `--fade` 写入；`grep -rn 'syncFadeVar' WebUI/` 为空 |
| `bell-button.js` 自建 rAF 只随 timeScale 缩放、不受暂停冻结（§2.2「自定义 rAF」行；#105 移交） | 迁 `engine.onFrame` 帧驱动（慢放随 timeScale、暂停随公共 tick 冻结、静止自静默退订、断连即停）；波纹 WAAPI 保留为样式过渡 | `WebUI/modules/bell-button.js`；`Tests/WebUI/bell-button.test.mjs` 4 条（含"不被墙钟驱动"钉子） |
| `hold-confirm.js` 礼花粒子自建 `requestAnimationFrame` 帧泵（值读 clock 但驱动走墙钟） | 粒子驱动迁 `motion.onFrame`（慢放同放、暂停冻结、结束自退订） | `WebUI/modules/hold-confirm.js spawnConfetti`；`Tests/WebUI/hold-confirm.test.mjs`「礼花粒子随公共机制帧驱动」 |
| `holdCommit`/`archive-box giveUp` 会话未终态化：失败晚于退场起点时残项收尾二次扣减 `confirmFeedbacks`、focus-card 多一次收尾渲染（#100 移交） | 收口：两处会话加 `done` 终态闩（与 restoreCommit 同构），失败与成功恰有一个收尾；TDD 红→绿 | `WebUI/modules/focus-card.js holdCommit`、`WebUI/modules/archive-box.js`；`Tests/WebUI/focus-card.test.mjs`「失败晚于退场起点」、`Tests/WebUI/archive-box.test.mjs` 同名用例 |
| `glass-edge.js` 反向依赖 `environment.js`（§3.2 首行；#90 基线唯一依赖违规） | 解耦：模块顶层副作用移入 `initGlassEdges({ nativePointer })` 装配入口，指针来源由 composition root 注入（原生 `client.subscribe` / 浏览器 DOM pointermove）；L1 不再导入数据层；showcase 经同一公开接口接线 | `WebUI/modules/glass-edge.js`、`WebUI/modules/app.js`（装配根）、`WebUI/dev/showcase.js`；基线条目已删，`deps/js-layer-reverse` 0 违规 PASS |

### 8.2 依赖、桥接与组件覆盖（§2.2/§3.2 其余行）

| 原偏差 | 处置方式 | 证据位置 |
| --- | --- | --- |
| `tag-picker.js` 绕过 `nativeCommand` 直接 `client.execute`（2 条基线） | #106 迁 `nativeCommand`，基线已删 | `bridge/execute-bypass` 0 违规 PASS |
| `pendingConfirmations` 全局阻塞链（§2.2「确认后延迟提交」行） | #99 根除（字段更名 `confirmFeedbacks` 窄语义），grep 无残留 | `Tests/WebUI/desktop-board.test.mjs`「confirmFeedbacks=1 时 switchWindowView 立即生效」 |
| `data-module` 缺失 4 项（§1.3） | #96 补齐 Tag Rail/Hold Confirmation/Number Dial/Analog Clock | `WebUI/modules/{overview,hold-confirm,number-dial,analog-clock}.js` |
| registry 领域用法仅 2 条声明（#96 移交） | 按「模块共享或直接导入」推导补齐 14 条条目；`showcase-registry.test.mjs` 新增邻接推导校验防手工平行清单漂移 | `WebUI/dev/registry.js`、`Tests/WebUI/showcase-registry.test.mjs` 第 6 用例 |
| 测试替身语义未立契约（#101 合并暴露，DECISION-LOG D036） | stub-dom 头部立 5 条语义契约 + 独立契约自测（顺带修复 style 缺 `getPropertyValue` 的真实缺口） | `Tests/WebUI/helpers/stub-dom.js` 头注、`Tests/WebUI/stub-dom-contract.test.mjs` |

### 8.3 显式例外（保留并注明理由与范围）

| 例外 | 理由 | 范围 |
| --- | --- | --- |
| `buttons.css` 等 `.sym-btn` CSS 悬停/按压回退规则 | 11 个生产按钮入口尚未迁 `mountButton`（app-settings 3、alert-switch 4、record-components 恢复/编辑 3、tag-picker 新建 1），删除即视觉回归；挂载按钮已由 `[data-base-button]` 规则撤样式层缩放、改公共弹簧驱动 | `WebUI/styles/buttons.css:31-32`（`:hover/:active` 的 `--button-scale` 覆盖）及各组件同构规则；迁移剩余入口时逐文件删除并过 `verify-source` |
| 主题淡变清理计时两端不一致（原生 `duration+0.25`≈670ms vs WebUI 480ms，§2.1 跨端重复参数行） | 统一会改变一端清理时机，属行为变更；#91/#107 按约束只登记不自行改 | `Sources/GboardApp/DesktopBoard.swift`（theme fade 清理）与 `WebUI/modules/app-settings.js setTheme` 的 480ms 定时器；待维护者决策后单独票处理 |
| `view-effects.js:173` 一次性 `requestAnimationFrame`（bindScrollEdgeFade 首帧同步） | L1 公共机制内部的一次性调度，有 dispose 退订，非业务自建帧循环 | `WebUI/modules/view-effects.js` |
| 同值不同意图令牌不合并清单（§2.1；种子色/`buttonPress` vs `tagOrb` 等） | ADR-0005「相同数值可以表达不同意图」；合机会改观感 | `DesignTokens/tokens.json` 与 `motion.js TOKENS` 的不合并决定随各票 notes 记录 |
| `--muted/--muted-2/--text-2` 近似变量、`--btn-solid/--popover/--r-tile` 未消费变量 | 合并会改观感/删除需逐规则核对，属后续令牌审计票范围 | `WebUI/styles/tokens.css` |

### 8.4 验收账本指针

AC2 名称/展示/发行包核对、AC3 CI 覆盖证据、AC4 逐入口证据表与合并后的实机清单、AC5 维护者终审清单见 [design-system-acceptance-ledger.md](design-system-acceptance-ledger.md)。

---

## 一手来源索引

- GitHub Issues：[#88 建立统一设计系统，保障组件一致性与连续交互](https://github.com/fefefefei/Gboard/issues/88)、[#90 盘点设计系统并让 CI 拦截新增架构违规](https://github.com/fefefefei/Gboard/issues/90)、[#91](https://github.com/fefefefei/Gboard/issues/91)、[#96](https://github.com/fefefefei/Gboard/issues/96)、[#107](https://github.com/fefefefei/Gboard/issues/107)；PR [#89](https://github.com/fefefefei/Gboard/pull/89)
- 规范与 ADR：`GLOSSARY.md:31-105`、`CODING_STANDARDS.md:17-28,43-46,62-72`、`docs/adr/0003-appkit-host-with-wkwebview-ui.md:7-29`、`docs/adr/0004-liquid-glass-shell-with-webui.md:15-20`、`docs/adr/0005-continuous-interaction.md:9-37`、`docs/adr/0006-confirmation-and-commit.md:5-26`、`docs/development.md:11-37`
- 构建与检查：`project.yml:22-80`、`.github/workflows/ci.yml:3-52`、`.githooks/pre-commit:1-5`、`scripts/test.sh:14-163`、`scripts/verify-source.py:1-134`、`scripts/webui_resources.py:1-36`、`scripts/webui-resources.txt:1-59`、`scripts/build-core.sh:90-113`、`scripts/package-release.sh:44-72`
- AppKit：`Sources/GboardApp/main.swift:13-139`、`Sources/GboardApp/DesktopBoard.swift:4-706`、`Sources/GboardApp/BoardPaletteController.swift:1-197`、`Sources/GboardApp/GboardBridge.swift:4-85`、`Sources/GboardSystem/BoardPresentationTransition.swift:4-38`、`Sources/GboardSystem/BoardThemeTransition.swift:4-67`、`Sources/GboardSystem/BoardGlassMaterial.swift:4-78`、`Sources/GboardSystem/BoardFrameAnimating.swift:4-46`、`Sources/GboardSystem/BoardResizeDrag.swift:4-126`、`Sources/GboardSystem/GboardSystemServices.swift:1-351`、`Sources/GboardSystem/TagPickerCursor.swift:1-47`
- WebUI 入口与组件：`WebUI/index.html:1-94`、`WebUI/modules/app.js:1-259`、`WebUI/modules/desktop-board.js:1-106`、`WebUI/modules/overview.js:1-82`、`WebUI/modules/plans.js:1-18`、`WebUI/modules/overdue-board.js:1-17`、`WebUI/modules/archive-box.js:1-28`、`WebUI/modules/event-editor.js:1-139`、`WebUI/modules/app-settings.js:1-151`、`WebUI/modules/record-components.js:1-111`、`WebUI/modules/focus-card.js:1-528`、`WebUI/modules/hold-confirm.js:1-139`、`WebUI/modules/tag-picker.js:1-618`、`WebUI/modules/alert-switch.js:1-726`、`WebUI/modules/analog-clock.js:1-288`、`WebUI/modules/number-dial.js:1-167`、`WebUI/modules/schedule-calendar.js:1-178`、`WebUI/modules/schedule-genie.js:1-249`、`WebUI/modules/bell-button.js:1-143`、`WebUI/modules/segmented-control.js:1-43`、`WebUI/modules/tag.js:1-50`、`WebUI/modules/icons.js:1-69`
- WebUI 令牌、公共机制与样式：`WebUI/styles/tokens.css:1-143`、`WebUI/modules/motion.js:1-79`、`WebUI/modules/view-effects.js:1-190`、`WebUI/modules/glass-edge.js:1-74`、`WebUI/styles/buttons.css:1-61`、`WebUI/styles/record-views.css:1-263`、`WebUI/styles/perspective-dock.css:1-175`、`WebUI/styles/event-editor.css:1-181`、`WebUI/styles/alert-switch.css:1-281`、`WebUI/styles/app-settings.css:1-138`、`WebUI/styles/tag-picker.css:1-182`、`WebUI/styles/hold-confirm.css:1-101`、`WebUI/styles/tag.css:1-50`、`WebUI/styles/desktop-board.css:1-98`、`WebUI/styles/native.css:1-8`、`WebUI/styles/preview.css:1-46`
- 测试与调研：`Tests/GboardSystemTests/*.swift`、`Tests/GboardCoreTests/BoardEngineTests.swift`、`Tests/GboardBridgeTests.swift`、`Tests/WebUI/*.test.mjs`、`docs/research/native-window-test-assertions.md:5-20`（本机文件，被 `.gitignore` 排除、不入库）、`docs/research/designbookmark-motion-tokens.md:1-30,259-270`
