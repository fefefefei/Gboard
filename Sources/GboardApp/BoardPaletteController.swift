#if DEBUG
import AppKit
import WebKit

@MainActor
final class BoardPaletteController: NSObject, WKScriptMessageHandler, WKNavigationDelegate, NSWindowDelegate {
    private let board: DesktopBoard
    private let resourceHandler: BoardResourceHandler
    private(set) var webView: WKWebView!
    private(set) var window: NSWindow!
    private var names: Set<String> = []
    private var theme: String
    private var preview: String { board.isFront ? "front" : "desktop" }
    private var queue: Task<Void, Never>?

    init(board: DesktopBoard) {
        self.board = board
        self.theme = board.effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? "dark" : "light"
        self.resourceHandler = BoardResourceHandler(root: Bundle.main.resourceURL!.appendingPathComponent("WebUI", isDirectory: true))
        super.init()
        let configuration = WKWebViewConfiguration()
        configuration.setURLSchemeHandler(resourceHandler, forURLScheme: "gboard")
        configuration.userContentController.add(self, name: "GboardPalette")
        webView = WKWebView(frame: NSRect(x: 0, y: 0, width: 340, height: 740), configuration: configuration)
        webView.navigationDelegate = self
        window = NSWindow(contentRect: webView.frame, styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
        window.title = "Gboard 调色盘"
        window.isReleasedWhenClosed = false
        window.contentView = webView
        window.delegate = self
        board.onEffectiveAppearanceChange = { [weak self] in self?.appearanceChanged() }
        board.onClose = { [weak self] in self?.stop() }
        webView.load(URLRequest(url: URL(string: "gboard://app/palette.html")!))
    }

    func stop() {
        board.onEffectiveAppearanceChange = nil
        board.onClose = nil
        board.keepsFrontOnResignKey = false
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "GboardPalette")
        window.close()
    }

    func toggle() {
        if window.isVisible {
            window.orderOut(nil)
        } else {
            window.makeKeyAndOrderFront(nil)
            webView.evaluateJavaScript("window.__paletteEvent?.({type:'opened',preview:'\(preview)'})", completionHandler: nil)
        }
    }

    func windowWillClose(_ notification: Notification) {
        window.orderOut(nil)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(navigationAction.request.url?.absoluteString == "gboard://app/palette.html" ? .allow : .cancel)
    }

    private func appearanceChanged() {
        let current = board.effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? "dark" : "light"
        guard current != theme else { return }
        theme = current
        webView.evaluateJavaScript("window.__paletteEvent?.({type:'themeChanged'})")
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let payload = message.body as? [String: Any], let id = payload["id"], let command = payload["command"] as? String else { return }
        let previous = queue
        queue = Task { [weak self] in
            await previous?.value
            guard let self else { return }
            var reply: [String: Any] = ["id": id]
            do {
                reply.merge(try await self.perform(command: command, payload: payload)) { _, new in new }
                reply["ok"] = true
            } catch {
                reply["ok"] = false
                reply["error"] = error.localizedDescription
            }
            guard let data = try? JSONSerialization.data(withJSONObject: reply), let json = String(data: data, encoding: .utf8) else { return }
            self.webView.evaluateJavaScript("window.__paletteReply?.(\(json))", completionHandler: nil)
        }
    }

    private func boardScript(_ script: String, _ arguments: [String: Any] = [:]) async throws -> Any? {
        guard !board.webView.isLoading, board.webView.url?.absoluteString == "gboard://app/index.html" else { throw failure("看板尚未加载完成") }
        return try await board.webView.callAsyncJavaScript(script, arguments: arguments, in: nil, contentWorld: .page)
    }

    private func resetTokens() async throws {
        _ = try await boardScript("for (const name of names) document.body.style.removeProperty(name);", ["names": Array(names)])
    }

