> 迁移快照（2026-12-03）：当前票据为 [GitHub #11](https://github.com/fefefefei/Gboard/issues/11)。后续状态、认领、评论和决定统一维护在 GitHub；以下保留迁移时正文。

# 确定显示器位置记忆与外观策略

Type: grilling
Status: open
Blocked by: 01, 05

## Question

原地图的显示器与壁纸策略尚未分票。基于 [01](./01-research-macos-desktop-panel.md)、[05](./05-prototype-board-layouts-and-motion.md) 和 [ADR-0002](../../../docs/adr/0002-local-sqlite-and-native-prefs-without-tray.md) 明确：

1. Desktop Board 固定在哪个显示器、哪个锚点？全局呼出是否跟随当前活动屏幕？Dynamic Island 的目标屏幕怎样选择？
2. 外接屏断开、重连、缩放分辨率变化或可用显示区域变化时，怎样保持窗口可见并恢复位置？位置按显示器记忆还是共用一个偏好？
3. 首版采用系统/手动深浅外观，还是纳入壁纸明暗自动适应？若纳入自动适应，采样、权限和回退边界是什么？
4. 固定窗口在较小可用区域的尺寸策略是什么？原型的两种预览尺寸与原生单窗口固定尺寸之间怎样对应？

## 完成条件

在 Answer 中确定首版策略、UserDefaults 偏好边界和显示器验收场景。超出首版的能力明确列入 Out of scope。同步 App Settings 与窗口实现指针；需要技术实验时单独标记证据和实机待验范围。
