---
status: accepted
---

# 采用原生 AppKit 宿主与内置 WKWebView 承载视图层

本决策修订 [ADR-0001](./0001-native-swift-desktop-panel.md) 的前端视图层选型（保留其原生 `AppKit` 桌面层 `NSPanel` 宿主架构与 [ADR-0002](./0002-local-sqlite-and-native-prefs-without-tray.md) 的本地存储与零托盘生命周期边界）：Gboard 原生桌面端不再使用 `SwiftUI` 重写全套前端界面，而是由原生 `AppKit` 宿主嵌入 macOS 系统内置 `WKWebView` 直接承载已定版的 WebUI，通过离线 `WKURLSchemeHandler`（`gboard://`）加载打包资源，并通过 `WKScriptMessageHandler`（`GboardBridge`）与 Swift 领域引擎双向通信。

## Considered Options

- **全量移植到 `SwiftUI`**：需要以 `SwiftUI` `Canvas` / `TimelineView` / 自定义路径动画重做粘液分裂（`.goo-fluid` 与滞回锁）、自制月历与 24 小时时刻选择器、`color-mix` 同步变色、物理铃铛及各处已打磨的微调间距（含 `518px` 默认窗口高度与三排对称排布），迁移工期长且难以保证视觉手感完全一致，之后还需长期双端同步维护原型与原生界面。
- **`Electron` / `Tauri`**：仍需深度桥接 macOS `NSPanel` 桌面层级、跨 Space 粘滞、`.nonactivatingPanel` 首次点击及 `UNUserNotificationCenter` 快捷动作，同时引入 Chromium 体积/内存开销或尚未配置的 `Rust`/`Cargo` 工具链。
- **原生 `AppKit` 宿主 + 系统内置 `WKWebView`（选定）**：桌面层级 `NSPanel`、全局快捷键、`UNUserNotificationCenter`、`GRDB.swift` SQLite WAL、`UserDefaults`、`DispatchWallTime` 与 `SMAppService.mainApp` 均由原生 Swift/AppKit 承担；视图层直接复用经 macOS Safari/WebKit 实机确认无渲染与滚动异常的定版 WebUI。

## Consequences

- **单套前端代码即产品界面**：后续视觉、排布与弹簧动效迭代只需在 WebUI 资源内完成；通过极薄 `GboardBridge` 适配层（在原生宿主内走 `WKScriptMessageHandler`，在浏览器直接打开预览时自动回退至内存模拟存储与时间）保持零端口离线运行与随时可预览能力。
- **需处理 WebKit 宿主的 4 个系统级接入细节**：
  1. 无边框透明 `NSPanel` 圆角裁切与 `.nonactivatingPanel` 首次点击直达交互校验；
  2. 顶栏空白区（排除可点击按钮与交互控件）按下时调用原生 `NSWindow.performDrag(with:)` 实现跨显示器拖拽；
  3. **App Settings** 录制全局快捷键时由 Swift 侧 `NSEvent.addLocalMonitorForEvents(matching: .keyDown)` 拦截组合键，避免网页事件被系统快捷键吞没；
  4. 依赖 WebUI `GboardBridge` 接收 Swift 下发的权威状态快照、午夜/唤醒刷新信号、系统外观变化与快捷录制结果，不再在原生端保留第二套 UI 状态机。
- **运行时资源占用权衡**：内置 `WKWebView` 会常驻独立 `WebContent` 渲染进程，常驻内存约 `80–150 MB`（低于 `Electron` 的 `300–500 MB`，高于纯 `SwiftUI` 的 `30–50 MB`），以换取零迁移视觉保真度与后续单源演进效率。
