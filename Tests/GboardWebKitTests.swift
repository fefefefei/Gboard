import AppKit
import WebKit
import XCTest
@testable import Gboard

@MainActor
final class GboardWebKitTests: XCTestCase {
    func testNativeBoardUsesTransparencyWithoutBackdropFiltering() async throws {
        let board = DesktopBoard()
        defer { board.bridge.bootstrapProvider = nil; board.close() }
        #if compiler(>=6.2)
        if #available(macOS 26.0, *) {
            let shell = try XCTUnwrap(board.contentView?.subviews.first)
            let backdrop = try XCTUnwrap(board.backdropView)
            let glass = try XCTUnwrap(shell.subviews.compactMap { $0 as? NSGlassEffectView }.first)
            XCTAssertEqual(glass.cornerRadius, 28)
            XCTAssertEqual(glass.style, .clear, "the native glass shell must use the clear style")
            XCTAssertTrue(backdrop.superview === shell, "the backdrop must sit in the shell below the glass")
            XCTAssertTrue(board.webView.superview === shell, "the page must sit in the shell above the glass")
            let order = shell.subviews
            let backdropIndex = try XCTUnwrap(order.firstIndex(of: backdrop))
            let glassIndex = try XCTUnwrap(order.firstIndex(of: glass))
            let pageIndex = try XCTUnwrap(order.firstIndex(of: board.webView))
            XCTAssertLessThan(backdropIndex, glassIndex, "the backdrop must sit below the glass")
            XCTAssertLessThan(glassIndex, pageIndex, "the glass must sit below the page")
            XCTAssertEqual(order.count, 3, "the shell must hold only backdrop, glass, and webView without a veil")
            XCTAssertEqual(board.contentView?.subviews.count, 2, "the board must hold only the shell and the resize overlay")
            XCTAssertNotEqual(shell.layer?.masksToBounds, true, "the outer shell must not clip glass edge highlights")
            XCTAssertEqual(board.webView.layer?.cornerRadius, 28)
            XCTAssertTrue(board.webView.layer?.masksToBounds == true, "the page layer must clip to the board corners")
            XCTAssertTrue(board._hasActiveAppearance(), "the glass material must stay in the active appearance when the panel is not key")
        } else {
            XCTAssertTrue(board.contentView?.subviews.first is NSVisualEffectView)
        }
        #else
        XCTAssertTrue(board.contentView?.subviews.first is NSVisualEffectView)
        #endif
        let bootstrap = expectation(description: "native bootstrap")
        board.bridge.bootstrapProvider = { bootstrap.fulfill(); return [:] }
        board.load()
        await fulfillment(of: [bootstrap], timeout: 15)
        let result = try await board.webView.evaluateJavaScript("""
            (() => {
                const board = getComputedStyle(document.querySelector('.board-window'));
                return { filter: board.backdropFilter, prefixedFilter: board.webkitBackdropFilter,
                    background: board.backgroundColor, body: getComputedStyle(document.body).backgroundColor };
            })()
            """) as? [String: String]
        XCTAssertEqual(result?["filter"], "none")
        XCTAssertEqual(result?["prefixedFilter"], "none")
        XCTAssertEqual(result?["background"], "rgba(0, 0, 0, 0)")
        XCTAssertEqual(result?["body"], "rgba(0, 0, 0, 0)")
    }

    func testGlassMaterialFollowsAppearance() async throws {
        guard #available(macOS 26.0, *) else { return }
        let board = DesktopBoard()
        defer { board.close() }
        let shell = try XCTUnwrap(board.contentView?.subviews.first)
        let glass = try XCTUnwrap(shell.subviews.compactMap { $0 as? NSGlassEffectView }.first)
        let backdrop = try XCTUnwrap(board.backdropView)
        let boardAppearance = board.appearance
        addTeardownBlock { board.appearance = boardAppearance }

        board.appearance = try XCTUnwrap(NSAppearance(named: .darkAqua))
        try await waitUntil { self.glassMatches(glass, BoardPresentationSpring.darkGlass) }
        try assertGlass(glass, backdrop: backdrop, matches: BoardPresentationSpring.darkGlass)

        board.appearance = try XCTUnwrap(NSAppearance(named: .aqua))
        try await waitUntil { self.glassMatches(glass, BoardPresentationSpring.lightGlass) }
        try assertGlass(glass, backdrop: backdrop, matches: BoardPresentationSpring.lightGlass)
    }

    func testDebugStayFrontToggleKeepsTheBoardSummonedWhenKeyIsLost() async throws {
        let board = DesktopBoard(reduceMotion: { true })
        defer { board.close() }
        board.showFront()
        XCTAssertTrue(board.isFront, "showFront must summon the board before the toggle can be exercised")
        board.keepsFrontOnResignKey = true
        board.windowDidResignKey(Notification(name: NSWindow.didResignKeyNotification, object: board))
        XCTAssertTrue(board.isFront, "stay-front must keep the board summoned when the window resigns key")
        board.keepsFrontOnResignKey = false
        board.windowDidResignKey(Notification(name: NSWindow.didResignKeyNotification, object: board))
        XCTAssertFalse(board.isFront, "with stay-front off, resigning key must return the board to the desktop")
    }

    @available(macOS 26.0, *)
    private func glassMatches(_ glass: NSGlassEffectView, _ expected: BoardGlassMaterial) -> Bool {
        guard let color = glass.tintColor?.usingColorSpace(.sRGB) else { return expected.tintOpacity == 0 }
        return abs(color.redComponent - expected.tintRed) < 0.005
            && abs(color.alphaComponent - expected.tintOpacity) < 0.005
    }

    @available(macOS 26.0, *)
    private func assertGlass(_ glass: NSGlassEffectView, backdrop: NSView, matches expected: BoardGlassMaterial) throws {
        if expected.tintOpacity > 0 {
            let color = try XCTUnwrap(glass.tintColor?.usingColorSpace(.sRGB))
            XCTAssertEqual(color.redComponent, expected.tintRed, accuracy: 0.005)
            XCTAssertEqual(color.greenComponent, expected.tintGreen, accuracy: 0.005)
            XCTAssertEqual(color.blueComponent, expected.tintBlue, accuracy: 0.005)
            XCTAssertEqual(color.alphaComponent, expected.tintOpacity, accuracy: 0.005)
        } else {
            XCTAssertNil(glass.tintColor)
        }
        if glass.responds(to: NSSelectorFromString("_scrimState")) {
            XCTAssertEqual(glass.value(forKey: "_scrimState") as? Int, expected.scrim)
        }
        XCTAssertFalse(backdrop.isHidden)
        XCTAssertFalse(backdrop.layer?.filters?.isEmpty ?? true)
    }

    private func waitUntil(_ condition: () -> Bool) async throws {
        // 外观回调可能晚一轮 run loop 才更新玻璃材质，只能有界轮询等待
        for _ in 0..<300 {
            if condition() { return }
            try await Task.sleep(nanoseconds: 10_000_000)
        }
    }

    private func applyLightAppearance(_ harness: DesktopBoardHarness) async throws {
        harness.board.appearance = try XCTUnwrap(NSAppearance(named: .aqua))
        // matchMedia 监听会把“跟随系统”解析回启动时的暗色，等它跑完再写测试用的浅色
        _ = try await harness.evaluate("""
            await new Promise(resolve => {
                const light = matchMedia('(prefers-color-scheme: light)');
                const apply = () => requestAnimationFrame(() => { document.body.dataset.theme = 'light'; resolve(); });
                if (light.matches) apply();
                else light.addEventListener('change', apply, { once: true });
            });
            """)
        let theme = try await harness.evaluate("return document.body.dataset.theme;") as? String
        XCTAssertEqual(theme, "light", "the test must land on the light palette before checking persistence")
    }

    #if DEBUG
    func testPaletteReadsWritesAndResetsBoardTokens() async throws {
        let harness = try await DesktopBoardHarness.loaded(size: CGSize(width: 364, height: 382), offscreen: true)
        defer { harness.close() }
        harness.board.appearance = try XCTUnwrap(NSAppearance(named: .darkAqua))
        let palette = BoardPaletteController(board: harness.board)
        defer { palette.stop() }
        let original = try await palette.perform(command: "read", payload: ["names": ["--card"]])
        let tokens = try XCTUnwrap(original["tokens"] as? [String: String])
        XCTAssertEqual(tokens["--card"], "rgba(31, 31, 34, 0.6)")
        _ = try await palette.perform(command: "writeToken", payload: ["name": "--card", "value": "#123456"])
        let written = try await harness.evaluate("return getComputedStyle(document.body).getPropertyValue('--card').trim();") as? String
        XCTAssertEqual(written, "#123456")
        _ = try await palette.perform(command: "resetAll", payload: [:])
        let reset = try await harness.evaluate("return getComputedStyle(document.body).getPropertyValue('--card').trim();") as? String
        XCTAssertEqual(reset, "rgba(31, 31, 34, 0.6)")
        _ = try await palette.perform(command: "setPreview", payload: ["preview": "front"])
        harness.board.windowDidResignKey(Notification(name: NSWindow.didResignKeyNotification, object: harness.board))
        XCTAssertTrue(harness.board.isFront)
    }
    func testPaletteReadsTheCurrentThemeWithoutTouchingOverrides() async throws {
        let harness = try await DesktopBoardHarness.loaded(size: CGSize(width: 364, height: 382), offscreen: true)
        defer { harness.close() }
        harness.board.appearance = try XCTUnwrap(NSAppearance(named: .darkAqua))
        _ = try await harness.evaluate("document.body.dataset.theme = 'dark';")
        let palette = BoardPaletteController(board: harness.board)
        defer { palette.stop() }
        _ = try await palette.perform(command: "read", payload: ["names": ["--card", "--text"]])
        _ = try await palette.perform(command: "writeToken", payload: ["name": "--card", "value": "#123456"])
        _ = try await palette.perform(command: "writeToken", payload: ["name": "--text", "value": "#ABCDEF"])
        try await applyLightAppearance(harness)
        var result: [String: Any] = [:]
        for _ in 0..<100 {
            result = try await palette.perform(command: "read", payload: ["names": ["--card", "--text"]])
            if result["theme"] as? String == "light" { break }
            try await Task.sleep(nanoseconds: 10_000_000)
        }
        let colors = try XCTUnwrap(result["tokens"] as? [String: String])
        XCTAssertEqual(result["theme"] as? String, "light")
        XCTAssertEqual(colors["--card"], "rgba(18, 52, 86, 1)", "the light theme must keep the same colors, so overrides must survive")
        XCTAssertEqual(colors["--text"], "rgba(171, 205, 239, 1)", "foreground overrides must survive the theme change")
    }

    func testPaletteKeepsForegroundChangesWhenThemeChanges() async throws {
        let harness = try await DesktopBoardHarness.loaded(size: CGSize(width: 364, height: 382), offscreen: true)
        defer { harness.close() }
        harness.board.appearance = try XCTUnwrap(NSAppearance(named: .darkAqua))
        _ = try await harness.evaluate("document.body.dataset.theme = 'dark';")
        let palette = BoardPaletteController(board: harness.board)
        defer { palette.stop() }
        for _ in 0..<200 {
            if (try? await palette.webView.evaluateJavaScript("Boolean(document.querySelector('[data-name=\"--text\"]'))") as? Bool) == true { break }
            try await Task.sleep(nanoseconds: 20_000_000)
        }
        _ = try await palette.webView.evaluateJavaScript("""
            for (const [name, value] of [['--text','#ABCDEF'], ['--card','#123456']]) {
                const field = document.querySelector(`[data-name="${name}"] input[type=text]`);
                field.value = value; field.dispatchEvent(new Event('change', {bubbles:true}));
            }
            """)
        for _ in 0..<100 {
            let value = try? await harness.evaluate("return document.body.style.getPropertyValue('--card');") as? String
            if value == "#123456" { break }
            try await Task.sleep(nanoseconds: 20_000_000)
        }
        try await applyLightAppearance(harness)
        var status: [String: Any] = [:]
        for _ in 0..<200 {
            status = (try? await palette.webView.evaluateJavaScript("""
                ({ theme: document.getElementById('theme').textContent, foreground: document.querySelector('[data-name="--text"] input[type=text]').value, changed: document.querySelector('[data-name="--text"]').classList.contains('changed'), background: document.querySelector('[data-name="--card"] input[type=text]').value, tintEnabled: !document.querySelector('[data-name="glass.tint"] input').disabled })
                """) as? [String: Any]) ?? [:]
            if status["theme"] as? String == "浅色" { break }
            try await Task.sleep(nanoseconds: 20_000_000)
        }
        XCTAssertEqual(status["theme"] as? String, "浅色")
        XCTAssertEqual(status["foreground"] as? String, "#ABCDEF")
        XCTAssertEqual(status["changed"] as? Bool, true, "the foreground edit must remain marked against the original default")
        XCTAssertEqual(status["background"] as? String, "#123456", "the light theme shares the dark palette, so background edits must survive")
        XCTAssertEqual(status["tintEnabled"] as? Bool, true)
        _ = try await palette.webView.evaluateJavaScript("document.getElementById('reset').click()")
        for _ in 0..<100 {
            if (try? await harness.evaluate("return document.body.style.getPropertyValue('--text');") as? String) == "" { break }
            try await Task.sleep(nanoseconds: 20_000_000)
        }
        let reset = try await harness.evaluate("return getComputedStyle(document.body).getPropertyValue('--text').trim();") as? String
        XCTAssertEqual(reset, "#000000", "reset must restore the current theme default rather than the edited color")
    }

    func testPalettePageControlsTheRealBoard() async throws {
        let harness = try await DesktopBoardHarness.loaded(size: CGSize(width: 364, height: 382), offscreen: true)
        defer { harness.close() }
        harness.board.appearance = try XCTUnwrap(NSAppearance(named: .darkAqua))
        let palette = BoardPaletteController(board: harness.board)
        defer { palette.stop() }
        var count = 0
        for _ in 0..<200 {
            count = (try? await palette.webView.evaluateJavaScript("document.querySelectorAll('.row').length") as? Int) ?? 0
            if count == 33 { break }
            try await Task.sleep(nanoseconds: 20_000_000)
        }
        XCTAssertEqual(count, 33, "the palette must display backdrop filters, glass tint, and every catalog token")
        let overflow = try await palette.webView.evaluateJavaScript("document.documentElement.scrollWidth - document.documentElement.clientWidth") as? Int
        XCTAssertEqual(overflow, 0, "the palette must fit its window without horizontal overflow")
        _ = try await palette.webView.evaluateJavaScript("""
            const field = document.querySelector('[data-name="--card"] input[type=text]');
            field.value = '#123456'; field.dispatchEvent(new Event('change', {bubbles:true}));
            """)
        var value = ""
        for _ in 0..<100 {
            value = (try? await harness.evaluate("return getComputedStyle(document.body).getPropertyValue('--card').trim();") as? String) ?? ""
            if value == "#123456" { break }
            try await Task.sleep(nanoseconds: 20_000_000)
        }
        XCTAssertEqual(value, "#123456", "editing the palette must change the board")
        _ = try await palette.webView.evaluateJavaScript("""
            document.getElementById('glassRegular').click();
            document.getElementById('scrim1').click();
            document.getElementById('tintReducedOn').click();
            const tint = document.querySelector('[data-name="glass.tint"] input[type=text]');
            tint.value = '#123456 @ 0.40'; tint.dispatchEvent(new Event('change', {bubbles:true}));
            for (const [name, next] of [['backdrop.blur', '24'], ['backdrop.saturation', '1.20'], ['backdrop.brightness', '-0.10'], ['backdrop.contrast', '1.15']]) {
                const input = document.querySelector(`[data-name="${name}"] input[type=text]`);
                input.value = next; input.dispatchEvent(new Event('change', {bubbles:true}));
            }
            """)
        for _ in 0..<100 {
            let current = harness.board.darkGlass
            if current.style == "regular",
               abs(current.tintOpacity - 0.40) < 0.01,
               current.scrim == 1,
               current.tintOpacityReduced,
               abs(current.blur - 24) < 0.1 { break }
            try await Task.sleep(nanoseconds: 20_000_000)
        }
        let edited = harness.board.darkGlass
        XCTAssertEqual(edited.style, "regular")
        XCTAssertEqual(edited.scrim, 1)
        XCTAssertTrue(edited.tintOpacityReduced)
        XCTAssertEqual(edited.blur, 24, accuracy: 0.01)
        XCTAssertEqual(edited.saturation, 1.20, accuracy: 0.01)
        XCTAssertEqual(edited.brightness, -0.10, accuracy: 0.01)
        XCTAssertEqual(edited.contrast, 1.15, accuracy: 0.01)
        #if compiler(>=6.2)
        if #available(macOS 26.0, *) {
            let shell = try XCTUnwrap(harness.board.contentView?.subviews.first)
            let glass = try XCTUnwrap(shell.subviews.compactMap { $0 as? NSGlassEffectView }.first)
            XCTAssertEqual(glass.style, .regular)
            let srgbTint = try XCTUnwrap(glass.tintColor?.usingColorSpace(.sRGB))
            XCTAssertEqual(srgbTint.redComponent, 0x12 / 255.0, accuracy: 0.005)
            XCTAssertEqual(srgbTint.greenComponent, 0x34 / 255.0, accuracy: 0.005)
            XCTAssertEqual(srgbTint.blueComponent, 0x56 / 255.0, accuracy: 0.005)
            XCTAssertEqual(srgbTint.alphaComponent, 0.40, accuracy: 0.005)
        }
        #endif
        _ = try await palette.webView.evaluateJavaScript("document.getElementById('reset').click()")
        for _ in 0..<100 {
            value = (try? await harness.evaluate("return getComputedStyle(document.body).getPropertyValue('--card').trim();") as? String) ?? ""
            if value == "rgba(31, 31, 34, 0.6)" && harness.board.darkGlass == BoardPresentationSpring.darkGlass { break }
            try await Task.sleep(nanoseconds: 20_000_000)
        }
        XCTAssertEqual(value, "rgba(31, 31, 34, 0.6)", "reset must restore the board color")
        XCTAssertEqual(harness.board.darkGlass, BoardPresentationSpring.darkGlass)
        #if compiler(>=6.2)
        if #available(macOS 26.0, *) {
            let shell = try XCTUnwrap(harness.board.contentView?.subviews.first)
            let glass = try XCTUnwrap(shell.subviews.compactMap { $0 as? NSGlassEffectView }.first)
            XCTAssertEqual(glass.style, .clear)
            let srgbTint = try XCTUnwrap(glass.tintColor?.usingColorSpace(.sRGB))
            XCTAssertEqual(srgbTint.redComponent, 10.0 / 255.0, accuracy: 0.005)
            XCTAssertEqual(srgbTint.greenComponent, 12.0 / 255.0, accuracy: 0.005)
            XCTAssertEqual(srgbTint.blueComponent, 16.0 / 255.0, accuracy: 0.005)
            XCTAssertEqual(srgbTint.alphaComponent, 0.80, accuracy: 0.005)
        }
        #endif
        _ = try await palette.webView.evaluateJavaScript("document.getElementById('front').click()")
        for _ in 0..<100 {
            if harness.board.keepsFrontOnResignKey { break }
            try await Task.sleep(nanoseconds: 20_000_000)
        }
        harness.board.windowDidResignKey(Notification(name: NSWindow.didResignKeyNotification, object: harness.board))
        XCTAssertTrue(harness.board.isFront, "front preview must stay summoned on key loss")
    }
    #endif

    func testSettingsThemeSwitchChangesTheBoardAppearance() async throws {
        let harness = try await DesktopBoardHarness.loaded(size: CGSize(width: 364, height: 382), offscreen: true)
        defer { harness.close() }
        try await harness.open("settings")
        let result = try await harness.evaluate("""
            const card = document.createElement('div');
            card.className = 'ex-card';
            document.body.appendChild(card);
            const pill = label => [...document.querySelectorAll('.seg-pill')].find(button => button.textContent.trim() === label);
            const sample = () => ({ theme: document.body.dataset.theme, card: getComputedStyle(card).backgroundColor });
            pill('浅色').click();
            await new Promise(resolve => setTimeout(resolve, 500));
            const light = sample();
            pill('深色').click();
            await new Promise(resolve => setTimeout(resolve, 500));
            const dark = sample();
            card.remove();
            return { light, dark };
            """) as? [String: [String: String]]
        let samples = try XCTUnwrap(result)
        XCTAssertEqual(samples["light"]?["theme"], "light", "the theme pill must switch the page to the light palette")
        XCTAssertEqual(samples["light"]?["card"], "rgba(255, 255, 255, 0.15)", "the light card must paint its own color")
        XCTAssertEqual(samples["dark"]?["theme"], "dark", "the theme pill must switch the page back to the dark palette")
        XCTAssertEqual(samples["dark"]?["card"], "rgba(31, 31, 34, 0.6)", "the dark card must paint its own color")
    }

    func testForegroundsStayWarmOffWhiteAndSelectedControlsUseWhiteFillAcrossThemes() async throws {
        let harness = try await DesktopBoardHarness.loaded(size: CGSize(width: 364, height: 382), offscreen: true)
        defer { harness.close() }
        let result = try await harness.evaluate("""
            const probe = document.createElement('div');
            probe.innerHTML = '<div class="ex-card overdue"><span class="card-time">late</span></div><div class="ex-card completed-card"><span class="card-title">done</span></div><div class="overdue-title">late</div><button class="sym-btn danger">delete</button><button class="weekday-pill on">day</button><button class="overdue-trigger-btn active"><span class="overdue-badge-num">3</span></button>';
            document.body.appendChild(probe);
            const sample = () => ({colors: [...probe.querySelectorAll('.card-time,.card-title,.overdue-title,.sym-btn,.weekday-pill,.overdue-badge-num')].map(node => getComputedStyle(node).color), selected: getComputedStyle(probe.querySelector('.weekday-pill')).backgroundColor, badge: getComputedStyle(probe.querySelector('.overdue-badge-num')).backgroundColor, card: getComputedStyle(document.querySelector('.ex-card:not(.overdue)') || probe.querySelector('.ex-card.completed-card')).backgroundColor});
            const settle = () => new Promise(resolve => setTimeout(resolve, 350));
            document.body.dataset.theme = 'dark'; await settle(); const dark = sample();
            document.body.dataset.theme = 'light'; await settle(); const light = sample();
            document.body.dataset.theme = 'dark'; await settle(); const again = sample();
            probe.remove(); return {dark, light, again};
            """) as? [String: [String: Any]]
        let samples = try XCTUnwrap(result)
        let expectations: [String: (colors: [String], selected: String)] = [
            "dark": (["rgb(243, 242, 238)", "rgba(243, 242, 238, 0.6)", "rgb(243, 242, 238)", "rgb(243, 242, 238)", "rgb(23, 23, 26)", "rgb(255, 77, 66)"], "rgb(222, 220, 214)"),
            "light": (["rgb(0, 0, 0)", "rgba(24, 24, 26, 0.8)", "rgb(0, 0, 0)", "rgb(0, 0, 0)", "rgb(0, 0, 0)", "rgb(217, 45, 32)"], "rgb(247, 246, 243)"),
            "again": (["rgb(243, 242, 238)", "rgba(243, 242, 238, 0.6)", "rgb(243, 242, 238)", "rgb(243, 242, 238)", "rgb(23, 23, 26)", "rgb(255, 77, 66)"], "rgb(222, 220, 214)")
        ]
        for (theme, expected) in expectations {
            let sample = try XCTUnwrap(samples[theme])
            XCTAssertEqual(sample["colors"] as? [String], expected.colors, "foregrounds must follow the \(theme) palette")
            XCTAssertEqual(sample["selected"] as? String, expected.selected, "selected controls must use the \(theme) inverse fill")
            XCTAssertEqual(sample["badge"] as? String, "rgb(255, 255, 255)", "the badge on the active red trigger must invert to keep the count readable in \(theme)")
        }
    }

    func testDesktopContentScaleKeepsVisibleButtonHitAligned() async throws {
        let board = DesktopBoard()
        defer { board.bridge.bootstrapProvider = nil; board.close() }
        let bootstrap = expectation(description: "native bootstrap")
        board.bridge.bootstrapProvider = { bootstrap.fulfill(); return [:] }
        board.load()
        await fulfillment(of: [bootstrap], timeout: 15)
        try await board.webView.evaluateJavaScript("""
            document.body.innerHTML = '<button id="probe" style="position:fixed;left:0;top:0;width:32px;height:100%;border:0;padding:0;border-radius:0">+</button>';
            window.probeClicks = 0;
            document.getElementById('probe').onclick = () => window.probeClicks++;
            0;
            """)
        let webLayer = try XCTUnwrap(board.webView.layer)
        let root = try XCTUnwrap(board.contentView?.layer)
        let visiblePoint = webLayer.convert(CGPoint(x: 30, y: board.webView.bounds.midY), to: root)
        for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
            let event = try XCTUnwrap(NSEvent.mouseEvent(with: type, location: visiblePoint, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: board.windowNumber, context: nil, eventNumber: 1, clickCount: 1, pressure: type == .leftMouseDown ? 1 : 0))
            board.sendEvent(event)
        }
        let clicks = try await board.webView.callAsyncJavaScript("""
            for (let i = 0; i < 50 && !window.probeClicks; i++) await new Promise(r => setTimeout(r, 20));
            return window.probeClicks;
            """, arguments: [:], in: nil, contentWorld: .page) as? Int
        XCTAssertEqual(clicks, 1)
    }

    func testPackagedWebUIBootstrapsEmptyStateAndKeepsFrameAcrossViews() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let suite = "GboardWebKitTests.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        var engine: BoardEngine? = try BoardEngine(databaseURL: directory.appendingPathComponent("gboard.sqlite"), defaults: defaults)
        let emptyState = try XCTUnwrap(engine).snapshot()
        _ = try XCTUnwrap(engine).execute(command: "saveEvent", payload: ["id": "probe", "title": "Bridge probe"])
        let board = DesktopBoard()
        defer {
            board.bridge.bootstrapProvider = nil
            board.close()
            engine = nil
            defaults.removePersistentDomain(forName: suite)
            try? FileManager.default.removeItem(at: directory)
        }
        let bootstrap = expectation(description: "native bootstrap")
        board.bridge.bootstrapProvider = {
            bootstrap.fulfill()
            return ["state": try XCTUnwrap(engine).snapshot(), "appearance": "dark", "reduceMotion": true]
        }
        let tracker = WKUserScript(source: "window.__gboardErrors = []; window.addEventListener('error', e => window.__gboardErrors.push(e.message)); window.addEventListener('unhandledrejection', e => window.__gboardErrors.push(String(e.reason)));", injectionTime: .atDocumentStart, forMainFrameOnly: true)
        board.webView.configuration.userContentController.addUserScript(tracker)
        board.load()
        await fulfillment(of: [bootstrap], timeout: 15)
        let state = try await board.webView.callAsyncJavaScript("""
            for (let i = 0; i < 100 && !document.body.innerText.includes('Bridge probe'); i++) await new Promise(resolve => setTimeout(resolve, 50));
            return { url: location.href, native: window.GboardBridge.isNative, cards: document.querySelectorAll('.ex-card').length, errors: window.__gboardErrors, resources: performance.getEntriesByType('resource').map(item => item.name), text: document.body.innerText };
            """, arguments: [:], in: nil, contentWorld: .page) as? [String: Any]
        let result = try XCTUnwrap(state)
        XCTAssertEqual(result["url"] as? String, "gboard://app/index.html")
        XCTAssertEqual(result["native"] as? Bool, true)
        XCTAssertTrue((result["text"] as? String ?? "").contains("Bridge probe"))
        XCTAssertEqual(result["errors"] as? [String], [])
        XCTAssertFalse((result["resources"] as? [String] ?? []).contains { $0.hasPrefix("http:") || $0.hasPrefix("https:") })
        XCTAssertTrue((result["text"] as? String ?? "").contains("今日待办"))
        board.bridge.send(event: "stateDidSync", payload: emptyState)
        let empty = try await board.webView.callAsyncJavaScript("""
            for (let i = 0; i < 100 && document.body.innerText.includes('Bridge probe'); i++) await new Promise(resolve => setTimeout(resolve, 50));
            return { text: document.body.innerText, cards: document.querySelectorAll('.ex-card').length };
            """, arguments: [:], in: nil, contentWorld: .page) as? [String: Any]
        XCTAssertFalse((empty?["text"] as? String ?? "Bridge probe").contains("Bridge probe"))
        XCTAssertEqual(empty?["cards"] as? Int, 0)
        XCTAssertEqual(board.minSize, NSSize(width: 364, height: 382))
        let frame = board.frame
        for (selector, expectedActive) in [("#btnToolNew", true), ("#btnToolSettings", true), ("#btnToolSettings", false)] {
            let active = try await board.webView.callAsyncJavaScript("""
                const button = document.querySelector(selector);
                button.click();
                await new Promise(resolve => setTimeout(resolve, 500));
                return button.classList.contains('active-tool');
                """, arguments: ["selector": selector], in: nil, contentWorld: .page) as? Bool
            XCTAssertEqual(active, expectedActive)
            XCTAssertEqual(board.frame, frame)
        }
        let errors = try await board.webView.evaluateJavaScript("window.__gboardErrors") as? [String]
        XCTAssertEqual(errors, [])
    }
    func testCompletionWaitsForAnimationBeforeSwitchingViews() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let suite = "GboardWebKitTests." + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        var engine: BoardEngine? = try BoardEngine(databaseURL: directory.appendingPathComponent("gboard.sqlite"), defaults: defaults)
        _ = try XCTUnwrap(engine).execute(command: "saveEvent", payload: ["id": "probe", "title": "Completion probe"])
        let board = DesktopBoard()
        defer {
            board.bridge.bootstrapProvider = nil
            board.bridge.commandHandler = nil
            board.close()
            engine = nil
            defaults.removePersistentDomain(forName: suite)
            try? FileManager.default.removeItem(at: directory)
        }
        let bootstrap = expectation(description: "native bootstrap")
        board.bridge.bootstrapProvider = { bootstrap.fulfill(); return ["state": try XCTUnwrap(engine).snapshot(), "appearance": "dark", "reduceMotion": true] }
        board.bridge.commandHandler = { command, payload in
            if command == "external" {
                let state = try XCTUnwrap(engine).execute(command: "saveEvent", payload: ["id": "external", "title": "External update"])
                board.bridge.send(event: "stateDidSync", payload: state)
                return state
            }
            return try XCTUnwrap(engine).execute(command: command, payload: payload)
        }
        board.load()
        board.showFront()
        await fulfillment(of: [bootstrap], timeout: 15)
        let during = try await board.webView.callAsyncJavaScript("""
            for (let i = 0; i < 100 && !document.querySelector('[data-card-id="probe"] [data-hold-complete]'); i++) await new Promise(r => setTimeout(r, 50));
            const card = document.querySelector('[data-card-id="probe"]');
            card.click();
            const hold = card.querySelector('[data-hold-complete]');
            hold.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
            for (let i = 0; i < 100 && !hold.classList.contains('burst'); i++) await new Promise(r => setTimeout(r, 50));
            if (!hold.classList.contains('burst')) throw new Error('Hold did not confirm');
            await window.GboardBridge.request('external');
            document.querySelector('#btnToolSettings').click();
            return { card: card.isConnected, settings: document.querySelector('#btnToolSettings').classList.contains('active-tool') };
            """, arguments: [:], in: nil, contentWorld: .page) as? [String: Any]
        XCTAssertEqual(during?["card"] as? Bool, true)
        XCTAssertEqual(during?["settings"] as? Bool, false)
        let after = try await board.webView.callAsyncJavaScript("""
            for (let i = 0; i < 150 && !document.querySelector('#btnToolSettings').classList.contains('active-tool'); i++) await new Promise(r => setTimeout(r, 50));
            return document.querySelector('#btnToolSettings').classList.contains('active-tool');
            """, arguments: [:], in: nil, contentWorld: .page) as? Bool
        XCTAssertEqual(after, true)
        let events = try XCTUnwrap(try XCTUnwrap(engine).snapshot()["events"] as? [[String: Any]])
        XCTAssertEqual(events.first { $0["id"] as? String == "probe" }?["status"] as? String, "completed")
        XCTAssertTrue(events.contains { $0["id"] as? String == "external" })
    }

    func testCompletionCommitsThroughWallClockWhenAnimationFramesStop() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let suite = "GboardWebKitTests.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        var engine: BoardEngine? = try BoardEngine(databaseURL: directory.appendingPathComponent("gboard.sqlite"), defaults: defaults)
        _ = try XCTUnwrap(engine).execute(command: "saveEvent", payload: ["id": "probe", "title": "Stalled probe"])
        let board = DesktopBoard()
        defer {
            board.bridge.bootstrapProvider = nil
            board.bridge.commandHandler = nil
            board.close()
            engine = nil
            defaults.removePersistentDomain(forName: suite)
            try? FileManager.default.removeItem(at: directory)
        }
        let bootstrap = expectation(description: "native bootstrap")
        board.bridge.bootstrapProvider = { bootstrap.fulfill(); return ["state": try XCTUnwrap(engine).snapshot(), "appearance": "dark", "reduceMotion": true] }
        let committed = expectation(description: "completeEvent committed")
        board.bridge.commandHandler = { command, payload in
            if command == "completeEvent" { committed.fulfill() }
            return try XCTUnwrap(engine).execute(command: command, payload: payload)
        }
        board.load()
        board.showFront()
        await fulfillment(of: [bootstrap], timeout: 15)
        _ = try await board.webView.callAsyncJavaScript("""
            const waitUntil = async check => { for (let i = 0; i < 100 && !check(); i++) await new Promise(r => setTimeout(r, 50)); };
            await waitUntil(() => document.querySelector('[data-card-id="probe"] [data-hold-complete]'));
            const card = document.querySelector('[data-card-id="probe"]');
            card.click();
            const hold = card.querySelector('[data-hold-complete]');
            hold.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
            for (let i = 0; i < 100 && !hold.classList.contains('burst'); i++) await new Promise(r => setTimeout(r, 50));
            if (!hold.classList.contains('burst')) throw new Error('Hold did not confirm');
            window.requestAnimationFrame = () => 0;
            return true;
            """, arguments: [:], in: nil, contentWorld: .page) as? Bool
        await fulfillment(of: [committed], timeout: 10)
        let events = try XCTUnwrap(try XCTUnwrap(engine).snapshot()["events"] as? [[String: Any]])
        XCTAssertEqual(events.first { $0["id"] as? String == "probe" }?["status"] as? String, "completed")
    }

    func testRenderedBucketsMatchEngineBucketsAcrossDockViews() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let suite = "GboardWebKitTests.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        var engine: BoardEngine? = try BoardEngine(databaseURL: directory.appendingPathComponent("gboard.sqlite"), defaults: defaults)
        func day(_ offset: Int) -> String {
            let formatter = DateFormatter()
            formatter.dateFormat = "yyyy-MM-dd"
            return formatter.string(from: Calendar.current.date(byAdding: .day, value: offset, to: Date())!)
        }
        _ = try XCTUnwrap(engine).execute(command: "saveEvent", payload: ["id": "overdue-day", "title": "Overdue day", "dueAt": day(-1)])
        _ = try XCTUnwrap(engine).execute(command: "saveEvent", payload: ["id": "overdue-time", "title": "Overdue time", "dueAt": day(-1) + "T08:00:00"])
        _ = try XCTUnwrap(engine).execute(command: "saveEvent", payload: ["id": "today", "title": "Today", "dueAt": day(0)])
        _ = try XCTUnwrap(engine).execute(command: "saveEvent", payload: ["id": "tie-day-a", "title": "Tie Day A", "dueAt": day(0)])
        _ = try XCTUnwrap(engine).execute(command: "saveEvent", payload: ["id": "tie-day-b", "title": "Tie Day B", "dueAt": day(0)])
        _ = try XCTUnwrap(engine).execute(command: "saveEvent", payload: ["id": "anytime", "title": "Anytime"])
        _ = try XCTUnwrap(engine).execute(command: "saveEvent", payload: ["id": "tie-a", "title": "Tie A"])
        _ = try XCTUnwrap(engine).execute(command: "saveEvent", payload: ["id": "tie-b", "title": "Tie B"])
        _ = try XCTUnwrap(engine).execute(command: "saveEvent", payload: ["id": "future", "title": "Future", "dueAt": day(3)])
        _ = try XCTUnwrap(engine).execute(command: "saveEvent", payload: ["id": "done", "title": "Done"])
        _ = try XCTUnwrap(engine).execute(command: "completeEvent", payload: ["id": "done"])
        _ = try XCTUnwrap(engine).execute(command: "saveEvent", payload: ["id": "dropped", "title": "Dropped"])
        _ = try XCTUnwrap(engine).execute(command: "archiveRecord", payload: ["id": "dropped", "kind": "event"])
        _ = try XCTUnwrap(engine).execute(command: "completeEvent", payload: ["id": "overdue-day"])
        _ = try XCTUnwrap(engine).execute(command: "saveRule", payload: ["id": "daily", "title": "Daily rule", "schedule": ["kind": "daily", "time": "08:00"]])
        let expected = try XCTUnwrap(try XCTUnwrap(engine).snapshot()["buckets"] as? [String: Any])
        let board = DesktopBoard()
        defer {
            board.bridge.bootstrapProvider = nil
            board.close()
            engine = nil
            defaults.removePersistentDomain(forName: suite)
            try? FileManager.default.removeItem(at: directory)
        }
        let bootstrap = expectation(description: "native bootstrap")
        board.bridge.bootstrapProvider = { bootstrap.fulfill(); return ["state": try XCTUnwrap(engine).snapshot(), "appearance": "dark", "reduceMotion": true] }
        let tracker = WKUserScript(source: "window.__gboardErrors = []; window.addEventListener('error', e => window.__gboardErrors.push(e.message)); window.addEventListener('unhandledrejection', e => window.__gboardErrors.push(String(e.reason)));", injectionTime: .atDocumentStart, forMainFrameOnly: true)
        board.webView.configuration.userContentController.addUserScript(tracker)
        board.load()
        board.showFront()
        await fulfillment(of: [bootstrap], timeout: 15)
        let overview = try await board.webView.callAsyncJavaScript("""
            const waitUntil = async check => { for (let i = 0; i < 100 && !check(); i++) await new Promise(r => setTimeout(r, 50)); };
            await waitUntil(() => document.querySelector('.overview-detail [data-card-id="anytime"]'));
            return {
                pending: [...document.querySelectorAll('.overview-detail [data-card-id]')].map(el => el.dataset.cardId),
                completed: [...document.querySelectorAll('.rail-card[data-card-id]')].map(el => el.dataset.cardId),
                triggerHidden: document.getElementById('overdueTriggerWrap').classList.contains('hidden'),
                badge: document.querySelector('.overdue-badge-num')?.textContent ?? ''
            };
            """, arguments: [:], in: nil, contentWorld: .page) as? [String: Any]
        XCTAssertEqual(overview?["pending"] as? [String] ?? [], ids(expected["overviewPending"]))
        XCTAssertEqual(overview?["completed"] as? [String], ids(expected["overviewCompleted"]))
        XCTAssertEqual(overview?["triggerHidden"] as? Bool, false)
        XCTAssertEqual(overview?["badge"] as? String, String((expected["overdue"] as? [[String: Any]])?.count ?? 0))
        let plans = try await board.webView.callAsyncJavaScript("""
            const waitUntil = async check => { for (let i = 0; i < 100 && !check(); i++) await new Promise(r => setTimeout(r, 50)); };
            document.querySelector('#viewBaseIcons button[aria-label="今日"]').click();
            await new Promise(r => setTimeout(r, 200));
            document.querySelector('#viewBaseIcons button[aria-label="计划"]').click();
            await waitUntil(() => document.querySelector('[data-list="future"]'));
            return {
                rules: [...document.querySelectorAll('[data-list="rules"] [data-card-id]')].map(el => el.dataset.cardId.replace(/^rule:/, '')),
                future: [...document.querySelectorAll('[data-list="future"] [data-card-id]')].map(el => el.dataset.cardId),
                completeButtons: document.querySelectorAll('[data-list="rules"] [data-hold-complete], [data-list="future"] [data-hold-complete]').length,
                titles: [...document.querySelectorAll('h3')].map(h => h.textContent)
            };
            """, arguments: [:], in: nil, contentWorld: .page) as? [String: Any]
        XCTAssertEqual(Set(plans?["rules"] as? [String] ?? []), Set(ids(expected["plansRules"])))
        XCTAssertEqual(Set(plans?["future"] as? [String] ?? []), Set(ids(expected["plansEvents"])))
        XCTAssertEqual(plans?["completeButtons"] as? Int, 0)
        let planTitles = plans?["titles"] as? [String] ?? []
        XCTAssertTrue(planTitles.contains("循环计划"))
        XCTAssertTrue(planTitles.contains("未来事项"))
        let archive = try await board.webView.callAsyncJavaScript("""
            const waitUntil = async check => { for (let i = 0; i < 100 && !check(); i++) await new Promise(r => setTimeout(r, 50)); };
            document.querySelector('#viewBaseIcons button[aria-label="归档"]').click();
            await waitUntil(() => document.querySelector('[data-list="history"]'));
            return {
                inactive: [...document.querySelectorAll('[data-list="inactive"] [data-card-id]')].map(el => el.dataset.cardId.replace(/^rule:/, '')),
                history: [...document.querySelectorAll('[data-list="history"] [data-card-id]')].map(el => el.dataset.cardId),
                titles: [...document.querySelectorAll('h3')].map(h => h.textContent)
            };
            """, arguments: [:], in: nil, contentWorld: .page) as? [String: Any]
        XCTAssertEqual(Set(archive?["inactive"] as? [String] ?? []), Set(ids(expected["archiveRecords"])))
        XCTAssertEqual(Set(archive?["history"] as? [String] ?? []), Set(ids(expected["archiveCompleted"])))
        let archiveTitles = archive?["titles"] as? [String] ?? []
        XCTAssertTrue(archiveTitles.contains("已停用 / 已归档"))
        XCTAssertTrue(archiveTitles.contains("历史已完成"))
        let overdue = try await board.webView.callAsyncJavaScript("""
            const waitUntil = async check => { for (let i = 0; i < 100 && !check(); i++) await new Promise(r => setTimeout(r, 50)); };
            document.getElementById('btnOverdueToggle').click();
            await waitUntil(() => document.querySelector('[data-list="overdue"] [data-card-id]'));
            return [...document.querySelectorAll('[data-list="overdue"] [data-card-id]')].map(el => el.dataset.cardId);
            """, arguments: [:], in: nil, contentWorld: .page) as? [String]
        XCTAssertEqual(overdue ?? [], ids(expected["overdue"]))
        let errors = try await board.webView.evaluateJavaScript("window.__gboardErrors") as? [String]
        XCTAssertEqual(errors, [])
    }

    func testOverdueTriggerAppearsWhenPreciseDueTimePasses() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let suite = "GboardWebKitTests.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        var engine: BoardEngine? = try BoardEngine(databaseURL: directory.appendingPathComponent("gboard.sqlite"), defaults: defaults)
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyy-MM-dd'T'HH:mm:ss"
        let dueAt = formatter.string(from: Date().addingTimeInterval(4))
        _ = try XCTUnwrap(engine).execute(command: "saveEvent", payload: ["id": "probe", "title": "Precise probe", "dueAt": dueAt])
        let board = DesktopBoard()
        defer {
            board.bridge.bootstrapProvider = nil
            board.close()
            engine = nil
            defaults.removePersistentDomain(forName: suite)
            try? FileManager.default.removeItem(at: directory)
        }
        let bootstrap = expectation(description: "native bootstrap")
        board.bridge.bootstrapProvider = { bootstrap.fulfill(); return ["state": try XCTUnwrap(engine).snapshot(), "appearance": "dark", "reduceMotion": true] }
        board.load()
        board.showFront()
        await fulfillment(of: [bootstrap], timeout: 15)
        let before = try await board.webView.callAsyncJavaScript("""
            const wrap = document.getElementById('overdueTriggerWrap');
            for (let i = 0; i < 100 && !document.querySelector('.overview-detail [data-card-id="probe"]'); i++) await new Promise(r => setTimeout(r, 50));
            return { hidden: wrap.classList.contains('hidden'), badge: document.querySelector('.overdue-badge-num')?.textContent ?? '' };
            """, arguments: [:], in: nil, contentWorld: .page) as? [String: Any]
        XCTAssertEqual(before?["hidden"] as? Bool, true)
        XCTAssertEqual(before?["badge"] as? String, "0")
        let after = try await board.webView.callAsyncJavaScript("""
            const wrap = document.getElementById('overdueTriggerWrap');
            for (let i = 0; i < 240 && wrap.classList.contains('hidden'); i++) await new Promise(r => setTimeout(r, 50));
            return { hidden: wrap.classList.contains('hidden'), badge: document.querySelector('.overdue-badge-num')?.textContent ?? '', pendingCards: document.querySelectorAll('.overview-detail [data-card-id]').length };
            """, arguments: [:], in: nil, contentWorld: .page) as? [String: Any]
        XCTAssertEqual(after?["hidden"] as? Bool, false)
        XCTAssertEqual(after?["badge"] as? String, "1")
        XCTAssertEqual(after?["pendingCards"] as? Int, 0)
    }



    func testEditorSavesThroughNativeBridgeAndReopensFromDatabase() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let suite = "GboardWebKitTests." + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        let url = directory.appendingPathComponent("gboard.sqlite")
        var engine: BoardEngine? = try BoardEngine(databaseURL: url, defaults: defaults)
        let board = DesktopBoard()
        defer {
            board.bridge.bootstrapProvider = nil
            board.bridge.commandHandler = nil
            board.close()
            engine = nil
            defaults.removePersistentDomain(forName: suite)
            try? FileManager.default.removeItem(at: directory)
        }
        let bootstrap = expectation(description: "native bootstrap")
        board.bridge.bootstrapProvider = { bootstrap.fulfill(); return ["state": try XCTUnwrap(engine).snapshot(), "appearance": "dark", "reduceMotion": true] }
        board.bridge.commandHandler = { command, payload in try XCTUnwrap(engine).execute(command: command, payload: payload) }
        board.load()
        board.showFront()
        await fulfillment(of: [bootstrap], timeout: 15)
        let saved = try await board.webView.callAsyncJavaScript("""
            for (let i = 0; i < 100 && !document.querySelector('#btnToolNew'); i++) await new Promise(r => setTimeout(r, 50));
            document.querySelector('#btnToolNew').click();
            const title = document.querySelector('#edTitle');
            title.value = 'Native editor event';
            title.dispatchEvent(new Event('input', { bubbles: true }));
            const note = document.querySelector('#edNote');
            note.value = '**native note**';
            note.dispatchEvent(new Event('input', { bubbles: true }));
            document.querySelector('#btnEditorSave').click();
            for (let i = 0; i < 100 && !document.body.innerText.includes('Native editor event'); i++) await new Promise(r => setTimeout(r, 50));
            return document.body.innerText.includes('Native editor event');
            """, arguments: [:], in: nil, contentWorld: .page) as? Bool
        XCTAssertEqual(saved, true)
        let state = try XCTUnwrap(engine).snapshot()
        let event = try XCTUnwrap((state["events"] as? [[String: Any]])?.first)
        XCTAssertEqual(event["title"] as? String, "Native editor event")
        XCTAssertEqual(event["note"] as? String, "**native note**")
        board.bridge.bootstrapProvider = nil
        board.bridge.commandHandler = nil
        engine = nil
        let reopened = try BoardEngine(databaseURL: url, defaults: UserDefaults(suiteName: suite)!)
        let reopenedEvents = try XCTUnwrap(try reopened.snapshot()["events"] as? [[String: Any]])
        XCTAssertEqual(reopenedEvents.first?["title"] as? String, "Native editor event")
        XCTAssertEqual(reopenedEvents.first?["note"] as? String, "**native note**")
    }

    func testNotificationPermissionControlRequestsAuthorizationWhenUndetermined() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let suite = "GboardWebKitTests." + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        var engine: BoardEngine? = try BoardEngine(databaseURL: directory.appendingPathComponent("gboard.sqlite"), defaults: defaults)
        let board = DesktopBoard()
        defer {
            board.bridge.bootstrapProvider = nil
            board.bridge.commandHandler = nil
            board.close()
            engine = nil
            defaults.removePersistentDomain(forName: suite)
            try? FileManager.default.removeItem(at: directory)
        }
        let bootstrap = expectation(description: "native bootstrap")
        board.bridge.bootstrapProvider = {
            bootstrap.fulfill()
            return ["state": try XCTUnwrap(engine).snapshot(), "appearance": "dark", "reduceMotion": true, "notificationPermission": "notDetermined"]
        }
        var commands: [String] = []
        board.bridge.commandHandler = { command, _ in commands.append(command); return [:] }
        board.load()
        board.showFront()
        await fulfillment(of: [bootstrap], timeout: 15)
        _ = try await board.webView.callAsyncJavaScript("""
            const waitUntil = async check => { for (let i = 0; i < 100 && !check(); i++) await new Promise(r => setTimeout(r, 50)); };
            await waitUntil(() => document.querySelector('#btnToolSettings'));
            document.querySelector('#btnToolSettings').click();
            await waitUntil(() => document.querySelector('#openNotificationSettings'));
            document.querySelector('#openNotificationSettings').click();
            return document.querySelector('#openNotificationSettings').textContent;
            """, arguments: [:], in: nil, contentWorld: .page) as? String
        for _ in 0..<100 { if commands.count >= 1 { break }; try await Task.sleep(nanoseconds: 50_000_000) }
        XCTAssertEqual(commands, ["requestNotificationPermission"])
        board.bridge.send(event: "notificationPermissionDidChange", payload: ["notificationPermission": "authorized"])
        let label = try await board.webView.callAsyncJavaScript("""
            const button = document.querySelector('#openNotificationSettings');
            for (let i = 0; i < 100 && button.textContent !== '已授权'; i++) await new Promise(r => setTimeout(r, 50));
            button.click();
            return button.textContent;
            """, arguments: [:], in: nil, contentWorld: .page) as? String
        XCTAssertEqual(label, "已授权")
        for _ in 0..<100 { if commands.count >= 2 { break }; try await Task.sleep(nanoseconds: 50_000_000) }
        XCTAssertEqual(commands, ["requestNotificationPermission", "openNotificationSettings"])
    }

    func testEditorDefaultStateShowsNoVerticalScrollbarAtBoardSizePreset() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let suite = "GboardWebKitTests.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        var engine: BoardEngine? = try BoardEngine(databaseURL: directory.appendingPathComponent("gboard.sqlite"), defaults: defaults)
        let board = DesktopBoard()
        board.setFrame(CGRect(origin: board.frame.origin, size: BoardSizePreset.board.size), display: false)
        defer {
            board.bridge.bootstrapProvider = nil
            board.close()
            engine = nil
            defaults.removePersistentDomain(forName: suite)
            try? FileManager.default.removeItem(at: directory)
        }
        let bootstrap = expectation(description: "native bootstrap")
        board.bridge.bootstrapProvider = { bootstrap.fulfill(); return ["state": try XCTUnwrap(engine).snapshot(), "appearance": "dark", "reduceMotion": true] }
        let tracker = WKUserScript(source: "window.__gboardErrors = []; window.addEventListener('error', e => window.__gboardErrors.push(e.message)); window.addEventListener('unhandledrejection', e => window.__gboardErrors.push(String(e.reason)));", injectionTime: .atDocumentStart, forMainFrameOnly: true)
        board.webView.configuration.userContentController.addUserScript(tracker)
        board.load()
        await fulfillment(of: [bootstrap], timeout: 15)
        let measured = try await board.webView.callAsyncJavaScript("""
            const waitUntil = async check => { for (let i = 0; i < 100 && !check(); i++) await new Promise(r => setTimeout(r, 50)); };
            await waitUntil(() => document.querySelector('#btnToolNew'));
            document.querySelector('#btnToolNew').click();
            await waitUntil(() => document.querySelector('.editor-stack #edTitle'));
            await new Promise(resolve => setTimeout(resolve, 600));
            const stack = document.querySelector('.editor-stack');
            const scrollingElement = document.scrollingElement;
            const overflowers = [...document.querySelectorAll('.view-pane *')].filter(el => {
                const overflowY = getComputedStyle(el).overflowY;
                return (overflowY === 'auto' || overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1;
            }).map(el => el.id || String(el.className));
            return {
                width: window.innerWidth, height: window.innerHeight,
                native: document.documentElement.hasAttribute('data-native'),
                boardWidth: document.getElementById('boardWindow').offsetWidth,
                boardHeight: document.getElementById('boardWindow').offsetHeight,
                stackClientHeight: stack.clientHeight,
                stackScrollHeight: stack.scrollHeight,
                stackOffsetHeight: stack.offsetHeight,
                stackContentHeight: [...stack.children].reduce((sum, el) => sum + el.offsetHeight, 0) + Math.max(0, stack.children.length - 1) * parseFloat(getComputedStyle(stack).rowGap || 0),
                pageClientHeight: scrollingElement.clientHeight,
                pageScrollHeight: scrollingElement.scrollHeight,
                scheduleCardHidden: document.getElementById('scheduleCard').hidden,
                verticalOverflowers: overflowers
            };
            """, arguments: [:], in: nil, contentWorld: .page) as? [String: Any]
        let result = try XCTUnwrap(measured)
        XCTAssertEqual(result["width"] as? Int, 752)
        XCTAssertEqual(result["height"] as? Int, 518)
        XCTAssertEqual(result["native"] as? Bool, true)
        XCTAssertEqual(result["boardWidth"] as? Int, 752)
        XCTAssertEqual(result["boardHeight"] as? Int, 518)
        XCTAssertEqual(result["scheduleCardHidden"] as? Bool, true)
        let stackClientHeight = try XCTUnwrap(result["stackClientHeight"] as? Int)
        let stackScrollHeight = try XCTUnwrap(result["stackScrollHeight"] as? Int)
        let stackOffsetHeight = try XCTUnwrap(result["stackOffsetHeight"] as? Int)
        XCTAssertLessThanOrEqual(stackScrollHeight, stackClientHeight, "editor stack scrollHeight \(stackScrollHeight) exceeds clientHeight \(stackClientHeight)")
        XCTAssertEqual(stackOffsetHeight, stackClientHeight, "editor stack offsetHeight \(stackOffsetHeight) differs from clientHeight \(stackClientHeight)")
        XCTAssertLessThanOrEqual(try XCTUnwrap(result["pageScrollHeight"] as? Int), try XCTUnwrap(result["pageClientHeight"] as? Int))
        XCTAssertEqual(result["verticalOverflowers"] as? [String] ?? ["unavailable"], [])
        let errors = try await board.webView.evaluateJavaScript("window.__gboardErrors") as? [String]
        XCTAssertEqual(errors ?? ["unavailable"], [])
    }

    func testPageStaysVisibleWhileTheBoardWindowIsOccluded() async throws {
        let board = DesktopBoard()
        var cover: NSWindow?
        defer {
            board.bridge.bootstrapProvider = nil
            cover?.close()
            board.close()
        }
        board.load()
        for _ in 0..<40 where !board.occlusionState.contains(.visible) { try await Task.sleep(nanoseconds: 50_000_000) }
        XCTAssertTrue(board.occlusionState.contains(.visible), "the board must be reported visible before the cover can prove occlusion")
        let occluder = NSWindow(contentRect: board.frame, styleMask: [.borderless], backing: .buffered, defer: false)
        cover = occluder
        occluder.isReleasedWhenClosed = false
        occluder.backgroundColor = .black
        occluder.level = NSWindow.Level(rawValue: DesktopBoard.desktopLevel.rawValue + 1)
        occluder.orderFrontRegardless()
        for _ in 0..<40 where board.occlusionState.contains(.visible) { try await Task.sleep(nanoseconds: 50_000_000) }
        XCTAssertFalse(board.occlusionState.contains(.visible), "the occluding window must actually cover the board, otherwise the visibility check proves nothing")
        for _ in 0..<200 where board.webView.url?.scheme != "gboard" || board.webView.isLoading { try await Task.sleep(nanoseconds: 50_000_000) }
        let samples = try await board.webView.callAsyncJavaScript("""
            const samples = [];
            const until = Date.now() + 3000;
            while (Date.now() < until) { samples.push(document.visibilityState); await new Promise(r => setTimeout(r, 50)); }
            return samples;
            """, arguments: [:], in: nil, contentWorld: .page) as? [String]
        XCTAssertFalse(samples?.isEmpty ?? true)
        XCTAssertEqual(Set(samples ?? []), ["visible"], "the board must keep rendering as visible while another window covers it")
    }

    func testPackagedWebUIContainsEveryScriptReferencedByIndex() throws {
        let root = try XCTUnwrap(Bundle.main.resourceURL).appendingPathComponent("WebUI", isDirectory: true)
        let html = try String(contentsOf: root.appendingPathComponent("index.html"), encoding: .utf8)
        let scripts = try XCTUnwrap(html.matches(of: /<script[^>]*src="([^"]+)"/).map { String($0.1) })
        XCTAssertFalse(scripts.isEmpty)
        for script in scripts { XCTAssertTrue(FileManager.default.fileExists(atPath: root.appendingPathComponent(script).path), "Packaged WebUI is missing \(script)") }
    }

    func testHTTPPreviewBootstrapsAndPreservesInMemoryEventsAcrossViews() async throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
        let server = Process()
        server.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
        server.arguments = [root.appendingPathComponent("scripts/preview.py").path, "--port", "0"]
        let output = Pipe()
        server.standardOutput = output
        server.standardError = FileHandle.nullDevice
        try server.run()
        defer { kill(server.processIdentifier, SIGKILL); server.waitUntilExit() }
        let announcement = String(data: output.fileHandleForReading.availableData, encoding: .utf8) ?? ""
        let address = try XCTUnwrap(announcement.split(separator: " ").last).trimmingCharacters(in: .whitespacesAndNewlines)
        let webView = WKWebView(frame: NSRect(x: 0, y: 0, width: 900, height: 700))
        webView.setValue(false, forKey: "windowOcclusionDetectionEnabled")
        let window = NSWindow(contentRect: webView.frame, styleMask: [.borderless], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentView = webView
        window.orderFrontRegardless()
        defer { window.close() }
        let tracker = WKUserScript(source: "window.__gboardErrors = []; window.addEventListener('error', e => window.__gboardErrors.push(e.message)); window.addEventListener('unhandledrejection', e => window.__gboardErrors.push(String(e.reason)));", injectionTime: .atDocumentStart, forMainFrameOnly: true)
        webView.configuration.userContentController.addUserScript(tracker)
        webView.load(URLRequest(url: try XCTUnwrap(URL(string: address))))
        for _ in 0..<100 {
            if (try? await webView.evaluateJavaScript("document.querySelector('[aria-label=新建事件]')?.innerHTML.includes('svg')")) as? Bool == true { break }
            try await Task.sleep(for: .milliseconds(50))
        }
        let result = try await webView.callAsyncJavaScript("""
            const wait = async check => {
                for (let i = 0; i < 100 && !check(); i++) await new Promise(r => setTimeout(r, 50));
                if (!check()) throw new Error('Preview interaction did not finish: ' + check.toString() + '; errors: ' + JSON.stringify(window.__gboardErrors));
            };
            document.querySelector('[aria-label="今日已完成"]').click();
            await wait(() => document.querySelector('.subview-title')?.textContent === '今日已完成');
            document.querySelector('[aria-label="今日待办"]').click();
            await wait(() => document.querySelector('.subview-title')?.textContent === '今日待办');
            document.querySelector('[aria-label="新建事件"]').click();
            document.querySelector('[aria-label="标题"], #edTitle').value = 'HTTP preview probe';
            document.querySelector('#edTitle').dispatchEvent(new Event('input', { bubbles: true }));
            document.querySelector('#eventForm').requestSubmit();
            await wait(() => document.body.innerText.includes('HTTP preview probe'));
            document.querySelector('[aria-label="设置"]').click();
            await wait(() => document.querySelector('[data-module="app-settings"]'));
            document.querySelector('[aria-label="设置"]').click();
            for (const label of ['计划', '归档', '今日']) {
                const dock = document.querySelector('#viewDock');
                if (!dock.classList.contains('expanded')) dock.querySelector('[aria-selected="true"]').click();
                dock.querySelector(`[aria-label="${label}"]`).click();
                await new Promise(r => setTimeout(r, 400));
            }
            document.querySelector('[aria-label="逾期"]').click();
            await wait(() => document.querySelector('[data-module="overdue-board"]'));
            document.querySelector('[aria-label="逾期"]').click();
            await wait(() => document.body.innerText.includes('HTTP preview probe'));
            return { native: window.GboardBridge.isNative, errors: window.__gboardErrors,
                resources: performance.getEntriesByType('resource').map(item => item.name) };
            """, arguments: [:], in: nil, contentWorld: .page) as? [String: Any]
        XCTAssertEqual(result?["native"] as? Bool, false)
        XCTAssertEqual(result?["errors"] as? [String], [])
        let loaded = try XCTUnwrap(result?["resources"] as? [String])
        XCTAssertTrue(loaded.contains { $0.contains("/modules/") })
        XCTAssertTrue(loaded.contains { $0.contains("/styles/") })
        XCTAssertTrue(loaded.allSatisfy { $0.hasPrefix("http://127.0.0.1:") })
    }

    private func ids(_ value: Any?) -> [String] {
        (value as? [[String: Any]] ?? []).compactMap { $0["id"] as? String }
    }

}
