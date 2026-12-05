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
            let glass = try XCTUnwrap(board.contentView?.subviews.first as? NSGlassEffectView)
            XCTAssertEqual(glass.cornerRadius, 28)
            XCTAssertTrue(glass.contentView === board.webView)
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

    func testNativeColorInputSitsNextToAddColorButtonInsideViewportAtBoardSizePreset() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let suite = "GboardWebKitTests." + UUID().uuidString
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
        board.load()
        board.showFront()
        await fulfillment(of: [bootstrap], timeout: 15)
        let geometry = try await board.webView.callAsyncJavaScript("""
            const waitUntil = async check => { for (let i = 0; i < 100 && !check(); i++) await new Promise(r => setTimeout(r, 50)); };
            await waitUntil(() => document.querySelector('#btnToolNew'));
            document.querySelector('#btnToolNew').click();
            await waitUntil(() => document.querySelector('#btnToggleTagCreate'));
            document.querySelector('#btnToggleTagCreate').click();
            await waitUntil(() => document.querySelector('#btnExpandColors'));
            document.querySelector('#btnExpandColors').click();
            await waitUntil(() => document.getElementById('popColors').classList.contains('open'));
            await new Promise(resolve => setTimeout(resolve, 450));
            const input = document.getElementById('nativeColorInput');
            const button = document.getElementById('btnAddColor');
            const round = rect => ({ left: Math.round(rect.left), top: Math.round(rect.top), right: Math.round(rect.right), bottom: Math.round(rect.bottom), width: Math.round(rect.width), height: Math.round(rect.height) });
            return { viewWidth: window.innerWidth, viewHeight: window.innerHeight, input: round(input.getBoundingClientRect()), button: round(button.getBoundingClientRect()), interactive: !input.disabled && getComputedStyle(input).pointerEvents !== 'none', hidden: getComputedStyle(input).opacity === '0' };
            """, arguments: [:], in: nil, contentWorld: .page) as? [String: Any]
        let result = try XCTUnwrap(geometry)
        let viewWidth = try XCTUnwrap(result["viewWidth"] as? Int)
        let viewHeight = try XCTUnwrap(result["viewHeight"] as? Int)
        let inputRect = try XCTUnwrap(result["input"] as? [String: Int])
        let buttonRect = try XCTUnwrap(result["button"] as? [String: Int])
        XCTAssertGreaterThan(inputRect["width"] ?? 0, 0)
        XCTAssertGreaterThan(inputRect["height"] ?? 0, 0)
        XCTAssertGreaterThanOrEqual(inputRect["left"] ?? -1, 0)
        XCTAssertGreaterThanOrEqual(inputRect["top"] ?? -1, 0)
        XCTAssertLessThanOrEqual(inputRect["right"] ?? viewWidth + 1, viewWidth)
        XCTAssertLessThanOrEqual(inputRect["bottom"] ?? viewHeight + 1, viewHeight)
        let inputCenterX = ((inputRect["left"] ?? 0) + (inputRect["right"] ?? 0)) / 2
        let inputCenterY = ((inputRect["top"] ?? 0) + (inputRect["bottom"] ?? 0)) / 2
        let buttonCenterX = ((buttonRect["left"] ?? 0) + (buttonRect["right"] ?? 0)) / 2
        let buttonCenterY = ((buttonRect["top"] ?? 0) + (buttonRect["bottom"] ?? 0)) / 2
        XCTAssertLessThanOrEqual(abs(inputCenterX - buttonCenterX), 32, "color input center \(inputCenterX) strays from add-color button center \(buttonCenterX)")
        XCTAssertLessThanOrEqual(abs(inputCenterY - buttonCenterY), 32, "color input center \(inputCenterY) strays from add-color button center \(buttonCenterY)")
        XCTAssertEqual(result["hidden"] as? Bool, true)
        XCTAssertEqual(result["interactive"] as? Bool, false)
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
        let cover = NSWindow(contentRect: board.frame, styleMask: [.borderless], backing: .buffered, defer: false)
        defer {
            board.bridge.bootstrapProvider = nil
            cover.close()
            board.close()
        }
        cover.isReleasedWhenClosed = false
        cover.backgroundColor = .black
        cover.level = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.desktopIconWindow)) + 2)
        cover.orderFrontRegardless()
        board.load()
        for _ in 0..<40 where board.occlusionState.contains(.visible) { try await Task.sleep(nanoseconds: 50_000_000) }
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
