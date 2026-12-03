> 迁移快照（2026-12-03）：当前票据为 [GitHub #5](https://github.com/fefefefei/Gboard/issues/5)。后续状态、认领、评论和决定统一维护在 GitHub；以下保留迁移时正文。

# Desktop Board 交互原型阶段定版

Type: prototype
Status: resolved
Blocked by: 03, 04

## Question

确定 Desktop Board 的布局、视角切换、卡片操作与编辑交互，为后续原生实现提供可点击的设计基准。

## Answer

2026-12-03，用户确认当前 Desktop Board 交互原型阶段定版。

定版产物：[board-layouts-prototype.html](../prototype/board-layouts-prototype.html)。运行本地预览服务后，在 [Gboard 原型](http://127.0.0.1:4173/board-layouts-prototype.html) 查看。

### 上下文指针

| 读取条件 | 唯一来源 |
| --- | --- |
| 确认视角、领域对象、组件职责与命名时，读取相应词条。 | [GLOSSARY.md](../../../GLOSSARY.md) |
| 实现或验收窗口边界、左右布局、景深聚焦、渐变蒙布、双向动效与分段控件时，读取第 1–5 节；处理完成、归档或永久清理时，读取第 6 节；处理备注时，读取第 7 节。 | [CODING_STANDARDS.md](../../../CODING_STANDARDS.md) |
| 调整弹簧、左右内容切换时序或移植原生动画时，读取本地交互参数第 5 节及 SwiftUI 映射章节。 | [designbookmark-motion-tokens.md](../research/designbookmark-motion-tokens.md) |
| 进入原生窗口实现时，读取桌面面板选型；涉及存储、偏好或应用级入口时，读取本地架构决策。 | [ADR-0001](../../../docs/adr/0001-native-swift-desktop-panel.md)、[ADR-0002](../../../docs/adr/0002-local-sqlite-and-native-prefs-without-tray.md) |

### 本票补充的交互约定

- 详细内容区的栏题与卡片左边缘对齐。
- 各事件视角共用卡片聚焦与操作显现组件。点击卡片显现操作，点击同一卡片、点击空白或按 Esc 收起；切换卡片时转移聚焦。记录视角的操作尺寸与 Overview 一致。
- Event Editor 右上角为日历与保存按钮；编辑已有对象时，归档入口位于编辑内容底部。

其余布局、动作语义、视觉约束、Tag Picker、时间与通知设置、Markdown 备注及动效参数均由上表对应来源定义。

### 验收边界与后续入口

阶段定版覆盖当前 Desktop Board 的布局与交互方案。已完成脚本语法与零注释检查，以及浏览器中的视角切换、卡片操作显现、恢复补位、提醒状态切换与回填、归档轻点取消及长按确认检查；这些记录不等同于对所有视口、外观、慢放和减弱动效组合的完整回归。原生实现的验收按 CODING_STANDARDS 的核验门禁执行。

- 设计全局呼出、键盘流转与原型尚未覆盖的直接操作路径时，进入 [06：交互与快捷键](./06-grill-zero-chrome-interactions.md)。
- 验证 Dynamic Island 提醒动作、延后交互与队列时，进入 [07：提醒闭环](./07-grill-reminder-and-alert-flow.md)。
- 设计自然语言输入、可调用动作与模型接入时，进入 [09：Dynamic Island 与 LLM](./09-grill-dynamic-island-llm.md)。

## Comments

- 2026-12-03：两份旧 handoff 已原样保存到 [交接索引](../handoff/README.md)，其待实施清单和旧 claimed 状态已被本票阶段定版替代。Dynamic Island 的延后与队列仍由 07 承接；领域冲突由 [10](./10-grill-domain-consistency.md) 收口。
