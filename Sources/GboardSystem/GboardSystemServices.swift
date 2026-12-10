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
    var placementFrame: CGRect { get }
    func presentedFrame(for placement: CGRect) -> CGRect
    func setPlacementFrame(_ frame: CGRect)
}

public extension BoardPresenting where Self: NSPanel {
    var placementFrame: CGRect { frame }
    func presentedFrame(for placement: CGRect) -> CGRect { placement }
    func setPlacementFrame(_ frame: CGRect) { setFrame(frame, display: true) }
}

@MainActor
public final class GboardSystemServices: NSObject {
    public var onSummon: (() -> Void)?
    public var onReturnToDesktop: (() -> Void)?
    public var onCalendarSync: (() -> Void)?
    public var onWake: (() -> Void)?
    public var onEvent: ((String, [String: Any]) -> Void)?
    public var onNotificationAction: ((String, String) -> Void)?
    public var onError: ((Error) -> Void)?
    public let notifications: any BoardNotificationServicing
    public let preferences: BoardPreferences
    private let tagPickerCursor: any TagPickerCursor
    private let boardFrameAnimator: any BoardFrameAnimating
    private let panel: NSPanel
    private let dataDirectory: URL
    private let launch: any BoardLaunchServicing
    private let hotkey = BoardHotkeyController()
    private let calendarScheduler = BoardCalendarScheduler()
    private var appearanceObservation: NSKeyValueObservation?
    private var applyingFrame = false
    private var frameAnimationGeneration = 0
    private var fallbackFrame = false
    private var temporaryMouseFrame = false
    private var notificationPermission = "notDetermined"
    private var started = false
    private var tagGesturePending = false
    private var tagGestureLocked = false
    private var tagGestureMonitor: Any?
    private var tagGestureActivationTimeout: DispatchWorkItem?

