# Gboard MVP 完整规格（AppKit + WKWebView）

## Problem Statement

macOS 个人用户在处理日常固定周期事项与临时待办时，往往面临两个割裂问题：传统待办应用只停留在普通窗口或菜单栏，容易在工作时失焦遗忘；而系统自带 `WidgetKit` 小组件受限于静态时间线快照，既无法直接完成长按打卡、展开操作与平滑动效，也很难把「今天要做什么」「今天已完成什么」「未来计划与循环规则」「过期未处理事项」在单窗口内清晰分层呈现。另一方面，将已经历多轮视觉与物理弹簧动效打磨的 WebUI 原型全盘重写为 `SwiftUI`，会引入高昂的迁移工时与动效偏差风险。

## Solution

以原生 Swift `AppKit` 作为 macOS 系统集成宿主（桌面层 `NSPanel`、跨 Space 粘滞、全局快捷键、`UNUserNotificationCenter` 定时通知、`GRDB.swift` 本地 SQLite WAL 持久化、`UserDefaults`、`DispatchWallTime` 午夜与唤醒调度、`SMAppService.mainApp` 开机自启），嵌入 macOS 系统内置 `WKWebView` 直接承载定版 WebUI（通过离线 `WKURLSchemeHandler` 加载资源、通过 `GboardBridge` 与 Swift 引擎双向通信）。用户只需在固定外框的 **Desktop Board** 单窗口内，即可通过 **Overview（今日）** 一眼掌握「今日待办 ↔ 今日已完成」，在 **Plans（计划）** 管理全部活跃 **Rule** 与未来单次 **Ad-hoc Event**，在 **Overdue Board** 处理过期事项，并在 **Archive Box** 区分长期保留的历史完成记录与可自动清理的已停用/已归档项。

## User Stories

