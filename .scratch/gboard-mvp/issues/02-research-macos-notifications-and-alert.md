> 迁移快照（2026-12-03）：当前票据为 [GitHub #2](https://github.com/fefefefei/Gboard/issues/2)。后续状态、认领、评论和决定统一维护在 GitHub；以下保留迁移时正文。

# 调研 macOS 系统提醒权限与强浮层唤醒机制

Type: research
Status: resolved

## 当前适用范围

本票记录通知 API、签名与休眠调度的技术调研，未完成原生应用实机验收。当前产品提醒方案以 [07](./07-grill-reminder-and-alert-flow.md) 为准：旧文中的 Critical Alert、循环播音和多档提醒不再是实施要求；本地稳定签名与安装方案读取 [ADR-0002](../../../docs/adr/0002-local-sqlite-and-native-prefs-without-tray.md)。

## Question

调研本地构建的 macOS `.app` 使用 `UNUserNotificationCenter` 发送定时提醒（含 `timeSensitive` 打断级别、自定义声音、通知内“完成/延后” `UNNotificationAction`）的一手约束：
1. 本地运行 `.app`（Xcode 调试或 `SwiftPM` 打包自签名）启用 `UNUserNotificationCenter` 所需的最小 Bundle Identifier、签名与 Entitlements（如 Time Sensitive Notifications）要求；
2. 系统通知与系统专注模式（Focus Mode）及通知中心静默策略的交互边界；
3. Mac 合盖休眠或唤醒后，基于时间触发器（`UNCalendarNotificationTrigger`）与本地定时器在跨过触发时间点时的补发与可靠性机制；
4. 在关键事件（如吃药）触发时，叠加应用内置不自动消失顶层 `NSPanel`（**Critical Alert**）与声音/视觉提醒的最佳原生实现模式。

## Answer

1. **Bundle、签名与 Entitlements**：`UNUserNotificationCenter` 必须运行在包含有效 `CFBundleIdentifier` 的标准 `.app` Bundle 内，整包 Ad-hoc 签名（`codesign --force --deep --sign -`）即可启用常规本地通知与动作按钮；但 `com.apple.developer.usernotifications.time-sensitive` 属于受限 Entitlement，需要付费 Apple Developer Program 的显式 App ID、Provisioning Profile 与证书签名，Ad-hoc 或免费 Personal Team 无法启用，`critical-alerts` 还需 Apple 专项审批。
2. **Focus 与静默边界**：`.active` 通知在 Focus 下静默入列表；`.timeSensitive` 可突破 Focus 但受用户系统开关（`timeSensitiveSetting`）裁决；横幅自动消失与否由系统设置 `UNAlertStyle` 决定且不可编程强制；自定义声音须 `< 30s`（`.caf`/`.aiff`/`.wav`），且 App 在前台时须在 `willPresent` 显式返回 `[.banner, .list, .sound]`。
3. **休眠补发与定时可靠性**：Mac 合盖深睡时 `UNCalendarNotificationTrigger` 不会唤醒机器，而在唤醒后由系统补发（每个 App 上限 64 条 pending 请求）；`DispatchTime` 在睡眠期间停表而 `DispatchWallTime` 持续走时。应采用“持久化目标时间戳 + `DispatchWallTime` + 监听 `NSWorkspace.didWakeNotification` / `screensDidWakeNotification` / `NSSystemClockDidChange` / `NSCalendarDayChanged` 重算补发”架构。
4. **Critical Alert 强浮层实现**：独立于 **Desktop Board** 构建 `NSPanel`（`.nonactivatingPanel`、`isFloatingPanel = true`、`becomesKeyOnlyIfNeeded = true`、`hidesOnDeactivate = false`、`canHide = false`、`level = .statusBar`、`collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]`），用 `orderFrontRegardless()` 置顶显示并禁止点击外部自动关闭，同时配合 `AVAudioPlayer` / `NSSound` 循环播音与 `NSApp.requestUserAttention(.criticalRequest)` 形成闭环。

详见完整调研报告：[macos-notifications-and-alert.md](../research/macos-notifications-and-alert.md)。
