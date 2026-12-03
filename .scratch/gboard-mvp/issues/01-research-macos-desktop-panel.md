> 迁移快照（2026-12-03）：当前票据为 [GitHub #1](https://github.com/fefefefei/Gboard/issues/1)。后续状态、认领、评论和决定统一维护在 GitHub；以下保留迁移时正文。

# 调研 macOS 桌面层常驻面板与全局呼出机制

Type: research
Status: resolved

## 当前适用范围

本票记录原生窗口与快捷键的技术调研，未完成原生应用实机验收。文中的菜单栏入口已由 [ADR-0002](../../../docs/adr/0002-local-sqlite-and-native-prefs-without-tray.md) 取消；当前呼出与退回的产品行为由 [06](./06-grill-zero-chrome-interactions.md) 收口。

## Question

调研在 `macOS 27.2.1` + `SwiftUI`/`AppKit` 下实现常驻桌面图标层的交互式 **Desktop Board**（`NSPanel` / `NSWindow.Level`）的一手 API 与限制：
1. 跨 Space 粘滞（`NSWindow.CollectionBehavior`），确保所有虚拟桌面可见且不出现在 `Cmd+Tab`、Mission Control 窗口平铺或 Dock 中；
2. 应对 macOS “点击壁纸显示桌面”及 Stage Manager 时保持面板可见、不被异常隐藏或压低的窗口层级与行为组合；
3. 桌面层状态下的鼠标点击、悬停（`NSTrackingArea` / SwiftUI `.onHover`）与文本输入焦点获取机制（`nonactivatingPanel` 与 `canBecomeKey` 的取舍）；
4. 通过全局快捷键或菜单栏一键将 **Desktop Board** 浮升到最顶层交互、并在失焦或按 `Esc` 后退回桌面层的一手方案（包含是否需要辅助功能权限，以及 `Carbon` `RegisterEventHotKey` 等免权限方案在当前 macOS SDK 中的可用性）。

## Answer

1. **跨 Space 粘滞与隐藏进程身份**：App 使用 `NSApp.setActivationPolicy(.accessory)`（对应 `Info.plist` `LSUIElement = YES`）以彻底从 Dock 与 `Cmd+Tab` 隐藏；**Desktop Board** 的 `NSPanel` 设置 `collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle, .fullScreenAuxiliary, .fullScreenDisallowsTiling, .canJoinAllApplications]`。
2. **保活桌面层（点击壁纸显示桌面 & Stage Manager）**：将 `panel.level` 设为 `NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.desktopIconWindow)) + 1)`，同时**必须**显式设置 `.stationary`（否则非 `.normal` 层级默认 `.transient` 会被 Exposé 隐藏）、`.canJoinAllApplications`、`panel.hidesOnDeactivate = false`（`NSPanel` 默认为 `true`）与 `panel.canHide = false`。
3. **点击、悬停与文本焦点**：使用 `.nonactivatingPanel` + `canBecomeKey = true` + `canBecomeMain = false` + `becomesKeyOnlyIfNeeded = true`，实现“点击按钮不抢前台 App 焦点、仅点击输入框按需获取 Key”；在自定义 `NSHostingView` 中覆写 `acceptsFirstMouse(for:) -> true` 实现首次点击直达，并用 `NSTrackingArea`（`.activeAlways`）替代非激活态不可靠的 SwiftUI `.onHover`。
4. **免权限全局呼出与退回**：当前 `macOS 27.2` SDK 中 Carbon `RegisterEventHotKey` 仍可用且无弃用标记，**无需辅助功能权限且兼容 App Sandbox**（相比 `NSEvent.addGlobalMonitorForEvents` 键盘监听与 `CGEvent.tapCreate` 均需辅助功能权限），配合 `NSStatusItem` 菜单栏入口可将面板 `level` 升至 `.floating` 并 `makeKeyAndOrderFront(nil)`；监听 `NSWindow.didResignKeyNotification` 与 `Esc` 本地按键监控即可退回桌面图标层。

详细技术分析与一手 SDK/文档出处见：[macos-desktop-panel.md](../research/macos-desktop-panel.md)。
