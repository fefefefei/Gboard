import AppKit
import WebKit
import Darwin

final class DesktopBoard: NSPanel {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
}

final class Prototype: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate {
    var board: DesktopBoard!
    var controls: NSPanel!
    var web: WKWebView!
    var label: NSTextField!
    var variant = 0
    let variants = ["A", "B", "C"]
    var monitor: Any?
    var pointerMonitor: Any?
    var pointerLocked = false

    func lockPointer(_ locked: Bool) {
        guard locked != pointerLocked else { return }
        pointerLocked = locked
        CGAssociateMouseAndMouseCursorPosition(locked ? 0 : 1)
        if locked { CGDisplayHideCursor(CGMainDisplayID()) } else { CGDisplayShowCursor(CGMainDisplayID()) }
    }
    func applicationWillResignActive(_ notification: Notification) {
        lockPointer(false)
        web.evaluateJavaScript("window.prototypeLab?.view('editor')", completionHandler: nil)
    }
    func applicationWillTerminate(_ notification: Notification) { lockPointer(false) }


    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)
        board = DesktopBoard(contentRect: NSRect(x: 0, y: 0, width: 364, height: 382), styleMask: [.borderless, .nonactivatingPanel, .resizable], backing: .buffered, defer: false)
        board.title = "Gboard #30 / #31 · THROWAWAY"
        board.isReleasedWhenClosed = false; board.isOpaque = false; board.backgroundColor = .clear; board.hasShadow = false
        board.minSize = NSSize(width: 364, height: 382)
        board.level = .floating; board.center()
        board.appearance = NSAppearance(named: .darkAqua)
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.add(self, name: "prototypeLab")
        web = WKWebView(frame: NSRect(origin: .zero, size: board.frame.size), configuration: config)
        web.setValue(false, forKey: "drawsBackground")
        web.autoresizingMask = [.width, .height]; web.navigationDelegate = self
        if #available(macOS 26.0, *) {
            let glass = NSGlassEffectView(frame: web.frame)
            glass.cornerRadius = 28; glass.style = .regular; glass.contentView = web; board.contentView = glass
        } else {
            let material = NSVisualEffectView(frame: web.frame)
            material.material = .hudWindow; material.blendingMode = .behindWindow; material.state = .active
            material.wantsLayer = true; material.layer?.cornerRadius = 28; material.layer?.masksToBounds = true
            material.addSubview(web); board.contentView = material
        }
        let root = Bundle.main.resourceURL!.appendingPathComponent("WebUI")
        web.loadFileURL(root.appendingPathComponent("index.html").appending(queryItems: [URLQueryItem(name: "variant", value: "A")]), allowingReadAccessTo: root)
        pointerMonitor = NSEvent.addLocalMonitorForEvents(matching: [.mouseMoved, .leftMouseDragged, .rightMouseDown]) { [weak self] event in
            guard let self, self.pointerLocked else { return event }
            if event.type == .rightMouseDown {
                self.lockPointer(false)
                self.web.evaluateJavaScript("window.prototypeCancelPicker?.()", completionHandler: nil)
            } else {
                self.web.evaluateJavaScript("window.prototypePointerDelta?.(\(event.deltaX), \(event.deltaY))", completionHandler: nil)
            }
            return nil
        }
        board.acceptsMouseMovedEvents = true
        makeControls()
        board.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self, event.modifierFlags.contains(.command) else { return event }
            switch event.charactersIgnoringModifiers {
            case "1": self.variant = 0; self.run("variant('A')"); return nil
            case "2": self.variant = 1; self.run("variant('B')"); return nil
            case "3": self.variant = 2; self.run("variant('C')"); return nil
            case "4": self.size(364, 382); return nil
            case "5": self.size(752, 382); return nil
            case "6": self.size(752, 518); return nil
            case "7": self.run("view('editor')"); return nil
            case "8": self.run("view('settings')"); return nil
            case "9": self.mapping(); return nil
            case "q": NSApp.terminate(nil); return nil
            default: return event
            }
        }
        print("THROWAWAY #30 / #31 — A 架构；364×382 / 752×382 / 752×518；无生产桥接。")
    }
    func makeControls() {
        let screen = NSScreen.main!.visibleFrame
        controls = NSPanel(contentRect: NSRect(x: screen.midX - 440, y: max(screen.minY + 12, board.frame.minY - 160), width: 880, height: 124), styleMask: [.titled, .nonactivatingPanel], backing: .buffered, defer: false)
        controls.title = "THROWAWAY #30 / #31 · 实验仪器（非产品入口）"
        controls.isReleasedWhenClosed = false; controls.level = .floating
        let stack = NSStackView(); stack.orientation = .vertical; stack.spacing = 6
        let first = NSStackView(); first.spacing = 6
        for (text, selector) in [("364×382", #selector(small)), ("752×382", #selector(wide)), ("752×518", #selector(large)), ("编辑器", #selector(editor)), ("设置", #selector(settings)), ("选色映射", #selector(mapping)), ("吸附", #selector(snap)), ("0.25×", #selector(slow)), ("减弱动态", #selector(reduce)), ("浅/深", #selector(theme))] {
            first.addArrangedSubview(NSButton(title: text, target: self, action: selector))
        }
        let second = NSStackView(); second.spacing = 8
        for (text, selector) in [("Overview", #selector(overview)), ("Plans", #selector(plans)), ("Overdue", #selector(overdue)), ("Archive", #selector(archive)), ("重置", #selector(reset)), ("完整状态", #selector(report)), ("退出", #selector(quit))] {
            second.addArrangedSubview(NSButton(title: text, target: self, action: selector))
        }
        label = NSTextField(wrappingLabelWithString: "加载中")
        label.font = .monospacedSystemFont(ofSize: 10, weight: .regular)
        stack.addArrangedSubview(first); stack.addArrangedSubview(second); stack.addArrangedSubview(label)
        stack.frame = NSRect(x: 12, y: 4, width: 856, height: 112)
        controls.contentView?.addSubview(stack); controls.orderFrontRegardless()
    }
    func run(_ command: String) {
        web.evaluateJavaScript("window.prototypeLab?.\(command)") { _, error in if let error { print(error) } }
        board.makeKeyAndOrderFront(nil)
    }
    func size(_ width: CGFloat, _ height: CGFloat) {
        let center = CGPoint(x: board.frame.midX, y: board.frame.midY)
        board.setFrame(NSRect(x: center.x - width / 2, y: center.y - height / 2, width: width, height: height), display: true)
        run("state")
    }
    @objc func previous() { variant = (variant + 2) % 3; run("variant('\(variants[variant])')") }
    @objc func next() { variant = (variant + 1) % 3; run("variant('\(variants[variant])')") }
    @objc func small() { size(364, 382) }
    @objc func wide() { size(752, 382) }
    @objc func large() { size(752, 518) }
    @objc func editor() { run("view('editor')") }
    @objc func settings() { run("view('settings')") }
    @objc func overview() { run("view('overview')") }
    @objc func plans() { run("view('plans')") }
    @objc func overdue() { run("view('overdue')") }
    @objc func archive() { run("view('archive')") }
    @objc func mapping() { run("mapping()") }
    @objc func snap() { run("snap()") }
    @objc func slow() { run("slow()") }
    @objc func reduce() { run("reduce()") }
    @objc func theme() { run("theme()") }
    @objc func reset() { web.reload() }
    @objc func report() { run("state") }
    @objc func quit() { NSApp.terminate(nil) }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let payload = message.body as? [String: Any] else { return }
        if payload["kind"] as? String == "pointer", let locked = payload["locked"] as? Bool { lockPointer(locked) }
        if payload["kind"] as? String == "size", let w = payload["width"] as? Double, let h = payload["height"] as? Double { size(w, h) }
        if let summary = payload["summary"] as? String { label?.stringValue = summary }
        if let json = payload["json"] as? String { print(json) }
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(navigationAction.request.url?.isFileURL == true ? .allow : .cancel)
    }
}

setbuf(stdout, nil)
let application = NSApplication.shared
let prototype = Prototype()
application.delegate = prototype
application.run()
