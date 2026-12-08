# macOS 桌面层常驻面板与全局呼出机制调研

> **资料状态**：2026-12-03 的历史调研，对应 [GitHub #1](https://github.com/fefefefei/Gboard/issues/1)。鼠标事件与宿主行为的结论仍适用于现行的 `AppKit` + `WKWebView` 宿主；窗口层级与集合行为已按实机验收调整为 `desktopIcon + 3` 与 `.transient`（见 [ADR-0004](../adr/0004-liquid-glass-shell-with-webui.md)）；文中的 `SwiftUI` / `NSHostingView` 与菜单栏呼出部分已被 [ADR-0003](../adr/0003-appkit-host-with-wkwebview-ui.md) 和 [ADR-0002](../adr/0002-local-sqlite-and-native-prefs-without-tray.md) 取代。

- **调研环境**：`macOS 27.2.1`（Build `26B131`）、CommandLineTools SDK `MacOSX.sdk` (`27.2`)
- **适用范围**：基于 `Swift` + `AppKit`（`NSPanel`）承载 `SwiftUI`（`NSHostingView`）实现常驻桌面图标层的 **Desktop Board**（参见 `GLOSSARY.md` 与 `docs/adr/0001-native-swift-desktop-panel.md`）

---

## 核心结论总览

| 维度 | 推荐原生方案 | 关键前提与边界 |
| :--- | :--- | :--- |
| 1. 跨 Space 粘滞与隐藏 App 身份 | `NSApp.setActivationPolicy(.accessory)`（或 `Info.plist` `LSUIElement = YES`）+ `collectionBehavior` 组合 `[.canJoinAllSpaces, .stationary, .ignoresCycle, .fullScreenAuxiliary, .fullScreenDisallowsTiling, .canJoinAllApplications]` | `NSWindow.CollectionBehavior` 中多组标志互斥；必须使用 `.accessory` 才可从 Dock 与 `Cmd+Tab` 彻底隐藏 |
| 2. 点击壁纸显示桌面 & Stage Manager 保活 | **Desktop Board** 窗口层级设为 `NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.desktopIconWindow)) + 1)`，配合 `.stationary` + `.canJoinAllApplications` + `hidesOnDeactivate = false` + `canHide = false` | `NSPanel` 默认 `hidesOnDeactivate = YES`，非正常层级默认 `Transient`（会被 Exposé 隐藏）；二者未显式覆盖必然导致面板消失 |
| 3. 桌面层点击、悬停与文本输入焦点 | `.nonactivatingPanel` + `canBecomeKey = true` + `canBecomeMain = false` + `becomesKeyOnlyIfNeeded = true`；自定义 `NSHostingView` 覆写 `acceptsFirstMouse(for:) -> true` 与 `NSTrackingArea(.activeAlways)` | 非激活态下 SwiftUI 原生 `.onHover` 不可靠；`becomesKeyOnlyIfNeeded` 依赖子视图 `needsPanelToBecomeKey` |
| 4. 全局快捷键浮升与 `Esc`/失焦退回 | `NSStatusBar` 菜单栏图标 + Carbon `RegisterEventHotKey`（免辅助功能权限，支持 App Sandbox）呼出至 `.floating` 并 `makeKeyAndOrderFront`；通过 `didResignKeyNotification` 与 `Esc` 本地监听退回桌面层 | macOS 27.2 SDK 中 `RegisterEventHotKey` 仍可用且无弃用标记；`NSEvent.addGlobalMonitorForEvents` 监听键盘与 `CGEvent.tapCreate` 均需辅助功能权限 |

---

## 1. 跨 Space 粘滞与不出现在 `Cmd+Tab` / Mission Control / Dock

### 1.1 应用进程身份：脱离 Dock 与 `Cmd+Tab` 切换器

**结论**：将应用激活策略设为 `.accessory`（对应 `Info.plist` 中 `LSUIElement = YES`）。

- **SDK 依据**：`/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk/System/Library/Frameworks/AppKit.framework/Headers/NSRunningApplication.h`（L34–L43）与 `NSApplication.h`（L301–L306）：
  - `NSApplicationActivationPolicyAccessory` 注释明确说明：*“The application does not appear in the Dock and does not have a menu bar, but it may be activated programmatically or by clicking on one of its windows. This corresponds to `LSUIElement=1` in the `Info.plist`.”*
  - 运行时可通过 `NSApp.setActivationPolicy(.accessory)` 设置；与 `.prohibited`（`LSBackgroundOnly=1`，完全禁止创建窗口和激活）不同，`.accessory` 允许创建交互窗口并保有菜单栏状态项（`NSStatusItem`），同时不出现在 Dock 与 `Cmd+Tab` 应用切换器中。
- **官方参考**：[NSApplication.ActivationPolicy](https://developer.apple.com/documentation/appkit/nsapplication/activationpolicy-swift.enum)

### 1.2 窗口集合行为（`NSWindow.CollectionBehavior`）

**结论**：为 **Desktop Board** 的 `NSPanel` 配置如下组合（已通过 `macOS 27.2` SDK `swiftc -typecheck` 验证）：

```swift
panel.collectionBehavior = [
    .canJoinAllSpaces,          // 所有虚拟桌面（Spaces）均可见
    .stationary,                // 不受 Mission Control / Exposé 平铺或隐藏影响
    .ignoresCycle,              // 不参与 Cmd+` 窗口循环
    .fullScreenAuxiliary,       // 浮升时可显示于全屏 App 所在的 Space 上方
    .fullScreenDisallowsTiling, // 禁止参与全屏 Split View 平铺
    .canJoinAllApplications     // macOS 13+：可加入所有应用的窗口集与 Stage Manager
]
```

**SDK 逐项依据**（`NSWindow.h` L92–L150）：

1. **Spaces 互斥组**（只能选其一）：`NSWindowCollectionBehaviorCanJoinAllSpaces`（`1 << 0`）使窗口出现在所有虚拟桌面中，而非仅绑定单个 Space。
2. **Exposé / Mission Control 互斥组**（只能选其一）：
   - `NSWindowCollectionBehaviorManaged`（`1 << 2`）：`windowLevel == NSNormalWindowLevel` 时的默认行为，会参与 Spaces 与 Exposé 平铺。
   - `NSWindowCollectionBehaviorTransient`（`1 << 3`）：**`windowLevel != NSNormalWindowLevel` 时的默认行为**，在 Exposé / Mission Control 中会被**隐藏**。
   - `NSWindowCollectionBehaviorStationary`（`1 << 4`）：*“Unaffected by exposé. Stays visible and stationary, like desktop window.”* —— 不受 Mission Control 窗口平铺与隐藏影响，像桌面背景窗口一样保持原位可见。
3. **窗口循环互斥组**（只能选其一）：`NSWindowCollectionBehaviorIgnoresCycle`（`1 << 6`），排除出同应用窗口循环（`Cmd+``）。
4. **全屏互斥组**（只能选其一）：`NSWindowCollectionBehaviorFullScreenAuxiliary`（`1 << 8`）。在桌面层时该窗口位于全屏窗口下方；当用户通过快捷键将其浮升至顶层时，仍可在全屏 Space 中同屏展示，而不会强行跳回桌面 Space。
5. **全屏平铺互斥组**（不可同时指定两者，否则触发断言，`NSWindow.h` L121）：`NSWindowCollectionBehaviorFullScreenDisallowsTiling`（`1 << 12`）。
6. **应用集 / Stage Manager 互斥组（macOS 13.0+）**（只能选其一，`NSWindow.h` L94–L98、L147–L149）：`NSWindowCollectionBehaviorCanJoinAllApplications`（`1 << 18`），*“Marks a window as able to join all applications, allowing it to join other apps' sets and full screen spaces when eligible.”*

- **官方参考**：[NSWindow.CollectionBehavior](https://developer.apple.com/documentation/appkit/nswindow/collectionbehavior-swift.struct)

---

## 2. 应对“点击壁纸显示桌面”与 Stage Manager 的可见性保持

### 2.1 窗口层级（`NSWindow.Level` / `CGWindowLevelForKey`）选择

**结论**：使用 `CGWindowLevelForKey(.desktopIconWindow) + 1`（动态查询，切勿硬编码整数）。

- **SDK 依据**（`/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk/System/Library/Frameworks/CoreGraphics.framework/Headers/CGWindowLevel.h` L12–L81）：
  - `kCGDesktopWindowLevel = kCGMinimumWindowLevel + 20`（`-2147483623`）：壁纸/桌面底层。
  - `kCGDesktopIconWindowLevel = kCGDesktopWindowLevel + 20`（`-2147483603`）：Finder 桌面图标层。
  - `kCGBackstopMenuLevel = -20`、`kCGNormalWindowLevel = 0`、`kCGFloatingWindowLevel = 3`。
  - `CGWindowLevel.h` 明确注释：应通过 `CGWindowLevelForKey(_:)` 查询层级值，以便系统未来调整层级值时保持二进制兼容（`L17–L20`）。
- **层级定位分析**：
  - 若设在 `desktopWindow` 或 `desktopWindow - 1`：会被 Finder 壁纸遮挡或与壁纸点击区域竞争，导致 **Desktop Board** 不可见或无法稳定接收点击。
  - 若设在 `CGWindowLevelForKey(.desktopIconWindow)` 或 `+ 1`：它严格低于 `kCGNormalWindowLevel`（`0`），所有常规应用窗口均自然覆盖在它上方；同时位于 Finder 壁纸与桌面图标之上，鼠标点击 **Desktop Board** 区域时由面板自身命中，不会穿透触发 Finder 的“点击壁纸显示桌面”。
- **官方参考**：[CGWindowLevelForKey(_:)](https://developer.apple.com/documentation/coregraphics/cgwindowlevelforkey(_:))

### 2.2 防止在“点击壁纸显示桌面”与 Stage Manager 中异常消失的完整组合

macOS Sonoma（14）起默认开启“点击壁纸显示桌面”（*Always* 或 *Only in Stage Manager*），且 Stage Manager 会把非当前应用组的普通窗口收折至侧边栏。**Desktop Board** 必须同时满足以下四个条件才不会被系统隐藏或收折：

| 属性 | 必须值 | 缺省风险（为何必须显式设置） | 一手来源 |
| :--- | :--- | :--- | :--- |
| `level` | `NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.desktopIconWindow)) + 1)` | 默认 `.normal`（`0`）会被 Stage Manager 编组收折，且在“点击壁纸显示桌面”时随普通窗口一起滑出屏幕 | `CGWindowLevel.h` L41, L52, L65 |
| `collectionBehavior` | 包含 `.stationary` 与 `.canJoinAllApplications` | `level != .normal` 时默认是 `.transient`，Exposé / 显示桌面会直接隐藏窗口；缺少 `.canJoinAllApplications` 在 Stage Manager 切换窗口组时易受归组逻辑干扰 | `NSWindow.h` L98, L104–L108, L135, L149 |
| `hidesOnDeactivate` | `false` | **`NSPanel` 默认 `hidesOnDeactivate = YES`**（区别于普通 `NSWindow` 的 `NO`），导致面板在主应用失活后立即消失 | `NSWindow.h` L416；AppKit `NSPanel` 文档 |
| `canHide` | `false` | 默认为 `YES`，用户触发“隐藏其他应用”（`Cmd+Opt+H`）或 `NSApp.hide(_:)` 时会把看板一并隐藏 | `NSWindow.h` L419 |

> **工程边界提示**：Apple 并未向第三方应用公开类似 macOS 原生桌面 Widget（系统守护进程托管）的专用 `NSWindow` 扩展槽位；上述 `CGWindowLevelForKey(.desktopIconWindow) + 1` + `.stationary` + `.canJoinAllApplications` + `hidesOnDeactivate = false` + `canHide = false` 是 AppKit 公开 API 下的标准上限方案。若用户关闭透明/击穿控制或拖拽移动窗口，应保持 `isMovable = false` / `isMovableByWindowBackground = false`（`NSWindow.h` L412–L414），防止桌面看板被意外拖离或触发桌面系统手势。

---

## 3. 桌面层状态下的鼠标点击、悬停与文本输入焦点获取

### 3.1 悬停（Hover）：`NSTrackingArea(.activeAlways)` 替代 SwiftUI `.onHover`

**结论**：桌面层面板绝大多数时间处于非激活/非 Key 状态，必须使用 `NSTrackingArea` 并启用 `.activeAlways`，不可仅依赖 SwiftUI `.onHover`。

- **SDK 依据**：
  - `/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk/System/Library/Frameworks/AppKit.framework/Headers/NSTrackingArea.h`（L17–L37）：
    - `NSTrackingActiveInKeyWindow`（`0x20`）与 `NSTrackingActiveInActiveApp`（`0x40`）仅在窗口为 Key 或应用激活时派发事件。
    - `NSTrackingActiveAlways`（`0x80`）：*“owner receives mouseEntered/Exited or mouseMoved regardless of activation. Not supported for NSTrackingCursorUpdate.”*
  - `NSWindow.h`（L794、L497–L501）：
    - `acceptsMouseMovedEvents` 可显式设为 `true` 以支持非 Key 窗口内的 `mouseMoved` 追踪；
    - `allowsToolTipsWhenApplicationIsInactive` 默认 `NO`，Apple 明确提示设为 `YES` 会导致鼠标划过非激活窗口时触发计算，可能影响性能，按需开启。
- **工程落地建议**：在自定义 `NSHostingView` 子类或轻量的 `NSViewRepresentable` 包装视图中覆写 `updateTrackingAreas()`，安装 `[.mouseEnteredAndExited, .mouseMoved, .activeAlways, .inVisibleRect]` 的 `NSTrackingArea`，将 `mouseEntered` / `mouseExited` 回调注入 SwiftUI 状态，以驱动 **Event** 卡片悬停动效与快捷按钮显隐。

### 3.2 首次点击直达（Click-through without activating app）

**结论**：组合 `NSWindow.StyleMask.nonactivatingPanel` 与 `acceptsFirstMouse(for:) -> true`。

- **SDK 依据**：
  - `NSWindow.h`（L51、L66）：`NSWindowStyleMaskNonactivatingPanel`（`1 << 7`）仅适用于 `NSPanel` 及其子类，使面板可在**不激活所属应用**的情况下显示并接收交互事件。
  - `/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk/System/Library/Frameworks/AppKit.framework/Headers/NSView.h`（L225）：`- (BOOL)acceptsFirstMouse:(nullable NSEvent *)event;`。默认情况下非激活窗口首次点击只负责激活/排序，不一定将 `mouseDown` 交给子控件；在自定义 `NSHostingView` 中覆写 `override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }`，可确保用户在任意前台 App 工作时，单次点击 **Desktop Board** 上的 **Event** 完成复选框即可直接触发打卡，无需点两次，也不抢占菜单栏与前台应用焦点。
- **官方参考**：[nonactivatingPanel](https://developer.apple.com/documentation/appkit/nswindow/stylemask/nonactivatingpanel)、[acceptsFirstMouse(for:)](https://developer.apple.com/documentation/appkit/nsview/acceptsfirstmouse(for:))

### 3.3 文本输入焦点的取舍：`nonactivatingPanel`、`canBecomeKey` 与 `becomesKeyOnlyIfNeeded`

在桌面层支持直接新建 **Ad-hoc Event** 或编辑 **Event** 备注时，面临“不抢前台输入焦点”与“需要键盘输入”的冲突。三种配置取舍如下：

| 配置方案 | 点击按钮/空白处 | 点击文本输入框（`TextField` / `NSTextField`） | 评价 |
| :--- | :--- | :--- | :--- |
| A. `canBecomeKey = false` | 不抢焦点 | **无法接收任何键盘输入**（macOS 只有 `keyWindow` 能接收键盘事件） | 不满足内联输入需求 |
| B. `.nonactivatingPanel` + `canBecomeKey = true` + `becomesKeyOnlyIfNeeded = false` | **每次点击面板都会变成 `keyWindow`**，打断用户在前台 App 中的打字 | 可输入 | 破坏“点击即打卡、不打断当前工作流”的体验 |
| **C（推荐）. `.nonactivatingPanel` + `canBecomeKey = true` + `canBecomeMain = false` + `becomesKeyOnlyIfNeeded = true`** | 仅当命中视图的 `needsPanelToBecomeKey == false` 时，面板保持非 Key，前台 App 继续保有键盘焦点 | 当命中需要键盘输入的控件（`needsPanelToBecomeKey == true`）时，仅该 `NSPanel` 晋升为 `keyWindow` 接收输入，且**不激活所属 App**（菜单栏不切换） | **兼顾零打扰直接操作与按需键盘输入** |

- **SDK 依据**：
  - `NSPanel.h`（L16）：`@property BOOL becomesKeyOnlyIfNeeded;`
  - `NSView.h`（L227）：`@property (readonly) BOOL needsPanelToBecomeKey;`
  - `NSWindow.h`（L438–L439）：`canBecomeKeyWindow`、`canBecomeMainWindow`
- **官方参考**：[NSPanel.becomesKeyOnlyIfNeeded](https://developer.apple.com/documentation/appkit/nspanel/becomeskeyonlyifneeded)
- **SwiftUI 实战注意**：在 `NSHostingView` 中托管纯 SwiftUI `TextField` 时，部分场景下 SwiftUI 内部容器未在 `mouseDown` 前向 `NSPanel` 声明 `needsPanelToBecomeKey == true`。若发现桌面层点击 SwiftUI `TextField` 无法立即输入，推荐两个稳妥方案之一：
  1. 在编辑入口点击时主动调用 `panel.makeKey()` 配合 SwiftUI `@FocusState`；或
  2. 对内联输入框使用 `NSViewRepresentable` 封装 `NSTextField`（原生返回 `needsPanelToBecomeKey == true`）。

---

## 4. 全局快捷键 / 菜单栏呼出顶层与失焦 / `Esc` 退回桌面层

### 4.1 权限对比与当前 macOS 27.2 SDK 可用性

| 全局快捷键方案 | 所属框架 / 头文件 | 是否需要系统权限 | App Sandbox 兼容性 | `macOS 27.2` SDK 状态与限制 |
| :--- | :--- | :--- | :--- | :--- |
| **Carbon `RegisterEventHotKey`（推荐）** | `Carbon` (`HIToolbox/CarbonEvents.h`) | **无需辅助功能（Accessibility）或输入监控权限** | **完全兼容**，无需额外 Entitlement | 标记为 `AVAILABLE_MAC_OS_X_VERSION_10_0_AND_LATER`，无 `DEPRECATED` 属性；`swiftc -typecheck` 无警告。仅支持离散组合键（不支持纯修饰键双击） |
| `NSEvent.addGlobalMonitorForEventsMatchingMask(.keyDown)` | `AppKit` (`NSEvent.h` L553) | **需要辅助功能权限**（`AXIsProcessTrusted()`） | 受限（键盘监控在未授权时静默失效） | 仅可旁路观察，**无法拦截/吞掉按键事件**（前台 App 仍会收到该快捷键） |
| `CGEvent.tapCreate(...)` | `CoreGraphics` (`CGEvent.h` L296) | **需要辅助功能 / 输入监控 TCC 权限** | **不兼容严格 App Sandbox** | 功能最强但权限门槛高，背离轻量桌面看板的免权限体验目标 |

**SDK 精确依据**：
- `CarbonEvents.h`（L4498/L4693、L15389–L15521）与 `CarbonEventsCore.h`（L2592）：
  - 核心符号：`RegisterEventHotKey`、`UnregisterEventHotKey`、`InstallEventHandler`、`GetApplicationEventTarget`、`kEventClassKeyboard`、`kEventHotKeyPressed`、`EventHotKeyID`、`EventHotKeyRef`。
- `NSEvent.h`（L545）：*“Key-related events may only be monitored if accessibility is enabled or if your application is trusted for accessibility access (see AXIsProcessTrusted in AXUIElement.h).”*
- **macOS 15+ 修饰键历史兼容性提示**：Apple 在 macOS 15.0–15.1 曾短暂限制沙盒应用通过 `RegisterEventHotKey` 注册仅含 `Option` / `Option+Shift` 的全局热键（返回 `-9868`），随后在 macOS 15.2 起恢复支持。工程上默认快捷键仍建议包含 `cmdKey` 或 `controlKey`（如 `Control + Option + Space` 或 `Command + Shift + B`），以规避输入法字符冲突与旧系统补丁版本差异。

### 4.2 菜单栏入口（无权限备选与补充）

通过 `NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)`（`NSStatusBar.h` L27）或 SwiftUI `MenuBarExtra` 提供菜单栏图标，点击可一键切换 **Desktop Board** 的“顶层交互态 / 桌面常驻态”。该入口在 `.accessory` 策略下无需任何隐私权限即可稳定使用。

### 4.3 浮升到最顶层与退回桌面层的状态机实现

**1. 浮升至最顶层（Elevate）**：
- 若希望退回后能精确还原先前工作窗口（可选），记录 `previousApp = NSWorkspace.shared.frontmostApplication`。
- 将面板层级切换至浮动层（如 `.floating`，值为 `3`；若需盖过其他悬浮工具窗口可选 `.statusBar` 值为 `25` 或 `.popUpMenu` 值为 `101`，`CGWindowLevel.h` L68–L75），并置顶聚焦：
  ```swift
  panel.level = .floating
  panel.orderFrontRegardless()
  panel.makeKeyAndOrderFront(nil)
  ```
- **激活策略提示**（`NSApplication.h` L222–L236）：
  - `NSApp.activate(ignoringOtherApps:)` 与 `NSApplicationActivateIgnoringOtherApps` 在 macOS 14+ 已废弃（`NSApplication.h` L222、`NSRunningApplication.h` L27）；
  - 若使用非激活面板（`.nonactivatingPanel`），直接调用 `panel.orderFrontRegardless()` + `panel.makeKeyAndOrderFront(nil)` 即可在不切换菜单栏的情况下让面板成为 `keyWindow` 接收键盘与 `Esc` 事件；若确实需要激活应用进程本身（macOS 14+），应调用 `NSApp.activate()`。

**2. 失焦或按 `Esc` 退回桌面层（Demote）**：
- **按 `Esc` 退回**：
  - 在 `panel` 处于浮升态且 `panel.isKeyWindow == true` 时，通过 `NSEvent.addLocalMonitorForEventsMatchingMask(.keyDown)` 拦截 `event.keyCode == 53`（或覆写 `NSPanel.cancelOperation(_:)`），若当前没有打开的输入法候选框或模态子表，则触发退回桌面层并消费该按键（返回 `nil`）。
- **失焦自动退回**：
  - 监听 `NSWindow.didResignKeyNotification`（`object: panel`）：当用户点击 **Desktop Board** 外部任意其他应用窗口或桌面时，系统将 Key 状态移交目标窗口，回调触发退回逻辑。
  - 若存在极少数浮升后未获取 Key 的场景，可辅以 `NSEvent.addGlobalMonitorForEventsMatchingMask([.leftMouseDown, .rightMouseDown])`（注：鼠标全局监控**不需要**辅助功能权限，仅键盘需要，`NSEvent.h` L545），点击面板 frame 之外即触发退回。
- **退回桌面层动作**：
  ```swift
  panel.resignKey()
  panel.level = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.desktopIconWindow)) + 1)
  ```
  必要时可调用 `panel.orderBack(nil)` 确保在桌面图标层中不遮挡同层系统要素，且在 `level` 切换期间保持 `panel.isVisible == true`，避免闪烁或被系统隐藏。

---

## 5. 2026-12-08 补充实测：`CGWindowListCopyWindowInfo` 无权限边界与本地化坑点

在 `macOS 27.2.1` 本机免录屏权限环境下实测 `CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID)` 确认：

- **免录屏权限可读范围**：未授予「录屏与系统录音」权限时，仅其他进程的窗口标题 `kCGWindowName` 返回 `nil`；`kCGWindowOwnerPID`、`kCGWindowLayer` 与 `kCGWindowBounds` 均完整可读。
- **中文系统本地化名称坑点**：`kCGWindowOwnerName` 会随系统语言本地化（中文 macOS 下 Dock 返回 `程序坞` 而非 `"Dock"`）。检测 Mission Control 覆盖层时禁止按 `"Dock"` 字符串匹配，必须通过 `NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.dock")` 取得 PID 后再比对 `kCGWindowOwnerPID`、`layer` 与 `bounds`。

---

## 一手来源索引

1. **本地 macOS 27.2 SDK 头文件**：
   - `/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk/System/Library/Frameworks/AppKit.framework/Headers/NSWindow.h`（`NSWindowStyleMask`, `NSWindowCollectionBehavior`, `NSWindowLevel`, `hidesOnDeactivate`, `canHide`, `canBecomeKeyWindow`, `acceptsMouseMovedEvents`）
   - `/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk/System/Library/Frameworks/AppKit.framework/Headers/NSPanel.h`（`NSPanel`, `becomesKeyOnlyIfNeeded`, `floatingPanel`）
   - `/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk/System/Library/Frameworks/AppKit.framework/Headers/NSRunningApplication.h` & `NSApplication.h`（`NSApplicationActivationPolicy`, `activate`, `activateIgnoringOtherApps:` 弃用声明）
   - `/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk/System/Library/Frameworks/AppKit.framework/Headers/NSView.h`（`acceptsFirstMouse:`, `needsPanelToBecomeKey`）
   - `/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk/System/Library/Frameworks/AppKit.framework/Headers/NSTrackingArea.h`（`NSTrackingAreaOptions`, `NSTrackingActiveAlways`）
   - `/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk/System/Library/Frameworks/AppKit.framework/Headers/NSEvent.h`（`addGlobalMonitorForEventsMatchingMask:handler:`, `addLocalMonitorForEventsMatchingMask:handler:`）
   - `/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk/System/Library/Frameworks/AppKit.framework/Headers/NSStatusBar.h`（`statusItemWithLength:`）
   - `/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk/System/Library/Frameworks/CoreGraphics.framework/Headers/CGWindowLevel.h`（`CGWindowLevelKey`, `CGWindowLevelForKey`, `kCGDesktopWindowLevel`, `kCGDesktopIconWindowLevel`, `kCGFloatingWindowLevel`）
   - `/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk/System/Library/Frameworks/CoreGraphics.framework/Headers/CGEvent.h`（`CGEventTapCreate`）
   - `/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk/System/Library/Frameworks/ApplicationServices.framework/Frameworks/HIServices.framework/Headers/AXUIElement.h`（`AXIsProcessTrusted`, `AXIsProcessTrustedWithOptions`）
   - `/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk/System/Library/Frameworks/Carbon.framework/Frameworks/HIToolbox.framework/Headers/CarbonEvents.h` & `CarbonEventsCore.h`（`RegisterEventHotKey`, `UnregisterEventHotKey`, `InstallEventHandler`, `GetApplicationEventTarget`, `kEventHotKeyPressed`）
2. **Apple Developer 官方文档**：
   - `NSWindow.CollectionBehavior`: <https://developer.apple.com/documentation/appkit/nswindow/collectionbehavior-swift.struct>
   - `NSWindow.StyleMask.nonactivatingPanel`: <https://developer.apple.com/documentation/appkit/nswindow/stylemask/nonactivatingpanel>
   - `NSPanel.becomesKeyOnlyIfNeeded`: <https://developer.apple.com/documentation/appkit/nspanel/becomeskeyonlyifneeded>
   - `NSView.acceptsFirstMouse(for:)`: <https://developer.apple.com/documentation/appkit/nsview/acceptsfirstmouse(for:)>
   - `NSApplication.ActivationPolicy`: <https://developer.apple.com/documentation/appkit/nsapplication/activationpolicy-swift.enum>
   - `CGWindowLevelForKey(_:)`: <https://developer.apple.com/documentation/coregraphics/cgwindowlevelforkey(_:)>
