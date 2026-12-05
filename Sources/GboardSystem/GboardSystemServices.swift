import AppKit
import CoreGraphics
import ServiceManagement

public protocol BoardNotificationServicing: NotificationClient {
    var onAction: (@Sendable (String, String) -> Void)? { get set }
    var onError: (@Sendable (Error) -> Void)? { get set }
    func refreshPermission(requestIfNeeded: Bool, completion: @escaping @Sendable (String) -> Void)
}

public protocol BoardLaunchServicing: AnyObject {
    var isEnabled: Bool { get }
    func setEnabled(_ enabled: Bool) throws
}

public protocol BoardUserFrameAdjusting: AnyObject {
    var isUserAdjustingFrame: Bool { get }
}

public protocol BoardPresenting: AnyObject {
    var isFront: Bool { get }
}

@MainActor
public final class GboardSystemServices: NSObject, NSAnimationDelegate {
    public var onSummon: (() -> Void)?
    public var onReturnToDesktop: (() -> Void)?
    public var onCalendarSync: (() -> Void)?
    public var onWake: (() -> Void)?
    public var onEvent: ((String, [String: Any]) -> Void)?
    public var onNotificationAction: ((String, String) -> Void)?
    public var onError: ((Error) -> Void)?
    public let notifications: any BoardNotificationServicing
    public let preferences: BoardPreferences
    private let panel: NSPanel
    private let dataDirectory: URL
    private let launch: any BoardLaunchServicing
    private let hotkey = BoardHotkeyController()
    private let calendarScheduler = BoardCalendarScheduler()
    private var appearanceObservation: NSKeyValueObservation?
    private var applyingFrame = false
    private var frameAnimation: NSViewAnimation?
    private var fallbackFrame = false
    private var temporaryMouseFrame = false
    private var notificationPermission = "notDetermined"
    private var started = false

    public init(panel: NSPanel, dataDirectory: URL, preferences: BoardPreferences = BoardPreferences(), notifications: any BoardNotificationServicing = NativeNotificationClient(), launch: any BoardLaunchServicing = SMAppLaunchService()) {
        self.panel = panel
        self.dataDirectory = dataDirectory
        self.preferences = preferences
        self.notifications = notifications
        self.launch = launch
        super.init()
        hotkey.onSummon = { [weak self] in self?.toggleSummon() }
        hotkey.onCapture = { [weak self] value in
            guard let self else { return }
            self.preferences.hotkey = value
            self.onEvent?("hotkeyDidCapture", ["keyCode": value.keyCode, "modifiers": value.modifiers, "label": value.label, "hotkey": value.label])
        }
        hotkey.onCaptureCancel = { [weak self] in self?.onEvent?("hotkeyCaptureDidCancel", [:]) }
        hotkey.onCaptureError = { [weak self] error in self?.onError?(error) }
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(windowFrameChanged), name: NSWindow.didMoveNotification, object: panel)
        center.addObserver(self, selector: #selector(windowFrameChanged), name: NSWindow.didResizeNotification, object: panel)
    }