1. 作为 Gboard 个人用户，我希望 **Desktop Board** 以无边框常驻桌面层级面板形式贴合在桌面图标上方且跨 Space 保持可见，以便在日常切换工作区时始终看得到今日任务而无需频繁切窗。
2. 作为 Gboard 个人用户，我希望在不占用系统菜单栏托盘图标的前提下，随时通过可自由录制的全局快捷键（默认 `⌃⌥ Space`）或从 Spotlight / Raycast 重开 `Gboard.app` 将面板浮出顶层，失焦后退回桌面层，以便不打断心流地快速操作后继续工作。
3. 作为 Gboard 个人用户，我希望通过顶栏空白区把看板拖到任意外接显示器并从边缘手动调整外框尺寸（默认 `760 × 518` pt、最小 `520 × 440` pt），且切换视角或展开卡片时窗口外框绝不自动伸缩，以便保持桌面视觉锚点稳定。
4. 作为 Gboard 个人用户，我希望在多显示器拔插或设置「常驻显示器 / 当前光标屏」呼出锚点时面板能按显示器 UUID 记忆位置、断开时安全回退主屏并在重连后恢复，且能随时在 **App Settings** 一键重置位置与尺寸，以便避免窗口跑出屏幕可见区。
5. 作为 Gboard 个人用户，我希望打开 **Overview** 时右侧直接呈现 **今日待办**（今日排期与循环实例按时间排序，无排期随时事项按创建时间倒序排在下方）、左侧图标轨展示 **今日已完成** 事项的圆形 **Tag**，以便一眼分清今日待办与今日已成。
6. 作为 Gboard 个人用户，我希望点击 **Overview** 左侧图标轨时播放按压回弹与图标下落交换动画，右侧渐变切换为 **今日已完成** 列表并在保留至午夜前支持单击撤销完成，以便复盘或修正误打卡。
7. 作为 Gboard 个人用户，我希望 **Overview** 左侧图标轨只保留圆形 **Tag** 并在滚动上下边界前整枚淡出，不出现底部多余状态图标，以便保持图标轨与 **Perspective Dock** 对齐且视觉克制。
8. 作为 Gboard 个人用户，我希望在任意卡片上单击展开 **Focus Card** 原位微幅上浮并在右侧显隐当前视角适用按钮（不撑高卡片高度、不挤压文本宽度），以便专注操作单条事项而不丢失全局上下文。
9. 作为 Gboard 个人用户，我希望通过 `800ms` 带有内缩进度环与所属 **Tag** 色彩散射礼花的 **Hold-to-Complete** 完成任务，确认动画结束后卡片再平滑退场与补位，以便避免误触并获得清晰确认反馈。
10. 作为 Gboard 个人用户，我希望点击顶栏左上 **Perspective Dock** 在 **今日（Overview）**、**计划（Plans）** 与 **归档（Archive Box）** 间切换，次级视图下点击 Dock 先直接返回当前选中主视角并保持收拢，以便高效回到日常工作面。
11. 作为 Gboard 个人用户，我希望在 **Plans（计划）** 视角中分两段集中查看与编辑所有活跃的 **循环计划（Rule）** 与截止日在明日及以后的 **未来事项（Ad-hoc Event）**，以便集中规划未来安排而不污染 **Overview** 今日视图。
12. 作为 Gboard 个人用户，我希望在 **Plans** 中长按归档按钮停用一条 **Rule** 并连带归档其关联未完成实例，而在 **Overview** 对今日循环实例执行 **Hold-to-Archive** 时仅跳过今天这一次而不停用整条 **Rule**，以便把「今天不做」和「停掉整个计划」彻底解耦。
13. 作为 Gboard 个人用户，我希望存在任何过期未完成事项时顶栏显现带等宽数字计数的 **Overdue Trigger** 按钮，点击后双向切换 **Overdue Board** 集中处理过期事项，并在其中完成打卡后直接归档进 **历史已完成**，以便快速清零历史积压。
14. 作为 Gboard 个人用户，我希望全天截止日期类的单次事件跨日 `00:00` 才判逾期、精确到分钟的单次事件过点即判逾期，而循环触发实例统一跨日未完成才判逾期，以便不同时间颗粒度都有符合直觉的逾期语义。
15. 作为 Gboard 个人用户，我希望 **Archive Box** 将 **已停用 / 已归档**（受自动清理天数影响，默认 `0` 手动清理）与 **历史已完成**（隔日午夜自动归档与逾期补打卡，永久保留豁免自动清理）明确分区，以便长期保留完成履历的同时按需清理弃用事项。
16. 作为 Gboard 个人用户，我希望在 **Archive Box** 中恢复已逾期旧事项时将其 `reopenedOn` 记为当天，使其先回到今日待办直至次日零点未完成再重新判逾期；恢复已停用 **Rule** 时重启规则并立即补齐当天应生成实例，以便恢复后的事项不至于立刻卡死在逾期页。
17. 作为 Gboard 个人用户，我希望在 **Archive Box** 中通过 `800ms` 红色长按手势彻底删除记录，并在彻底删除某个循环实例时自动把该日写入对应 **Rule** 的 `skippedDays`，以便同一天的循环实例不会在下次刷新时被重复生成。
18. 作为 Gboard 个人用户，我希望点击顶栏 `+` 双向开合 **Event Editor**，新建时通过顶栏左上 `单次 / 循环` 初筛切换分段决定编辑形态（编辑既有对象时锁定类型），默认收拢底栏排期与提醒细节，以便随时快速记下一件事而不被复杂表单打断。
19. 作为 Gboard 个人用户，我希望在 **Event Editor** 主体只填写标题、Markdown 备注（失焦在原地固定盒中渲染、点击渲染结果回到原文编辑）并点选或管理 **Tag**，以便在 `518px` 默认窗口高度下无需滚动即可完成常见录入。
20. 作为 Gboard 个人用户，我希望在 **Tag Picker** 首位始终保留空心圆圈默认 **Tag**（ID `"default"`，支持原位换色、不可删除），并支持点 `+` 原地生成预览新 **Tag**、自定义调色板新增色值及拖拽蓄力删除非默认 **Tag**（删除时自动将关联规则与事件回迁至 `"default"`），以便既自由分类又防止孤儿数据。
21. 作为 Gboard 个人用户，我希望在单次事件编辑态使用底栏日历锚点、物理铃铛锚点及粘液分裂上拉按钮配合自制 42 格月历与 24 小时双列时刻选择器设置截止日期（可选全天或精确时刻）与独立提醒时刻，以便像「19 号交作业不开提醒」或「17 号 08:00 考试在 07:30 提醒」都能精确表达。
22. 作为 Gboard 个人用户，我希望在循环计划编辑态通过 `每日 / 每周` 分段切换与顺次粘液分裂设置重复周期（周模式至少选 1 天），循环计划默认全天呈现，仅在需要定时提醒时打开右侧物理铃铛设置统一每日 `remindTime`，以便减少必填负担。
23. 作为 Gboard 个人用户，我希望编辑 **Rule** 时事务同步更新关联未单独改动（`instanceEdited = false`）的 `open` 实例，而在 **Overview** 单独编辑当日循环实例时只改动该实例并标记 `instanceEdited = true`，以便当日临时微调不会被后续规则修改意外覆盖。
24. 作为 Gboard 个人用户，我希望开启 `alert` 级提醒的事项在本地到点触发系统 `UNUserNotificationCenter` 通知并附带「完成」快捷动作，且电脑休眠唤醒后能按最新日期补检午夜轮转与到期状态，以便离线纯本地运行也能可靠触发与跨入口保持一致。
25. 作为 Gboard 个人用户，我希望在 **App Settings** 中配置外观（跟随系统 / 深色 / 浅色）、全局快捷键原生录制、呼出显示位置、归档自动清理（手动 / 14 天 / 30 天）、开机自启、查看通知权限、打开应用数据目录、重置窗口尺寸位置及退出应用，以便全部应用级控制收口在一处。
26. 作为 Gboard 开发者，我希望 WebUI 资源保留一套干净的 `GboardBridge` 适配层（在 `.app` 内走 `WKScriptMessageHandler`，在浏览器直接打开时回退到内存模拟存储与模拟时间），以便交付原生应用后仍可直接用浏览器继续打磨前端视觉与动效。

