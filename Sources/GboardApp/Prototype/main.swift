import AppKit
import SwiftUI
import WebKit
import Darwin

let titles = ["早间服药", "每日写作 30 分钟", "周五桌面整理"]
let notes = ["温水送服，饭后 15 分钟", "先写草稿不回头改", "归档下载目录与截图"]
let springStiffness = 260.0
let springDamping = 24.0
let boardCornerRadius = 28.0
let tagColors: [Color] = [.green, .blue, .yellow]

final class PrototypeState: ObservableObject {
    @Published var light = false
    @Published var focus: Int? = nil
    @Published var editor = false
    @Published var dock = false
    @Published var alert = false
    @Published var title = ""
    @Published var note = ""
    @Published var slow = false
    @Published var reduce = false
    var animation: Animation { .interpolatingSpring(mass: 1, stiffness: springStiffness, damping: reduce ? 2 * sqrt(springStiffness) : springDamping).speed(slow ? 0.25 : 1) }
    func report() {
        print("B state: focus=\(String(describing: focus)), editor=\(editor), dock=\(dock), alert=\(alert), title=\(title), note=\(note), light=\(light), slow=\(slow), reduce=\(reduce)")
    }
}

struct Lucide: Shape {
    let name: String
    func path(in rect: CGRect) -> Path {
        var p = Path()
        switch name {
        case "plus":
            p.move(to: CGPoint(x: 12, y: 5)); p.addLine(to: CGPoint(x: 12, y: 19))
            p.move(to: CGPoint(x: 5, y: 12)); p.addLine(to: CGPoint(x: 19, y: 12))
        case "arrow":
            p.move(to: CGPoint(x: 5, y: 12)); p.addLine(to: CGPoint(x: 19, y: 12))
            p.move(to: CGPoint(x: 12, y: 5)); p.addLines([CGPoint(x: 19, y: 12), CGPoint(x: 12, y: 19)])
        case "activity":
            p.move(to: CGPoint(x: 22, y: 12)); p.addLines([CGPoint(x: 18, y: 12), CGPoint(x: 15, y: 21), CGPoint(x: 9, y: 3), CGPoint(x: 6, y: 12), CGPoint(x: 2, y: 12)])
        case "pen":
            p.move(to: CGPoint(x: 12, y: 19)); p.addLine(to: CGPoint(x: 22, y: 19))
            p.move(to: CGPoint(x: 16.5, y: 3.5)); p.addLines([CGPoint(x: 20.5, y: 7.5), CGPoint(x: 7, y: 21), CGPoint(x: 3, y: 21), CGPoint(x: 3, y: 17), CGPoint(x: 16.5, y: 3.5)])
        case "home":
            p.move(to: CGPoint(x: 3, y: 10)); p.addLines([CGPoint(x: 12, y: 3), CGPoint(x: 21, y: 10), CGPoint(x: 21, y: 21), CGPoint(x: 3, y: 21), CGPoint(x: 3, y: 10)])
            p.move(to: CGPoint(x: 9, y: 21)); p.addLines([CGPoint(x: 9, y: 12), CGPoint(x: 15, y: 12), CGPoint(x: 15, y: 21)])
        case "bell":
            p.move(to: CGPoint(x: 18, y: 8)); p.addCurve(to: CGPoint(x: 6, y: 8), control1: CGPoint(x: 18, y: 0), control2: CGPoint(x: 6, y: 0))
            p.addCurve(to: CGPoint(x: 3, y: 17), control1: CGPoint(x: 6, y: 15), control2: CGPoint(x: 3, y: 17))
            p.addLine(to: CGPoint(x: 21, y: 17)); p.addCurve(to: CGPoint(x: 18, y: 8), control1: CGPoint(x: 21, y: 17), control2: CGPoint(x: 18, y: 15))
            p.move(to: CGPoint(x: 10, y: 21)); p.addQuadCurve(to: CGPoint(x: 14, y: 21), control: CGPoint(x: 12, y: 23))
        default:
            p.addEllipse(in: CGRect(x: 3, y: 3, width: 18, height: 18))
        }
        return p.applying(CGAffineTransform(scaleX: rect.width / 24, y: rect.height / 24))
    }
}