    public init(panel: NSPanel, dataDirectory: URL, preferences: BoardPreferences = BoardPreferences(), notifications: any BoardNotificationServicing = NativeNotificationClient(), launch: any BoardLaunchServicing = SMAppLaunchService(), tagPickerCursor: (any TagPickerCursor)? = nil, boardFrameAnimator: (any BoardFrameAnimating)? = nil) {
        self.tagPickerCursor = tagPickerCursor ?? NativeTagPickerCursor()
        self.boardFrameAnimator = boardFrameAnimator ?? NativeBoardFrameAnimating()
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
        center.addObserver(self, selector: #selector(tryLockTagGesture), name: NSWindow.didBecomeKeyNotification, object: panel)
        center.addObserver(self, selector: #selector(tryLockTagGesture), name: NSApplication.didBecomeActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(cancelTagGesture), name: NSWindow.didResignKeyNotification, object: panel)
        center.addObserver(self, selector: #selector(cancelTagGesture), name: NSApplication.willResignActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(cancelTagGesture), name: NSApplication.willTerminateNotification, object: nil)
        center.addObserver(self, selector: #selector(cancelTagGesture), name: NSWindow.willCloseNotification, object: panel)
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
        ["appearance": appearance, "reduceMotion": NSWorkspace.shared.accessibilityDisplayShouldReduceMotion, "notificationPermission": notificationPermission, "dataDirectory": dataDirectory.path, "prefs": ["hotkey": preferences.hotkey.label, "displayAnchor": preferences.displayAnchor.rawValue, "theme": preferences.theme.rawValue, "archivePurgeDays": preferences.archivePurgeDays, "launchAtLogin": launch.isEnabled]]
    }

    public enum CommandResult {
        case handled, unhandled
    }

    public func handle(command: String, payload: [String: Any]) throws -> CommandResult {
        switch command {
        case "beginTagGesture":
            guard !tagGesturePending && !tagGestureLocked else { return .handled }
            tagGesturePending = true
            tagPickerCursor.activate(panel)
            tryLockTagGesture()
            if tagGesturePending {
                let timeout = DispatchWorkItem { [weak self] in self?.cancelTagGesture() }
                tagGestureActivationTimeout = timeout
                DispatchQueue.main.asyncAfter(deadline: .now() + 1, execute: timeout)
            }
        case "endTagGesture": releaseTagGesture()
        case "startHotkeyCapture": hotkey.startCapture()
        case "cancelHotkeyCapture": hotkey.cancelCapture()
        case "resetBoardFrame":
            if let screen = BoardPlacementCalculator.dominantScreen(for: placementFrame, in: screens),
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
            return .unhandled
        case "quitApp": NSApp.terminate(nil)
        case "updatePref":
            guard let key = payload["key"] as? String else { throw invalidPreference() }
            let value = payload["value"]
            try BoardPreferences.validateUpdate(key: key, value: value)
            switch key {
            case "theme":
                let theme = BoardTheme(rawValue: value as? String ?? "")!
                preferences.theme = theme
                applyAppearance()
                emitAppearance()
            case "displayAnchor":
                let anchor = BoardDisplayAnchor(rawValue: value as? String ?? "")!
                preferences.displayAnchor = anchor
                applyPlacement(anchor: anchor)
            case "archivePurgeDays":
                let days = value as? Int ?? 0
                preferences.archivePurgeDays = days
            case "launchAtLogin":
                let enabled = value as? Bool ?? false
                try launch.setEnabled(enabled)
                preferences.defaults.set(enabled, forKey: "launchAtLogin")
            default: return .unhandled
            }
        default: return .unhandled
        }
        return .handled
    }

    public func stop() {
        cancelTagGesture()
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

    @objc private func tryLockTagGesture() {
        guard tagGesturePending, tagPickerCursor.isFocused(panel) else { return }
        tagGestureActivationTimeout?.cancel()
        tagGestureActivationTimeout = nil
        do { try tagPickerCursor.lock() }
        catch { cancelTagGesture(); onError?(error); return }
        tagGesturePending = false
        tagGestureLocked = true
        tagGestureMonitor = NSEvent.addLocalMonitorForEvents(matching: [.mouseMoved, .leftMouseDragged, .rightMouseDragged, .leftMouseDown, .leftMouseUp, .rightMouseDown, .rightMouseUp, .scrollWheel, .keyDown]) { [weak self] event in
            guard let self, self.tagGestureLocked else { return event }
            if event.type == .rightMouseDown || (event.type == .keyDown && event.keyCode == 53) {
                self.cancelTagGesture()
            } else if event.type == .leftMouseDown {
                self.onEvent?("tagGestureInput", ["kind": "confirm"])
            } else if event.type == .scrollWheel {
                self.onEvent?("tagGestureInput", ["kind": "scroll", "dy": event.scrollingDeltaY])
            } else if [.mouseMoved, .leftMouseDragged, .rightMouseDragged].contains(event.type) {
                self.onEvent?("tagGestureInput", ["kind": "move", "dx": event.deltaX, "dy": event.deltaY])
            } else if event.type == .keyDown { return event }
            return nil
        }
        onEvent?("tagGestureDidBegin", [:])
    }

    @objc private func cancelTagGesture() {
        let wasActive = tagGesturePending || tagGestureLocked
        releaseTagGesture()
        if wasActive { onEvent?("tagGestureDidCancel", [:]) }
    }

    private func releaseTagGesture() {
        tagGestureActivationTimeout?.cancel()
        tagGestureActivationTimeout = nil
        tagGesturePending = false
        if let monitor = tagGestureMonitor { NSEvent.removeMonitor(monitor) }
        tagGestureMonitor = nil
        tagPickerCursor.unlock()
        tagGestureLocked = false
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

    private var placementFrame: CGRect { (panel as? BoardPresenting)?.placementFrame ?? panel.frame }

    private func setPlacementFrame(_ frame: CGRect) {
        if let board = panel as? BoardPresenting {
            board.setPlacementFrame(frame)
        } else {
            panel.setFrame(frame, display: true)
        }
    }

    private func reveal() {
        if let anchor = BoardPlacementCalculator.revealAnchor(frame: placementFrame, screens: screens, anchor: preferences.displayAnchor, mouseLocation: NSEvent.mouseLocation) {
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
            frameAnimationGeneration += 1
            let generation = frameAnimationGeneration
            let target = (panel as? BoardPresenting)?.presentedFrame(for: placement.frame) ?? placement.frame
            boardFrameAnimator.animateFrame(of: panel, from: panel.frame, to: target) { [weak self] in
                // NSViewAnimation 停止后仍会补发完成回调，代数不符的迟到完成必须忽略
                guard let self, generation == self.frameAnimationGeneration else { return }
                self.setPlacementFrame(placement.frame)
                self.rememberFrame()
            }
        } else {
            setPlacementFrame(placement.frame)
        }
        applyingFrame = false
    }

    private func cancelFrameAnimation() {
        frameAnimationGeneration += 1
        boardFrameAnimator.cancelAnimation()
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
        guard let target = BoardPlacementCalculator.dominantScreen(for: placementFrame, in: screens) else { return }
        preferences.placement = BoardPlacementCalculator.remember(frame: placementFrame, screen: target)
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
