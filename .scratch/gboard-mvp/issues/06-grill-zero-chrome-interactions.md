> 迁移快照（2026-12-03）：当前票据为 [GitHub #6](https://github.com/fefefefei/Gboard/issues/6)。后续状态、认领、评论和决定统一维护在 GitHub；以下保留迁移时正文。

# 拍板零开关直接操作交互与快捷键流转

Type: grilling
Status: open
Blocked by: 01, 04, 05

## 已确认范围

卡片聚焦、800ms 长按完成与归档、Completed View 撤销完成、统一 Event Editor 和顶栏入口行为已由 [05](./05-prototype-board-layouts-and-motion.md) 定版；按该票的上下文指针读取规范，不重新选择已确认的布局与手势。

应用取消菜单栏托盘；全局快捷键与 Spotlight / Raycast 单实例重开浮出方案读取 [ADR-0002](../../../docs/adr/0002-local-sqlite-and-native-prefs-without-tray.md)。

## Question

1. 全局呼出快捷键的默认组合是什么？冲突时怎样修改？再次按快捷键、失焦及 Esc 分别何时将 Desktop Board 退回桌面层？
2. 删除 Calendar View 后，尚未在当日生成 Event 的 Rule 从哪里查看、修改和归档？入口须满足 App Settings 仅承载应用配置的边界。
3. Event Editor 中有未保存修改时，点击原入口、切换视角或按 Esc 怎样处理？编辑 Scheduled Event 时，哪些修改作用于单次实例，哪些作用于 Rule？数据级联规则交由 [10](./10-grill-domain-consistency.md) 对齐。
4. 键盘焦点如何进入和退出编辑器、Tag Picker、Alert Switch、Perspective Dock 与 Focus Card？800ms 长按动作的键盘等价方式是什么？
5. Esc 如何依次收起内层控件、卡片聚焦、次级视角，再退回桌面层？哪些动作需要撤销，是否提供快捷键撤销？

## 完成条件

在 Answer 中写明剩余交互决定，并通过对应路径验证。同步受影响的词表、规范和原型；原生窗口行为须另标实机待验，不能用浏览器演示代替。完成后改为 `resolved` 并更新地图。

## Comments

- 2026-12-03：依赖 01、04、05 均已解决，本票可认领。旧题中的菜单栏、Reflection、Calendar View 和单击完成已由后续决定替代。
