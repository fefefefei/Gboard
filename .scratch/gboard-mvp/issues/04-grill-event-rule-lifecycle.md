> 迁移快照（2026-12-03）：当前票据为 [GitHub #4](https://github.com/fefefefei/Gboard/issues/4)。后续状态、认领、评论和决定统一维护在 GitHub；以下保留迁移时正文。

# 细化触发规则与事件的生命周期和最小字段集

Type: grilling
Status: resolved

## Question

确定 Rule 与 Event 的触发周期、实例化、状态流转和数据边界。

## Answer

本票的生命周期访谈已完成。后续原型改变了部分界面和对象约束；本票只保留下列仍有效的结论。最终字段与跨文档冲突由 [10](./10-grill-domain-consistency.md) 收口，不能直接把早期字段表用作数据库 schema。

### 触发与实例化

- Rule 支持每日和每周指定星期，单条 Rule 绑定一个本地触发时刻；每月和自定义间隔不在本次范围内。
- 一次性日期与时间由 Ad-hoc Event 的可选 `dueAt`、`remindAt` 承载。Ad-hoc Event 创建后立即上板。
- Scheduled Event 在 Rule 触发时刻实例化，不设提前预告态。休眠或关闭期间错过触发，唤醒或启动后按原 `scheduledAt` 补实例化。
- 新周期生成独立 Scheduled Event，不覆盖尚未处理的旧实例。补生成的去重键、跨多日补齐范围与时间变更边界由 10 明确。

### 状态、快照与归档

- Event 具有 `open`、`completed`、`archived` 状态；Rule 具有 `active`、`archived` 状态。
- 未完成 Event 保留至用户完成或归档。Ad-hoc Event 以超过 `dueAt` 判定逾期；无 `dueAt` 时不按截止时间判逾期。Scheduled Event 的两种提醒状态对应的逾期时点仍有实现分歧，见 10。
- 编辑 Rule 时，已完成 Scheduled Event 保留历史快照；未完成实例同步标题、Tag、触发时间和通知状态，保留用户单独改写过的 `note`。
- 归档 Rule 停止未来触发和提醒，并连带归档其未完成 Scheduled Event；已完成历史快照保持不动。单条 Event 可独立归档。
- Archive Box 支持恢复与彻底清理。Rule 恢复时是否连带恢复实例、恢复已完成 Event 后的状态，以及永久删除的关联策略由 10 明确。
- 已完成记录与归档保留策略读取 [08](./08-grill-storage-config-architecture.md)；完成后的上板显示边界由 10 对齐词表与原型。

### 当前对象与界面约束

| 处理内容 | 读取位置 |
| --- | --- |
| Event、Rule、必选默认 Tag、各视角与组件命名 | [GLOSSARY.md](../../../GLOSSARY.md) |
| 完成、归档、撤销、备注编辑与固定窗口约束 | [CODING_STANDARDS.md](../../../CODING_STANDARDS.md) |
| 已确认的 Desktop Board 交互 | [05](./05-prototype-board-layouts-and-motion.md) |
| 两态通知、延后字段与休眠补提醒 | [07](./07-grill-reminder-and-alert-flow.md) |
| 数据库与偏好存储边界 | [ADR-0002](../../../docs/adr/0002-local-sqlite-and-native-prefs-without-tray.md) |

当前原型已移除独立 Reflection 入口和 Calendar View。Reflection 是否保留为领域字段尚未定案，见 10；非当日 Rule 的访问路径见 [06](./06-grill-zero-chrome-interactions.md)。Tag 删除后的关联处理须满足必选 Tag 约束，不能继续沿用早期的 `tagId = null`。

## Comments

- 2026-12-03：整理时保留已决生命周期，替换已失效的界面约定；字段收口与冲突明确转交 10。本次未重新做产品决策或修改原型。
