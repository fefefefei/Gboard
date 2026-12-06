import AppKit
import WebKit
import XCTest
@testable import Gboard

@MainActor
final class TagPickerWebKitTests: XCTestCase {
    func testCreateUsesGuardedColorAndIconStagesAndCommitsOnlyAfterRetraction() async throws {
        let board = try await DesktopBoardHarness.loaded(size: BoardSizePreset.default.size, offscreen: true)
        defer { board.close() }
        try await board.open("editor")
        _ = try await board.evaluate("""
            window.__tagTrace = [];
            window.GboardBridge.subscribe(name => { if (name.startsWith('tagGesture')) window.__tagTrace.push(name); });
            window.addEventListener('blur', () => window.__tagTrace.push('window blur'));
            """)
        try await board.beginTagPicker()
        try board.tagMouse(.leftMouseDown)
        let early = try await board.orbState()
        XCTAssertEqual(early["phase"] as? String, "color")
        try await Task.sleep(nanoseconds: 350_000_000)
        try board.tagMouse(.leftMouseDown)
        let icons = try await board.orbState()
        XCTAssertEqual(icons["phase"] as? String, "icons")
        XCTAssertEqual(icons["iconCount"] as? Int, 25)
        try board.tagMouse(.leftMouseDown)
        let guarded = try await board.orbState()
        XCTAssertEqual(guarded["phase"] as? String, "icons")
        try board.tagMove(dx: 32, dy: 0)
        try await Task.sleep(nanoseconds: 400_000_000)
        try board.tagMouse(.leftMouseDown)
        let closing = try await board.orbState()
        XCTAssertEqual(closing["phase"] as? String, "closing")
        let before = try await board.tags()
        XCTAssertEqual(before.count, 1, "candidate must stay out of the store during retraction")
        _ = try await board.evaluate("await window.__layout.waitUntil(() => !document.querySelector('[data-tag-gesture]') && document.querySelectorAll('#edTagZone [data-tag-id]').length === 2).catch(error => { throw new Error(error.message + JSON.stringify(window.__tagTrace)); });")
        let tags = try await board.tags()
        XCTAssertEqual(tags.count, 2)
        XCTAssertEqual(tags.last?["icon"] as? String, "book")
        XCTAssertFalse(board.cursor.isLocked)
    }

    func testMembraneFormsACircularNineIconGridAndScrollsBothAxes() async throws {
        let board = try await DesktopBoardHarness.loaded(size: BoardSizePreset.default.size, offscreen: true)
        defer { board.close() }
        try await board.open("editor")
        try await board.beginTagPicker()
        try await Task.sleep(nanoseconds: 350_000_000)
        try board.tagMouse(.leftMouseDown)
        let grid = try await board.iconGrid()
        XCTAssertEqual(grid["visibleCount"] as? Int, 9)
        XCTAssertEqual(grid["rowCounts"] as? [Int], [3, 3, 3])
        XCTAssertEqual(grid["center"] as? String, "circle")
        XCTAssertEqual(grid["cornersCompressed"] as? Bool, true)
        XCTAssertEqual(grid["cornersFaded"] as? Bool, true)
        for (dx, dy, expected) in [(32, 0, "book"), (0, 32, "flag"), (-32, 0, "bolt"), (0, -32, "circle"), (32, 32, "flag")] {
            try board.tagMove(dx: Int64(dx), dy: Int64(dy))
            let shifted = try await board.iconGrid()
            XCTAssertEqual(shifted["visibleCount"] as? Int, 9)
            XCTAssertEqual(shifted["rowCounts"] as? [Int], [3, 3, 3])
            XCTAssertEqual(shifted["center"] as? String, expected, "\(dx), \(dy)")
        }
        try board.tagMouse(.leftMouseDown)
        _ = try await board.evaluate("await window.__layout.waitUntil(() => !document.querySelector('[data-tag-gesture]') && document.querySelectorAll('#edTagZone [data-tag-id]').length === 2);")
        let tags = try await board.tags()
        XCTAssertEqual(tags.last?["icon"] as? String, "flag")
    }

