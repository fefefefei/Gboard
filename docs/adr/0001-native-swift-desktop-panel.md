---
status: partially superseded by ADR-0002, ADR-0003
---

# 采用原生 Swift 与桌面层常驻面板承载个人看板

**现行适用范围**：本决策只保留桌面层 `NSPanel` 架构，即原生 `Swift` + `AppKit` 独立 `.app`、固定于桌面图标层的交互式 `NSPanel`，以及按全局快捷键临时呼出顶层。原决策中的 `SwiftUI` 视图层已由 [ADR-0003](./0003-appkit-host-with-wkwebview-ui.md) 修订为原生 `AppKit` 宿主内置 `WKWebView` 承载 WebUI；原决策中的菜单栏呼出入口已由 [ADR-0002](./0002-local-sqlite-and-native-prefs-without-tray.md) 取消。下文保留决策当时的备选对比与后果记录。

Gboard 需要在 macOS 桌面层实现实时关注、零开关直接操作、物理弹簧动效以及可控系统提醒，因此决定采用原生 `Swift` 构建独立 `.app`，以固定在桌面图标层的交互式 `NSPanel` 常驻运行，并可按全局快捷键临时呼出顶层，而不采用 macOS `WidgetKit` 或 `Electron`/`Tauri`。

## Considered Options

- **macOS 原生 `WidgetKit` 小组件**：采用静态时间线快照渲染，禁止连续自定义弹簧动画与悬停/拖拽等复杂直接操作，且后台刷新频率受系统配额限制，无法满足实时性与动效手感需求。
- **跨平台桌面框架（`Electron` / `Tauri`）**：`Electron` 常驻内存开销大且仍需原生桥接桌面窗口层级；本机未配置 `Rust`/`Cargo` 工具链，且涉及跨 Space 粘滞、`NSPanel` 层级切换、`UNUserNotificationCenter` 快捷动作及 120Hz 物理弹簧动效时仍需深度依赖 `AppKit` 原生接口。

## Consequences

- 必须处理 macOS 桌面层级窗口的平台特性（多 Space 粘滞、“点击壁纸显示桌面”时的可见性保持、Mission Control 与 Stage Manager 行为以及鼠标事件穿透/接收控制）。
- 启用 `UNUserNotificationCenter` 定时通知与交互按钮要求产物以标准 `.app` Bundle 形态运行并具备有效的本地 Bundle Identifier 与自签名配置。
- 菜单栏零托盘收口见 [ADR-0002](./0002-local-sqlite-and-native-prefs-without-tray.md)；视图渲染层已于 [ADR-0003](./0003-appkit-host-with-wkwebview-ui.md) 修订为由原生 `AppKit` 宿主嵌入 macOS 内置 `WKWebView` 承载，不再使用 `SwiftUI` 重写界面。