    func perform(command: String, payload: [String: Any]) async throws -> [String: Any] {
        switch command {
        case "read":
            guard let requested = payload["names"] as? [String], requested.allSatisfy({ $0.range(of: "^--[a-z0-9-]+$", options: .regularExpression) != nil }) else { throw failure("颜色名称无效") }
            names.formUnion(requested)
            let values = try await boardScript("""
                const result = {};
                const probe = document.createElement('span');
                probe.style.setProperty('transition', 'none', 'important');
                document.body.appendChild(probe);
                for (const name of names) {
                    probe.style.color = `var(${name})`;
                    const color = getComputedStyle(probe).color;
                    result[name] = color.startsWith('rgba(') ? color : color.replace(/^rgb\\((.*)\\)$/, 'rgba($1, 1)');
                }
                probe.remove();
                return result;
                """, ["names": requested]) as? [String: String] ?? [:]
            return [
                "theme": theme,
                "tokens": values,
                "glass": [
                    "style": glassMaterial.style,
                    "tint": ["r": glassMaterial.tintRed, "g": glassMaterial.tintGreen, "b": glassMaterial.tintBlue, "opacity": glassMaterial.tintOpacity],
                    "scrim": glassMaterial.scrim,
                    "tintReduced": glassMaterial.tintOpacityReduced
                ],
                "backdrop": [
                    "blur": glassMaterial.blur,
                    "saturation": glassMaterial.saturation,
                    "brightness": glassMaterial.brightness,
                    "contrast": glassMaterial.contrast
                ],
                "preview": preview
            ]
        case "writeToken":
            guard let name = payload["name"] as? String, names.contains(name), let value = payload["value"] as? String else { throw failure("颜色无效") }
            _ = try await boardScript("if (!CSS.supports('color', value)) throw new Error('Invalid color'); document.body.style.setProperty(name, value);", ["name": name, "value": value])
        case "resetTokens": try await resetTokens()
        case "setGlassStyle":
            guard let style = payload["style"] as? String, ["clear", "regular"].contains(style) else { throw failure("玻璃样式无效") }
            glassMaterial.style = style
        case "writeGlassTint":
            guard let color = payload["color"] as? [String: Double], let red = color["r"], let green = color["g"], let blue = color["b"], let opacity = payload["opacity"] as? Double, [red, green, blue, opacity].allSatisfy({ (0...1).contains($0) }) else { throw failure("玻璃着色无效") }
            var material = glassMaterial
            material.tintRed = red
            material.tintGreen = green
            material.tintBlue = blue
            material.tintOpacity = opacity
            glassMaterial = material
        case "setGlassScrim":
            guard let scrim = payload["scrim"] as? Int, (0...2).contains(scrim) else { throw failure("压暗状态无效") }
            glassMaterial.scrim = scrim
        case "setGlassTintReduced":
            guard let reduced = payload["reduced"] as? Bool else { throw failure("降透开关无效") }
            glassMaterial.tintOpacityReduced = reduced
        case "writeBackdrop":
            guard let blur = payload["blur"] as? Double, (0...60).contains(blur),
                  let saturation = payload["saturation"] as? Double, (0...3).contains(saturation),
                  let brightness = payload["brightness"] as? Double, (-0.5...0.5).contains(brightness),
                  let contrast = payload["contrast"] as? Double, (0.5...2).contains(contrast) else {
                throw failure("背景滤镜参数无效")
            }
            var material = glassMaterial
            material.blur = blur
            material.saturation = saturation
            material.brightness = brightness
            material.contrast = contrast
            glassMaterial = material
        case "setPreview":
            guard let requested = payload["preview"] as? String, ["front", "desktop"].contains(requested) else { throw failure("预览状态无效") }
            board.keepsFrontOnResignKey = requested == "front"
            if requested == "front" { board.showFront(); window.makeKeyAndOrderFront(nil) }
            else if board.isFront { board.returnToDesktop() }
        case "copy":
            guard let text = payload["text"] as? String else { throw failure("参数无效") }
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(text, forType: .string)
        case "resetAll": try await resetTokens(); resetGlass()
        default: throw failure("未知命令")
        }
        return [:]
    }

    private var glassMaterial: BoardGlassMaterial {
        get { theme == "dark" ? board.darkGlass : board.lightGlass }
        set {
            if theme == "dark" { board.darkGlass = newValue }
            else { board.lightGlass = newValue }
        }
    }

    private func resetGlass() {
        board.darkGlass = BoardPresentationSpring.darkGlass
        board.lightGlass = BoardPresentationSpring.lightGlass
    }

    private func failure(_ message: String) -> NSError {
        NSError(domain: "GboardPalette", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
    }
}
#endif
