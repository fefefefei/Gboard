import AppKit
import CoreGraphics

@MainActor
public protocol TagPickerCursor: AnyObject {
    func activate(_ panel: NSPanel)
    func isFocused(_ panel: NSPanel) -> Bool
    func lock() throws
    func unlock()
}

@MainActor
public final class NativeTagPickerCursor: TagPickerCursor {
    private var hiddenDisplay: CGDirectDisplayID?

    public init() {}

    public func activate(_ panel: NSPanel) {
        panel.orderFrontRegardless()
        NSApp.activate(ignoringOtherApps: true)
        panel.makeKeyAndOrderFront(nil)
    }

    public func isFocused(_ panel: NSPanel) -> Bool { NSApp.isActive && panel.isKeyWindow }

    public func lock() throws {
        guard hiddenDisplay == nil else { return }
        guard CGAssociateMouseAndMouseCursorPosition(0) == .success else { throw failure() }
        let display = CGMainDisplayID()
        guard CGDisplayHideCursor(display) == .success else {
            CGAssociateMouseAndMouseCursorPosition(1)
            throw failure()
        }
        hiddenDisplay = display
    }

    public func unlock() {
        CGAssociateMouseAndMouseCursorPosition(1)
        // Quartz 的隐藏计数必须与本次成功隐藏的显示器一一配平。
        if let display = hiddenDisplay { CGDisplayShowCursor(display) }
        hiddenDisplay = nil
    }

    private func failure() -> Error {
        NSError(domain: "GboardTagPicker", code: 1, userInfo: [NSLocalizedDescriptionKey: "无法锁定光标"])
    }
}