@available(macOS 26.0, *)
struct DesktopBoard: View {
    @ObservedObject var state: PrototypeState
    func symbol(_ name: String, action: @escaping () -> Void) -> some View {
        Button { withAnimation(state.animation) { action(); state.report() } } label: {
            Lucide(name: name).stroke(style: StrokeStyle(lineWidth: 1.8, lineCap: .round, lineJoin: .round)).frame(width: 16, height: 16).frame(width: 36, height: 36)
        }.accessibilityLabel(["plus": "新建事件", "bell": "提醒", "arrow": "确认", "circle": "Perspective Dock"][name] ?? name).buttonStyle(.plain).glassEffect(.regular.interactive(), in: Circle())
    }
    var body: some View {
        VStack(spacing: 14) {
            HStack {
                GlassEffectContainer(spacing: 12) {
                    HStack(spacing: 8) {
                        symbol("circle") { state.dock.toggle() }
                        if state.dock {
                            Text("计划").font(.caption).padding(10).glassEffect()
                            Text("归档箱").font(.caption).padding(10).glassEffect()
                        }
                    }
                }
                Spacer()
                symbol("plus") { state.editor.toggle() }
            }.frame(height: 48)
            if state.editor {
                VStack(spacing: 24) {
                    TextField("", text: $state.title).font(.title2).textFieldStyle(.plain)
                    TextEditor(text: $state.note).scrollContentBackground(.hidden).frame(height: 120)
                    HStack {
                        ForEach(0..<3) { i in
                            Circle().fill(tagColors[i].gradient).frame(width: 36, height: 36)
                        }
                        Spacer()
                    }
                    Spacer()
                    HStack {
                        GlassEffectContainer(spacing: 16) {
                            HStack(spacing: 16) {
                                symbol("bell") { state.alert.toggle() }
                                if state.alert {
                                    Text("12:00").monospacedDigit().padding(12).glassEffect().transition(.scale.combined(with: .opacity))
                                }
                            }
                        }
                        Spacer()
                        symbol("arrow") { state.editor = false }
                    }
                }.padding(20)
            } else {
                HStack(alignment: .top, spacing: 14) {
                    Color.primary.opacity(0.035).frame(width: 48).clipShape(RoundedRectangle(cornerRadius: 20))
                    VStack(alignment: .leading, spacing: 10) {
                        Text("今日待办").font(.system(size: 12, weight: .medium)).foregroundStyle(.secondary).padding(.vertical, 6)
                        ForEach(0..<3) { i in
                            HStack(spacing: 8) {
                                Circle().fill(tagColors[i].gradient).frame(width: 20, height: 20).overlay { Lucide(name: ["activity", "pen", "home"][i]).stroke(style: StrokeStyle(lineWidth: 1.8, lineCap: .round, lineJoin: .round)).foregroundStyle(.white).frame(width: 11, height: 11) }
                                VStack(alignment: .leading, spacing: 8) {
                                    Text(titles[i]).font(.system(size: 14, weight: .medium))
                                    Text(notes[i]).font(.system(size: 12)).foregroundStyle(.secondary)
                                }
                                Spacer()
                                if state.focus == i {
                                    symbol("arrow") { state.title = titles[i]; state.note = notes[i]; state.editor = true }
                                }
                            }
                            .padding(12).frame(height: 76)
                            .background(state.light ? Color.white : Color(white: state.focus == i ? 0.145 : 0.122), in: RoundedRectangle(cornerRadius: 16))
                            .scaleEffect(state.focus == i ? 1.012 : 1)
                            .opacity(state.focus == nil || state.focus == i ? 1 : 0.5)
                            .onTapGesture { withAnimation(state.animation) { state.focus = state.focus == i ? nil : i; state.report() } }
                        }
                        Spacer()
                    }.padding(12).background(.primary.opacity(0.035), in: RoundedRectangle(cornerRadius: 20))
                }
            }
        }
        .padding(16).frame(maxWidth: .infinity, maxHeight: .infinity)
        .glassEffect(.regular, in: RoundedRectangle(cornerRadius: boardCornerRadius))
        .preferredColorScheme(state.light ? .light : .dark)
        .onChange(of: state.title) { state.report() }
        .onChange(of: state.note) { state.report() }
    }
}