    func testImmediateConfirmationWaitsForTheIconSnapTarget() async throws {
        let board = try await DesktopBoardHarness.loaded(size: BoardSizePreset.default.size, offscreen: true)
        defer { board.close() }
        try await board.open("editor")
        try await board.beginTagPicker()
        try await Task.sleep(nanoseconds: 350_000_000)
        try board.tagMouse(.leftMouseDown)
        try await Task.sleep(nanoseconds: 350_000_000)
        // NSEvent 的合成位移截成 Int16，此长路径从桥接接缝进入。
        board.board.bridge.send(event: "tagGestureInput", payload: ["kind": "move", "dx": 320032, "dy": 320032])
        try board.tagMouse(.leftMouseDown)
        _ = try await board.evaluate("await window.__layout.waitUntil(() => !document.querySelector('[data-tag-gesture]') && document.querySelectorAll('#edTagZone [data-tag-id]').length === 2);")
        let tags = try await board.tags()
        XCTAssertEqual(tags.last?["icon"] as? String, "flag", "10,001 steps on each axis wrap the 5×5 index to flag")
        XCTAssertFalse(board.cursor.isLocked)
    }

    func testExistingColorUsesTenPointSnapAndTwentyPointReleaseWithoutWritingCancelledChanges() async throws {
        let board = try await DesktopBoardHarness.loaded(size: BoardSizePreset.default.size, extraTags: 1, offscreen: true)
        defer { board.close() }
        try await board.open("editor")
        let before = try await board.tags()
        _ = try await board.evaluate("document.querySelector('[data-tag-id=extra0]').click();")
        let selected = try await board.evaluate("return !document.querySelector('[data-tag-gesture]') && document.querySelector('[data-tag-id=extra0]').getAttribute('aria-pressed') === 'true';") as? Bool
        XCTAssertEqual(selected, true, "an unselected Tag is selected before editing")
        try await board.beginTagPicker("[data-tag-id=extra0]")
        let original = try await board.orbState()
        try board.tagMove(dx: 9, dy: 0)
        let within = try await board.orbState()
        XCTAssertEqual(within["color"] as? String, original["color"] as? String)
        try board.tagMove(dx: 0, dy: 10)
        let retained = try await board.orbState()
        XCTAssertEqual(retained["color"] as? String, original["color"] as? String, "19 pt remains snapped")
        try board.tagMove(dx: 0, dy: 2)
        let released = try await board.orbState()
        XCTAssertNotEqual(released["color"] as? String, original["color"] as? String, "21 pt releases the exact existing color")
        try board.tagMove(dx: -11, dy: 0)
        let resnapped = try await board.orbState()
        XCTAssertEqual(resnapped["color"] as? String, original["color"] as? String, "returning to 10 pt snaps again")
        try board.tagMouse(.rightMouseDown)
        _ = try await board.evaluate("await window.__layout.waitUntil(() => !document.querySelector('[data-tag-gesture]'));")
        let after = try await board.tags()
        XCTAssertEqual(NSArray(array: after), NSArray(array: before))
        XCTAssertFalse(board.cursor.isLocked)
    }

