import AppKit
import WebKit
import XCTest
@testable import Gboard

@MainActor
final class GboardWebKitTests: XCTestCase {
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
        XCTAssertEqual(board.minSize, NSSize(width: 520, height: 440))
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

}
