# Gboard 功能地图

原生实例按 [verify-gboard](../SKILL.md) 启动空库，确认「今日」已选中，默认 Tag 可用。Dev Preview 的 Web Preview 自带种子数据，没有空库，也没有 SQLite。每轮只操作 RUN 内的原生窗口或本轮服务。按地图通过界面创建前置数据。不同路径需要独立初始状态时重新启动。

| 功能 | 入口与验证目标 |
| --- | --- |
| [新建临时轻量事件](create.md) | 今日 → 新建事件 → 保存，核对列表与 SQLite |
| [聚焦展开卡](focus.md) | 今日待办 → 卡片，切换焦点、长按打卡、撤销完成；React 切片对照 |
| [视角切换坞](dock.md) | 今日、计划、归档，往返与中断 |
| [排期与提醒控制](schedule.md) | 新建事件或编辑 → 排期、提醒、循环计划 |
| [应用设置](settings.md) | 设置 → 外观，入口关闭与 Esc 关闭 |
| [Dev Preview](preview.md) | 根入口 → Web Preview 与 Component Workbench：切换、直达、逐项加载、控制台、热更新 |

地图按用户路径维护。先列出受影响的入口，逐项记录操作、结果、存储或系统副作用、证据位置及未覆盖原因。不能用一个入口的结果替代另一个。新增路径使用相同结构：概述、Sub-features、How to get to it、Driving it、Gotchas。每次更新用真实窗口或本轮服务复核名称与前置条件。