    public func start() throws {
        guard !started else { return }
        started = true
        try hotkey.register(preferences.hotkey)
        notifications.onAction = { [weak self] eventID, action in
            MainActor.assumeIsolated { self?.onNotificationAction?(eventID, action) }
        }
        notifications.onError = { [weak self] error in
            DispatchQueue.main.async { self?.onError?(error) }
        }
        calendarScheduler.onSync = { [weak self] in self?.onCalendarSync?() }
        calendarScheduler.onWake = { [weak self] in self?.onWake?() }
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(screensChanged), name: NSApplication.didChangeScreenParametersNotification, object: nil)
        center.addObserver(self, selector: #selector(applicationBecameActive), name: NSApplication.didBecomeActiveNotification, object: nil)
        NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(reduceMotionChanged), name: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil)
        appearanceObservation = NSApp.observe(\.effectiveAppearance, options: [.new]) { [weak self] _, _ in
            Task { @MainActor in self?.emitAppearance() }
        }
        applyAppearance()
        applyPlacement(anchor: .resident)
        calendarScheduler.start()
        refreshPermission(requestIfNeeded: false)
    }

    public func summon() {
        reveal()
        onSummon?()
    }

    public func toggleSummon() {
        if (panel as? BoardPresenting)?.isFront ?? (panel.level == .floating) { onReturnToDesktop?() } else { reveal(); onSummon?() }
    }

    public func snapshot() -> [String: Any] {
        ["appearance": appearance, "reduceMotion": NSWorkspace.shared.accessibilityDisplayShouldReduceMotion, "notificationPermission": notificationPermission, "dataDirectory": dataDirectory.path, "prefs": ["hotkey": preferences.hotkey.label, "displayAnchor": preferences.displayAnchor.rawValue, "theme": preferences.theme.rawValue, "archivePurgeDays": preferences.archivePurgeDays, "launchAtLogin": launch.isEnabled, "tagPaletteColors": preferences.tagPaletteColors]]
    }

    public func handle(command: String, payload: [String: Any]) throws -> Any? {
        switch command {
        case "startHotkeyCapture": hotkey.startCapture()
        case "cancelHotkeyCapture": hotkey.cancelCapture()
        case "resetBoardFrame":
            if let screen = BoardPlacementCalculator.dominantScreen(for: panel.frame, in: screens),
               let placement = BoardPlacementCalculator.place(memory: nil, screens: [screen], anchor: .resident, mouseLocation: NSEvent.mouseLocation) {
                preferences.placement = BoardPlacementCalculator.remember(frame: placement.frame, screen: screen)
                applyPlacement(anchor: .resident, animated: true)
            }
        case "revealDataDirectory":
            try FileManager.default.createDirectory(at: dataDirectory, withIntermediateDirectories: true)
            NSWorkspace.shared.open(dataDirectory)
        case "openNotificationSettings":
            if let identifier = Bundle.main.bundleIdentifier, let url = URL(string: "x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=\(identifier)") { NSWorkspace.shared.open(url) }
        case "requestNotificationPermission": refreshPermission(requestIfNeeded: true)
        case "saveEvent", "saveRule":
            let input = payload["event"] as? [String: Any] ?? payload["rule"] as? [String: Any] ?? payload
            if input["reminderLevel"] as? String == "alert" { refreshPermission(requestIfNeeded: true) }
            return nil
        case "quitApp": NSApp.terminate(nil)
        case "updatePref":
            guard let key = payload["key"] as? String else { throw invalidPreference() }
            let value = payload["value"]
            switch key {
            case "theme":
                guard let raw = value as? String, let theme = BoardTheme(rawValue: raw) else { throw invalidPreference() }
                preferences.theme = theme
                applyAppearance()
                emitAppearance()
            case "displayAnchor":
                guard let raw = value as? String, let anchor = BoardDisplayAnchor(rawValue: raw) else { throw invalidPreference() }
                preferences.displayAnchor = anchor
                applyPlacement(anchor: anchor)
            case "archivePurgeDays":
                guard let days = value as? Int, BoardPreferences.allowedArchivePurgeDays.contains(days) else { throw invalidPreference() }
                preferences.archivePurgeDays = days
                onCalendarSync?()
            case "launchAtLogin":
                guard let enabled = value as? Bool else { throw invalidPreference() }
                try launch.setEnabled(enabled)
                preferences.defaults.set(enabled, forKey: "launchAtLogin")
            default: return nil
            }
        default: return nil
        }
        return snapshot()
    }

    public func stop() {
        cancelFrameAnimation()
        hotkey.stop()
        calendarScheduler.stop()
        appearanceObservation = nil
        let center = NotificationCenter.default
        center.removeObserver(self, name: NSApplication.didChangeScreenParametersNotification, object: nil)
        center.removeObserver(self, name: NSApplication.didBecomeActiveNotification, object: nil)
        NSWorkspace.shared.notificationCenter.removeObserver(self)
        started = false
    }

    private var appearance: String {
        switch preferences.theme {
        case .dark: return "dark"
        case .light: return "light"
        case .system: return NSApp.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? "dark" : "light"
        }
    }

    private func applyAppearance() {
        switch preferences.theme {
        case .system: panel.appearance = nil
        case .dark: panel.appearance = NSAppearance(named: .darkAqua)
        case .light: panel.appearance = NSAppearance(named: .aqua)
        }
    }

    private func emitAppearance() { onEvent?("appearanceDidChange", ["appearance": appearance]) }

    @objc private func reduceMotionChanged() { onEvent?("reduceMotionDidChange", ["reduceMotion": NSWorkspace.shared.accessibilityDisplayShouldReduceMotion]) }

    @objc private func applicationBecameActive() { refreshPermission(requestIfNeeded: false) }

    private func refreshPermission(requestIfNeeded: Bool) {
        notifications.refreshPermission(requestIfNeeded: requestIfNeeded) { [weak self] permission in
            MainActor.assumeIsolated {
                self?.notificationPermission = permission
                self?.onEvent?("notificationPermissionDidChange", ["notificationPermission": permission])
            }
        }
    }

    @objc private func screensChanged() { applyPlacement(anchor: .resident) }

    private func reveal() {
        if let anchor = BoardPlacementCalculator.revealAnchor(frame: panel.frame, screens: screens, anchor: preferences.displayAnchor, mouseLocation: NSEvent.mouseLocation) {
            applyPlacement(anchor: anchor)
        }
    }

    private func applyPlacement(anchor: BoardDisplayAnchor, animated: Bool = false) {
        guard let placement = BoardPlacementCalculator.place(memory: preferences.placement, screens: screens, anchor: anchor, mouseLocation: NSEvent.mouseLocation) else { return }
        cancelFrameAnimation()
        applyingFrame = true
        fallbackFrame = placement.isFallback
        temporaryMouseFrame = anchor == .mouse && placement.screenID != preferences.placement?.screenID
        panel.minSize = CGSize(width: min(BoardPlacementCalculator.minimumSize.width, placement.frame.width), height: min(BoardPlacementCalculator.minimumSize.height, placement.frame.height))
        if animated {
            let animation = NSViewAnimation(viewAnimations: [[
                .target: panel, .startFrame: NSValue(rect: panel.frame), .endFrame: NSValue(rect: placement.frame)
            ]])
            animation.duration = 0.3
            animation.frameRate = 120
            animation.animationCurve = .easeInOut
            animation.animationBlockingMode = .nonblocking
            animation.delegate = self
            frameAnimation = animation
            applyingFrame = false
            animation.start()
        } else {
            panel.setFrame(placement.frame, display: true)
            applyingFrame = false
        }
    }

    nonisolated public func animationDidEnd(_ animation: NSAnimation) {
        MainActor.assumeIsolated {
            guard frameAnimation === animation else { return }
            frameAnimation = nil
            rememberFrame()
        }
    }

    private func cancelFrameAnimation() {
        let animation = frameAnimation
        frameAnimation = nil
        animation?.stop()
    }

    @objc private func windowFrameChanged() {
        guard !applyingFrame else { return }
        let eventType = NSApp.currentEvent?.type
        let userAdjusting = (panel as? BoardUserFrameAdjusting)?.isUserAdjustingFrame ?? (eventType == .leftMouseDragged || eventType == .leftMouseUp)
        guard userAdjusting else { return }
        cancelFrameAnimation()
        fallbackFrame = false
        temporaryMouseFrame = false
        rememberFrame()
    }

    private func rememberFrame() {
        guard !fallbackFrame && !temporaryMouseFrame else { return }
        guard let target = BoardPlacementCalculator.dominantScreen(for: panel.frame, in: screens) else { return }
        preferences.placement = BoardPlacementCalculator.remember(frame: panel.frame, screen: target)
    }

    private var screens: [BoardScreen] {
        NSScreen.screens.compactMap { screen in
            guard let number = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber else { return nil }
            let displayID = CGDirectDisplayID(number.uint32Value)
            guard let uuid = CGDisplayCreateUUIDFromDisplayID(displayID)?.takeRetainedValue() else { return nil }
            let id = CFUUIDCreateString(nil, uuid) as String
            return BoardScreen(id: id, visibleFrame: screen.visibleFrame, isMain: displayID == CGMainDisplayID())
        }
    }

    private func invalidPreference() -> Error { NSError(domain: "GboardPreferences", code: 1, userInfo: [NSLocalizedDescriptionKey: "无效设置"]) }
}