final class BoardPanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
}

final class Prototype: NSObject, NSApplicationDelegate, WKNavigationDelegate, NSWindowDelegate {
    let state = PrototypeState()
    var panel: BoardPanel!
    var controls: NSPanel!
    var web: WKWebView!
    var a: NSView!
    var b: NSView!
    var status: NSTextField!
    var variant = "A"
    var fallback = false
    var front = true
    var scale: CGFloat = 1
    var velocity: CGFloat = 0
    var timer: Timer!
    var lastTime = CACurrentMediaTime()
    var monitor: Any?

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)
        state.reduce = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        panel = BoardPanel(contentRect: NSRect(x: 0, y: 0, width: 760, height: 518), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.appearance = NSAppearance(named: .darkAqua)
        panel.title = "Gboard #27 · Desktop Board"
        panel.isReleasedWhenClosed = false
        panel.isOpaque = false; panel.backgroundColor = .clear; panel.hasShadow = false
        panel.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle]
        panel.delegate = self
        panel.center()
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        web = WKWebView(frame: NSRect(origin: .zero, size: panel.frame.size), configuration: configuration)
        web.setValue(false, forKey: "drawsBackground")
        web.autoresizingMask = [.width, .height]
        web.navigationDelegate = self
        let root = Bundle.main.resourceURL!.appendingPathComponent("WebUI")
        web.loadFileURL(root.appendingPathComponent("index.html"), allowingReadAccessTo: root)
        if #available(macOS 26.0, *) {
            b = NSHostingView(rootView: DesktopBoard(state: state))
        }
        rebuildA()
        showVariant("A")
        makeControls()
        timer = Timer.scheduledTimer(withTimeInterval: 1 / 120, repeats: true) { [weak self] _ in self?.tick() }
        monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self else { return event }
            if event.modifierFlags.contains(.command) {
                switch event.charactersIgnoringModifiers {
                case "1": self.showVariant("A"); return nil
                case "2": self.showVariant("B"); return nil
                case "3": self.toggleFront(); return nil
                case "4": self.toggleSlow(); return nil
                case "5": self.toggleReduce(); return nil
                case "q": NSApp.terminate(nil); return nil
                default: break
                }
            }
            return event
        }
        NSApp.activate(ignoringOtherApps: true)
        print("THROWAWAY #27 — A/B fixture; no production bridge, database or preferences. macOS: \(ProcessInfo.processInfo.operatingSystemVersionString)")
    }
    func rebuildA() {
        web.removeFromSuperview()
        if #available(macOS 26.0, *), !fallback {
            let glass = NSGlassEffectView(frame: web.frame)
            glass.cornerRadius = boardCornerRadius; glass.style = .regular; glass.contentView = web
            a = glass
        } else {
            let material = NSVisualEffectView(frame: web.frame)
            material.material = .hudWindow; material.blendingMode = .behindWindow; material.state = .active
            material.wantsLayer = true; material.layer?.cornerRadius = boardCornerRadius; material.layer?.masksToBounds = true
            material.addSubview(web); a = material
        }
    }
    func showVariant(_ next: String) {
        guard next != "B" || b != nil else { print("B requires macOS 26+"); return }
        variant = next
        panel.contentView = next == "A" ? a : b
        panel.contentView?.frame = NSRect(origin: .zero, size: panel.frame.size)
        panel.contentView?.wantsLayer = true
        panel.contentView?.layer?.anchorPoint = CGPoint(x: 0.5, y: 0.5)
        panel.contentView?.layer?.position = CGPoint(x: panel.frame.width / 2, y: panel.frame.height / 2)
        panel.makeKeyAndOrderFront(nil)
        updateStatus()
        report()
    }
    func makeControls() {
        controls = NSPanel(contentRect: NSRect(x: panel.frame.minX, y: max(30, panel.frame.minY - 110), width: 760, height: 96), styleMask: [.titled, .nonactivatingPanel], backing: .buffered, defer: false)
        controls.title = "THROWAWAY #27 · 对比仪器（独立于 Desktop Board）"
        controls.isReleasedWhenClosed = false; controls.level = .floating
        let stack = NSStackView(); stack.orientation = .vertical; stack.spacing = 8
        let row = NSStackView(); row.spacing = 8
        for (title, selector) in [("A / B", #selector(switchVariant)), ("呼出 / 桌面", #selector(toggleFront)), ("A 降级", #selector(toggleFallback)), ("浅 / 深", #selector(toggleTheme)), ("0.25×", #selector(toggleSlow)), ("减弱动态", #selector(toggleReduce)), ("重置", #selector(reset)), ("状态", #selector(report)), ("退出", #selector(quit))] {
            row.addArrangedSubview(NSButton(title: title, target: self, action: selector))
        }
        status = NSTextField(labelWithString: "")
        stack.addArrangedSubview(row); stack.addArrangedSubview(status)
        stack.frame = NSRect(x: 10, y: 8, width: 740, height: 64)
        controls.contentView?.addSubview(stack)
        controls.orderFrontRegardless(); updateStatus()
    }
    func updateStatus() {
        status?.stringValue = "\(variant == "A" ? "A · AppKit + WebUI" : "B · SwiftUI + AppKit")  |  \(fallback && variant == "A" ? "降级材质" : "Liquid Glass")  |  \(front ? "前台" : "桌面")  |  \(state.slow ? "0.25×" : "1×")  |  reduce=\(state.reduce)"
    }
    @objc func switchVariant() { showVariant(variant == "A" ? "B" : "A") }
    @objc func toggleFront() {
        front.toggle()
        if front { NSApp.activate(ignoringOtherApps: true); panel.makeKeyAndOrderFront(nil) }
        updateStatus(); report()
    }
    @objc func toggleFallback() { fallback.toggle(); rebuildA(); showVariant(variant) }
    @objc func toggleTheme() {
        state.light.toggle()
        panel.appearance = NSAppearance(named: state.light ? .aqua : .darkAqua)
        web.evaluateJavaScript("window.prototypeTheme(\(state.light))", completionHandler: nil)
        updateStatus(); report()
    }
    @objc func toggleSlow() { state.slow.toggle(); syncMotion() }
    @objc func toggleReduce() { state.reduce.toggle(); syncMotion() }
    func syncMotion() {
        web.evaluateJavaScript("window.prototypeMotion(\(state.slow), \(state.reduce)); window.prototypeTheme(\(state.light))", completionHandler: nil)
        updateStatus(); report()
    }
    @objc func reset() {
        state.focus = nil; state.editor = false; state.dock = false; state.alert = false; state.title = ""; state.note = ""
        web.reload(); showVariant(variant)
    }
    @objc func quit() { NSApp.terminate(nil) }
    @objc func report() {
        print("variant=\(variant), fallback=\(fallback), front=\(front), scale=\(scale), velocity=\(velocity), frame=\(panel.frame)")
        if variant == "A" {
            web.evaluateJavaScript("JSON.stringify(window.prototypeState())") { result, error in print("A state: \(result ?? error as Any)") }
        } else { state.report() }
    }
    func tick() {
        let now = CACurrentMediaTime()
        let dt = min(now - lastTime, 1 / 30) * (state.slow ? 0.25 : 1)
        lastTime = now
        let target: CGFloat = front ? 1 : 0.96
        let damping: CGFloat = state.reduce ? 2 * sqrt(springStiffness) : springDamping
        let step = CGFloat(dt / 4)
        for _ in 0..<4 {
            velocity += (springStiffness * (target - scale) - damping * velocity) * step
            scale += velocity * step
        }
        panel.contentView?.layer?.setAffineTransform(CGAffineTransform(scaleX: scale, y: scale))
        if front {
            panel.level = .floating
        } else if abs(scale - target) < 0.0001 && abs(velocity) < 0.001 {
            panel.level = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.desktopIconWindow)) + 1)
        }
    }
    func applicationDidResignActive(_ notification: Notification) {
        if front { front = false; updateStatus() }
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { syncMotion() }
}

setbuf(stdout, nil)
let app = NSApplication.shared
let prototype = Prototype()
app.delegate = prototype
app.run()
