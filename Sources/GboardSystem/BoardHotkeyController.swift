import AppKit
import Carbon.HIToolbox

@MainActor
public final class BoardHotkeyController {
    public var onSummon: (() -> Void)?
    public var onCapture: ((BoardHotkey) -> Void)?
    public var onCaptureError: ((Error) -> Void)?
    public var onCaptureCancel: (() -> Void)?
    private var hotkeyRef: EventHotKeyRef?
    private var eventHandler: EventHandlerRef?
    private var monitor: Any?
    private var activeHotkey: BoardHotkey?

    public init() {}

    public func register(_ hotkey: BoardHotkey) throws {
        if eventHandler == nil {
            var event = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
            let context = Unmanaged.passUnretained(self).toOpaque()
            let result = InstallEventHandler(GetApplicationEventTarget(), { _, _, context in
                guard let context else { return OSStatus(eventNotHandledErr) }
                MainActor.assumeIsolated {
                    Unmanaged<BoardHotkeyController>.fromOpaque(context).takeUnretainedValue().onSummon?()
                }
                return noErr
            }, 1, &event, context, &eventHandler)
            guard result == noErr else { throw NSError(domain: "GboardHotkey", code: Int(result)) }
        }
        if hotkeyRef != nil && activeHotkey == hotkey { return }
        var newReference: EventHotKeyRef?
        let result = RegisterEventHotKey(hotkey.keyCode, hotkey.modifiers, EventHotKeyID(signature: 0x47425244, id: 1), GetApplicationEventTarget(), 0, &newReference)
        guard result == noErr else { throw NSError(domain: "GboardHotkey", code: Int(result)) }
        if let hotkeyRef { UnregisterEventHotKey(hotkeyRef) }
        hotkeyRef = newReference
        activeHotkey = hotkey
    }

    public func startCapture() {
        cancelCapture()
        if let hotkeyRef { UnregisterEventHotKey(hotkeyRef) }
        hotkeyRef = nil
        monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self else { return event }
            if event.keyCode == 53 {
                // 此处吞掉 Esc 后网页收不到按键，必须另行通知它退出录制态
                self.cancelCapture()
                self.onCaptureCancel?()
                return nil
            }
            let flags = event.modifierFlags.intersection([.command, .control, .option, .shift])
            guard !flags.intersection([.command, .control, .option]).isEmpty else { return nil }
            var modifiers: UInt32 = 0
            var label = ""
            if flags.contains(.control) { modifiers |= UInt32(controlKey); label += "⌃" }
            if flags.contains(.option) { modifiers |= UInt32(optionKey); label += "⌥" }
            if flags.contains(.shift) { modifiers |= UInt32(shiftKey); label += "⇧" }
            if flags.contains(.command) { modifiers |= UInt32(cmdKey); label += "⌘" }
            label += " "
            label += event.keyCode == 49 ? "Space" : (event.charactersIgnoringModifiers?.uppercased() ?? "\(event.keyCode)")
            let hotkey = BoardHotkey(keyCode: UInt32(event.keyCode), modifiers: modifiers, label: label)
            do {
                try self.register(hotkey)
                self.cancelCapture()
                self.onCapture?(hotkey)
            } catch { self.onCaptureError?(error) }
            return nil
        }
    }

    public func cancelCapture() {
        if let monitor { NSEvent.removeMonitor(monitor) }
        monitor = nil
        if hotkeyRef == nil, let activeHotkey {
            do { try register(activeHotkey) }
            catch { onCaptureError?(error) }
        }
    }

    public func stop() {
        cancelCapture()
        if let hotkeyRef { UnregisterEventHotKey(hotkeyRef) }
        if let eventHandler { RemoveEventHandler(eventHandler) }
        hotkeyRef = nil
        eventHandler = nil
    }
}