    func testDefaultTagOnlyChangesColorAndWheelChangesSaturationAtFixedLightness() async throws {
        let board = try await DesktopBoardHarness.loaded(size: BoardSizePreset.default.size, offscreen: true)
        defer { board.close() }
        try await board.open("editor")
        let before = try await board.tags()
        try await board.beginTagPicker("[data-tag-id=default]")
        try board.tagMove(dx: 60, dy: 0)
        let moved = try await board.orbState()
        let scroll = try XCTUnwrap(CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: 100, wheel2: 0, wheel3: 0))
        NSApp.sendEvent(try XCTUnwrap(NSEvent(cgEvent: scroll)))
        let saturated = try await board.orbState()
        XCTAssertNotEqual(saturated["color"] as? String, moved["color"] as? String)
        try await Task.sleep(nanoseconds: 350_000_000)
        try board.tagMouse(.leftMouseDown)
        _ = try await board.evaluate("await window.__layout.waitUntil(() => !document.querySelector('[data-tag-gesture]'));")
        let tags = try await board.tags()
        XCTAssertEqual(tags.count, 1)
        XCTAssertEqual(tags.first?["id"] as? String, "default")
        XCTAssertEqual(tags.first?["icon"] as? String, "circle")
        XCTAssertNotEqual(tags.first?["color"] as? String, before.first?["color"] as? String)
        let hex = try XCTUnwrap(tags.first?["color"] as? String)
        let rgb = try XCTUnwrap(UInt32(hex.dropFirst(), radix: 16))
        let components = [Double((rgb >> 16) & 255), Double((rgb >> 8) & 255), Double(rgb & 255)]
        XCTAssertEqual((components.max()! + components.min()!) / 510, 0.58, accuracy: 0.003)
        XCTAssertFalse(board.cursor.isLocked)
    }

    func testCustomTagDragWaitsForRetractionAndMigratesEventAndRuleToDefault() async throws {
        let board = try await DesktopBoardHarness.loaded(size: BoardSizePreset.default.size, extraTags: 1, offscreen: true)
        defer { board.close() }
        try await board.open("editor")
        _ = try await board.evaluate("""
            await window.GboardBridge.request('saveEvent', { id: 'tagged', title: 'Tagged', tagId: 'extra0' });
            await window.GboardBridge.request('saveRule', { id: 'tagged-rule', title: 'Tagged Rule', tagId: 'extra0', schedule: { kind: 'daily' } });
            const tag = document.querySelector('[data-tag-id=extra0]');
            const rect = tag.getBoundingClientRect();
            // 纵向 Tag 轨撑满表单高度，拖出点须离开整个轨道 38pt 判定圈。
            const zone = document.getElementById('edTagZone').getBoundingClientRect();
            tag.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 7, clientX: rect.x + 16, clientY: rect.y + 16 }));
            window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 7, clientX: rect.x + 16, clientY: zone.bottom + 60 }));
            await window.__layout.pause(500);
            window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 7, clientX: rect.x + 16, clientY: zone.bottom + 60 }));
            """)
        let immediately = try await board.tags()
        XCTAssertEqual(immediately.count, 2, "deletion waits for the exit spring before its transaction")
        _ = try await board.evaluate("await window.__layout.waitUntil(() => !document.querySelector('[data-tag-id=extra0]'));")
        let state = try await board.evaluate("return (await window.GboardBridge.request('bootstrap')).state;") as? [String: Any] ?? [:]
        XCTAssertEqual((state["tags"] as? [[String: Any]])?.count, 1)
        XCTAssertTrue((state["events"] as? [[String: Any]] ?? []).allSatisfy { $0["tagId"] as? String == "default" })
        XCTAssertTrue((state["rules"] as? [[String: Any]] ?? []).allSatisfy { $0["tagId"] as? String == "default" })
        XCTAssertEqual(board.board.frame.size, BoardSizePreset.default.size)
    }

    func testMembraneAndProjectedIconsStayInsideEverySizePreset() async throws {
        for preset in BoardSizePreset.allCases {
            let board = try await DesktopBoardHarness.loaded(size: preset.size, extraTags: 7, offscreen: true)
            defer { board.close() }
            try await board.open("editor")
            board.board.bridge.send(event: "reduceMotionDidChange", payload: ["reduceMotion": preset == .default])
            _ = try await board.evaluate("const form = document.getElementById('eventForm'); form.scrollTop = form.scrollHeight;")
            try await board.beginTagPicker()
            try await Task.sleep(nanoseconds: 350_000_000)
            try board.tagMouse(.leftMouseDown)
            let geometry = try await board.evaluate("""
                await window.__layout.pause(650);
                const board = document.getElementById('boardWindow').getBoundingClientRect();
                const membrane = document.querySelector('[data-tag-membrane]');
                const rect = membrane.getBoundingClientRect();
                const within = el => { const r = el.getBoundingClientRect(); return r.left >= board.left - 0.5 && r.top >= board.top - 0.5 && r.right <= board.right + 0.5 && r.bottom <= board.bottom + 0.5; };
                const icons = [...document.querySelectorAll('[data-tag-icon]')].filter(el => Number(el.style.opacity) > 0.01);
                return { width: rect.width, membraneWithin: within(membrane), iconsWithin: icons.every(within), visibleIcons: icons.length,
                    membraneOpacity: Number(getComputedStyle(membrane).opacity), boardWidth: board.width, boardHeight: board.height };
                """) as? [String: Any] ?? [:]
            XCTAssertEqual((geometry["width"] as? Double) ?? 0, 92, accuracy: 0.5)
            XCTAssertEqual(geometry["membraneWithin"] as? Bool, true, "\(preset): \(geometry)")
            XCTAssertEqual(geometry["iconsWithin"] as? Bool, true, "\(preset): \(geometry)")
            XCTAssertEqual(geometry["visibleIcons"] as? Int, 9)
            XCTAssertEqual((geometry["membraneOpacity"] as? Double) ?? 0, 1, accuracy: 0.01)
            XCTAssertEqual(board.board.frame.size, preset.size)
            if preset == .default {
                _ = try await board.evaluate("document.body.style.background = '#242426'; await window.__layout.pause(450);")
                let snapshot: NSImage = try await withCheckedThrowingContinuation { continuation in
                    board.board.webView.takeSnapshot(with: nil) { image, error in
                        if let image { continuation.resume(returning: image) }
                        else { continuation.resume(throwing: error ?? NSError(domain: "TagPickerSnapshot", code: 1)) }
                    }
                }
                let attachment = XCTAttachment(image: snapshot)
                attachment.name = "Tag Picker at Default Size Preset"
                attachment.lifetime = .keepAlways
                add(attachment)
                let bitmap = try XCTUnwrap(NSBitmapImageRep(data: XCTUnwrap(snapshot.tiffRepresentation)))
                let png = try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))
                let url = FileManager.default.temporaryDirectory.appendingPathComponent("Gboard-TagPicker-NineGrid.png")
                try png.write(to: url)
                print("Tag Picker nine-grid snapshot: \(url.path)")
                _ = try await board.evaluate("document.body.style.removeProperty('background');")
            }
            try board.tagMouse(.rightMouseDown)
        }
    }

    func testColorAndIconCandidatesAreDiscardedOnEveryCancelPath() async throws {
        let board = try await DesktopBoardHarness.loaded(size: BoardSizePreset.default.size, offscreen: true)
        defer { board.close() }
        try await board.open("editor")
        let before = try await board.tags()
        let frame = board.board.frame
        for icons in [false, true] {
            for exit in ["right", "escape", "window", "application", "blur"] {
                try await board.beginTagPicker()
                try board.tagMove(dx: 90, dy: 0)
                if icons {
                    try await Task.sleep(nanoseconds: 350_000_000)
                    try board.tagMouse(.leftMouseDown)
                    let phase = try await board.orbState()
                    XCTAssertEqual(phase["phase"] as? String, "icons")
                    try board.tagMove(dx: 36, dy: 0)
                }
                switch exit {
                case "right": try board.tagMouse(.rightMouseDown)
                case "escape": try await board.pressEscape()
                case "window": NotificationCenter.default.post(name: NSWindow.didResignKeyNotification, object: board.board)
                case "application": NotificationCenter.default.post(name: NSApplication.willResignActiveNotification, object: NSApp)
                default: _ = try await board.evaluate("window.dispatchEvent(new Event('blur'));")
                }
                _ = try await board.evaluate("await window.__layout.waitUntil(() => !document.querySelector('[data-tag-gesture]'));")
                let after = try await board.tags()
                XCTAssertEqual(NSArray(array: after), NSArray(array: before), "\(exit), icons=\(icons)")
                XCTAssertFalse(board.cursor.isLocked)
                try await board.assertView("editor", afterEscape: false, "cancelling a candidate keeps Event Editor")
            }
        }
        XCTAssertEqual(board.board.frame, frame)
    }

    func testSlowMotionGuardAndInterruptedRetractionRemainContinuousWithReducedMotion() async throws {
        let board = try await DesktopBoardHarness.loaded(size: BoardSizePreset.default.size, offscreen: true)
        defer { board.close() }
        try await board.open("editor")
        _ = try await board.evaluate("document.getElementById('btnSlowMo').click();")
        try await board.beginTagPicker()
        try await Task.sleep(nanoseconds: 350_000_000)
        try board.tagMouse(.leftMouseDown)
        let early = try await board.orbState()
        XCTAssertEqual(early["phase"] as? String, "color", "0.24 animation seconds scales with slow motion")
        _ = try await board.evaluate("""
            await window.__layout.pause(1200);
            const orb = document.querySelector('[data-tag-orb]');
            const widths = [];
            for (let i = 0; i < 8; i++) { await new Promise(requestAnimationFrame); widths.push(orb.getBoundingClientRect().width); }
            if (widths.some(width => width > 42.1)) throw new Error('reduced motion overshoots');
            """)
        try board.tagMouse(.leftMouseDown)
        let icons = try await board.orbState()
        XCTAssertEqual(icons["phase"] as? String, "icons")
        try board.tagMouse(.rightMouseDown)
        let continuity = try await board.evaluate("""
            await window.__layout.pause(250);
            const orb = document.querySelector('[data-tag-orb]');
            const before = orb.getBoundingClientRect().width;
            document.getElementById('btnToggleTagCreate').click();
            const after = orb.getBoundingClientRect().width;
            return { before, after, phase: document.querySelector('[data-tag-gesture]').dataset.tagGesture };
            """) as? [String: Any] ?? [:]
        XCTAssertEqual(continuity["before"] as? Double, continuity["after"] as? Double)
        XCTAssertNotEqual(continuity["phase"] as? String, "closing")
        try await board.pressEscape()
        _ = try await board.evaluate("await window.__layout.waitUntil(() => !document.querySelector('[data-tag-gesture]'));")
        let after = try await board.tags()
        XCTAssertEqual(after.count, 1)
        XCTAssertFalse(board.cursor.isLocked)
    }

    func testColorOrbOpensInPlaceWithoutChangingLayoutAndEscapeDiscardsIt() async throws {
        let board = try await DesktopBoardHarness.loaded(size: BoardSizePreset.default.size, offscreen: true)
        defer { board.close() }
        try await board.open("editor")
        let frame = board.board.frame
        let result = try await board.evaluate("""
            const form = document.getElementById('eventForm');
            const height = form.scrollHeight;
            const source = document.getElementById('btnToggleTagCreate');
            const before = source.getBoundingClientRect();
            source.click();
            await window.__layout.waitUntil(() => document.querySelector('[data-tag-gesture]'));
            await window.__layout.pause(650);
            const gesture = document.querySelector('[data-tag-gesture]');
            const orb = gesture.querySelector('[data-tag-orb]');
            const rect = orb.getBoundingClientRect();
            const board = document.getElementById('boardWindow').getBoundingClientRect();
            return { height, afterHeight: form.scrollHeight, width: rect.width, icons: orb.querySelectorAll('svg').length,
                centerX: rect.x + rect.width / 2, sourceX: before.x + before.width / 2, boardRight: board.right,
                oldColorInput: Boolean(document.querySelector('input[type="color"]')) };
            """) as? [String: Any] ?? [:]
        XCTAssertEqual(result["height"] as? Double, result["afterHeight"] as? Double)
        XCTAssertEqual((result["width"] as? Double) ?? 0, 41.6, accuracy: 0.5)
        XCTAssertEqual(result["icons"] as? Int, 0)
        let boardRight = (result["boardRight"] as? Double) ?? 0
        let sourceX = (result["sourceX"] as? Double) ?? 0
        XCTAssertLessThan(boardRight - sourceX, 46, "the + button sits inside the 46 pt membrane radius of the window edge")
        XCTAssertEqual((result["centerX"] as? Double) ?? 0, boardRight - 46, accuracy: 0.5, "the orb is nudged inward to the membrane radius")
        XCTAssertEqual(result["oldColorInput"] as? Bool, false)
        try await board.pressEscape()
        let after = try await board.evaluate("""
            await window.__layout.waitUntil(() => !document.querySelector('[data-tag-gesture]'));
            return { tags: document.querySelectorAll('#edTagZone [data-tag-id]').length, module: window.__layout.shown().firstElementChild.dataset.module };
            """) as? [String: Any] ?? [:]
        XCTAssertEqual(after["tags"] as? Int, 1)
        XCTAssertEqual(after["module"] as? String, "event-editor")
        XCTAssertEqual(board.board.frame, frame)
    }
}

