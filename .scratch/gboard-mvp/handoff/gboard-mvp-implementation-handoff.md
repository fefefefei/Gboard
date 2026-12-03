# Gboard MVP 恢复开发交接

状态：2026-12-03 用户因余额不足要求安全停止。已停止新增开发，合并已完成成果；只有用户新指令才能恢复。交接中的后续步骤是恢复建议，不是现在执行的指令。

## 恢复入口

仓库 `/Users/binqiuyu/Develop/Gboard`，集成分支 `codex/gboard-mvp`。原 main 为 `7155e09`，未合并 main、未推送、未创建 PR。

先读 `AGENTS.md`、`CODING_STANDARDS.md`、`GLOSSARY.md`、`docs/agents/issue-tracker.md`、`.scratch/gboard-mvp/spec.md`、`docs/adr/`、`docs/mvp-verification.md`。规格和状态以 GitHub #14 / #21–#25 为准，不另建规格。本地旧票为迁移快照。

用户显式调用 implement-spec；恢复时继续该技能：每票 fresh-context implementer、独立 worktree/分支、TDD，完成后 fresh merger 合入集成分支；最后 code-review 双轴审查。测试接缝已由规格明确为 BoardEngine、BoardPlacementCalculator、GboardBridge，无需重复征求确认。

## 分支与提交

- `8a1ca2d`：保留本轮开始时全部已有改动，包括用户此前对原型、标准、词表、ADR 的改动及暂停前代码。未重置或清掉原有工作。
- #21 分支 `codex/gboard-ticket-21`：真实 GRDB 构建签名验证、安装脚本管道修复、visibility 统一、真实 WKWebView 测试与 SQLite 测试夹具清理。已合入集成；清理提交 `db4d8a7`，集成合并点 `b2a781b`。
- `67d59d2`：记录用户手动核验原生输入、移动、缩放。
- #22 分支 `codex/gboard-ticket-22`，实现提交 `2a0d784`：单次/Tag/调色板测试补齐，长按确认与视角/权威状态交错修复。安全停止时合入集成，实际 merge SHA 用 `git log` 查看。
- 最后另有本交接 checkpoint 提交，恢复以 `git status` / `git log` 的实际状态为准。

## 票据状态与子代理报告

| 票据 | 状态 | 本轮结果 / 剩余工作 |
| --- | --- | --- |
| #14 | open | 完整 MVP 尚未完成。 |
| #21 | closed | 原生壳构建、签名安装、隔离回退、桥接及窗口测试；用户确认输入、移动、缩放正常。 |
| #22 | open、已认领 | 代码提交完成，18 项 XCTest 通过。已安装应用的三种排期、Tag 拖拽删除、完整交互和进程重启实测未完成，因此未关闭。 |
| #23 | open、受 #22 阻塞 | 已有基础实现尚缺生命周期/跨日/恢复与清理关键测试，未启动本票 implementer。 |
| #24 | open、受 #23 阻塞 | 已有系统服务基础；快捷键 toggle、首次通知授权等已知缺口未修；未启动本票 implementer。 |
| #25 | open、受 #24 阻塞 | 最终 code-review、完整实机/视觉/系统验证及最终重装未执行。 |

探索子代理的报告已保存为同目录 `remaining-audit.md`。它来自修复前静态走查，visibility 和部分 #22 动画/持久化缺口已修，应先看最新代码再判定。浏览器与原生 CUA 观察记录见同目录 `browser-smoke.md`。

#21/#22 implementer 均已汇报并停止；merger 仅在安全停止阶段合并完成代码。没有启动 #23–#25 implementer。

## 验证证据与实际安装版本

