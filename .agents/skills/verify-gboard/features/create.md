# 新建临时轻量事件

用户从今日添加一条没有排期的事件，保存后可在今日待办中看到它。

## Sub-features

- create.once — 使用默认 Tag 新建并保存一次。

## How to get to it (user POV)

在「今日」点击顶栏加号「新建事件」。

## Driving it with Computer Use

Preconditions: 空库，今日待办为空。按技能设置 B、RUN 和 db。

- **起点。** 读树确认有「今日待办」且没有卡片，执行 `await hit('新建事件')`。
- **输入。** 执行 `await hit('标题')`、`await app.typeText('Verify-01')`，读回 `textfield 标题 = Verify-01`。确认默认 Tag 已选，循环计划和排期关闭，「提醒」不可用。保存前查询 events 应为 0，存入 pre-save.txt。
- **保存。** 执行 `await hit('保存')`。今日待办显示带「完成打卡」「归档」「编辑」的卡片。保存 saved 截图及 saved.txt，必须恰有一行，标题 Verify-01、类型 adhoc、状态 open。

在 Web Preview 里走同一路径只能证明卡片出现在列表：预览是种子数据，没有空库，也不落 SQLite。

## Gotchas

标题为空时点「保存」只显示「请输入标题」，不落库。`setValue` 写不进标题栏，点中后用 `typeText`。编辑器里的标题只证明草稿存在。默认 Tag 缺失或空库已有事件都应记录为前置条件失败。
