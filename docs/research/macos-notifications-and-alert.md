# macOS 系统提醒权限、休眠补发与 Critical Alert 强浮层机制调研

> **资料状态**：2026-12-03 的历史调研，对应 [GitHub #2](https://github.com/fefefefei/Gboard/issues/2)。通知权限、签名约束与休眠唤醒的结论仍然有效；视图层选型已由 [ADR-0003](../adr/0003-appkit-host-with-wkwebview-ui.md) 修订为 `AppKit` 宿主内置 `WKWebView`，首版通知范围以 [ADR-0002](../adr/0002-local-sqlite-and-native-prefs-without-tray.md) 之后的实现票为准。

本调研针对 Gboard 在 macOS 上采用原生 `Swift`（`SwiftUI` + `AppKit`）构建桌面端 `.app` 的场景（参见 [0001-native-swift-desktop-panel.md](../adr/0001-native-swift-desktop-panel.md)），围绕 `UNUserNotificationCenter` 的本地构建与签名约束、Focus 模式静默边界、Mac 合盖休眠唤醒后的触发器与定时器可靠性，以及 **Critical Alert** 置顶不自动消失 `NSPanel` 的原生实现模式给出工程结论与一手依据。

---

## 1. 本地运行 `.app` 启用 `UNUserNotificationCenter` 的最小 Bundle、签名与 Entitlements 要求

### 结论

1. **必须为标准 `.app` Bundle 且具备有效 `CFBundleIdentifier`**：裸可执行文件（例如直接运行 `swift run` 或 `SwiftPM` 编译出的单文件二进制）调用 `UNUserNotificationCenter.current()` 会因无法解析应用包代理而触发 `NSInternalInconsistencyException`（`bundleProxyForCurrentProcess is nil`）崩溃。
2. **普通本地通知仅需 Ad-hoc 整包自签名**：使用 `UNUserNotificationCenter` 发送常规本地提醒（`.active` / `.passive`、自定义声音、`UNNotificationAction` 快捷按钮）不需要任何受限 Entitlement，使用 Xcode "Sign to Run Locally" 或对 `SwiftPM` 产出的 `.app` 整包执行 `codesign --force --deep --sign - MyApp.app` 即可工作。
3. **Time Sensitive 通知属于受限 Entitlement，Ad-hoc 签名无法启用**：`UNAuthorizationOptionTimeSensitive` 已在 macOS 12 起废弃，必须改用 `com.apple.developer.usernotifications.time-sensitive` Entitlement。该键属于受限 Entitlement（Restricted Entitlement），需要付费 Apple Developer Program 账号的显式 App ID、已启用该能力的 Provisioning Profile 与开发证书联合签名；纯 `SwiftPM` + Ad-hoc 签名或免费 Personal Team 无法在运行时通过系统校验。

### 依据与技术细节

- **Bundle 结构与 `Info.plist` 最小集**：
  - `UNUserNotificationCenter.h` 第 41 行注明 `// The delegate can only be set from an application`。Apple 官方指南 [Scheduling a notification locally from your app](https://developer.apple.com/documentation/usernotifications/scheduling-a-notification-locally-from-your-app) 明确 `UNUserNotificationCenter` 面向标准应用 Bundle。
  - 若由 `SwiftPM` 组装 `.app`，目录须包含 `MyApp.app/Contents/MacOS/<Executable>` 与 `MyApp.app/Contents/Info.plist`，且 `Info.plist` 至少声明 `CFBundleIdentifier`（反向域名）、`CFBundleExecutable`、`CFBundlePackageType`（`APPL`）、`CFBundleInfoDictionaryVersion`（`6.0`）、`CFBundleName`、`CFBundleShortVersionString`、`CFBundleVersion`。
  - 使用 `codesign` 时必须针对外层 `.app` 目录签名（而非仅签内部二进制），使 `Info.plist` 与 `CFBundleIdentifier` 一并写入代码签名密封。
- **Time Sensitive 与 Critical Alerts 的 Entitlement 约束**：
  - `UNUserNotificationCenter.h` 第 31 行：
    `UNAuthorizationOptionTimeSensitive API_DEPRECATED("Use time-sensitive entitlement", ios(15.0, 15.0), watchos(8.0, 8.0), macos(12.0, 12.0), tvos(15.0, 15.0))`
  - 对应 Entitlement 为 `.entitlements` 中的 `<key>com.apple.developer.usernotifications.time-sensitive</key><true/>`，运行时仅需在通知内容设置 `content.interruptionLevel = .timeSensitive`。
  - 根据 Apple 技术文档 *TN3125: Inside Code Signing: Provisioning Profiles*，macOS 将 Entitlement 划分为无需配置文件的 **Unrestricted Entitlements** 与必须由 Provisioning Profile 显式授权的 **Restricted Entitlements**。若二进制声明了受限 Entitlement 但缺少匹配 App ID 与证书链的 Provisioning Profile，macOS 安全检查会在启动阶段直接终止进程。
  - `com.apple.developer.usernotifications.critical-alerts`（用于系统级 `.critical` 通知）除 Provisioning Profile 外，还必须额外向 Apple 提交 Critical Alerts Entitlement 申请并获批后才能开启，面向普通个人桌面工具基本不可得。

### 对 Gboard 的工程启示

- **本地开发 / 无付费开发者账号基线**：采用 `.app` Bundle + `CFBundleIdentifier` + Ad-hoc 签名即可完整运行标准本地通知与通知内「完成 / 延后」按钮；不要在无 Provisioning Profile 的构建中强行写入 `com.apple.developer.usernotifications.time-sensitive`，否则会导致应用启动即崩溃。
- **可选增强通道**：若后续以付费 Apple Developer ID 分发版本，再在 Xcode Target 的 Signing & Capabilities 中打开 **Time Sensitive Notifications**，并在代码中设置 `content.interruptionLevel = .timeSensitive`。

---

## 2. 系统通知与专注模式（Focus Mode）及通知中心静默策略的交互边界

### 结论

1. **普通 `.active` 通知会被 Focus 拦截**：默认打断级别 `.active` 在系统开启 Focus / 勿扰模式时不会弹窗或播音，仅静默归入通知中心列表。
2. **`.timeSensitive` 可突破 Focus，但最终裁决权归用户**：具备 Entitlement 且设置了 `.timeSensitive` 的通知可穿透未禁用时效性通知的 Focus 模式；但用户在「系统设置 -> 通知」或 Focus 规则中仍可随时关闭该应用的时效性权限，应用无法强制覆盖。
3. **系统通知的自动消失与否由用户决定，应用不可编程控制**：macOS 通知是「横幅（自动消失）」还是「提醒（常驻）」由用户在系统设置中选择的 `UNAlertStyle` 决定，API 仅可只读查询 `alertStyle`，无法强制设为常驻。
4. **声音与前台呈现均受系统与委托边界限制**：自定义提示音须小于 30 秒且满足容器格式限制；App 处于前台（或激活态）时，未在 `UNUserNotificationCenterDelegate` 的 `willPresent` 中显式返回呈现选项则默认静默不弹窗。

### 依据与技术细节

- **四种打断级别定义**（来源：`UNNotificationContent.h` 第 20–33 行，`UNNotificationInterruptionLevel`）：
  - `UNNotificationInterruptionLevelPassive`（`.passive`）：仅加入通知列表，不点亮屏幕、不播放声音。
  - `UNNotificationInterruptionLevelActive`（`.active`）：立即呈递、点亮屏幕并可播音；不突破 Focus / 勿扰模式。
  - `UNNotificationInterruptionLevelTimeSensitive`（`.timeSensitive`，macOS 12.0+）：立即呈递、点亮屏幕并可播音，可在 Do Not Disturb / Focus 期间呈递（受 Entitlement 与用户开关约束）。
  - `UNNotificationInterruptionLevelCritical`（`.critical`，macOS 12.0+）：立即呈递、绕过 Focus 与静音开关，需 `critical-alerts` 审批权限与 `.criticalAlert` 用户授权。
- **系统设置可观测字段**（来源：[UNNotificationSettings](https://developer.apple.com/documentation/usernotifications/unnotificationsettings) 与 `UNNotificationSettings.h` 第 51–85 行）：
  - `authorizationStatus`：`.notDetermined` / `.denied` / `.authorized` / `.provisional`（静默试探通知）。
  - `alertStyle`（`UNAlertStyle`）：`.none` / `.banner`（自动消失横幅）/ `.alert`（需用户显式关闭的提醒框）。该属性只读，反映系统设置中用户选择，App 无法在代码中将其切换为 `.alert`。
  - `timeSensitiveSetting`（`UNNotificationSetting`）：`.enabled` / `.disabled` / `.notSupported`，可用于向用户提示“当前时效性通知已被系统关闭”。
  - `soundSetting` / `alertSetting` / `notificationCenterSetting` / `scheduledDeliverySetting` / `criticalAlertSetting`：分别反映声音、弹窗、通知中心、定时摘要与紧急提醒权限状态。
- **前台呈递拦截规则**（来源：`UNUserNotificationCenter.h` 第 81–97 行）：
  - 当应用处于前台时，系统调用 `userNotificationCenter(_:willPresent:withCompletionHandler:)`。若未实现该方法或未及时调用 `completionHandler`，系统**不会**展示通知。
  - macOS 11.0+ 应返回 `[.banner, .list, .sound]`（`UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionList | UNNotificationPresentationOptionSound`，`.alert` 已在 macOS 11.0 废弃）。
- **自定义声音边界**（来源：`UNNotificationSound.h` 第 14–40 行与苹果文档）：
  - 在 Swift 中使用 `UNNotificationSound(named:)`（对应 Obj-C `+soundNamed:`；在 macOS SDK 中，经 `swiftc -typecheck` 验证 `.defaultCritical` 与 `.criticalSoundNamed(_:)` 在 Swift 侧也可编译，但缺少 `critical-alerts` Entitlement 时不会绕过静音生效）。
  - 声音文件必须放在 App 数据容器的 `Library/Sounds`（系统优先查找）或 App Bundle 资源目录中；格式仅限 `.caf`、`.aiff`、`.wav`（Linear PCM、MA4、μLaw、aLaw 编码），且音频时长须 **小于 30 秒**，超时将被系统忽略并回退至默认提示音。
  - 系统开启静音或 `soundSetting == .disabled` 时，非 `.critical` 通知不会发出声音。

---

## 3. Mac 合盖休眠或唤醒后，时间触发器与本地定时器的补发及可靠性机制

### 结论

1. **`UNCalendarNotificationTrigger` 在睡眠期间不会唤醒 Mac，唤醒后由系统补发**：Mac 合盖进入系统级休眠后 CPU 暂停，触发时间点落在休眠窗口内的 `UNCalendarNotificationTrigger` 不会准点唤醒机器；待用户开盖唤醒系统后，系统通知服务检测到目标时间已过，会立即补发/入列通知（App 未运行时用户点按非 `.foreground` 快捷按钮仍可在后台拉起 App 回调 `didReceive`）。
2. **单一进程内定时器（`Timer` / 默认 `DispatchTime`）在休眠与 App Nap 下均不可靠**：默认 `DispatchQueue.asyncAfter(deadline:)` 使用 Mach 绝对时间，系统休眠期间时钟暂停，导致相对延时被拉长；`Timer` 在无焦点/遮挡时会受 App Nap 节流合并。
3. **高可靠架构必须采用「持久化绝对时间戳 + 多事件源唤醒重算（Reconciliation）+ `DispatchWallTime`」**：本地定时器仅作活跃期触发信号，真正的状态机必须以持久化存储的 **Rule** / **Scheduled Event** 目标 `Date` 为单一事实来源，在唤醒、时钟变更与跨日事件发生时统一校验过期未触发事件并补发。

### 依据与技术细节

- **`UNCalendarNotificationTrigger` 调度特性与配额**：
  - 来源：`UNNotificationTrigger.h` 第 43–52 行与 [UNCalendarNotificationTrigger](https://developer.apple.com/documentation/usernotifications/uncalendarnotificationtrigger)。支持通过 `DateComponents` 与 `repeats: Bool` 按日历规则匹配下次触发时间（`nextTriggerDate()`）。
  - **64 条待触发上限**：系统对单个 App 同时处于 pending 状态的 `UNNotificationRequest` 限制最多 **64 个**（重复触发器计为 1 个），超出时仅保留最近触发的 64 个。因此由 **Rule** 生成周期性 **Scheduled Event** 时，应直接注册带 `repeats: true` 的周期规则触发器，或对近期待触发的 **Scheduled Event** 维护 ≤ 64 条滚动调度窗口。
  - **Delegate 注册时机**（`UNUserNotificationCenter.h` 第 100 行）：必须在 `applicationWillFinishLaunching(_:)` 或 `applicationDidFinishLaunching(_:)` 返回前赋值 `UNUserNotificationCenter.current().delegate`，否则无法捕获因点击通知动作（`UNNotificationAction`）冷启动时送达的 `UNNotificationResponse`。
  - **快捷动作后台执行**（`UNNotificationAction.h` 第 14–24 行）：通知内「完成」「延后」按钮若不配置 `.foreground`（`UNNotificationActionOptionForeground`），点击后不会强行把 App 拉至前台，系统在后台调用 `userNotificationCenter(_:didReceive:withCompletionHandler:)` 处理完状态后即可结束，契合 **Desktop Board** 不打扰用户当前工作流的要求。
- **App Nap 与睡眠时钟差异**：
  - **App Nap 节流**（来源：`NSProcessInfo.h` 第 333–425 行）：App 处于后台或窗口被遮挡时，macOS 会延迟常规 `Timer` 触发。对于即将触发的关键倒计时或需要高时序精度的提醒窗口，可使用 `ProcessInfo.processInfo.beginActivity(options: [.userInitiated, .latencyCritical], reason: ...)` 暂缓 App Nap；但应避免长期持有 `.idleSystemSleepDisabled`（防止阻止 Mac 正常休眠造成电池异常消耗），并在操作完成后配对调用 `endActivity(_:)`。
  - **挂钟时间 vs 运行时间**：`DispatchTime` 基于 Mach 绝对时间，在系统休眠时停止计数；`DispatchWallTime`（如 `DispatchQueue.main.asyncAfter(wallDeadline:)` 或 `DispatchSourceTimer.schedule(wallDeadline:)`）基于挂钟时间（`CLOCK_REALTIME`），休眠期间时间继续流逝，系统唤醒后会立即判定到期并触发回调。
- **唤醒、时钟变更与跨日系统通知钩子**：
  - `NSWorkspace.didWakeNotification`（`NSWorkspace.h` 第 323 行）：Mac 从系统休眠唤醒时由 `NSWorkspace.shared.notificationCenter` 派发。
  - `NSWorkspace.screensDidWakeNotification`（`NSWorkspace.h` 第 326 行）：显示器从息屏唤醒时派发（合盖外接或仅息屏场景下系统未必触发 `didWakeNotification`，需同时监听）。
  - `Notification.Name.NSSystemClockDidChange`（`NSDate.h` 第 15 行）：系统时间校准、手动改时或跨时区变化时由 `NotificationCenter.default` 派发。
  - `Notification.Name.NSCalendarDayChanged`（`NSCalendar.h` 第 685 行）：跨越自然日零点时派发，适合驱动 **Rule** 生成新一天的 **Scheduled Event** 与清理旧滚动队列。

### 推荐的补发与重算流程

1. 每次为 **Rule** 或 **Scheduled Event** 持久化目标触发时间戳 `scheduledAt: Date`。
2. 注册上述四个系统通知（`didWake`、`screensDidWake`、`NSSystemClockDidChange`、`NSCalendarDayChanged`）以及应用启动初始化钩子，统一调用 `reconcilePendingReminders(now: Date())`：
   - 查询所有 `scheduledAt <= now` 且尚未完成、未被延后（Snooze）的事件：若为高优先级 **Critical Alert** 事项，立即弹出应用内置顶层 `NSPanel` 并播音；同时避免在用户长期休眠后对已过期多天的历史循环实例重复轰炸（例如按规则仅补发最近一次未完成窗口，由产品策略决定阈值）。
   - 对未来最近窗口重新对齐 `DispatchWallTime` 定时器，并同步刷新 `UNUserNotificationCenter` 的待触发请求队列（严格控制在 64 条以内）。

---

## 4. 关键事件（如吃药）叠加内置顶层不自动消失 `NSPanel`（Critical Alert）的最佳原生实现模式

### 结论

在系统通知之外叠加自建 `NSPanel` 是实现 **Critical Alert（强提醒）** 的唯一完全可控方案：系统通知无法绕过 Focus / 静音且默认自动收起；而内置 `NSPanel` 不受系统 Focus 屏蔽，可通过精确的窗口级别、`collectionBehavior` 与非激活面板配置实现“全空间可见、不抢占键盘焦点、不点击按钮绝不消失”的轻浮层体验，并配合应用内独立音频循环与 Dock 提示形成多通道唤醒。

### 依据与最佳实现模式

1. **为什么不用 `NSApp.activate` + 模态 `NSAlert`**
   - 从 macOS 14.0 起，`NSApplication.activateIgnoringOtherApps(_:)` 已被标注为即将废弃，`NSApplication.activate()`（`NSApplication.h` 第 222–236 行）改为协作式激活，明确声明“框架不保证应用一定会被激活”。
   - 模态 `NSAlert` 会强行劫持用户当前的键盘输入焦点；如果用户正在打字，按键可能误触默认按钮导致吃药等关键 **Critical Alert** 被误关。

2. **独立 `CriticalAlertPanel`（`NSPanel` 子类）推荐参数配置**
   与常驻桌面层的 **Desktop Board**（`kCGDesktopIconWindowLevel`）完全分离，为 **Critical Alert** 单独维护一个高优先级浮层实例：
   - **StyleMask 与面板行为**（来源：`NSWindow.h` 第 66、416、419 行；`NSPanel.h` 第 15–17 行；[NSPanel](https://developer.apple.com/documentation/appkit/nspanel)）：
     - `styleMask` 包含 `.nonactivatingPanel`（`NSWindowStyleMaskNonactivatingPanel`）与 `.borderless`（或无标题栏边框配置）：面板显示和点击按钮时不会强行切换当前活跃 App 与顶部菜单栏。
     - `isFloatingPanel = true`：启用浮动面板行为。
     - `becomesKeyOnlyIfNeeded = true`：仅当用户点击内部的备注输入等需要键盘焦点的控件时才成为 Key Window，避免弹出一瞬间吞掉用户在其他软件中的打字内容。
     - `hidesOnDeactivate = false`：切到其他应用时面板**绝不自动隐藏**（覆盖 `NSPanel` 在部分场景下的失焦隐藏行为）。
     - `canHide = false`：防止用户对主应用执行 `Cmd+H`（`NSApplication.hide(_:)`）时把强提醒浮层一并藏掉。
   - **窗口层级 `level`**（来源：`NSWindow.h` 第 192–201 行；`CGWindowLevel.h` 第 64–81 行）：
     - 设为 `.statusBar`（`kCGStatusWindowLevel = 25`）或 `.popUpMenu`（`kCGPopUpMenuWindowLevel = 101`）。其中 `.statusBar`（25）已高于普通窗口（`0`）、`.floating`（`3`）、`.modalPanel`（`8`）、Dock（`20`）和主菜单栏（`24`），既能压住所有日常应用与工具浮窗，又不会像 `.screenSaver`（`1000`）那样过度遮挡系统锁屏或辅助功能覆盖层。
   - **跨空间与全屏可见性 `collectionBehavior`**（来源：`NSWindow.h` 第 92–150 行）：
     - `[.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]`；在 macOS 13.0+ 若希望稳定加入其他应用的全屏 Space，可补充 `.canJoinAllApplications`（与 `.primary` / `.auxiliary` 互斥，三选一）。
     - `.canJoinAllSpaces` 确保跨桌面切换时始终存在；`.fullScreenAuxiliary` 允许浮层出现在全屏视频/编辑器 Space 之上；`.stationary` 保证进入 Mission Control / Exposé 时浮层不被缩小隐藏；`.ignoresCycle` 避免混入 `Cmd+~` 窗口切换序列。
   - **置顶弹出与关闭生命周期**：
     - 触发时调用 `panel.orderFrontRegardless()`（`NSWindow.h` 第 427 行），在不强制激活 App 的前提下直接将窗口排至所在 `level` 最前端。
     - **严禁自动消失**：不绑定点击面板外区域关闭（无全局事件监听器 `orderOut`），不设置自动倒计时关闭。仅当用户在浮层内点击明确的动作按钮（如「已完成」「延后 10 分钟」），或在其他入口（**Desktop Board** 卡片 / 系统通知 `UNNotificationAction`）完成该 **Event** 时，才执行 `panel.orderOut(nil)`。

3. **音频与视觉联动提醒**
   - **应用内音频循环**：
     - 轻量方案使用 AppKit `NSSound`（`NSSound.h` 第 29–82 行）：可通过 `NSSound(named:)` 加载系统音效（如 `"Glass"`/`"Hero"`）或 Bundle 内文件，设置 `sound.loops = true` 与独立音量 `sound.volume`（`0.0...1.0`，不修改系统总音量），在用户操作结束浮层时调用 `sound.stop()`。注意 `NSSound(data:)` 仅支持未压缩 AIFF 数据。
     - 通用方案使用 `AVFoundation.AVAudioPlayer`：支持 `.caf`/`.wav`/`.m4a`/`.mp3`，通过 `numberOfLoops = -1` 无限循环、`prepareToPlay()` 预加载及独立的音量淡入控制，避免音频解码格式受限；若需在系统全局静音下尽量提示，需注意应用音频仍受系统主输出音量与静音键限制（macOS 无公开 API 可绕过硬件静音），因此视觉强浮层与音频应并行触发。
   - **Dock 注意力提示**（来源：`NSApplication.h` 第 274–281 行与 [requestUserAttention(_:)](https://developer.apple.com/documentation/appkit/nsapplication/requestuserattention(_:))）：
     - 若 Gboard 保留 Dock 图标（非纯菜单栏 `LSUIElement` 模式），在 App 未处于活跃态时调用 `NSApp.requestUserAttention(.criticalRequest)`，使 Dock 图标持续弹跳直到用户处理；关闭 **Critical Alert** 浮层时同步调用 `NSApp.cancelUserAttentionRequest(requestId)`。
   - **状态双向闭环**：
     - 关键事件触发时可同时调度一条系统通知（作记录与通知中心快捷入口）并弹出 **Critical Alert** `NSPanel`。
     - 无论用户点击 `NSPanel` 按钮、**Desktop Board** 上的卡片复选框，还是系统通知上的 `UNNotificationAction`（在 `UNUserNotificationCenterDelegate.didReceive` 中处理），均经由同一状态机更新 **Event** 状态，并立即停止音频、取消注意力请求与关闭 `NSPanel`。

---

## 参考一手来源索引

- **本地 macOS SDK 头文件**（`/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk`）：
  - `UserNotifications.framework/Headers/UNUserNotificationCenter.h`（授权选项、废弃说明、前台代理与 `didReceive` 注册时机、`UNNotificationPresentationOptions`）
  - `UserNotifications.framework/Headers/UNNotificationContent.h`（`UNNotificationInterruptionLevel` 各级别定义）
  - `UserNotifications.framework/Headers/UNNotificationSettings.h`（`UNNotificationSettings`、`UNAlertStyle`、`timeSensitiveSetting`）
  - `UserNotifications.framework/Headers/UNNotificationSound.h`（`soundNamed:` / `init(named:)`、`Library/Sounds` 检索优先级、`defaultCritical`）
  - `UserNotifications.framework/Headers/UNNotificationTrigger.h`（`UNCalendarNotificationTrigger`、`UNTimeIntervalNotificationTrigger`）
  - `UserNotifications.framework/Headers/UNNotificationAction.h` & `UNNotificationResponse.h`（`.foreground` 选项与默认/取消标识符）
  - `AppKit.framework/Headers/NSPanel.h` & `NSWindow.h` & `CoreGraphics.framework/Headers/CGWindowLevel.h`（`.nonactivatingPanel`、`becomesKeyOnlyIfNeeded`、`hidesOnDeactivate`、`orderFrontRegardless()`、`NSWindowCollectionBehavior`、`CGWindowLevel` 数值层级）
  - `AppKit.framework/Headers/NSSound.h`（`loops`、`volume`、`stop()`）
  - `AppKit.framework/Headers/NSApplication.h`（`activate()` 协作激活语义、`requestUserAttention(.criticalRequest)`）
  - `AppKit.framework/Headers/NSWorkspace.h`（`NSWorkspaceDidWakeNotification`、`NSWorkspaceScreensDidWakeNotification`）
  - `Foundation.framework/Headers/NSProcessInfo.h`、`NSDate.h`、`NSCalendar.h`（`beginActivity(options:reason:)`、`NSSystemClockDidChangeNotification`、`NSCalendarDayChangedNotification`）
- **Apple 官方文档**：
  - [Scheduling a notification locally from your app](https://developer.apple.com/documentation/usernotifications/scheduling-a-notification-locally-from-your-app)
  - [UNNotificationSettings](https://developer.apple.com/documentation/usernotifications/unnotificationsettings)
  - [UNCalendarNotificationTrigger](https://developer.apple.com/documentation/usernotifications/uncalendarnotificationtrigger)
  - [NSPanel](https://developer.apple.com/documentation/appkit/nspanel)
  - [requestUserAttention(_:)](https://developer.apple.com/documentation/appkit/nsapplication/requestuserattention(_:))
  - *TN3125: Inside Code Signing: Provisioning Profiles*（Apple Developer Documentation Technotes）
