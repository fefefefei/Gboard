---
status: accepted
---

# 采用原生 AppKit 宿主与内置 WKWebView 承载视图层

本决策修订 [ADR-0001](./0001-native-swift-desktop-panel.md) 的前端视图层选型（保留其原生 `AppKit` 桌面层 `NSPanel` 宿主架构与 [ADR-0002](./0002-local-sqlite-and-native-prefs-without-tray.md) 的本地存储与零托盘生命周期边界）：Gboard 原生桌面端不再使用 `SwiftUI` 重写全套前端界面，而是由原生 `AppKit` 宿主嵌入 macOS 系统内置 `WKWebView` 直接承载已定版的 WebUI，通过离线 `WKURLSchemeHandler`（`gboard://`）加载打包资源，并通过 `WKScriptMessageHandler`（`GboardBridge`）与 Swift 领域引擎双向通信。

**v0.2 扩展与修订**：[ADR-0004](./0004-liquid-glass-shell-with-webui.md) 已接受原生 Liquid Glass 外壳与透明 WKWebView 的组合，保留本文的视图层架构。本文下述半透明外层底色仍描述 v0.1.1 已发布实现；v0.2 的材质分工以 ADR-0004 为准。此外，v0.2 将单体 WebUI 拆分为 ES Modules 后，浏览器预览改用本地轻量静态预览脚本（不再要求直接双击 `file://` 打开）。缩放热区最初采用 `10–12` pt 目标；2026-12-05 用户实机反馈侧边难以命中后，改为跟随可见玻璃边界，向内覆盖 `16` pt，向外延伸 `4` pt（限窗口范围内）。

## Considered Options

- **全量移植到 `SwiftUI`**：需要以 `SwiftUI` `Canvas` / `TimelineView` / 自定义路径动画重做粘液分裂（`.goo-fluid` 与滞回锁）、自制月历与 24 小时时刻选择器、`color-mix` 同步变色、物理铃铛及各处已打磨的微调间距（含 `518px` 默认窗口高度与三排对称排布），迁移工期长且难以保证视觉手感完全一致，之后还需长期双端同步维护原型与原生界面。
- **`Electron` / `Tauri`**：仍需深度桥接 macOS `NSPanel` 桌面层级、跨 Space 粘滞、`.nonactivatingPanel` 首次点击及 `UNUserNotificationCenter` 快捷动作，同时引入 Chromium 体积/内存开销或尚未配置的 `Rust`/`Cargo` 工具链。
- **原生 `AppKit` 宿主 + 系统内置 `WKWebView`（选定）**：桌面层级 `NSPanel`、全局快捷键、`UNUserNotificationCenter`、`GRDB.swift` SQLite WAL、`UserDefaults`、`DispatchWallTime` 与 `SMAppService.mainApp` 均由原生 Swift/AppKit 承担；视图层直接复用经 macOS Safari/WebKit 实机确认无渲染与滚动异常的定版 WebUI。

## Consequences

- 2026-12-05 用户再次反馈缩放热区过小。侧边主要区域的内侧命中范围扩大至 `24` pt；顶栏、底部控件附近和四角保留 `16` pt 内侧范围，外侧范围扩大至 `12` pt 并受窗口边界裁切。透明窗口四角继续遵守圆角边界。回归覆盖三档尺寸、前台与桌面态的八方向拖拽、侧边内侧 `22` pt、桌面态外侧 `8` pt 和光标反馈；实机拖拽验收门禁统一写入 `CODING_STANDARDS.md`。
- **单套前端代码即产品界面**：后续视觉、排布与弹簧动效迭代只需在 WebUI 资源内完成；通过极薄 `GboardBridge` 适配层（在原生宿主内走 `WKScriptMessageHandler`，在浏览器预览时自动回退至内存模拟存储与时间）保持零端口离线运行与随时可预览能力。**v0.2 修订**：WebUI 拆分为 ES Modules 与独立样式模块后，原生运行期继续零端口离线通过 `gboard://` 加载，浏览器预览改用仓库内本地轻量静态预览脚本，不再依赖双击 `file://` 直开。
- **需处理 WebKit 宿主的 7 个系统级接入细节**：
  1. 无边框透明 `NSPanel` 圆角裁切与 `.nonactivatingPanel` 首次点击直达交互校验；
  2. 顶栏空白区（排除可点击按钮与交互控件）按下时调用原生 `NSWindow.performDrag(with:)` 实现跨显示器拖拽；
  3. **App Settings** 录制全局快捷键时由 Swift 侧 `NSEvent.addLocalMonitorForEvents(matching: .keyDown)` 拦截组合键，避免网页事件被系统快捷键吞没；
  4. 依赖 WebUI `GboardBridge` 接收 Swift 下发的权威状态快照、午夜/唤醒刷新信号、系统外观变化与快捷录制结果，不再在原生端保留第二套 UI 状态机；
  5. 桌面层看板常被上层窗口遮挡，宿主创建 `WKWebView` 时关闭其窗口遮挡检测（私有 KVC 键 `windowOcclusionDetectionEnabled`），页面在遮挡期间保持可见，避免定时器因页面隐藏而节流；这项设置不作为透明闪烁的修复依据；
  6. 无边框面板的原生 `.resizable` 缩放带仅 2–4pt，四角几乎全落在 28pt 圆角的透明区内，边缘缩放难以命中；面板样式不再带 `.resizable`，由宿主接管八方向缩放。**v0.2 修订**：一个命中层统一解析四边直带与四角圆弧环带，不使用矩形角块。命中几何跟随玻璃内容层的当前缩放；2026-12-05 的回归测试表明，宽 `752` pt 的桌面态玻璃侧边已向内移动约 `15` pt，贴着未缩放窗口边框的 `11` pt 热区无法覆盖可见侧边。因此用可见边界内侧 `16` pt、外侧 `4` pt 代替最初的 `10–12` pt 目标，并保留顶栏按钮的命中区域；
  7. 原生模式保留 `--board` 的半透明背景，禁用整窗 CSS `backdrop-filter`，减少透明 `WKWebView` 的合成依赖；浏览器预览仍保留滤镜。像素对照曾记录滤镜开启时背景不透明度从 `219/255` 跳到 `255/255`，重复实验未稳定复现该跳变；2026-12-04 用户确认关闭滤镜后闪烁消失，并完成 v0.1.1 实机验收。
- **运行时资源占用权衡**：内置 `WKWebView` 会常驻独立 `WebContent` 渲染进程，常驻内存约 `80–150 MB`（低于 `Electron` 的 `300–500 MB`，高于纯 `SwiftUI` 的 `30–50 MB`），以换取零迁移视觉保真度与后续单源演进效率。