- 真实 GRDB.swift 7.12.1 下 #21 全量 15 项 XCTest 通过；#22 全量 18 项通过，日志 `/tmp/gboard22-final.log`（主代理直接核验了通过输出）。
- `python3 scripts/verify-source.py` 与 Node 桥接测试 2 项通过。全量 code-review 尚未做。
- 真实 WKWebView 测试覆盖离线打包资源、原生 bootstrap / stateDidSync、空状态、编辑器保存、视角切换外框不变、确认动画时外部同步/切设置。
- #22 的测试使用临时 SQLite 和独立 defaults，验证实际重开、CRUD/排序/完成撤销归档、Tag 对 Event/Rule 双表回迁、默认保护和调色板。
- 测试系统日志仍有 AppIntents/WebKit 服务连接、沙箱和进程退出诊断；不能称为全系统日志零警告。SQLite `vnode unlinked` 警告已由夹具生命周期清理消除。
- #21 安装脚本以本机 `Gboard` 身份签名，Bundle ID `com.fefefefei.Gboard`，安装到 `/Applications/Gboard.app`。隔离目录故障注入证明替换后失败能恢复旧包；未在 `/Applications` 注入故障。
- **当前已安装 app 是 #21 版本，尚未包含 #22 的动画修复。** 停止阶段未再次安装或退出用户正在运行的应用。
- 用户已创建实际事件，保留不动。不要用生产数据库做清理或测试。

## 运行环境与工具陷阱

本轮网络、git 写入和签名身份均可用；旧交接的权限/网络阻断已解除。有效签名为 `Gboard`，SHA-1 `27BD77FD34D15A86E7CB2E9F5D4D67A77B81B746`，不要再让用户创建证书。

桌面低层窗口会导致 CUA AX 状态已变而截图仍停旧帧、坐标点击 `noWindowsAvailable`。用户实测输入正常；WKWebView 测试调用 `board.showFront()` 后截图正常。原生 CUA 可经访达定位 `/Applications/Gboard.app` 并执行打开，让已有窗口浮出，然后截图/设置开合正常。不要把低层捕获问题直接判成应用输入/渲染缺陷。

当前有 Built-in Retina Display 和 Q50X3 两屏，但拔插/Space 等未实测。暂停前无运行中的 xcodebuild；应用本身保留运行。

## Worktree 与可恢复资料

- 集成：`/Users/binqiuyu/Develop/Gboard`。
- #21：`/Users/binqiuyu/.codex/worktrees/gboard-ticket-21/Gboard`，保留真实依赖缓存及构建证据。
- #22：`/Users/binqiuyu/.codex/worktrees/gboard-ticket-22/Gboard`，保留最新测试与 xcresult。
- worktree 暂留以便余额恢复后继续，未丢弃未推送提交；全部任务完成后按技能归档。
- #21 缓存：其 `build/DerivedData/SourcePackages`。后续 xcodebuild 可用 `-clonedSourcePackagesDirPath` 指向现有真实依赖缓存，避免再次克隆大仓库；使用独立 derivedData。
- `/tmp/gboard21-full3.log`、`/tmp/gboard22-final.log` 和其它 red/green 日志可能被系统清理。持久验证摘要已保存在仓库 `docs/mvp-verification.md`，不能只依赖 /tmp。

## 恢复顺序与未完成任务

1. 核对集成分支、干净状态、GitHub 当前状态与 worktree。不要重做已提交实现，不要把 #21 的已关闭状态当成整个 MVP 已完成。
2. 完成 #22 的实际原生排期/Tag/重启验证；需要安装最新修复时用已有签名脚本，先保护用户生产数据和运行中的草稿。证据充足再记录 Answer、关闭 #22 并同步地图 #13。
3. fresh implementer 做 #23：推进时钟多日唤醒幂等生成、全天/精确/循环边界、instanceEdited、归档实例/停用规则区别、skippedDays、防再生、恢复旧项 reopenedOn、历史完成免清理。审查恢复 Rule 后今日实例已 archived 是否能正确补齐，以及恢复旧项当天仅改标题是否错误清除 reopenedOn。
4. fresh implementer 做 #24：快捷键应区分 toggle 和应用重开仅 show；前端首次通知授权入口、通知权限刷新、通知幂等和完成/延后回写测试、多屏定位、外观/减弱动态、自启等。声音决策先查 #7：当前代码启用声音，旧决定曾称无声，不能凭推测改规格。
5. #25：code-review Standards/Spec 双轴 fresh agents，集中修复；完整 Safari/WebKit、慢放/减弱动态、Space/Stage Manager/壁纸、多屏、通知、休眠、自启、升级权限继承及最终签名安装验收。未经实测的项目保留未完成标记，不能为了关闭票据把测试推断当成人工证据。
6. 票据图为 #22 → #23 → #24 → #25。按原生依赖处理 frontier。所有票与 #14 实际完成后才关闭；最终归档 implementer worktree。
