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
    private var backgroundNames: Set<String> = []
    private var needsThemeReset = false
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
        if window.isVisible { window.orderOut(nil) }
        else {
            window.makeKeyAndOrderFront(nil)
            webView.evaluateJavaScript("window.__paletteEvent?.({type:'opened',preview:'\(preview)'})", completionHandler: nil)
        }
    }

    func windowWillClose(_ notification: Notification) { window.orderOut(nil) }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(navigationAction.request.url?.absoluteString == "gboard://app/palette.html" ? .allow : .cancel)
    }

    private func appearanceChanged() {
        let current = board.effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? "dark" : "light"
        guard current != theme else { return }
        theme = current
        needsThemeReset = true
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
            let backgrounds = payload["backgrounds"] as? [String] ?? []
            guard Set(backgrounds).isSubset(of: Set(requested)) else { throw failure("背景名称无效") }
            names.formUnion(requested)
            backgroundNames.formUnion(backgrounds)
            if needsThemeReset {
                _ = try await boardScript("for (const name of names) document.body.style.removeProperty(name);", ["names": Array(backgroundNames)])
                needsThemeReset = false
            }
            let expectedTheme = theme
            let values = try await boardScript("""
                for (let i = 0; i < 150 && document.body.dataset.theme !== expectedTheme; i++) await new Promise(resolve => setTimeout(resolve, 20));
                if (document.body.dataset.theme !== expectedTheme) throw new Error('Theme did not update');
                const result = {};
                const probe = document.createElement('span');
                document.body.appendChild(probe);
                for (const name of names) {
                    probe.style.color = `var(${name})`;
                    const color = getComputedStyle(probe).color;
                    result[name] = color.startsWith('rgba(') ? color : color.replace(/^rgb\\((.*)\\)$/, 'rgba($1, 1)');
                }
                probe.remove();
                return result;
                """, ["names": requested, "expectedTheme": expectedTheme]) as? [String: String] ?? [:]
            return ["theme": expectedTheme, "tokens": values, "backdrop": ["front": shade(board.frontPlateShade), "desktop": shade(board.desktopPlateShade)], "preview": preview]
        case "writeToken":
            guard let name = payload["name"] as? String, names.contains(name), let value = payload["value"] as? String else { throw failure("颜色无效") }
            _ = try await boardScript("if (!CSS.supports('color', value)) throw new Error('Invalid color'); document.body.style.setProperty(name, value);", ["name": name, "value": value])
        case "resetTokens": try await resetTokens()
        case "writeBackdrop":
            guard let state = payload["state"] as? String, let color = payload["color"] as? [String: Double], let red = color["r"], let green = color["g"], let blue = color["b"], let opacity = payload["opacity"] as? Double, [red, green, blue, opacity].allSatisfy({ (0...1).contains($0) }) else { throw failure("底板颜色无效") }
            let shade = BoardPlateShade(red: red, green: green, blue: blue, opacity: opacity)
            if state == "front" { board.frontPlateShade = shade }
            else if state == "desktop" { board.desktopPlateShade = shade }
            else { throw failure("底板状态无效") }
        case "resetBackdrop": resetBackdrop()
        case "setPreview":
            guard let requested = payload["preview"] as? String, ["front", "desktop"].contains(requested) else { throw failure("预览状态无效") }
            board.keepsFrontOnResignKey = requested == "front"
            if requested == "front" { board.showFront(); window.makeKeyAndOrderFront(nil) }
            else if board.isFront { board.returnToDesktop() }
        case "copy":
            guard let text = payload["text"] as? String else { throw failure("参数无效") }
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(text, forType: .string)
        case "resetAll": try await resetTokens(); resetBackdrop()
        default: throw failure("未知命令")
        }
        return [:]
    }

    private func resetBackdrop() {
        board.frontPlateShade = BoardPresentationSpring.frontShade
        board.desktopPlateShade = BoardPresentationSpring.desktopShade
    }

    private func shade(_ shade: BoardPlateShade) -> [String: CGFloat] {
        ["r": shade.red, "g": shade.green, "b": shade.blue, "opacity": shade.opacity]
    }

    private func failure(_ message: String) -> NSError {
        NSError(domain: "GboardPalette", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
    }
}
#endif
