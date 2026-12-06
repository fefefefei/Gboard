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
        let backdrop = try XCTUnwrap(board.backdropView)
        let boardAppearance = board.appearance
        addTeardownBlock { board.appearance = boardAppearance }

        board.appearance = try XCTUnwrap(NSAppearance(named: .darkAqua))
        try await waitUntil { self.shellSettled(on: board, shell: shell, matching: BoardPresentationSpring.darkGlass) }
        try assertGlass(try XCTUnwrap(shell.subviews.compactMap { $0 as? NSGlassEffectView }.first), backdrop: backdrop, matches: BoardPresentationSpring.darkGlass)

        board.appearance = try XCTUnwrap(NSAppearance(named: .aqua))
        try await waitUntil { self.shellSettled(on: board, shell: shell, matching: BoardPresentationSpring.lightGlass) }
        try assertGlass(try XCTUnwrap(shell.subviews.compactMap { $0 as? NSGlassEffectView }.first), backdrop: backdrop, matches: BoardPresentationSpring.lightGlass)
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

    // 交叉淡入期间新旧两块玻璃并存；落定后只剩一块且材质等于目标外观
    @available(macOS 26.0, *)
    private func shellSettled(on board: DesktopBoard, shell: NSView, matching expected: BoardGlassMaterial) -> Bool {
        guard !board.isAnimatingThemeTransition else { return false }
        let glasses = shell.subviews.compactMap { $0 as? NSGlassEffectView }
        guard glasses.count == 1, let glass = glasses.first else { return false }
        return glassMatches(glass, expected)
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

    private struct PreparationTimeout: LocalizedError {
        var errorDescription: String? { "preparation condition never became true within 3 s" }
    }

    private func waitUntil(_ condition: () -> Bool) async throws {
        // 外观回调可能晚一轮 run loop 才更新玻璃材质，只能有界轮询等待
        for _ in 0..<300 {
            if condition() { return }
            try await Task.sleep(nanoseconds: 10_000_000)
        }
        throw PreparationTimeout()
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
        let harness = try await DesktopBoardHarness.loaded(size: BoardSizePreset.default.size, offscreen: true)
        defer { harness.close() }
        harness.board.appearance = try XCTUnwrap(NSAppearance(named: .darkAqua))
        let palette = BoardPaletteController(board: harness.board)
        defer { palette.stop() }
        let original = try await palette.perform(command: "read", payload: ["names": ["--card"]])
        let tokens = try XCTUnwrap(original["tokens"] as? [String: String])
        XCTAssertEqual(tokens["--card"], "rgba(255, 255, 255, 0.1)")
        _ = try await palette.perform(command: "writeToken", payload: ["name": "--card", "value": "#123456"])
        let written = try await harness.evaluate("return getComputedStyle(document.body).getPropertyValue('--card').trim();") as? String
        XCTAssertEqual(written, "#123456")
        _ = try await palette.perform(command: "resetAll", payload: [:])
        let reset = try await harness.evaluate("return getComputedStyle(document.body).getPropertyValue('--card').trim();") as? String
        XCTAssertEqual(reset, "rgba(255, 255, 255, 0.1)")
        _ = try await palette.perform(command: "setPreview", payload: ["preview": "front"])
        harness.board.windowDidResignKey(Notification(name: NSWindow.didResignKeyNotification, object: harness.board))
        XCTAssertTrue(harness.board.isFront)
    }
    func testPaletteReadsTheCurrentThemeWithoutTouchingOverrides() async throws {
        let harness = try await DesktopBoardHarness.loaded(size: BoardSizePreset.default.size, offscreen: true)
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
        let harness = try await DesktopBoardHarness.loaded(size: BoardSizePreset.default.size, offscreen: true)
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
        XCTAssertEqual(reset, "#ffffff", "reset must restore the current theme default rather than the edited color")
    }

    func testPalettePageControlsTheRealBoard() async throws {
        let harness = try await DesktopBoardHarness.loaded(size: BoardSizePreset.default.size, offscreen: true)
        defer { harness.close() }
        harness.board.appearance = try XCTUnwrap(NSAppearance(named: .darkAqua))
        let palette = BoardPaletteController(board: harness.board)
        defer { palette.stop() }
        var count = 0
        for _ in 0..<200 {
            count = (try? await palette.webView.evaluateJavaScript("document.querySelectorAll('.row').length") as? Int) ?? 0
            if count == 34 { break }
            try await Task.sleep(nanoseconds: 20_000_000)
        }
        XCTAssertEqual(count, 34, "the palette must display backdrop filters, glass tint, and every catalog token")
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
            if value == "rgba(255, 255, 255, 0.1)" && harness.board.darkGlass == BoardPresentationSpring.darkGlass { break }
            try await Task.sleep(nanoseconds: 20_000_000)
        }
        XCTAssertEqual(value, "rgba(255, 255, 255, 0.1)", "reset must restore the board color")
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
        let harness = try await DesktopBoardHarness.loaded(size: BoardSizePreset.default.size, offscreen: true)
        defer { harness.close() }
        try await harness.open("settings")
        let result = try await harness.evaluate("""
            const card = document.createElement('div');
            card.className = 'ex-card';
            document.body.appendChild(card);
            const pill = label => [...document.querySelectorAll('.seg-pill')].find(button => button.textContent.trim() === label);
            const sample = () => ({ theme: document.body.dataset.theme, card: getComputedStyle(card).backgroundColor });
            pill('浅色').click();
            await new Promise(resolve => setTimeout(resolve, 560));
            const light = sample();
            pill('深色').click();
            await new Promise(resolve => setTimeout(resolve, 560));
            const dark = sample();
            card.remove();
            return { light, dark };
            """) as? [String: [String: String]]
        let samples = try XCTUnwrap(result)
        XCTAssertEqual(samples["light"]?["theme"], "light", "the theme pill must switch the page to the light palette")
        XCTAssertEqual(samples["light"]?["card"], "rgba(0, 0, 0, 0.15)", "the light card must paint its own color")
        XCTAssertEqual(samples["dark"]?["theme"], "dark", "the theme pill must switch the page back to the dark palette")
        XCTAssertEqual(samples["dark"]?["card"], "rgba(255, 255, 255, 0.1)", "the dark card must paint its own color")
    }

    func testForegroundsFollowEachThemeAndSelectedControlsUseWarmOffWhiteFill() async throws {
        let harness = try await DesktopBoardHarness.loaded(size: BoardSizePreset.default.size, offscreen: true)
        defer { harness.close() }
        let result = try await harness.evaluate("""
            const probe = document.createElement('div');
            probe.innerHTML = '<div class="ex-card overdue"><span class="card-time">late</span></div><div class="ex-card completed-card"><span class="card-title">done</span></div><div class="overdue-title">late</div><button class="sym-btn danger">delete</button><button class="weekday-pill on">day</button><button class="overdue-trigger-btn active"><span class="overdue-badge-num">3</span></button>';
            document.body.appendChild(probe);
            const sample = () => ({colors: [...probe.querySelectorAll('.card-time,.card-title,.overdue-title,.sym-btn,.weekday-pill,.overdue-badge-num')].map(node => getComputedStyle(node).color), selected: getComputedStyle(probe.querySelector('.weekday-pill')).backgroundColor, badge: getComputedStyle(probe.querySelector('.overdue-badge-num')).backgroundColor, card: getComputedStyle(document.querySelector('.ex-card:not(.overdue)') || probe.querySelector('.ex-card.completed-card')).backgroundColor});
            const settle = () => new Promise(resolve => setTimeout(resolve, 520));
            document.body.dataset.theme = 'dark'; await settle(); const dark = sample();
            document.body.dataset.theme = 'light'; await settle(); const light = sample();
            document.body.dataset.theme = 'dark'; await settle(); const again = sample();
            probe.remove(); return {dark, light, again};
            """) as? [String: [String: Any]]
        let samples = try XCTUnwrap(result)
        let expectations: [String: (colors: [String], selected: String)] = [
            "dark": (["rgb(255, 255, 255)", "rgba(255, 255, 255, 0.8)", "rgb(255, 255, 255)", "rgb(255, 255, 255)", "rgb(0, 0, 0)", "rgb(255, 77, 66)"], "rgb(247, 246, 243)"),
            "light": (["rgb(255, 255, 255)", "rgba(255, 255, 255, 0.8)", "rgb(255, 255, 255)", "rgb(255, 255, 255)", "rgb(0, 0, 0)", "rgb(217, 45, 32)"], "rgb(247, 246, 243)"),
            "again": (["rgb(255, 255, 255)", "rgba(255, 255, 255, 0.8)", "rgb(255, 255, 255)", "rgb(255, 255, 255)", "rgb(0, 0, 0)", "rgb(255, 77, 66)"], "rgb(247, 246, 243)")
        ]
        for (theme, expected) in expectations {
            let sample = try XCTUnwrap(samples[theme])
            XCTAssertEqual(sample["colors"] as? [String], expected.colors, "foregrounds must follow the \(theme) palette")
            XCTAssertEqual(sample["selected"] as? String, expected.selected, "selected controls must use the \(theme) inverse fill")
            XCTAssertEqual(sample["badge"] as? String, "rgb(255, 255, 255)", "the badge on the active red trigger must invert to keep the count readable in \(theme)")
        }
    }

    func testAppearanceSwitchCrossfadesNativeGlassAndCancelsCleanlyOnReversal() async throws {
        let board = DesktopBoard(reduceMotion: { false })
        defer { board.close() }
        board.appearance = try XCTUnwrap(NSAppearance(named: .darkAqua))
        board.orderFrontRegardless()
        #if compiler(>=6.2)
        if #available(macOS 26.0, *) {
            let shell = try XCTUnwrap(board.contentView?.subviews.first)
            // 初始外观同样会启动交叉淡入，落定前不能假定静止
            try await waitUntil { self.shellSettled(on: board, shell: shell, matching: BoardPresentationSpring.darkGlass) }
        }
        #endif
        XCTAssertFalse(board.isAnimatingThemeTransition)

        board.appearance = try XCTUnwrap(NSAppearance(named: .aqua))
        XCTAssertTrue(board.isAnimatingThemeTransition, "switching appearance must start a native crossfade instead of snapping")
        #if compiler(>=6.2)
        if #available(macOS 26.0, *) {
            let shell = try XCTUnwrap(board.contentView?.subviews.first)
            XCTAssertEqual(shell.subviews.compactMap { $0 as? NSGlassEffectView }.count, 2, "crossfade keeps both old and new glass layers briefly during blend")
        }
        #endif

        // 切回原主题应就地反转而不再叠第三层玻璃，并在 0.42s + 余量后干净收尾
        try await Task.sleep(nanoseconds: 120_000_000)
        board.appearance = try XCTUnwrap(NSAppearance(named: .darkAqua))
        #if compiler(>=6.2)
        if #available(macOS 26.0, *) {
            let shell = try XCTUnwrap(board.contentView?.subviews.first)
            XCTAssertEqual(shell.subviews.compactMap { $0 as? NSGlassEffectView }.count, 2)
        }
        #endif

        let deadline = CACurrentMediaTime() + 1.5
        while board.isAnimatingThemeTransition && CACurrentMediaTime() < deadline {
            try await Task.sleep(nanoseconds: 25_000_000)
        }
        XCTAssertFalse(board.isAnimatingThemeTransition, "reversed transition must finish and release the outgoing glass layer")
        XCTAssertEqual(board.currentBackdropMaterial, board.darkGlass)
        #if compiler(>=6.2)
        if #available(macOS 26.0, *) {
            let shell = try XCTUnwrap(board.contentView?.subviews.first)
            let glasses = shell.subviews.compactMap { $0 as? NSGlassEffectView }
            XCTAssertEqual(glasses.count, 1)
            XCTAssertEqual(glasses.first?.alphaValue ?? 0, 1, accuracy: 0.001)
            XCTAssertNil(glasses.first?.appearance)
        }
        #endif
    }

    func testThemeCrossfadeDurationMatchesTheWebUIToken() throws {
        let css = try String(contentsOf: Bundle.main.resourceURL!.appendingPathComponent("WebUI/styles/tokens.css"), encoding: .utf8)
        XCTAssertEqual(DesktopBoard.themeTransitionDuration, 0.42, accuracy: 0.001, "the native crossfade must keep the accepted 0.42 s theme transition")
        XCTAssertTrue(css.range(of: #"html\.theme-fade[\s\S]*?0\.42s"#, options: .regularExpression) != nil,
                      "the WebUI theme fade must use the same 0.42 s duration as the native crossfade")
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
        XCTAssertEqual(board.minSize, NSSize(width: BoardPlacementCalculator.minimumSize.width, height: BoardPlacementCalculator.minimumSize.height))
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

    func testCompletingAFutureEventMovesItIntoTodaysCompleted() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let suite = "GboardWebKitTests.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        var engine: BoardEngine? = try BoardEngine(databaseURL: directory.appendingPathComponent("gboard.sqlite"), defaults: defaults)
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyy-MM-dd"
        let dueAt = formatter.string(from: Calendar.current.date(byAdding: .day, value: 2, to: Date())!)
        _ = try XCTUnwrap(engine).execute(command: "saveEvent", payload: ["id": "probe", "title": "Future probe", "dueAt": dueAt])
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
        let tracker = WKUserScript(source: "window.__gboardErrors = []; window.addEventListener('error', e => window.__gboardErrors.push(e.message)); window.addEventListener('unhandledrejection', e => window.__gboardErrors.push(String(e.reason)));", injectionTime: .atDocumentStart, forMainFrameOnly: true)
        board.webView.configuration.userContentController.addUserScript(tracker)
        board.load()
        board.showFront()
        await fulfillment(of: [bootstrap], timeout: 15)
        let completed = try await board.webView.callAsyncJavaScript("""
            const waitUntil = async check => { for (let i = 0; i < 100 && !check(); i++) await new Promise(r => setTimeout(r, 50)); };
            await waitUntil(() => document.querySelector('.overview-detail [data-card-id="probe"] [data-hold-complete]'));
            const card = document.querySelector('.overview-detail [data-card-id="probe"]');
            card.querySelector('.ex-head').click();
            await waitUntil(() => card.classList.contains('expanded'));
            const hold = card.querySelector('[data-hold-complete]');
            hold.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
            await waitUntil(() => hold.classList.contains('burst'));
            for (let i = 0; i < 120 && document.querySelector('.overview-detail [data-card-id="probe"]'); i++) await new Promise(r => setTimeout(r, 50));
            return { left: !document.querySelector('.overview-detail [data-card-id="probe"]'),
                inCompleted: Boolean(document.querySelector('.rail-card[data-card-id="probe"]')) };
            """, arguments: [:], in: nil, contentWorld: .page) as? [String: Any]
        XCTAssertEqual(completed?["left"] as? Bool, true, "the early-completed future event leaves 今日待办: \(completed ?? [:])")
        XCTAssertEqual(completed?["inCompleted"] as? Bool, true, "it appears among 今日已完成: \(completed ?? [:])")
        let events = try XCTUnwrap(try XCTUnwrap(engine).snapshot()["events"] as? [[String: Any]])
        let probe = events.first { $0["id"] as? String == "probe" }
        XCTAssertEqual(probe?["status"] as? String, "completed", "completing early records a completion, not an archive")
        XCTAssertEqual((probe?["completedAt"] as? String).map { String($0.prefix(10)) }, formatter.string(from: Date()))
        XCTAssertNil(probe?["archivedAt"] as? String, "a tier 3 completion must not archive the event")
        let errors = try await board.webView.evaluateJavaScript("window.__gboardErrors") as? [String]
        XCTAssertEqual(errors, [])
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
        let pageBuckets = try await board.webView.callAsyncJavaScript("""
            const { getBuckets } = await import('./modules/calendar.js');
            const buckets = getBuckets();
            return { today: buckets.today.map(ev => ev.id), anytime: buckets.anytime.map(ev => ev.id),
                future: buckets.future.map(ev => ev.id), pending: buckets.pending.map(ev => ev.id) };
            """, arguments: [:], in: nil, contentWorld: .page) as? [String: Any]
        let pendingIDs = ids(expected["overviewPending"])
        XCTAssertEqual(pageBuckets?["pending"] as? [String] ?? [], pendingIDs)
        XCTAssertEqual((pageBuckets?["today"] as? [String] ?? []) + (pageBuckets?["anytime"] as? [String] ?? []) + (pageBuckets?["future"] as? [String] ?? []), pendingIDs)
        XCTAssertEqual(pageBuckets?["future"] as? [String] ?? [], ids(expected["plansEvents"]))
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

    func testOverviewPendingListGroupsThreeTiersWithDividersAndCountdowns() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let suite = "GboardWebKitTests.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        var engine: BoardEngine? = try BoardEngine(databaseURL: directory.appendingPathComponent("gboard.sqlite"), defaults: defaults)
        func day(_ offset: Int) -> String {
            let formatter = DateFormatter()
            formatter.dateFormat = "yyyy-MM-dd"
            return formatter.string(from: Calendar.current.date(byAdding: .day, value: offset, to: Date())!)
        }
        _ = try XCTUnwrap(engine).execute(command: "saveRule", payload: ["id": "tier-rule", "title": "Tier rule", "schedule": ["kind": "daily", "time": "08:30"]])
        // 23:59 保持全天内不逾期，测试窗口不落在当天最后几分钟之外
        _ = try XCTUnwrap(engine).execute(command: "saveEvent", payload: ["id": "tier-today", "title": "Due today", "dueAt": "\(day(0))T23:59:00"])
        _ = try XCTUnwrap(engine).execute(command: "saveEvent", payload: ["id": "tier-any-a", "title": "Anytime A"])
        _ = try XCTUnwrap(engine).execute(command: "saveEvent", payload: ["id": "tier-any-b", "title": "Anytime B"])
        _ = try XCTUnwrap(engine).execute(command: "saveEvent", payload: ["id": "tier-future-1", "title": "Future 1", "dueAt": day(1)])
        _ = try XCTUnwrap(engine).execute(command: "saveEvent", payload: ["id": "tier-future-3", "title": "Future 3", "dueAt": day(3)])
        let snapshot = try XCTUnwrap(engine).snapshot()
        let pending = ids(try XCTUnwrap(snapshot["buckets"] as? [String: Any])["overviewPending"])
        let instanceID = ((snapshot["events"] as? [[String: Any]]) ?? []).first { ($0["ruleId"] as? String) == "tier-rule" }?["id"] as? String ?? ""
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
            await waitUntil(() => document.querySelector('.overview-detail [data-card-id="tier-future-3"]'));
            await new Promise(r => setTimeout(r, 400));
            const list = document.querySelector('.overview-detail .ex-list');
            const order = [...list.querySelectorAll(':scope > .ex-card')].map(el => el.dataset.cardId);
            const dividerCount = list.querySelectorAll(':scope > .tier-divider').length;
            const actions = id => { const card = list.querySelector(`[data-card-id="${id}"]`);
                return { time: card.querySelector('.card-time')?.textContent ?? null,
                    complete: Boolean(card.querySelector('[data-hold-complete]')),
                    archive: Boolean(card.querySelector('[data-hold-archive]')),
                    edit: Boolean(card.querySelector('[data-edit-event]')) }; };
            return { order, dividerCount, future1: actions('tier-future-1'), future3: actions('tier-future-3') };
            """, arguments: [:], in: nil, contentWorld: .page) as? [String: Any]
        XCTAssertEqual(pending.count, 6, "the fixture yields one scheduled instance plus five ad-hoc events")
        XCTAssertEqual(overview?["order"] as? [String], pending, "the rendered tiers must follow the tiered overviewPending order: \(overview?["order"] ?? "")")
        let index = { (id: String) in pending.firstIndex(of: id) ?? -1 }
        XCTAssertLessThan(index(instanceID), index("tier-today"), "tier 1 keeps the scheduled instance before the ad-hoc due today")
        XCTAssertLessThan(index("tier-today"), min(index("tier-any-a"), index("tier-any-b")), "tier 2 anytime items follow today's items")
        XCTAssertLessThan(max(index("tier-any-a"), index("tier-any-b")), min(index("tier-future-1"), index("tier-future-3")), "tier 3 future items close the list")
        XCTAssertEqual(overview?["dividerCount"] as? Int, 2, "one hairline divider between each adjacent non-empty tier pair")
        for (key, countdown) in [("future1", "1 天后"), ("future3", "3 天后")] {
            let card = overview?[key] as? [String: Any] ?? [:]
            XCTAssertEqual(card["time"] as? String, countdown, "tier 3 shows the tabular countdown")
            XCTAssertEqual(card["complete"] as? Bool, true, "tier 3 offers Hold-to-Complete: \(card)")
            XCTAssertEqual(card["archive"] as? Bool, true, "tier 3 offers Hold-to-Archive: \(card)")
            XCTAssertEqual(card["edit"] as? Bool, true, "tier 3 offers Edit: \(card)")
        }

        let plans = try await board.webView.callAsyncJavaScript("""
            const waitUntil = async check => { for (let i = 0; i < 100 && !check(); i++) await new Promise(r => setTimeout(r, 50)); };
            // 收拢的 Dock 条上只有选中视角的按钮：先点今日展开，再选计划
            document.querySelector('#viewBaseIcons button[aria-label="今日"]').click();
            await new Promise(r => setTimeout(r, 200));
            document.querySelector('#viewBaseIcons button[aria-label="计划"]').click();
            await waitUntil(() => document.querySelector('[data-list="future"] [data-card-id="tier-future-1"]'));
            return [...document.querySelectorAll('[data-list="future"] .ex-card')].map(card => ({
                id: card.dataset.cardId, time: card.querySelector('.card-time')?.textContent ?? '',
                complete: Boolean(card.querySelector('[data-hold-complete]')) }));
            """, arguments: [:], in: nil, contentWorld: .page) as? [[String: Any]]
        let futureCards = plans ?? []
        XCTAssertEqual(Set(futureCards.compactMap { $0["id"] as? String }), ["tier-future-1", "tier-future-3"], "Plans keeps the future ad-hoc events in 未来事项")
        for card in futureCards {
            XCTAssertEqual(card["complete"] as? Bool, false, "Plans never shows Hold-to-Complete")
            XCTAssertEqual((card["time"] as? String)?.contains("/"), true, "Plans keeps the concrete date: \(card)")
            XCTAssertEqual((card["time"] as? String)?.contains("天后"), false)
        }

        let singleTier = try await board.webView.callAsyncJavaScript("""
            const waitUntil = async check => { for (let i = 0; i < 100 && !check(); i++) await new Promise(r => setTimeout(r, 50)); };
            document.querySelector('#viewBaseIcons button[aria-label="今日"]').click();
            await new Promise(r => setTimeout(r, 200));
            document.querySelector('.col-pane.compressed').click();
            await waitUntil(() => document.querySelector('.overview-detail .subview-title')?.textContent === '今日已完成');
            // 切栏渐隐层快照还留着旧列表的分隔线，等它移除后再数
            await waitUntil(() => !document.querySelector('.overview-detail .column-fall-layer'));
            return document.querySelectorAll('.overview-detail .ex-list > .tier-divider').length;
            """, arguments: [:], in: nil, contentWorld: .page) as? Int
        XCTAssertEqual(singleTier, 0, "a single non-empty tier draws no divider")
        let errors = try await board.webView.evaluateJavaScript("window.__gboardErrors") as? [String]
        XCTAssertEqual(errors, [])
    }

    func testFormatCountdownCountsLocalCalendarDaysForTierThreeEvents() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let suite = "GboardWebKitTests.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        var engine: BoardEngine? = try BoardEngine(databaseURL: directory.appendingPathComponent("gboard.sqlite"), defaults: defaults)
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
        // 2027-03-14 是美国夏令时切换日，跨它的日差必须仍按日历日计数
        let result = try await board.webView.callAsyncJavaScript("""
            const { formatCountdown } = await import('./modules/calendar.js');
            const at = (y, m, d) => new Date(y, m - 1, d, 12);
            const adhoc = (dueAt, extra = {}) => ({ kind: 'adhoc', status: 'open', dueAt, ...extra });
            return {
                allDay: formatCountdown(adhoc('2026-12-09'), at(2026, 12, 6)),
                timed: formatCountdown(adhoc('2026-12-07T09:30:00'), at(2026, 12, 6)),
                monthBoundary: formatCountdown(adhoc('2026-12-01'), at(2026, 11, 30)),
                yearBoundary: formatCountdown(adhoc('2027-01-01'), at(2026, 12, 31)),
                dstBoundary: formatCountdown(adhoc('2027-03-15'), at(2027, 3, 13)),
                dueToday: formatCountdown(adhoc('2026-12-06'), at(2026, 12, 6)),
                pastDay: formatCountdown(adhoc('2026-12-05'), at(2026, 12, 6)),
                completed: formatCountdown(adhoc('2026-12-09', { status: 'completed' }), at(2026, 12, 6)),
                scheduledKind: formatCountdown({ kind: 'scheduled', status: 'open', scheduledAt: '2026-12-09' }, at(2026, 12, 6)),
                reopenedToday: formatCountdown(adhoc('2026-12-09', { reopenedOn: '2026-12-06' }), at(2026, 12, 6)),
                reopenedPast: formatCountdown(adhoc('2026-12-09', { reopenedOn: '2026-12-01' }), at(2026, 12, 6)),
                untimed: formatCountdown({ kind: 'adhoc', status: 'open' }, at(2026, 12, 6))
            };
            """, arguments: [:], in: nil, contentWorld: .page) as? [String: String]
        XCTAssertEqual(result?["allDay"], "3 天后")
        XCTAssertEqual(result?["timed"], "1 天后")
        XCTAssertEqual(result?["monthBoundary"], "1 天后")
        XCTAssertEqual(result?["yearBoundary"], "1 天后")
        XCTAssertEqual(result?["dstBoundary"], "2 天后")
        XCTAssertEqual(result?["dueToday"], "")
        XCTAssertEqual(result?["pastDay"], "")
        XCTAssertEqual(result?["completed"], "")
        XCTAssertEqual(result?["scheduledKind"], "")
        XCTAssertEqual(result?["reopenedToday"], "")
        XCTAssertEqual(result?["reopenedPast"], "")
        XCTAssertEqual(result?["untimed"], "")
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



    func testGooSplitPaintsAboveTheFrequencyTrackAndBelowItsIndicator() async throws {
        let board = try await DesktopBoardHarness.loaded(size: BoardSizePreset.default.size, offscreen: true)
        defer { board.close() }
        try await board.open("editor")
        let paint = try await board.evaluate("""
            document.querySelector('.subview-head .editor-intent').click();
            await window.__layout.pause(600);
            const row = document.querySelector('[data-schedule-mode="recurring"]');
            const fluid = row.querySelector('.goo-fluid');
            const pill = row.querySelector('.schedule-frequency');
            const pull = row.querySelector('[data-schedule-card="weekdays"]');
            const seg = pill.querySelector('.seg-pill.on');
            const box = seg.getBoundingClientRect();
            const pullBox = pull.getBoundingClientRect();
            pull.inert = false;
            pull.style.visibility = 'visible';
            pull.style.opacity = '1';
            pull.style.translate = `${box.x + box.width / 2 - (pullBox.x + pullBox.width / 2)}px ${box.y + box.height / 2 - (pullBox.y + pullBox.height / 2)}px`;
            // 指针事件不影响绘制顺序，仅为让 elementsFromPoint 报告各绘制层。
            for (const el of [fluid, pull, pill.querySelector('.elastic-seg-ind'), pill.querySelector('.elastic-seg-top')]) el.style.pointerEvents = 'auto';
            const hits = document.elementsFromPoint(box.x + box.width / 2, box.y + box.height / 2);
            const track = getComputedStyle(pill).backgroundColor;
            const name = el => el === fluid ? 'fluid' : el === pull ? 'pull' : el.classList.contains('elastic-seg-ind') ? 'indicator'
                : el.classList.contains('elastic-seg-top') || el.classList.contains('seg-pill-ghost') ? 'foreground'
                : el.classList.contains('seg-pills') ? 'track' : el.classList.contains('seg-pill') ? 'trackIcon' : 'other';
            const order = hits.map(name);
            const fluidIndex = order.indexOf('fluid');
            const hoverOrActiveRules = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules])
                .filter(rule => rule.selectorText && /\\.seg-pills\\.editor-intent\\.schedule-frequency:(hover|active)/.test(rule.selectorText))
                .map(rule => ({ selector: rule.selectorText, transform: rule.style.transform }));
            return { order, hoverOrActiveRules, trackAboveFluid: hits.slice(0, fluidIndex).some(el => getComputedStyle(el).backgroundColor === track) };
            """) as? [String: Any] ?? [:]
        let order = paint["order"] as? [String] ?? []
        for layer in ["fluid", "pull", "indicator", "foreground", "track", "trackIcon"] {
            XCTAssertTrue(order.contains(layer), "the frequency pill paint order is missing \(layer): \(order)")
        }
        let index = { order.firstIndex(of: $0) ?? -1 }
        XCTAssertLessThan(index("indicator"), index("pull"), "the white indicator ball must paint above the detaching goo orb: \(order)")
        XCTAssertLessThan(index("foreground"), index("pull"), "the segment icon must paint above the detaching goo orb: \(order)")
        XCTAssertLessThan(index("indicator"), index("fluid"), "the white indicator ball must paint above the goo layer: \(order)")
        XCTAssertLessThan(index("foreground"), index("fluid"), "the segment icon must paint above the goo layer: \(order)")
        XCTAssertLessThan(index("pull"), index("trackIcon"), "the detaching goo orb must paint above the track icons: \(order)")
        XCTAssertLessThan(index("pull"), index("track"), "the detaching goo orb must paint above the seg-bg track: \(order)")
        XCTAssertLessThan(index("fluid"), index("trackIcon"), "the goo orb must paint above the track icons: \(order)")
        XCTAssertLessThan(index("fluid"), index("track"), "the goo orb must paint above the seg-bg track: \(order)")
        XCTAssertEqual(paint["trackAboveFluid"] as? Bool, false, "nothing above the goo layer may paint the seg-bg track color: \(order)")
        let rules = paint["hoverOrActiveRules"] as? [[String: String]] ?? []
        XCTAssertTrue(rules.contains { ($0["selector"] ?? "").contains(":hover") && $0["transform"] == "none" },
                      "the frequency capsule must override :hover transform: \(rules)")
        XCTAssertTrue(rules.contains { ($0["selector"] ?? "").contains(":active") && $0["transform"] == "none" },
                      "the frequency capsule must override :active transform: \(rules)")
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
        XCTAssertEqual(result["width"] as? Int, Int(BoardSizePreset.board.size.width))
        XCTAssertEqual(result["height"] as? Int, Int(BoardSizePreset.board.size.height))
        XCTAssertEqual(result["native"] as? Bool, true)
        XCTAssertEqual(result["boardWidth"] as? Int, Int(BoardSizePreset.board.size.width))
        XCTAssertEqual(result["boardHeight"] as? Int, Int(BoardSizePreset.board.size.height))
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