## Implementation Decisions

### 上下文参考边界

- 领域词汇唯一来源：[GLOSSARY.md](../../GLOSSARY.md)
- 编写与审查红线：[CODING_STANDARDS.md](../../CODING_STANDARDS.md)
- 架构决策：[ADR-0001](../../docs/adr/0001-native-swift-desktop-panel.md)、[ADR-0002](../../docs/adr/0002-local-sqlite-and-native-prefs-without-tray.md)、[ADR-0003](../../docs/adr/0003-appkit-host-with-wkwebview-ui.md)
- 系统调研证据：[桌面层面板调研](research/macos-desktop-panel.md)、[系统通知与唤醒调研](research/macos-notifications-and-alert.md)、[动效参数调研](research/designbookmark-motion-tokens.md)

### 工程基线与打包约束

- **宿主架构**：原生 Swift `AppKit` 宿主 + `WKWebView` 离线视图层（`WKURLSchemeHandler` 服务 `gboard://` 打包静态资源，禁止在生产包内监听 HTTP 端口；WebUI 资源内联兼容 `vendor/markdown-it-14.1.0.min.js`，继续禁用 HTML 与图片语法）。
- **目标与依赖**：Bundle Identifier 为 `com.fefefefei.Gboard`；最低部署目标 `macOS 15.0`；数据库依赖 `GRDB.swift` `7.x`（SQLite WAL 模式）；工程由 `xcodegen` 生成；全局快捷键使用原生 `Carbon.HIToolbox`（`RegisterEventHotKey`）配合设置页录制态 `NSEvent.addLocalMonitorForEvents(matching: .keyDown)`；开机自启使用 `SMAppService.mainApp`。
- **签名与交付路径**：使用本机自签证书 `"Gboard"` 签名并安装到 `/Applications/Gboard.app`，构建安装脚本必须包含构建前旧版备份、签名校验、`Bundle ID` 核对与失败回退机制，确保 `UNUserNotificationCenter` 与 `SMAppService.mainApp` 权限在重编译升级后稳定继承。
- **双路径持久边界**：领域数据仅存入 `~/Library/Application Support/Gboard/gboard.sqlite`；轻偏好仅存入 `UserDefaults`（标准 Preferences plist，包含 `hotkey`、`displayAnchor`、`archivePurgeDays`、`theme`、`launchAtLogin`、`tagPaletteColors` 与窗口多屏坐标尺寸状态）。

### 领域状态与持久化契约（提炼自定版原型）

- **`tags` 表**：`id` (`"default"` 置首且受保护不可删除)、`color`（Hex）、`icon`（Lucide 键名）、`sort_order`、`created_at`。删除非默认 **Tag** 时必须在同一 SQLite 事务内将其关联的 `rules.tag_id` 与 `events.tag_id` 回迁至 `"default"`。
- **`rules` 表**：`id`、`title`、`tag_id`（`NOT NULL` 外键）、`default_note`、`schedule_kind`（`'daily' | 'weekly'`）、`schedule_weekdays`（JSON 数组 `0..6`）、`schedule_time`（可空 `'HH:mm'`）、`remind_time`（可空 `'HH:mm'`）、`reminder_level`（`'silent' | 'alert'`）、`skipped_days`（JSON `'YYYY-MM-DD'` 数组）、`status`（`'active' | 'archived'`）、`created_at`、`archived_at`。
- **`events` 表**：`id`、`kind`（`'scheduled' | 'adhoc'`）、`rule_id`（可空外键，删除 rule 时置空保留快照）、`title`、`tag_id`（`NOT NULL` 外键）、`note`、`due_at`（`YYYY-MM-DD` 全天或 `YYYY-MM-DDTHH:mm:ss` 精确时刻）、`scheduled_at`（循环实例为 `YYYY-MM-DD` 或 `YYYY-MM-DDTHH:mm:ss`）、`remind_at`（精确提醒本地时间戳）、`reminder_level`（`'silent' | 'alert'`）、`status`（`'open' | 'completed' | 'archived'`）、`instance_edited`（布尔，默认 `0`）、`reopened_on`（可空 `'YYYY-MM-DD'`）、`completed_at`、`archived_at`、`created_at`。

