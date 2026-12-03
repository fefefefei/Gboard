> 迁移快照（2026-12-03）：当前票据为 [GitHub #7](https://github.com/fefefefei/Gboard/issues/7)。后续状态、认领、评论和决定统一维护在 GitHub；以下保留迁移时正文。

# 设计 Dynamic Island 提醒、延后与队列闭环

Type: grilling
Status: open
Blocked by: 02, 04

## 已确认决定

- 通知只有 `silent` 与 `alert` 两态。Dynamic Island 是屏幕顶部居中的提醒主入口，同步附带无声系统通知（`.active`、`sound = nil`）；系统通知是否常驻由用户的系统设置决定。应用本次不做声音提醒。
- 新建 Rule 默认 `alert`。Ad-hoc Event 未设 `remindAt` 时默认 `silent`，设置后为 `alert`。编辑器入口与手动通知控制读取 [05](./05-prototype-board-layouts-and-motion.md) 及其词表、规范指针；手动开关与无提醒时间组合的最终约束由 [10](./10-grill-domain-consistency.md) 对齐。
- 当日未完成事件和跨休眠已到期的延后提醒参与唤醒补提醒。归档后的 Rule 与 Event 停止提醒；恢复后重新参与调度。调度去重、跨日和时区规则见 10。
- 早期同步至 04 的逾期决定为：`alert` Scheduled Event 过触发时刻即逾期，`silent` Scheduled Event 跨日逾期；当前原型统一按跨日处理。该分歧转交 [10](./10-grill-domain-consistency.md) 核对，不以阶段定版静默覆盖。
- 延后使用独立字段 `snoozedUntil?`，保持原 `scheduledAt` / `remindAt` 不变。
- 通知和 Dynamic Island 的操作须同步到 Desktop Board 的事件状态与动效。

以上为原票 2026-12-02 阶段拍板的有效记录。Dynamic Island 的词义由 [GLOSSARY.md](../../../GLOSSARY.md) 定义；系统 API 能力边界读取 [02](./02-research-macos-notifications-and-alert.md)，本地签名方案读取 [ADR-0002](../../../docs/adr/0002-local-sqlite-and-native-prefs-without-tray.md)。

## Question

R2-1 原型候选方案仍待体验验证与确认：

1. Dynamic Island 复用 Hold-to-Complete，提供延后动作，不设置只隐藏提醒的关闭 ×。完成、归档或由其他入口处理后，浮层如何连续退出？
2. `5m / 15m / 30m` 延后选项怎样展开、选择和收起？延后到期怎样重新进入提醒队列？
3. 多条提醒采用单条聚焦队列与 `+N` 徽标。排序、切换、连续到达和已处理项移出怎样表现？
4. 系统通知被关闭或权限被拒绝时，Dynamic Island 怎样继续工作？通知按钮、浮层动作和看板状态怎样避免重复提交？

## 实际进度与交接

当前原型仅有固定 `e1` 的完成演示，`btnIslandDismiss` 绘制关闭图标并直接隐藏浮层。源码未见 `snoozedUntil`、延后档位或提醒队列实现。因此 [05](./05-prototype-board-layouts-and-motion.md) 的 Desktop Board 阶段定版不代表本票验收通过。

原票提到 R2-1 已输出 Handoff，但没有保存文件路径。本次在项目与可读临时目录中只找回两份 Desktop Board handoff，均已保存到 [交接索引](../handoff/README.md)。R2-1 原件尚未找到；本票 Question 保存现有记录足以确认的范围，其余细节仍需设计与验证。

## 完成条件

完成提醒动作、延后和多条队列的可交互原型，验证跨入口同步并取得体验确认；把最终决定写入 Answer 后改为 `resolved`。本票自行承接 R2-1 验证，不以重开 05 作为前置条件，原生系统通知与唤醒可靠性另列实机验收。

## Comments

- 2026-12-03：将旧 `claimed` 释放为 `open`。本次读取到的两个相关 Gboard 交接 chat 均未运行，原票没有持续负责人或新的验证结果；本次整理没有认领提醒设计工作。依赖 02、04 均已解决。
