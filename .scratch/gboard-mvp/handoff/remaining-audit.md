# #22–#25 剩余行为审计（静态走查）

本记录基于当前源码；未运行实机或数据库测试，未改动仓库。下列文件行号为本次走查时位置。

## 已确认的行为偏差

1. #24 快捷键不能切换回桌面。`Sources/GboardSystem/GboardSystemServices.swift:66` 每次先定位再调用 onSummon，`Sources/GboardApp/main.swift:34` 固定调用 `showFront()`；`Sources/GboardApp/DesktopBoard.swift:59` 无切换分支。失焦会返回桌面，但再次按快捷键不返回。区分快捷键 toggle 和应用重开 summon，以免重开时意外收起；验证两次快捷键、重开与失焦。
2. #24 首次授权不可达。服务启动时 `GboardSystemServices.swift:63` 只读取权限，授权指令在 `:88`，而前端 `board-layouts-prototype.html:5029` 只发 openNotificationSettings，全仓无请求该指令的前端入口。通知处于 notDetermined 时启用 alert 或权限按钮不能触发系统授权对话框；需按规格接入首次授权并验证拒绝/返回系统设置/刷新。`NativeNotificationClient.swift:91,111` 明确启用声音；交接文件记载 #07 决定为无声通知，完整 spec 未明确声音；研究第 58 行仅为技术示例，应核对 #07 决定后修正。
3. #23 前端没有消费 Swift 权威分桶。`board-layouts-prototype.html:2395-2407` 重新计算事件分桶，而 `BoardEngine.swift:415-440` 另有分桶。可复现的差异：一个未来日期事件恢复时已过期并被系统时钟回拨、时，Swift 的 plansEvents 排除 reopenedOn 为今日项（`:435`），但 JS future 未排除（`:2403`），同一事件可能同时出现在今日和 Plans。前端 `:5317-5334,5438` 每秒重算逾期并刷新；原生调度器仅在午夜、唤醒或时钟变更时同步。因此统一权威分桶时须保留到点更新能力。
4. #24 原生与前端 visibility 载荷不一致：`DesktopBoard.swift:64,71` 发 `isFront`，`board-layouts-prototype.html:5426` 读 `visible`，结果为字符串 `undefined`。当前未发现其他读取 data-visible 的代码，影响程度需实机确认；应统一契约并测试。
5. #22 动画的中断边界有缺口：`board-layouts-prototype.html:2977-2980` 在退出卡片 DOM 被切换视角移除时也立即执行 commit，而规范要求退场与补位稳定后才提交；`:2338` 以固定时间等待礼花确认，离开视图、后台节流及减弱动态模式下未验证其完整性。`:5358-5364` 已延后权威快照，需真实 WKWebView 验证长按后外部通知同步、视图切换、重复操作及失败回滚；若动画过程中切换视角会销毁 DOM，应明确保留动画或以明确的可验证取消/完成策略处理。

## 测试缺口与验收

- #22 `Tests/GboardCoreTests/BoardEngineTests.swift` 的持久化测试确实创建第二个引擎（`:11`）；但偏好测试名称说重开，`:65-73` 只读取同一引擎。缺单次 CRUD、排序与完成/撤销/归档分桶、Tag 引用 Rule 的回迁及重开后调色板验证；需临时 DB 与独立 defaults。
- #23 缺推进时钟多日唤醒幂等生成、全天跨日和循环实例边界、停用 Rule 归档关联实例、恢复 Rule/恢复逾期 reopenedOn、隔日完成归档及历史完成免自动清理等断言。现有 `testOverviewAndOverdueRespectPreciseAndAllDayDeadlines` 仅在固定时刻测试，不覆盖跨日。
- #24 缺可观察 NotificationClient 的保存/编辑/完成/归档/恢复/午夜幂等和取消、完成与延后事务回写测试；通知原生异步替换、权限、休眠和系统横幅动作仍须实机。`BoardEngine.swift:362` 只调度未来提醒；唤醒后错过的提醒是否补发应对照规格，不要假设补发是已有行为。
- #25 需完整真实 GRDB 的 xcodebuild test、最终源码静态检查、Safari 离线预览、WKWebView 与 `docs/mvp-verification.md` 全项实机验收；静态阅读无法证明慢放/减弱动态、Mission Control/Space、多屏、休眠、快捷键、通知及安装升级回退。

## 后续 #23 候选边界（主代理补充，尚未实测）

- `restoreRecord` 恢复 Rule 仅改 Rule.status 再 syncCalendar；若今日实例先随停用被 archived，usedDays 仍包含当天，因此不会生成或恢复今日实例。请对照“恢复停用 Rule 重启并补齐当日实例”的规格，用公开 BoardEngine 测试厘清预期，不要生成同日重复实例。
- `saveEvent` 对既有 adhoc 每次保存均清空 reopenedOn；若旧逾期项恢复后当天仅改标题，是否会失去当天免逾期需要按产品“恢复后直至次日”契约测试。
