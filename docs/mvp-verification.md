# MVP 验证记录

2026-12-04，用户确认已使用并完成整体验收，规格按已实现收官，版本为 `v.0.1`；后续发现的问题另开 GitHub Issue。下方逐项检查保留当时代理取得的证据和局限，不代表每项均有新的逐项实测。

规格：[Gboard MVP #14](https://github.com/fefefefei/Gboard/issues/14)。实现票为 #21–#25。旧 #15–#20 已由垂直切片替代，其关闭状态不表示原生实现已验收。

路径说明：下文是当时的记录，其中的 `.scratch/gboard-mvp/prototype/` 是 v.0.1 时期生产 WebUI 的所在目录。v0.1.1 起该目录已删除，同一套文件位于仓库顶层 `WebUI/`，当时的 `board-layouts-prototype.html` 即现在的 `WebUI/index.html`。记录中的命令与路径保持原样，以对应各次提交时的真实状态。

## 2026-12-07 v0.2.1 定版验收

用户要求将当前五项细节打磨定版发布为 v0.2.1（build 4）。范围包含：

1. 原生 macOS 应用图标：全出血 `Resources/Assets.xcassets/AppIcon.appiconset` 与 `824 × 824` HIG 连续超椭圆 `Resources/AppIcon.icns`，消除 macOS 26/27 外层灰框。
2. 滚动边缘淡化：四记录视角（**Overview** / **Plans** / **Archive** / **Overdue Board**）的滚动列表与 **App Settings** 面板接入动态 `16` pt 顶部/底部边缘淡化（`.scroll-edge-fade` + `bindScrollEdgeFade`）。
3. **Overview** 分组分隔线（`.tier-divider`）缩短为居中 `70%` 宽度（`left: 15%; right: 15%`），并在卡片间隙保持上下对称 `10` pt 居中。
4. 右侧纵向 **Tag Picker** 轨在总项数（含新建按钮）`>= 4` 且内容超出可视高度时启用无缝头尾相接环形滚动（`.tag-zone.circular`，含 `N = 4` 首尾同时跨越边界时的 `aria-hidden`/`inert` 镜像层），高窗口能完整容纳时退回线性列表。
5. 深浅色外观切换同步 `0.42s` 平滑渐变：原生 `NSGlassEffectView` 叠层交叉淡化与 `BoardBackdropView` 四项 `CAFilter`（`blur`、`saturation`、`brightness`、`contrast`）经 `CADisplayLink` 同帧插值，快速反转在原双层上折返并带墙钟兜底；WebUI `html.theme-fade` 对齐 `0.42s cubic-bezier(0.42, 0, 0.58, 1)`。

定版验证范围：`bash scripts/test.sh unit`（49 份 JS/离线静态检查、8 项 JS 单测、32 项脚本测试、60 项纯逻辑 XCTest，含新增 `testGlassMaterialInterpolationMixesBackdropAndTintProportionally`，0 失败）、11 项定向 WebKit/布局 XCTest（6 项 `DesktopBoardLayoutTests` + 5 项 `GboardWebKitTests`，含新增 `testAppearanceSwitchCrossfadesNativeGlassAndCancelsCleanlyOnReversal`、环形 **Tag Picker** 轨及分隔线/边缘淡化断言，0 失败）、静态复检 `bash scripts/test.sh static`，以及包内 `Assets.car`/`Info.plist` 与 `NSWorkspace.shared.icon(forFile:)` 图标核验通过；未重复运行全量 `bash scripts/test.sh full`。

## 2026-12-06 v0.2.0 定版验收

用户确认将当前实现定版为 v0.2.0（build 3），收口 [#32](https://github.com/fefefefei/Gboard/issues/32)、[#38](https://github.com/fefefefei/Gboard/issues/38) 与 [#40](https://github.com/fefefefei/Gboard/issues/40)。范围包含原生 Liquid Glass 外壳与底层背景滤镜（`darkGlass` / `lightGlass`）、`90` pt 缩放吸附栅格与 `360 × 360` pt 默认最小尺寸、**Overview** 三级分组与全记录视角定高 `60` pt 双栏网格、右侧纵向 **Tag Picker** 轨与放大选中外环、深浅双色板与 `--vessel-hover`、`Alert Switch` 频次胶囊粘液分层修复，以及补齐 `scripts/install-release.sh` 的 `open_installed_app` 启动函数。

定版前已跑验证：`bash scripts/test.sh unit`（49 份 JS/离线静态检查、8 项 JS 单测、32 项脚本测试、59 项纯逻辑 XCTest 全部通过）及 11 项定向 WebKit/布局/缩放 XCTest 全部通过（0 失败）。按用户要求免除再次运行 `bash scripts/test.sh full`，并直接通过 `scripts/package-release.sh` 与 `scripts/install-release.sh` 打出 Release 包及安装到本机 `/Applications/Gboard.app`；轻色模式下 `--popover: #E9E6E0` 与白色 `--text` 在 `.schedule-card` 存在低对比度风险，待后续按需调暗。

## 2026-12-04 v0.1.1 定版验收

用户确认 v0.1.1（build 2）实机验收通过，并要求按当前安装版本定版提交。范围包含 WebUI 迁移与仓库整理、桌面背景闪烁修复、四边四角缩放与光标、拖动后快捷键原位呼出。原生背景保持现有半透明外观，整窗 `backdrop-filter` 已关闭；后续提出的完全不透明调整未实施，不纳入本版。

最终状态的 76 项 XCTest 全部通过，JavaScript 语法与离线资源检查、2 项 Node 桥接测试及安装包签名校验通过。此前已完成的规范与规格评审结论保留；用户明确免除新增滤镜修复的最终代码复审。像素实验捕获过背景不透明度跳变，但未稳定复现；最终视觉结果以用户实机验收为准。

## 已执行

| 检查 | 结果 | 范围 |
| --- | --- | --- |
| `xcodegen generate` | 通过 | 生成 Gboard 工程及测试 scheme |
| `node --test .scratch/gboard-mvp/prototype/GboardBridge.test.cjs` | 通过 | 浏览器桥接请求关联、JSON 载荷与事件订阅 |
| Swift 桥接编解码独立可执行验证 | 通过 | 本地时间戳、可空字段、错误请求拒绝与权威状态事件往返 |
| `Tests/GboardBridgeTests.swift` 独立类型检查 | 通过 | 使用 Xcode XCTest 框架与 Swift overlay |
| 原生桌面宿主独立编译链接 | 通过 | AppKit、WebKit、离线 URL scheme 与桥接；不含 GRDB 集成 |
| `bash -n scripts/build-install.sh` | 通过 | 安装脚本语法 |

## 2026-12-03 #21 复验

- `xcodegen generate` 与使用真实 GRDB.swift 7.12.1 的 `xcodebuild ... CODE_SIGNING_ALLOWED=NO test` 通过：14 项 XCTest，0 失败。测试运行日志含系统 AppIntents 服务连接警告；不影响测试结果。
- `python3 scripts/verify-source.py`、`node --test .scratch/gboard-mvp/prototype/GboardBridge.test.cjs`（2 项）和 `bash -n scripts/build-install.sh` 通过。静态脚本检查源码注释、JavaScript 语法和离线脚本资源，不等于完整视觉或术语审查。
- 本机 `Gboard` 签名身份 SHA-1 为 `27BD77FD34D15A86E7CB2E9F5D4D67A77B81B746`。Release 构建安装至 `/Applications/Gboard.app`；`codesign --verify --deep --strict` 通过，Bundle ID 为 `com.fefefefei.Gboard`。原安装脚本的 `grep -q` 与 `pipefail` 组合导致签名检查管道提前失败；改为完整读取输出后安装成功。
- 在 `/tmp/gboard21-rollback` 用安装脚本临时副本演练替换后失败：脚本指向原工程，在 `mv` 后注入 `false`，禁用运行实例检测以避免干扰实际应用。日志显示恢复构建前备份，旧包中的 `rollback-marker` 内容 `prior-version` 保留。此演练未在 `/Applications` 注入故障，也未验证恢复运行实例。
- 原生 `boardVisibilityDidChange` 载荷改为前端读取的 `visible` 字段。
- 新增 `GboardWebKitTests`，在测试宿主的真实 `WKWebView` 加载打包的 `gboard://app/index.html`，以临时数据库和独立 defaults 验证 bootstrap 的事件显示、`stateDidSync` 后空状态、原生桥接、最小尺寸，以及通过 JavaScript 切换编辑器和设置后外框不变。15 项 XCTest 全通过。测试监听 JavaScript `error` 和未处理 Promise 拒绝，检查已记录资源没有 HTTP(S) 条目；它不覆盖 `console.error`、网络层所有请求、实际鼠标拖拽或键盘焦点。测试日志含系统 AppIntents、pasteboard 和音频服务连接警告。
- 命令 `open /Applications/Gboard.app` 前后，以 `pgrep -fl` 检查可执行文件路径，均仅观察到 PID `40616`。这证明该次重开没有新增同路径进程；未证明现有面板获得焦点。
- 原生 UI 自动化可读到 `gboard://app/index.html`，并通过无障碍动作打开编辑器；截图仍显示初始 Overview，文本输入没有进入标题字段，坐标点击返回 `noWindowsAvailable`。目前无法区分自动化窗口定位问题与实际焦点或渲染问题，不能视为文本输入、视角切换或零错误通过。尚未取得运行时网络请求和控制台的完整记录。

## 历史记录：当时的放行前补测清单

以下为当时记录的检查和证据缺口；票据后续按 2026-12-04 用户整体验收决定收官，未勾选项不表示已有逐项实测。

- [x] 使用真实 GRDB 执行完整 `xcodebuild test`。现有测试范围不覆盖全部生命周期与通知要求。
- [x] 使用 `Gboard` 证书运行安装脚本，核验 Bundle ID、签名及打包的离线资源。原生运行时检查单独记录。
- [ ] 覆盖构建升级后数据及通知权限继承；安装失败恢复旧版演练。
- [ ] 桌面层首次点击、文本输入、顶栏跨屏拖拽、边缘缩放及各视角切换时外框不变。
- [ ] Mission Control、全屏 Space、Stage Manager、点击壁纸显示桌面下的可见性。
- [ ] 默认与录制快捷键呼出/退回，Spotlight 重开仅浮出已有实例。
- [ ] 多屏拔插、主屏变化、常驻屏恢复、当前光标屏呼出与尺寸位置重置。
- [ ] 通知授权、实际横幅、「完成」动作回写、休眠跨日唤醒补检。
- [ ] 系统/深色/浅色、减弱动态效果、开机自启实际运行。
- [ ] 在应用内逐项验证新建、编辑、长按完成、撤销完成、归档、恢复、永久删除及重启后的数据。
- [ ] Tag 及调色板增删、默认 Tag 保护、引用回迁与重启保留。
- [ ] Safari 和原生 WebKit 零错误、518 pt 编辑器、0.25× 动效及减弱动态效果回归。

## 用户手动核验

2026-12-03，用户确认已安装原生应用可以输入标题，并确认顶栏移动与边缘缩放均正常。结合真实 WKWebView 测试的离线加载、权威状态握手与视角切换外框不变，以及签名安装和隔离回退演练，#21 的桌面壳闭环已验证。CUA 截图与 AX 不一致仍是自动化工具限制记录；不再据此判定文本输入缺陷。多屏、Space、通知等发布级实机清单仍由 #24/#25 承接。

## 2026-12-03 #22 复验

- 使用真实 GRDB 7.12.1、临时 SQLite 数据库、独立 `UserDefaults` 和受控时钟运行 `BoardEngine` 测试：覆盖无排期及今日全天和精确时刻事件的创建、编辑、排序、完成、撤销、归档、彻底清理和重新打开数据库。验证默认 Tag 置首、不可删除、图标受保护和换色；删除自定义 Tag 后，关联 Event、Rule 和生成实例均回迁默认 Tag，重开数据库后保留。调色板颜色的新增、删除通过新的 defaults 实例重新读取。
- 测试宿主的真实 `WKWebView` 经打包离线资源和 `GboardBridge`，在 Event Editor 输入标题与 Markdown 备注并保存，重新打开临时数据库确认内容。另一测试在完成长按确认后注入外部权威状态并立即切换设置：确认及退场结束后才提交完成和切换，外部事件仍保留。修复前该测试观察到设置过早打开且事件仍为 open。测试使用合成 DOM 事件和浮出测试窗口，不能证明实际鼠标、桌面层显示或视觉效果。
- `xcodebuild ... CODE_SIGNING_ALLOWED=NO test`：18 项 XCTest 全部通过；`python3 scripts/verify-source.py` 与 `node --test .scratch/gboard-mvp/prototype/GboardBridge.test.cjs` 通过。测试日志含系统 AppIntents、WebKit 音频和进程断言警告。
- 尚未在已安装应用中人工完成三种排期、Tag Picker 拖拽删除、完成/撤销/归档与完整进程重启验收；上述测试不能替代该验收。动画的 0.25× 慢放、实际粒子视觉、失败回滚和后台节流仍待验证。

## 安全暂停

用户于 2026-12-03 因余额不足要求停止。#22 实现 `2a0d784` 已合入 `codex/gboard-mvp`；主代理直接核验 `/tmp/gboard22-final.log` 的 18 项 XCTest、0 失败输出，停止阶段仅复跑静态与桥接快速检查，未重新完整构建或安装。#22 保持开放，#23–#25 未开始。当前 `/Applications/Gboard.app` 仍为 #21 签名版本。恢复入口见 `.scratch/gboard-mvp/handoff/gboard-mvp-implementation-handoff.md`。

## 2026-12-04 #23 复验

- `xcodebuild ... CODE_SIGNING_ALLOWED=NO test`：30 项 XCTest 全部通过（日志 `Executed 30 tests, with 0 failures`）。新增 12 项引擎与 WebKit 测试覆盖：
  - 逾期边界：全天单次自明日及以后经今日待办、跨日 `00:00` 才转逾期；循环实例统一跨日逾期且当日新实例同刻生成，重复 `syncCalendar` 不再生（`testAllDayDueDateExpiresOnlyAtNextMidnight`、`testScheduledInstanceExpiresAtNextMidnightWhileNewInstanceAppears`）。精确时刻过点即逾期的既有断言保持通过。
  - 休眠多日补齐：时钟自 `2026-12-01` 推进至 `2026-12-04` 后 `syncCalendar` 幂等补齐缺失实例，隔日完成项转「历史已完成」，未完成实例按跨日判逾期（`testSyncCalendarAfterSleepDaysCatchesUpIdempotently`）。
  - 清理豁免：`archivePurgeDays = 14` 时跨过清理线的「历史已完成」保留、无 `completedAt` 的已归档事件被清理（`testPurgeSparesHistoryCompletedAndExpiresInactiveArchive`）。
  - 归档语义解耦：Plans 停用 Rule 连带归档 open 实例、已完成实例与逾期补打卡记录不受影响（`testArchivingRuleCascadesOnlyOpenInstances`）；修复恢复停用 Rule 后当日实例仍为 archived 的偏差，恢复后当日实例重开为 open，早于今日的实例不复活，单独跳过过的当日实例同样重开（`testRestoringRuleReopensTodayInstanceAndKeepsEarlierDaysArchived`、`testRestoringRuleReopensIndividuallySkippedTodayInstance`）。
  - `reopenedOn` 闭环：恢复逾期项写入当日 `reopenedOn`、当日归入今日待办、次日零点重判逾期（`testRestoringOverdueEventExemptsItUntilNextMidnight`）；修复保存即清除 `reopenedOn` 的偏差，改排期（含移除排期）才清除（`testEditingRestoredOverdueEventKeepsExemptionUntilScheduleChanges`）。逾期完成直入「历史已完成」由 `testOverdueCompletionLandsInHistoryArchive` 固定。
  - 分桶一致：真实 `WKWebView` 内以引擎种子对比 Overview 双栏、Plans 两段、Archive 两区、Overdue Board 的 DOM 卡片集合与引擎 `buckets`，角标数字与逾期计数一致，Plans 不渲染完成按钮，零 JS 错误（`testRenderedBucketsMatchEngineBucketsAcrossDockViews`）。前端 `getBuckets` 的 future 桶补上与引擎一致的 `reopenedOn` 排除；浏览器模式保存改为仅排期变化时清除 `reopenedOn`，与引擎一致。该改动无法经公开命令构造出差异状态（`reopenedOn` 仅由恢复逾期项写入，且改排期即清除），属公式对齐，由上述一致性测试以可达状态固定。
  - 到点转逾期无需操作：精确时刻截止的事件在测试宿主 `WKWebView` 中随每秒重算自行出现 Overdue Trigger 角标 `1`、今日待办清空，期间无任何桥接命令（`testOverdueTriggerAppearsWhenPreciseDueTimePasses`）。
- `python3 scripts/verify-source.py`：源码零注释、内联 JavaScript 语法、离线脚本资源检查通过。
- `node --test .scratch/gboard-mvp/prototype/GboardBridge.test.cjs`：2 项桥接测试通过。
- `xcodegen generate --spec project.yml`：工程重新生成成功。
- 未由自动化覆盖、仍需实机验收的项目：`DispatchWallTime` 午夜定时器与真实系统休眠唤醒补检（`BoardCalendarScheduler` 无单测，实际触发顺序与次数未验证）；在已安装运行中的 Gboard 内完成 Perspective Dock 三页切换、Overdue Trigger 显隐、Archive 恢复停用规则与逾期事项、以及重启与系统时间跨日推进后的界面实时同步（WebKit 测试使用测试宿主窗口与合成点击，不等于已安装应用实测）；真实系统时间跨日的日历日变更通知路径。#23 验收第 1 条的引擎部分已全部由测试覆盖；第 2 条整体仍开放。

## 2026-12-04 #24 复验

- `xcodegen generate --spec project.yml`：重新生成工程，纳入新增的 `GboardSystemServicesTests` 与 `BoardLaunchService.swift`。
- `xcodebuild ... CODE_SIGNING_ALLOWED=NO test`：45 项 XCTest 全部通过（日志 `Executed 45 tests, with 0 failures`）。相对 #23 基线（30 项）新增 15 项：
  - 通知队列幂等（模拟 `NotificationClient` 与受控时钟）：多次改动、完成、恢复、归档后 `replacePending` 始终携带全量最新队列且不累积；通知请求 ID 为 `gboard.event.<eventID>.<remindAt>`，随提醒时刻变化生成新 ID（`testNotificationQueueRecomputesIdempotentlyAcrossEditsAndLifecycle`）。silent 事件与已跨日的过期 `remindAt` 不进队列（`testSilentEventsAndPastReminderDaysStayOutOfQueue`）。
  - 唤醒补提醒（独立提交 `79a110a`，可单独回退）：当日已到期的 `alert` 事件在唤醒/同步后立即补发（同步时刻 +1 秒触发），重复同步同 ID 不重复；次日轮转后不再补发（`testWakeCatchUpDeliversTodaysDueAlertOnceWithoutDuplicates`）。配套 `NativeNotificationClient` 不再按 `fireAt > Date()` 丢件，并跳过已投递的同 ID 通知防止重复弹横幅。2026-12-04 审查修复后该行为已按新约束重写，见下文复验记录。
  - 新建 Rule 默认 `silent` 且不产生通知（`testNewRuleDefaultsToSilentReminderWithoutNotification`；前端初值本就为 `silent`，未改）。
  - `updatePref` 拒绝 `hotkey` 键，原生录制流程写入的 `hotkey` 字典不被引擎覆盖（`testUpdatePrefNeverOverwritesNativeHotkeyCaptureValue`）。
  - 全局快捷键呼出切换：桌面层级呼出浮出、浮出层级呼出退回桌面；重开路径恒为仅浮出（`testHotkeyToggleBringsToFrontFromDesktopAndReturnsToDesktopWhenFront`、`testReopenSummonAlwaysBringsToFrontRegardlessOfLevel`）。
  - 通知权限闭环：`notDetermined` 时 App Settings 权限按钮改发 `requestNotificationPermission`（原生经 `UNUserNotificationCenter.requestAuthorization` 申请并回推 `notificationPermissionDidChange`），已授权时继续跳转系统设置（`testPermissionRequestFromNotDeterminedAsksSystemAndEmitsChange`、`testPermissionRefreshWhenAuthorizedSkipsSystemPrompt`、`testNotificationPermissionControlRequestsAuthorizationWhenUndetermined`）。
  - 开机自启经 `BoardLaunchServicing` 接缝读写，快照状态来自接缝；测试注入替身，不触达 `SMAppService`（`testLaunchAtLoginPreferenceRoutesThroughLaunchService`、`testSnapshotReportsLaunchStatusThroughService`）。
  - 多屏定位：主屏标志在两屏间移动后常驻记忆不受影响，记忆屏断开时回退目标跟随新主屏（`testMainScreenChangeKeepsResidentPlacementAndFallbackFollowsNewMain`）。
  - 无声通知对齐（#7 Answer）：`content.sound` 置空、`willPresent` 返回 `[.banner, .list]`、授权选项仅 `[.alert]`。该路径直连真实 `UNUserNotificationCenter`，按测试约束不进入测试，无自动化断言。
- `python3 scripts/verify-source.py`：含前端权限按钮分支改动在内的零注释、JavaScript 语法与离线资源检查通过。
- `node --test .scratch/gboard-mvp/prototype/GboardBridge.test.cjs`：2 项桥接测试通过。
- 分支已合并 `codex/gboard-mvp`（其顶端未移动），合并后复跑上述四项命令全部通过，`git status` 干净。
- 未由自动化覆盖、仍需已安装应用实机验收的项目：真实 `UNUserNotificationCenter` 的授权弹窗、横幅展示与「完成」动作回写看板；已投递通知跳过去重与横幅被手动清除后的补发行为；补提醒 +1 秒触发的实际投递时延与休眠唤醒路径；`RegisterEventHotKey` 默认 `⌃⌥ Space` 呼出/退回与设置页录制（`BoardHotkeyController` 无单测）；录制态 `NSEvent` 本地监听与 Esc 取消；`SMAppService.mainApp` 真实注册与登录项状态；`NSApplication.didChangeScreenParameters` 热插拔到 `BoardPlacementCalculator` 的端到端接线（计算器为纯函数已测）；重置位置尺寸、Finder 打开数据目录、退出应用、外观与减弱动态效果实时同步（相关原生实现未改动，属 #24 验收第 3 条实机清单）。

## 2026-12-04 审查修复复验

针对 `codex/gboard-mvp` 代码审查（1 blocker / 3 should-fix / 5 nit / 1 flag）与 2026-12-04 两项用户决策（移除延后；唤醒补发仅限显式唤醒信号且不依赖系统已投递列表）的修复分支 `codex/gboard-review-fixes`。逐项改动：

- 决策 1（移除延后 15 分钟）：删除 `BoardEngine.snoozeEvent`、`snoozeEvent` 命令与通知分类中的「延后 15 分钟」动作；通知栏仅路由「完成」动作；同步删除两个 snooze 引擎测试；`spec.md` 故事 24、`GboardBridge` 通知契约与实机验收清单改为仅「完成」，与 #14/#24 当前 GitHub 正文一致（提交 `9184983`）。
- P1（授权不变量）：`GboardSystemServices.handle` 拦截 `saveEvent`/`saveRule`，payload 携带 `reminderLevel == "alert"` 时立即 `refreshPermission(requestIfNeeded: true)`，随后仍落回 `BoardEngine` 执行保存。App Settings 权限按钮路径保持不变。由系统服务接缝替身固定：`notDetermined` 下保存 alert Event / alert Rule 断言 `authorizationRequested == true` 并收到 `notificationPermissionDidChange`；保存 silent Event 与已授权下保存 alert Rule 断言不触发系统申请（`testSavingAlertEventRequestsAuthorizationWhenUndetermined`、`testSavingSilentEventSkipsAuthorizationRequest`、`testSavingAlertRuleRequestsAuthorizationOnlyWhenUndetermined`）。
- 决策 2 + P2（唤醒补发约束）：`BoardCalendarScheduler` 把 `didWakeNotification` 分流为显式 `onWake` 信号（屏幕唤醒、日变更、时钟与时区变化仍走普通同步）；`BoardEngine.catchUpAfterWake()` 才会以 `wakeCatchUp = true` 补发当日已到期提醒，普通同步对已到期项仅携带 `fireAt = remindAt` 的占位项（客户端永不重发）。`NativeNotificationClient` 新增 `ReminderIssueStore`（`UserDefaults` 持久化的「已发出」标记，按日修剪）与纯函数 `syncPlan`：已标记 ID 一律不再 add；观察到系统已投递的 ID 首次收编为标记（`willPresent` 与 delivered 观察均写入标记）；唤醒项 add 即标记。横幅被手动清除后，普通同步与后续唤醒都不会重发同一条。引擎测试改写为断言普通同步恒为 `wakeCatchUp == false`、仅唤醒信号翻转为 `true`、次日轮转后队列清空（`testOrdinarySyncNeverReissuesTodaysDueReminderWhileWakeCatchUpFlagsIt`）；`syncPlan` 由 6 项纯函数测试固定（清除不重发、唤醒仅一次、投递收编、未来项幂等、过期请求清理、标记按日修剪）。注意：唤醒重发决策读取的是持久标记；系统已投递列表只在首次观察时把 ID 收编进标记，此后清除横幅不再触发任何补发。
- S7（完成提交墙钟兜底）：Hold-to-Complete/Archive/Purge 的确认延时改用 `setTimeout` 墙钟（弹簧视觉仍走 engine 时钟）；`exitCard` 注册 1.5 s 墙钟兜底，弹簧稳定提交（`frameRender`）仍是可见路径的唯一提交者，遮挡导致 rAF 停摆时由兜底提交；新增 `visibilitychange`（hidden）与 `pagehide` 时 flush `pendingExits` 与 `deferredNativeState`。WebKit 测试在礼花确认后令 `requestAnimationFrame` 空转，断言 `completeEvent` 仍经墙钟时限到达命令处理器并写库（`testCompletionCommitsThroughWallClockWhenAnimationFramesStop`）；原 `testCompletionWaitsForAnimationBeforeSwitchingViews` 继续固定可见路径的 §3 提交顺序。测试以合成 rAF 停摆模拟，未验证真实 macOS 遮挡/后台的定时器节流行为。
- S2：删除 `DesktopBoard.resetFrame`、`frameDidChange` 与 `windowDidMove/windowDidResize` 覆写；复位语义唯一收口于 `GboardSystemServices.handle("resetBoardFrame")`（提交 `8657b00`）。
- S1：删除全部空态文案（暂无待办 / 暂无完成事项 / 暂无循环计划 / 暂无未来事项 / 暂无逾期事件 / 暂无归档事项 / 暂无完成记录）与 `.empty-hint` 样式，空列表自然呈现（提交 `4d87f29`）。
- S6：前端 `getBuckets` 四个比较器补齐与引擎一致的 ID 决胜键（时间升序同刻按 ID 升序、随时按创建倒序同刻按 ID 升序、今日已完成按完成倒序同刻按 ID 降序）；一致性测试新增两条同日全天同刻事件与两条随时事件，并把 Overview 待办与 Overdue 断言从集合改为顺序全等（`testRenderedBucketsMatchEngineBucketsAcrossDockViews`）。
- S3：`archivePurgeDays` 合法集合收口为 `BoardPreferences.allowedArchivePurgeDays`，引擎侧 `theme`/`displayAnchor` 改用 `BoardTheme`/`BoardDisplayAnchor` 原值校验；新增引擎与服务两条路径对同一批合法/非法值判定一致的 parity 测试（`testPreferenceValuesAreJudgedIdenticallyByEngineAndServices`）。
- S4：删除 `SystemReminder`，`NativeNotificationClient` 直接消费 `EventNotification`（提交 `b9bbba3`）。
- S5（浏览器回退复刻引擎公式）与 P3（`saveRule` 按原日覆盖逾期 open 实例）按审查与用户裁决保持现状，未改动。
- 通知请求 ID 格式裁决：维持 `gboard.event.<eventID>.<remindAt>`。它是满足三项要求的最简格式：确定性且每条提醒唯一（#14）；改提醒时刻即生成新 ID，旧 pending/delivered 由既有 stale 清理撤销；唤醒补发复用同一 ID，使持久「已发出」标记无需平行 ID 方案。移除 snooze 后不存在编辑器之外的 `remindAt` 改写路径。

命令复验（均在本工作树实跑）：

- `xcodegen generate --spec project.yml`：重新生成工程，纳入新增测试与改动源文件。
- `xcodebuild -project Gboard.xcodeproj -scheme Gboard -derivedDataPath build/DerivedData -clonedSourcePackagesDirPath build/DerivedData/SourcePackages CODE_SIGNING_ALLOWED=NO test`：54 项 XCTest 全部通过（日志 `Executed 54 tests, with 0 failures (0 unexpected)`），含真实 `WKWebView` 的 7 项 WebKit 测试。相对审查基线（45 项）净增 9 项：+3 授权接缝、+6 `syncPlan`/存储、+1 墙钟提交、+改写唤醒测试、+S3 parity、+S6 顺序固定，−2 snooze 测试。
- `python3 scripts/verify-source.py`：源码零注释、内联 JavaScript 语法与离线脚本资源检查通过（覆盖全部 HTML 改动）。
- `node --test .scratch/gboard-mvp/prototype/GboardBridge.test.cjs`：2 项桥接测试通过（桥接层未改动，回归确认）。

仍需已安装应用实机验收（本轮静态与测试宿主验证不覆盖）：编辑器开启 alert 保存后真实系统授权弹窗的时机与表现；横幅「完成」动作回写；「已发出」标记在应用重启后对横幅清除场景的实际抑制；真实休眠唤醒路径（`didWakeNotification` → `catchUpAfterWake`）与补发 +1 秒投递时延；真实窗口遮挡/后台下 WKWebView 定时器节流对 S7 墙钟链路的影响；其余 #24/#25 实机清单维持原状。

## 2026-12-04 编辑器滚动条复验

浏览器验证方在 760×518 视口经 HTTP 预览测得 `.editor-stack` `scrollHeight 276 / clientHeight 129`，据此质疑默认编辑器溢出。本轮在真实宿主与预览分别复测，结论：原生 760×518 默认编辑器无纵向滚动条；预览的 370 pt 矮看板是验证方数字的原因，不代表原生窗口。

- 测试宿主真实 `WKWebView`（打包 `gboard://` 资源，`data-native` 生效）：新增 `testEditorDefaultStateShowsNoVerticalScrollbarAtDefaultWindowSize`，空引擎下经 `#btnToolNew` 打开默认编辑器，`window.innerWidth/innerHeight` 为 760/518，`#boardWindow` `offsetWidth/offsetHeight` 为 760/518（外框未变），`#scheduleCard` 处于默认收拢。页面实际滚动的元素是 `form.editor-stack`（`overflow-y: auto`；验证方猜的 `.editor-stack` 恰为正确容器）：`clientHeight 277 / scrollHeight 277 / offsetHeight 277`，内容实高 272（`scrollHeight` 在未溢出时被钳制到 `clientHeight`，故另测子元素高）。余量 5 pt。编辑器视角内无任何 `overflow-y: auto/scroll` 元素出现 `scrollHeight > clientHeight`，`document.scrollingElement` 未溢出，零 JS 错误。断言：`scrollHeight ≤ clientHeight`、`offsetHeight == clientHeight`、无溢出元素、外框 760×518 不变。生产代码零改动——原生默认态本就放得下，无需布局修复。
- 浏览器预览（无原生桥，`http://127.0.0.1:4173` 只读）：视口 760×518 时复现验证方全部数字——看板 728×370，`.editor-stack` `clientHeight 129 / scrollHeight 276 / offsetHeight 129`。原因在预览台架构：非原生 CSS 里 `.board-window` 高为 `min(518px, calc(100vh - 148px))`，`.stage` 另有 `54px/86px` 上下内边距与菜单栏、原型条占位，760×518 视口下看板只剩 370 pt 高。将视口放大到 792×666 使看板自身恰为 760×518 后：`.editor-stack` `clientHeight 277 / scrollHeight 277 / offsetHeight 277`，内容实高 276，不溢出，与原生一致；276 与原生 272 的 4 pt 差未单独归因（预览种子数据含 4 枚 Tag、原生空引擎仅默认 Tag，且两环境字体渲染不同），两态均在 277 pt 容器内放得下。故「370 pt 矮看板」即为验证方结论的原因，属预览环境差异而非产品缺陷。
- 余量仅 5 pt 的说明：默认态恰能放下，但任何使内容增高 6 pt 以上的改动（如 Tag 行换行加高）都会触发纵向滚动。这是 CODING_STANDARDS § 4 设计的降级路径（内框溢出才滚动），不视为缺陷；后续改动若抬高默认编辑器内容，须以本测试复验。
- 该测试使用测试宿主窗口与合成点击，未覆盖已安装 `/Applications/Gboard.app` 的实机外观；原生滚动条为 macOS 覆盖式，`offsetHeight == clientHeight` 断言在出现非覆盖式滚动条时兜底。
- 命令复验（本工作树实跑）：`xcodegen generate --spec project.yml` 重新生成工程；`xcodebuild ... CODE_SIGNING_ALLOWED=NO test` 通过，日志 `Executed 55 tests, with 0 failures (0 unexpected)`（54 项基线 + 本轮新增 1 项，其中 WebKit 测试 8 项）；`python3 scripts/verify-source.py` 通过；`node --test .scratch/gboard-mvp/prototype/GboardBridge.test.cjs` 2 项通过。

## 2026-12-04 加色修复复验

缺陷（构建 0e40668 实机）：Tag Picker 颜色 popover 点「新建颜色」后原生取色面板永不显示。隔离实例窗口数据（`build/walkthrough/REPORT-colorpanel.md`）：点击后面板窗口被创建（`Colors` 266×430，layer 3，alpha 1.0）但 `onscreen=0`，与激活态无关，用户永远看不到，无法给自定义调色板加色。

根因：`#nativeColorInput`（`<input type="color">`）此前固定在 `left:-9999px;top:-9999px`，WebKit 取色面板按 input 的窗口矩形锚定，元素在窗口外导致面板被弹到屏幕边缘外永不 `orderFront`。修复方向为把 input 移回可见视口、贴住「新建颜色」按钮，仍保持不可见、不可交互。

改动（分支 `codex/gboard-color-input`，单一来源 `.scratch/gboard-mvp/prototype/board-layouts-prototype.html`，打包链路 `project.yml` postBuildScript 原样拷贝为 `Resources/WebUI/index.html`）：

- `:4407` input 定位改 `position:absolute;left:0;top:0`（popover 为其 positioned 祖先，不再依赖 fixed 与 transformed 祖先的相互作用），`opacity:0;pointer-events:none` 不变。
- `:4532-4538` 新增 `anchorNativeColorInput()`：按 `#btnAddColor` 与 popover 原点的视口矩形差把 input 精确叠放到按钮位置（popover 展开态为恒等变换，局部坐标即视口偏移）。
- `:4546` `setOpenPopover('colors')` 展开时锚定一次；`:4696` 点击「新建颜色」时再次锚定（覆盖色数变化引发的 grid 重排），随后才 `nativeColorInput.click()`。

测试（红→绿）：

- 新增 `testNativeColorInputSitsNextToAddColorButtonInsideViewport`（`Tests/GboardWebKitTests.swift:298`）：真实 `WKWebView` 内打开编辑器 → 新建 Tag → 展开颜色 popover，断言 input `getBoundingClientRect()` 完整落在视口内且非零尺寸、中心与「新建颜色」按钮中心偏差 ≤32px、`opacity` 为 0、`pointer-events` 为 `none`。修复前跑同一条测试失败：input rect `(-9949,-9667)`、中心偏离按钮约 10000px（4 项断言失败），修复后通过。
- 命令复验（本工作树实跑）：`xcodebuild ... CODE_SIGNING_ALLOWED=NO test` 通过，日志 `Executed 56 tests, with 0 failures (0 unexpected)`（集成基线 55 + 新增 1，WebKit 测试 9 项）；`python3 scripts/verify-source.py` 通过；`node --test .scratch/gboard-mvp/prototype/GboardBridge.test.cjs` 2 项通过。

实机复验（隔离实例，Bundle ID `com.fefefefei.Gboard.walkthrough2`，临时 home 隔离，快捷键 ⌃⌥L，看板 (80,567) 640×487 浮出 layer 3，与生产实例及第一个隔离实例无窗口重叠，全程未触达两者）：

- 点「新建颜色」后 `windows --all`：取色面板上屏——`14688|Gboard|3|177,757,270x300|onscreen=1`（无标题的取色面板窗口，覆盖按钮位置，截图确认色板网格 + 彩虹矩阵 + Other… 可见）；同列表 `Colors 0,926,266x408 onscreen=0`（NSColorPanel 宿主窗口维持后台，与修复前的用户可见结果不同：真实面板此刻可见）。对比修复前记录：面板仅有 `onscreen=0` 的 `Colors` 窗口，无任何可见窗口。
- 在面板中点选色板（红 `#FF2600`）：`defaults read com.fefefefei.Gboard.walkthrough2 tagPaletteColors` 由缺省（代码默认 11 色）变为 12 色（末位 `#FF2600`），popover 即时出现新色点并选中，截图留证；「新建颜色」→ 选色 → 加色的 UI 路径首次完整走通（#22 验收第 3 条、#14 故事 20 的实机缺口补上）。
- 选色后面板自动收起，`windows --all` 回到基线可见性：仅看板 `onscreen=1`，取色面板与 `Colors` 窗口均 `onscreen=0`（窗口对象常驻进程，与 #24 已记录的行为一致，以 onscreen 标志为准）。
- 证据文件（`build/walkthrough2/evidence/`，实例清理后不入库，数据已录本节）：B0 基线/B1 浮出/B5 popover 展开/B6 面板上屏/B7 选色后/B8 收起后窗口列表与截图、AX 转储。

未覆盖：面板内彩虹矩阵连续选色与「Other…」系统对话框路径未走（本轮用色板网格单击验证提交链路）；浏览器（非原生）模式的取色行为未复测（该模式不走 WebKit 原生面板）。
## 2026-12-04 #24 通知完成动作测试补齐

针对 #24 验收第 2 条后半「通知『完成』动作写库结果正确」此前无测试触达的缺口（2026-12-03 评论已点名），在分支 `codex/gboard-notification-action-test` 补齐。

- 新增 `testNotificationCompleteActionWritesCompletionAndSurvivesReopen`（`GboardSystemServicesTests.swift:118`）：临时 SQLite、独立 `UserDefaults` suite、受控时钟（`2026-12-03T10:00:00` GMT）与真实 `BoardEngine`、`GboardSystemServices`（注入 `NotificationDouble`）。测试内复刻生产接线——按 `GboardSystemServices.start`（`GboardSystemServices.swift:59-61`）的方式桥接 `notifications.onAction` → `services.onNotificationAction`，再按 `main.swift:54-59` 接到 `engine.execute("completeEvent")`；不调用 `start()` 本身，因其注册全局快捷键（默认 `⌃⌥ Space`）会与运行中的已安装实例冲突并产生系统级副作用。`NotificationDouble` 新增 `fireAction` 触发方法与 `replacePending` 批次记录（`:237`、`:241`）。
- 该测试固定：保存 alert Event 后提醒队列含 `gboard.event.one.2026-12-03T11:00:00`；触发「完成」动作后队列立即清空（断言的是引擎重算后的队列批次为空；实际撤销已发出通知在 `NativeNotificationClient` 的 `syncPlan`，由既有测试 `testStalePendingAndDeliveredRequestsAreRemovedAfterEventLeavesQueue` 覆盖），库内 `status = completed`、`completedAt = 2026-12-03T10:00:00`；重开新 `BoardEngine`（同库文件、新队列记录器）后 `status` 与 `completedAt` 保留，初始同步队列为空；对已完成事件再次派发 `completeEvent` 抛错，重复「完成」动作不重写库。
- TDD 顺序：主测试先写并首跑通过（生产写库路径已存在，属补缺口的回归测试）；随后变异验证——临时令 `completeEvent` 不写 `completedAt`，该测试失败（2 处断言），确认测试对写库回归敏感后回滚变异。
- 动作识别抽取（行为不变的小重构）：`NativeNotificationClient.didReceive` 中 `userInfo["eventID"]` 与 `"complete"` 的判断抽成纯函数 `route(userInfo:actionIdentifier:)`（`NativeNotificationClient.swift:143`）。`UNNotificationResponse` 无法在单测构造，delegate 入口不可直接测试，抽取使识别规则可测。3 项 `NativeNotificationActionRouteTests`（`GboardSystemServicesTests.swift:335`）先写后抽：complete 动作带字符串 `eventID` 时路由；系统默认动作与清除动作标识不路由（点横幅主体仍不触发完成）；缺 `eventID` 或非字符串不路由。抽取前编译失败（红），抽取后通过（绿），`didReceive` 派发的 action 字符串与重构前一致恒为 `"complete"`。
- 命令复验（本工作树实跑）：`xcodegen generate --spec project.yml` 重新生成工程；`xcodebuild ... -clonedSourcePackagesDirPath ... CODE_SIGNING_ALLOWED=NO test` 通过，日志 `Executed 59 tests, with 0 failures (0 unexpected)`（55 项基线 + 主测试 1 项 + route 测试 3 项）；`python3 scripts/verify-source.py` 通过；`node --test .scratch/gboard-mvp/prototype/GboardBridge.test.cjs` 2 项通过。
- 仍未由自动化覆盖、维持 #24 实机清单：真实 `UNUserNotificationCenter` 的 `didReceive` delegate 入口与主队列异步派发时序（测试以 `route` 纯函数加双子触发替代，未覆盖 `DispatchQueue.main.async` 跳板）；真实横幅上点按「完成」按钮的端到端回写。

## 2026-12-04 合并后全量复验

把 `codex/gboard-color-input`（44b195d，取色 input 锚定修复 + 1 项测试）与 `codex/gboard-notification-action-test`（6010632，通知完成动作测试 + `route` 纯函数抽取）依次以 `--no-ff` 合入 `codex/gboard-mvp`（合并提交 ff6d9aa、ba517f6；复验在 ba517f6 上实跑）。两分支对本文档的追加在合并时冲突，两节都保留。

全量复验命令与结果（本集成 worktree 实跑）：

- `xcodegen generate --spec project.yml` 重新生成工程。
- `xcodebuild -project Gboard.xcodeproj -scheme Gboard -derivedDataPath build/DerivedData -clonedSourcePackagesDirPath build/DerivedData/SourcePackages CODE_SIGNING_ALLOWED=NO test` 通过，日志 `Executed 60 tests, with 0 failures (0 unexpected)`（55 项基线 + 通知动作 4 项 + 取色 input 1 项；其中 WebKit 测试 9 项）。
- `python3 scripts/verify-source.py` 通过。
- `node --test .scratch/gboard-mvp/prototype/GboardBridge.test.cjs` 2 项通过。

审查小改（与本节同一提交）：

- `GboardSystemServicesTests` 的通知接线改为 `[weak services]`，与生产 `start()` 的 `[weak self]` 语义一致，消除测试内强引用环。
- 「#24 通知完成动作测试补齐」一节中 `fireAction`/`replacePending` 的行号按合并后文件改为 `:237`、`:241`。
- 同一节「（完成连带撤销通知）」措辞改为如实描述：该测试断言的是引擎重算后的队列批次为空；实际撤销已发出通知在 `NativeNotificationClient` 的 `syncPlan`，由既有测试 `testStalePendingAndDeliveredRequestsAreRemovedAfterEventLeavesQueue` 覆盖。
- 小改后复跑受影响的 `GboardSystemServicesTests`：`Executed 11 tests, with 0 failures (0 unexpected)`。

## 2026-12-04 重装记录

集成分支 `ca7c8c8` 的签名构建已通过 `scripts/build-install.sh` 安装至 `/Applications/Gboard.app` 并启动。重装前备份为 `build/backups/gboard-prod-20261204-060837.sqlite` 和 `build/backups/defaults-20261204-060837.plist`；安装后核对备份为 `build/backups/post-install-check-20261204.sqlite` 和 `build/backups/defaults-post-install-20261204.plist`。对两份 SQLite 备份逐行比较：`events` 4 行、`rules` 0 行、`tags` 1 行、`board_state` 1 行，四表内容均一致；两份偏好 plist 内容一致。

复核 `codesign --verify --deep --strict /Applications/Gboard.app` 通过，Bundle ID 为 `com.fefefefei.Gboard`，签名机构为 `Gboard`。包内 `Contents/Resources/WebUI/index.html` 含 `anchorNativeColorInput`。运行中的生产进程打开生产数据库；为跨日验证保留的隔离进程只打开隔离数据库。

本轮从安装产物复制、改 Bundle ID 并签名为第三隔离实例，使用独立数据目录和偏好域。点「新建颜色」后，窗口列表记录 270×300 的取色面板 `onscreen=1`，截图可见色块与彩虹矩阵。自动化点击色块未成功，偏好仍为缺省的 11 色；因此新增颜色及重启后留存尚未验证。隔离实例已经应用设置页正常退出，副本及独立偏好已清理，截图和窗口记录保留在 `build/walkthrough/evidence/resume-20261204/`。走查前后生产库四表和偏好的只读摘要一致。

重装后的生产快捷键冒烟未确认：发送快捷键期间以 0.1 秒间隔采样 20 秒，窗口始终显示为桌面层，未观察到浮出；仅凭这一结果无法判断按键是否送达。此前报告的快捷键实测属于重装前记录。尝试以 `file://` 在浏览器直接打开安装包内 WebUI 时，浏览器 URL 策略拒绝访问；直接打开的浏览器回退验收仍未完成。

## 2026-12-04 v.0.1 收官

用户确认已使用并完成整体验收，规格按已实现收官。后续发现的问题另开 [GitHub Issue](https://github.com/fefefefei/Gboard/issues)。历史验收记录保留代理当时的测试覆盖、未验项目及工具限制；用户的整体验收不补充逐项实测证据。本次收官没有重新运行构建或测试。此前 2026-12-04 合并后复验的基线为 60 项 XCTest、2 项 Node 桥接测试和源码静态检查通过。