@MainActor
private extension DesktopBoardHarness {
    func beginTagPicker(_ selector: String = "#btnToggleTagCreate") async throws {
        _ = try await evaluate("document.querySelector(selector).click(); await window.__layout.waitUntil(() => document.querySelector('[data-tag-gesture]'));", ["selector": selector])
        for _ in 0..<40 where !cursor.isLocked { try await Task.sleep(nanoseconds: 10_000_000) }
        XCTAssertTrue(cursor.isLocked)
    }

    func tagMouse(_ type: NSEvent.EventType) throws {
        let event = try XCTUnwrap(NSEvent.mouseEvent(with: type, location: CGPoint(x: 120, y: 120), modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: board.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1))
        NSApp.sendEvent(event)
    }

    func tagMove(dx: Int64, dy: Int64) throws {
        let event = try XCTUnwrap(CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: .zero, mouseButton: .left))
        event.setIntegerValueField(.mouseEventDeltaX, value: dx)
        event.setIntegerValueField(.mouseEventDeltaY, value: dy)
        let native = try XCTUnwrap(NSEvent(cgEvent: event))
        XCTAssertEqual(native.deltaX, Double(dx), accuracy: 0.001)
        XCTAssertEqual(native.deltaY, Double(dy), accuracy: 0.001)
        NSApp.sendEvent(native)
    }

    func orbState() async throws -> [String: Any] {
        try await evaluate("""
            await new Promise(requestAnimationFrame);
            const gesture = document.querySelector('[data-tag-gesture]');
            return { phase: gesture?.dataset.tagGesture, color: gesture?.querySelector('[data-tag-orb]').style.background,
                iconCount: gesture?.querySelectorAll('[data-tag-icon]').length ?? 0 };
            """) as? [String: Any] ?? [:]
    }

    func iconGrid() async throws -> [String: Any] {
        try await evaluate("""
            await window.__layout.pause(550);
            const orb = document.querySelector('[data-tag-orb]').getBoundingClientRect();
            const cx = orb.x + orb.width / 2, cy = orb.y + orb.height / 2;
            const icons = [...document.querySelectorAll('[data-tag-icon]')].filter(el => Number(el.style.opacity) > 0.01).map(el => {
                const rect = el.getBoundingClientRect();
                return { key: el.dataset.tagIcon, x: rect.x + rect.width / 2 - cx, y: rect.y + rect.height / 2 - cy, width: rect.width, height: rect.height, opacity: Number(el.style.opacity) };
            });
            const center = icons.reduce((best, icon) => Math.hypot(icon.x, icon.y) < Math.hypot(best.x, best.y) ? icon : best);
            const corners = icons.filter(icon => Math.abs(icon.x) > 5 && Math.abs(icon.y) > 5);
            return { visibleCount: icons.length, center: center.key,
                rowCounts: [-1, 0, 1].map(row => icons.filter(icon => Math.sign(Math.round(icon.y)) === row).length),
                cornersCompressed: corners.length === 4 && corners.every(icon => icon.width < center.width && icon.height < center.height),
                cornersFaded: corners.length === 4 && corners.every(icon => icon.opacity < center.opacity) };
            """) as? [String: Any] ?? [:]
    }

    func tags() async throws -> [[String: Any]] {
        try await evaluate("return (await window.GboardBridge.request('bootstrap')).state.tags;") as? [[String: Any]] ?? []
    }
}