### 核心分类、逾期与轮转规则（源自原型行为契约）

```javascript
function isOverdue(ev, now) {
  if (ev.status !== 'open') return false;
  if (ev.reopenedOn) return ev.reopenedOn < formatYMD(now);
  if (ev.scheduledAt) return ev.scheduledAt.slice(0, 10) < formatYMD(now);
  if (!ev.dueAt) return false;
  if (ev.dueAt.length === 10) return ev.dueAt < formatYMD(now);
  return new Date(ev.dueAt).getTime() < now.getTime();
}
```

- **分桶投影**：
  - **Overdue Board**：全部 `status == 'open'` 且 `isOverdue == true` 的事件，按展示时间升序。
  - **Overview（今日待办）**：未逾期的 `open` 事件中，`(reopenedOn || eventTime.slice(0, 10)) === today` 的排期/恢复项（按时间升序）加上无 `eventTime` 的随时事项（按 `createdAt` 倒序）。
  - **Overview（今日已完成）**：`status == 'completed'` 且 `completedAt.slice(0, 10) === today` 的事件（按 `completedAt` 倒序）。
  - **Plans**：活跃 `rules`（`status == 'active'`）与未逾期的单次未来事项（`kind == 'adhoc'` 且 `eventTime.slice(0, 10) > today`）。
  - **Archive Box**：`已停用 / 已归档`（`status == 'archived'` 且 `completedAt == nil` 的规则与事件）与 `历史已完成`（`status == 'archived'` 且 `completedAt != nil` 的事件）。
- **午夜轮转与唤醒补检（`syncCalendar`）**：
  1. 将所有 `status == 'completed'` 且 `completedAt` 早于今日的事件转为 `archived` 并写入 `archivedAt`；
  2. 对自上次同步日至今日期间匹配的活跃 `rule`，跳过 `day < rule.createdAt`、已存在实例或命中 `rule.skippedDays` 的日期，幂等生成当日 `scheduled` 实例；
  3. 仅当 `archivePurgeDays > 0` 时清理超期且 `completedAt == nil` 的 `archived` 事件与过期已停用 `rule`（同步清理关联旧事件的 `rule_id` 外键），**绝不清理 `completedAt != nil` 的历史已完成记录**。
- **编辑与归档语义边界**：
  - 在编辑器保存 **Rule** 仅同步覆盖 `ruleId == rule.id && status == 'open' && !instanceEdited` 的未完成实例；保存当日循环实例仅更新该实例并置 `instanceEdited = true`。
  - 在 **Overview** 归档当日循环实例仅将该实例置为 `archived`（跳过今天）；在 **Plans** 归档 **Rule** 事务停用规则并连带归档其全部 `open` 实例。
  - 在 **Overdue Board** 完成打卡时立即同时将 `status` 转为 `archived`（保留 `completedAt` 直入「历史已完成」）。
  - 在 **Archive Box** 彻底删除关联 `ruleId` 且含 `scheduledAt` 的实例时，将 `scheduledAt.slice(0, 10)` 追加写入对应 **Rule** 的 `skippedDays`。

### `GboardBridge` 通信契约

- **WebUI → Swift 指令**：
  - `bootstrap`（握手并获取首屏权威状态快照、系统外观、减弱动效标志、通知权限状态与数据目录路径）；
  - `beginWindowDrag`（顶栏非交互区域 `pointerdown` 触发原生 `NSWindow.performDrag(with:)`）；
  - `saveRule` / `saveEvent` / `completeEvent` / `archiveRecord` / `restoreRecord` / `purgeRecord`（所有域变更加事务后回推最新权威快照）；
  - `upsertTag` / `deleteTag` / `upsertTagPaletteColor` / `deleteTagPaletteColor`；
  - `updatePref`（外观、显示锚点、归档自动清理天数、开机自启）；
  - `startHotkeyCapture` / `cancelHotkeyCapture` / `resetBoardFrame` / `revealDataDirectory` / `openNotificationSettings` / `quitApp`。
