> 迁移快照（2026-12-03）：当前票据为 [GitHub #9](https://github.com/fefefefei/Gboard/issues/9)。后续状态、认领、评论和决定统一维护在 GitHub；以下保留迁移时正文。

# 设计 Dynamic Island 接入 LLM 的自然语言操控与组件协议

Type: grilling
Status: open
Blocked by: 06, 07

## Question

基于 [拍板零开关直接操作交互与快捷键流转](./06-grill-zero-chrome-interactions.md) 与 [设计吃药级系统提醒与强浮层推迟闭环](./07-grill-reminder-and-alert-flow.md)，拍板 **Dynamic Island** 扩展接入 LLM 实现自然语言管理日程与操控软件组件的完整边界：
1. **唤出与输入模式**：如何唤出 **Dynamic Island** 进入自然语言指令态（全局快捷键 / 点击灵动岛展开、语音输入 vs 文字输入），以及与正在展示的提醒通知如何共存或切换；
2. **可操控能力集与安全边界**：LLM 可调用的领域动作范围（创建/修改/归档/完成 **Rule** 与 **Event**、延后提醒、切换 **Desktop Board** 视角等）以及不可逆动作的二次确认机制；
3. **模型接入与隐私边界**：本地模型 vs 外部 API 配置方式、纯本地单机前提下的隐私控制，以及网络不可用时的降级表现；
4. **MVP 切片**：明确哪些 **Dynamic Island** 状态机与命令协议需在 MVP 首版预留，哪些能力放至二期实现。
