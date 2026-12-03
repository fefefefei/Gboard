> 迁移快照（2026-12-03）：当前票据为 [GitHub #10](https://github.com/fefefefei/Gboard/issues/10)。后续状态、认领、评论和决定统一维护在 GitHub；以下保留迁移时正文。

# 对齐生命周期、默认 Tag 与最终字段约束

Type: grilling
Status: open
Blocked by: 06, 07

## Question

[04](./04-grill-event-rule-lifecycle.md) 的访谈、[05](./05-prototype-board-layouts-and-motion.md) 的界面定版和 [07](./07-grill-reminder-and-alert-flow.md) 的提醒决定尚不能直接组成一致的数据规格。按以下证据逐项收口：

| 分歧或缺口 | 当前证据 | 需要明确的结果 |
| --- | --- | --- |
| 完成后是否保留在 Daily Rhythm | GLOSSARY 的 Daily Rhythm 仍写当日已完成项保留；04 早期决定与完成退场规范要求移出主列表；原型 `getBuckets` 同时收集当日完成项。 | Daily Rhythm 和 Completed View 的确切成员条件，以及完成后和跨日的变化。 |
| Scheduled Event 的逾期时点 | 07 的早期同步决定为 `alert` 到触发时点即逾期、`silent` 跨日逾期；原型 `isOverdue` 对所有 Scheduled Event 统一跨日处理。 | 两态通知是否影响逾期；同步词表、票据和原型。 |
| Reflection 字段 | 当前原型无独立 Reflection；08 仍把 `reflection` 写入存储决定。 | 仅移除入口还是同时移除字段；备注与历史数据怎样处理。 |
| 必选 Tag 的引用完整性 | 当前词表规定受保护默认 Tag；04、08 旧级联曾设 `tagId = null`，原型 `getTag` 回退到首个 Tag。 | 删除自定义 Tag 后关联对象的字段更新、默认 Tag 的稳定标识与历史快照策略。 |
| 通知状态字段 | 07 使用 `silent / alert`，原型保存值仍为 `silent / standard`。 | 最终枚举、默认值、手动通知开关与 `remindAt` 的合法组合。 |
| Rule 与实例的编辑范围 | 04 保留单次改写 note；原型使用 `noteCustomized`，编辑现有实例也会更新 Rule。 | 根据 06 的交互决定定义单次/系列修改范围与必需字段。 |
| 恢复与删除的关联关系 | 04 确认 Rule 归档连带未完成实例；原型恢复 Rule 仅改 Rule，恢复 Event 一律设 `open`。 | 恢复是否连带、原完成状态是否保留、永久删除 Rule/Tag 对历史实例的影响。 |
| 时间与幂等 | 04 要求错过触发补实例化，07 定义当日提醒窗口；原型使用模拟时间与种子数据。 | 关闭多日后的生成范围、唯一实例键、去重、时区/DST/改时钟、每周空选择与延后跨日行为。 |

## 完成条件

在 Answer 中给出一致的 Rule、Event、Tag 最终字段及合法状态组合，逐项消除上表分歧。将定义写回各自唯一来源，08 的存储描述同步引用当前模型；若变更已接受架构决定，明确修订相关 ADR。以正常、跨日、唤醒、编辑、归档及恢复场景核对规则，再更新地图。

## Comments

- 2026-12-03：由票据、词表、规范与源码静态比对发现。本票记录未决项，不将原型行为自动升级为产品决定。
