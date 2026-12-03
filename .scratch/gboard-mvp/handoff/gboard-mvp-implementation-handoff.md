# Gboard MVP 实现交接

状态：用户要求“先安全暂停”，已中断 4 个子智能体。本次仅整理交接，没有恢复开发、运行安装或修改票据。后续须按用户的新指令恢复。

## 目标与权威资料

仓库：`/Users/binqiuyu/Develop/Gboard`。

- 原始任务：实现 [完整规格 #14](https://github.com/fefefefei/Gboard/issues/14)，用户显式调用 `mattpocock-skills:implement-spec`。
- 当前实现票：[#21](https://github.com/fefefefei/Gboard/issues/21) 桌面壳与安装、[#22](https://github.com/fefefefei/Gboard/issues/22) 单次事件与 Tag、[#23](https://github.com/fefefefei/Gboard/issues/23) 生命周期与轮转、[#24](https://github.com/fefefefei/Gboard/issues/24) 系统集成、[#25](https://github.com/fefefefei/Gboard/issues/25) 实机发布验收。
- 旧 #15–#20 因切片替代而关闭，不能理解为实现已完成。执行顺序和阻塞关系恢复时从 GitHub 重新读取。
- 阅读入口：`AGENTS.md`、`CODING_STANDARDS.md`、`GLOSSARY.md`、`docs/agents/issue-tracker.md`、`docs/adr/`、`.scratch/gboard-mvp/spec.md`。不要复制或另建规格。
- 已有运行说明：`README.md`。已有验证记录和实机清单：`docs/mvp-verification.md`，该记录写于暂停前，尚未包含系统子智能体最后报告的定位测试结果。
- 更早原型交接：`.scratch/gboard-mvp/handoff/README.md`；其中部分历史决定已过时，以当前规格和规范为准。

## 工作区与隔离状态

当前仍在 `main`，HEAD 为 `7155e09af7581504250f266798cb6f5165af9858`（任务开始时读取）。没有成功创建集成分支，没有提交、合并或推送。

尝试创建 `implement/gboard-mvp`、暂存及提交时，受限环境拒绝 `.git` 写入，报 `Operation not permitted`。因此没有实现 skill 所要求的 worktree/分支隔离与 merger 流程；实际由子智能体分文件负责，在同一工作区写入。恢复时先核对 diff，再按允许的环境建立隔离，不要把当前改动清掉。

任务开始前已有用户改动，不能全部当成本次生成：

- 已修改：原型 HTML、`CODING_STANDARDS.md`、`GLOSSARY.md`、ADR-0001、ADR-0002。
- 当时未跟踪：`.scratch/gboard-mvp/spec.md`、ADR-0003、原型 vendor 中的日历许可证。
- 本次继续修改原型 HTML；新增代码、测试、工程及脚本；修改 `README.md`；新增 `docs/mvp-verification.md`。

GitHub 写入仅认领了 #14、#21（assignee 为当前仓库用户）。未关闭票据、未提交实现结论、未创建 PR；恢复时再次读取远端状态。

## 已写入代码：不等于已验收

| 区域 | 路径 | 当前内容与边界 |
| --- | --- | --- |
| 原生宿主 | `Sources/GboardApp/` | `DesktopBoard.swift`、`BoardResourceHandler.swift`、`GboardBridge.swift`、`main.swift`：桌面 NSPanel、离线 scheme、首屏握手、消息路由；main 已接入引擎和系统服务，测试启动时跳过生产初始化。 |
| 领域与持久化 | `Sources/GboardCore/BoardEngine.swift` | GRDB 迁移/WAL/外键/default Tag、事件与规则事务、分桶、逾期、归档恢复清理、循环生成与跳过日、持久化同步游标、通知计划与延后、偏好与调色板。真实 GRDB 下尚未构建或运行。 |
| 系统服务 | `Sources/GboardSystem/` | 6 个文件：多屏定位、偏好、Carbon 快捷键与录制、系统通知、午夜/唤醒调度、App Settings 系统动作。已做独立类型检查和定位测试；系统交互未实测。 |
| WebUI | `.scratch/gboard-mvp/prototype/board-layouts-prototype.html` | 保留现有动效；加入原生真实时间、空白初始状态、权威快照、领域/Tag/设置指令、原生布局。浏览器继续使用模拟存储与模拟时间。 |
| JS 桥接 | 原型目录 `GboardBridge.js` | 请求 ID 关联、原生消息与独立事件订阅。 |
| 工程与交付 | `project.yml`、`scripts/build-install.sh` | macOS 15、Bundle ID、GRDB 7.x、离线资源打包；安装脚本构建前备份、签名核验、安装与失败回退。只验证生成/脚本语法，没有安装演练。 |
| 静态检查 | `scripts/verify-source.py` | 检查源码注释、JS 语法、离线脚本资源。通过记录来自中途版本，恢复后应对最终状态重跑。 |

## 集成契约定位

先读代码，不要另造接口。关键约定：

- JS → Swift：`{id: String, command: String, payload: Object}`。
- Swift 回应：`window.GboardBridge.receive({id,result,error})`；独立事件：`{event,payload}`。
- bootstrap：`{state,appearance,reduceMotion,notificationPermission,dataDirectory,...}`。
- 权威 state：`{tags,rules,events,prefs,tagColors,buckets}`，事件及规则字段沿用现有原型 camelCase。
- `BoardEngine(databaseURL:clock:defaults:calendar:notificationClient:)`；公开 `execute(command:payload:)`、`snapshot()`、`syncCalendar()`、`snoozeEvent(id:minutes:)`。
- `NotificationClient.replacePending([EventNotification])`；main 中的扩展将其映射给原生通知服务。
- `GboardSystemServices.handle(command:payload:)` 返回 nil 表示交由引擎处理；成功后 main 推送权威快照。
- 原生 hotkey 在 UserDefaults 中存为属性列表字典，包含 keyCode/modifiers/label；快照向 UI 映射为 label。此处两侧曾协调过类型，后续应做实际往返验证。

## 已有验证与证据强度

本次整理未重新执行测试。以下来自暂停前工具输出或子智能体报告：

| 检查 | 结果 | 限制 |
| --- | --- | --- |
| `xcodegen generate` | 主智能体直接看到通过 | 仅证明工程可生成。 |
| Node 桥接契约测试 | 2 项通过，主智能体直接看到结果 | `GboardBridge.test.cjs`；不覆盖完整 DOM/原生链路。 |
| Swift 桥接独立可执行 harness | 通过，主智能体直接看到结果 | 覆盖字段往返、非法请求拒绝、状态事件；不等于 `xcodebuild test`。 |
| `Tests/GboardBridgeTests.swift` 类型检查 | 通过 | 需 Xcode XCTest framework 和 Swift overlay 路径。 |
| 早期独立宿主编译链接 | 子智能体报告通过 | 不包含最终 GRDB 集成。 |
| 宿主+系统类型检查 | 子智能体报告通过 | 使用临时 BoardEngine API stub，不能作为真实集成构建证据。 |
| 系统服务 Swift 6 warnings-as-errors 类型检查 | 系统子智能体最后报告通过 | 原生通知、快捷键、自启等仍未实机操作。 |
| 多屏定位 XCTest | 系统子智能体最后报告 5 项、0 失败 | Foundation 纯函数测试，不代表真实显示器拔插验收。 |
| 核心引擎类型检查 | 子智能体报告通过 | 仅使用临时 GRDB API 声明 stub；没有验证真实数据库或依赖兼容性。 |
| `bash -n scripts/build-install.sh` | 子智能体报告通过 | 未跑实际签名/安装/回退。 |
| 源码静态检查 | 中途版本通过 | 最终改动后未做完整复查。 |

现有 XCTest 文件：

- `Tests/GboardBridgeTests.swift`：3 项。
- `Tests/GboardSystemTests/BoardPlacementCalculatorTests.swift`：5 项。
- `Tests/GboardCoreTests/BoardEngineTests.swift`：6 项，尚未运行真实 GRDB 测试。覆盖持久重开、Tag 回迁、实例编辑隔离、归档/删除防再生、截止边界和偏好/调色板；仍缺跨日唤醒、历史完成清理豁免、通知幂等/动作等关键测试。

注意：最后一项核心测试虽然名字称“重开”，当前只检查同一引擎快照，并未重新创建引擎，后续需审查测试有效性。

## 环境阻断：不要误诊用户证书

- 本机有 Xcode 27.2、Swift 6.4.2、xcodegen。
- 真实 `xcodebuild` 在 GRDB 依赖克隆阶段失败，退出 74：`Could not resolve host: github.com`。独立 curl 和 gh 同样网络不可达；GitHub connector 可以读取和认领票据。
- 用户明确纠正：“有签名证书啊，就叫 Gboard”。保持使用 `Gboard`，不要要求重新创建或替换证书。
- 当前进程的 `security find-certificate -a -c Gboard -Z` 查询报参数错误；`find-identity` 返回 0；对 `/tmp` 探测副本执行 `codesign --dryrun --force --sign Gboard` 返回 `Gboard: no identity found`。只能断言当前受限进程未能使用身份，不能断言用户没有证书。
- `.git` 写入受限；没有修改权限配置、钥匙串或证书，也没有安装/替换 `/Applications/Gboard.app`。
- `ps` 被拒绝，不能声称已列出全部进程。4 个子智能体均通过 interrupt 中断。没有本次创建的运行中完整 Gboard 应用。

临时检查文件在 `/tmp/gboard-verification/`、`/tmp/gboard-bridge-package/` 和仓库忽略的 `build/` 下；可能被系统清理。后者可能含 API stub，仅为检查辅助，绝不能打包为生产依赖。

## 未完成与恢复顺序

1. 保持暂停，等待用户指令。恢复后重新检查 git diff、GitHub 依赖状态、网络及签名身份可用性；先保护原有用户改动。
2. 在可用网络下下载真实 GRDB，执行 README 的完整构建/测试命令。修正真实编译、GRDB API 和运行问题；不能用 stub 的结果替代。
3. 补齐 BoardEngine 的关键生命周期与通知测试，确保临时数据库/独立 defaults，不触碰生产数据。
4. 完成集成走查。当前仅观察到、尚未修复的检查线索：
   - DesktopBoard 发出 visibility 载荷 `isFront`，前端读取 `payload.visible`，字段需要统一。
   - 全局快捷键当前沿 `summon → showFront` 路径，是否实现规格要求的再次按下退回桌面需核查。
   - 系统服务有 `requestNotificationPermission` 指令，但前端权限按钮当前调用 `openNotificationSettings`；确认首次开启提醒有实际授权路径，不能只打开设置。
   - WebUI 子智能体暂停前正处理退出动画期间的权威状态延后与浏览器运行检查；代码已存在相关防护，但没有最终 Safari/原生 WebKit smoke 的完成报告。
5. 按 `code-review` 做 Standards / Spec 双轴独立审查；本轮未执行最终审查或 merger。修复后重新检查源码与桥接测试。
6. 按 `docs/mvp-verification.md` 完整执行原生、Safari、系统通知、多屏、休眠、签名升级及回退验收。获得证据后再按 issue tracker 流程写结论和关闭票据。

## Suggested skills

- `mattpocock-skills:implement-spec`：恢复任务图和集成分支流程；先读现有实现，避免重做。
- `mattpocock-skills:tdd`：在规格已明确的 BoardEngine、BoardPlacementCalculator、GboardBridge 三个测试接缝补测。
- `mattpocock-skills:diagnosing-bugs`：仅在出现实际编译/运行/状态不一致故障时使用。
- `mattpocock-skills:code-review`：最终 Standards / Spec 双轴审查。
- `mattpocock-skills:handoff`：若再次中断，更新状态并引用现有资料。

用户偏好：中文、结论先行、据实区分“写了代码”和“验证通过”；不要因环境受限误判证书不存在；避免无必要确认。当前暂停指令优先于原任务的持续执行。