- **Swift → WebUI 事件**：`stateDidSync`（全量权威状态包，取代单页面内部 `store` 权威地位）、`appearanceDidChange`、`reduceMotionDidChange`、`hotkeyDidCapture`、`notificationPermissionDidChange`、`boardVisibilityDidChange`。
- **通知调度幂等约束**：每条开启 `alert` 的待触发事件按唯一确定性通知请求 ID 登记至 `UNUserNotificationCenter`，每次事件保存/完成/归档/恢复/午夜轮转后重算未来通知队列并撤销失效通知；通知栏点击「完成」经同一 `BoardEngine` 事务执行并同步向 WebUI 推送刷新。已发出的提醒以持久标记记录，普通同步（保存、编辑、午夜、时区变化）绝不重复补发；唤醒补发仅在调度器显式唤醒信号后补检当日已到期且尚未发出的提醒。

## Testing Decisions

好测试只验证公开接口下的可观测外部行为与状态不变量，不耦合内部实现细节或视觉 CSS 类名。

- **最高层核心测试接缝**：
  1. **`BoardEngine`（核心领域与持久化接缝）**：注入受控 `Clock`、临时目录 `GRDB.swift` 数据库、测试用 `UserDefaults(suiteName:)` 与可观测模拟 `NotificationClient`。验证所有核心行为：`isOverdue` 边界（全天跨日 `00:00`、精确时刻过点、`reopenedOn` 当天免逾期）、`Rule` 展开与 `skippedDays` 防再生、`instanceEdited` 隔离保护、归档语义解耦（仅跳过今日 vs 停用整条规则）、`Archive Box` 历史已完成永久豁免清理、删除自定义 **Tag** 回迁 `"default"`、休眠多日后唤醒的 `syncCalendar` 补齐与通知幂等重算。
  2. **`BoardPlacementCalculator`（纯多屏定位接缝）**：针对固定输入屏幕列表（含多屏坐标与主屏变更）、常驻屏 UUID 记忆、`displayAnchor`（常驻显示器 / 当前光标屏）、断开回退主屏、重连恢复与非破坏性尺寸夹紧做纯函数断言，不依赖真实显示器热插拔。
  3. **`GboardBridge` 消息编解码契约测试**：验证 Swift 侧与 WebUI 之间命令/事件 JSON 载荷的字段完整性、可选字段边界及日期时间戳格式往返一致。
- **验收双轨分工**：
  - **WebKit / 浏览器原型验收**（已在 Safari 实机确认与 Chromium 走查通过）：覆盖视觉层级、零注释源码、弹簧可打断性、`0.25×` 慢放、`prefers-reduced-motion`、编辑器 `518px` 默认无滚动条与粘液分裂交互。
  - **macOS 原生实机验收**（后续集成测试清单）：覆盖桌面层 `NSPanel` 位置、Mission Control / 全屏 Space / Stage Manager / 「点壁纸显示桌面」表现、顶栏 `performDrag` 拖拽与边缘缩放、`.nonactivatingPanel` 首次点击穿透交互、`⌃⌥ Space` 与 Spotlight 重开浮出、原生快捷键录制、系统通知权限与「完成」快捷动作、休眠跨日唤醒补检、开机自启、`UserDefaults` + `SQLite` 重启持久性与 `/Applications/Gboard.app` 构建/升级/回退验证。

## Out of Scope

- macOS `WidgetKit` 桌面小组件。
- 多端同步、账号系统、团队协作与第三方日历/提醒事项双向同步。
- 多日甘特视图、日程时间冲突检测、会议邀请与复杂设置中心。
- **Dynamic Island（灵动岛）** 提醒浮层、多条提醒队列与基于 LLM 的自然语言操控/组件协议（延后至二期）。
- 应用内键盘导航、长按手势键盘等价触发、`Esc` 逐层收起与全局操作撤销栈（MVP 仅保留全局呼出快捷键与文本编辑框原生 `⌘Z`）。
- 随壁纸自动切换明暗、尺寸预设档位、每块显示器独立保存多套尺寸坐标，以及原型演示用的纯黑舞台模式。

## Further Notes

- 已核验本机原生构建环境（2026-12-03）：`macOS 27.2.1`（Build `26B131`）、`Xcode 27.2`（Build `27B52`，Swift `6.4.2`）、`xcodegen 2.49.0`，存在可用本地代码签名证书 `"Gboard"`（SHA-1 `27BD77FD34D15A86E7CB2E9F5D4D67A77B81B746`）。
- 构建实现切片前须按最新 `macOS` 与工具链环境完成 `xcodegen`、离线 `WKURLSchemeHandler` 沙箱加载及桌面层面板实机验证，并确保原原型文件在拆分 WebUI 资产或接入 `GboardBridge` 后仍保持浏览器独立可预览。
